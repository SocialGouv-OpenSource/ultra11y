// #276 — WHICH TESTS WERE REALLY CARRIED OUT, AND WHERE.
//
// A report said what each criterion was worth and what the tool can reach; nothing said which tests
// had been run on which page and state, nor what each was missing. The record is derived from the
// collection diagnostic, the page coverage, the rulings and the final verdicts.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdjudicationItem, Evidence } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { findingId } from "../src/baseline.js";
import { checkReport } from "../src/check.js";
import { main } from "../src/cli.js";
import { coverageMatrix } from "../src/coverage-matrix.js";
import { renderHtmlDocument } from "../src/html.js";
import { compositeDoc, indexDoc, pageDoc } from "../src/html-report.js";
import { derivePages, pagesOf } from "../src/pages.js";
import { renderPagesDocument } from "../src/pages-report.js";
import { joinReportDocuments, jsonRates, renderPackReportDocuments, writeReportFiles } from "../src/report.js";
import { packAuditDocument } from "../src/standards/document.js";
import { finalVerdicts, loadPack } from "../src/standards/index.js";
import { type ExecutionCounts, type TestCell, type TestRecord, aggregateExecution, countExecutions, testRecord } from "../src/test-record.js";
import { testRecordLine } from "../src/test-record-report.js";
import type { AuditResult } from "../src/types.js";
import { wholeCapture, writeSnapshot } from "./complete-capture.js";
import { CAPTURES, CLICKED, CLOSED, HOME, OPENED, cleared, fold, mixedAudit } from "./mixed-audit.js";
import { humanGrid, ruled, threePages } from "./validated-audit.js";

const TAKEN = CAPTURES.filter((p) => p !== CLOSED);
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-record-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const cell = (r: TestRecord, id: string): TestCell => {
  const found = r.cells.find((c) => c.id === `rgaa:${id}`);
  if (!found) throw new Error(`no cell rgaa:${id}`);
  return found;
};
const adds = (c: ExecutionCounts): number => c.executed + c.partial + c.notExecuted + c.error;
const sum = (counts: ExecutionCounts[]): ExecutionCounts =>
  counts.reduce((a, b) => ({
    executed: a.executed + b.executed,
    partial: a.partial + b.partial,
    notExecuted: a.notExecuted + b.notExecuted,
    error: a.error + b.error,
    total: a.total + b.total,
  }));

describe("everything expected has its row", () => {
  it("lists the 106 criteria and 258 tests on every page and state, the one never captured included", () => {
    const r = testRecord(mixedAudit(root), "rgaa");
    expect(r.criteria.map((c) => c.id)).toEqual(loadPack("rgaa").criteria.map((c) => c.id));
    expect(r.criteria).toHaveLength(106);
    expect(r.states.map((s) => [s.page, s.state])).toEqual([
      ["accueil", "initial"],
      ["contact", "initial"],
      [OPENED, "menu#0"],
      [CLICKED, "menu#1"],
      [CLOSED, "menu#2"],
    ]);
    expect(r.cells).toHaveLength(258 * 5);
    for (const s of r.states) expect(s.cells.total, s.state).toBe(258);
    expect(r.summary.states).toEqual({ expected: 5, captured: 4 });
    expect(r.states.at(-1)).toMatchObject({ collection: "missing", parent: "accueil", cells: { executed: 0, error: 258 } });
  });

  it("keeps every criterion when nothing at all was examined", () => {
    const empty = runAudit({ inputs: [root] });
    const r = testRecord(empty, "rgaa");
    expect(r.criteria).toHaveLength(106);
    expect(r.summary.cells).toEqual({ executed: 0, partial: 0, notExecuted: 258, error: 0, total: 258 });
    expect(r.criteria.every((c) => c.execution === "not-executed" && c.verdict.status !== "C")).toBe(true);
  });

  it("gives the sources one row, where nothing they lack counts as collected", () => {
    const file = join(root, "page.html");
    writeFileSync(file, '<html lang="fr"><head><title>Page</title></head><body><main><h1>Page</h1></main></body></html>');
    const r = testRecord(runAudit({ inputs: [file] }), "rgaa");
    expect(r.states).toMatchObject([{ state: "sources", cells: { total: 258 } }]);
    expect(r.states[0]).not.toHaveProperty("page");
    const reflow = cell(r, "10.11.1@sources");
    expect(reflow.execution).not.toBe("executed");
    expect(reflow.reasons).toContainEqual({ code: "source-only", artefact: "probe:1.4.10" });
  });

  it("covers the WCAG core the same way, one row per criterion and state", () => {
    const r = testRecord(mixedAudit(root), "wcag");
    expect(r.cells).toHaveLength(coverageMatrix("wcag").length * 5);
    expect(r.cells[0]!.id).toMatch(/^wcag:1\.1\.1@accueil:initial$/);
  });
});

