import { describe, expect, it } from "vitest";
import { buildCitations, domainMatches, domainOf, isOwnDomain, matchTarget, normalizeUrl, targetsIn } from "../src/citations.js";

describe("domainOf", () => {
  it("strips www and lower-cases", () => {
    expect(domainOf("https://WWW.Example.com/a")).toBe("example.com");
    expect(domainOf("http://shop.example.com:8080/x")).toBe("shop.example.com");
  });
  it("is empty for non-http and garbage", () => {
    expect(domainOf("mailto:a@example.com")).toBe("");
    expect(domainOf("javascript:void(0)")).toBe("");
    expect(domainOf("not a url")).toBe("");
  });
});

describe("normalizeUrl", () => {
  it("unwraps Google redirects", () => {
    expect(normalizeUrl("https://www.google.com/url?q=https://example.org/a%3Fb%3D1&sa=U")).toBe("https://example.org/a?b=1");
    expect(normalizeUrl("https://www.google.co.uk/url?url=https://example.org/x")).toBe("https://example.org/x");
  });
  it("unwraps Bing click-tracking links", () => {
    const b64 = Buffer.from("https://example.net/review").toString("base64url");
    expect(normalizeUrl(`https://www.bing.com/ck/a?!&&p=1&u=a1${b64}&ntb=1`)).toBe("https://example.net/review");
  });
  it("drops fragments and utm parameters but keeps the rest", () => {
    expect(normalizeUrl("https://example.com/p?utm_source=chatgpt.com&id=7#:~:text=x")).toBe("https://example.com/p?id=7");
  });
  it("leaves unparseable input alone", () => {
    expect(normalizeUrl("::")).toBe("::");
  });
});

describe("domain matching", () => {
  it("matches a domain and its subdomains only", () => {
    expect(domainMatches("shop.example.com", "example.com")).toBe(true);
    expect(domainMatches("example.com", "www.example.com")).toBe(true);
    expect(domainMatches("badexample.com", "example.com")).toBe(false);
    expect(matchTarget("blog.example.com", ["example.org", "example.com"])).toBe("example.com");
    expect(matchTarget("example.net", ["example.com"])).toBeNull();
  });
  it("supports any-suffix patterns for engine domains", () => {
    expect(isOwnDomain("google.com", ["google.*"])).toBe(true);
    expect(isOwnDomain("maps.google.co.uk", ["google.*"])).toBe(true);
    expect(isOwnDomain("googleblog.example", ["google.*"])).toBe(false);
    expect(isOwnDomain("notgoogle.com", ["google.*"])).toBe(false);
    expect(isOwnDomain("help.openai.com", ["openai.com"])).toBe(true);
  });
});

describe("buildCitations", () => {
  const opts = { ownDomains: ["google.*"], targets: ["example.com"], max: 3 };
  it("filters, de-duplicates, ranks and tags targets", () => {
    const out = buildCitations(
      [
        { url: "https://www.google.com/search?q=x", title: "own" },
        { url: "https://example.org/a#frag", title: "  A \n title " },
        { url: "https://example.org/a", title: "dup" },
        { url: "ftp://example.org/file", title: "ftp" },
        { url: "https://shop.example.com/b", title: "B" },
        { url: "https://example.net/c", title: "C" },
        { url: "https://example.net/d", title: "D (over the cap)" },
      ],
      "answer",
      opts,
    );
    expect(out.map((c) => [c.rank, c.domain, c.target, c.title])).toEqual([
      [1, "example.org", null, "A title"],
      [2, "shop.example.com", "example.com", "B"],
      [3, "example.net", null, "C"],
    ]);
    expect(targetsIn(out)).toEqual(["example.com"]);
  });
});
