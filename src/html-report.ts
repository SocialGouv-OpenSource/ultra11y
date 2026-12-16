// AUDIT → `Doc`. The pure half of the HTML tier.
//
// It DECIDES NOTHING. Every status comes from the shared projections — `reportGroups` /
// `packReportGroups` for the conformance grid, `derivePages` + `pageGridModel` for the
// per-page view, `auditorUnitModel` for a non-conformity block. A second derivation here
// would drift from the Markdown report, and the first symptom of drift in an accessibility
// deliverable is a criterion quietly declared conforming.
//
// It also touches no disk. Crops arrive as a lookup (`CropLookup`); whether their bytes end
// up beside the page or inlined as a data: URI is src/html-emit.ts's problem.
import { advisoryUnitModel, auditorUnitModel } from "./auditor.js";
import { causeAnchor, causeModel, causesIntro, causesTitle, criterionAnchor, partOfLabel, splitLines, splitTitle } from "./cause-render.js";
import { type CauseReport, type RootCause, causeTitle, rootCauses } from "./causes.js";
import { proofsText } from "./proofs.js";
import { collectionModel } from "./collection.js";
import { duplicatesModel } from "./duplicates.js";
import { testRecord } from "./test-record.js";
import { answeredBy } from "./human-overlay.js";
import { aidNotice, humanReviewBlocks } from "./human-review-report.js";
import { testRecordBlocks, testRecordCell, testRecordSheetBlocks, testRecordTitle } from "./test-record-report.js";
import {
  agentMarkNote,
  humanMarkNote,
  ruledMark,
  basisLabel,
  commonOrigin,
  derivePages,
  formatRate,
  pageBasisWarning,
  offPageLabel,
  pageColumnLabel,
  pageLabel,
  pageOriginNote,
  pagesOf,
  unattributedFindings,
  unattributedNote,
  pageGridModel,
  shownStatus,
  pageView,
  type PageResolver,
  pageMarker,
  pageResolver,
} from "./pages.js";
import { conformityNotice, conformityProof, conformityStatus, unavailableLabel } from "./conformity.js";
import { pageCriterionRows, pageFindings, pageRate, pageStanding, pageTallyNote } from "./pages-report.js";
import { tallyRows } from "./rates.js";
import { partitionUnits, prdUnits, type PrdUnit } from "./prd.js";
import {
  automationOverview,
  ownerLabel,
  averageConformanceRate,
  documentsModel,
  naSubsetNote,
  packReportGroups,
  reportCoverage,
  reportGroups,
  reportTotals,
  summaryModel,
  summaryPagesText,
} from "./report.js";
import { CORE, type StandardId, isCore, loadPack, standardLabel, titlePlain } from "./standards/index.js";
import type { Block, Cell, Doc, Run } from "./html.js";
import { renderSnapshotBlocks, type SnapshotHref } from "./render-snapshot-report.js";
import type { AuditResult, Finding, Lang, PageResult } from "./types.js";

/** Resolves the annotated crop for one occurrence. Same contract as the auditor block's
 *  `cropFor`, and for the same reason: this module never learns how a finding is keyed. */
export type CropLookup = (f: Finding) => { href: string; alt: string } | undefined;

/** What the evidence tier REFUSED to draw, for one page or — with `null` — for the whole
 *  run. Same shape as the crop lookup and for the same reason: this module never learns how
 *  the evidence tier works, only what it decided (src/evidence.ts `evidenceRefusals`). */
export type RefusalLookup = (pageId: string | null) => { headline: string; reasons: string[] } | undefined;

export interface HtmlReportOpts {
  standard?: StandardId;
  lang?: Lang;
  crops?: CropLookup;
  /** An occurrence with no picture must never read as an occurrence with no defect, so the
   *  document states what it did not draw. Without this, the HTML — the deliverable that
   *  actually reaches the client — is the one surface that keeps the omission to itself. */
  refusals?: RefusalLookup;
  /** Sibling documents, for the nav. */
  nav?: Doc["nav"];
  /** The render engine's visual snapshots: where each PNG is (data: URI or file), and how many
   *  were linked instead of embedded (src/render-snapshot-report.ts). */
  componentShots?: SnapshotHref;
  componentShotsLinked?: number;
}

/** The refusal list as blocks: the sentence, then one item per reason. */
function refusalBlocks(r: { headline: string; reasons: string[] } | undefined): Block[] {
  if (!r) return [];
  return [
    { kind: "note", tone: "warn", runs: [{ text: r.headline }] },
    { kind: "list", items: r.reasons.map((text) => [{ text }]) },
  ];
}

