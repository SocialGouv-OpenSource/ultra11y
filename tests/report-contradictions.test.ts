// One audit, one answer (#244). Every surface reads the same final projection, so the grid, the
// section titles, the counters, the details and the tickets cannot disagree — and `check` reads the
// produced document back and fails when two of its statements cannot both be true.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { findingId } from "../src/baseline.js";
import { checkDecided, checkReport } from "../src/check.js";
import { main } from "../src/cli.js";
import { consistencyIssues } from "../src/consistency.js";
import { renderHtmlDocument } from "../src/html.js";
import { compositeDoc, indexDoc, pageDoc } from "../src/html-report.js";
import { NEUTRAL_THEME } from "../src/theme.js";
import { pageFindings, pagesForStandard, renderPageDocument, renderPagesDocument } from "../src/pages-report.js";
import { derivePages, pagesOf, pageView } from "../src/pages.js";
import { prdUnits, renderPrdDoc } from "../src/prd.js";
import { pruneRefuted } from "../src/refute.js";
import { renderPackReport, renderReport } from "../src/report.js";
import { finalVerdicts, loadPack, nonConformingFindings, retiredFindings } from "../src/standards/index.js";
import { buildTickets } from "../src/tickets/grain.js";
import { ALL_GRAINS } from "../src/tickets/types.js";
import type { AuditResult, Finding, Lang, PackCriterionAdjudication } from "../src/types.js";
import { humanGrid, ruled, threePages } from "./validated-audit.js";

const PACK = loadPack("rgaa");
const LANGS: Lang[] = ["fr", "en"];
const FILE = (page: string) => `.ultra11y/pages/${page}/dom.html`;

const F = (over: Partial<Finding> & { criteriaId: string }): Finding => ({
  ruleId: `agent:${over.criteriaId}`,
  file: FILE("accueil"),
  line: 7,
  col: 1,
  selectorHint: "a.more",
  severity: "majeur",
  message: "Synthetic observation.",
  remediation: "Synthetic fix.",
  snippet: "<a>",
  page: "accueil",
  ...over,
});

const ruling = (r: AuditResult, id: string): PackCriterionAdjudication => r.packAdjudication!.criteria.find((c) => c.id === id)!;

/** A human grid over three pages: 8.5 and 11.1 fail on the home page only, 4.1 has no subject. */
const grid = (): AuditResult =>
  humanGrid([
    { id: "accueil", nc: ["8.5", "11.1"], na: ["4.1"] },
    { id: "contact", na: ["4.1"] },
    { id: "aide", na: ["4.1"] },
  ]);

/** …with a recommendation left on two conforming criteria: what used to be « Non conforme : 0 ». */
function withRecommendations(): AuditResult {
  const r = grid();
  for (const id of ["6.1", "7.5"]) ruling(r, id).findings = [F({ criteriaId: id, advisory: true, message: `Advice on ${id}.` })];
  // …and one riding along a real non-conformity.
  ruling(r, "11.1").findings.push(F({ criteriaId: "11.1", advisory: true, message: "Advice beside a defect." }));
  return r;
}

/** …with 12.1 non-conforming over the whole sample, on a recorded reason and no element to point at. */
function withGlobal(justification: string | undefined = "Only one navigation system exists across the sample."): AuditResult {
  const r = grid();
  const c = ruling(r, "12.1");
  Object.assign(c, { status: "NC", findings: [], justification });
  delete c.pages;
  return r;
}

/** …with 13.1 reopened: no verdict any more, on no page. */
function reopened(): AuditResult {
  const r = withRecommendations();
  r.packAdjudication!.criteria = r.packAdjudication!.criteria.filter((c) => c.id !== "13.1");
  return r;
}

