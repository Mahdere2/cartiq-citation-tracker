/** The per-lookup record, its JSONL storage and its CSV form. */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { buildCitations, type Citation, targetsIn } from "./citations.js";
import type { EngineId } from "./engines/index.js";
import type { RawExtraction } from "./engines/extractors.js";

export interface LookupRecord {
  /** UTC date of the lookup, YYYY-MM-DD. */
  date: string;
  timestamp: string;
  engine: EngineId;
  query: string;
  tags: Record<string, string>;
  /** Whether the engine showed an AI-generated answer at all. */
  answer_found: boolean;
  answer_snippet: string;
  /** Sources cited by the AI answer, then classic results, each ranked from 1. */
  citations: Citation[];
  /** Targets cited by the AI answer. */
  targets_cited: string[];
  /** Targets present in the classic results next to the answer. */
  targets_in_results: string[];
  related_questions: string[];
  latency_ms: number;
  error?: string;
}

export interface RecordContext {
  engine: EngineId;
  query: string;
  tags: Record<string, string>;
  targets: readonly string[];
  ownDomains: readonly string[];
  maxCitations: number;
  answerChars: number;
  startedAt: Date;
  latencyMs: number;
}

export function toRecord(raw: RawExtraction, ctx: RecordContext): LookupRecord {
  const opts = { ownDomains: ctx.ownDomains, targets: ctx.targets, max: ctx.maxCitations };
  const cited = buildCitations(raw.citations, "answer", opts);
  const citedUrls = new Set(cited.map((c) => c.url));
  // A result that the answer also cites is reported once, as a citation.
  const organic = buildCitations(raw.organic, "organic", opts).filter((c) => !citedUrls.has(c.url));
  organic.forEach((c, i) => (c.rank = i + 1));
  return {
    ...base(ctx),
    answer_found: raw.answerFound,
    answer_snippet: raw.answer.replace(/\s+/g, " ").trim().slice(0, ctx.answerChars),
    citations: [...cited, ...organic],
    targets_cited: targetsIn(cited),
    targets_in_results: targetsIn(organic),
    related_questions: raw.related.slice(0, 5),
  };
}

export function errorRecord(error: unknown, ctx: RecordContext): LookupRecord {
  const message = error instanceof Error ? error.message : String(error);
  return {
    ...base(ctx),
    answer_found: false,
    answer_snippet: "",
    citations: [],
    targets_cited: [],
    targets_in_results: [],
    related_questions: [],
    error: message.slice(0, 500),
  };
}

function base(ctx: RecordContext) {
  return {
    date: ctx.startedAt.toISOString().slice(0, 10),
    timestamp: ctx.startedAt.toISOString(),
    engine: ctx.engine,
    query: ctx.query,
    tags: ctx.tags,
    latency_ms: ctx.latencyMs,
  };
}

export function lookupKey(r: Pick<LookupRecord, "date" | "engine" | "query">): string {
  return `${r.date}\u0000${r.engine}\u0000${r.query}`;
}

export function appendRecord(path: string, record: LookupRecord): void {
  appendFileSync(path, JSON.stringify(record) + "\n");
}

/** Parse JSONL, skipping blank and unparseable lines (a run interrupted mid-write). */
export function parseJsonl(text: string): LookupRecord[] {
  const out: LookupRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as LookupRecord);
    } catch {
      // ignore a torn line
    }
  }
  return out;
}

export function readRecords(path: string): LookupRecord[] {
  return existsSync(path) ? parseJsonl(readFileSync(path, "utf8")) : [];
}

/** Keep the last record for each (date, engine, query): a retried lookup replaces its failure. */
export function latestPerLookup(records: readonly LookupRecord[]): LookupRecord[] {
  const byKey = new Map<string, LookupRecord>();
  for (const r of records) byKey.set(lookupKey(r), r);
  return [...byKey.values()];
}

export const CSV_COLUMNS = [
  "date",
  "engine",
  "query",
  "tags",
  "kind",
  "rank",
  "domain",
  "target",
  "url",
  "title",
  "answer_found",
  "error",
] as const;

export function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  // Neutralise spreadsheet formulas, then quote when needed.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** One row per citation; a lookup with no citations still gets one row. */
export function toCsv(records: readonly LookupRecord[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const r of records) {
    const tags = Object.entries(r.tags ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join(";");
    const common = { date: r.date, engine: r.engine, query: r.query, tags, answer_found: r.answer_found, error: r.error ?? "" };
    const rows = r.citations.length
      ? r.citations.map((c) => ({ ...common, kind: c.kind, rank: c.rank, domain: c.domain, target: c.target ?? "", url: c.url, title: c.title }))
      : [{ ...common, kind: "", rank: "", domain: "", target: "", url: "", title: "" }];
    for (const row of rows) lines.push(CSV_COLUMNS.map((col) => csvCell(row[col])).join(","));
  }
  return lines.join("\n") + "\n";
}