const T = {
  fr: {
    contents: "Sommaire",
    reportTitle: "Rapport de conformité",
    indexTitle: "Rapport d'accessibilité",
    pagesTitle: "Rapport page par page",
    date: "Date",
    files: "fichiers",
    conformityRate: "de conformité (critères validés ÷ applicables)",
    synthesis: "Synthèse",
    synthCaption: (h: string) => `Nombre de critères par statut, regroupés par ${h}.`,
    byGuideline: "règle WCAG",
    byTheme: "thématique",
    total: "Total",
    conforming: "C",
    nonConforming: "NC",
    notApplicable: "NA",
    toAssess: "À évaluer",
    group: "Groupe",
    coverage: (d: number, t: number) => `Couverture : ${d}/${t} critère(s) décidé(s), ${t - d} à évaluer. Une couverture n'est pas un taux de conformité.`,
    ncTitle: "Non-conformités",
    ncCaption: "Une entrée par critère non conforme.",
    // NOT « par le moteur statique ». This document is also rendered for a run that captured
    // real pages, measured them in a browser and had an adjudicator rule on the result;
    // naming one tier there tells the reader the other two did not happen.
    noNc: "Aucune non-conformité relevée sur ce périmètre. Les critères « à évaluer » restent à trancher.",
    recTitle: "Recommandations (non normatives)",
    recNote: "Bonnes pratiques sans test normatif en échec : elles ne rendent aucun critère non conforme.",
    occurrences: "Occurrences",
    occCaption: (id: string) => `Occurrences du critère ${id}.`,
    where: "Emplacement",
    selector: "Sélecteur",
    what: "Constat",
    reach: "Portée",
    evidence: "Preuve",
    perPage: "Bilan page par page",
    perPageCaption: "Critères par statut pour chaque page (ou son taux, une fois l'audit validé), avec la base sur laquelle elle a été jugée.",
    counts: "Critères",
    decided: (d: number, t: number) => `${d}/${t} critères décidés`,
    page: "Page",
    url: "URL",
    basis: "Base",
    pageRate: "Taux de conformité",
    notValidated: "non validé — taux indisponible",
    sheet: "Fiche",
    grid: "Grille des critères",
    gridCaption: (n: string) => `Statut de chaque critère pour la page ${n}.`,
    crossGridCaption: "Statut de chaque critère, page par page.",
    criterion: "Critère",
    status: "Statut",
    legend: "`C` conforme · `NC` non conforme · `—` non applicable · `?` à évaluer.",
    manualWarn:
      "Un critère « à évaluer » n'est ni conforme ni non conforme : personne ne l'a encore tranché. Les critères de jugement s'adjugent avec `verify --manual`, ceux « à restituer » avec `scan`.",
    documents: "Documents",
    openComposite: "Rapport complet, en un seul fichier (imprimable en PDF)",
    openPages: "Rapport page par page",
    noScreenshot: "Aucune capture d'écran pour cette page.",
    screenshotAlt: (n: string) => `Capture d'écran de la page ${n}`,
    scopeTitle: "Périmètre réellement testé",
    renderedPages: (n: number, others: number) =>
      `${n} page(s) rendue(s) réellement testée(s)${others ? `, plus ${others} état(s) de parcours, autre(s) capture(s) d’une même page ou route(s) hors échantillon` : ""}`,
    noRenderedPages: "Aucune page rendue : les tests rendered n'ont pas été exécutés dans ce run.",
    automation: (s: number, sc: number, r: number, rc: number, j: number, jc: number) =>
      `Contrat RGAA : ${s} test(s) static sur ${sc} critère(s), ${r} rendered sur ${rc}, ${j} judgment sur ${jc}.`,
    exhaustive: "Grille exhaustive des critères",
    exhaustiveCaption: "Une ligne par critère ; S/R/J indique le nombre de tests static, rendered et judgment.",
    automationCol: "Tests S / R / J",
    decidedBy: "Décidé par",
    owner: { engine: "moteur", scan: "scan", agent: "IA", human: "auditeur", pending: "à adjuger" },
  },
  en: {
    contents: "Contents",
    reportTitle: "Conformance report",
    indexTitle: "Accessibility report",
    pagesTitle: "Page-by-page report",
    date: "Date",
    files: "files",
    conformityRate: "conformity (validated ÷ applicable criteria)",
    synthesis: "Synthesis",
    synthCaption: (h: string) => `Criteria count per status, grouped by ${h}.`,
    byGuideline: "WCAG guideline",
    byTheme: "theme",
    total: "Total",
    conforming: "C",
    nonConforming: "NC",
    notApplicable: "NA",
    toAssess: "To assess",
    group: "Group",
    coverage: (d: number, t: number) => `Coverage: ${d}/${t} criteria decided, ${t - d} to assess. Coverage is not a conformity rate.`,
    ncTitle: "Non-conformities",
    ncCaption: "One entry per non-conforming criterion.",
    noNc: "No non-conformity found in this scope. The criteria left to assess are still open.",
    recTitle: "Recommendations (non-normative)",
    recNote: "Good practices with no failing normative test: they never make a criterion non-conforming.",
    occurrences: "Occurrences",
    occCaption: (id: string) => `Occurrences of criterion ${id}.`,
    where: "Location",
    selector: "Selector",
    what: "Finding",
    reach: "Scope",
    evidence: "Evidence",
    perPage: "Page-by-page scoreboard",
    perPageCaption: "Criteria per status for each page (or its rate, once the audit is validated), with the basis it was judged on.",
    counts: "Criteria",
    decided: (d: number, t: number) => `${d}/${t} criteria decided`,
    page: "Page",
    url: "URL",
    basis: "Basis",
    pageRate: "Conformity rate",
    notValidated: "not validated — rate unavailable",
    sheet: "Sheet",
    grid: "Criteria grid",
    gridCaption: (n: string) => `Each criterion's status for the ${n} page.`,
    crossGridCaption: "Each criterion's status, page by page.",
    criterion: "Criterion",
    status: "Status",
    legend: "`C` conforming · `NC` non-conforming · `—` not applicable · `?` to assess.",
    manualWarn:
      'A criterion "to assess" is neither conforming nor non-conforming: nobody has ruled on it yet. Judgment criteria are adjudicated with `verify --manual`, rendering ones with `scan`.',
    documents: "Documents",
    openComposite: "Full report, in a single file (printable to PDF)",
    openPages: "Page-by-page report",
    noScreenshot: "No screenshot for this page.",
    screenshotAlt: (n: string) => `Screenshot of the ${n} page`,
    scopeTitle: "Actual tested scope",
    renderedPages: (n: number, others: number) =>
      `${n} rendered page(s) actually tested${others ? `, plus ${others} journey state(s), other capture(s) of one page or route(s) outside the sample` : ""}`,
    noRenderedPages: "No rendered page: the rendered tests were not executed in this run.",
    automation: (s: number, sc: number, r: number, rc: number, j: number, jc: number) =>
      `RGAA contract: ${s} static test(s) across ${sc} criterion(ia), ${r} rendered across ${rc}, ${j} judgment across ${jc}.`,
    exhaustive: "Exhaustive criteria grid",
    exhaustiveCaption: "One row per criterion; S/R/J is the number of static, rendered and judgment tests.",
    automationCol: "S / R / J tests",
    decidedBy: "Decided by",
    owner: { engine: "engine", scan: "scan", agent: "AI", human: "auditor", pending: "to adjudicate" },
  },
} as const;

