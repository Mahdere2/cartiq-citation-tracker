#!/usr/bin/env node
/** citation-tracker: which domains do AI answer engines cite for your queries? */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { CdpClient } from "./cdp.js";
import { ConfigError, loadConfig } from "./config.js";
import { ENGINE_IDS, ENGINES, type EngineId, isEngineId } from "./engines/index.js";
import { latestPerLookup, parseJsonl, toCsv } from "./records.js";
import { renderMarkdown, summarize } from "./report.js";
import { defaultDeps, planLookups, runLookups } from "./runner.js";

const VERSION = "0.1.0";

const HELP = `citation-tracker ${VERSION}

Record which domains AI answer engines cite for your queries, using a Chrome
you launched yourself with --remote-debugging-port. Read the responsible-use
section of the README before running it.

Usage:
  citation-tracker run --config <file> [--engines a,b] [--max-lookups n] [--dry-run]
  citation-tracker report --input <file.jsonl> [--input ...] [--config <file>] [--format md|json] [--out <file>]
  citation-tracker csv --input <file.jsonl> [--input ...] [--out <file>]
  citation-tracker engines

Commands:
  run      run every (query, engine) lookup not yet done today; appends to
           <output.dir>/<date>.jsonl and rewrites <date>.csv
  report   summarise one or more JSONL files (Markdown by default); --config
           adds configured targets that were never cited
  csv      convert JSONL to CSV, one row per cited URL
  engines  list supported engines

For report and csv, repeat --input or use --input "citation-data/*.jsonl".
`;

function fail(message: string): never {
  console.error(`citation-tracker: ${message}`);
  process.exit(2);
}

function engineFilter(value: string | undefined): EngineId[] | undefined {
  if (!value) return undefined;
  return value.split(",").map((e) => {
    const id = e.trim();
    if (!isEngineId(id)) fail(`unknown engine "${id}"; known: ${ENGINE_IDS.join(", ")}`);
    return id;
  });
}

// A shell may pass several filenames for a single --input *.jsonl. Keep the
// order of repeated flags, since the last record for a lookup wins.
function inputArgs(args: string[]): string[] {
  const result: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    result.push(arg);
    if ((arg === "--input" || arg === "-i") && args[i + 1]?.endsWith(".jsonl")) {
      result.push(args[++i]!);
      while (args[i + 1]?.endsWith(".jsonl") && !args[i + 1]!.startsWith("-")) result.push("--input", args[++i]!);
    }
  }
  return result;
}

// Windows and quoted patterns arrive literally. Only expand the documented
// filename pattern, never wildcards in directory names.
function inputFiles(path: string): string[] {
  if (basename(path) !== "*.jsonl") return [path];
  const dir = dirname(path);
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && !f.name.startsWith(".") && f.name.endsWith(".jsonl"))
    .map((f) => join(dir, f.name))
    .sort();
  if (!files.length) fail(`no files match ${path}`);
  return files;
}

function readInputs(inputs: string[] | undefined) {
  if (!inputs?.length) fail("--input <file.jsonl> is required");
  return latestPerLookup(inputs.flatMap(inputFiles).flatMap((p) => parseJsonl(readFileSync(p, "utf8"))));
}

function emit(text: string, out: string | undefined) {
  if (out) writeFileSync(out, text);
  else process.stdout.write(text);
}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (!command || command === "-h" || command === "--help" || command === "help") {
    process.stdout.write(HELP);
    return;
  }
  if (command === "-v" || command === "--version") {
    console.log(VERSION);
    return;
  }

  const { values } = parseArgs({
    args: command === "report" || command === "csv" ? inputArgs(rest) : rest,
    options: {
      config: { type: "string", short: "c" },
      engines: { type: "string" },
      "max-lookups": { type: "string" },
      "dry-run": { type: "boolean" },
      input: { type: "string", short: "i", multiple: true },
      format: { type: "string" },
      out: { type: "string", short: "o" },
    },
    allowPositionals: false,
  });

  switch (command) {
    case "run": {
      if (!values.config) fail("--config <file> is required");
      const config = loadConfig(values.config);
      const engines = engineFilter(values.engines);
      const maxLookups = values["max-lookups"] === undefined ? undefined : Number(values["max-lookups"]);
      if (maxLookups !== undefined && (!Number.isInteger(maxLookups) || maxLookups < 1)) {
        fail("--max-lookups must be a positive integer");
      }
      if (values["dry-run"]) {
        for (const p of planLookups(config, engines)) console.log(`${p.engine}\t${p.query}`);
        return;
      }
      try {
        console.error(`connected to ${await CdpClient.browserVersion(config.cdp.endpoint)}`);
      } catch (e) {
        fail((e as Error).message);
      }
      let stop = false;
      process.once("SIGINT", () => {
        stop = true;
        console.error("stopping after the current lookup (Ctrl-C again to abort)");
        process.once("SIGINT", () => process.exit(130));
      });
      const result = await runLookups(config, { engines, maxLookups }, { ...defaultDeps, stopped: () => stop });
      console.error(
        `done: ${result.attempted} lookups (${result.errors} errors), ${result.skipped} skipped, ${result.remaining} remaining\n` +
          `  ${result.jsonlPath}\n  ${result.csvPath}`,
      );
      return;
    }
    case "report": {
      const records = readInputs(values.input);
      const targets = values.config ? loadConfig(values.config).targets : [];
      const summary = summarize(records, { targets });
      const format = values.format ?? "md";
      if (format === "json") emit(JSON.stringify(summary, null, 2) + "\n", values.out);
      else if (format === "md") emit(renderMarkdown(summary), values.out);
      else fail(`unknown --format "${format}" (md or json)`);
      return;
    }
    case "csv": {
      emit(toCsv(readInputs(values.input)), values.out);
      return;
    }
    case "engines": {
      for (const id of ENGINE_IDS) {
        const e = ENGINES[id];
        console.log(`${id.padEnd(14)}${e.label}${e.mode === "chat" ? " (chat UI; sign in first)" : ""}`);
      }
      return;
    }
    default:
      fail(`unknown command "${command}"; see --help`);
  }
}

main(process.argv.slice(2)).catch((e) => {
  if (e instanceof ConfigError) fail(e.message);
  if (e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS")) fail(e.message);
  console.error(e);
  process.exit(1);
});
