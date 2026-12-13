import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import type { LookupRecord } from "../src/records.js";

export function fixture(name: string): string {
  return readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");
}

/** Parse a fixture as if it were served from `url`, so relative links resolve the same way. */
export function load(name: string, url: string): JSDOM {
  return new JSDOM(fixture(name), { url, runScripts: "outside-only" });
}

/** A lookup record with sensible defaults. */
export function rec(over: Partial<LookupRecord>): LookupRecord {
  return {
    date: "2026-01-02",
    timestamp: "2026-01-02T00:00:00.000Z",
    engine: "perplexity",
    query: "q",
    tags: {},
    answer_found: true,
    answer_snippet: "",
    citations: [],
    targets_cited: [],
    targets_in_results: [],
    related_questions: [],
    latency_ms: 1000,
    ...over,
  };
}
