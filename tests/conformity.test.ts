// #243 — a conformity rate, and the level it reaches, exist only once EVERY criterion of the
// standard was decided by a named human over the whole sample, the engine's verdicts included.
// Everything else is a diagnosis: counts, coverage, findings, and « non validé — taux
// indisponible ». One function answers (src/conformity.ts); this file holds every surface to it.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { checkReport } from "../src/check.js";
import { conformityStatus } from "../src/conformity.js";
import { renderHtmlDocument } from "../src/html.js";
import { compositeDoc, indexDoc, pageDoc, pagesIndexDoc } from "../src/html-report.js";
import { derivePages, renderPageGrid } from "../src/pages.js";
import { pagesForStandard, renderPagesDocument, renderPagesIndex } from "../src/pages-report.js";
import { renderPrdDoc } from "../src/prd.js";
import { jsonRates, renderPackReport } from "../src/report.js";
import { exportStatic } from "../src/serve.js";
import { discoverAudits, evolution, summarize } from "../src/serve-history.js";
import { derivePackResults, loadPack } from "../src/standards/index.js";
import { auditDocumentFor, unwrapAudit } from "../src/standards/document.js";
import type { AuditResult, DynamicResult, Lang } from "../src/types.js";
import { AUDITOR, BY_AGENT, BY_HUMAN, ruled, threePages } from "./validated-audit.js";

// `scan --merge` through the real CLI, without a browser.
const scanned: DynamicResult = { tool: "ultra11y", engine: "axe-core@playwright (local)", target: "https://exemple.fr", date: "2026-07-06", findings: [] };
vi.mock("../src/scan-local.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/scan-local.js")>()),
  runScanLocal: async () => scanned,
}));
const { main } = await import("../src/cli.js");

const FIX = new URL("./fixtures/", import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), "u11y-conformity-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

const engineOnly = threePages();
const human = ruled(engineOnly);
const agentOnly = ruled(engineOnly, () => BY_AGENT);
const firstTheme = (id: string) => id.startsWith("1.");
/** Complete grid, a sampled human review of it: one theme confirmed, the agent did the rest. */
const sampledReview = ruled(engineOnly, (id) => (firstTheme(id) ? BY_HUMAN : BY_AGENT));
/** A human started the grid and has not finished it. */
const partlyHuman = ruled(engineOnly, (id) => (firstTheme(id) ? BY_HUMAN : undefined));
/** Every criterion confirmed, except that the engine's own non-conformities were left as found. */
const engineKept = ruled(engineOnly, (id) => (id === "8.3" || id === "8.5" ? undefined : BY_HUMAN));

const UNVALIDATED: [name: string, audit: AuditResult, reason: string][] = [
  ["engine-only", engineOnly, "open-criteria"],
  ["complete agent-only", agentOnly, "not-human-validated"],
  ["partially human", partlyHuman, "open-criteria"],
  ["complete, with a sampled human review", sampledReview, "not-human-validated"],
  ["human but for the engine's verdicts", engineKept, "not-human-validated"],
];

