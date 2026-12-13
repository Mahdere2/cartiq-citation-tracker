# Contributing

Issues and pull requests are welcome.

## Setup

```sh
npm install
npm run typecheck
npm test
```

## Fixing or adding an engine

1. Each engine is an entry in `src/engines/index.ts` (how to ask) and a DOM extractor in `src/engines/extractors.ts` (what to read).
2. Extractors run inside the page, serialised with `Function.prototype.toString`. Keep each one self-contained: no imports, no references to anything outside its body. The tests evaluate every extractor both directly and in serialised form to catch this.
3. Add or update a fixture in `test/fixtures`. **Write fixtures by hand** with invented text and `example.*` or `.example` domains that reproduce only the structure the extractor relies on. Do not commit saved copies of real result pages.
4. Add assertions in `test/extractors.test.ts`.

## Guidelines

- Keep the conservative rate-limit defaults. Changes that make the tool faster or harder to detect will not be accepted.
- Do not add code that bypasses CAPTCHAs, consent screens, logins or other access controls.
- Do not commit run output (`*.jsonl`, `*.csv`) or personal configs.

By contributing you agree that your contribution is licensed under the MIT License of this repository.