/** Backtick-delimited spans in a shared sentence, turned into real `<code>` runs. The honesty
 *  sentences (src/pages.ts) are written once for both Markdown and HTML; this is the only
 *  place their inline code markers are interpreted, and it never interprets anything else. */
function ticks(text: string): Run[] {
  return text.split(/`([^`]+)`/).flatMap((part, i) => (part === "" ? [] : i % 2 === 1 ? [{ text: part, mono: true }] : [{ text: part }]));
}

const stdName = (standard: StandardId): string => (isCore(standard) ? "WCAG 2.2 AA" : loadPack(standard).name);

/** The run's identity line: the conformity rate with its operands once the audit is validated, and
 *  « not validated » with the coverage until then. */
function headline(result: AuditResult, standard: StandardId, lang: Lang): { runs: Run[]; agentRuled: boolean; decided: number; total: number } {
  const t = T[lang];
  const core = isCore(standard);
  const groups = core ? reportGroups(result, lang) : packReportGroups(result, loadPack(standard), lang);
  const { decided, total } = reportCoverage(groups);
  const agentRuled = groups.some((g) => g.rows.some((r) => answeredBy(r) === "agent" && r.status === "C"));
  // The rate, or the words that replace it, comes from the same answer the Markdown report prints
  // (src/conformity.ts) — published with the two numbers it was computed from, never with another
  // measurement's denominator.
  const conformity = conformityStatus(result, standard);
  return {
    runs: [
      { text: result.date, mono: true },
      { text: ` · ${result.scope.files} ${t.files} · ` },
      ...(conformity.status === "available"
        ? [
            { text: formatRate(conformity.pct, conformity.validated, conformity.applicable), strong: true },
            { text: ` ${t.conformityRate} · ${conformityProof(conformity, lang)}` },
          ]
        : [{ text: unavailableLabel(conformity, lang), strong: true }, { text: ` · ${t.decided(decided, total)}` }]),
    ],
    agentRuled,
    decided,
    total,
  };
}

/** The summary the Markdown report opens with — level, what to fix, the road to the next level —
 *  from the same `summaryModel`, so the dashboard and the document word it identically. */
function summaryBlocks(result: AuditResult, standard: StandardId, lang: Lang): Block[] {
  const core = isCore(standard);
  const groups = core ? reportGroups(result, lang) : packReportGroups(result, loadPack(standard), lang);
  const resolver = pageResolver(result);
  const { nc, advisory } = partitionUnits(prdUnits(result, standard, lang));
  // The RGAA « taux moyen », computed exactly as the Markdown report computes it.
  const conformity = conformityStatus(result, standard);
  const average =
    conformity.status === "available" && resolver.pages.length
      ? averageConformanceRate(result, derivePages(result, resolver.pages), standard, lang, conformity)
      : undefined;
  const m = summaryModel(lang, standardLabel(standard), standard, reportTotals(groups), nc, advisory.length, conformity, resolver, average);
  const out: Block[] = [
    { kind: "heading", level: 2, text: m.title, id: "summary" },
    { kind: "para", runs: [{ text: m.headline[0], strong: true }, ...ticks(` ${m.headline[1]}`)] },
    { kind: "list", items: m.facts.map((f) => [{ text: `${f.label} : `, strong: true }, ...ticks(f.value)]) },
    { kind: "heading", level: 3, text: m.fix.title },
  ];
  if (m.fix.none) out.push({ kind: "para", runs: [{ text: m.fix.none }] });
  else {
    const [priority, criterion, occurrences, fix] = m.fix.columns;
    const pagesColumn = m.fix.pagesColumn;
    out.push({
      kind: "table",
      caption: m.fix.intro ?? "",
      columns: [
        { text: priority! },
        { text: criterion! },
        { text: occurrences!, align: "end" },
        ...(pagesColumn ? [{ text: pagesColumn }] : []),
        { text: fix! },
      ],
      rows: m.fix.rows.map((r) => [
        { text: `${r.icon} ${r.priority}` },
        { text: r.criterion },
        { text: r.occurrences, align: "end" as const },
        // Page names only: a cell carries one link, and the occurrence tables in the full report
        // link every page.
        ...(pagesColumn ? [{ text: summaryPagesText(r.pages, lang, (name) => name) }] : []),
        { text: r.fix },
      ]),
    });
  }
  if (m.fix.pagesNote) out.push({ kind: "note", tone: "info", runs: ticks(m.fix.pagesNote) });
  if (m.fix.advisory) out.push({ kind: "para", runs: [{ text: m.fix.advisory, em: true }] });
  if (m.next) {
    out.push({ kind: "heading", level: 3, text: m.next.title });
    out.push({ kind: "list", items: m.next.steps.map(([what, rest]) => [{ text: what, strong: true }, ...ticks(rest)]) });
  }
  return out;
}

/** §1 — the synthesis grid, then the coverage sentence under it. */
function synthesisBlocks(result: AuditResult, standard: StandardId, lang: Lang): Block[] {
  const t = T[lang];
  const core = isCore(standard);
  const groups = core ? reportGroups(result, lang) : packReportGroups(result, loadPack(standard), lang);
  const tot = reportTotals(groups);
  const { decided, total } = reportCoverage(groups);
  const rows: Cell[][] = groups.map((g) => {
    const x = tallyRows(g.rows);
    return [
      { text: `${g.key} ${g.title}`.trim() },
      { text: String(x.c), align: "end" as const },
      { text: String(x.nc), align: "end" as const },
      { text: String(x.na), align: "end" as const },
      { text: String(x.manual), align: "end" as const },
    ];
  });
  rows.push([
    { text: t.total, strong: true },
    { text: String(tot.c), align: "end" as const, strong: true },
    { text: String(tot.nc), align: "end" as const, strong: true },
    { text: String(tot.na), align: "end" as const, strong: true },
    { text: String(tot.manual), align: "end" as const, strong: true },
  ]);
  return [
    { kind: "heading", level: 2, text: t.synthesis, id: "synthesis" },
    {
      kind: "table",
      caption: t.synthCaption(core ? t.byGuideline : t.byTheme),
      columns: [
        { text: t.group },
        { text: t.conforming, align: "end" },
        { text: t.nonConforming, align: "end" },
        { text: t.notApplicable, align: "end" },
        { text: t.toAssess, align: "end" },
      ],
      rows,
    },
    { kind: "note", tone: "info", runs: ticks(naSubsetNote(tot, lang)) },
    { kind: "note", tone: "warn", runs: ticks(t.coverage(decided, total)) },
    { kind: "note", tone: "warn", runs: ticks(t.manualWarn) },
  ];
}

/** One non-conformity, from `auditorUnitModel` — the same decisions the Markdown block makes,
 *  presented as a table of occurrences with their crops rather than as a checklist. */
function criterionBlocks(
  unit: PrdUnit,
  standard: StandardId,
  lang: Lang,
  level: 2 | 3 | 4,
  crops?: CropLookup,
  pages?: PageResolver,
  causes: readonly RootCause[] = [],
): Block[] {
  const t = T[lang];
  const m = auditorUnitModel(unit, standard, lang, { collapse: true });
  const out: Block[] = [{ kind: "heading", level, text: `${m.icon} ${m.label}`, id: criterionAnchor(unit.criteriaId) }];
  const mine = causes.filter((c) => c.criteria.includes(unit.criteriaId));
  if (mine.length)
    out.push({
      kind: "para",
      runs: [
        { text: `${partOfLabel(lang)} : `, strong: true },
        ...mine.flatMap((c, i): Run[] => [...(i ? [{ text: ", " }] : []), { text: causeTitle(c, lang).replaceAll("`", ""), href: `#${causeAnchor(c)}` }]),
      ],
    });
  out.push({ kind: "note", tone: "info", runs: ticks(m.normativeNote) });
  out.push({ kind: "list", items: m.fields.map((f) => [{ text: `${f.label} : `, strong: true }, ...ticks(f.value)]) });
  out.push({
    kind: "para",
    runs: [{ text: `${t.what} (${m.conformanceTerms.nonConformant}) : `, strong: true }, ...ticks(m.statement)],
  });
  if (m.reach) out.push({ kind: "para", runs: [{ text: `${t.reach} : `, strong: true }, { text: m.reach }] });
  if (m.fixes.length) {
    const short = m.fixes.length === 1 ? m.fixes : m.fixes.filter((f) => f.kind === "rule");
    out.push({
      kind: "para",
      runs: [{ text: `${m.conformanceTerms.conformant} : `, strong: true }, ...ticks(short.map((f) => f.text).join(" ; "))],
    });
    const rest = m.fixes.filter((f) => !short.includes(f));
    if (rest.length) out.push({ kind: "list", items: rest.map((f) => ticks(f.text)) });
  }
  if (m.outcome) out.push({ kind: "para", runs: [{ text: `${m.outcome.label} : `, strong: true }, ...ticks(m.outcome.value)] });

  out.push(...occurrenceBlocks(m.normative, t.occCaption(unit.criteriaId), lang, crops, pages));
  if (m.advisories.length) out.push(...occurrenceBlocks(m.advisories, advisoryUnitModel(unit, lang).associated, lang, undefined, pages));
  return out;
}

