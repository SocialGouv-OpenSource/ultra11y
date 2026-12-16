// AN ADJUDICATED VERDICT HAS TO REACH THE PER-PAGE GRID.
//
// The grid is what a reviewer reads on a pull request — one row per page, with an « À évaluer »
// column — and it is the surface the whole adjudication tier exists to fill. If a verdict ruled
// at the standard's granularity stopped at the run-wide report, every page would keep showing
// « 90 à évaluer » on a run that had just decided 81 criteria, and the tier would look broken
// while working perfectly.
//
// It reaches it through one seam and one only: `derivePackResults(pageView(result, page))`.
// `pageView` narrows the criteria and findings to the page and carries everything else
// through — `packAdjudication` included — and `derivePackResults` prefers a recorded verdict
// over its own derivation. Pinned here because the two are in different modules, nothing else
// checks the join, and a `pageView` that "helpfully" dropped an unrelated field would silently
// empty the column.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { runAudit } from "../src/audit.js";
import { applyAdjudication, buildAdjudicationWorklist, type AdjudicationFile, type AdjudicationItem } from "../src/adjudicate.js";
import { type PageCriterionRow, pageCriterionRows, pageRate, pageStanding } from "../src/pages-report.js";
import { conformityStatus } from "../src/conformity.js";
import { subjectsAbsent, subjectsForPackCriterion } from "../src/adjudicate-subjects.js";
import { derivePackResults, loadPack } from "../src/standards/index.js";
import { derivePages, pagesOf, attributePages, pageGridModel, renderPageGrid, unattributedFindings } from "../src/pages.js";
import { tallyRows } from "../src/rates.js";
import { averageConformanceRate, renderPackReport } from "../src/report.js";
import type { AuditResult, Finding, PageScope } from "../src/types.js";
import { AUDITOR, validated } from "./validated-audit.js";
import { PAGES_DIR } from "../src/snapshot.js";
import { citing, markupDecides } from "./clearing.js";
import { auditCaptures, wholeCapture, writeSnapshot } from "./complete-capture.js";

const dir = mkdtempSync(join(tmpdir(), "u11y-grid-adj-"));
const PAGE = join(dir, "page.html");
writeFileSync(
  PAGE,
  `<!doctype html><html lang="fr"><head><title>Aide</title></head><body><main><h1>Aide</h1><img src="/a.svg" alt="Schéma du parcours" class="fr-responsive-img"><a href="/contact" class="fr-link">Nous contacter</a></main></body></html>`,
);

const SCOPE: PageScope[] = [{ id: "aide", name: "Aide", url: "https://x/aide", sources: [PAGE], basis: "snapshot" }];

const file = (items: AdjudicationItem[]): AdjudicationFile => ({
  tool: "ultra11y",
  kind: "adjudication",
  schemaVersion: 2,
  standard: "rgaa",
  auditDate: "2026-08-18",
  items,
});

/** Rule every criterion that carries evidence, citing the evidence it was shown. */
function adjudicated(): AuditResult {
  const base = runAudit({ inputs: [PAGE] });
  const items = buildAdjudicationWorklist(base, { standard: "rgaa" }).map((i) =>
    i.evidence.length && i.evidenceComplete !== false && markupDecides(i)
      ? ({ ...i, verdict: "C", justification: "vérifié sur la page", citations: citing(i, i.evidence[0]!) } as AdjudicationItem)
      : ({ ...i, verdict: "manual", reason: "undecidable" } as AdjudicationItem),
  );
  const r = applyAdjudication(base, file(items), { cwd: dir });
  expect(r.applied, r.issues.join("\n")).toBeGreaterThan(0);
  return r.audit;
}

const rowsFor = (audit: AuditResult) => {
  attributePages(audit, pagesOf(audit).length ? pagesOf(audit) : SCOPE);
  const page = derivePages(audit, SCOPE)[0]!;
  return pageCriterionRows(audit, page, "rgaa", "fr");
};