describe("conformityStatus — who may publish a rate", () => {
  it("states the rate, its operands, scope, date, auditors and validation of a fully human audit", () => {
    const c = conformityStatus(human, "rgaa");
    expect(c).toMatchObject({
      status: "available",
      validation: "validated",
      date: engineOnly.date,
      auditors: [AUDITOR],
      scope: { criteria: 106, pages: [{ id: "accueil" }, { id: "aide" }, { id: "contact" }] },
    });
    if (c.status !== "available") throw new Error("unreachable");
    expect(c.applicable).toBe(106 - c.na);
    expect(c.validated).toBe(c.applicable - 2); // 8.3 and 8.5, confirmed
    expect(c.pct).toBe(Math.round((c.validated / c.applicable) * 100));
  });

  it.each(UNVALIDATED)("%s: unavailable, with the reason and the counts", (_name, audit, reason) => {
    const c = conformityStatus(audit, "rgaa");
    expect(c).toMatchObject({ status: "unavailable", validation: "not-validated", reason, total: 106 });
    expect(c).not.toHaveProperty("pct");
  });

  it("counts a verdict claimed by a human nobody names as nobody's", () => {
    const anonymous = ruled(engineOnly, (id) => (id === "3.1" ? { decidedBy: "human" } : BY_HUMAN));
    expect(conformityStatus(anonymous, "rgaa")).toMatchObject({ status: "unavailable", reason: "not-human-validated", humanDecided: 105 });
  });

  it("needs the whole sample: no page, a page judged on its source, a diff, a truncated list, a redirected page", () => {
    const scoped = (scope: Partial<AuditResult["scope"]>) => conformityStatus({ ...human, scope: { ...human.scope, ...scope } }, "rgaa");
    const unavailable = { status: "unavailable", reason: "incomplete-scope", open: 0, humanDecided: 106 };
    const pages = human.scope.pages!;
    expect(scoped({ pages: [] })).toMatchObject(unavailable);
    expect(scoped({ pages: [{ ...pages[0]!, basis: "attributed" }, ...pages.slice(1)] })).toMatchObject({ ...unavailable, pendingPages: [pages[0]!.id] });
    expect(scoped({ diff: { base: "main", files: 1 } } as never)).toMatchObject(unavailable);
    expect(scoped({ truncated: true } as never)).toMatchObject(unavailable);
    expect(scoped({ redirected: [{ id: "compte", requested: "https://exemple.fr/compte", landed: "https://exemple.fr/login" }] } as never)).toMatchObject({
      ...unavailable,
      pendingPages: ["compte"],
    });
  });

  it("needs every page the sample requires, the one nobody captured included", () => {
    const entry = (page: string, over = {}) => ({
      page,
      state: "initial",
      status: "complete" as const,
      expected: [],
      present: ["dom.html"],
      reasons: [],
      ...over,
    });
    const missing = entry("compte", { status: "missing", present: [], reasons: [{ code: "not-collected" }] });
    const collected = (entries: object[], audit = human) =>
      conformityStatus({ ...audit, scope: { ...audit.scope, collection: { v: 1, status: "partial", entries } as never } }, "rgaa");
    const captured = human.scope.pages!.map((p) => entry(p.id));
    expect(collected([...captured, missing])).toMatchObject({ status: "unavailable", reason: "incomplete-scope", pendingPages: ["compte"], open: 0 });
    expect(collected(captured).status).toBe("available");
    // A state a journey did not reach is not a page of the sample.
    expect(collected([...captured, { ...missing, state: "menu#1", parent: "accueil" }]).status).toBe("available");
  });

  it("needs each page's own grid: a run-wide human NC settles only the pages it was found on", () => {
    const criteria = human.packAdjudication!.criteria.map(({ pages: _pages, ...c }) => c);
    const c = conformityStatus({ ...human, packAdjudication: { standard: "rgaa", criteria } }, "rgaa");
    expect(c).toMatchObject({ status: "unavailable", validation: "not-validated", humanDecided: 106, open: 0 });
    expect(c).toHaveProperty("pendingPages");
  });

  it("has no rate, and not 100 %, for a validated grid where nothing applies", () => {
    const criteria = human.packAdjudication!.criteria.map(({ pages: _pages, ...c }) => ({ ...c, status: "NA" as const, findings: [] }));
    const silent: AuditResult = { ...runCleanPages(), packAdjudication: { standard: "rgaa", criteria } };
    expect(conformityStatus(silent, "rgaa")).toMatchObject({ status: "unavailable", validation: "validated", reason: "nothing-applicable" });
  });

  it("never has one for the WCAG core, which defines none", () => {
    expect(conformityStatus(human, "wcag")).toMatchObject({ status: "unavailable", reason: "no-regulatory-rate" });
  });

  it("is derived, never read back: a status written in the JSON does not validate an audit", () => {
    const forged = { ...agentOnly, conformity: conformityStatus(human, "rgaa"), conformanceRatePct: 96 } as AuditResult;
    expect(conformityStatus(forged, "rgaa").status).toBe("unavailable");
    expect(jsonRates(forged, "rgaa").conformanceRatePct).toBeNull();
  });
});

