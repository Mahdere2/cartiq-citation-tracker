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

  it("only adds a tag breakdown when requested", () => {
    expect(s).not.toHaveProperty("byTag");
    expect(renderMarkdown(s)).not.toContain("## By tag");
    expect(summarize([], { byTag: "topic" }).byTag).toEqual({ key: "topic", groups: [] });
  });

  it("groups the latest lookups and counts each target once per lookup, excluding errors and classic results", () => {
    const topic = { topic: "audio" };
    const report = summarize(
      [
        rec({ query: "a", tags: { topic: "old" }, error: "retry" }),
        rec({ query: "a", tags: topic, targets_cited: ["example.com", "example.com"] }),
        rec({ query: "b", tags: topic, answer_found: false, targets_in_results: ["example.com"] }),
        rec({ query: "c", tags: topic, error: "timeout" }),
        rec({ query: "d", tags: { language: "en" } }),
      ],
      { byTag: "topic", targets: ["example.com", "example.net"] },
    );
    expect(report.byTag).toEqual({
      key: "topic",
      groups: [
        {
          value: "audio", missing: false, lookups: 3, ok: 2, answers: 1, answerRate: 0.5,
          targetCited: { "example.com": 1, "example.net": 0 },
        },
        {
          value: "(none)", missing: true, lookups: 1, ok: 1, answers: 1, answerRate: 1,
          targetCited: { "example.com": 0, "example.net": 0 },
        },
      ],
    });
    expect(renderMarkdown(report)).toContain("| audio | 3 | 2 | 50% | 1 | 0 |");
  });

  it("keeps citation totals consistent when an extractor finds sources but no answer text", () => {
    const report = summarize([
      rec({
        answer_found: false,
        citations: [cite("answer", "example.org", "example.org")],
        targets_cited: ["example.org"],
      }),
    ], { byTag: "topic" });
    const group = report.byTag!.groups[0]!;
    expect(group.answerRate).toBe(0);
    expect(group.targetCited["example.org"]).toBe(1);
    expect(group.targetCited["example.org"]).toBe(report.targetCited["example.org"]?.perplexity);
  });

  it("escapes tag cells, separates a literal (none) and uses a null rate if all lookups failed", () => {
    const report = summarize([
      rec({ query: "a", tags: { topic: "a | b\nc" }, error: "timeout" }),
      rec({ query: "b", tags: { topic: "(none)" } }),
      rec({ query: "c", answer_found: false }),
    ], { byTag: "topic" });
    expect(report.byTag?.groups).toHaveLength(3);
    expect(report.byTag?.groups.find((g) => g.value === "a | b\nc")?.answerRate).toBeNull();
    const md = renderMarkdown(report);
    expect(md).toContain("| a \\| b c | 1 | 0 | — |");
    expect(md).toContain('| "(none)" | 1 | 1 | 100% |');
    expect(md).toContain("| (none) | 1 | 1 | 0% |");
  });

  it("does not treat inherited object properties as tags", () => {
    const group = summarize([rec({})], { byTag: "constructor" }).byTag?.groups[0];
    expect(group).toMatchObject({ value: "(none)", missing: true });
  });

  it("renders Markdown with escaped table cells", () => {
    const md = renderMarkdown(s);
    expect(md).toContain("# AI citation report");
    expect(md).toContain("| example.com | 0 (1) | 1 (0) |");
    expect(md).toContain("descale \\| espresso");
    expect(md).toContain("## Errors");
  });
});