describe("the identity of a cell (#278 hashes and judges these)", () => {
  it("is unique, and survives a recapture and a change of verdict", () => {
    const ids = (r: TestRecord) => r.cells.map((c) => c.id);
    const before = ids(testRecord(mixedAudit(root), "rgaa"));
    expect(new Set(before).size).toBe(before.length);
    const again = mixedAudit(root, { capturedAt: "2026-02-02T10:00:00.000Z", measured: true, closed: true });
    const r = testRecord(again, "rgaa");
    expect(ids(r)).toEqual(before);
    expect(ids(testRecord(fold(again, root, cleared(again, root, "9.2", CAPTURES)).audit, "rgaa"))).toEqual(before);
  });

  it("names the state, not the capture: two states of one page are two cells with their own evidence", () => {
    const r = testRecord(mixedAudit(root), "rgaa");
    const first = cell(r, "9.2.1@menu#0");
    const second = cell(r, "9.2.1@menu#1");
    expect([first.page, second.page]).toEqual([OPENED, CLICKED]);
    expect(first.evidence.files).toEqual([`.ultra11y/pages/${OPENED}/dom.html`]);
    expect(second.evidence.files).toEqual([`.ultra11y/pages/${CLICKED}/dom.html`]);
    expect(first.evidence.captures).not.toEqual(second.evidence.captures);
  });
});

describe("two captures of one journey step", () => {
  it("keeps the step's name for the current one, and tells the leftover apart", () => {
    mixedAudit(root);
    // An earlier replay reached step 1 through another action, under another directory.
    writeSnapshot(
      root,
      wholeCapture(
        "menu-01-press",
        HOME,
        {},
        { url: "https://example.test/accueil", runner: "journey", journey: { name: "menu", step: 1, action: "press", keyboard: true } },
      ),
    );
    const r = testRecord(mixedAudit(root), "rgaa");
    expect(cell(r, "9.2.1@menu#1").page).toBe(CLICKED);
    expect(cell(r, "9.2.1@menu#1:menu-01-press").page).toBe("menu-01-press");
    expect(new Set(r.cells.map((c) => c.id)).size).toBe(258 * 6);
  });
});

