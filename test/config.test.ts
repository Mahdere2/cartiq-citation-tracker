import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_ENGINES, DEFAULTS, MIN_DELAY_MS, parseConfig } from "../src/config.js";

const minimal = { targets: ["example.com"], queries: ["best wireless earbuds"] };

describe("parseConfig", () => {
  it("accepts the shipped example", () => {
    const raw = JSON.parse(readFileSync(join(import.meta.dirname, "..", "config.example.json"), "utf8"));
    const base = join(import.meta.dirname, "example config");
    const c = parseConfig(raw, base);
    expect(c.targets).toEqual(["example.com", "example.org"]);
    expect(c.queries).toHaveLength(4);
    expect(c.queries[3]?.engines).toEqual(["perplexity"]);
    expect(c.output.dir).toBe(join(base, "citation-data"));
  });

  it("fills defaults and normalises strings", () => {
    const c = parseConfig({ targets: ["WWW.Example.com"], queries: ["  a query  "] }, "/work");
    expect(c.targets).toEqual(["example.com"]);
    expect(c.queries).toEqual([{ query: "a query", tags: {}, engines: null }]);
    expect(c.engines).toEqual(DEFAULT_ENGINES);
    expect(c.cdp.endpoint).toBe(DEFAULTS.cdpEndpoint);
    expect(c.rateLimit.delayMs).toBe(DEFAULTS.delayMs);
  });

  it.each([
    ["not an object", []],
    ["missing queries", { targets: [] }],
    ["empty queries", { targets: [], queries: [] }],
    ["bad target", { ...minimal, targets: ["https://example.com/page"] }],
    ["unknown engine", { ...minimal, engines: ["altavista"] }],
    ["bad tag value", { ...minimal, queries: [{ query: "q", tags: { a: 1 } }] }],
    ["delay below the floor", { ...minimal, rateLimit: { delayMs: MIN_DELAY_MS - 1 } }],
    ["remote CDP endpoint", { ...minimal, cdp: { endpoint: "http://192.0.2.10:9222" } }],
  ])("rejects %s", (_name, raw) => {
    expect(() => parseConfig(raw)).toThrow(ConfigError);
  });

  it("allows a remote CDP endpoint only when asked to", () => {
    const c = parseConfig({ ...minimal, cdp: { endpoint: "http://192.0.2.10:9222", allowRemote: true } });
    expect(c.cdp.allowRemote).toBe(true);
  });
});
