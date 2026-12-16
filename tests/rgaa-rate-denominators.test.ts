// #245 — HOW a rate is computed, once src/conformity.ts says it may exist. One formula
// (src/rates.ts) over one set of operands: validated ÷ (validated + non-conforming), the criteria
// with no subject in neither term, and no number at all over an empty denominator. The global
// rate counts each criterion once over the sample; the mean is the plain average of the sample
// pages' own rates; a journey state feeds its page and is never a page.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { checkReport } from "../src/check.js";
import { conformityStatus } from "../src/conformity.js";
import { renderHtmlDocument } from "../src/html.js";
import { indexDoc } from "../src/html-report.js";
import { derivePages, pageGridModel, pagesOf, renderPageGrid } from "../src/pages.js";
import { pagesForStandard, renderPagesIndex } from "../src/pages-report.js";
import { automaticPassRate, conformanceRate } from "../src/rates.js";
import { averageConformanceRate, jsonRates, renderPackReport } from "../src/report.js";
import { discoverAudits, evolution, summarize } from "../src/serve-history.js";
import { auditDocumentFor } from "../src/standards/document.js";
import { loadPack } from "../src/standards/index.js";
import type { AuditResult, PackCriterionAdjudication, Status } from "../src/types.js";
import { type GridPage, humanGrid } from "./validated-audit.js";