/** One recommendation, on a criterion that is NOT non-conforming. It never borrows the block above:
 *  printed through it, a conforming criterion read « Non conforme : 0 » (#244). */
function recommendationBlocks(unit: PrdUnit, lang: Lang, level: 2 | 3 | 4, crops?: CropLookup, pages?: PageResolver): Block[] {
  const m = advisoryUnitModel(unit, lang);
  const said = [m.observation, ...(m.suggestion ? [m.suggestion] : [])];
  return [
    { kind: "heading", level, text: `${m.icon} ${unit.label}`, id: `c-${unit.criteriaId}` },
    { kind: "note", tone: "info", runs: ticks(m.note) },
    ...said.map((f): Block => ({ kind: "para", runs: [{ text: `${f.label} : `, strong: true }, ...ticks(f.value)] })),
    ...occurrenceBlocks(unit.findings, T[lang].occCaption(unit.criteriaId), lang, crops, pages),
  ];
}

/** Where the findings of one block are: the table, then the crops. */
function occurrenceBlocks(findings: Finding[], caption: string, lang: Lang, crops?: CropLookup, pages?: PageResolver): Block[] {
  const t = T[lang];
  const out: Block[] = [];
  const hasEvidence = crops ? findings.some((f) => crops(f)) : false;
  // THE PAGE, FIRST. An RGAA reader locates a defect by the page it is on; the file and selector
  // are what the developer needs next. Only when the audit has pages — a source-only run has
  // nothing to put there, and an empty column would read as « on no page ».
  const withPages = pages !== undefined && pages.pages.length > 0;
  const columns = [
    ...(withPages ? [{ text: t.page }] : []),
    { text: t.where },
    { text: t.selector },
    { text: t.what },
    ...(hasEvidence ? [{ text: t.evidence }] : []),
  ];
  const rows = findings.map((f) => {
    const page = withPages ? pages.pageOf(f) : undefined;
    const cells: Cell[] = [
      // Name AND address, as text: the artifact links nothing outside itself (html-emit.ts
      // `externalReferences`), and the URL is what the reader came to this column for.
      // No page: what the occurrence was found in instead — a component no page serves, a
      // downloadable document — rather than a dash that says nothing (#232).
      ...(withPages ? [page ? { text: `${pageLabel(page, lang)} (${page.url})` } : { text: offPageLabel(pages.offPageKind(f), lang) }] : []),
      { text: `${f.file}:${f.line}`, mono: true },
      { text: f.selectorHint, mono: true },
      { text: [resolveOccurrence(f, lang), proofsText(f, lang)?.replaceAll("`", "")].filter(Boolean).join(" — ") },
    ];
    if (hasEvidence) cells.push({ text: crops?.(f) ? "▣" : "" });
    return cells;
  });
  if (rows.length) out.push({ kind: "table", caption, columns, rows });

  // The crops themselves, as figures — one per occurrence that has one. A table cell is the
  // wrong container for a 960px image, and `<figure>` gives the caption a home.
  if (crops) {
    for (const f of findings) {
      const c = crops(f);
      if (c) out.push({ kind: "figure", src: c.href, alt: c.alt, caption: `${f.file}:${f.line} — ${f.selectorHint}` });
    }
  }
  return out;
}