describe("executed, partial, not executed, in error", () => {
  it("tells the four apart in one audit, and traces each to its evidence", () => {
    // Executed: the evidence is whole, and a ruling accounts for this very test. Every declared state
    // has been captured, or the gate refuses the C (#278).
    const whole = mixedAudit(root, { closed: true });
    const ruled = testRecord(fold(whole, root, cleared(whole, root, "10.12", CAPTURES)).audit, "rgaa");
    expect(cell(ruled, "10.12.1@contact:initial")).toMatchObject({
      execution: "executed",
      methods: ["engine", "browser", "ai"],
      reasons: [],
      evidence: { required: ["dom.html", "probe:1.4.12"], missing: [], files: [".ultra11y/pages/contact/dom.html", ".ultra11y/pages/contact/probes.json"] },
      verdict: { status: "C", by: "agent" },
    });
    rmSync(join(root, ".ultra11y", "pages", CLOSED), { recursive: true });
    const a = mixedAudit(root);
    const r = testRecord(a, "rgaa");
    // In error: the probe ran out of time, and the file says so.
    expect(cell(r, "10.11.1@contact:initial")).toMatchObject({
      execution: "error",
      evidence: { available: ["dom.html"], missing: ["probe:1.4.10"] },
      reasons: [
        { code: "timeout", artefact: "probe:1.4.10", file: ".ultra11y/pages/contact/probes.json", detail: "the probe budget of 20000ms ran out" },
        { code: "not-judged" },
      ],
    });
    // Partial: the probe measured it and nobody settled it.
    expect(cell(r, "10.11.1@accueil:initial")).toMatchObject({ execution: "partial", methods: ["browser"], reasons: [{ code: "not-judged" }] });
    // Not executed: no rule, no probe and no judge looks at whether an alternative is relevant.
    expect(cell(r, "1.3.1@accueil:initial")).toMatchObject({ execution: "not-executed", methods: [], reasons: [{ code: "not-judged" }] });
    // Never captured: in error on every test, said once, with nothing available.
    expect(cell(r, "10.12.1@menu#2")).toMatchObject({ execution: "error", evidence: { available: [], files: [] }, verdict: { status: "manual" } });
    expect(cell(r, "10.12.1@menu#2").reasons.filter((x) => x.code === "absent")).toEqual([{ code: "absent" }]);
  });

  it("does not count a test as executed because evidence is there: collected is not judged", () => {
    const r = testRecord(mixedAudit(root, { measured: true, closed: true }), "rgaa");
    const whole = r.cells.filter((c) => !c.evidence.missing.length);
    expect(whole.length).toBeGreaterThan(r.summary.cells.executed);
    for (const c of r.cells) {
      if (c.execution === "executed") expect(c.evidence.missing, c.id).toEqual([]);
      else expect(c.reasons.length, c.id).toBeGreaterThan(0);
    }
  });

  it("counts an absent subject, searched for on whole evidence, as executed, with its reason", () => {
    const r = testRecord(mixedAudit(root, { measured: true, closed: true }), "rgaa");
    expect(cell(r, "2.1.1@contact:initial")).toMatchObject({ execution: "executed", subject: "absent", reasons: [], verdict: { status: "NA", by: "engine" } });
    expect(r.summary.withoutSubject).toBeGreaterThan(0);
    expect(r.summary.withoutSubject).toBeLessThanOrEqual(r.summary.cells.executed);
  });

  it("does not undo a state's test for another state's missing capture, and grants no C either", () => {
    const r = testRecord(mixedAudit(root), "rgaa");
    expect(cell(r, "8.3.1@accueil:initial")).toMatchObject({
      execution: "executed",
      reasons: [{ code: "absent", page: CLOSED, state: "menu#2" }],
      firstVerdict: { status: "C", by: "engine" },
      verdict: { status: "manual" },
    });
    expect(cell(r, "8.3.1@menu#2").execution).toBe("error");
    // …but an absence the engine only proposes is still to confirm, refused for another state or not.
    expect(cell(r, "4.1.1@accueil:initial")).toMatchObject({ firstVerdict: { status: "NA", by: "engine" }, verdict: { status: "manual" } });
    expect(cell(r, "4.1.1@accueil:initial").execution).not.toBe("executed");
    expect(cell(r, "4.1.1@accueil:initial").execution).toBe(cell(r, "4.1.1@menu#0").execution);
    expect(r.criteria.find((c) => c.id === "8.3")).toMatchObject({ execution: "partial", verdict: { status: "manual" } });
  });

  it("holds an audit that recorded no diagnostic for nothing executed", () => {
    const a = mixedAudit(root);
    delete a.scope.collection;
    const r = testRecord(a, "rgaa");
    expect(r.summary.cells.executed).toBe(0);
    expect(r.cells.every((c) => c.reasons.some((x) => x.code === "undiagnosed"))).toBe(true);
  });

  it("lets an auditor answer beyond what was collected, and still says what is missing", () => {
    const a = mixedAudit(root);
    const by = { decidedBy: "human" as const, auditor: { name: "Auditor One" } };
    const seen = { ...by, complementaryEvidence: "Zoomed the live page to 320 pixels on a phone." };
    const human = testRecord(fold(a, root, cleared(a, root, "10.11", TAKEN, seen)).audit, "rgaa");
    expect(cell(human, "10.11.1@contact:initial")).toMatchObject({
      execution: "executed",
      methods: ["human"],
      evidence: { missing: ["probe:1.4.10"] },
      reasons: [{ code: "timeout" }],
      verdict: { status: "C", by: "human" },
    });
    // The same auditor without their own observation is refused like anybody.
    const bare = testRecord(fold(a, root, cleared(a, root, "10.11", TAKEN, by)).audit, "rgaa");
    expect(cell(bare, "10.11.1@contact:initial")).toMatchObject({ execution: "error", verdict: { status: "manual" } });
  });
});