describe("the per-page grid carries what the adjudication decided", () => {
  it("drops « à évaluer » on the page for the criteria that were ruled", () => {
    const before = tallyRows(rowsFor(runAudit({ inputs: [PAGE] })));
    const after = tallyRows(rowsFor(adjudicated()));
    expect(after.manual).toBeLessThan(before.manual);
  });

  it("shows the verdict itself, and says an agent ruled it", () => {
    // `decidedBy: "agent"` also rides on a criterion the agent honestly left « manual », which
    // is right — the provenance says WHO looked, not what they concluded. What this pins is
    // that a DECIDED verdict reaches the page carrying its provenance, so a reader can tell a
    // conformity the engine proved from one an agent ruled.
    const rows = rowsFor(adjudicated());
    const ruled = rows.filter((r) => r.decidedBy === "agent" && r.status !== "manual");
    expect(ruled.length).toBeGreaterThan(0);
  });

  it("leaves a criterion the adjudication did NOT rule exactly where it was", () => {
    // The column has to stay honest: filling it is the point, faking it is the failure.
    const rows = rowsFor(adjudicated());
    expect(rows.some((r) => r.status === "manual")).toBe(true);
  });
});

describe("a non-conformity the agent ruled stays on the pages it was found on", () => {
  // Measured on a real 38-page RGAA sweep: seven NC verdicts, each resting on findings located on
  // zero to four pages, came back NC on all 38 — every sheet the same tally, whatever the page.
  const LABEL = (title: string) =>
    `<!doctype html><html lang="fr"><head><title>${title}</title></head><body><main><h1>${title}</h1><label for="e">Champ</label><input id="e" type="email"></main></body></html>`;

  function twoPages(): { audit: AuditResult; bad: string; good: string } {
    const root = mkdtempSync(join(tmpdir(), "u11y-grid-ruled-"));
    writeSnapshot(root, wholeCapture("bad", LABEL("Bad")));
    writeSnapshot(root, wholeCapture("good", LABEL("Good")));
    const audit = auditCaptures(root);
    const bad = join(root, PAGES_DIR, "bad", "dom.html");
    const good = join(root, PAGES_DIR, "good", "dom.html");
    return { audit, bad, good };
  }

  const ruleOn = (audit: AuditResult, bad: string): AuditResult => {
    const target = buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((item) => item.criteriaId === "11.2");
    expect(target, "11.2 has to be open for this test to mean anything").toBeDefined();
    const folded = applyAdjudication(
      audit,
      file([
        {
          ...target!,
          verdict: "NC",
          justification: "",
          findings: [{ file: bad, line: 1, message: "Étiquette non pertinente.", normativeRef: "11.2.1", snippet: "<label" }],
        } as AdjudicationItem,
      ]),
    );
    expect(folded.audit.packAdjudication?.criteria.find((c) => c.id === "11.2")?.status, folded.issues.join("\n")).toBe("NC");
    return folded.audit;
  };

  const grid = (audit: AuditResult) => {
    attributePages(audit, audit.scope.pages ?? []);
    return pageGridModel(audit, derivePages(audit, audit.scope.pages ?? []), "rgaa", "fr").status.get("11.2");
  };

  it("is NC where the finding is, and stays open where it is not", () => {
    const { audit, bad } = twoPages();
    const cells = grid(ruleOn(audit, bad));
    expect(cells?.get("bad")).toBe("NC");
    expect(cells?.get("good")).toBe("manual");
  });

  it("gives two pages two different sheets, and does not credit the agent where it ruled nothing", () => {
    const { audit, bad } = twoPages();
    const ruled = ruleOn(audit, bad);
    attributePages(ruled, ruled.scope.pages ?? []);
    const [badPage, goodPage] = derivePages(ruled, ruled.scope.pages ?? []);
    const badRows = pageCriterionRows(ruled, badPage!, "rgaa", "fr");
    const goodRows = pageCriterionRows(ruled, goodPage!, "rgaa", "fr");
    expect(tallyRows(badRows).nc).toBe(tallyRows(goodRows).nc + 1);
    expect(goodRows.find((r) => r.id === "11.2")?.decidedBy).toBeUndefined();
    expect(badRows.find((r) => r.id === "11.2")?.decidedBy).toBe("agent");
  });

  it("is not applicable on a page that has none of the criterion's subject, instead of open for ever", () => {
    // The run's NC closed the worklist item, so no later verdict could reach the other pages;
    // on a page with none of the subject there is nothing left to rule.
    const { audit, bad } = twoPages();
    const pc = loadPack("rgaa").criteria.find((c) => c.id === "11.2")!;
    audit.scope.pageSubjects = { bad: subjectsForPackCriterion("rgaa", "11.2", pc.wcag), good: [] };
    const ruled = ruleOn(audit, bad);
    const cells = grid(ruled);
    expect(cells?.get("bad")).toBe("NC");
    expect(cells?.get("good")).toBe("C");
    attributePages(ruled, ruled.scope.pages ?? []);
    const goodPage = derivePages(ruled, ruled.scope.pages ?? [])[1]!;
    expect(pageCriterionRows(ruled, goodPage, "rgaa", "fr").find((r) => r.id === "11.2")).toMatchObject({ status: "C", inapplicable: true });
  });

  it("survives a JSON round-trip, where the verdict's findings are copies of the stamped ones", () => {
    const { audit, bad } = twoPages();
    const cells = grid(JSON.parse(JSON.stringify(ruleOn(audit, bad))) as AuditResult);
    expect(cells?.get("bad")).toBe("NC");
    expect(cells?.get("good")).toBe("manual");
  });

  it("leaves a run-wide C on every page: it is a claim about the run, and is labelled as one", () => {
    const { audit } = twoPages();
    const target = buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((item) => item.criteriaId === "11.2");
    expect(target?.evidence.length).toBeGreaterThan(0);
    const folded = applyAdjudication(
      audit,
      file([{ ...target!, verdict: "C", justification: "Étiquettes pertinentes.", citations: citing(target!, target!.evidence[0]!) } as AdjudicationItem]),
    );
    const cells = grid(folded.audit);
    expect(cells?.get("bad")).toBe("C");
    expect(cells?.get("good")).toBe("C");
  });

  const recorded = (finding: Finding): AuditResult => {
    const { audit } = twoPages();
    audit.findings = [...audit.findings, finding];
    audit.packAdjudication = { standard: "rgaa", criteria: [{ id: "11.2", status: "NC", findings: [finding], decidedBy: "agent" }] };
    return audit;
  };

  const AT = (file: string): Finding => ({
    ruleId: "agent-adjudication",
    criteriaId: "11.2",
    file,
    line: 1,
    col: 1,
    selectorHint: "label",
    severity: "majeur",
    message: "Étiquette non pertinente.",
    remediation: "r",
    snippet: "<label",
  });

  it("lands on every page that declares the component it was found in", () => {
    const audit = recorded(AT("src/Shared.tsx"));
    for (const page of audit.scope.pages ?? []) page.sources = [...(page.sources ?? []), "src/Shared.tsx"];
    const cells = grid(audit);
    expect(cells?.get("bad")).toBe("NC");
    expect(cells?.get("good")).toBe("NC");
  });

  it("reaches no page when no page claims it, and is counted rather than spread", () => {
    const audit = recorded(AT("src/Nobody.tsx"));
    const cells = grid(audit);
    expect(cells?.get("bad")).toBe("manual");
    expect(cells?.get("good")).toBe("manual");
    expect(unattributedFindings(audit).filter((f) => f.file === "src/Nobody.tsx")).toHaveLength(1);
  });
});

