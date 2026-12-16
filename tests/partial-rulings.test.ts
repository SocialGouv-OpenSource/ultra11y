// A RULING LIMITED TO SOME PAGES TAKES NOTHING FROM THE OTHERS. Two pages, ruled one after the other in
// every order of verdicts, by the three ways a ruling reaches the grid: the live fold, the second
// reading and the replay of the ledger. Every capture is synthetic: no model, no browser.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AdjudicationFile, type AdjudicationItem, type Evidence, applyAdjudication, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { buildCollection } from "../src/collection.js";
import { type VerdictLedger, entriesFrom, evidenceAnchorsOf, mergeLedger, replayLedger } from "../src/ledger.js";
import { attributePages, derivePages, pageView, pagesOf } from "../src/pages.js";
import { type RawDecision, applySecondReading, buildSecondReading, prefillTrial, readingLedger } from "../src/second-reading.js";
import { finalVerdicts } from "../src/standards/index.js";
import type { AuditResult } from "../src/types.js";
import { buildConformityWorklist, conformityClaimsFromAudit } from "../src/verify.js";
import { auditCaptures, wholeCapture, writeSnapshot } from "./complete-capture.js";

type Verdict = "C" | "NA" | "NC" | "manual";
const VERDICTS: Verdict[] = ["C", "NA", "NC", "manual"];
const ID = "6.1";

