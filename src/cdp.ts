/**
 * Minimal Chrome DevTools Protocol client.
 *
 * Talks to a Chrome the user launched with --remote-debugging-port. It never
 * launches or configures a browser itself.
 */
import WebSocket from "ws";

export interface CdpTarget {
  id: string;
  type: string;
  url: string;
  title: string;
  webSocketDebuggerUrl: string;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Whether a CDP endpoint is on this machine. CDP grants full control of the browser. */
export function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(endpoint).hostname);
  } catch {
    return false;
  }
}

export class CdpClient {
  private ws: WebSocket | undefined;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly handlers = new Map<string, Set<(params: unknown) => void>>();

  constructor(
    private readonly wsUrl: string,
    private readonly commandTimeoutMs = 30_000,
  ) {}

  /** Check that a DevTools endpoint answers; returns the browser's version string. */
  static async browserVersion(endpoint: string): Promise<string> {
    let res: Response;
    try {
      res = await fetch(new URL("/json/version", endpoint), { signal: AbortSignal.timeout(5_000) });
    } catch {
      throw new Error(
        `cannot reach Chrome DevTools at ${endpoint}. Start Chrome with --remote-debugging-port ` +
          "(see the README) or set cdp.endpoint in your config.",
      );
    }
    if (!res.ok) throw new Error(`DevTools endpoint ${endpoint} answered HTTP ${res.status}`);
    const info = (await res.json()) as { Browser?: string };
    return info.Browser ?? "unknown browser";
  }

  static async listPages(endpoint: string): Promise<CdpTarget[]> {
    const res = await fetch(new URL("/json/list", endpoint));
    if (!res.ok) throw new Error(`CDP /json/list failed: HTTP ${res.status}`);
    const targets = (await res.json()) as CdpTarget[];
    return targets.filter((t) => t.type === "page");
  }

  static async newPage(endpoint: string, url: string): Promise<CdpTarget> {
    const target = new URL(`/json/new?${encodeURIComponent(url)}`, endpoint);
    // Recent Chrome requires PUT for /json/new; older versions accept GET.
    let res = await fetch(target, { method: "PUT" });
    if (!res.ok) res = await fetch(target);
    if (!res.ok) throw new Error(`CDP /json/new failed: HTTP ${res.status}`);
    return (await res.json()) as CdpTarget;
  }

  static async closePage(endpoint: string, id: string): Promise<void> {
    await fetch(new URL(`/json/close/${encodeURIComponent(id)}`, endpoint));
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl, { perMessageDeflate: false });
      this.ws = ws;
      ws.once("open", () => resolve());
      ws.once("error", reject);
      ws.on("message", (data: WebSocket.RawData) => this.onMessage(data.toString()));
      ws.on("close", () => {
        for (const [, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new Error("CDP connection closed"));
        }
        this.pending.clear();
      });
    });
  }

  private onMessage(raw: string): void {
    let msg: { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message: string } };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    } else if (msg.method) {
      for (const h of this.handlers.get(msg.method) ?? []) h(msg.params);
    }
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error("CDP not connected"));
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, this.commandTimeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method: string, handler: (params: unknown) => void): () => void {
    const set = this.handlers.get(method) ?? new Set();
    set.add(handler);
    this.handlers.set(method, set);
    return () => set.delete(handler);
  }

  /** Navigate and wait for the frame to stop loading (capped by timeoutMs). */
  async navigate(url: string, timeoutMs = 20_000): Promise<void> {
    await this.send("Page.enable");
    const loaded = new Promise<void>((resolve) => {
      const timer = setTimeout(done, timeoutMs);
      const off = this.on("Page.loadEventFired", done);
      function done() {
        clearTimeout(timer);
        off();
        resolve();
      }
    });
    await this.send("Page.navigate", { url });
    await loaded;
  }

  /** Evaluate an expression in the page and return its JSON value. */
  async evaluate<R = unknown>(expression: string): Promise<R> {
    const res = await this.send<{
      result: { value?: unknown };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    }>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    }
    return res.result.value as R;
  }

  close(): void {
    this.ws?.close();
  }
}

/** Reuse an open tab whose URL starts with `urlPrefix`, or open a new one. */
export async function findOrOpenPage(endpoint: string, urlPrefix: string, initialUrl: string): Promise<CdpTarget> {
  const pages = await CdpClient.listPages(endpoint);
  return pages.find((p) => p.url.startsWith(urlPrefix)) ?? CdpClient.newPage(endpoint, initialUrl);
}

export async function withPage<T>(target: CdpTarget, fn: (client: CdpClient) => Promise<T>): Promise<T> {
  const client = new CdpClient(target.webSocketDebuggerUrl);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    client.close();
  }
}