/** The same sample without its two defects, so that no engine verdict stands against the grid. */
function runCleanPages(): AuditResult {
  const clean = threePages();
  const without = (id: string) => id !== "2.4.2" && id !== "3.1.1";
  return {
    ...clean,
    criteria: clean.criteria.map((c) => (without(c.id) ? c : { ...c, status: "C" as const, findings: [] })),
    findings: [],
    packFindings: [],
  };
}

describe("an old audit", () => {
  // The shape 9.7 wrote: the core verdicts under `conformancePct`, no provenance on any verdict.
  const legacy = (): unknown => {
    const doc = JSON.parse(JSON.stringify(auditDocumentFor(agentOnly, "rgaa", "fr")));
    const rename = (node: Record<string, unknown>) => {
      if ("automaticPassRatePct" in node) {
        node.conformancePct = 100;
        delete node.automaticPassRatePct;
      }
      for (const v of Object.values(node)) if (v && typeof v === "object") rename(v as Record<string, unknown>);
    };
    rename(doc);
    delete doc.conformity;
    for (const c of doc.core?.packAdjudication?.criteria ?? doc.packAdjudication?.criteria ?? []) delete c.decidedBy;
    return doc;
  };

  it("stays readable, its `conformancePct` read as the automatic pass rate it always was", () => {
    const result = unwrapAudit(legacy() as AuditResult);
    expect(result.automaticPassRatePct).toBe(100);
    expect(result).not.toHaveProperty("conformancePct");
    expect(derivePackResults(result, "rgaa")).toHaveLength(106);
  });

  it("is never promoted to a validated one", () => {
    const result = unwrapAudit(legacy() as AuditResult);
    expect(conformityStatus(result, "rgaa").status).toBe("unavailable");
    expect(PUBLISHED.exec(renderPackReport(result, loadPack("rgaa"), "fr"))?.[0]).toBeUndefined();
  });
});

/** Anything that reads as a rate or a level: a percentage with its operands or after a rate's
 *  label, a step of the scale other than the criterion status, the word for a provisional one. */
