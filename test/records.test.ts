import { describe, expect, it } from "vitest";
import { csvCell, errorRecord, latestPerLookup, parseJsonl, toCsv } from "../src/records.js";
import { rec } from "./helpers.js";


describe("csv", () => {
  it("quotes, escapes and neutralises formulas", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell(null)).toBe("");
  });

  it("writes one row per citation and one for an empty lookup", () => {
    const csv = toCsv([
      rec({
        query: "best, earbuds",
        tags: { topic: "audio" },
        citations: [
          { rank: 1, kind: "answer", url: "https://example.com/a", title: "A", domain: "example.com", target: "example.com" },
          { rank: 1, kind: "organic", url: "https://example.org/b", title: "B", domain: "example.org", target: null },
        ],
      }),
      rec({ engine: "chatgpt", answer_found: false, error: "no composer" }),
    ]);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("date,engine,query,tags,kind,rank,domain,target,url,title,answer_found,error");
    expect(lines[1]).toBe('2026-01-02,perplexity,"best, earbuds",topic=audio,answer,1,example.com,example.com,https://example.com/a,A,true,');
    expect(lines[2]).toContain(",organic,1,example.org,,");
    expect(lines[3]).toBe("2026-01-02,chatgpt,q,,,,,,,,false,no composer");
  });
});

describe("jsonl", () => {
  it("skips torn lines and keeps the latest record per lookup", () => {
    const first = rec({ error: "timeout" });
    const retry = rec({ targets_cited: ["example.com"] });
    const text = [JSON.stringify(first), "{torn", "", JSON.stringify(retry), JSON.stringify(rec({ engine: "claude" }))].join("\n");
    const parsed = parseJsonl(text);
    expect(parsed).toHaveLength(3);
    const latest = latestPerLookup(parsed);
    expect(latest).toHaveLength(2);
    expect(latest[0]?.error).toBeUndefined();
    expect(latest[0]?.targets_cited).toEqual(["example.com"]);
  });

  it("builds error records", () => {
    const r = errorRecord(new Error("boom"), {
      engine: "gemini",
      query: "q",
      tags: {},
      targets: [],
      ownDomains: [],
      maxCitations: 5,
      answerChars: 10,
      startedAt: new Date("2026-03-04T05:06:07Z"),
      latencyMs: 9,
    });
    expect(r).toMatchObject({ date: "2026-03-04", engine: "gemini", error: "boom", citations: [] });
  });
});