describe("a page's rate is the RGAA page formula, conforming ÷ (conforming + non-conforming)", () => {
  const row = (status: "C" | "NC" | "manual", inapplicable = false): PageCriterionRow => ({
    id: "x",
    label: "x",
    group: "g",
    status,
    tests: [],
    decidedBy: "human",
    auditor: AUDITOR,
    ...(inapplicable ? { inapplicable } : {}),
  });
  const unruled = runAudit({ inputs: [new URL("./fixtures/non-conforming/bad.html", import.meta.url).pathname] });
  const available = validated({ c: 8, nc: 1, na: 2, manual: 0 });
  const unavailable = conformityStatus(unruled, "rgaa");
  const rows = [...Array.from({ length: 6 }, () => row("C")), row("C", true), row("C", true), row("NC"), row("manual")];

  it("under a pack: a criterion with no subject does not enter it", () => {
    const complete = rows.filter((r) => r.status !== "manual");
    expect(pageRate(complete, available)?.pct).toBe(86);
    expect(pageStanding(complete, available, "en")).toBe("86 % (6/7)");
    expect(pageStanding([row("C"), row("C"), row("NC"), row("C", true)], available, "en")).toBe("67 % (2/3)");
  });

  it("is replaced by the counts while a criterion is open, even on a validated audit", () => {
    expect(pageRate(rows, available)).toBeNull();
    expect(pageStanding(rows, available, "en")).toBe("8 C (2 NA included) · 1 NC · 1 to assess");
    expect(pageStanding(rows, available, "fr")).toBe("8 C (dont 2 NA) · 1 NC · 1 à évaluer");
  });

  it("is replaced by the counts, however complete the page, until the audit is validated", () => {
    const complete = [row("C"), row("C")];
    expect(unavailable.status).toBe("unavailable");
    expect(pageRate(complete, unavailable)).toBeNull();
    expect(pageStanding(complete, unavailable, "fr")).not.toMatch(/%/);
  });

  it("stays — when nothing applies on the page, rather than a score", () => {
    expect(pageRate([row("C", true)], available)?.pct).toBeNull();
    expect(pageStanding([row("C", true)], available, "en")).toBe("— (0/0)");
  });

  it("gives the WCAG core counts, never a rate", () => {
    expect(pageStanding(rows, conformityStatus(unruled, "wcag"), "en")).toBe("8 C (2 NA included) · 1 NC · 1 to assess");
  });
});