/** The occurrence message, resolved through the same catalogue the Markdown uses. */
function resolveOccurrence(f: Finding, lang: Lang): string {
  // auditorUnitModel already resolved the unit's distinct messages; a per-occurrence one can
  // interpolate its own values (a measured contrast ratio), so it is resolved here.
  return f.msg
    ? (auditorUnitModel({ criteriaId: f.criteriaId, title: "", label: "", refs: [], severity: f.severity, findings: [f] }, CORE, lang).messages[0] ?? f.message)
    : f.message;
}

/** The components and causes, first: the plan of each, linked both ways with the criteria below. */
function causeBlocks(report: CauseReport, standard: StandardId, lang: Lang): Block[] {
  if (!report.causes.length && !report.split.length) return [];
  const t = T[lang];
  const out: Block[] = [
    { kind: "heading", level: 2, text: causesTitle(lang), id: "causes" },
    { kind: "note", tone: "info", runs: ticks(causesIntro(lang)) },
  ];
  for (const cause of report.causes) {
    const m = causeModel(cause, standard, lang);
    const table = (caption: string, rows: typeof m.occurrences.rows, linked: boolean): Block => ({
      kind: "table",
      caption,
      columns: [{ text: t.criterion }, { text: t.where }, { text: t.selector }, { text: t.what }],
      rows: rows.map((r) => [
        { text: r.criteriaId, ...(linked ? { href: `#${criterionAnchor(r.criteriaId)}` } : {}) },
        { text: `${r.finding.file}:${r.finding.line}`, mono: true },
        { text: r.finding.selectorHint, mono: true },
        { text: r.text.replaceAll("`", "") },
      ]),
    });
    out.push(
      { kind: "heading", level: 3, text: m.title.replaceAll("`", ""), id: m.anchor },
      {
        kind: "list",
        items: [
          ...m.facts.map((f): Run[] => [{ text: `${f.label} : `, strong: true }, ...ticks(f.value)]),
          [
            { text: `${m.criteria.label} : `, strong: true },
            ...m.criteria.ids.flatMap((id, i): Run[] => [...(i ? [{ text: ", " }] : []), { text: id, href: `#${criterionAnchor(id)}` }]),
          ],
        ],
      },
      { kind: "heading", level: 4, text: m.plan.title },
      { kind: "list", items: m.plan.steps.map((s): Run[] => ticks(`${s.text}${s.answers ? ` (${s.answers})` : ""} ${s.check}`)) },
    );
    if (m.corrections.rows.length)
      out.push(
        { kind: "heading", level: 4, text: m.corrections.title },
        { kind: "list", items: m.corrections.rows.map((r): Run[] => ticks(`${r.fix} (${r.criteriaId})`)) },
      );
    out.push({ kind: "details", summary: m.occurrences.title, blocks: [table(m.title.replaceAll("`", ""), m.occurrences.rows, true)] });
    if (m.signals) out.push({ kind: "details", summary: m.signals.title, blocks: [table(m.signals.title, m.signals.rows, false)] });
  }
  if (report.split.length)
    out.push({ kind: "para", runs: [{ text: splitTitle(lang), strong: true }] }, { kind: "list", items: splitLines(report, lang).map(ticks) });
  return out;
}

/** §2 + §Recommendations — every non-conformity, then the advisory units. */
function findingsBlocks(
  result: AuditResult,
  standard: StandardId,
  lang: Lang,
  level: 2 | 3,
  crops?: CropLookup,
  refusals?: RefusalLookup,
  causes: readonly RootCause[] = [],
): Block[] {
  const t = T[lang];
  const resolver = pageResolver(result);
  const { nc, advisory } = partitionUnits(prdUnits(result, standard, lang));
  const out: Block[] = [{ kind: "heading", level: 2, text: t.ncTitle, id: "nc" }];
  // Before the first figure, not after the last: a reader who stops scrolling must already
  // know that the pictures below are a subset of the occurrences listed beside them.
  out.push(...refusalBlocks(refusals?.(null)));
  if (!nc.length) out.push({ kind: "para", runs: [{ text: t.noNc }] });
  for (const u of nc) out.push(...criterionBlocks(u, standard, lang, level === 2 ? 3 : 4, crops, resolver, causes));
  if (advisory.length) {
    out.push({ kind: "heading", level: 2, text: t.recTitle, id: "rec" });
    out.push({ kind: "note", tone: "info", runs: ticks(t.recNote) });
    for (const u of advisory) out.push(...recommendationBlocks(u, lang, level === 2 ? 3 : 4, crops, resolver));
  }
  return out;
}