const ids = loadPack("rgaa").criteria.map((c) => c.id);
const root = mkdtempSync(join(tmpdir(), "u11y-rates-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const mean = (audit: AuditResult) => averageConformanceRate(audit, derivePages(audit, pagesOf(audit)), "rgaa", "fr");
const pagesJson = (audit: AuditResult) => pagesForStandard(audit, derivePages(audit, pagesOf(audit)), "rgaa", "fr");
const history = (audit: AuditResult) => {
  const dir = mkdtempSync(join(root, "h-"));
  mkdirSync(join(dir, "run"));
  writeFileSync(join(dir, "run", "audit-latest.json"), JSON.stringify(auditDocumentFor(audit, "rgaa", "fr")));
  return summarize(discoverAudits(dir)[0]!, "rgaa", "fr");
};

describe("the formula", () => {
  it("leaves NA out of both terms: 36 C, 21 NC, 49 NA is 36/57, not 36/106 nor 57/106", () => {
    // `c` counts the criteria conforming for want of a subject, as every tally does.
    expect(conformanceRate({ c: 36 + 49, nc: 21, na: 49, manual: 0 })).toEqual({
      pct: 63,
      validated: 36,
      nc: 21,
      applicable: 57,
      na: 49,
      open: 0,
      decided: 106,
      total: 106,
    });
  });

  it.each([
    ["nothing applicable", { c: 106, nc: 0, na: 106, manual: 0 }],
    ["nothing decided", { c: 0, nc: 0, na: 0, manual: 106 }],
    ["an empty grid", { c: 0, nc: 0, na: 0, manual: 0 }],
    ["a criterion still open", { c: 105, nc: 0, na: 49, manual: 1 }],
  ])("gives no percentage for %s", (_name, tally) => {
    expect(conformanceRate(tally).pct).toBeNull();
  });

  it("gives the automatic pass rate the same operands, and no default over nothing", () => {
    const row = (status: Status, extra = {}) => ({ status, ...extra });
    const ruled = { decidedBy: "agent" as const };
    expect(automaticPassRate([row("C"), row("NC"), row("C", { inapplicable: true }), row("C", ruled), row("manual")])).toBe(50);
    expect(automaticPassRate([])).toBeNull();
    expect(automaticPassRate([row("manual"), row("C", { inapplicable: true }), row("C", ruled)])).toBeNull();
  });
});

describe("a human grid of 36 C, 21 NC and 49 NA", () => {
  const audit = humanGrid([{ id: "accueil", nc: ids.slice(0, 21), na: ids.slice(57) }]);

  it("is 36/57 in the typed answer, the mean, the page, the JSON and the history", () => {
    const operands = { pct: 63, validated: 36, applicable: 57 };
    expect(conformityStatus(audit, "rgaa")).toMatchObject({ status: "available", ...operands, na: 49 });
    expect(jsonRates(audit, "rgaa")).toMatchObject({
      conformanceRatePct: 63,
      conformity: operands,
      criteria: { c: 85, nc: 21, na: 49, manual: 0, total: 106 },
    });
    expect(mean(audit)).toMatchObject({ pct: 63, pages: [operands] });
    expect(pagesJson(audit)).toMatchObject([{ conformanceRatePct: 63, validated: 36, applicable: 57 }]);
    const s = history(audit);
    expect(s.conformity).toMatchObject(operands);
    expect(s.average).toMatchObject({ pct: 63, pages: [operands] });
    expect(s.pages[0]!.rate).toMatchObject(operands);
  });

  it("is 36/57 in every text, and neither 34 % (36/106) nor 54 % (57/106) appears", () => {
    const md = renderPackReport(audit, loadPack("rgaa"), "fr");
    const texts = [
      md,
      renderHtmlDocument(indexDoc(audit, { standard: "rgaa", lang: "fr" })),
      renderPageGrid(audit, audit.scope.pages!, "rgaa", "fr"),
      renderPagesIndex(audit, derivePages(audit, pagesOf(audit)), { standard: "rgaa", lang: "fr" }),
    ];
    for (const text of texts) {
      expect(text).toMatch(/63 ?%[^\n]{0,120}36 ?[÷/] ?57/);
      expect(text).not.toMatch(/(?<!\d)(?:34|54) ?%/);
    }
    expect(checkReport(md, "rgaa", "fr", { audit }).issues).toEqual([]);
  });

  it("`check` refuses the same report quoting another denominator", () => {
    const md = renderPackReport(audit, loadPack("rgaa"), "fr");
    const tampered = md.replace(/63% — ([^\n]*)\(36 ÷ 57\)/, "34% — $1(36 ÷ 106)");
    expect(tampered).not.toBe(md);
    expect(checkReport(tampered, "rgaa", "fr", { audit }).issues.join("\n")).toContain("36 ÷ 57");
    const empty = md.replace(/63% — ([^\n]*)\(36 ÷ 57\)/, "100% — $1(0 ÷ 0)");
    expect(checkReport(empty, "rgaa", "fr", { audit }).issues.join("\n")).toContain("un dénominateur vide qui n'a pas de taux");
  });
});

describe("a grid with no rate", () => {
  const none = (audit: AuditResult, reason: string) => {
    expect(conformityStatus(audit, "rgaa")).toMatchObject({ status: "unavailable", reason });
    expect(jsonRates(audit, "rgaa").conformanceRatePct).toBeNull();
    expect(mean(audit).pct).toBeNull();
    for (const page of pagesJson(audit)) expect(page.conformanceRatePct).toBeNull();
    const s = history(audit);
    expect(s.conformity).toMatchObject({ status: "unavailable", reason });
    expect(s.average).toBeUndefined();
    expect(s.pages.every((p) => p.rate === null)).toBe(true);
    expect(evolution(s, history(humanGrid([{ id: "accueil" }]))).rateDelta).toBeNull();
    const md = renderPackReport(audit, loadPack("rgaa"), "fr");
    expect(md).not.toMatch(/100 ?% ?[—(]/);
    expect(checkReport(md, "rgaa", "fr", { audit }).issues).toEqual([]);
  };
  const change = (audit: AuditResult, id: string, patch: object): AuditResult => ({
    ...audit,
    packAdjudication: { standard: "rgaa", criteria: audit.packAdjudication!.criteria.map((c) => (c.id === id ? { ...c, ...patch } : c)) },
  });

  it("where everything is NA: not 100 %, and not 0 % either, the automatic rate included", () => {
    const audit = humanGrid([{ id: "accueil", na: ids }]);
    none(audit, "nothing-applicable");
    expect(jsonRates(audit, "rgaa").automaticPassRatePct).toBeNull();
    expect(auditDocumentFor(audit, "rgaa", "fr")).toMatchObject({ automaticPassRatePct: null });
    expect(mean(audit)).toMatchObject({ pages: [], excluded: ["accueil"] });
  });

  it("where one criterion is open", () => {
    none(change(humanGrid([{ id: "accueil" }]), "1.1", { status: "manual", pages: undefined }), "open-criteria");
  });

  it("where one criterion was not decided by a named human", () => {
    none(change(humanGrid([{ id: "accueil" }]), "1.1", { decidedBy: "agent", auditor: undefined }), "not-human-validated");
  });
});

describe("a sample of two pages with journey states", () => {
  const pages: GridPage[] = [
    { id: "accueil", nc: ids.slice(0, 2), na: ids.slice(6) }, // 4/6
    { id: "contact", na: ids.slice(10) }, // 10/10 as first shown
  ];
  // Contradictory states of the contact page: the first conforms, the next two fail the same
  // criterion, and one of them fails another criterion the page has no subject for at first.
  const states: GridPage[] = [
    { id: "envoi-01", stateOf: "contact", na: ids.slice(10) },
    { id: "envoi-02", stateOf: "contact", nc: [ids[3]!], na: ids.slice(10) },
    { id: "erreur-01", stateOf: "contact", nc: [ids[3]!, ids[10]!], na: ids.slice(11) },
  ];
  const before = humanGrid(pages);
  const audit = humanGrid([...pages, ...states]);

  it("without its states: the global rate counts each criterion once, the mean weighs each page once", () => {
    expect(conformityStatus(before, "rgaa")).toMatchObject({ pct: 80, validated: 8, applicable: 10 });
    // (4/6 + 10/10) ÷ 2 = 83.3 %, neither the global 80 % nor the pooled 14/16 = 87.5 %.
    expect(mean(before)).toMatchObject({
      pct: 83,
      pages: [
        { id: "accueil", validated: 4, applicable: 6 },
        { id: "contact", validated: 10, applicable: 10 },
      ],
    });
  });

  it("an NC in a state reaches its page and the global criterion, once each", () => {
    // Criteria 0, 1, 3 and 10 fail somewhere: 4 NC, however many states repeat them.
    expect(conformityStatus(audit, "rgaa")).toMatchObject({ pct: 64, validated: 7, applicable: 11, scope: { pages: [{ id: "accueil" }, { id: "contact" }] } });
    expect(jsonRates(audit, "rgaa").criteria.nc).toBe(4);
    expect(mean(audit).pages).toMatchObject([
      { id: "accueil", validated: 4, applicable: 6 },
      { id: "contact", validated: 9, applicable: 11 },
    ]);
  });

  it("the states add no page to the mean, and say so", () => {
    const avg = mean(audit);
    expect(avg.pct).toBe(Math.round(((4 / 6 + 9 / 11) / 2) * 100));
    expect(avg.outside).toEqual({ states: 3, routes: 0 });
  });

  it("the page, the mean, the grid and the JSON print the same operands", () => {
    const contact = pagesJson(audit).find((p) => p.id === "contact")!;
    expect(contact).toMatchObject({ conformanceRatePct: 82, validated: 9, applicable: 11 });
    expect(renderPageGrid(audit, audit.scope.pages!, "rgaa", "fr")).toContain("**82 % (9/11)**");
    const md = renderPackReport(audit, loadPack("rgaa"), "fr");
    expect(md).toContain("82 % (9/11)");
    expect(md).toContain("(7 ÷ 11)");
    expect(checkReport(md, "rgaa", "fr", { audit }).issues).toEqual([]);
  });

  it("an NC anchored in a state nobody ruled apart still reaches its page", () => {
    const id = ids[3]!;
    const bare = (patch: (c: PackCriterionAdjudication) => Partial<PackCriterionAdjudication> = () => ({})): AuditResult => ({
      ...audit,
      packAdjudication: {
        standard: "rgaa",
        criteria: audit.packAdjudication!.criteria.map((c) => {
          const { "envoi-02": _a, "erreur-01": _b, ...pages } = c.pages!;
          return { ...c, pages, ...(c.id === id ? patch(c) : {}) };
        }),
      },
    });
    const cell = (a: AuditResult) =>
      pageGridModel(a, derivePages(a, pagesOf(a)), "rgaa", "fr")
        .status.get(id)!
        .get("contact");
    expect(mean(bare()).pages).toMatchObject([
      { id: "accueil", validated: 4, applicable: 6 },
      { id: "contact", validated: 9, applicable: 11 },
    ]);
    // A recommendation fails nothing, and a state that says the defect is not shown there is taken at its word.
    expect(cell(bare())).toBe("NC");
    expect(cell(bare((c) => ({ findings: c.findings.map((f) => ({ ...f, advisory: true })) })))).toBe("C");
    const released = (c: PackCriterionAdjudication) =>
      Object.fromEntries(
        c.findings.map((f) => [f.page!, { status: "C" as const, justification: "Not displayed in this state.", notShownHere: [`${f.file}:${f.line}`] }]),
      );
    expect(cell(bare((c) => ({ pages: { contact: c.pages!.contact!, ...released(c) } })))).toBe("C");
  });

  it("a page where nothing applies is left out of the mean, not averaged at 100 %", () => {
    const withEmpty = humanGrid([...pages, { id: "vide", na: ids }]);
    expect(mean(withEmpty)).toMatchObject({ pct: 83, excluded: ["vide"], pages: [{ id: "accueil" }, { id: "contact" }] });
    expect(pagesJson(withEmpty).find((p) => p.id === "vide")).toMatchObject({ conformanceRatePct: null, validated: 0, applicable: 0 });
  });
});
