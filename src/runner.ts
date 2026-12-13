/** Runs every (query, engine) lookup in a config, politely, appending to a JSONL file. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.js";
import { ENGINES, type Engine, type EngineId, queryEngine } from "./engines/index.js";
import type { RawExtraction } from "./engines/extractors.js";
import {
  appendRecord,
  errorRecord,
  type LookupRecord,
  lookupKey,
  readRecords,
  toCsv,
  toRecord,
} from "./records.js";

export interface PlannedLookup {
  engine: EngineId;
  query: string;
  tags: Record<string, string>;
}

export interface RunDeps {
  query: (engine: Engine, query: string, cdpEndpoint: string) => Promise<RawExtraction>;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
  random: () => number;
  log: (line: string) => void;
  /** Checked between lookups; return true to stop early (e.g. after Ctrl-C). */
  stopped: () => boolean;
}

export const defaultDeps: RunDeps = {
  query: queryEngine,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => new Date(),
  random: Math.random,
  log: (line) => console.error(line),
  stopped: () => false,
};

/** Every lookup the config asks for, query-major so engines are interleaved. */
export function planLookups(config: Config, engineFilter?: readonly EngineId[]): PlannedLookup[] {
  const plan: PlannedLookup[] = [];
  for (const q of config.queries) {
    for (const engine of q.engines ?? config.engines) {
      if (engineFilter?.length && !engineFilter.includes(engine)) continue;
      plan.push({ engine, query: q.query, tags: q.tags });
    }
  }
  return plan;
}

export function delayFor(config: Config, random: () => number): number {
  return config.rateLimit.delayMs + Math.floor(random() * config.rateLimit.jitterMs);
}

export interface RunResult {
  jsonlPath: string;
  csvPath: string;
  attempted: number;
  skipped: number;
  errors: number;
  remaining: number;
}

export async function runLookups(
  config: Config,
  opts: { engines?: readonly EngineId[]; maxLookups?: number } = {},
  deps: RunDeps = defaultDeps,
): Promise<RunResult> {
  mkdirSync(config.output.dir, { recursive: true });
  const date = deps.now().toISOString().slice(0, 10);
  const jsonlPath = join(config.output.dir, `${date}.jsonl`);
  const csvPath = join(config.output.dir, `${date}.csv`);

  // Resume: skip lookups already recorded successfully today.
  const done = new Set(readRecords(jsonlPath).filter((r) => !r.error).map(lookupKey));
  const plan = planLookups(config, opts.engines);
  const todo = plan.filter((p) => !done.has(lookupKey({ date, ...p })));
  const cap = Math.min(opts.maxLookups ?? config.rateLimit.maxLookupsPerRun, config.rateLimit.maxLookupsPerRun);
  const batch = todo.slice(0, cap);

  deps.log(
    `${plan.length} lookups planned, ${plan.length - todo.length} already done today, running ${batch.length}` +
      (todo.length > batch.length ? ` (capped by maxLookupsPerRun=${cap})` : ""),
  );

  let attempted = 0;
  let errors = 0;
  for (const [i, item] of batch.entries()) {
    if (deps.stopped()) break;
    if (i > 0) {
      const wait = delayFor(config, deps.random);
      deps.log(`  waiting ${(wait / 1000).toFixed(1)}s`);
      await deps.sleep(wait);
      if (deps.stopped()) break;
    }
    const engine = ENGINES[item.engine];
    const startedAt = deps.now();
    const t0 = Date.now();
    let record: LookupRecord;
    const ctx = () => ({
      ...item,
      targets: config.targets,
      ownDomains: engine.ownDomains,
      maxCitations: config.output.maxCitations,
      answerChars: config.output.answerChars,
      startedAt,
      latencyMs: Date.now() - t0,
    });
    try {
      const raw = await deps.query(engine, item.query, config.cdp.endpoint);
      record = toRecord(raw, ctx());
    } catch (e) {
      record = errorRecord(e, ctx());
      errors++;
    }
    attempted++;
    appendRecord(jsonlPath, record);
    deps.log(
      `[${i + 1}/${batch.length}] ${item.engine} | ${item.query.slice(0, 60)} | ` +
        (record.error
          ? `error: ${record.error.slice(0, 100)}`
          : `${record.answer_found ? "answer" : "no answer"}, ${record.citations.filter((c) => c.kind === "answer").length} cited` +
            (record.targets_cited.length ? `, targets: ${record.targets_cited.join(" ")}` : "")),
    );
  }

  writeFileSync(csvPath, toCsv(readRecords(jsonlPath)));
  return {
    jsonlPath,
    csvPath,
    attempted,
    skipped: plan.length - todo.length,
    errors,
    remaining: todo.length - attempted,
  };
}
