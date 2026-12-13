import { describe, expect, it } from "vitest";
import type { Citation } from "../src/citations.js";
import { renderMarkdown, summarize } from "../src/report.js";
import { rec } from "./helpers.js";

const cite = (kind: Citation["kind"], domain: string, target: string | null = null): Citation => ({
  rank: 1,
  kind,
  url: `https://${domain}/x`,
  title: domain,
  domain,
  target,
});

const records = [
  rec({
    engine: "perplexity",
    query: "best wireless earbuds",
    citations: [cite("answer", "example.com", "example.com"), cite("answer", "example.org")],
    targets_cited: ["example.com"],
    latency_ms: 2000,
  }),
  rec({
    engine: "google-aio",
    query: "best wireless earbuds",
    citations: [cite("answer", "example.org"), cite("organic", "shop.example.com", "example.com")],
    targets_in_results: ["example.com"],
    latency_ms: 4000,
  }),
  rec({ engine: "google-aio", query: "descale | espresso", answer_found: false, citations: [cite("organic", "example.net")] }),
  rec({ engine: "perplexity", query: "descale | espresso", answer_found: false, error: "timed out" }),
];

describe("summarize", () => {
  const s = summarize(records);

  it("counts lookups per engine", () => {
    expect(s).toMatchObject({ lookups: 4, ok: 3, errors: 1, targets: ["example.com"] });
    const p = s.engines.find((e) => e.engine === "perplexity")!;
    expect(p).toMatchObject({ lookups: 2, ok: 1, errors: 1, answers: 1, avgAnswerCitations: 2, answersCitingTargets: 1, avgLatencyMs: 2000 });
    const g = s.engines.find((e) => e.engine === "google-aio")!;
    expect(g).toMatchObject({ lookups: 2, ok: 2, answers: 1, avgAnswerCitations: 1, answersCitingTargets: 0 });
  });

  it("separates answer citations from classic results per target", () => {
    expect(s.targetCited["example.com"]).toEqual({ "google-aio": 0, perplexity: 1 });
    expect(s.targetInResults["example.com"]).toEqual({ "google-aio": 1, perplexity: 0 });
  });

  it("ranks domains cited by AI answers only", () => {
    expect(s.topDomains).toEqual([
      { domain: "example.org", lookups: 2, target: null },
      { domain: "example.com", lookups: 1, target: "example.com" },
    ]);
  });

  it("builds the query matrix", () => {
    expect(s.matrix).toEqual([
      { query: "best wireless earbuds", cells: { perplexity: "cited", "google-aio": "results" } },
      { query: "descale | espresso", cells: { "google-aio": "no-answer", perplexity: "error" } },
    ]);
  });

  it("includes configured targets that were never cited", () => {
    expect(summarize(records, { targets: ["example.net"] }).targets).toEqual(["example.com", "example.net"]);
  });

  it("renders Markdown with escaped table cells", () => {
    const md = renderMarkdown(s);
    expect(md).toContain("# AI citation report");
    expect(md).toContain("| example.com | 0 (1) | 1 (0) |");
    expect(md).toContain("descale \\| espresso");
    expect(md).toContain("## Errors");
  });
});