describe("a run-wide conformity on a page that has none of the criterion's subject", () => {
  const criterion = loadPack("rgaa").criteria.find((pc) => subjectsAbsent(subjectsForPackCriterion("rgaa", pc.id, pc.wcag), new Set()))!;
  const everything = subjectsForPackCriterion("rgaa", criterion.id, criterion.wcag);

  it("is not applicable there, and stays validated where the subject exists", () => {
    const bad = join(dir, "subject-a.html");
    const good = join(dir, "subject-b.html");
    writeFileSync(bad, "<!doctype html><html lang=fr><title>A</title><main><h1>A</h1></main></html>");
    writeFileSync(good, "<!doctype html><html lang=fr><title>B</title><main><h1>B</h1></main></html>");
    const audit = runAudit({ inputs: [bad, good] });
    audit.scope.pages = [
      { id: "with", name: "Avec", url: "https://x/with", sources: [bad], basis: "snapshot" },
      { id: "without", name: "Sans", url: "https://x/without", sources: [good], basis: "snapshot" },
    ];
    audit.scope.pagesAudited = ["with", "without"];
    audit.scope.pageSubjects = { with: everything, without: [] };
    audit.packAdjudication = { standard: "rgaa", criteria: [{ id: criterion.id, status: "C", justification: "ok", findings: [], decidedBy: "agent" }] };
    attributePages(audit, audit.scope.pages);
    const [withPage, withoutPage] = derivePages(audit, audit.scope.pages);
    const rowOf = (page: typeof withPage) => pageCriterionRows(audit, page!, "rgaa", "fr").find((r) => r.id === criterion.id)!;
    expect(rowOf(withPage)).toMatchObject({ status: "C", decidedBy: "agent" });
    expect(rowOf(withPage).inapplicable).toBeUndefined();
    expect(rowOf(withoutPage)).toMatchObject({ status: "C", inapplicable: true });
  });
});

