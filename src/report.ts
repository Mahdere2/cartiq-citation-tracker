/** Summaries over lookup records. */
import { type LookupRecord, latestPerLookup } from "./records.js";

export interface EngineSummary {
  engine: string;
  lookups: number;
  ok: number;
  errors: number;
  answers: number;
  avgAnswerCitations: number;
  /** Successful lookups whose AI answer cited at least one target. */
  answersCitingTargets: number;
  avgLatencyMs: number;
}

export interface TagGroup {
  value: string;
  /** Distinguish a missing tag from the literal string "(none)". */
  missing: boolean;
  lookups: number;
  ok: number;
  answers: number;
  /** Fraction of successful lookups with an answer, or null if all failed. */
  answerRate: number | null;
  /** Successful lookups citing each target, matching the overall target counts. */
  targetCited: Record<string, number>;
}

export interface Summary {
  lookups: number;
  ok: number;
  errors: number;
  dates: string[];
  targets: string[];
  engines: EngineSummary[];
  byTag?: { key: string; groups: TagGroup[] };
  /** target -> engine -> lookups where the AI answer cited it */
  targetCited: Record<string, Record<string, number>>;
  /** target -> engine -> lookups where it appeared in classic results */
  targetInResults: Record<string, Record<string, number>>;
  /** Domains cited by AI answers: in how many lookups each appeared. */
  topDomains: { domain: string; lookups: number; target: string | null }[];
  /** query -> engine -> status */
  matrix: { query: string; cells: Record<string, "cited" | "results" | "none" | "no-answer" | "error"> }[];
  failures: { engine: string; query: string; error: string }[];
}

const round = (n: number, places = 1) => Math.round(n * 10 ** places) / 10 ** places;

function groupByTag(records: readonly LookupRecord[], key: string, targets: readonly string[]): TagGroup[] {
  const buckets = new Map<string | undefined, LookupRecord[]>();
  for (const r of records) {
    const tag = r.tags && Object.hasOwn(r.tags, key) ? r.tags[key] : undefined;
    const value = typeof tag === "string" ? tag : undefined;
    const bucket = buckets.get(value);
    if (bucket) bucket.push(r);
    else buckets.set(value, [r]);
  }
  return [...buckets]
    .map(([value, rows]) => {
      const ok = rows.filter((r) => !r.error);
      const answers = ok.filter((r) => r.answer_found).length;
      return {
        value: value ?? "(none)",
        missing: value === undefined,
        lookups: rows.length,
        ok: ok.length,
        answers,
        answerRate: ok.length ? answers / ok.length : null,
        targetCited: Object.fromEntries(targets.map((t) => [t, ok.filter((r) => r.targets_cited.includes(t)).length])),
      };
    })
    .sort((a, b) => Number(a.missing) - Number(b.missing) || a.value.localeCompare(b.value));
}

export function summarize(
  input: readonly LookupRecord[],
  opts: { targets?: readonly string[]; top?: number; byTag?: string } = {},
): Summary {
  const records = latestPerLookup(input);
  const ok = records.filter((r) => !r.error);
  const engines = [...new Set(records.map((r) => r.engine))].sort();
  const targets = [
    ...new Set([
      ...(opts.targets ?? []),
      ...records.flatMap((r) => r.citations.flatMap((c) => (c.target ? [c.target] : []))),
    ]),
  ].sort();

  const engineSummaries = engines.map((engine): EngineSummary => {
    const all = records.filter((r) => r.engine === engine);
    const good = all.filter((r) => !r.error);
    const answered = good.filter((r) => r.answer_found);
    const answerCites = answered.map((r) => r.citations.filter((c) => c.kind === "answer").length);
    return {
      engine,
      lookups: all.length,
      ok: good.length,
      errors: all.length - good.length,
      answers: answered.length,
      avgAnswerCitations: answered.length ? round(answerCites.reduce((a, b) => a + b, 0) / answered.length) : 0,
      answersCitingTargets: good.filter((r) => r.targets_cited.length > 0).length,
      avgLatencyMs: good.length ? Math.round(good.reduce((a, r) => a + r.latency_ms, 0) / good.length) : 0,
    };
  });

  const targetCited: Summary["targetCited"] = {};
  const targetInResults: Summary["targetInResults"] = {};
  for (const t of targets) {
    targetCited[t] = {};
    targetInResults[t] = {};
    for (const e of engines) {
      targetCited[t][e] = ok.filter((r) => r.engine === e && r.targets_cited.includes(t)).length;
      targetInResults[t][e] = ok.filter((r) => r.engine === e && r.targets_in_results.includes(t)).length;
    }
  }

  const domainCounts = new Map<string, { lookups: number; target: string | null }>();
  for (const r of ok) {
    const seen = new Set<string>();
    for (const c of r.citations) {
      if (c.kind !== "answer" || seen.has(c.domain)) continue;
      seen.add(c.domain);
      const entry = domainCounts.get(c.domain) ?? { lookups: 0, target: c.target };
      entry.lookups++;
      domainCounts.set(c.domain, entry);
    }
  }
  const topDomains = [...domainCounts.entries()]
    .map(([domain, v]) => ({ domain, ...v }))
    .sort((a, b) => b.lookups - a.lookups || a.domain.localeCompare(b.domain))
    .slice(0, opts.top ?? 25);

  const queries = [...new Set(records.map((r) => r.query))];
  const matrix = queries.map((query) => {
    const cells: Summary["matrix"][number]["cells"] = {};
    for (const r of records.filter((x) => x.query === query)) {
      cells[r.engine] = r.error
        ? "error"
        : r.targets_cited.length
          ? "cited"
          : r.targets_in_results.length
            ? "results"
            : r.answer_found
              ? "none"
              : "no-answer";
    }
    return { query, cells };
  });

  const summary: Summary = {
    lookups: records.length,
    ok: ok.length,
    errors: records.length - ok.length,
    dates: [...new Set(records.map((r) => r.date))].sort(),
    targets,
    engines: engineSummaries,
    targetCited,
    targetInResults,
    topDomains,
    matrix,
    failures: records.filter((r) => r.error).map((r) => ({ engine: r.engine, query: r.query, error: r.error ?? "" })),
  };
  if (opts.byTag !== undefined) summary.byTag = { key: opts.byTag, groups: groupByTag(records, opts.byTag, targets) };
  return summary;
}