/** Every document of the deliverable, named. */
function documents(r: AuditResult, lang: Lang, standard: "rgaa" | "wcag" = "rgaa"): Record<string, string> {
  const derived = derivePages(r, pagesOf(r));
  const opts = { standard, lang };
  return {
    report: standard === "rgaa" ? renderPackReport(r, PACK, lang) : renderReport(r, lang),
    composite: renderHtmlDocument(compositeDoc(r, opts), NEUTRAL_THEME),
    "composite (dsfr)": renderHtmlDocument(compositeDoc(r, opts), { ...NEUTRAL_THEME, markup: "dsfr" }),
    index: renderHtmlDocument(indexDoc(r, opts)),
    sheets: renderPagesDocument(r, derived, opts),
    ...Object.fromEntries(derived.map((p) => [`sheet ${p.id}`, renderHtmlDocument(pageDoc(r, p, opts))])),
  };
}

/** The helper every scenario goes through: no surface contradicts itself, nor the audit. */
function expectConsistent(r: AuditResult, standard: "rgaa" | "wcag" = "rgaa"): void {
  for (const lang of LANGS)
    for (const [name, text] of Object.entries(documents(r, lang, standard)))
      expect(consistencyIssues(text, standard, lang, r), `${name} (${lang})`).toEqual([]);
}

const decode = (html: string): string => html.replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
/** One criterion's block of an HTML document. */
const block = (html: string, id: string): string => {
  const at = html.indexOf(`id="c-${id}"`);
  return at < 0 ? "" : decode(html.slice(at, html.indexOf("<h", at + 10)));
};

describe("every surface of one audit agrees", () => {
  it.each([
    ["the engine alone", threePages],
    ["a complete human validation", () => ruled(threePages())],
    ["conforming, failing and inapplicable criteria", grid],
    ["recommendations on conforming criteria", withRecommendations],
    ["a justified non-conformity of global scope", withGlobal],
    ["a criterion reopened after a decision", reopened],
  ])("%s", (_name, audit) => {
    expectConsistent(audit());
  });

  it("the WCAG core too", () => {
    expectConsistent(threePages(), "wcag");
  });
});

describe("a recommendation never makes a criterion non-conforming", () => {
  const r = withRecommendations();

  it.each(LANGS)("is presented as a recommendation in HTML, with its text (%s)", (lang) => {
    const html = documents(r, lang).composite!;
    for (const id of ["6.1", "7.5"]) {
      const b = block(html, id);
      expect(b).toContain("💡");
      expect(b).toContain(`Advice on ${id}.`);
      expect(b).not.toMatch(/Non conforme|Non-conformant|: <\/strong>0 /);
    }
    expect(block(html, "11.1")).toContain("Advice beside a defect.");
  });

  it("enters neither the severity gate nor the occurrence count", () => {
    expect(
      nonConformingFindings(r, "rgaa")
        .map((f) => f.criteriaId)
        .sort(),
    ).toEqual(["11.1", "8.5"]);
    expect(finalVerdicts(r, "rgaa").find((v) => v.id === "11.1")).toMatchObject({ occurrences: [{ line: 1 }], recommendations: [{ line: 7 }] });
  });
});

