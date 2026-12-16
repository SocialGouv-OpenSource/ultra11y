// ONE AUDIT, THE SAME FIGURES IN EVERY DOCUMENT. An audit is read through a report, two HTML pages, sheets
// per page, three JSON documents, a backlog and tickets: whoever opens two of them compares them. This
// renders all of them from one file, by the real commands, reads each one back, and holds them together:
// the status of each criterion and of each page, the counts, the occurrences, the rate or its absence.
//
// The captures are synthetic, and so are the decisions: what is tested is that they are told once.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AdjudicationItem } from "../src/adjudicate.js";
import { main } from "../src/cli.js";
import { consistencyIssues, linearizeHtml } from "../src/consistency.js";
import { withReportAnnexes } from "../src/report.js";
import { answeredBy } from "../src/human-overlay.js";
import { buildHumanReview } from "../src/human-review.js";
import { unwrapAudit } from "../src/standards/document.js";
import type { TestRecord, TestRecordSummary } from "../src/test-record.js";
import type { AuditResult, DecidedBy, Finding, HumanMark, Lang, Status } from "../src/types.js";
import type { VerifyItem } from "../src/verify.js";
import { CAPTURES, cleared, fold, mixedAudit } from "./mixed-audit.js";
import { BY_HAND, answered, only, review } from "./reviewed-audit.js";

const prev = process.cwd();
const read = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;