/** What this run truly executed, kept separate from the pack's capability contract. */
function scopeBlocks(result: AuditResult, standard: StandardId, lang: Lang): Block[] {
  const t = T[lang];
  // Pages of the sample counted as pages, the journey states and stray routes beside them (#232).
  const read = new Set(result.scope.pagesAudited ?? []);
  const others = pagesOf(result).filter((p) => p.kind && read.has(p.id)).length;
  const pages = read.size - others;
  const items: Run[][] = [[{ text: `${result.scope.files} ${t.files}` }], [{ text: t.renderedPages(pages, others) }]];
  const automation = automationOverview(standard);
  if (automation) {
    items.push([
      {
        text: t.automation(
          automation.tests.static,
          automation.criteria.static.length,
          automation.tests.rendered,
          automation.criteria.rendered.length,
          automation.tests.judgment,
          automation.criteria.judgment.length,
        ),
      },
    ]);
  }
  const out: Block[] = [
    { kind: "heading", level: 2, text: t.scopeTitle, id: "scope" },
    { kind: "list", items },
  ];
  if (pages === 0) out.push({ kind: "note", tone: "warn", runs: ticks(t.noRenderedPages) });
  const duplicates = duplicatesModel(result, lang);
  if (duplicates) {
    out.push({ kind: "note", tone: "info", runs: [{ text: `${duplicates.title} : `, strong: true }, ...ticks(duplicates.intro)] });
    out.push({ kind: "list", items: duplicates.lines.map(ticks) });
  }
  return out;
}

/** The run-wide grid that the source-only artifact previously lacked. */
function criteriaGridBlocks(result: AuditResult, standard: StandardId, lang: Lang): Block[] {
  const t = T[lang];
  const groups = isCore(standard) ? reportGroups(result, lang) : packReportGroups(result, loadPack(standard), lang);
  const pack = isCore(standard) ? undefined : loadPack(standard);
  const rows: Cell[][] = [];
  for (const row of groups.flatMap((group) => group.rows)) {
    const criterion = pack?.criteria.find((entry) => entry.id === row.id);
    const tiers = Object.values(criterion?.automation?.tests ?? {});
    const n = (tier: "static" | "rendered" | "judgment") => tiers.filter((value) => value === tier).length;
    const status = shownStatus(row);
    const owner = ownerLabel(row, t.owner, lang);
    rows.push([
      { text: pack && criterion ? `${pack.name} ${row.id} — ${titlePlain(pack, criterion, lang)}` : row.label },
      { status, text: "" },
      { text: pack ? `${n("static")} / ${n("rendered")} / ${n("judgment")}` : "—", align: "end" },
      { text: owner },
    ]);
  }
  return [
    { kind: "heading", level: 2, text: t.exhaustive, id: "criteria" },
    {
      kind: "table",
      caption: t.exhaustiveCaption,
      columns: [{ text: t.criterion }, { text: t.status }, { text: t.automationCol, align: "end" }, { text: t.decidedBy }],
      rows,
    },
  ];
}

/** The per-page scoreboard: one row per page, its basis, its rate WITH the denominator. */
export function scoreboardBlocks(result: AuditResult, standard: StandardId, lang: Lang, sheetHref?: (id: string) => string): Block[] {
  const t = T[lang];
  const scope = pagesOf(result);
  if (!scope.length) return [];
  const derived = derivePages(result, scope);
  // Through the standard-aware helpers, exactly like `renderPageRates` in src/report.ts.
  const conformity = conformityStatus(result, standard);
  const rows = derived.map((p) => {
    const criteria = pageCriterionRows(result, p, standard, lang);
    return [
      { text: `${pageLabel(p, lang)}${p.auth ? " 🔒" : ""}`, ...(sheetHref ? { href: sheetHref(p.id) } : {}) },
      { text: p.url, mono: true },
      { text: basisLabel(p.basis, lang) },
      { text: pageStanding(criteria, conformity, lang), align: "end" as const },
      { text: testRecordCell(testRecord(result, standard, p)), align: "end" as const },
    ];
  });
  const out: Block[] = [
    { kind: "heading", level: 2, text: t.perPage, id: "pages" },
    {
      kind: "table",
      caption: t.perPageCaption,
      columns: [
        { text: t.page },
        { text: t.url },
        { text: t.basis },
        { text: conformity.status === "available" ? t.pageRate : t.counts, align: "end" },
        { text: testRecordTitle(lang), align: "end" },
      ],
      rows,
    },
    { kind: "note", tone: "info", runs: ticks(conformityNotice(conformity, lang)) },
  ];
  const orphans = unattributedFindings(result).filter((f) => !f.advisory).length;
  if (orphans) out.push({ kind: "note", tone: "warn", runs: ticks(unattributedNote(orphans, lang)) });
  // One caveat per basis actually present — a "not audited" page must not be explained by the
  // sentence that asserts it has no snapshot.
  for (const basis of ["attributed", "not-audited", "loading"] as const) {
    const note = derived.some((p) => p.basis === basis) ? pageBasisWarning(basis, lang) : undefined;
    if (note) out.push({ kind: "note", tone: "warn", runs: ticks(note) });
  }
  return out;
}

/** The cross-page grid: one row per criterion, one column per page. */
export function crossGridBlocks(result: AuditResult, derived: PageResult[], standard: StandardId, lang: Lang): Block[] {
  const t = T[lang];
  if (!derived.length) return [];
  const { rows, status, inapplicable } = pageGridModel(result, derived, standard, lang);
  if (!rows.length) return [];
  const origin = commonOrigin(derived);
  const originNote = pageOriginNote(origin, lang);
  const table: Block = {
    kind: "table",
    caption: t.crossGridCaption,
    columns: [{ text: t.criterion }, ...derived.map((p) => ({ text: pageColumnLabel(p, origin, lang) }))],
    rows: [],
  };
  let group = "";
  for (const row of rows) {
    if (row.group !== group) {
      group = row.group;
      table.rows.push([{ text: group, colspan: derived.length + 1 }]);
    }
    table.rows.push([
      { text: row.label },
      ...derived.map((p) => ({
        status: shownStatus({ status: status.get(row.id)?.get(p.id) ?? "manual", inapplicable: inapplicable.has(`${row.id}|${p.id}`) }),
        text: "",
      })),
    ]);
  }
  return [
    { kind: "heading", level: 2, text: t.grid, id: "grid" },
    { kind: "note", tone: "info", runs: ticks(t.legend) },
    ...(originNote ? [{ kind: "note", tone: "info", runs: ticks(originNote) } as Block] : []),
    table,
  ];
}