describe("a non-conformity of global scope", () => {
  it.each([
    ["fr", "portée globale, sans emplacement — Only one navigation system", "l'ensemble du périmètre audité (3 page(s))"],
    ["en", "global scope, no location — Only one navigation system", "the whole audited scope (3 page(s))"],
  ] as const)("shows its justification and its reach, never « 0 occurrence » (%s)", (lang, statement, reach) => {
    const docs = documents(withGlobal(), lang);
    for (const text of [docs.report!, block(docs.composite!, "12.1")]) {
      expect(text).toContain(statement);
      expect(text).toContain(reach);
      expect(text).not.toMatch(/(?<!\d)0 occurrence/);
    }
  });

  it.each(ALL_GRAINS)("reaches a ticket at the %s grain, once, whether or not it names its test", (grain) => {
    const ruledWhole = withGlobal();
    ruling(ruledWhole, "12.1").siteWide = "12.1.1";
    for (const r of [withGlobal(), ruledWhole]) {
      const { tickets } = buildTickets(r, { grain, standard: "rgaa", lang: "en" });
      expect(tickets.filter((t) => t.body.includes("Only one navigation system")).length).toBe(1);
      // …and the page that fails for a reason of its own keeps its ticket.
      expect(tickets.some((t) => "pageId" in t.scope && t.scope.pageId === "accueil")).toBe(grain.startsWith("page"));
    }
  });

  it("leaves each page its verdict, which fails there too", () => {
    const r = withGlobal();
    ruling(r, "12.1").siteWide = "12.1.1";
    for (const p of derivePages(r, pagesOf(r))) expect(finalVerdicts(pageView(r, p), "rgaa", p.id).find((v) => v.id === "12.1")!.status).toBe("NC");
  });

  it("reaches the PRD", () => {
    expect(renderPrdDoc(withGlobal(), "en", "rgaa")).toContain("- [ ] global scope, no location — Only one navigation system");
  });

  it("is refused when nothing at all is on record", () => {
    for (const lang of LANGS) {
      const { report, composite } = documents(withGlobal(""), lang);
      for (const text of [report!, composite!]) {
        const { ok, issues } = checkReport(text, "rgaa", lang);
        expect(ok).toBe(false);
        expect(issues.join("\n")).toMatch(/12\.1 n'a ni occurrence ni justification|12\.1 has neither an occurrence nor a justification/);
      }
    }
  });
});

describe("a withdrawn finding leaves every list and stays in the history", () => {
  const before = grid();
  // An agent's verdict: the trial never overturns a named human. The page outcomes are #287's.
  Object.assign(ruling(before, "11.1"), { decidedBy: "agent", auditor: undefined, pages: undefined });
  const gone = ruling(before, "11.1").findings[0]!;
  const { audit } = pruneRefuted(before, "rgaa", [
    {
      n: 1,
      criteriaId: "11.1",
      file: gone.file,
      line: gone.line,
      selector: gone.selectorHint,
      claim: gone.message,
      verdict: "refuted",
      note: "A label names the field.",
    },
  ]);

  it("is gone from the verdicts, the counters, the gate, the tickets and the exports", () => {
    expectConsistent(audit);
    expect(finalVerdicts(audit, "rgaa").find((v) => v.id === "11.1")!.status).not.toBe("NC");
    expect(nonConformingFindings(audit, "rgaa").map((f) => f.criteriaId)).toEqual(["8.5"]);
    for (const grain of ALL_GRAINS)
      for (const t of buildTickets(audit, { grain, standard: "rgaa", lang: "en" }).tickets) expect(t.body).not.toMatch(/(?<![\d.])11\.1 —/);
    const exported = pagesForStandard(audit, derivePages(audit, pagesOf(audit)), "rgaa", "en");
    expect(exported.flatMap((p) => p.findings.map((f) => f.criteriaId))).not.toContain("11.1");
  });

  it("stays in the record, with what the trial said", () => {
    expect(retiredFindings(audit, "rgaa")).toEqual([{ finding: gone, outcome: "refuted", note: "A label names the field." }]);
    const fr = documents(audit, "fr").report!;
    expect(fr).toContain("## K. Constats retirés — historique");
    expect(fr).toContain("réfuté à la contre-expertise — A label names the field.");
    expect(documents(audit, "en").report).toContain("refuted on review — A label names the field.");
    expect(documents(before, "fr").report).not.toContain("Constats retirés");
  });

  it("never mutates the audit it was given", () => {
    expect(before.withdrawn).toBeUndefined();
  });
});

describe("the first draft of a verdict that was replaced", () => {
  it("is history, not a detail of the final one", () => {
    const r = grid();
    const draft = F({ criteriaId: "6.1", message: "First draft." });
    r.findings = [draft];
    expectConsistent(r);
    expect(finalVerdicts(r, "rgaa").some((v) => v.findings.some((f) => findingId(f) === findingId(draft)))).toBe(false);
    expect(retiredFindings(r, "rgaa")).toEqual([{ finding: draft, outcome: "superseded" }]);
    const { composite, report, sheets } = documents(r, "en");
    expect(composite).not.toContain("First draft.");
    expect(sheets).not.toContain("First draft.");
    expect(report!.slice(0, report!.indexOf("## K. "))).not.toContain("First draft.");
    expect(report).toContain("replaced by a later verdict");
  });
});

describe("a ruling on top of a proof", () => {
  it("adds its occurrences, and never drops the proven ones", () => {
    const r = ruled(threePages());
    const proven = ruling(r, "8.5").findings;
    expect(proven.length).toBe(2);
    const own = F({ criteriaId: "8.5", file: "src/layout.html", page: undefined });
    ruling(r, "8.5").findings = [own];
    const held = finalVerdicts(r, "rgaa").find((v) => v.id === "8.5")!.occurrences;
    expect(held.map((f) => f.file).sort()).toEqual([own.file, ...proven.map((f) => f.file)].sort());
    // …and an element both charge is charged once.
    ruling(r, "8.5").findings = [{ ...proven[0]!, ruleId: "agent:8.5", message: "Said again." }];
    expect(finalVerdicts(r, "rgaa").find((v) => v.id === "8.5")!.occurrences.length).toBe(2);
  });
});

describe("several pages, one of them failing", () => {
  it("keeps the defect on its own sheet, its own file and its own ticket", () => {
    const r = grid();
    const derived = derivePages(r, pagesOf(r));
    const counts = derived.map((p) => [p.id, pageFindings(r, p, "rgaa").occurrences.length]);
    expect(Object.fromEntries(counts)).toEqual({ accueil: 2, contact: 0, aide: 0 });
  });

  it("the file grain lists a file's own defects, not the audit's", () => {
    const { tickets } = buildTickets(threePages(), { grain: "file", standard: "rgaa", lang: "en" });
    expect(tickets.length).toBe(2);
    for (const t of tickets) {
      const file = (t.scope as { file: string }).file;
      expect(t.occurrences.length).toBeGreaterThan(0);
      for (const o of t.occurrences) expect(o.file.endsWith(file) || file.endsWith(o.file)).toBe(true);
    }
  });

  it("the orphan ticket lists the findings no page claims, and only those", () => {
    const r = grid();
    ruling(r, "8.5").findings.push(F({ criteriaId: "8.5", file: "src/orphan.html", page: undefined, message: "On no page." }));
    const orphan = buildTickets(r, { grain: "page", standard: "rgaa", lang: "en" }).tickets.at(-1)!;
    expect(orphan.occurrences.map((o) => o.message)).toEqual(["On no page."]);
  });
});

describe("several occurrences of one cause", () => {
  it("are grouped without changing what is counted", () => {
    const r = grid();
    const c = ruling(r, "8.5");
    const more = [2, 3, 4].map((line) => ({ ...c.findings[0]!, line }));
    c.findings.push(...more);
    c.pages!.accueil!.findings = [...c.findings];
    expectConsistent(r);
    expect(prdUnits(r, "rgaa", "en").find((u) => u.criteriaId === "8.5")!.findings.length).toBe(4);
  });
});

describe("check refuses a document that contradicts itself", () => {
  const r = withRecommendations();
  const fr = documents(r, "fr");
  const en = documents(r, "en");
  const swap = (text: string, from: RegExp, to: string | ((...m: string[]) => string)): string => {
    const out = text.replace(from, to as string);
    expect(out, `nothing matched ${from}`).not.toBe(text);
    return out;
  };

  it("accepts the documents as they were written", () => {
    for (const [text, lang] of [
      [fr.report!, "fr"],
      [en.report!, "en"],
      [fr.composite!, "fr"],
      [en["composite (dsfr)"]!, "en"],
      [fr["sheet accueil"]!, "fr"],
      [en.sheets!, "en"],
    ] as const)
      expect(checkReport(text, "rgaa", lang, { audit: r }).issues).toEqual([]);
  });

  it.each([
    ["a grid that says C over a detailed non-conformity", () => swap(fr.report!, /^(\| RGAA 8\.5 —.*\| )NC( \|)/m, "$1C$2"), /8\.5 comme NC, la grille dit C/],
    ["a non-conformity of the grid that no section presents", () => swap(fr.report!, /^(\| RGAA 9\.1 —.*\| )C( \|)/m, "$1NC$2"), /grille dit 9\.1 NC/],
    ["an announced count its list does not have", () => swap(fr.report!, /(\*\*Constat\*\* : )1 occurrence/, "$13 occurrence"), /Occurrences contradictoires/],
    ["« 0 occurrence » under a non-conformity", () => swap(fr.report!, /(\*\*Constat\*\* : )1 occurrence/, "$10 occurrence"), /ni occurrence ni justification/],
    ["an occurrence removed from the list", () => swap(fr.report!, /^- \[ \] .*$/m, ""), /1 occurrence\(s\) annoncée\(s\), 0 détaillée/],
    [
      "a synthesis total that does not add up",
      () => swap(fr.report!, /(\| \*\*Total\*\* \| \*\*)(\d+)/, (_, a, n) => `${a}${Number(n) + 1}`),
      /ne s'additionne pas/,
    ],
    [
      "a summary count that differs",
      () => swap(fr.report!, /non conforme\(s\) · 1 non applicable/, "non conforme(s) · 2 non applicable"),
      /ne s'additionne pas/,
    ],
    ["a severity heading that counts wrong", () => swap(fr.report!, /^(### \S+ Majeur \()2/m, "$19"), /Compteur contradictoire/],
    [
      "a grid cell changed in the HTML",
      () => swap(fr.composite!, /(8\.5 —[^<]*<\/td>|8\.5 —[^<]*<\/th>)(<td><span[^>]*>)NC/, "$1$2C"),
      /8\.5 comme NC, la grille dit C/,
    ],
    [
      "a page sheet whose counts are not its grid's",
      () => swap(fr.sheets!, /^- (\d+) conforme\(s\) · 2 non conforme\(s\)/m, "- $1 conforme(s) · 1 non conforme(s)"),
      /page : accueil/,
    ],
  ] as [string, () => string, RegExp][])("%s", (_name, tampered, expected) => {
    const { ok, issues } = checkReport(tampered(), "rgaa", "fr");
    expect(ok).toBe(false);
    expect(issues.join("\n")).toMatch(expected);
  });

  it("names the same contradictions in English", () => {
    const { issues } = checkReport(swap(en.report!, /^(\| RGAA 8\.5 —.*\| )NC( \|)/m, "$1C$2"), "rgaa", "en");
    expect(issues.join("\n")).toContain("the details present 8.5 as NC, the grid says C");
  });

  it("holds a document to the audit it claims to render", () => {
    const later = grid();
    ruling(later, "9.1").status = "NA";
    expect(checkReport(fr.composite!, "rgaa", "fr", { audit: later }).issues.join("\n")).toMatch(/9\.1 y est C, l'audit donne NA/);
  });

  it("holds each sheet of a page to that page, in Markdown and in HTML", () => {
    const audits = ["accueil", "contact"].map((id) =>
      humanGrid([
        { id: "accueil", nc: id === "accueil" ? ["8.5"] : [] },
        { id: "contact", nc: id === "contact" ? ["8.5"] : [] },
      ]),
    );
    const [here, there] = audits as [AuditResult, AuditResult];
    const written = documents(here, "fr");
    for (const name of ["sheets", "sheet accueil", "sheet contact"]) {
      expect(checkReport(written[name]!, "rgaa", "fr", { audit: here }).issues, name).toEqual([]);
      expect(checkReport(written[name]!, "rgaa", "fr", { audit: there }).ok, name).toBe(false);
    }
    expect(checkReport(written.sheets!, "rgaa", "fr", { audit: there }).issues).toEqual([
      "Document contraire à l'audit : 8.5 y est NC, l'audit donne C. [page : accueil]",
      "Document contraire à l'audit : 8.5 y est C, l'audit donne NC. [page : contact]",
    ]);
    // The same status, on another number of occurrences.
    const more = structuredClone(here);
    const outcome = ruling(more, "8.5").pages!.accueil!;
    outcome.findings = [...outcome.findings!, { ...outcome.findings![0]!, line: 9 }];
    expect(checkReport(written["sheet accueil"]!, "rgaa", "fr", { audit: more }).issues.join()).toMatch(/8\.5 y est 1 occurrence\(s\), l'audit donne 2/);
  });

  it("holds the report of the whole run to the pages and the states its defects were found on", () => {
    const failing = (...where: [id: string, criterion: string][]): AuditResult =>
      humanGrid(
        [...["accueil", "contact"].map((id) => ({ id })), ...["menu-01", "menu-02"].map((id) => ({ id, stateOf: "accueil" }))].map((p) => ({
          ...p,
          nc: where.filter(([id]) => id === p.id).map(([, criterion]) => criterion),
        })),
      );
    const here = failing(["accueil", "6.2"]);
    const swapped: [string, AuditResult][] = [
      ["another page", failing(["contact", "6.2"])],
      ["a state of the page", failing(["menu-01", "6.2"])],
    ];
    const states: [AuditResult, AuditResult] = [failing(["menu-01", "6.2"]), failing(["menu-02", "6.2"])];
    for (const lang of LANGS) {
      for (const surface of ["report", "composite"]) {
        const text = documents(here, lang)[surface]!;
        expect(checkReport(text, "rgaa", lang, { audit: here }).issues, surface).toEqual([]);
        for (const [name, audit] of swapped) {
          const { ok, issues } = checkReport(text, "rgaa", lang, { audit });
          expect(ok, `${surface}: ${name}`).toBe(false);
          expect(issues.join("\n")).toMatch(/6\.2 .*pages\/accueil\/dom\.html/);
          expect(issues.join("\n"), surface).toMatch(/(?:accueil.*105\/106.*106|menu-01.*106\/106.*105)\/106/);
        }
        expect(checkReport(documents(states[0], lang)[surface]!, "rgaa", lang, { audit: states[1] }).ok, `${surface}: two states`).toBe(false);
      }
    }
  });

  it("tells an occurrence from another of the same criterion, page and count", () => {
    const here = grid();
    const { report, composite } = documents(here, "fr");
    const moved = structuredClone(here);
    for (const c of [ruling(moved, "8.5"), ruling(moved, "8.5").pages!.accueil!]) c.findings = c.findings!.map((f) => ({ ...f, line: 9, selectorHint: "nav" }));
    for (const text of [report!, composite!]) {
      const { issues } = checkReport(text, "rgaa", "fr", { audit: moved });
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatch(/8\.5 .*accueil\/dom\.html:1/);
    }
  });

  it("holds the pages a section and the grid by page name to the audit", () => {
    const { report } = documents(grid(), "fr");
    const told = (text: string) => checkReport(text, "rgaa", "fr", { audit: grid() }).issues.join("\n");
    // The defect of one page charged to its neighbour, in the section, in a page's row and in its grid.
    expect(told(swap(report!, /^- accueil : <https:\/\/exemple\.fr\/accueil> \(1\)$/m, "- contact : <https://exemple.fr/contact> (1)"))).toMatch(
      /8\.5.*contact/,
    );
    expect(told(swap(report!, /^(\| contact \| .* \| )100 % \(105\/105\)/m, "$199 % (104/105)"))).toMatch(/contact.*104\/105.*105\/105/);
    expect(told(swap(report!, /^(\| 9\.1 \| C† \| )C†/m, "$1—"))).toMatch(/9\.1 .*NA.*C.*\[page : contact\]/);
    expect(told(swap(report!, /^\| contact \| <.*\n/m, ""))).toMatch(/contact/);
  });

  it("does not refuse a person who worded the report otherwise", () => {
    const r = grid();
    const { report } = documents(r, "fr");
    const reworded = report!
      .replaceAll("Confirmed failure.", "Le lien n'a pas d'intitulé, ce qui empêche de comprendre sa destination.")
      .replace(/^- accueil : </gm, "- la page d'accueil : <")
      .replace(/^\| accueil \| </gm, "| Page d'accueil du site | <");
    expect(reworded).not.toBe(report);
    expect(consistencyIssues(reworded, "rgaa", "fr", r)).toEqual([]);
    // A report that carries no id is held to its locations.
    const without = report!.replace(/ <!-- f-[0-9a-f]{12} -->/g, "");
    expect(consistencyIssues(without, "rgaa", "fr", r)).toEqual([]);
  });

  // The audited site's words: a page's name, its notes, what was found on it.
  const SAID_LIKE_A_CLAIM = [
    "Accessibilité : partiellement conforme",
    "Partiellement conforme",
    "Taux de conformité : 90 %",
    "Score 90 % (9/10)",
    "Conformity level : partially compliant",
    "Partially compliant",
    // …and what looks like a criterion the standard does not have.
    "Android 14.0 — Notes de version",
    "14.0 — Notes de version",
  ];
  /** An agent's grid, where no rate may be published, over pages that all say `words`. */
  const saying = (words: string): AuditResult => {
    const r = humanGrid([
      { id: "accueil", nc: ["8.5"] },
      { id: "contact", nc: ["8.5"] },
      { id: "menu-01", stateOf: "accueil", nc: ["8.5"] },
    ]);
    ruling(r, "6.1").findings = [F({ criteriaId: "6.1", advisory: true, message: words })];
    for (const p of r.scope.pages!) Object.assign(p, { name: words, notes: words });
    for (const c of r.packAdjudication!.criteria) {
      Object.assign(c, { decidedBy: "agent", auditor: undefined, justification: words });
      const found = [...c.findings, ...Object.values(c.pages ?? {}).flatMap((p) => p.findings ?? [])];
      for (const f of found) Object.assign(f, { message: words, snippet: words });
    }
    return r;
  };
  const written = (r: AuditResult, lang: Lang): Record<string, string> => ({
    ...documents(r, lang),
    "one page": renderPageDocument(r, derivePages(r, pagesOf(r))[2]!, { standard: "rgaa", lang }),
  });

  it.each(SAID_LIKE_A_CLAIM)("takes no text of the audited site for a claim of the document: %s", (words) => {
    const r = saying(words);
    for (const lang of LANGS)
      for (const [name, text] of Object.entries(written(r, lang))) {
        expect(text, `${name} (${lang})`).toContain(words);
        expect(checkReport(text, "rgaa", lang, { audit: r }).issues, `${name} (${lang})`).toEqual([]);
        expect(checkReport(text, "rgaa", lang).issues, `${name} (${lang}), alone`).toEqual([]);
      }
  });

  it("still refuses what the document itself claims, on pages that bear the same words", () => {
    const CLAIMS: [md: string, html: string][] = [
      ["**Partiellement conforme**", "<p><strong>Partiellement conforme</strong></p>"],
      ["Partiellement conforme", "<p>Partiellement conforme</p>"],
      ["- **Taux de conformité** : 90 %", "<ul><li><strong>Taux de conformité : </strong>90 %</li></ul>"],
      ["## Conformity level : partially compliant", "<h2>Conformity level : partially compliant</h2>"],
      ["- _Taux de conformité : 90 %_", "<ul><li>Taux de conformité : 90 %</li></ul>"],
      [
        "| Page | Taux de conformité |\n| --- | --- |\n| Partiellement conforme | 90 % |",
        '<table><tr><th scope="col">Page</th><th scope="col">Taux de conformité</th></tr><tr><td>Partiellement conforme</td><td>90 %</td></tr></table>',
      ],
      // A whole sentence in emphasis is a sentence.
      ["**Le taux de conformité est de 90 %.**", "<p><strong>Le taux de conformité est de 90 %.</strong></p>"],
      ["- **Le site est partiellement conforme au RGAA.**", "<ul><li><strong>Le site est partiellement conforme au RGAA.</strong></li></ul>"],
      ["_Le site est **partiellement conforme** au RGAA._", "<p>Le site est <strong>partiellement conforme</strong> au RGAA.</p>"],
      ["***Le site est partiellement conforme au RGAA***", "<p><b>Le site est partiellement conforme au RGAA</b></p>"],
      ["__The **conformity** rate is 90 %.__", "<p>The <strong>conformity</strong> rate is 90 %.</p>"],
      ["**Le site** est partiellement conforme au RGAA.", "<p><strong>Le site</strong> est partiellement conforme au RGAA.</p>"],
      ["| Constat | Valeur |\n| --- | --- |\n| Global | Partiellement conforme |", "<table><tr><th>Global</th><td>Partiellement conforme</td></tr></table>"],
    ];
    for (const words of ["Partiellement conforme", "Taux de conformité : 90 %"]) {
      const r = saying(words);
      for (const [name, text] of Object.entries(written(r, "fr")))
        for (const [md, html] of CLAIMS) {
          const more = text.startsWith("<!doctype") ? text.replace("</main>", () => `${html}</main>`) : `${text}\n\n${md}\n`;
          expect(more, name).not.toBe(text);
          for (const audit of [r, undefined]) {
            const issues = checkReport(more, "rgaa", "fr", { audit }).issues.filter((i) => i.includes("sans validation"));
            expect(issues, `${name}: ${md}`).toHaveLength(1);
          }
        }
    }
    // Some two hundred whole reports, each read again: a second here, several on a loaded runner.
  }, 30_000);

  it("tells two captures of one page apart, and refuses a sheet of no page of the audit", () => {
    const of = (id: string) => {
      const r = humanGrid([
        { id: "accueil" },
        { id: "menu-01", stateOf: "accueil", nc: id === "menu-01" ? ["8.5"] : [] },
        { id: "menu-02", stateOf: "accueil", nc: id === "menu-02" ? ["8.5"] : [] },
      ]);
      for (const p of r.scope.pages!) p.name = "Accueil";
      return r;
    };
    const { sheets } = documents(of("menu-01"), "en");
    expect(checkReport(sheets!, "rgaa", "en", { audit: of("menu-01") }).issues).toEqual([]);
    // Each state's own status, and the state the page's sheet says the defect was found on.
    const { issues } = checkReport(sheets!, "rgaa", "en", { audit: of("menu-02") });
    expect(issues).toHaveLength(3);
    expect(issues[0]).toMatch(/8\.5 .*menu-01.*menu-02.*\[page: accueil\]/);
    const elsewhere = checkReport(sheets!, "rgaa", "en", { audit: humanGrid([{ id: "contact" }]) });
    expect(elsewhere.issues.join()).toContain("does not say which page of the audit it is about");
    const unnamed = checkReport(sheets!.replaceAll(/^<!-- ultra11y:page id.*$/gm, ""), "rgaa", "en", { audit: of("menu-01") });
    expect(unnamed.ok).toBe(false);
  });

  it("an HTML file with no criteria grid proves nothing", () => {
    expect(checkReport("<!doctype html><html><body><main><p>Conforme.</p></main></body></html>", "rgaa", "fr").ok).toBe(false);
  });
});

describe("the gates count the same verdicts", () => {
  const tmps: string[] = [];
  afterEach(() => {
    for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("--require-decided sees a reopened criterion", () => {
    expect(checkDecided(grid(), "rgaa").ok).toBe(true);
    expect(checkDecided(reopened(), "rgaa").ok).toBe(false);
  });

  it("--fail-on ignores a recommendation and stops on a non-conformity", async () => {
    const dir = mkdtempSync(join(tmpdir(), "u11y-failon-"));
    tmps.push(dir);
    const gate = (r: AuditResult): Promise<number> => {
      const file = join(dir, "audit.json");
      writeFileSync(file, JSON.stringify(r));
      return main(["audit", "--in", file, "--standard", "rgaa", "--fail-on", "mineur", "--quiet"]);
    };
    const advice = withRecommendations();
    for (const id of ["8.5", "11.1"]) Object.assign(ruling(advice, id), { status: "C", findings: [], pages: undefined });
    expect(await gate(advice)).toBe(0);
    expect(await gate(withRecommendations())).toBe(1);
  });
});