const md = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function renderMarkdown(s: Summary): string {
  const out: string[] = [];
  const range = s.dates.length ? (s.dates.length === 1 ? s.dates[0] : `${s.dates[0]} to ${s.dates[s.dates.length - 1]}`) : "no data";
  out.push("# AI citation report", "");
  out.push(`- Dates: ${range}`);
  out.push(`- Lookups: ${s.lookups} (${s.ok} ok, ${s.errors} errors)`);
  out.push(`- Targets: ${s.targets.length ? s.targets.join(", ") : "none configured"}`, "");

  out.push("## By engine", "");
  out.push("| engine | lookups | ok | errors | AI answers | avg cited sources | answers citing a target | avg latency |");
  out.push("|---|---|---|---|---|---|---|---|");
  for (const e of s.engines) {
    out.push(
      `| ${e.engine} | ${e.lookups} | ${e.ok} | ${e.errors} | ${e.answers} | ${e.avgAnswerCitations} | ${e.answersCitingTargets} | ${(e.avgLatencyMs / 1000).toFixed(1)}s |`,
    );
  }
  out.push("");

  if (s.byTag) {
    out.push("## By tag", "");
    out.push("Answer rate uses successful lookups. Target columns count successful lookups with a citation to that target.", "");
    const columns = [md(s.byTag.key), "lookups", "ok", "answer rate", ...s.targets.map(md)];
    out.push(`| ${columns.join(" | ")} |`, `|${columns.map(() => "---").join("|")}|`);
    for (const g of s.byTag.groups) {
      const value = !g.missing && g.value === "(none)" ? '"(none)"' : md(g.value);
      const rate = g.answerRate === null ? "—" : `${round(g.answerRate * 100)}%`;
      const cells = [value, g.lookups, g.ok, rate, ...s.targets.map((t) => g.targetCited[t])];
      out.push(`| ${cells.join(" | ")} |`);
    }
    out.push("");
  }

  if (s.targets.length) {
    const engines = s.engines.map((e) => e.engine);
    out.push("## Targets", "");
    out.push("Lookups where the AI answer cited the target, with appearances in classic results in brackets.", "");
    out.push(`| target | ${engines.join(" | ")} |`);
    out.push(`|---|${engines.map(() => "---").join("|")}|`);
    for (const t of s.targets) {
      out.push(`| ${t} | ${engines.map((e) => `${s.targetCited[t]?.[e] ?? 0} (${s.targetInResults[t]?.[e] ?? 0})`).join(" | ")} |`);
    }
    out.push("");
  }

  out.push("## Most cited domains", "");
  if (s.topDomains.length) {
    out.push("| domain | lookups citing it | target |", "|---|---|---|");
    for (const d of s.topDomains) out.push(`| ${d.domain} | ${d.lookups} | ${d.target ? "yes" : ""} |`);
  } else {
    out.push("No AI answer cited any source.");
  }
  out.push("");

  const engines = s.engines.map((e) => e.engine);
  out.push("## By query", "");
  out.push("`cited`: the AI answer cited a target. `results`: a target ranked in classic results only. `none`: an answer without targets. `no-answer`: no AI answer shown.", "");
  out.push(`| query | ${engines.join(" | ")} |`);
  out.push(`|---|${engines.map(() => "---").join("|")}|`);
  for (const row of s.matrix) out.push(`| ${md(row.query)} | ${engines.map((e) => row.cells[e] ?? "").join(" | ")} |`);
  out.push("");

  if (s.failures.length) {
    out.push("## Errors", "");
    for (const f of s.failures.slice(0, 50)) out.push(`- ${f.engine}: ${md(f.query)}: ${md(f.error)}`);
    out.push("");
  }
  return out.join("\n");
}