describe("who carried out a test on one page", () => {
  it("is whoever ruled that page, then whoever ruled the rest", () => {
    const jeanne = { decidedBy: "human" as const, auditor: { name: "Auditor One" } };
    const seen = { complementaryEvidence: "Zoomed the live page to 320 pixels on a phone." };
    /** 10.11 left open over the run by one, and ruled C on one page by another. */
    const record = (run: object, page: object) => {
      const a = mixedAudit(root);
      const criteria = [
        {
          id: "10.11",
          status: "manual",
          findings: [],
          reason: "undecidable",
          justification: "Open.",
          ...run,
          pages: { contact: { status: "C", justification: "It reflows.", citations: CITED, ...page } },
        },
      ];
      return testRecord({ ...a, packAdjudication: { standard: "rgaa", criteria } } as unknown as AuditResult, "rgaa");
    };
    const CITED = cleared(mixedAudit(root), root, "10.11", ["contact"]).citations;
    const agent = { decidedBy: "agent" };
    const signed = cell(record(agent, { ...jeanne, ...seen }), "10.11.1@contact:initial");
    expect(signed).toMatchObject({ execution: "executed", methods: ["human"], verdict: { status: "C", by: "human" } });
    expect(signed).toEqual(cell(record(jeanne, seen), "10.11.1@contact:initial"));
    // The page nobody ruled apart keeps the signature of the rest.
    expect(cell(record(agent, { ...jeanne, ...seen }), "10.11.1@accueil:initial").methods).not.toContain("human");
    // …and so does what a later verdict replaced.
    const earlier = [{ status: "manual", outcome: "superseded", ...agent, pages: { contact: { status: "C", ...jeanne } } }];
    const replaced = record({ ...agent, earlier }, { ...jeanne, ...seen });
    expect(cell(replaced, "10.11.1@contact:initial").firstVerdict).toEqual({ status: "C", by: "human" });
    expect(cell(replaced, "10.11.1@accueil:initial").firstVerdict).toEqual({ status: "manual", by: "agent" });
    // The other way round: an auditor's name over the run says nothing of a page an agent ruled.
    const agents = cell(record(jeanne, { ...agent, ...seen }), "10.11.1@contact:initial");
    expect(agents.methods).not.toContain("human");
    expect(agents.execution).not.toBe("executed");
  });
});

describe("a test left undecided says why", () => {
  it("carries the reason of whoever examined it and declined to rule", () => {
    const a = mixedAudit(root, { measured: true, closed: true });
    const item = {
      ...cleared(a, root, "9.2", CAPTURES),
      verdict: "manual" as const,
      reason: "undecidable" as const,
      justification: "The outline cannot be read without the editor.",
    } as AdjudicationItem;
    const c = cell(testRecord(fold(a, root, item).audit, "rgaa"), "9.2.1@contact:initial");
    expect(c.execution).toBe("partial");
    expect(c.reasons).toEqual([{ code: "abstained", detail: "The outline cannot be read without the editor." }]);
    expect(c.verdict.status).toBe("manual");
  });

  it("does not credit a test the ruling left out of its account", () => {
    const a = mixedAudit(root, { measured: true, closed: true });
    const whole = cleared(a, root, "10.11", CAPTURES);
    const ruling = fold(a, root, { ...whole, citations: (whole.citations as Evidence[]).map((c) => ({ ...c, tests: ["10.11.1"] })) }).audit;
    const r = testRecord(ruling, "rgaa");
    expect(cell(r, "10.11.2@contact:initial").execution).not.toBe("executed");
    expect(cell(r, "10.11.2@contact:initial").reasons.map((x) => x.code)).toContain("test-unaccounted");
    expect(cell(r, "10.11.2@contact:initial").verdict.status).toBe("manual");
  });
});

