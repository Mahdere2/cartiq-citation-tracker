# citation-tracker

Which domains do AI answer engines cite when people ask about your topic? `citation-tracker` asks Google AI Overviews, Bing, Perplexity, ChatGPT, Claude and Gemini a list of queries **in a Chrome you launch and control yourself**, records every source each answer cites, and tells you how often your domains (or anyone's) show up.

- Your queries and target domains live in a JSON config file.
- Each lookup is appended to a JSONL file (and mirrored to CSV, one row per cited URL).
- `citation-tracker report` summarises one or many runs: per-engine answer and citation rates, how often each target is cited, the most cited domains, and a query-by-engine matrix.

## Responsible use: read this first

**Automated access to search engines and AI assistants may violate their terms of service.** Most of these services prohibit or restrict automated querying, scraping or the use of bots, and some may suspend accounts that do it. This tool drives a real browser on your machine, but that does not make automated use permitted.

- **You are responsible** for checking and complying with the terms of every service you point this at, and with the laws that apply to you. The authors and CartIQ accept no liability for how you use it.
- **Prefer official APIs** where they exist. Several engines offer search or answer APIs with citation data; use those for anything beyond small, occasional, personal measurement.
- **Keep volume low.** The defaults are deliberately slow: at least 20 seconds (plus up to 10 seconds of random jitter) between lookups, and at most 50 lookups per run. The delay can not be set below 5 seconds. Do not run it in parallel or around the clock.
- **Do not use it to collect personal data**, to get around paywalls, rate limits or access controls, or to overload any service.
- Answers are third-party content. Store only what you need (`output.answerChars` controls how much answer text is kept; set it to `0` to keep none) and do not republish it.
- Results vary by account, location, language, time and A/B tests. Treat them as a sample, not a ranking.

## Requirements

- Node.js 20 or newer.
- Google Chrome or Chromium, started by you with remote debugging enabled.

## Install

```sh
git clone https://github.com/cartiq-ai/cartiq-citation-tracker
cd citation-tracker
npm install          # also builds dist/
npx citation-tracker --help    # or: npm link, then citation-tracker --help
```

Or run it straight from GitHub without cloning:

```sh
npx github:cartiq-ai/cartiq-citation-tracker --help
```

## Start Chrome

Use a separate profile so the tracker never touches your everyday browsing session:

```sh
# Linux
google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/.citation-tracker-chrome"
# macOS
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port=9222 --user-data-dir="$HOME/.citation-tracker-chrome"
# Windows (PowerShell)
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="$env:USERPROFILE\.citation-tracker-chrome"
```

The DevTools port gives full control of that browser to anything that can reach it, so it should only listen on this machine (Chrome's default). The tracker refuses non-local endpoints unless you set `"allowRemote": true`.

The chat engines (`chatgpt`, `claude`, `gemini`) need you to be signed in in that profile; sign in by hand before running. Solve any consent or verification prompt by hand too: the tracker does not attempt to bypass them.

## Configure

Copy `config.example.json` and edit it:

```json
{
  "targets": ["example.com", "example.org"],
  "engines": ["google-aio", "bing-copilot", "perplexity"],
  "queries": [
    "best wireless earbuds",
    { "query": "best running shoes for flat feet", "tags": { "topic": "footwear" } },
    { "query": "is a robot vacuum worth it", "tags": { "topic": "home" }, "engines": ["perplexity"] }
  ],
  "cdp": { "endpoint": "http://127.0.0.1:9222" },
  "rateLimit": { "delayMs": 20000, "jitterMs": 10000, "maxLookupsPerRun": 50 },
  "output": { "dir": "./citation-data", "answerChars": 500, "maxCitations": 15 }
}
```

| key | default | meaning |
|---|---|---|
| `targets` | required | domains to watch; subdomains count (`example.com` matches `shop.example.com`) |
| `queries` | required | strings, or objects with `query`, optional `tags` (copied into every record) and `engines` |
| `engines` | `google-aio`, `bing-copilot`, `perplexity` | see `citation-tracker engines` |
| `cdp.endpoint` | `http://127.0.0.1:9222` | Chrome's remote-debugging endpoint |
| `rateLimit.delayMs` | `20000` | wait between lookups (minimum 5000) |
| `rateLimit.jitterMs` | `10000` | extra random wait, 0 to this |
| `rateLimit.maxLookupsPerRun` | `50` | hard cap per run; the next run continues where this one stopped |
| `output.dir` | `./citation-data` | relative to the config file |
| `output.answerChars` | `500` | answer text kept per lookup (0 for none) |
| `output.maxCitations` | `15` | per kind (answer citations, classic results) |

## Run

```sh
citation-tracker run --config my-config.json --dry-run     # list the lookups, touch nothing
citation-tracker run --config my-config.json               # writes citation-data/<date>.jsonl and .csv
citation-tracker run --config my-config.json --engines perplexity --max-lookups 10
```

A run skips lookups already recorded successfully today, so you can stop it (Ctrl-C finishes the current lookup) and run it again. Failed lookups are retried on the next run.

## Report

```sh
citation-tracker report --input citation-data/2026-01-15.jsonl --config my-config.json
citation-tracker report --input citation-data/2026-01-15.jsonl --by-tag topic
citation-tracker report --input citation-data/*.jsonl --format json --out summary.json
citation-tracker csv --input citation-data/2026-01-15.jsonl --out citations.csv
```

Use `--by-tag topic` to compare queries tagged with values such as `audio` and `coffee`.
The extra table shows total and successful lookups and the percentage of successful
lookups with a detected answer. A retry replaces the earlier lookup. As in the Targets
table, each target counts once per successful lookup with a citation, even if the
extractor found source links but could not detect the answer text. Classic results
are excluded.

Missing tags appear as `(none)`. With `--format json`, `byTag.key` names the tag and
`byTag.groups` contains one row per value. Each row includes `missing`, `targetCited`
and an `answerRate` between 0 and 1. If every lookup in a group failed, the rate is
`null` in JSON and a dash in Markdown.

## Output

One JSON object per lookup:

```json
{
  "date": "2026-01-15",
  "timestamp": "2026-01-15T10:04:12.511Z",
  "engine": "perplexity",
  "query": "best wireless earbuds",
  "tags": { "topic": "audio" },
  "answer_found": true,
  "answer_snippet": "Look for a secure fit, at least six hours of battery...",
  "citations": [
    { "rank": 1, "kind": "answer", "url": "https://example.org/earbuds/codecs", "title": "Codec explainer", "domain": "example.org", "target": "example.org" },
    { "rank": 2, "kind": "answer", "url": "https://audio-reviews.example/best-earbuds", "title": "Audio Reviews", "domain": "audio-reviews.example", "target": null }
  ],
  "targets_cited": ["example.org"],
  "targets_in_results": [],
  "related_questions": ["Which codec has the lowest latency?"],
  "latency_ms": 11873
}
```

- `kind: "answer"` is a source cited by the AI answer; `kind: "organic"` is a classic ranked result shown beside it (Google and Bing only). A URL cited by the answer is not repeated as a result.
- Links to the engine's own properties are dropped; Google and Bing redirect links are unwrapped; `utm_*` parameters and `#fragments` are removed.
- A failed lookup has an `error` and no citations.

The CSV has one row per citation (`date, engine, query, tags, kind, rank, domain, target, url, title, answer_found, error`).

## How it works and its limits

Each engine is a URL to load or a chat composer to type into, plus a small DOM extractor (`src/engines/extractors.ts`) that runs inside the page over the Chrome DevTools Protocol. The same extractors are unit-tested against hand-written HTML fixtures in `test/fixtures`.

Engines change their markup often. When an extractor stops finding answers, update its selectors and the matching fixture together; pull requests are welcome. The tracker reports `answer_found: false` rather than guessing when it cannot find an answer.

## Development

```sh
npm install
npm run typecheck
npm test
npm run build
```

The tests use only the fixtures and never contact a real engine.

## License

[MIT](LICENSE). Security reports: [SECURITY.md](SECURITY.md).