async function cli(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  const error = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" ")));
  try {
    const code = await main([...argv, "--standard", "rgaa"]);
    return { code, out: out.join("\n"), err: err.join("\n") };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

// ---- the audits -----------------------------------------------------------------------------------

const sample = (...ids: string[]) =>
  writeFileSync(".ultra11yrc.json", JSON.stringify({ sample: { pages: ids.map((id) => ({ id, name: id, url: `https://example.test/${id}` })) } }));

const at = (page: string) => ({ file: `.ultra11y/pages/${page}/dom.html`, line: 1, selector: "html" });
const says = (audit: AuditResult, id: string, pages: string[], test: string, over: Partial<AdjudicationItem> = {}): AdjudicationItem => {
  const { citations, ...item } = cleared(audit, ".", id, pages);
  const findings = (citations as { snippet: string }[]).map((c, i) => ({
    ...at(pages[i]!),
    snippet: c.snippet,
    message: `The wording of ${pages[i]} is vague.`,
    normativeRef: test,
  }));
  return { ...item, verdict: "NC", justification: "", findings, ...over };
};

/** Engine, reader, trial and auditor, all on one audit: a non-conformity the engine proves and one the
 *  reader states, a finding withdrawn by the trial and one by the auditor, a conformity and a
 *  non-conformity contested, pages settled under criteria that are not, and the states of a journey. */
async function disputed(...missing: string[]): Promise<AuditResult> {
  sample("accueil", "contact", ...missing);
  const base = mixedAudit(".", { closed: true, measured: true });
  const page = (id: string, p: string) => {
    const { citations, justification } = cleared(base, ".", id, [p]);
    return { verdict: "C" as const, justification, citations: citations! };
  };
  const folded = fold(
    base,
    ".",
    cleared(base, ".", "8.6", CAPTURES),
    says(base, "9.1", ["accueil", "contact"], "9.1.1"),
    says(base, "8.9", ["contact"], "8.9.1", { pages: { accueil: page("8.9", "accueil") } }),
    says(base, "6.1", ["contact"], "6.1.1"),
  );
  // A page nobody captured: the conformity of the whole sample is refused, and nothing else.
  expect(folded.rejectedCriteria, folded.issues.join("\n")).toEqual(missing.length ? ["8.6"] : []);

  // The trial withdraws one occurrence of 9.1.
  writeFileSync("folded.json", JSON.stringify(folded.audit));
  expect((await cli("report", "--in", "folded.json", "--out", "draft")).code).toBe(0);
  const report = join("draft", readdirSync("draft").find((f) => /^rgaa-.*\.md$/.test(f))!);
  const common = ["--report", report, "--in", "folded.json"];
  expect((await cli("verify", ...common, "--out", "trial", "--max-verify", "0")).code).toBe(0);
  const items = read<VerifyItem[]>("trial/VERIFY.todo.json");
  const refuted = (it: VerifyItem) => it.criteriaId === "9.1" && JSON.stringify(it).includes("pages/accueil/");
  expect(items.filter(refuted).length).toBeGreaterThan(0);
  writeFileSync(
    "trial/VERIFY.todo.json",
    JSON.stringify(items.map((it) => ({ ...it, verdict: refuted(it) ? "refuted" : "supported", note: "The wording is clear there." }))),
  );
  const pruned = await cli("verify", "--apply", "trial/VERIFY.todo.json", ...common, "--prune", "--out", "pruned");
  expect(pruned.code, pruned.err).toBe(0);
  const tried = unwrapAudit(read("pruned/audit-latest.json")) as AuditResult;

  const seen = { justification: BY_HAND, complementaryEvidence: BY_HAND };
  const imageOfTheFirstState = buildHumanReview(tried, { standard: "rgaa", cwd: "." })
    .file.entries.find((e) => e.criterion === "1.1")!
    .proposal.findings.find((f) => JSON.stringify(f).includes("menu-00-start"))!.id;
  const reviewed = review(
    tried,
    ".",
    only({
      "1.1": {
        decision: "confirmed",
        reason: "Reproduced, but for one state.",
        contested: [{ finding: imageOfTheFirstState, reason: "Decorative there." }],
        pages: { contact: { verdict: "NA", ...seen, citations: [] } },
      },
      // With a page missing, neither has a verdict left to answer.
      ...(missing.length
        ? {}
        : {
            "8.3": { decision: "contested", reason: "The language declared is not the one of the text." },
            "8.6": { decision: "confirmed", reason: "Read on each page." },
          }),
      "8.9": { decision: "contested", reason: "The heading is the right element." },
    }),
  );
  expect(reviewed.refused).toBeUndefined();
  expect(reviewed.issues).toEqual([]);
  return reviewed.audit;
}

const AUDITS: { name: string; make: () => Promise<AuditResult>; langs: Lang[]; holds: (r: Read) => void }[] = [
  {
    name: "disputed, with no rate",
    make: () => disputed(),
    langs: ["fr", "en"],
    holds: ({ facts }) => {
      const audit = facts["audit --json"]!;
      expect(audit.occurrences).toEqual({ "1.1": 3, "6.1": 1, "9.1": 1 });
      expect(audit.grid).toMatchObject({ "8.3": "manual", "8.5": "C", "8.6": "C", "8.9": "manual", "2.1": "NA" });
      expect(audit.owners).toMatchObject({ "1.1": "human", "8.6": "human", "6.1": "agent", "8.5": "engine" });
      expect(facts["pages --json"]!.pages).toMatchObject({
        contact: { "1.1": "NA", "9.1": "NC" },
        accueil: { "9.1": "manual" },
        "menu-00-start": { "1.1": "manual" },
      });
      expect(audit.rate).toBeNull();
    },
  },
  {
    name: "disputed, with a page of the sample nobody captured",
    make: () => disputed("plan"),
    langs: ["fr"],
    holds: ({ facts, documents, record }) => {
      const audit = facts["audit --json"]!;
      expect(audit.occurrences).toEqual({ "1.1": 3, "6.1": 1, "9.1": 1 });
      expect(audit.counts).toEqual({ C: 0, NC: 3, NA: 0, manual: 103 });
      expect(audit.rate).toBeNull();
      expect(record.states.find((x) => x.page === "plan")?.collection).toBe("missing");
      for (const [name, text] of Object.entries(documents)) if (name.startsWith("report-")) expect(text, name).toMatch(/plan\b.{0,60}non collecté/s);
    },
  },
  {
    name: "validated, with a rate",
    make: async () => {
      sample("accueil", "contact");
      const base = mixedAudit(".", { closed: true, measured: true });
      const { audit } = fold(base, ".", cleared(base, ".", "8.6", CAPTURES));
      return review(audit, ".", answered).audit;
    },
    langs: ["en"],
    holds: ({ facts }) => {
      const audit = facts["audit --json"]!;
      expect(audit.rate).toBeGreaterThan(0);
      expect(audit.counts).toMatchObject({ NC: 1, manual: 0 });
      expect(new Set(Object.values(audit.owners!))).toEqual(new Set(["human"]));
      expect(Object.values(facts["pages --json"]!.pageRates!).filter((x) => x !== null).length).toBeGreaterThan(1);
      expect(Object.keys(facts).filter((name) => facts[name]!.printed?.length).length).toBeGreaterThan(5);
    },
  },
];

// ---- what each document says --------------------------------------------------------------------------

type Grid = Record<string, Status>;
interface Facts {
  grid?: Grid;
  pages?: Record<string, Grid>;
  /** Four disjoint counts. */
  counts?: Record<Status, number>;
  /** How many places each non-conformity counts; 0 when it is of the whole site. */
  occurrences?: Record<string, number>;
  /** …and which. */
  places?: Record<string, string[]>;
  /** How many occurrences each page counts, those of its states included. */
  charged?: Record<string, number>;
  /** Who answers for each settled criterion. */
  owners?: Record<string, string>;
  rate?: number | null;
  pageRates?: Record<string, number | null>;
  meanRate?: number | null;
  /** Every rate a document prints, « 67 % (2/3) ». */
  printed?: string[];
  tests?: TestRecordSummary;
}

const shown = (r: { status: Status; inapplicable?: boolean }): Status => (r.status === "C" && r.inapplicable ? "NA" : r.status);
const tally = (grid: Grid): Record<Status, number> => {
  const n = { C: 0, NC: 0, NA: 0, manual: 0 };
  for (const s of Object.values(grid)) n[s]++;
  return n;
};
const MARKS: Record<string, Status> = { C: "C", NC: "NC", NA: "NA", "—": "NA", "?": "manual" };
const OWNERS: Record<string, string> = {
  moteur: "engine",
  engine: "engine",
  navigateur: "scan",
  browser: "scan",
  IA: "agent",
  AI: "agent",
  auditeur: "human",
  auditor: "human",
};
const place = (f: { file: string; line: number; selectorHint?: string; selector?: string }): string => {
  const file = f.file.slice(Math.max(0, f.file.indexOf(".ultra11y/")));
  return `${file}:${f.line} ${f.selectorHint ?? f.selector ?? ""}`;
};
const byId = <T, V>(list: readonly T[], id: (x: T) => string, value: (x: T) => V): Record<string, V> => Object.fromEntries(list.map((x) => [id(x), value(x)]));
const cellsOf = (line: string): string[] =>
  line
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((c) => c.trim());

/** A Markdown document, or an HTML one laid out as such. `order`: the pages, as its columns and sections. */
function readDocument(text: string, order: string[]): Facts {
  const md = /^\s*<!doctype html/i.test(text) ? linearizeHtml(text) : text;
  const facts: Facts = { printed: [...md.matchAll(/(\d+)\s%\s\((\d+)\/(\d+)\)/g)].map((m) => `${m[1]} % (${m[2]}/${m[3]})`) };
  const grid: Grid = {};
  const pages: Record<string, Grid> = {};
  const counts = /(\d+) (?:conforming|conforme\(s\)) · (\d+) (?:non-conforming|non conforme\(s\)) · (\d+) (?:not applicable|non applicable\(s\)) · (\d+) /.exec(
    md,
  );
  const owners: Record<string, string>[] = [{}, {}];
  const charged: Record<string, number> = {};
  let header: string[] = [];
  for (const line of md.split("\n")) {
    if (!line.startsWith("|")) {
      header = [];
      continue;
    }
    const cells = cellsOf(line);
    if (!header.length) {
      header = cells;
      continue;
    }
    const severe = header.findIndex((h) => /^(?:Bloquant|Blocking)s?$/.test(h));
    if (severe > 0 && /^Page$/.test(header[0]!)) {
      const page = order.find((p) => new RegExp(`^${p}(?: |$)`).test(cells[0]!));
      if (page) charged[page] = cells.slice(severe, severe + 3).reduce((n, c) => n + Number(c), 0);
    }
    const id = /^(?:RGAA )?(\d+\.\d+)(?= |$)/.exec(cells[0]!)?.[1];
    if (!id || !/^(?:Critère|Criterion)$/.test(header[0]!)) continue;
    // Who decided, in the grid of the annex, then in its test record.
    const by = header.findIndex((h) => /^(?:Décidé par|Decided by)$/.test(h));
    const final = header.findIndex((h) => /^(?:Statut publié|Published status)$/.test(h));
    const owner = OWNERS[/^[\p{L}]+/u.exec(by > 0 ? cells[by]! : (/\((.+)\)$/.exec(cells[final] ?? "")?.[1] ?? ""))?.[0] ?? ""];
    if (owner && (by > 0 || final > 0)) owners[by > 0 ? 0 : 1]![id] = owner;
    const status = header.findIndex((h) => /^(?:Statut|Status)$/.test(h));
    const said = (cell: string): Status | undefined => MARKS[/^(?:NC|NA|C|—|\?)/.exec(cell)?.[0] ?? ""];
    if (status > 0) grid[id] = said(cells[status]!)!;
    else if (cells.length === order.length + 1 && cells.slice(1).every(said))
      for (const [i, p] of order.entries()) (pages[p] ??= {})[id] = said(cells[i + 1]!)!;
  }
  if (Object.keys(grid).length) facts.grid = grid;
  if (Object.keys(pages).length) facts.pages = pages;
  if (Object.keys(charged).length) facts.charged = charged;
  const named = owners.filter((o) => Object.keys(o).length);
  if (named.length) facts.owners = named[0]!;
  for (const other of named.slice(1)) expect(other, "who decided, from one table to the next").toEqual(named[0]);
  if (counts) facts.counts = { C: Number(counts[1]), NC: Number(counts[2]), NA: Number(counts[3]), manual: Number(counts[4]) };
  return facts;
}

interface Read {
  facts: Record<string, Facts>;
  /** Every document a reader opens, by its file. */
  documents: Record<string, string>;
  audit: AuditResult;
  record: TestRecord;
}

async function readAll(lang: Lang): Promise<Read> {
  const inArgs = ["--in", "audit.json", "--lang", lang];
  const run = async (...argv: string[]): Promise<string> => {
    const r = await cli(...argv, ...inArgs);
    expect(r.code, `${argv.join(" ")}: ${r.err}`).toBe(0);
    return r.out;
  };
  const dir = (name: string): string => `${name}-${lang}`;
  const facts: Record<string, Facts> = {};
  const documents: Record<string, string> = {};

  interface Doc {
    criteria: { id: string; status: Status; inapplicable?: boolean; findings: Finding[]; decidedBy?: DecidedBy; human?: HumanMark }[];
    conformity: { pct?: number };
    themes: { c: number; nc: number; na: number; manual: number }[];
    core: AuditResult;
  }
  const doc = JSON.parse(await run("audit", "--json")) as Doc;
  const grid = byId(doc.criteria, (c) => c.id, shown);
  const charged = doc.criteria.filter((c) => c.status === "NC");
  const own = (c: Doc["criteria"][number]) => c.findings.filter((f) => !f.advisory);
  const sum = (k: "c" | "nc" | "na" | "manual") => doc.themes.reduce((n, t) => n + t[k], 0);
  facts["audit --json"] = {
    grid,
    counts: { C: sum("c") - sum("na"), NC: sum("nc"), NA: sum("na"), manual: sum("manual") },
    occurrences: byId(
      charged,
      (c) => c.id,
      (c) => own(c).length,
    ),
    places: byId(
      charged,
      (c) => c.id,
      (c) => own(c).map(place).sort(),
    ),
    rate: doc.conformity.pct ?? null,
    owners: byId(
      doc.criteria.filter((c) => c.status !== "manual"),
      (c) => c.id,
      (c) => answeredBy(c) ?? "engine",
    ),
  };

  interface Pages {
    conformity: { pct?: number };
    testRecord: TestRecordSummary;
    pages: { id: string; criteria: { id: string; status: Status; inapplicable?: boolean }[]; conformanceRatePct: number | null; findings: Finding[] }[];
    averageRate: { pct: number | null };
  }
  const perPage = JSON.parse(await run("pages", "--json")) as Pages;
  const order = perPage.pages.map((p) => p.id);
  facts["pages --json"] = {
    pages: byId(
      perPage.pages,
      (p) => p.id,
      (p) => byId(p.criteria, (c) => c.id, shown),
    ),
    rate: perPage.conformity.pct ?? null,
    pageRates: byId(
      perPage.pages,
      (p) => p.id,
      (p) => p.conformanceRatePct,
    ),
    meanRate: perPage.averageRate.pct,
    charged: byId(
      perPage.pages,
      (p) => p.id,
      (p) => p.findings.filter((f) => !f.advisory).length,
    ),
    tests: perPage.testRecord,
  };

  interface Report {
    testRecordPath: string;
    conformanceRatePct: number | null;
    criteria: { c: number; nc: number; na: number; manual: number };
    testRecord: TestRecordSummary;
  }
  const report = JSON.parse(await run("report", "--html", "--json", "--out", dir("report"))) as Report;
  const { c, nc, na, manual } = report.criteria;
  facts["report --json"] = { counts: { C: c - na, NC: nc, NA: na, manual }, rate: report.conformanceRatePct, tests: report.testRecord };

  const record = read<TestRecord>(report.testRecordPath);
  const settled = record.criteria.filter((x) => x.verdict.status !== "manual");
  const rows: Record<string, Grid> = {};
  for (const cell of record.cells) if (cell.page) (rows[cell.page] ??= {})[cell.criterion] = cell.verdict.status;
  facts["test record"] = {
    grid: byId(
      record.criteria,
      (x) => x.id,
      (x) => x.verdict.status,
    ),
    counts: record.summary.verdicts,
    owners: byId(
      settled,
      (x) => x.id,
      (x) => (x.verdict.validated ? "human" : x.verdict.by!),
    ),
    occurrences: byId(
      record.criteria.filter((x) => x.verdict.status === "NC"),
      (x) => x.id,
      (x) => x.occurrences,
    ),
    tests: record.summary,
  };

  interface Unit {
    criteriaId: string;
    advisory: boolean;
    findings: Finding[];
  }
  const prd = JSON.parse(await run("prd", "--json", "--out", dir("prd"))) as { units: Unit[] };
  const defects = prd.units.filter((u) => !u.advisory);
  const places = byId(
    defects,
    (u) => u.criteriaId,
    (u) =>
      u.findings
        .filter((f) => !f.advisory)
        .map(place)
        .sort(),
  );
  facts["prd --json"] = {
    places,
    occurrences: byId(
      defects,
      (u) => u.criteriaId,
      (u) => places[u.criteriaId]!.length,
    ),
  };

  interface Tickets {
    issues: {
      advisory: boolean;
      scope: { criteriaId?: string; pageId?: string };
      occurrences: { file: string; line: number; selector: string }[];
      body: string;
    }[];
  }
  for (const grain of ["criterion", "page-criterion", "component", "file", "page", "single"]) {
    const out = dir(`tickets-${grain}`);
    // The plan alone: with no command to reach a tracker by, nothing asks one what it holds.
    vi.stubEnv("PATH", "");
    await run("tickets", "--provider", "github", "--dry-run", "--json", "--grain", grain, "--out", out, "--max-tickets", "1000");
    vi.unstubAllEnvs();
    const { issues } = read<Tickets>(join(out, readdirSync(out)[0]!));
    const filed = issues.filter((t) => !t.advisory);
    for (const t of issues) documents[`${out}/${JSON.stringify(t.scope)}`] = t.body;
    const all = [...new Set(filed.flatMap((t) => t.occurrences.map(place)))].sort();
    expect(all, `${grain}: what the tickets carry is what the audit counts`).toEqual([...new Set(Object.values(places).flat())].sort());
    if (grain === "page" || grain === "page-criterion") {
      const on: Record<string, number> = Object.fromEntries(order.map((p) => [p, 0]));
      for (const t of filed) if (t.scope.pageId) on[t.scope.pageId]! += t.occurrences.length;
      facts[`tickets --grain ${grain}`] = { charged: on };
    }
    if (grain !== "criterion") continue;
    const of: Record<string, string[]> = {};
    for (const t of filed) if (t.scope.criteriaId) (of[t.scope.criteriaId] ??= []).push(...t.occurrences.map(place));
    const unique = Object.fromEntries(Object.entries(of).map(([id, p]) => [id, [...new Set(p)].sort()]));
    facts[`tickets --grain ${grain}`] = {
      places: unique,
      occurrences: byId(
        Object.entries(unique),
        ([id]) => id,
        ([, p]) => p.length,
      ),
    };
  }

  documents["pages (grid)"] = await run("pages");
  await run("pages", "--format", "report", "--html", "--out", dir("pages"));
  await run("pages", "--format", "report", "--split", "page", "--out", dir("sheets"));
  await run("prd", "--format", "doc", "--out", dir("prd-doc"));
  for (const d of ["report", "prd", "prd-doc", "pages", "sheets"])
    for (const f of readdirSync(dir(d), { recursive: true }).map(String))
      if (/\.(?:md|html)$/.test(f)) documents[`${dir(d)}/${f}`] = readFileSync(join(dir(d), f), "utf8");
  const main = Object.keys(documents).find((name) => /^report-\w+\/rgaa-.*\.md$/.test(name))!;
  documents[`${main} and its annex`] = withReportAnnexes(documents[main]!, main, (f) => readFileSync(f, "utf8"));
  for (const [name, text] of Object.entries(documents)) {
    const said = readDocument(text, order);
    const sheet = order.find((p) => new RegExp(`(?:sheets|pages)-${lang}/.*${p}\\.(?:md|html)$`).test(name));
    // A sheet's grid is its page's.
    facts[name] =
      sheet && said.grid
        ? { pages: { [sheet]: said.grid }, printed: said.printed! }
        : name.startsWith("pages-")
          ? { printed: said.printed!, ...(said.charged ? { charged: said.charged } : {}) }
          : said;
  }
  return { facts, documents, audit: doc.core, record };
}

describe.each(AUDITS)("an audit $name", ({ make, langs, holds }) => {
  let root: string;
  const all = {} as Record<Lang, Read>;
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "u11y-everywhere-"));
    process.chdir(root);
    writeFileSync("audit.json", JSON.stringify(await make()));
    for (const lang of langs) all[lang] = await readAll(lang);
  }, 120_000);
  afterAll(() => {
    process.chdir(prev);
    rmSync(root, { recursive: true, force: true });
  });

  /** What every document that states a fact must state: the two JSON documents are the reference, and
   *  the languages answer for each other. */
  const held = <K extends keyof Facts>(key: K, truth: () => Facts[K], atLeast: number) => {
    let told = 0;
    for (const lang of langs)
      for (const [name, facts] of Object.entries(all[lang].facts))
        if (facts[key] !== undefined) {
          told++;
          if (key === "pages")
            for (const [page, grid] of Object.entries(facts.pages!)) expect(grid, `${lang} ${name}, ${page}`).toEqual((truth() as Record<string, Grid>)[page]);
          else expect(facts[key], `${lang} ${name}`).toEqual(truth());
        }
    expect(told, `documents stating « ${key} »`).toBeGreaterThanOrEqual(atLeast);
  };
  const audit = () => all[langs[0]!].facts["audit --json"]!;
  const perPage = () => all[langs[0]!].facts["pages --json"]!;

  it("is the audit it is meant to be", () => {
    for (const lang of langs) holds(all[lang]);
  });
  it("gives each criterion one status", () => held("grid", () => audit().grid, 4));
  it("gives each criterion one status on each page", () => held("pages", () => perPage().pages, 8));
  it("counts the same criteria", () => {
    expect(audit().counts).toEqual(tally(audit().grid!));
    held("counts", () => audit().counts, 5);
  });
  it("counts the same occurrences, at the same places", () => {
    held("occurrences", () => audit().occurrences, 4);
    held("places", () => audit().places, 3);
    held("charged", () => perPage().charged, 5);
  });
  it("gives the same rate, or none", () => {
    held("rate", () => audit().rate, 3);
    held("pageRates", () => perPage().pageRates, 1);
    held("meanRate", () => perPage().meanRate, 1);
    const rates = [audit().rate, perPage().meanRate, ...Object.values(perPage().pageRates!)].filter((r) => r !== null);
    for (const lang of langs)
      for (const [name, { printed }] of Object.entries(all[lang].facts))
        for (const said of printed ?? []) expect(rates.map(String), `${lang} ${name} prints ${said}`).toContain(said.split(" ")[0]);
  });
  it("names the same author of each verdict", () => held("owners", () => audit().owners, 3));
  it("carried out the same tests", () => held("tests", () => perPage().tests, 3));
  it("leaves no document at odds with itself nor with the audit", () => {
    // The report and its annex are read together, and an index of sheets has no grid of its own.
    for (const lang of langs)
      for (const [name, text] of Object.entries(all[lang].documents))
        if (!/^tickets-|annexe?-(?:technique-)?rgaa|\/rgaa-[\d-]+\.md$|^pages-\w+\/index/.test(name))
          expect(consistencyIssues(text, "rgaa", lang, all[lang].audit), `${lang} ${name}`).toEqual([]);
  });
});
