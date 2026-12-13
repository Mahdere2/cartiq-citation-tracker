/** The answer engines the tracker can query, and how to drive each one over CDP. */
import { type CdpClient, findOrOpenPage, withPage } from "../cdp.js";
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
} from "./extractors.js";

export const ENGINE_IDS = ["google-aio", "bing-copilot", "perplexity", "chatgpt", "claude", "gemini"] as const;
export type EngineId = (typeof ENGINE_IDS)[number];

interface EngineBase {
  id: EngineId;
  label: string;
  /** Domains that belong to the engine itself and are never counted as citations. */
  ownDomains: string[];
  extract: Extractor;
  /** Tabs whose URL starts with this are reused. */
  urlPrefix: string;
}

/** Engines answered by loading a results URL. */
interface UrlEngine extends EngineBase {
  mode: "url";
  searchUrl: (query: string) => string;
  /** Time to let the answer render after the load event. */
  settleMs: number;
}

/** Engines answered by typing into a chat composer; usually need you to be signed in. */
interface ChatEngine extends EngineBase {
  mode: "chat";
  startUrl: string;
  composer: string;
  send: string;
  /** Present while the answer is still streaming. */
  busy: string;
  pollMs: number;
  maxWaitMs: number;
}

export type Engine = UrlEngine | ChatEngine;

export const ENGINES: Record<EngineId, Engine> = {
  "google-aio": {
    id: "google-aio",
    label: "Google AI Overviews",
    mode: "url",
    urlPrefix: "https://www.google.",
    searchUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}&hl=en`,
    settleMs: 3_000,
    ownDomains: ["google.*", "gstatic.com", "googleusercontent.com"],
    extract: extractGoogleAio,
  },
  "bing-copilot": {
    id: "bing-copilot",
    label: "Bing (Copilot answers)",
    mode: "url",
    urlPrefix: "https://www.bing.com/",
    searchUrl: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
    settleMs: 4_000,
    ownDomains: ["bing.com", "microsoft.com"],
    extract: extractBingCopilot,
  },
  perplexity: {
    id: "perplexity",
    label: "Perplexity",
    mode: "url",
    urlPrefix: "https://www.perplexity.ai/",
    searchUrl: (q) => `https://www.perplexity.ai/search?q=${encodeURIComponent(q)}`,
    settleMs: 10_000,
    ownDomains: ["perplexity.ai"],
    extract: extractPerplexity,
  },
  chatgpt: {
    id: "chatgpt",
    label: "ChatGPT",
    mode: "chat",
    urlPrefix: "https://chatgpt.com/",
    startUrl: "https://chatgpt.com/",
    composer: '#prompt-textarea, div[contenteditable="true"][role="textbox"]',
    send: 'button[data-testid="send-button"]',
    busy: 'button[data-testid="stop-button"]',
    pollMs: 2_000,
    maxWaitMs: 90_000,
    ownDomains: ["chatgpt.com", "openai.com", "oaiusercontent.com"],
    extract: extractChatgpt,
  },
  claude: {
    id: "claude",
    label: "Claude",
    mode: "chat",
    urlPrefix: "https://claude.ai/",
    startUrl: "https://claude.ai/new",
    composer: 'div[contenteditable="true"]',
    send: 'button[aria-label*="Send"]',
    busy: '[data-is-streaming="true"], button[aria-label*="Stop"]',
    pollMs: 2_500,
    maxWaitMs: 90_000,
    ownDomains: ["claude.ai", "anthropic.com"],
    extract: extractClaude,
  },
  gemini: {
    id: "gemini",
    label: "Gemini",
    mode: "chat",
    urlPrefix: "https://gemini.google.com/",
    startUrl: "https://gemini.google.com/app",
    composer: '.ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"]',
    send: 'button[aria-label*="Send"], button.send-button',
    busy: 'button[aria-label*="Stop"], .loading-indicator',
    pollMs: 2_500,
    maxWaitMs: 90_000,
    ownDomains: ["google.*", "gstatic.com", "googleusercontent.com"],
    extract: extractGemini,
  },
};

export function isEngineId(value: string): value is EngineId {
  return (ENGINE_IDS as readonly string[]).includes(value);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function askChat(c: CdpClient, engine: ChatEngine, query: string): Promise<void> {
  await c.navigate(engine.startUrl);
  await sleep(2_500);
  const submitted = await c.evaluate<boolean>(pageCall(submitToComposer, query, engine.composer, engine.send));
  if (!submitted) throw new Error(`no chat composer found on ${engine.startUrl} (are you signed in?)`);
  // Give the UI a moment to switch into its streaming state before polling.
  await sleep(engine.pollMs);
  const deadline = Date.now() + engine.maxWaitMs;
  while (Date.now() < deadline) {
    if (await c.evaluate<boolean>(pageCall(chatIsIdle, engine.busy, engine.composer))) return;
    await sleep(engine.pollMs);
  }
  throw new Error(`answer did not finish within ${engine.maxWaitMs / 1000}s`);
}

/** Ask one engine one query in the user's browser and return what its page shows. */
export async function queryEngine(engine: Engine, query: string, cdpEndpoint: string): Promise<RawExtraction> {
  const initial = engine.mode === "url" ? engine.searchUrl(query) : engine.startUrl;
  const page = await findOrOpenPage(cdpEndpoint, engine.urlPrefix, initial);
  return withPage(page, async (c) => {
    if (engine.mode === "url") {
      await c.navigate(engine.searchUrl(query));
      await sleep(engine.settleMs);
    } else {
      await askChat(c, engine, query);
    }
    return c.evaluate<RawExtraction>(pageCall(engine.extract));
  });
}
