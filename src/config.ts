/** Loading and validating the user's config file. */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isLoopbackEndpoint } from "./cdp.js";
import { ENGINE_IDS, type EngineId, isEngineId } from "./engines/index.js";

export interface QuerySpec {
  query: string;
  tags: Record<string, string>;
  /** Restrict this query to some engines; defaults to the config's engines. */
  engines: EngineId[] | null;
}

export interface Config {
  targets: string[];
  engines: EngineId[];
  queries: QuerySpec[];
  cdp: { endpoint: string; allowRemote: boolean };
  rateLimit: { delayMs: number; jitterMs: number; maxLookupsPerRun: number };
  output: { dir: string; answerChars: number; maxCitations: number };
}

export const DEFAULT_ENGINES: EngineId[] = ["google-aio", "bing-copilot", "perplexity"];
/** Never go faster than this between two lookups, whatever the config says. */
export const MIN_DELAY_MS = 5_000;

export const DEFAULTS = {
  cdpEndpoint: "http://127.0.0.1:9222",
  delayMs: 20_000,
  jitterMs: 10_000,
  maxLookupsPerRun: 50,
  outputDir: "./citation-data",
  answerChars: 500,
  maxCitations: 15,
} as const;

export class ConfigError extends Error {}

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function int(v: unknown, name: string, fallback: number, min: number, max: number): number {
  if (v === undefined) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new ConfigError(`${name} must be an integer from ${min} to ${max}`);
  }
  return v;
}

function engineList(v: unknown, name: string): EngineId[] {
  if (!Array.isArray(v) || v.length === 0) throw new ConfigError(`${name} must be a non-empty array`);
  return v.map((e) => {
    if (typeof e !== "string" || !isEngineId(e)) {
      throw new ConfigError(`${name}: unknown engine ${JSON.stringify(e)}; known: ${ENGINE_IDS.join(", ")}`);
    }
    return e;
  });
}

const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Validate a parsed config object. `baseDir` resolves a relative output directory. */
export function parseConfig(raw: unknown, baseDir = process.cwd()): Config {
  if (!isObject(raw)) throw new ConfigError("config must be a JSON object");

  if (!Array.isArray(raw.targets)) throw new ConfigError("targets must be an array of domains");
  const targets = raw.targets.map((t) => {
    const d = typeof t === "string" ? t.trim().toLowerCase().replace(/^www\./, "") : "";
    if (!DOMAIN_RE.test(d)) throw new ConfigError(`targets: ${JSON.stringify(t)} is not a domain like example.com`);
    return d;
  });

  const engines = raw.engines === undefined ? [...DEFAULT_ENGINES] : engineList(raw.engines, "engines");

  if (!Array.isArray(raw.queries) || raw.queries.length === 0) {
    throw new ConfigError("queries must be a non-empty array");
  }
  const queries = raw.queries.map((q, i): QuerySpec => {
    if (typeof q === "string") q = { query: q };
    if (!isObject(q) || typeof q.query !== "string" || !q.query.trim()) {
      throw new ConfigError(`queries[${i}] must be a string or {"query": "..."}`);
    }
    if (q.query.length > 500) throw new ConfigError(`queries[${i}] is longer than 500 characters`);
    const tags: Record<string, string> = {};
    if (q.tags !== undefined) {
      if (!isObject(q.tags)) throw new ConfigError(`queries[${i}].tags must be an object of strings`);
      for (const [k, v] of Object.entries(q.tags)) {
        if (typeof v !== "string") throw new ConfigError(`queries[${i}].tags.${k} must be a string`);
        tags[k] = v;
      }
    }
    return {
      query: q.query.trim(),
      tags,
      engines: q.engines === undefined ? null : engineList(q.engines, `queries[${i}].engines`),
    };
  });

  const cdpRaw = isObject(raw.cdp) ? raw.cdp : {};
  const endpoint = typeof cdpRaw.endpoint === "string" ? cdpRaw.endpoint : DEFAULTS.cdpEndpoint;
  const allowRemote = cdpRaw.allowRemote === true;
  if (!/^https?:\/\//.test(endpoint)) throw new ConfigError("cdp.endpoint must be an http(s) URL");
  if (!allowRemote && !isLoopbackEndpoint(endpoint)) {
    throw new ConfigError(
      "cdp.endpoint is not on this machine. The DevTools protocol gives full control of that browser; " +
        'set "allowRemote": true only if you understand that.',
    );
  }

  const rl = isObject(raw.rateLimit) ? raw.rateLimit : {};
  const delayMs = int(rl.delayMs, "rateLimit.delayMs", DEFAULTS.delayMs, MIN_DELAY_MS, 3_600_000);
  const jitterMs = int(rl.jitterMs, "rateLimit.jitterMs", DEFAULTS.jitterMs, 0, 3_600_000);
  const maxLookupsPerRun = int(rl.maxLookupsPerRun, "rateLimit.maxLookupsPerRun", DEFAULTS.maxLookupsPerRun, 1, 10_000);

  const out = isObject(raw.output) ? raw.output : {};
  const dir = resolve(baseDir, typeof out.dir === "string" ? out.dir : DEFAULTS.outputDir);
  const answerChars = int(out.answerChars, "output.answerChars", DEFAULTS.answerChars, 0, 20_000);
  const maxCitations = int(out.maxCitations, "output.maxCitations", DEFAULTS.maxCitations, 1, 100);

  return {
    targets,
    engines,
    queries,
    cdp: { endpoint, allowRemote },
    rateLimit: { delayMs, jitterMs, maxLookupsPerRun },
    output: { dir, answerChars, maxCitations },
  };
}

export function loadConfig(path: string): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new ConfigError(`cannot read ${path}: ${(e as Error).message}`);
  }
  return parseConfig(raw, dirname(resolve(path)));
}