describe("a strict page grid can adjudicate a run-level non-conformity", () => {
  it("puts an NC criterion back on the worklist and accepts its adjudication when another page is still open", () => {
    const root = mkdtempSync(join(tmpdir(), "u11y-grid-strict-"));
    writeSnapshot(
      root,
      wholeCapture(
        "bad",
        '<!doctype html><html lang="fr"><head><title>Bad</title></head><body><main><h1>Bad</h1><input type="image" src="/x.png"></main></body></html>',
      ),
    );
    writeSnapshot(
      root,
      wholeCapture("good", '<!doctype html><html lang="fr"><head><title>Good</title></head><body><main><h1>Good</h1><p>Texte</p></main></body></html>'),
    );
    const audit = auditCaptures(root);

    const before = pageGridModel(audit, derivePages(audit, audit.scope.pages ?? []), "rgaa", "fr");
    expect(before.status.get("1.1")?.get("bad")).toBe("NC");
    expect(before.status.get("1.1")?.get("good")).toBe("manual");

    const target = buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((item) => item.criteriaId === "1.1");
    expect(target, "the page gate would otherwise be impossible to close").toBeDefined();
    const abstained = applyAdjudication(
      audit,
      file([
        {
          ...target!,
          verdict: "manual",
          reason: "undecidable",
          justification: "The available evidence does not settle the unaffected page.",
        },
      ]),
    );
    const afterAbstention = pageGridModel(abstained.audit, derivePages(abstained.audit, abstained.audit.scope.pages ?? []), "rgaa", "fr");
    expect(afterAbstention.status.get("1.1")?.get("bad"), "an agent abstention must not erase a deterministic failure").toBe("NC");
    // …nor put the model's name on it: whoever abstained proved nothing.
    expect(derivePackResults(abstained.audit, "rgaa").find((c) => c.id === "1.1")?.decidedBy).not.toBe("agent");
    const annex = renderPackReport(abstained.audit, loadPack("rgaa"), "en");
    expect(annex).toMatch(/^\| RGAA 1\.1 — .* \| NC \| .* \| engine \|$/m);

    const folded = applyAdjudication(
      audit,
      file([
        {
          ...target!,
          verdict: "NA",
          justification: "No informative image is present on the unaffected rendered page.",
          // The image button IS harvested for 1.1 now (RGAA 1.1.3 is about it), so the NA has to
          // say which of the evidence it rules out of scope — the gate refuses an uncited one.
          citations: target!.evidence.slice(0, 1),
          findings: [],
        },
      ]),
    );
    expect(folded.issues.join("\n")).not.toMatch(/not open for adjudication/);
    expect(folded.audit.packAdjudication?.criteria.find((criterion) => criterion.id === "1.1")?.status).toBe("NA");
    // The verdict was asked for the unaffected page, and lands there; the page the engine
    // proved non-conformant stays non-conformant, and so does the run.
    const after = pageGridModel(folded.audit, derivePages(folded.audit, folded.audit.scope.pages ?? []), "rgaa", "fr");
    expect(after.status.get("1.1")?.get("bad"), "a clearing verdict must not erase a deterministic failure").toBe("NC");
    expect(after.status.get("1.1")?.get("good")).toBe("C");
    expect(derivePackResults(folded.audit, "rgaa").find((criterion) => criterion.id === "1.1")?.status).toBe("NC");
  });
});

