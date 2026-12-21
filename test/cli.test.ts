import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rec } from "./helpers.js";

const cli = join(import.meta.dirname, "..", "dist", "cli.js");

describe("report input paths", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "citation tracker "));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("reads CRLF records in filename order whether the shell expands *.jsonl or not", () => {
    const first = join(dir, "01 data.jsonl");
    const last = join(dir, "02 data.jsonl");
    const output = join(dir, "my summary.json");
    writeFileSync(last, JSON.stringify(rec({ query: "retry" })) + "\r\n");
    const original = [rec({ query: "retry", error: "timeout" }), rec({ query: "kept" })];
    writeFileSync(first, original.map((r) => JSON.stringify(r)).join("\r\n"));
    writeFileSync(join(dir, "other.txt"), JSON.stringify(rec({ query: "unrelated" })));
    mkdirSync(join(dir, "folder.jsonl"));

    const report = (args: string[]) => {
      execFileSync(process.execPath, [cli, "report", ...args, "--format", "json", "--out", output], { timeout: 10_000 });
      const result = JSON.parse(readFileSync(output, "utf8"));
      rmSync(output);
      return result;
    };
    const explicit = report(["--input", first, "-i", last]);
    expect(explicit).toMatchObject({ lookups: 2, ok: 2, errors: 0 });
    expect(report(["--input", join(dir, "*.jsonl")])).toEqual(explicit);
    expect(report(["--input", first, last])).toEqual(explicit);
    expect(report(["-i", first, last, "--input", first])).toMatchObject({ lookups: 2, ok: 1, errors: 1 });
  });

  it("reports an unmatched *.jsonl pattern as a usage error", () => {
    const result = spawnSync(process.execPath, [cli, "report", "-i", join(dir, "*.jsonl")], { encoding: "utf8", timeout: 10_000 });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("no files match");
  });
});