/** One page's criteria grid — the sheet's own table, not the cross-page one. */
function pageGridBlocks(result: AuditResult, page: PageResult, standard: StandardId, lang: Lang): Block[] {
  const t = T[lang];
  const rows = pageCriterionRows(result, page, standard, lang);
  if (!rows.length) return [];
  const conformity = conformityStatus(result, standard);
  const table: Block = { kind: "table", caption: t.gridCaption(page.name), columns: [{ text: t.criterion }, { text: t.status }], rows: [] };
  let group = "";
  for (const row of rows) {
    if (row.group !== group) {
      group = row.group;
      table.rows.push([{ text: group, colspan: 2 }]);
    }
    // A conformity an agent RULED carries the mark here too, exactly as on the Markdown sheet.
    table.rows.push([{ text: row.label }, { status: shownStatus(row), text: ruledMark(row.decidedBy, row.status, row.human) }]);
  }
  const out: Block[] = [
    { kind: "heading", level: 2, text: t.grid },
    {
      kind: "para",
      runs: [
        { text: `${t.pageRate} : `, strong: true },
        { text: pageRate(rows, conformity) ? pageStanding(rows, conformity, lang) : t.notValidated, strong: true },
      ],
    },
    { kind: "para", runs: [{ text: pageTallyNote(tallyRows(rows), lang) }] },
    { kind: "note", tone: "info", runs: ticks(t.legend) },
    table,
  ];
  if (rows.some((r) => ruledMark(r.decidedBy, r.status, r.human) === "*")) out.push({ kind: "note", tone: "warn", runs: ticks(agentMarkNote(lang)) });
  if (rows.some((r) => ruledMark(r.decidedBy, r.status, r.human) === "†")) out.push({ kind: "note", tone: "info", runs: ticks(humanMarkNote(lang)) });
  return out;
}

/** « Documents téléchargeables » — the same rows and outcomes as the Markdown report, because
 *  both print `documentsModel` (src/report.ts). The caveat travels with the table: a row with
 *  nothing found must not read as a conforming document. `downloadable-documents`, not
 *  `documents`: the index already uses that anchor for its links to the other deliverables. */
export function documentsBlocks(result: AuditResult, lang: Lang): Block[] {
  const m = documentsModel(result, lang);
  if (!m) return [];
  return [
    { kind: "heading", level: 2, text: m.title, id: "downloadable-documents" },
    { kind: "note", tone: "info", runs: ticks(m.note) },
    {
      kind: "table",
      caption: m.title,
      columns: m.columns.map((text) => ({ text })),
      rows: m.rows.map((row) =>
        row.unreadable
          ? [
              { text: row.cells[0]!, header: true },
              { text: row.cells[1]!, mono: true },
              { text: row.cells[2]!, colspan: m.columns.length - 2 },
            ]
          : row.cells.map((text, i) => (i === 0 ? { text, header: true } : i === 1 ? { text, mono: true } : { text })),
      ),
    },
  ];
}

/** The evidence collection, from the same model as the Markdown annex (src/collection.ts). */
function collectionBlocks(result: AuditResult, standard: StandardId, lang: Lang): Block[] {
  const m = collectionModel(result, standard, lang);
  if (!m) return [];
  return [
    { kind: "heading", level: 2, text: m.short, id: "collection" },
    { kind: "note", tone: result.scope.collection?.status === "complete" ? "info" : "warn", runs: ticks(`${m.line} ${m.intro}`) },
    {
      kind: "table",
      caption: m.short,
      columns: m.columns.map((text) => ({ text })),
      rows: m.rows.map((cells) => cells.map((c, i) => ({ text: c.replaceAll("`", ""), ...(i === 0 ? { header: true } : {}) }))),
    },
  ];
}

/** What the tool is, and is not, right under what it found (#271). */
const aidBlock = (lang: Lang): Block => ({ kind: "note", tone: "info", runs: ticks(aidNotice(lang)) });

/** THE ENTRY POINT. Dashboard only: identity, rate, synthesis, scoreboard, and the links out.
 *  It carries no image, so an artifact viewer opens it instantly however heavy the evidence. */
export function indexDoc(
  result: AuditResult,
  opts: HtmlReportOpts & { links?: { href: string; text: string }[]; sheetHref?: (id: string) => string } = {},
): Doc {
  const standard = opts.standard ?? CORE;
  const lang = opts.lang ?? "en";
  const t = T[lang];
  const h = headline(result, standard, lang);
  const blocks: Block[] = [...summaryBlocks(result, standard, lang), aidBlock(lang)];
  if (opts.links?.length) {
    blocks.push({ kind: "heading", level: 2, text: t.documents, id: "documents" });
    blocks.push({ kind: "list", items: opts.links.map((l) => [{ text: l.text, href: l.href }]) });
  }
  blocks.push(...scopeBlocks(result, standard, lang));
  blocks.push(...synthesisBlocks(result, standard, lang));
  blocks.push(...testRecordBlocks(testRecord(result, standard), lang, false));
  blocks.push(...humanReviewBlocks(result, standard, lang, false));
  blocks.push(...criteriaGridBlocks(result, standard, lang));
  if (h.agentRuled) blocks.push({ kind: "note", tone: "warn", runs: ticks(agentMarkNote(lang)) });
  blocks.push(...scoreboardBlocks(result, standard, lang, opts.sheetHref));
  blocks.push(...documentsBlocks(result, lang));
  blocks.push(...collectionBlocks(result, standard, lang));
  return { lang, title: `${t.indexTitle} — ${stdName(standard)}`, subtitle: h.runs, ...(opts.nav ? { nav: opts.nav } : {}), blocks };
}

