import { describe, expect, it } from "vitest";
import {
  chatIsIdle,
  extractBingCopilot,
  extractChatgpt,
  extractClaude,
  extractGemini,
  extractGoogleAio,
  extractPerplexity,
  type Extractor,
  pageCall,
  type RawExtraction,
  submitToComposer,
} from "../src/engines/extractors.js";
import { ENGINES } from "../src/engines/index.js";
import { toRecord } from "../src/records.js";
import { load } from "./helpers.js";

const TARGETS = ["example.com"];

/** Run an extractor directly, and again the way the live page does (serialised and evaluated). */
function both(name: string, url: string, fn: Extractor): RawExtraction {
  const direct = fn(load(name, url).window.document);
  const dom = load(name, url);
  const viaPage = dom.window.eval(pageCall(fn)) as RawExtraction;
  expect(JSON.parse(JSON.stringify(viaPage))).toEqual(JSON.parse(JSON.stringify(direct)));
  return direct;
}

function record(engine: keyof typeof ENGINES, raw: RawExtraction) {
  return toRecord(raw, {
    engine,
    query: "best wireless earbuds",
    tags: {},
    targets: TARGETS,
    ownDomains: ENGINES[engine].ownDomains,
    maxCitations: 15,
    answerChars: 80,
    startedAt: new Date("2026-01-02T03:04:05Z"),
    latencyMs: 1234,
  });
}

const cited = (r: ReturnType<typeof record>, kind: "answer" | "organic") =>
  r.citations.filter((c) => c.kind === kind).map((c) => c.url);

describe("google-aio", () => {
  it("separates AI Overview citations from classic results", () => {
    const raw = both("google-aio.html", "https://www.google.com/search?q=best+wireless+earbuds", extractGoogleAio);
    expect(raw.answerFound).toBe(true);
    expect(raw.answer).toContain("battery life");
    expect(raw.related).toEqual(["Which earbuds have the longest battery life?", "Are expensive earbuds worth it?"]);

    const r = record("google-aio", raw);
    expect(cited(r, "answer")).toEqual([
      "https://example.org/earbuds/battery-test",
      "https://www.example.com/guides/earbuds-fit",
      "https://video.example/watch?v=abc123",
    ]);
    // The battery test is already cited by the answer, so it is not repeated as a result.
    expect(cited(r, "organic")).toEqual(["https://audio-reviews.example/best-earbuds", "https://shop.example.com/c/earbuds"]);
    expect(r.targets_cited).toEqual(["example.com"]);
    expect(r.targets_in_results).toEqual(["example.com"]);
    expect(r.answer_snippet.length).toBeLessThanOrEqual(80);
  });

  it("reports a classic page without an AI answer", () => {
    const raw = both("google-classic.html", "https://www.google.com/search?q=descale", extractGoogleAio);
    expect(raw.answerFound).toBe(false);
    const r = record("google-aio", raw);
    expect(r.citations.every((c) => c.kind === "organic")).toBe(true);
    expect(cited(r, "organic")).toEqual(["https://example.net/how-to-descale", "https://www.example.com/blog/descaling"]);
    expect(r.targets_cited).toEqual([]);
    expect(r.targets_in_results).toEqual(["example.com"]);
  });
});

describe("bing-copilot", () => {
  it("unwraps click-tracking links and drops Microsoft links", () => {
    const raw = both("bing-copilot.html", "https://www.bing.com/search?q=best+wireless+earbuds", extractBingCopilot);
    expect(raw.answerFound).toBe(true);
    expect(raw.related).toEqual(["earbuds for running", "cheap earbuds"]);
    const r = record("bing-copilot", raw);
    expect(cited(r, "answer")).toEqual(["https://example.net/review/earbuds", "https://shop.example.com/earbuds/model-x"]);
    expect(cited(r, "organic")).toEqual(["https://audio-reviews.example/best-earbuds", "https://example.org/earbuds"]);
    expect(r.targets_cited).toEqual(["example.com"]);
  });
});

describe("perplexity", () => {
  it("collects inline and source-panel citations, not page chrome", () => {
    const raw = both("perplexity.html", "https://www.perplexity.ai/search?q=best+wireless+earbuds", extractPerplexity);
    expect(raw.answerFound).toBe(true);
    expect(raw.related).toEqual(["Which codec has the lowest latency?"]);
    const r = record("perplexity", raw);
    expect(cited(r, "answer")).toEqual([
      "https://example.org/earbuds/codecs",
      "https://www.example.com/guides/earbuds-fit",
      "https://audio-reviews.example/best-earbuds",
    ]);
    expect(r.citations.some((c) => c.domain === "unrelated.example")).toBe(false);
  });
});

describe("chatgpt", () => {
  it("reads only the last assistant message and strips utm tags", () => {
    const raw = both("chatgpt.html", "https://chatgpt.com/c/abc", extractChatgpt);
    expect(raw.answer).toContain("For running");
    const r = record("chatgpt", raw);
    expect(cited(r, "answer")).toEqual([
      "https://example.net/running-earbuds",
      "https://shop.example.com/earbuds/sport?color=red",
    ]);
    expect(r.targets_cited).toEqual(["example.com"]);
  });
});

describe("claude", () => {
  it("collects answer links and citation lists, dropping its own domains", () => {
    const raw = both("claude.html", "https://claude.ai/chat/abc", extractClaude);
    const r = record("claude", raw);
    expect(cited(r, "answer")).toEqual(["https://example.org/earbuds/battery-test", "https://audio-reviews.example/best-earbuds"]);
    expect(r.targets_cited).toEqual([]);
  });
});

describe("gemini", () => {
  it("collects response links and drops Google links", () => {
    const raw = both("gemini.html", "https://gemini.google.com/app/abc", extractGemini);
    const r = record("gemini", raw);
    expect(cited(r, "answer")).toEqual(["https://www.example.com/guides/earbuds-fit"]);
  });
});

describe("chat helpers", () => {
  it("fills a textarea composer and clicks send", () => {
    const dom = load("chatgpt.html", "https://chatgpt.com/");
    let clicked = 0;
    dom.window.document.querySelector("button")!.addEventListener("click", (e) => {
      e.preventDefault();
      clicked++;
    });
    const ok = dom.window.eval(pageCall(submitToComposer, 'say "hi"', "#prompt-textarea", 'button[data-testid="send-button"]'));
    expect(ok).toBe(true);
    expect((dom.window.document.querySelector("#prompt-textarea") as HTMLTextAreaElement).value).toBe('say "hi"');
    expect(clicked).toBe(1);
  });

  it("fills a contenteditable composer", () => {
    const dom = load("gemini.html", "https://gemini.google.com/app");
    const ok = dom.window.eval(pageCall(submitToComposer, "hello", ".ql-editor", "button.send"));
    expect(ok).toBe(true);
    expect(dom.window.document.querySelector(".ql-editor")!.textContent).toBe("hello");
  });

  it("reports a missing composer and idleness", () => {
    const dom = load("google-classic.html", "https://www.google.com/");
    expect(dom.window.eval(pageCall(submitToComposer, "x", "#nope", "#nope"))).toBe(false);
    const chat = load("chatgpt.html", "https://chatgpt.com/");
    expect(chat.window.eval(pageCall(chatIsIdle, '[data-testid="stop-button"]', "#prompt-textarea"))).toBe(true);
    expect(chat.window.eval(pageCall(chatIsIdle, "form", "#prompt-textarea"))).toBe(false);
  });
});