describe("the dimensions stay apart", () => {
  it("keeps the proposal a refusal set aside, beside the status that was published", () => {
    const a = mixedAudit(root);
    const r = testRecord(fold(a, root, cleared(a, root, "10.11", TAKEN)).audit, "rgaa");
    const c = cell(r, "10.11.1@accueil:initial");
    expect(c).toMatchObject({ execution: "partial", firstVerdict: { status: "C", by: "agent" }, verdict: { status: "manual" } });
    expect(c.reasons).toMatchObject([{ code: "timeout", artefact: "probe:1.4.10", page: "contact" }]);
    expect(r.criteria.find((x) => x.id === "10.11")).toMatchObject({ firstVerdict: { status: "C" }, verdict: { status: "manual" } });
  });

  it("keeps a non-conformity that was proposed, then withdrawn", () => {
    const a = mixedAudit(root);
    const finding = a.findings.find((f) => f.ruleId === "img-alt-missing" && f.page === "accueil")!;
    const withdrawn = { ...a, findings: a.findings.filter((f) => f.ruleId !== "img-alt-missing"), withdrawn: [{ finding }] } as unknown as AuditResult;
    withdrawn.criteria = a.criteria.map((c) => ({ ...c, findings: c.findings.filter((f) => f.ruleId !== "img-alt-missing") }));
    const id = finding.criteriaId;
    const row = testRecord(withdrawn, "wcag").cells.find((c) => c.id === `wcag:${id}@accueil:initial`)!;
    expect(row.firstVerdict).toEqual({ status: "NC", by: "agent" });
  });

  it("says the second reading is not done, everywhere, whoever ruled", () => {
    for (const a of [mixedAudit(root), ruled(threePages())]) {
      const r = testRecord(a, "rgaa");
      expect(r.summary.secondReading).toEqual({ done: 0, total: 106, confirmed: 0, revised: 0, undecided: 0, notJudged: 0, added: 0 });
      expect([...r.cells, ...r.criteria].every((x) => x.secondReading.status === "not-done")).toBe(true);
    }
  });

  it("shows criteria that were all judged and a collection that was not made", () => {
    // A complete human grid over captures nobody diagnosed: judged 106 times, tested on no evidence.
    const r = testRecord(humanGrid([{ id: "accueil", nc: ["8.5"] }, { id: "contact" }]), "rgaa");
    expect(r.summary.verdicts).toMatchObject({ NC: 1, manual: 0 });
    expect(r.summary.cells.executed).toBe(0);
    expect(r.summary.cells.total).toBe(258 * 2);
  });

  it("publishes no rate", () => {
    const r = testRecord(mixedAudit(root), "rgaa");
    expect(JSON.stringify(r.summary)).not.toMatch(/pct|rate|percent/i);
  });
});

describe("the non-conformity and what was not checked beside it", () => {
  it("keeps the proven failure, with its occurrences, and leaves the other tests open", () => {
    const a = mixedAudit(root, { measured: true, closed: true });
    const r = testRecord(a, "rgaa");
    const finding = a.findings.find((f) => f.ruleId === "img-alt-missing" && f.page === "accueil")!;
    const failed = cell(r, "1.1.1@accueil:initial");
    expect(failed).toMatchObject({ execution: "partial", reasons: [{ code: "nc-open" }], verdict: { status: "NC" } });
    expect(failed.occurrences).toContain(findingId(finding));
    // The sibling test carries the criterion's status, and no occurrence of its own.
    expect(cell(r, "1.1.2@accueil:initial")).toMatchObject({ occurrences: [], verdict: { status: "NC" } });
    expect(cell(r, "1.1.1@contact:initial").verdict.status).not.toBe("NC");
    expect(r.criteria.find((c) => c.id === "1.1")).toMatchObject({ ncOpen: true, execution: "partial" });
  });
});

