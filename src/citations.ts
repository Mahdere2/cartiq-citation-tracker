/** Pure helpers that turn raw links scraped from an answer page into citation records. */

export interface RawLink {
  url: string;
  title: string;
}

export type CitationKind = "answer" | "organic";

export interface Citation {
  /** 1-based position within its kind, after filtering and de-duplication. */
  rank: number;
  kind: CitationKind;
  url: string;
  title: string;
  domain: string;
  /** The configured target this domain belongs to, if any. */
  target: string | null;
}

/** Hostname without a leading `www.`, lower-cased; empty for anything that is not http(s). */
export function domainOf(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return "";
  }
}

function decodeBingTarget(u: string): string | null {
  // Bing click-tracking: u=a1<base64url of the destination>
  if (!u.startsWith("a1")) return null;
  try {
    const b64 = u.slice(2).replace(/-/g, "+").replace(/_/g, "/");
    const decoded = Buffer.from(b64, "base64").toString("utf8");
    return /^https?:\/\//.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * Unwrap search-engine redirect links to the page they point at, and drop the
 * fragment (including text fragments like `#:~:text=`) and `utm_*` tracking
 * parameters, neither of which changes which page was cited.
 */
export function normalizeUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const host = u.hostname.replace(/^www\./, "");
  if (/^google\.[a-z.]+$/.test(host) && u.pathname === "/url") {
    const target = u.searchParams.get("q") ?? u.searchParams.get("url");
    if (target && /^https?:\/\//.test(target)) return normalizeUrl(target);
  }
  if (host === "bing.com" && u.pathname === "/ck/a") {
    const target = decodeBingTarget(u.searchParams.get("u") ?? "");
    if (target) return normalizeUrl(target);
  }
  u.hash = "";
  for (const key of [...u.searchParams.keys()]) {
    if (key.toLowerCase().startsWith("utm_")) u.searchParams.delete(key);
  }
  return u.toString();
}

/** Whether `domain` is `suffix` or a subdomain of it. */
export function domainMatches(domain: string, suffix: string): boolean {
  const d = domain.toLowerCase();
  const s = suffix.toLowerCase().replace(/^www\./, "");
  return d === s || d.endsWith(`.${s}`);
}

/**
 * Whether `domain` belongs to the engine itself. A pattern ending in `.*`
 * matches any public suffix (`google.*` matches google.com and google.co.uk).
 */
export function isOwnDomain(domain: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => {
    if (!p.endsWith(".*")) return domainMatches(domain, p);
    const label = p.slice(0, -2).replace(/[.]/g, "\\.");
    return new RegExp(`(^|\\.)${label}\\.[a-z]{2,}(\\.[a-z]{2,})?$`).test(domain);
  });
}

/** The first configured target that `domain` belongs to. */
export function matchTarget(domain: string, targets: readonly string[]): string | null {
  return targets.find((t) => domainMatches(domain, t)) ?? null;
}

/**
 * Normalise, filter and rank one list of links.
 *
 * Drops non-http links, links to the engine's own properties (`ownDomains`) and
 * repeated URLs, then numbers what is left from 1 and caps it at `max`.
 */
export function buildCitations(
  links: readonly RawLink[],
  kind: CitationKind,
  opts: { ownDomains: readonly string[]; targets: readonly string[]; max: number },
): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const link of links) {
    const url = normalizeUrl(link.url);
    const domain = domainOf(url);
    if (!domain) continue;
    if (isOwnDomain(domain, opts.ownDomains)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({
      rank: out.length + 1,
      kind,
      url,
      title: link.title.replace(/\s+/g, " ").trim().slice(0, 200),
      domain,
      target: matchTarget(domain, opts.targets),
    });
    if (out.length >= opts.max) break;
  }
  return out;
}

/** Distinct targets among citations, in order of first appearance. */
export function targetsIn(citations: readonly Citation[]): string[] {
  return [...new Set(citations.flatMap((c) => (c.target ? [c.target] : [])))];
}