/** THE COMPOSITE — one detachable, printable file carrying the whole audit. */
export function compositeDoc(result: AuditResult, opts: HtmlReportOpts = {}): Doc {
  const standard = opts.standard ?? CORE;
  const lang = opts.lang ?? "en";
  const t = T[lang];
  const h = headline(result, standard, lang);
  const summary = [...summaryBlocks(result, standard, lang), aidBlock(lang)];
  const grouped = rootCauses(result, standard, { baseDir: process.cwd() });
  const blocks: Block[] = [
    ...summary,
    ...causeBlocks(grouped, standard, lang),
    ...scopeBlocks(result, standard, lang),
    ...synthesisBlocks(result, standard, lang),
    ...testRecordBlocks(testRecord(result, standard), lang, true),
    ...humanReviewBlocks(result, standard, lang, true),
    ...criteriaGridBlocks(result, standard, lang),
  ];
  if (h.agentRuled) blocks.push({ kind: "note", tone: "warn", runs: ticks(agentMarkNote(lang)) });
  blocks.push(...findingsBlocks(result, standard, lang, 2, opts.crops, opts.refusals, grouped.causes));
  blocks.push(...scoreboardBlocks(result, standard, lang));
  const scope = pagesOf(result);
  if (scope.length) blocks.push(...crossGridBlocks(result, derivePages(result, scope), standard, lang));
  blocks.push(...documentsBlocks(result, lang));
  blocks.push(...collectionBlocks(result, standard, lang));
  blocks.push(...renderSnapshotBlocks(result, lang, opts.componentShots ?? (() => undefined), opts.componentShotsLinked ?? 0));
  // The file opens on the summary (the level, what to fix); the index of the sections that
  // follow sits right after it, and lists only headings that carry an anchor to land on.
  const contents: Run[][] = blocks
    .slice(summary.length)
    .filter((block): block is Extract<Block, { kind: "heading" }> => block.kind === "heading" && block.level === 2 && Boolean(block.id))
    .map((block) => [{ text: block.text, href: `#${block.id}` }]);
  if (contents.length) blocks.splice(summary.length, 0, { kind: "heading", level: 2, text: t.contents, id: "contents" }, { kind: "list", items: contents });
  return { lang, title: `${t.reportTitle} ${standardLabel(standard)} — ${result.date}`, subtitle: h.runs, ...(opts.nav ? { nav: opts.nav } : {}), blocks };
}

/** The page site's index. */
export function pagesIndexDoc(
  result: AuditResult,
  opts: HtmlReportOpts & { sheetHref: (id: string) => string } = { sheetHref: (id) => `./page-${id}.html` },
): Doc {
  const standard = opts.standard ?? CORE;
  const lang = opts.lang ?? "en";
  const t = T[lang];
  const h = headline(result, standard, lang);
  const scope = pagesOf(result);
  const blocks: Block[] = [...scoreboardBlocks(result, standard, lang, opts.sheetHref)];
  if (scope.length) blocks.push(...crossGridBlocks(result, derivePages(result, scope), standard, lang));
  return { lang, title: `${t.pagesTitle} — ${stdName(standard)}`, subtitle: h.runs, ...(opts.nav ? { nav: opts.nav } : {}), blocks };
}

/** One page's dossier: identity, screenshot, grid, then its own non-conformities. */
export function pageDoc(result: AuditResult, page: PageResult, opts: HtmlReportOpts & { screenshot?: string } = {}): Doc {
  const standard = opts.standard ?? CORE;
  const lang = opts.lang ?? "en";
  const t = T[lang];
  const blocks: Block[] = [
    {
      kind: "list",
      items: [
        [
          { text: `${t.url} : `, strong: true },
          { text: page.url, mono: true },
        ],
        [{ text: `${t.basis} : `, strong: true }, { text: basisLabel(page.basis, lang) }],
      ],
    },
  ];
  const warn = pageBasisWarning(page.basis, lang);
  if (warn) blocks.push({ kind: "note", tone: "warn", runs: ticks(warn) });
  blocks.push(
    opts.screenshot ? { kind: "figure", src: opts.screenshot, alt: t.screenshotAlt(page.name) } : { kind: "para", runs: [{ text: t.noScreenshot, em: true }] },
  );
  // Right after the capture and before the grid — the same place the Markdown sheet puts it
  // (src/pages-report.ts), so a reader moving between the two documents finds it twice in
  // the same spot rather than once in one of them.
  blocks.push(...refusalBlocks(opts.refusals?.(page.id)));
  blocks.push(...pageGridBlocks(result, page, standard, lang));

  // The page's OWN findings, through the same view the Markdown sheet uses — so a criterion
  // cannot be non-conforming here and conforming there.
  //
  // `pageView`, not a second copy of it. The copy that used to live here replaced `criteria`
  // and `findings` and kept the run-wide `packFindings`, so every declarative pack-rule finding
  // — one per capture, on a 37-page audit — was printed on all thirty-seven cards. The
  // Markdown sheet has filtered them by page since it was written (src/pages.ts): two renderers
  // of one fact, and only one of them was right.
  const view = pageView(result, page);
  const { nc, advisory } = partitionUnits(prdUnits(view, standard, lang, page.id));
  blocks.push({ kind: "heading", level: 2, text: t.ncTitle });
  if (!nc.length) blocks.push({ kind: "para", runs: [{ text: t.noNc }] });
  for (const u of nc) blocks.push(...criterionBlocks(u, standard, lang, 3, opts.crops));
  if (advisory.length) {
    blocks.push({ kind: "heading", level: 2, text: t.recTitle });
    blocks.push({ kind: "note", tone: "info", runs: ticks(t.recNote) });
    for (const u of advisory) blocks.push(...recommendationBlocks(u, lang, 3, opts.crops));
  }
  blocks.push(...testRecordSheetBlocks(testRecord(result, standard, page), lang));
  return {
    lang,
    title: `${page.name} — ${stdName(standard)}`,
    marker: pageMarker(page.id),
    subtitle: [{ text: result.date, mono: true }, { text: ` · ${pageFindings(result, page, standard).occurrences.length} ${t.what.toLowerCase()}` }],
    ...(opts.nav ? { nav: opts.nav } : {}),
    blocks,
  };
}
