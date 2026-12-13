/**
 * DOM extractors, one per engine.
 *
 * Each function runs in two places: inside the live page (serialised with
 * `Function.prototype.toString` and sent over CDP `Runtime.evaluate`), and in
 * unit tests against hand-written HTML fixtures parsed by jsdom. So every
 * extractor must be self-contained: no imports, no references to anything
 * outside its own body, plain browser JavaScript only.
 *
 * Extractors only collect links and text. Normalising URLs, dropping the
 * engine's own links, de-duplicating and matching targets happens in Node
 * (see citations.ts), where it is easy to test.
 *
 * Selectors reflect each engine's markup at the time of writing and will
 * drift; update them together with the fixture that pins them.
 */

export interface RawExtraction {
  /** Whether an AI-generated answer was found on the page. */
  answerFound: boolean;
  answer: string;
  /** Links cited by the AI answer. */
  citations: { url: string; title: string }[];
  /** Classic ranked results shown next to the answer (search engines only). */
  organic: { url: string; title: string }[];
  related: string[];
}

export type Extractor = (doc: Document) => RawExtraction;

export function extractGoogleAio(doc: Document): RawExtraction {
  const text = (el: Element | null): string =>
    el ? String((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim() : "";
  const out: RawExtraction = { answerFound: false, answer: "", citations: [], organic: [], related: [] };
  const root = doc.querySelector('[data-attrid="AIOverview"], .gdsyc-container, [id^="alu_"], .LLSN7d');
  if (root) {
    out.answerFound = true;
    out.answer = text(root);
    root.querySelectorAll("a[href]").forEach((a) => {
      out.citations.push({ url: (a as HTMLAnchorElement).href, title: text(a) || a.getAttribute("aria-label") || "" });
    });
  }
  const container = doc.querySelector("#rso, #search") ?? doc.body;
  container.querySelectorAll("h3").forEach((h3) => {
    if (out.organic.length >= 10 || (root && root.contains(h3))) return;
    const link = h3.closest("a[href]") ?? h3.querySelector("a[href]");
    if (link) out.organic.push({ url: (link as HTMLAnchorElement).href, title: text(h3) });
  });
  doc.querySelectorAll(".related-question-pair, [jsname='r7A1Ue'], .wtAAuf").forEach((el) => {
    const t = text(el);
    if (t.endsWith("?") && out.related.length < 5) out.related.push(t);
  });
  return out;
}

export function extractBingCopilot(doc: Document): RawExtraction {
  const text = (el: Element | null): string =>
    el ? String((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim() : "";
  const out: RawExtraction = { answerFound: false, answer: "", citations: [], organic: [], related: [] };
  const root = doc.querySelector('#copilot_answer, .b_algo.b_ans, div[class*="copilot"]');
  if (root) {
    out.answerFound = true;
    out.answer = text(root);
    root.querySelectorAll("a[href]").forEach((a) => {
      out.citations.push({ url: (a as HTMLAnchorElement).href, title: text(a) });
    });
  }
  doc.querySelectorAll("#b_results > li.b_algo").forEach((li) => {
    if (out.organic.length >= 10 || (root && (root === li || root.contains(li)))) return;
    const a = li.querySelector("h2 a[href]");
    if (a) out.organic.push({ url: (a as HTMLAnchorElement).href, title: text(a) });
  });
  doc.querySelectorAll("#b_relatedSearches li a, .b_rs li a").forEach((a) => {
    if (out.related.length < 5) out.related.push(text(a));
  });
  return out;
}

export function extractPerplexity(doc: Document): RawExtraction {
  const text = (el: Element | null): string =>
    el ? String((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim() : "";
  const out: RawExtraction = { answerFound: false, answer: "", citations: [], organic: [], related: [] };
  const answers = doc.querySelectorAll('div[data-testid="answer"], div.prose, div[class*="prose"]');
  const last = answers[answers.length - 1] ?? null;
  if (last) {
    out.answerFound = true;
    out.answer = text(last);
  }
  doc.querySelectorAll("a[href]").forEach((a) => {
    const inAnswer = last ? last.contains(a) : false;
    const inSources = a.closest('[class*="source"], [class*="citation"], [data-testid*="source"]');
    if (inAnswer || inSources) {
      out.citations.push({ url: (a as HTMLAnchorElement).href, title: text(a) || a.getAttribute("title") || "" });
    }
  });
  doc.querySelectorAll('div[class*="related"] button, div[class*="related"] a, button[class*="related"]').forEach((el) => {
    const t = text(el);
    if (t.endsWith("?") && out.related.length < 5) out.related.push(t);
  });
  return out;
}

export function extractChatgpt(doc: Document): RawExtraction {
  const text = (el: Element | null): string =>
    el ? String((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim() : "";
  const out: RawExtraction = { answerFound: false, answer: "", citations: [], organic: [], related: [] };
  const msgs = doc.querySelectorAll('[data-message-author-role="assistant"]');
  const last = msgs[msgs.length - 1] ?? null;
  if (last) {
    out.answerFound = true;
    out.answer = text(last);
    last.querySelectorAll("a[href]").forEach((a) => {
      out.citations.push({ url: (a as HTMLAnchorElement).href, title: text(a) });
    });
  }
  doc.querySelectorAll('[data-testid*="citation"] a[href], a[data-testid*="citation"]').forEach((a) => {
    out.citations.push({ url: (a as HTMLAnchorElement).href, title: text(a) });
  });
  return out;
}

export function extractClaude(doc: Document): RawExtraction {
  const text = (el: Element | null): string =>
    el ? String((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim() : "";
  const out: RawExtraction = { answerFound: false, answer: "", citations: [], organic: [], related: [] };
  const msgs = doc.querySelectorAll('[data-testid="assistant-message"], .font-claude-message, [data-is-streaming]');
  const last = msgs[msgs.length - 1] ?? null;
  if (last) {
    out.answerFound = true;
    out.answer = text(last);
    last.querySelectorAll("a[href]").forEach((a) => {
      out.citations.push({ url: (a as HTMLAnchorElement).href, title: text(a) });
    });
  }
  doc.querySelectorAll('[class*="citation"] a[href], [class*="source"] a[href], [class*="reference"] a[href]').forEach((a) => {
    out.citations.push({ url: (a as HTMLAnchorElement).href, title: text(a) });
  });
  return out;
}

export function extractGemini(doc: Document): RawExtraction {
  const text = (el: Element | null): string =>
    el ? String((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim() : "";
  const out: RawExtraction = { answerFound: false, answer: "", citations: [], organic: [], related: [] };
  const responses = doc.querySelectorAll("model-response, .model-response-text, message-content");
  const last = responses[responses.length - 1] ?? null;
  if (last) {
    out.answerFound = true;
    out.answer = text(last);
    last.querySelectorAll("a[href]").forEach((a) => {
      out.citations.push({ url: (a as HTMLAnchorElement).href, title: text(a) });
    });
  }
  doc.querySelectorAll('[class*="citation"] a[href], [class*="source"] a[href]').forEach((a) => {
    out.citations.push({ url: (a as HTMLAnchorElement).href, title: text(a) });
  });
  return out;
}

/**
 * Put `query` into a chat composer (textarea or contenteditable) and press send.
 * Returns false when no composer was found. Runs in the page.
 */
export function submitToComposer(doc: Document, query: string, composerSelector: string, sendSelector: string): boolean {
  const win = doc.defaultView as (Window & typeof globalThis) | null;
  const box = doc.querySelector(composerSelector) as HTMLElement | null;
  if (!win || !box) return false;
  box.focus();
  if (box.tagName === "TEXTAREA") {
    // Use the native setter so frameworks that track the value notice the change.
    const setter = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) setter.call(box, query);
    else (box as HTMLTextAreaElement).value = query;
  } else {
    box.textContent = query;
  }
  box.dispatchEvent(new win.Event("input", { bubbles: true }));
  const send = doc.querySelector(sendSelector) as HTMLElement | null;
  if (send) {
    send.click();
  } else {
    box.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
  }
  return true;
}

/** Whether a chat UI has stopped streaming: no stop button, and the composer is usable. Runs in the page. */
export function chatIsIdle(doc: Document, busySelector: string, composerSelector: string): boolean {
  return !doc.querySelector(busySelector) && !!doc.querySelector(composerSelector);
}

/** A CDP expression that calls a self-contained page function with `document` and JSON arguments. */
export function pageCall(fn: (doc: Document, ...args: never[]) => unknown, ...args: unknown[]): string {
  const rest = args.map((a) => `, ${JSON.stringify(a)}`).join("");
  return `(${fn.toString()})(document${rest})`;
}