describe("the counts", () => {
  it("are all made of the same cells, whatever is counted", () => {
    const a = mixedAudit(root);
    for (const audit of [a, fold(a, root, cleared(a, root, "10.12", TAKEN)).audit, ruled(threePages())]) {
      const r = testRecord(audit, "rgaa");
      const { cells, criteria, tests } = r.summary;
      for (const c of [cells, criteria, tests, ...r.states.map((s) => s.cells), ...r.criteria.map((c) => c.cells)]) expect(adds(c)).toBe(c.total);
      expect([criteria.total, tests.total, cells.total]).toEqual([106, 258, 258 * r.states.length]);
      expect(sum(r.states.map((s) => s.cells))).toEqual(cells);
      expect(sum(r.criteria.map((c) => c.cells))).toEqual(cells);
      // …and the pages' own sheets share them out, the states with their page.
      const pages = derivePages(audit, pagesOf(audit)).filter((p) => !p.parent);
      expect(sum(pages.map((p) => testRecord(audit, "rgaa", p).summary.cells))).toEqual(cells);
      const statuses = finalVerdicts(audit, "rgaa");
      expect(r.summary.verdicts.NC).toBe(statuses.filter((v) => v.status === "NC").length);
      expect(r.summary.verdicts.manual).toBe(r.criteria.filter((c) => c.verdict.status === "manual").length);
    }
  });

  it("call an aggregate executed only when every cell of it is", () => {
    const of = (...s: TestCell["execution"][]) => aggregateExecution(countExecutions(s));
    expect(of("executed", "executed")).toBe("executed");
    expect(of("executed", "not-executed")).toBe("partial");
    expect(of("executed", "error")).toBe("partial");
    expect(of("error", "not-executed")).toBe("error");
    expect(of("not-executed")).toBe("not-executed");
    expect(of()).toBe("not-executed");
  });
});