let root: string;
let audit: AuditResult;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u-partial-"));
  for (const id of ["a", "b"])
    writeSnapshot(
      root,
      wholeCapture(
        id,
        `<html lang="fr"><head><title>${id}</title></head><body><main><h1>${id}</h1><a id="to-${id}" href="/${id}">${id}</a></main></body></html>`,
      ),
    );
  audit = auditCaptures(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const offered = (from: AuditResult, pages?: string[], id = ID, standard: "rgaa" | "wcag" = "rgaa"): AdjudicationItem =>
  buildAdjudicationWorklist(from, { standard, cwd: root, reopen: [id], ...(pages ? { pages } : {}) }).find((i) => i.criteriaId === id)!;
const on = (it: AdjudicationItem, page: string): Evidence => it.evidence.find((e) => e.file.includes(`/${page}/`))!;
const finding = (it: AdjudicationItem, page: string, normativeRef = `${ID}.1`) => {
  const { file, line, selector, snippet } = on(it, page);
  return { file, line, selector, snippet, message: `The link of ${page} does not say where it goes.`, severity: "majeur" as const, normativeRef };
};
/** What is said of one page, in the words of a verdict. */
const said = (it: AdjudicationItem, page: string, verdict: Verdict): Partial<AdjudicationItem> =>
  verdict === "NC"
    ? { verdict, justification: `Fails on ${page}.`, findings: [finding(it, page)] }
    : verdict === "manual"
      ? { verdict, reason: "undecidable", justification: `Not settled on ${page}.`, findings: [] }
      : { verdict, justification: `Read on ${page}.`, findings: [], citations: [{ ...on(it, page), tests: it.testIds }] };
const file = (item: AdjudicationItem, pages?: string[], standard = "rgaa"): AdjudicationFile =>
  ({
    tool: "ultra11y",
    kind: "adjudication",
    schemaVersion: 2,
    standard,
    auditDate: "2026-01-01",
    ...(pages ? { scope: { pages } } : {}),
    items: [item],
  }) as AdjudicationFile;

/** Rule one page, in a worklist limited to it; again if it is decided, as a named auditor may. */
function rule(from: AuditResult, page: string, verdict: Verdict, over: Partial<AdjudicationItem> = {}) {
  const it = offered(from, [page]);
  const adj = file({ ...it, ...said(it, page, verdict), ...over }, [page]);
  const r = applyAdjudication(from, adj, { cwd: root, reopen: [ID] });
  expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
  return { audit: r.audit, entries: entriesFrom(adj, new Set([ID]), "2026-01-01", root, pagesOf(from)) };
}
/** The same, by a judge reading that page alone. */
function judge(from: AuditResult, page: string, verdict: Verdict) {
  const { file: f } = buildSecondReading(from, { standard: "rgaa", cwd: root, scope: { criteria: [ID], pages: [page] } });
  const it = offered(audit);
  const { tests: _tests, ...evidence } = { ...on(it, page), tests: [] };
  for (const e of f.entries)
    e.decisions = [
      { cells: [`rgaa:${ID}.*@*`], decision: "revised", reason: `Read on ${page}.`, evidence: [evidence], revision: said(it, page, verdict) } as RawDecision,
    ];
  const r = applySecondReading(from, JSON.parse(JSON.stringify(f)), { cwd: root });
  expect(r.refused).toBeUndefined();
  return r;
}
const replayed = (ledger: VerdictLedger): AuditResult => {
  const now = auditCaptures(root);
  const rp = replayLedger(now, JSON.parse(JSON.stringify(ledger)), { cwd: root, standard: "rgaa" });
  const r = applyAdjudication(now, rp.adj, { cwd: root, residualReasons: rp.residualReasons, withdrawn: rp.withdrawn, reopen: rp.reopen });
  expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
  return r.audit;
};

const run = (from: AuditResult, standard: "rgaa" | "wcag" = "rgaa", id = ID) => finalVerdicts(from, standard).find((v) => v.id === id)!;
const grid = (from: AuditResult): string[] => {
  const now = structuredClone(from);
  attributePages(now, pagesOf(now));
  const pages = derivePages(now, pagesOf(now)).map((p) => finalVerdicts(pageView(now, p), "rgaa", p.id).find((v) => v.id === ID)!.status);
  return [run(now).status, ...pages];
};
const shown = (v: Verdict): string => (v === "NA" ? "C" : v);
const whole = (a: Verdict, b: Verdict): string => (a === "NC" || b === "NC" ? "NC" : a === "manual" || b === "manual" ? "manual" : "C");
const pairs = VERDICTS.flatMap((a) => VERDICTS.map((b) => [a, b] as const));
const failed = (from: AuditResult): string[] => run(from).occurrences.map((f) => f.selectorHint);
const expected = (a: Verdict, b: Verdict): string[] => [...(a === "NC" ? ["a#to-a"] : []), ...(b === "NC" ? ["a#to-b"] : [])];

describe("page a ruled, then page b", () => {
  it.each(pairs)("%s then %s: the live fold and the ledger keep what each page was told", (a, b) => {
    const first = rule(audit, "a", a);
    const second = rule(first.audit, "b", b);
    const ledger = mergeLedger(mergeLedger(undefined, "rgaa", first.entries), "rgaa", second.entries);
    for (const now of [second.audit, replayed(ledger)]) {
      expect(grid(now)).toEqual([whole(a, b), shown(a), shown(b)]);
      expect(failed(now).sort()).toEqual(expected(a, b));
    }
  });

  it.each(pairs)("%s then a judge's %s: the same, but a C is not given over a failure standing elsewhere", (a, b) => {
    const first = rule(audit, "a", a);
    const r = judge(first.audit, "b", b);
    const refused = a === "NC" && (b === "C" || b === "NA");
    const ledger = readingLedger(mergeLedger(undefined, "rgaa", first.entries), r, root);
    for (const now of [r.audit, replayed(ledger)]) {
      expect(grid(now)).toEqual([whole(a, b), shown(a), refused ? "manual" : shown(b)]);
      expect(failed(now).sort()).toEqual(expected(a, b));
    }
  });
});

describe("what stands outside the pages ruled", () => {
  it("keeps the evidence each failure was found on", () => {
    const first = rule(audit, "a", "NC");
    const second = rule(first.audit, "b", "NC");
    const entry = mergeLedger(mergeLedger(undefined, "rgaa", first.entries), "rgaa", second.entries).entries[0]!;
    expect(entry).toMatchObject({ scope: ["a", "b"], evidenceFiles: [".ultra11y/pages/a/dom.html", ".ultra11y/pages/b/dom.html"], evidenceCount: 2 });
    for (const e of [...offered(audit, ["a"]).evidence, ...offered(audit, ["b"]).evidence])
      expect(entry.evidenceAnchors!.split(",")).toContain(evidenceAnchorsOf([e], root));
  });

  it("signs with a person's name only what that person ruled", () => {
    const person = { decidedBy: "human" as const, auditor: { name: "Auditor One" } };
    for (const [one, two] of [
      [{}, person],
      [person, {}],
    ]) {
      const first = rule(audit, "a", "NC", one);
      const second = rule(first.audit, "b", "NC", two);
      const entry = second.audit.packAdjudication!.criteria.find((c) => c.id === ID)!;
      expect(entry.findings).toHaveLength(2);
      expect(entry).toMatchObject({ decidedBy: "agent" });
      expect(entry.auditor).toBeUndefined();
      expect(mergeLedger(mergeLedger(undefined, "rgaa", first.entries), "rgaa", second.entries).entries[0]).toMatchObject({ decidedBy: "agent" });
    }
  });

  it("outlives a verdict the gate refuses on another page", () => {
    const { audit: first } = rule(audit, "a", "NC");
    const it = offered(first, ["b"]);
    const r = applyAdjudication(first, file({ ...it, ...said(it, "b", "C"), justification: "" }, ["b"]), { cwd: root, reopen: [ID] });
    expect(r.rejectedCriteria).toEqual([ID]);
    expect(grid(r.audit)).toEqual(["NC", "NC", "manual"]);
  });

  it("holds for the WCAG core too, where the judge reads one page", () => {
    const item = offered(audit, undefined, "2.4.4", "wcag");
    const draft = applyAdjudication(audit, file({ ...item, verdict: "NC", findings: [finding(item, "a", "2.4.4")] }, undefined, "wcag"), { cwd: root }).audit;
    expect(run(draft, "wcag", "2.4.4").status).toBe("NC");
    const { file: f } = buildSecondReading(draft, { standard: "wcag", cwd: root, scope: { criteria: ["2.4.4"], pages: ["b"] } });
    f.entries[0]!.decisions = [
      {
        cells: ["wcag:2.4.4@*"],
        decision: "revised",
        reason: "Not settled.",
        evidence: [on(item, "b")],
        revision: { verdict: "manual", reason: "undecidable" },
      },
    ];
    const r = applySecondReading(draft, f, { cwd: root });
    expect(r.reading!.entries[0]).toMatchObject({ outcome: "revised", result: "NC" });
    expect(run(r.audit, "wcag", "2.4.4")).toMatchObject({ status: "NC", occurrences: [{ selectorHint: "a#to-a" }] });
    expect(r.audit.residualRisks.some((x) => x.criteriaId === "2.4.4")).toBe(false);
  });
});

describe("what is missing from the whole site", () => {
  const missing = (it: AdjudicationItem): AdjudicationItem => ({
    ...it,
    verdict: "NC",
    siteWide: "12.1.1",
    justification: "No second navigation system.",
    findings: [],
    citations: [on(it, "a") ?? on(offered(audit), "a")],
  });
  const foldOn = (from: AuditResult, pages?: string[]) => applyAdjudication(from, file(missing(offered(from, pages, "12.1")), pages), { cwd: root });

  it("is not replayed once the site gained what it was missing", () => {
    const menu = '<nav aria-label="Menu"><ul><li><a href="/a">a</a></li><li><a href="/b">b</a></li></ul></nav>';
    const site = (header: string): AuditResult => {
      for (const id of ["a", "b"])
        writeSnapshot(
          root,
          wholeCapture(id, `<html lang="fr"><head><title>${id}</title></head><body><header>${header}</header><main><h1>${id}</h1></main></body></html>`),
        );
      return auditCaptures(root);
    };
    const item = missing(offered(site(menu), undefined, "12.1"));
    expect(item.citations).toHaveLength(1);
    const ledger = mergeLedger(undefined, "rgaa", entriesFrom(file(item), new Set(["12.1"]), "2026-01-01", root, pagesOf(audit)));
    expect(run(replayed(ledger), "rgaa", "12.1").status).toBe("NC");
    site(`${menu}<form role="search" action="/search"><input type="search" name="q" aria-label="Search"><button>Search</button></form>`);
    expect(run(replayed(ledger), "rgaa", "12.1").status).toBe("manual");
  });

  it("is not said from a reading limited to some pages, whether the others were captured or not", () => {
    expect(foldOn(audit).rejectedCriteria).toEqual([]);
    const limited = foldOn(audit, ["a"]);
    expect(limited.rejectedCriteria).toEqual(["12.1"]);
    expect(limited.issues.join()).toMatch(/siteWide NC speaks of every page, and this worklist is limited to a/);

    const sample = { pages: ["a", "b", "c"].map((id) => ({ id, name: id, url: `https://example.test/${id}` })) };
    writeFileSync(join(root, ".ultra11yrc.json"), JSON.stringify({ sample }));
    audit.scope.collection = buildCollection(audit, root);
    for (const pages of [undefined, ["a"], ["a", "b"]]) {
      const r = foldOn(audit, pages);
      expect(r.rejectedCriteria).toEqual(["12.1"]);
      expect(r.issues.join()).toMatch(/needs every page in scope collected — .*page c/);
      expect(run(r.audit, "rgaa", "12.1").status).toBe("manual");
    }
  });
});

describe("the trial that follows a limited second reading", () => {
  const trial = (pages?: string[]) => {
    const it = offered(audit);
    const citations = ["a", "b"].map((p) => ({ ...on(it, p), tests: it.testIds }));
    const draft = applyAdjudication(audit, file({ ...it, verdict: "C", justification: "Both links say where they go.", findings: [], citations }), {
      cwd: root,
    }).audit;
    const { file: f } = buildSecondReading(draft, { standard: "rgaa", cwd: root, scope: { criteria: [ID], ...(pages ? { pages } : {}) } });
    f.entries[0]!.decisions = [{ cells: [`rgaa:${ID}.*@*`], decision: "confirmed", reason: "It holds.", evidence: [on(it, "a")] }];
    const r = applySecondReading(draft, f, { cwd: root });
    expect(r.reading!.entries[0]!.outcome).toBe("confirmed");
    return prefillTrial(r.audit, "rgaa", buildConformityWorklist(conformityClaimsFromAudit(r.audit, "rgaa")), root).map((x) => x.verdict);
  };
  it("leaves open a conformity of the whole run when some page was not read again", () => {
    expect(trial(["a"])).toEqual([null]);
    expect(trial(["a", "b"])).toEqual(["supported"]);
    expect(trial()).toEqual(["supported"]);
  });
});