const PUBLISHED =
  /\d\s*%\s*\(\d|\d\s*% — (?!zoom)|(?:taux|rate)[^\n|<]{0,80}?:\W{0,6}\d+\s*%|partiellement conforme|totalement conforme|(?:partially|fully) compliant|(?:niveau de conformité|conformity level)[^\n]{0,40}:|provisoire|provisional/i;
const UNAVAILABLE = { fr: "non validé — taux indisponible", en: "not validated — rate unavailable" } as const;

async function stdout(...args: string[]): Promise<string> {
  const out: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  const err = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  await main(args);
  log.mockRestore();
  err.mockRestore();
  return out.join("\n");
}

/** Every document and every stdout a human reads, rendered from one audit. */
async function surfaces(audit: AuditResult, lang: Lang): Promise<Record<string, string>> {
  const dir = mkdtempSync(join(root, "s-"));
  const file = join(dir, "audit.json");
  writeFileSync(file, JSON.stringify(audit));
  const audits = join(dir, "audits");
  mkdirSync(audits);
  writeFileSync(join(audits, "audit-latest.json"), JSON.stringify(auditDocumentFor(audit, "rgaa", "fr")));
  exportStatic({ auditsDir: audits, root: dir, lang, outDir: join(dir, "site") });
  const pages = derivePages(audit, audit.scope.pages!);
  const opts = { standard: "rgaa", lang };
  const site = (path: string) => readFileSync(join(dir, "site", path), "utf8");
  return {
    "report and annex": renderPackReport(audit, loadPack("rgaa"), lang),
    "HTML index": renderHtmlDocument(indexDoc(audit, opts)),
    "HTML composite": renderHtmlDocument(compositeDoc(audit, opts)),
    "HTML pages index": renderHtmlDocument(pagesIndexDoc(audit, { ...opts, sheetHref: (id) => `./${id}.html` })),
    "HTML page": renderHtmlDocument(pageDoc(audit, pages[0]!, opts)),
    "per-page grid": renderPageGrid(audit, audit.scope.pages!, "rgaa", lang),
    "pages index": renderPagesIndex(audit, pages, opts),
    "page sheets": renderPagesDocument(audit, pages, opts),
    PRD: renderPrdDoc(audit, lang, "rgaa"),
    "server history": site("index.html"),
    "server dashboard": site(`audits/${audit.date}/index.html`),
    "server pages": site(`audits/${audit.date}/pages/index.html`),
    "server sheet": site(`audits/${audit.date}/pages/accueil.html`),
    "pages --format grid": await stdout("pages", "--in", file, "--standard", "rgaa", "--lang", lang, "--format", "grid"),
  };
}

describe.each(["fr", "en"] as const)("every surface, in %s", (lang) => {
  it.each(UNVALIDATED)("%s: says the rate is unavailable, and prints neither a rate nor a level", async (_name, audit) => {
    for (const [surface, text] of Object.entries(await surfaces(audit, lang))) {
      expect(text, surface).toContain(UNAVAILABLE[lang]);
      expect(PUBLISHED.exec(text)?.[0], surface).toBeUndefined();
    }
  });

  it("fully human: every surface prints the one rate, or the page's own", async () => {
    const c = conformityStatus(human, "rgaa");
    if (c.status !== "available") throw new Error("the fixture must be validated");
    const run = new RegExp(`${c.pct}\\s?%`);
    const page = pagesForStandard(human, derivePages(human, human.scope.pages!), "rgaa", lang)[0]!;
    const own = new RegExp(`${page.conformanceRatePct}\\s?%`);
    for (const [surface, text] of Object.entries(await surfaces(human, lang))) {
      expect(text, surface).not.toContain(UNAVAILABLE[lang]);
      expect(text, surface).toMatch(/page|grid/i.test(surface) || surface === "server sheet" ? own : run);
    }
  });

  it("fully human: the report states who validated what and when, and the level", () => {
    const md = renderPackReport(human, loadPack("rgaa"), lang);
    expect(md).toContain(lang === "fr" ? "Partiellement conforme" : "Partially compliant");
    expect(md).toContain("Auditor One (Example Audits)");
    expect(md).toContain(lang === "fr" ? "106 critères sur 3 page(s)" : "106 criteria over 3 page(s)");
  });
});

describe("the JSON", () => {
  it("keeps the automatic pass rate under its own name, and the conformity rate null until validated", () => {
    for (const [name, audit] of UNVALIDATED) {
      const j = jsonRates(audit, "rgaa");
      expect(j, name).toMatchObject({ conformanceRatePct: null, conformity: { status: "unavailable" }, criteria: { total: 106 } });
      expect(typeof j.automaticPassRatePct, name).toBe("number");
      expect(j, name).not.toHaveProperty("conformancePct");
      for (const p of pagesForStandard(audit, derivePages(audit, audit.scope.pages!), "rgaa", "en")) expect(p.conformanceRatePct, name).toBeNull();
    }
    const c = conformityStatus(human, "rgaa");
    expect(jsonRates(human, "rgaa")).toMatchObject({ conformity: c, conformanceRatePct: c.status === "available" ? c.pct : Number.NaN });
  });

  it("no document written to disk carries `conformancePct`", async () => {
    const file = join(root, "json-audit.json");
    writeFileSync(file, JSON.stringify(agentOnly));
    const written = [
      JSON.stringify(auditDocumentFor(agentOnly, "rgaa", "fr")),
      await stdout("pages", "--in", file, "--standard", "rgaa", "--json"),
      await stdout("report", "--in", file, "--standard", "rgaa", "--json", "--out", join(root, "json-out")),
    ];
    for (const doc of written) {
      expect(doc).toContain('"conformity"');
      expect(doc).toContain('"automaticPassRatePct"');
      expect(doc).not.toContain('"conformancePct"');
    }
  });
});

describe("the server's history", () => {
  const history = (...audits: AuditResult[]) => {
    const dir = mkdtempSync(join(root, "h-"));
    audits.forEach((audit, i) => {
      const date = `2026-0${i + 1}-01`;
      mkdirSync(join(dir, date));
      writeFileSync(join(dir, date, "audit-latest.json"), JSON.stringify(auditDocumentFor({ ...audit, date }, "rgaa", "fr")));
    });
    return discoverAudits(dir).map((e) => summarize(e, "rgaa", "fr"));
  };

  it("has a change in points only between two validated audits", () => {
    const [before, after] = history(agentOnly, human);
    expect(evolution(before!, after!)).toMatchObject({ rateDelta: null, averageDelta: null });
    expect(evolution(before!, after!).pages.every((p) => p.delta === null)).toBe(true);
    const [a, b] = history(human, { ...human, scope: { ...human.scope, version: "2" } } as AuditResult);
    expect(evolution(a!, b!)).toMatchObject({ rateDelta: 0, averageDelta: 0 });
  });
});

describe("`check`", () => {
  const issues = (md: string, audit?: AuditResult) => checkReport(md, "rgaa", "fr", audit ? { audit } : {}).issues;
  const diagnosis = renderPackReport(agentOnly, loadPack("rgaa"), "fr");

  it("accepts every diagnosis as it is written, with or without the audit", () => {
    for (const [name, audit] of UNVALIDATED)
      for (const lang of ["fr", "en"] as const) {
        const md = renderPackReport(audit, loadPack("rgaa"), lang);
        expect(checkReport(md, "rgaa", lang, { audit }).issues, name).toEqual([]);
        expect(checkReport(md, "rgaa", lang).issues, name).toEqual([]);
      }
  });

  it("accepts a validated report and its rates, with or without the audit", () => {
    const md = renderPackReport(human, loadPack("rgaa"), "fr");
    expect(issues(md, human)).toEqual([]);
    expect(issues(md)).toEqual([]);
  });

  it("refuses a validated report against an audit that is not", () => {
    expect(issues(renderPackReport(human, loadPack("rgaa"), "fr"), agentOnly).length).toBeGreaterThan(0);
  });

  it("refuses a validated report whose grid loses one auditor", () => {
    const md = renderPackReport(human, loadPack("rgaa"), "fr").replace(/\| auditeur \([^)]*\) \|/, "| IA |");
    expect(issues(md).length).toBeGreaterThan(0);
  });

  it("refuses a grid that repeats a criterion, adds one or names nobody", () => {
    const md = renderPackReport(human, loadPack("rgaa"), "fr");
    const row = (id: string) => new RegExp(`^\\| RGAA ${id.replace(".", "\\.")} — .*$`, "m");
    const first = row("1.1").exec(md)![0];
    expect(row("1.2").exec(md)![0]).toMatch(/auditeur \([^)]+\)/);
    // As many rows as criteria, and one criterion nobody ruled.
    expect(issues(md.replace(row("1.2"), first)).length).toBeGreaterThan(0);
    expect(issues(md.replace(first, `${first}\n${first}`)).length).toBeGreaterThan(0);
    for (const nobody of [" ", "-", "?"]) expect(issues(md.replace(/auditeur \([^)]*\)/g, `auditeur (${nobody})`)).length, nobody).toBeGreaterThan(0);
    // The same holds without any of the rest of the report.
    const copies = Array(106).fill("| RGAA 1.1 — A | C | x | auditor (Sam) |").join("\n");
    const bare = `## 1. a\n## 2. b\n## 3. c\n## 4. d\n## 5. e\n\n| Criterion | Status | Tests | Decided by |\n|---|---|---|---|\n${copies}\n\nConformity rate: 100%`;
    expect(checkReport(bare, "rgaa", "en").issues).toContainEqual(expect.stringContaining("without a complete human validation"));
  });

  it("opens no rate on a name that holds no letter, whichever way it is read", () => {
    const signed = (name: string) => ruled(engineOnly, () => ({ decidedBy: "human" as const, auditor: { name } }));
    for (const nobody of ["-", "?", "...", "42", "\u00a0"]) {
      expect(conformityStatus(signed(nobody), "rgaa"), nobody).toMatchObject({ status: "unavailable", reason: "not-human-validated", humanDecided: 0 });
      // The same text, with and without its audit: the audit never makes a name out of nothing.
      const md = renderPackReport(human, loadPack("rgaa"), "fr").replaceAll(AUDITOR.name, nobody);
      expect(issues(md).length, nobody).toBeGreaterThan(0);
      expect(issues(md, signed(nobody)).length, nobody).toBeGreaterThan(0);
    }
    for (const name of ["Zoë", "李", "Анна Петрова", "نور", "Ngũgĩ wa Thiong’o", "O"]) {
      expect(conformityStatus(signed(name), "rgaa").status, name).toBe("available");
    }
  });

  // Each line as 9.7 printed it, put back where it stood.
  it.each([
    ["the header", "## Résumé", "- **Taux de conformité RGAA 4.1.2 (provisoire)** : 63% — critères validés ÷ critères applicables (36 ÷ 57)\n\n## Résumé"],
    ["the mean in the header", "## Résumé", "- **Taux moyen de conformité** : 71% — moyenne des pages\n\n## Résumé"],
    ["the summary's headline", "## Résumé", "## Résumé\n\n**Niveau de conformité RGAA 4.1.2 : Non conforme** (provisoire) — 98 critère(s) restent à évaluer."],
    ["a bold level on its own", "## Résumé", "## Résumé\n\n**Partiellement conforme**"],
    ["a level in prose", "## Résumé", "## Résumé\n\nLe site est partiellement conforme au RGAA."],
    ["a rate in prose", "## Résumé", "## Résumé\n\nLe taux de conformité est de 63 %."],
    ["a summary fact", "## Résumé", "## Résumé\n\n- **Taux de conformité** : 63 % — 36 critère(s) validé(s)"],
    ["a next step", "### Prochaines étapes", "### Prochaines étapes\n\n1. **Corriger** : le taux passe à au moins 80 % (46 ÷ 57)."],
    ["the page table", "## Sommaire", "## Pages\n\n| Page | Taux de conformité |\n| --- | --- |\n| Accueil | 50 % |\n\n## Sommaire"],
    ["a page cell with its operands", "## Sommaire", "| Accueil | 50 % (1/2) · provisoire, 98 à évaluer |\n\n## Sommaire"],
    ["the grid's rate row", "## Sommaire", "| **Taux** | 50 % | 67 % |\n\n## Sommaire"],
    ["a level cell", "## Sommaire", "| Accueil | Partiellement conforme |\n\n## Sommaire"],
  ])("refuses a rate or a level put back in %s", (_where, anchor, replacement) => {
    expect(diagnosis).toContain(anchor);
    const found = issues(diagnosis.replace(anchor, replacement), agentOnly);
    expect(found.filter((i) => i.includes("sans validation humaine complète"))).toHaveLength(1);
  });

  it.each([
    [" - **Taux de conformité** : 90%"],
    ["   * **Taux de conformité** : 90 %"],
    ["+ **Taux de conformité** : 90 %"],
    ["2) **Taux de conformité** : 90 %"],
    ["- Le taux de conformité est de 90 %"],
    ["* Le site est partiellement conforme au RGAA."],
    ["  1. Le taux de conformité est de 90 %"],
    ["   Le taux de conformité est de 90 %"],
    ["  ## Taux de conformité : 90 %"],
    [" | Accueil | Partiellement conforme |"],
    ["- - Le taux de conformité est de 90 %"],
  ])("refuses « %s », which Markdown shows as plainly as the rest", (line) => {
    const found = issues(`${diagnosis}\n\n${line}\n`, agentOnly);
    expect(found.filter((i) => i.includes("sans validation humaine complète"))).toHaveLength(1);
  });

  it.each([
    ["| Metric | Value |\n| --- | --- |\n| Conformance rate | 100% |"],
    ["| Indicateur | Valeur |\n| --- | --- |\n| Taux de conformité | 100 % |"],
    ["| Indicateur | Valeur |\n| --- | --- |\n| _Niveau de conformité_ | Non conforme |"],
    ["| Metric | Value |\n| --- | --- |\n| RGAA compliance | **Fully compliant** |"],
    ["| Conformance rate | 100% |"],
    ["## Fully compliant"],
    ["## Totalement conforme"],
    ["# ✅ Partiellement conforme"],
    ["###### 1. Site partially compliant ######"],
    ["### Un taux de conformité de 90 %"],
    ["## **Fully compliant**"],
    ["Totalement conforme\n==="],
  ])("refuses « %s », formatted or not", (claim) => {
    for (const lang of ["fr", "en"] as const) {
      const md = renderPackReport(agentOnly, loadPack("rgaa"), lang);
      for (const audit of [agentOnly, undefined]) {
        const found = checkReport(`${md}\n\n${claim}\n`, "rgaa", lang, { audit }).issues;
        expect(found.filter((i) => /sans validation humaine complète|without a complete human validation/.test(i))).toHaveLength(1);
      }
      expect(
        checkReport(`${renderPackReport(human, loadPack("rgaa"), lang)}\n\n${claim}\n`, "rgaa", lang, { audit: human }).issues.filter((i) =>
          /validation/.test(i),
        ),
      ).toEqual([]);
    }
  });

  it("takes no heading, no criterion and no measure of a table for a rate", () => {
    const said = [
      "## Niveau de titre",
      "## Non conforme",
      "## Contraste de 90 %",
      "| Critère | Mesure |\n| --- | --- |\n| RGAA 10.4 — Le niveau de zoom | 200 % |\n| 1.4.4 — Resize text (level AA) | 200 % |\n| Opacité | 50 % |",
      "| Page | Note |\n| --- | --- |\n| Score 90 % | 50 % |",
    ].join("\n\n");
    expect(issues(`${diagnosis}\n\n${said}\n`, agentOnly).filter((i) => i.includes("sans validation"))).toEqual([]);
  });

  it("holds the arithmetic of a rate whatever marker its line has", () => {
    const md = renderPackReport(human, loadPack("rgaa"), "fr");
    const wrong = md.replace(/^- (\*\*Taux de conformité RGAA[^\n]*?: )\d+%/m, "  * $112%");
    expect(wrong).not.toBe(md);
    expect(issues(wrong, human).join("\n")).toContain("12%");
  });

  it("does not take the audited site's own words, a criterion title or a CSS value for a claim", () => {
    const quoted = [
      "- Le pied de page affiche « Accessibilité : partiellement conforme ».",
      "- **Opacité du texte** : 50 %",
      "Le titre de niveau 2 disparaît quand le texte est agrandi à 200 %.",
      "- `Accessibilité : partiellement conforme`",
      "> Le texte reste-t-il lisible lorsque la taille des caractères est augmentée jusqu’à 200 % ?",
      "- RGAA 13.1 — Titre du critère — _Le taux de rafraîchissement est de 100 % ; site partiellement conforme._",
      "```html",
      "<a>Accessibilité : partiellement conforme</a>",
      "Taux de conformité : 63 %",
      "```",
      "    Taux de conformité : 63 %",
      "\tTaux de conformité : 63 %",
      "- [ ] `index.html:3` (`p`) — Le site est partiellement conforme",
      "* [x] Le site est partiellement conforme",
      "  - [8.5, 11.1] `p.pied` — Accessibilité : partiellement conforme",
      "- Accessibilité : partiellement conforme : <https://exemple.fr/accessibilite> (2)",
      "- RGAA 13.1 — Titre du critère — _Le site est partiellement conforme._ — 3 test(s) à trancher",
      "#### 🔴 RGAA 1.1 — Image",
      "**Statut** : Non conforme",
    ].join("\n\n");
    expect(issues(diagnosis.replace("## Sommaire", `${quoted}\n\n## Sommaire`), agentOnly).filter((i) => i.includes("sans validation"))).toEqual([]);
  });

  it("no longer asks for a rate, and still checks the one a validated report prints", () => {
    const md = renderPackReport(human, loadPack("rgaa"), "fr");
    expect(issues(md.replace(/- \*\*Taux de conformité RGAA[^\n]*\n/, ""), human)).toEqual([]);
    expect(issues(md.replace(/(Taux de conformité RGAA[^\n]*?: )\d+%/, "$112%"), human).join("\n")).toContain("12%");
  });
});

describe("the command line", () => {
  it("`scan --merge` announces counts and the unavailable rate", async () => {
    const dir = mkdtempSync(join(root, "m-"));
    await stdout("audit", `${FIX}conforming/good.html`, "--out", dir, "--json");
    const said = await stdout("scan", "https://exemple.fr", "--merge", join(dir, "audit-latest.json"), "--out", dir, "--lang", "fr");
    expect(said).toMatch(/\d+ C .*\d+ NC .*\d+ à évaluer/);
    expect(said).toContain(UNAVAILABLE.fr);
    expect(said).not.toMatch(/\d\s*%/);
  });
});