describe("one record, the same in every document", () => {
  const mixed = (): AuditResult => {
    const a = mixedAudit(root);
    return fold(a, root, cleared(a, root, "10.12", TAKEN)).audit;
  };
  const documents = (a: AuditResult, lang: "fr" | "en") => renderPackReportDocuments(a, loadPack("rgaa"), lang, "audits");

  it.each(["fr", "en"] as const)("states the same counts in Markdown, HTML, the JSON and the page sheets (%s)", (lang) => {
    const a = mixed();
    const r = testRecord(a, "rgaa");
    const line = testRecordLine(r.summary, lang);
    expect(line).toContain(`${r.summary.cells.executed}/${r.summary.cells.total}`);
    const docs = documents(a, lang);
    const derived = derivePages(a, pagesOf(a));
    const html = { standard: "rgaa" as const, lang };
    expect(docs.report).toContain(line);
    expect(docs.annex).toContain(line);
    expect(renderHtmlDocument(indexDoc(a, html))).toContain(line);
    expect(renderHtmlDocument(compositeDoc(a, html))).toContain(line);
    expect(jsonRates(a, "rgaa").testRecord).toEqual(r.summary);
    const sheets = renderPagesDocument(a, derived, { standard: "rgaa", lang });
    for (const p of derived) {
      const own = testRecordLine(testRecord(a, "rgaa", p).summary, lang);
      expect(sheets, p.id).toContain(own);
      expect(renderHtmlDocument(pageDoc(a, p, html)), p.id).toContain(own);
    }
  });

  it("keeps the rows out of the main report, and links to them", () => {
    const { report, annex, annexFile } = documents(mixed(), "en");
    const section = report.slice(report.indexOf('<a id="tests-executed">'), report.indexOf('<a id="non-conformities">'));
    expect(section.split("\n").length).toBeLessThan(45);
    expect(section).toMatch(/Second reading\*\*: not done \(0\/106 criteria\)/);
    expect(section).toMatch(/To run again: timed out: `probe:1\.4\.10`.*— contact, 2 test\(s\)/);
    expect(section).toMatch(/non-conforming criterion\(ia\); the non-conformity is established, but other tests are still open for `1\.1`/);
    const targets = [...section.matchAll(new RegExp(`${annexFile.replaceAll(".", "\\.")}#([^)]+)\\)`, "g"))].map((m) => m[1]!);
    expect(targets.length).toBeGreaterThan(0);
    for (const t of targets) expect(annex).toContain(`<a id="${t}"></a>`);
  });

  it("writes every test id in the annex, on every page and state", () => {
    const { annex } = documents(mixed(), "fr");
    const states = annex.split(/<a id="tests-[^"]+"><\/a>/).slice(1);
    expect(states).toHaveLength(5);
    for (const s of states) expect(new Set(s.match(/`\d+\.\d+\.\d+`/g)).size).toBe(258);
  });

  it("is checked against itself and against the audit", () => {
    const a = mixed();
    const { report, annex } = documents(a, "en");
    // The report announces what its annex lists: it is read with it.
    expect(checkReport(joinReportDocuments(report, annex), "rgaa", "en", { audit: a }).issues).toEqual([]);
    const record = (md: string) => checkReport(md, "rgaa", "en", { audit: a }).issues.filter((i) => /test record/i.test(i));
    expect(record(annex)).toEqual([]);

    const { executed, partial, total } = testRecord(a, "rgaa").summary.cells;
    const inflated = report
      .replace(`${executed}/${total} executed`, `${executed + 9}/${total} executed`)
      .replace(`· ${partial} partial`, `· ${partial - 9} partial`);
    expect(inflated).not.toBe(report);
    expect(record(inflated).length).toBeGreaterThan(0);
    const dropped = annex.replace(/^\| RGAA 1\.1 \|.*\n/m, "");
    expect(dropped).not.toBe(annex);
    expect(record(dropped)).toHaveLength(1);
  });

  it("is written beside the report, one cell per line, with the shape the references document", () => {
    const a = mixed();
    const { testRecordPath } = writeReportFiles(a, { out: join(root, "audits"), lang: "en", standard: "rgaa" });
    expect(testRecordPath).toBe(join(root, "audits", `test-record-rgaa-${a.date}.json`));
    const raw = readFileSync(testRecordPath, "utf8");
    const written = JSON.parse(raw) as TestRecord;
    expect(written).toEqual(JSON.parse(JSON.stringify(testRecord(a, "rgaa"))));
    expect(written).toMatchObject({ v: 1, kind: "test-record", standard: "rgaa" });
    expect(raw.split("\n").filter((l) => l.startsWith('    {"id":"rgaa:'))).toHaveLength(258 * 5);
  });

  it("answers on the command line with the same numbers", async () => {
    const a = mixed();
    const file = join(root, "audit.json");
    writeFileSync(file, JSON.stringify(packAuditDocument(a, "rgaa", "en")));
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(console, "log").mockImplementation((s: unknown) => void out.push(String(s)));
    vi.spyOn(console, "error").mockImplementation((s: unknown) => void err.push(String(s)));
    const dir = join(root, "audits");
    expect(await main(["report", "--in", file, "--out", dir, "--standard", "rgaa", "--lang", "en"])).toBe(0);
    const line = testRecordLine(testRecord(a, "rgaa").summary, "en");
    expect(err.join("\n")).toContain(line);
    expect(existsSync(join(dir, `test-record-rgaa-${a.date}.json`))).toBe(true);
    out.length = 0;
    expect(await main(["pages", "--in", file, "--standard", "rgaa", "--lang", "en", "--json"])).toBe(0);
    const pages = JSON.parse(out.join("\n")) as { testRecord: unknown; pages: { id: string; tests: ExecutionCounts }[] };
    expect(pages.testRecord).toEqual(testRecord(a, "rgaa").summary);
    const contact = derivePages(a, pagesOf(a)).find((p) => p.id === "contact")!;
    expect(pages.pages.find((p) => p.id === "contact")!.tests).toEqual(testRecord(a, "rgaa", contact).summary.cells);
  });
});