describe("two pages judged from source carry their own rates (#156)", () => {
  // Measured on the non-conforming fixture: « home » rendered from bad.html carries every
  // finding, « about » carries none, and after an RGAA adjudication both read « 85 % (70/82) » —
  // the overall rate. On a source page a non-conformity found elsewhere is « à évaluer », and the
  // page rate counted « à évaluer » in its denominator like a non-conformity, so no page could
  // differ from another.
  const BAD = join(process.cwd(), "tests/fixtures/non-conforming/bad.html");

  function sourcePages(): AuditResult {
    const audit = runAudit({ inputs: [BAD] });
    audit.scope.pages = [
      { id: "home", name: "Home", url: "https://x/", sources: [BAD], basis: "attributed" },
      { id: "about", name: "About", url: "https://x/about", basis: "attributed" },
    ];
    attributePages(audit, audit.scope.pages);
    return audit;
  }

  /** Rule what the engine raised nothing on: a C citing its evidence, an NA where there is none,
   *  and nothing where the source alone cannot say. */
  function ruled(audit: AuditResult): AuditResult {
    const items = buildAdjudicationWorklist(audit, { standard: "rgaa" })
      .filter((i) => !i.signals?.length)
      .map((i) =>
        i.evidence.length && i.evidenceComplete !== false && markupDecides(i)
          ? ({ ...i, verdict: "C", justification: "vérifié sur le code", citations: citing(i, i.evidence[0]!) } as AdjudicationItem)
          : i.evidence.length
            ? ({ ...i, verdict: "manual", reason: "undecidable" } as AdjudicationItem)
            : ({ ...i, verdict: "NA", justification: "aucun sujet de ce critère dans le périmètre", findings: [] } as AdjudicationItem),
      );
    const r = applyAdjudication(audit, file(items), { cwd: dir });
    expect(r.applied, r.issues.join("\n")).toBeGreaterThan(0);
    return r.audit;
  }

  const rowsOf = (audit: AuditResult, id: string) =>
    pageCriterionRows(audit, derivePages(audit, audit.scope.pages ?? []).find((p) => p.id === id)!, "rgaa", "fr");

  it("gives the page with the findings fewer conformities and more failures than the page without", () => {
    const audit = ruled(sourcePages());
    const home = rowsOf(audit, "home");
    const about = rowsOf(audit, "about");
    expect(tallyRows(home).nc).toBeGreaterThan(0);
    expect(tallyRows(about).nc).toBe(0);
    expect(tallyRows(home).c).toBeGreaterThan(0);
    // An agent ruled these pages: they have counts, and no rate (#243).
    expect(pageRate(home, conformityStatus(audit, "rgaa"))).toBeNull();
    expect(pageRate(about, conformityStatus(audit, "rgaa"))).toBeNull();
  });

  it("prints the criteria still to assess beside the decided ones, and no rate", () => {
    const audit = ruled(sourcePages());
    for (const id of ["home", "about"]) {
      const rows = rowsOf(audit, id);
      const open = tallyRows(rows).manual;
      expect(open).toBeGreaterThan(0);
      expect(pageStanding(rows, conformityStatus(audit, "rgaa"), "fr")).toMatch(new RegExp(`^\\d+ C .*· \\d+ NC · ${open} à évaluer$`));
    }
  });

  it("states two different standings in the grid's counts row and in the mean's operands", () => {
    const audit = ruled(sourcePages());
    const grid = renderPageGrid(audit, audit.scope.pages ?? [], "rgaa", "fr");
    const rateRow = grid.split("\n").find((l) => l.startsWith("| **Critères** |"))!;
    const cells = rateRow
      .split("|")
      .slice(2, -1)
      .map((c) => c.trim());
    expect(cells).toHaveLength(2);
    expect(cells[0]).not.toBe(cells[1]);
    expect(cells[0]).toBe(`**${pageStanding(rowsOf(audit, "home"), conformityStatus(audit, "rgaa"), "fr")}**`);
    const avg = averageConformanceRate(audit, derivePages(audit, audit.scope.pages ?? []), "rgaa", "fr");
    expect(avg.pct).toBeNull();
    expect(new Set(avg.pages.map((p) => `${p.validated}/${p.applicable}`)).size).toBe(2);
  });

  it("has no rate on a page where nothing was decided — never 100 %", () => {
    const audit = sourcePages();
    const t = tallyRows(rowsOf(audit, "about"));
    expect(t.c - t.na + t.nc).toBe(0);
    expect(pageRate(rowsOf(audit, "about"), conformityStatus(audit, "rgaa"))).toBeNull();
    expect(pageStanding(rowsOf(audit, "about"), conformityStatus(audit, "rgaa"), "en")).not.toMatch(/%/);
    const avg = averageConformanceRate(audit, derivePages(audit, audit.scope.pages ?? []), "rgaa", "fr");
    expect(avg.excluded).toContain("about");
    expect(avg.pages.map((p) => p.id)).not.toContain("about");
  });
});
