import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import type { RawExtraction } from "../src/engines/extractors.js";
import { parseJsonl } from "../src/records.js";
import { planLookups, type RunDeps, runLookups } from "../src/runner.js";

function setup(overrides: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "citation-tracker-test-"));
  const config = parseConfig(
    {
      targets: ["example.com"],
      engines: ["google-aio", "perplexity"],
      queries: ["q1", { query: "q2", engines: ["perplexity"] }],
      rateLimit: { delayMs: 10_000, jitterMs: 1_000, maxLookupsPerRun: 10 },
      output: { dir },
      ...overrides,
    },
    dir,
  );
  const sleeps: number[] = [];
  const calls: string[] = [];
  const deps: RunDeps = {
    query: async (engine, query): Promise<RawExtraction> => {
      calls.push(`${engine.id}:${query}`);
      if (query === "q2") throw new Error("composer missing");
      return {
        answerFound: true,
        answer: "an answer",
        citations: [{ url: "https://shop.example.com/p", title: "P" }],
        organic: [],
        related: [],
      };
    },
    sleep: async (ms) => void sleeps.push(ms),
    now: () => new Date("2026-05-06T07:08:09Z"),
    random: () => 0.5,
    log: () => {},
    stopped: () => false,
  };
  return { dir, config, deps, sleeps, calls };
}

describe("planLookups", () => {
  it("expands queries over engines and honours per-query engines and filters", () => {
    const { config } = setup();
    expect(planLookups(config).map((p) => `${p.engine}:${p.query}`)).toEqual(["google-aio:q1", "perplexity:q1", "perplexity:q2"]);
    expect(planLookups(config, ["google-aio"])).toHaveLength(1);
  });
});

describe("runLookups", () => {
  it("rate-limits between lookups, records errors and resumes", async () => {
    const { config, deps, sleeps, calls, dir } = setup();
    const first = await runLookups(config, {}, deps);
    expect(first).toMatchObject({ attempted: 3, errors: 1, skipped: 0, remaining: 0 });
    expect(sleeps).toEqual([10_500, 10_500]);
    expect(calls).toEqual(["google-aio:q1", "perplexity:q1", "perplexity:q2"]);

    const records = parseJsonl(readFileSync(join(dir, "2026-05-06.jsonl"), "utf8"));
    expect(records.map((r) => r.targets_cited)).toEqual([["example.com"], ["example.com"], []]);
    expect(records[2]?.error).toBe("composer missing");
    expect(readFileSync(join(dir, "2026-05-06.csv"), "utf8").trim().split("\n")).toHaveLength(4);

    // A second run the same day only retries the failure.
    calls.length = 0;
    const second = await runLookups(config, {}, deps);
    expect(second).toMatchObject({ attempted: 1, skipped: 2 });
    expect(calls).toEqual(["perplexity:q2"]);
  });

  it("stops at the per-run cap", async () => {
    const { config, deps, calls } = setup({ rateLimit: { maxLookupsPerRun: 2 } });
    const result = await runLookups(config, { maxLookups: 5 }, deps);
    expect(result).toMatchObject({ attempted: 2, remaining: 1 });
    expect(calls).toHaveLength(2);
  });

  it("stops when asked", async () => {
    const { config, deps, calls } = setup();
    let n = 0;
    await runLookups(config, {}, { ...deps, stopped: () => ++n > 1 });
    expect(calls).toHaveLength(1);
  });
});
