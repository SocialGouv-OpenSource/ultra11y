// THE PER-PAGE REPORT — the deliverable an accessibility auditor actually hands over.
//
// `renderPageGrid` (src/pages.ts) answers "which criteria fail, across the pages?" as one
// matrix. That is the right shape for a diff and the wrong shape for a page owner: with 106
// RGAA criteria over N pages nobody reads a column. What an audit is asked for is a DOSSIER
// PER PAGE — this page, its screenshot, every criterion of the standard with its status, and
// the non-conformities written out in full.
//
// Two invariants hold the file together, and they are why it is not simply "group findings
// by page and print them":
//
//   1. NOTHING IS RE-DECIDED HERE. Every status comes from `derivePages` and, for a country
//      standard, from `finalVerdicts(pageView(...))` — the very projection `report` and
//      the grid already use. A second implementation would drift, and the first symptom of
//      drift in an accessibility report is a criterion silently declared conforming.
//   2. THE NON-CONFORMITIES ARE RENDERED BY `renderAuditorUnit`. The auditor conformance
//      block is the central deliverable of this tool; a per-page variant of it would be a
//      second format to keep in sync, and its occurrence lines would stop being parseable by
//      `verify` (AUDITOR_OCCURRENCE, src/verify.ts).
//
// The screenshot is the one thing the page report has that no other output does. It is
// passed in as an href, never resolved here: `.ultra11y/pages/<id>/screen.png` is already
// on disk, and the caller decides whether to reference it relatively or copy it beside the
// report (it does copy, so an uploaded `audits/` artefact keeps its images), which keeps
// this module pure and testable.
import { findingId } from "./baseline.js";
import { partitionUnits, prdUnits } from "./prd.js";
import { renderAuditorUnit, type AuditorCropLookup } from "./auditor.js";
import {
  agentMarkNote,
  basisLabel,
  formatRate,
  humanMarkNote,
  pageBasisWarning,
  pageCounts,
  pageMarker,
  pageLabel,
  pageView,
  samplePages,
  shownStatus,
  ruledMark,
  unattributedFindings,
} from "./pages.js";
import { CORE, type StandardId, finalVerdicts, isCore, loadPack, packTestIds, themeName, titlePlain } from "./standards/index.js";
import type { AuditResult, Auditor, DecidedBy, Finding, HumanMark, Lang, PageResult, Status } from "./types.js";
import { automaticPassRate, conformanceRate, type ConformanceRate, type Tally, tallyRows } from "./rates.js";
import { type ConformityStatus, conformityNotice, conformityStatus, isHumanGrid, unavailableLabel } from "./conformity.js";
import { compareSC, scTitle } from "./wcag.js";
import { mdCell, mdCode, mdName } from "./md.js";
import { testRecord } from "./test-record.js";
import { testRecordCell, testRecordSheet, testRecordTitle } from "./test-record-report.js";

/** Marks a file as a PER-PAGE report rather than a conformance report. `check` keys on it to
 *  apply the gates that mean something here (no invented criterion, sane rate) instead of
 *  demanding the §1–5 structure of a conformance document. Without the marker the file would
 *  fail with five misleading "missing section" errors — a confusing refusal, not an explicit
 *  one. */
export const PAGES_REPORT_MARKER = "ultra11y:pages-report";

export function pagesReportMarker(standard: StandardId): string {
  return `<!-- ${PAGES_REPORT_MARKER} v="1" standard="${standard}" -->`;
}

export function isPagesReport(md: string): boolean {
  return md.slice(0, 400).includes(`<!-- ${PAGES_REPORT_MARKER}`);
}

const MARK: Record<Status, string> = { C: "C", NC: "NC", NA: "—", manual: "?" };

const L = {
  fr: {
    docTitle: "Rapport d'accessibilité page par page",
    indexTitle: "Rapport page par page — index",
    date: "Date",
    standard: "Référentiel",
    pagesCount: "Pages",
    journeyStatesCount: "États de parcours",
    pageStatesCount: "Autres captures d'une même page",
    outOfSampleCount: "Routes hors échantillon",
    kindsNote:
      "Les lignes marquées « état de parcours », « autre capture de la page » ou « hors échantillon » ne sont pas des pages de l'échantillon : leurs constats comptent pour leur critère — et, pour un état, sur la ligne de la page dont il est un état —, mais elles n'entrent ni dans le nombre de pages ni dans le taux moyen.",
    page: "Page",
    url: "URL",
    basis: "Base",
    snapshot: "instantané",
    source: "source",
    capturedAt: "Capturé le",
    viewport: "Fenêtre",
    producer: "Producteur",
    auth: "Authentification requise",
    packRate: "Taux de conformité de la page",
    // The index has its own, shorter header — the sheet's label is a full sentence and would
    // wreck an eight-column table. Until the audit is validated the column holds counts.
    countsShort: "Critères",
    packRateShort: "Taux (conformes ÷ décidés)",
    pageNotValidated: "non validé — taux indisponible",
    packRateNote: "critères conformes ÷ (conformes + non conformes) ; les non applicables n'y entrent pas",
    tally: (c: number, nc: number, na: number, m: number) => `${c} conforme(s) · ${nc} non conforme(s) · ${na} non applicable(s) · ${m} à évaluer`,
    coverage: (decided: number, total: number) =>
      `Couverture : ${decided}/${total} critère(s) décidé(s), ${total - decided} à évaluer. Une couverture n'est pas un taux de conformité.`,
    tests: "Tests",
    screenshotAlt: (n: string) => `Capture d'écran de la page ${n}`,
    noScreenshot: "Aucune capture d'écran pour cette page (le producteur n'en a pas fourni) — le tier pixel est donc inactif ici.",
    gridTitle: "Grille des critères",
    gridNote: "`C` conforme · `NC` non conforme · `—` non applicable · `?` à évaluer.",
    criterion: "Critère",
    status: "Statut",
    ncTitle: "Non-conformités",
    recTitle: "Recommandations (non normatives)",
    recNote: "Bonnes pratiques sans test normatif en échec : elles ne rendent aucun critère non conforme.",
    noNc: "Aucune non-conformité détectée sur cette page par le moteur. Les critères « à évaluer » restent à trancher.",
    sourceWarn:
      "Cette page n'a **pas** d'instantané : ses constats proviennent du code. L'absence de constat n'y vaut donc PAS conformité — les critères non décidés restent « à évaluer ».",
    manualWarn:
      "Un critère « à évaluer » n'est ni conforme ni non conforme : personne ne l'a encore tranché. Les critères de jugement s'adjugent avec `verify --manual`, ceux « à restituer » avec `scan`.",
    unattributed: (n: number) =>
      `${n} constat(s) ne sont rattachés à aucune page (code partagé, fichier hors routes). Ils sont comptés dans l'audit global et ne sont jamais répartis d'office sur les pages.`,
    sheet: "Fiche",
    blocking: "Bloquant",
    major: "Majeur",
    minor: "Mineur",
    indexNote: "Une fiche par page, avec le nombre de critères par statut. Un critère à évaluer ne vaut NI conformité NI non-conformité.",
    packIndexNote:
      "Une fiche par page. `X % (c/d)` : critères conformes ÷ critères décidés (conformes + non conformes) sur la page, la formule RGAA du taux d'une page. Un critère sans sujet sur la page sort du calcul.",
  },
  en: {
    docTitle: "Page-by-page accessibility report",
    indexTitle: "Page-by-page report — index",
    date: "Date",
    standard: "Standard",
    pagesCount: "Pages",
    journeyStatesCount: "Journey states",
    pageStatesCount: "Other captures of one page",
    outOfSampleCount: "Routes outside the sample",
    kindsNote:
      "Rows marked “journey state”, “another capture of the page” or “outside the sample” are not pages of the sample: their findings count against their criterion — and, for a state, on the row of the page it is a state of — but they enter neither the page count nor the mean rate.",
    page: "Page",
    url: "URL",
    basis: "Basis",
    snapshot: "snapshot",
    source: "source",
    capturedAt: "Captured at",
    viewport: "Viewport",
    producer: "Producer",
    auth: "Authentication required",
    packRate: "Page conformance rate",
    countsShort: "Criteria",
    packRateShort: "Rate (conforming ÷ decided)",
    pageNotValidated: "not validated — rate unavailable",
    packRateNote: "conforming criteria ÷ (conforming + non-conforming); the not-applicable ones do not enter it",
    tally: (c: number, nc: number, na: number, m: number) => `${c} conforming · ${nc} non-conforming · ${na} not applicable · ${m} to assess`,
    coverage: (decided: number, total: number) =>
      `Coverage: ${decided}/${total} criteria decided, ${total - decided} to assess. Coverage is not a conformity rate.`,
    tests: "Tests",
    screenshotAlt: (n: string) => `Screenshot of the ${n} page`,
    noScreenshot: "No screenshot for this page (the producer supplied none) — the pixel tier is therefore inactive here.",
    gridTitle: "Criteria grid",
    gridNote: "`C` conforming · `NC` non-conforming · `—` not applicable · `?` to assess.",
    criterion: "Criterion",
    status: "Status",
    ncTitle: "Non-conformities",
    recTitle: "Recommendations (non-normative)",
    recNote: "Good practices with no failing normative test: they never make a criterion non-conforming.",
    noNc: "No non-conformity detected on this page by the engine. The criteria left to assess are still open.",
    sourceWarn:
      "This page has **no** snapshot: its findings come from the code. The absence of a finding therefore does NOT mean conforming — undecided criteria stay “to assess”.",
    manualWarn:
      "A criterion “to assess” is neither conforming nor non-conforming: nobody has ruled on it yet. Judgment criteria are adjudicated with `verify --manual`, needs-rendering ones with `scan`.",
    unattributed: (n: number) =>
      `${n} finding(s) are attributed to no page (shared code, file outside any route). They are counted in the overall audit and are never spread across pages.`,
    sheet: "Sheet",
    blocking: "Blocking",
    major: "Major",
    minor: "Minor",
    indexNote: "One sheet per page, with its criteria per status. A criterion to assess is NEITHER conformity NOR non-conformity.",
    packIndexNote:
      "One sheet per page. `X % (c/d)`: conforming criteria ÷ decided criteria (conforming + non-conforming) on the page, the RGAA formula for a page's rate. A criterion with no subject on the page leaves the calculation.",
  },
} as const;

export interface PageReportOpts {
  standard?: StandardId;
  lang?: Lang;
  /** Image `src` for each page id, relative to where THIS file will be written. Resolved by
   *  the caller because only the caller knows the destination path. */
  screenshots?: Map<string, string>;
  /** Heading level of a page's own section. `##` inside a combined document, `#` when the
   *  page owns its file. */
  heading?: string;
  /** The annotated crop illustrating one occurrence, when the evidence tier drew one. Passed
   *  straight through to the auditor block, which owns the one place a crop is emitted. */
  cropFor?: AuditorCropLookup;
  /** What the evidence tier could NOT draw on a page, and why — already localized. Printed
   *  under the screenshot so a reader is never left to infer that an absent image means an
   *  absent defect.
   *
   *  A LOOKUP, not a list, because `renderPagesDocument` renders every page from one opts
   *  object: a list would print one page's refusals under all of them, and the caller that
   *  wanted to avoid that instead passed nothing at all — which is how the combined document
   *  came to carry the crops without the refusals. */
  evidenceNotice?: (pageId: string) => string[];
}

/** One criterion's line on one page's sheet. Exported because the HTML renderer and the CI
 *  digest must project the SAME decisions this sheet projects — a second computation of a
 *  status is a second chance to disagree with the report. */
export interface PageCriterionRow {
  id: string;
  label: string;
  group: string;
  status: Status;
  // The criterion's own numbered tests (pack standards only — the WCAG core's analogue is
  // its techniques, which are advisory rather than the thing you rule on). Rendered in the
  // grid so a sheet says WHAT has to be checked for every criterion, not only for the ones
  // that happened to trigger a non-conformity.
  tests: string[];
  decidedBy?: DecidedBy;
  /** Who ruled, when `decidedBy` is "human": a page's rate needs a named auditor. */
  auditor?: Auditor;
  /** What a named human decided of it (src/human-overlay.ts). */
  human?: HumanMark;
  /** Conforming because nothing of its kind is on this page — see INAPPLICABLE_STATUS. */
  inapplicable?: boolean;
}

/** The criterion rows for ONE page, in the active standard's own vocabulary and order.
 *  Delegates every status to the shared projection — see invariant 1 at the top. */
export function pageCriterionRows(result: AuditResult, page: PageResult, standard: StandardId, lang: Lang): PageCriterionRow[] {
  if (isCore(standard)) {
    return [...page.criteria]
      .sort((a, b) => compareSC(a.id, b.id))
      .map((c) => ({
        id: c.id,
        label: `${c.id} ${scTitle(c.id, lang) ?? ""}`.trim(),
        group: c.guideline,
        status: c.status,
        tests: [],
        decidedBy: c.decidedBy,
        ...(c.auditor ? { auditor: c.auditor } : {}),
        ...(c.inapplicable ? { inapplicable: true } : {}),
      }));
  }
  const pack = loadPack(standard);
  const byId = new Map(finalVerdicts(pageView(result, page), standard, page.id).map((r) => [r.id, r]));
  return pack.criteria.map((pc) => {
    const result = byId.get(pc.id);
    return {
      id: pc.id,
      label: `${pc.id} — ${titlePlain(pack, pc, lang)}`,
      group: `${pc.theme}. ${themeName(pack, pc.theme, lang) ?? ""}`.trim(),
      status: result?.status ?? "manual",
      tests: packTestIds(pack, pc.id),
      decidedBy: result?.decidedBy,
      ...(result?.auditor ? { auditor: result.auditor } : {}),
      ...(result?.human ? { human: result.human } : {}),
      ...(result?.inapplicable ? { inapplicable: true } : {}),
    };
  });
}

/** What ONE page's sheet details, each finding once with the criteria it counts against: the
 *  occurrences of its non-conformities and its recommendations. The raw `page.findings` also hold
 *  the engine's candidates and what a later verdict replaced, which no criterion of the page counts. */
export function pageFindings(
  result: AuditResult,
  page: PageResult,
  standard: StandardId,
): Record<"occurrences" | "recommendations", { finding: Finding; criteria: string[] }[]> {
  const verdicts = finalVerdicts(pageView(result, page), standard, page.id);
  const once = (kind: "occurrences" | "recommendations") => {
    const byId = new Map<string, { finding: Finding; criteria: string[] }>();
    for (const v of verdicts)
      for (const finding of v[kind])
        (byId.get(findingId(finding)) ?? byId.set(findingId(finding), { finding, criteria: [] }).get(findingId(finding))!).criteria.push(v.id);
    return [...byId.values()];
  };
  return { occurrences: once("occurrences"), recommendations: once("recommendations") };
}

/** The pages, PROJECTED ONTO THE ACTIVE STANDARD — criteria, coverage and rate.
 *
 *  `derivePages` is WCAG-keyed, because the core is what the engine decides. Every rendered
 *  surface then re-projects through `pageCriterionRows`, and the JSON output did not: the same
 *  command, with the same `--standard rgaa`, answered `67 % (6/55)` in JSON and `92 % (65/106)`
 *  in its own report. Two documents about one page, disagreeing on both the number and what it
 *  was a number OF.
 *
 *  So the projection lives here, once, and the JSON reads it like everything else. */
export function pagesForStandard(result: AuditResult, pages: PageResult[], standard: StandardId, lang: Lang): PageResult[] {
  if (isCore(standard)) return pages;
  const conformity = conformityStatus(result, standard);
  return pages.map((p) => {
    const rows = pageCriterionRows(result, p, standard, lang);
    const operands = conformanceRate(tallyRows(rows));
    const { occurrences, recommendations } = pageFindings(result, p, standard);
    return {
      ...p,
      findings: [...occurrences, ...recommendations].map((x) => x.finding),
      criteria: rows.map((r) => ({
        id: r.id,
        guideline: r.group,
        status: r.status,
        findings: [],
        ...(r.decidedBy ? { decidedBy: r.decidedBy } : {}),
        // As in the audit: without it, a machine reads a conformity where the grid says « — ».
        ...(r.inapplicable ? { inapplicable: true } : {}),
      })),
      automaticPassRatePct: automaticPassRate(rows),
      conformanceRatePct: pageRate(rows, conformity)?.pct ?? null,
      validated: operands.validated,
      applicable: operands.applicable,
      decided: operands.decided,
      total: rows.length,
    };
  });
}

/** The tally as one sentence — « X conforme(s) · Y non conforme(s) · … ». FOUR DISJOINT COUNTS, as
 *  the grid under it shows four statuses: NA is a subset of C in a `Tally`, and printing the two
 *  side by side made a page of 106 criteria add up to more (#244). Exported for the
 *  same reason `formatRate` is: the sheet, the HTML and the pull-request grid all state a
 *  page's standing, and a surface that phrases its own is a surface that will drift. The
 *  « à évaluer » count is the half readers drop, and it is the one that says how much of the
 *  page nobody has ruled on yet. */
export function pageTallyNote(t: Tally, lang: Lang): string {
  return L[lang].tally(t.c - t.na, t.nc, t.na, t.manual);
}

/** How much of the page is decided — coverage, not a rate — extracted so the sheet's
 *  « Couverture » line and the index cell are computed ONCE. They disagreed before: the sheet said 2/106 while the index printed a bare
 *  100 %, and the index is the artefact people paste into a pull request. */
export function pageCoverage(rows: PageCriterionRow[]): { decided: number; total: number } {
  return { decided: conformanceRate(tallyRows(rows)).decided, total: rows.length };
}

/** A page's own conformity rate, or null when none may be published. The audit has to be validated
 *  as a whole (src/conformity.ts) AND this page's grid ruled by named humans: a journey state or
 *  a stray route is not part of the validated sample, so it has to earn its own. The formula is
 *  the run's, over this page's rows (`conformanceRate`, src/rates.ts). */
export function pageRate(rows: PageCriterionRow[], conformity: ConformityStatus): ConformanceRate | null {
  return conformity.status === "available" && isHumanGrid(rows) ? conformanceRate(tallyRows(rows)) : null;
}

/** What every table prints for a page: its rate with the two numbers it is computed from, or —
 *  until the audit is validated — its criteria per status. */
export function pageStanding(rows: PageCriterionRow[], conformity: ConformityStatus, lang: Lang): string {
  const rate = pageRate(rows, conformity);
  return rate ? formatRate(rate.pct, rate.validated, rate.applicable) : pageCounts(tallyRows(rows), lang);
}

/** One page's dossier: identity, screenshot, rate, the full criteria grid, then every
 *  non-conformity as the shared auditor block. */
export function renderPageReport(result: AuditResult, page: PageResult, opts: PageReportOpts = {}): string {
  const standard = opts.standard ?? CORE;
  const lang = opts.lang ?? "en";
  const h = opts.heading ?? "##";
  const s = L[lang];
  const out: string[] = [];

  out.push(`${h} ${mdName(pageLabel(page, lang))}${page.auth ? " 🔒" : ""}`, "", pageMarker(page.id), "");

  const meta: string[] = [];
  meta.push(`- **${s.url}** : ${mdCode(page.url)}`);
  meta.push(`- **${s.basis}** : ${basisLabel(page.basis, lang)}`);
  if (page.auth) meta.push(`- **${s.auth}** : ✅`);
  out.push(...meta);

  const rows = pageCriterionRows(result, page, standard, lang);
  const t = tallyRows(rows);
  const cov = pageCoverage(rows);
  const conformity = conformityStatus(result, standard);
  out.push(
    pageRate(rows, conformity)
      ? `- **${s.packRate}** : **${pageStanding(rows, conformity, lang)}** _(${s.packRateNote} ; ${conformityNotice(conformity, lang)})_`
      : `- **${s.packRate}** : ${conformity.status === "available" ? s.pageNotValidated : unavailableLabel(conformity, lang)}`,
  );
  out.push(`- ${pageTallyNote(t, lang)}`);
  out.push(`- ${s.coverage(cov.decided, cov.total)}`, "");

  // A source-only page cannot earn conformity by silence. Say so ON THE PAGE, not only in a
  // legend the reader may never reach — this is the sentence that stops a clean-looking
  // sheet from being read as a clean page.
  // A page captured while loading DOES have a snapshot — of a placeholder — so it carries its
  // own sentence rather than the « no snapshot » one.
  if (page.basis !== "snapshot") out.push(`> ⚠️ ${page.basis === "loading" ? pageBasisWarning("loading", lang) : s.sourceWarn}`, "");

  const shot = opts.screenshots?.get(page.id);
  if (shot) out.push(`![${s.screenshotAlt(mdName(page.name))}](${shot})`, "");
  else out.push(`_${s.noScreenshot}_`, "");

  // What the evidence tier refused to draw, and why. An unillustrated occurrence must never
  // read as an absent one — the whole posture of this engine is that nothing is cut silently.
  const refused = opts.evidenceNotice?.(page.id) ?? [];
  if (refused.length) out.push(...refused, "");

  // The grid carries the criterion's own numbered TESTS, not just its title and status:
  // those tests are what has to be checked, and listing them only inside the
  // non-conformity blocks meant a sheet said nothing about the work still to do on the
  // ~99 criteria that never triggered. Test ids go in backticks and are never followed by
  // an em dash — `check`'s criterion scanner matches `(\d+\.\d+)\s*—` and would capture
  // "2.1" out of "6.2.1 — …".
  const withTests = rows.some((r) => r.tests.length);
  out.push(`${h}# ${s.gridTitle}`, "", `> ${s.gridNote}`, "");
  out.push(withTests ? `| ${s.criterion} | ${s.tests} | ${s.status} |` : `| ${s.criterion} | ${s.status} |`);
  out.push(withTests ? "| --- | --- | --- |" : "| --- | --- |");
  let group = "";
  for (const row of rows) {
    if (row.group !== group) {
      group = row.group;
      out.push(withTests ? `| **${group}** | | |` : `| **${group}** | |`);
    }
    const mark = `${MARK[shownStatus(row)]}${ruledMark(row.decidedBy, row.status, row.human)}`;
    if (withTests) out.push(`| ${row.label} | ${row.tests.map((t) => `\`${t}\``).join(" ")} | ${mark} |`);
    else out.push(`| ${row.label} | ${mark} |`);
  }
  out.push("", `> ${s.manualWarn}`, "");
  if (rows.some((r) => ruledMark(r.decidedBy, r.status, r.human) === "*")) out.push(`> ${agentMarkNote(lang)}`, "");
  if (rows.some((r) => ruledMark(r.decidedBy, r.status, r.human) === "†")) out.push(`> ${humanMarkNote(lang)}`, "");

  // The non-conformities, rendered by the ONE auditor block (invariant 2). Feeding
  // `prdUnits` the page view is what scopes them to this page without a second grouping.
  const { nc: ncUnits, advisory: advUnits } = partitionUnits(prdUnits(pageView(result, page), standard, lang, page.id));

  const unit = { heading: `${h}##`, collapse: true, ids: true, ...(opts.cropFor ? { cropFor: opts.cropFor } : {}) };
  out.push(`${h}# ${s.ncTitle}`, "");
  if (!ncUnits.length) out.push(s.noNc, "");
  else for (const u of ncUnits) out.push(...renderAuditorUnit(u, standard, lang, unit));

  if (advUnits.length) {
    out.push(`${h}# 💡 ${s.recTitle}`, "", `> ${s.recNote}`, "");
    for (const u of advUnits) out.push(...renderAuditorUnit(u, standard, lang, unit));
  }

  // What was really carried out on this page, its states included (#276).
  out.push(...testRecordSheet(testRecord(result, standard, page), lang, h));

  return out.join("\n");
}

function header(result: AuditResult, pages: PageResult[], standard: StandardId, lang: Lang, title: string): string[] {
  const s = L[lang];
  const states = pages.filter((p) => p.kind === "journey-state").length;
  const captures = pages.filter((p) => p.kind === "page-state").length;
  const outOfSample = pages.filter((p) => p.kind === "out-of-sample").length;
  return [
    pagesReportMarker(standard),
    "",
    `# ${title}`,
    "",
    `- **${s.date}** : ${result.date}`,
    `- **${s.standard}** : ${isCore(standard) ? "WCAG 2.2 AA" : loadPack(standard).name}`,
    // The sample's pages counted as pages; journey states and stray routes beside them (#232).
    `- **${s.pagesCount}** : ${samplePages(pages).length}`,
    ...(outOfSample ? [`- **${s.outOfSampleCount}** : ${outOfSample}`] : []),
    ...(states ? [`- **${s.journeyStatesCount}** : ${states}`] : []),
    ...(captures ? [`- **${s.pageStatesCount}** : ${captures}`] : []),
    "",
  ];
}

/** The index of a split report: one row per page, then the link to its sheet. */
export function renderPagesIndex(result: AuditResult, pages: PageResult[], opts: PageReportOpts & { hrefs?: Map<string, string> } = {}): string {
  const standard = opts.standard ?? CORE;
  const lang = opts.lang ?? "en";
  const s = L[lang];
  const out = header(result, pages, standard, lang, s.indexTitle);
  const conformity = conformityStatus(result, standard);
  const rated = conformity.status === "available";
  out.push(`> ${conformityNotice(conformity, lang)}`, "", `> ${rated ? s.packIndexNote : s.indexNote}`, "");
  if (pages.some((p) => p.kind)) out.push(`> ${s.kindsNote}`, "");
  out.push(
    `| ${s.page} | ${s.url} | ${s.basis} | ${rated ? s.packRateShort : s.countsShort} | ${testRecordTitle(lang)} | ${s.blocking} | ${s.major} | ${s.minor} | ${s.sheet} |`,
  );
  out.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const p of pages) {
    const rows = pageCriterionRows(result, p, standard, lang);
    // Severity counts must see the SAME findings the grid did, pack findings included.
    const nc = pageFindings(result, p, standard).occurrences.map((x) => x.finding);
    const href = opts.hrefs?.get(p.id);
    out.push(
      `| ${mdName(pageLabel(p, lang))}${p.auth ? " 🔒" : ""} | ${mdCell(mdCode(p.url))} | ${basisLabel(p.basis, lang)} | ${pageStanding(rows, conformity, lang)} | ${testRecordCell(testRecord(result, standard, p))} | ${
        nc.filter((f) => f.severity === "bloquant").length
      } | ${nc.filter((f) => f.severity === "majeur").length} | ${nc.filter((f) => f.severity === "mineur").length} | ${href ? `[${p.id}](${href})` : p.id} |`,
    );
  }
  out.push("");
  const orphans = unattributedFindings(result);
  if (orphans.length) out.push(`> ${s.unattributed(orphans.length)}`, "");
  return out.join("\n");
}

/** The whole report as ONE document: the same index table, then every page's dossier. */
export function renderPagesDocument(result: AuditResult, pages: PageResult[], opts: PageReportOpts = {}): string {
  const standard = opts.standard ?? CORE;
  const lang = opts.lang ?? "en";
  const out: string[] = [renderPagesIndex(result, pages, { ...opts, standard, lang })];
  for (const p of pages) out.push(renderPageReport(result, p, { ...opts, standard, lang, heading: "##" }));
  return out.join("\n");
}

/** One page's dossier as a standalone file (its own `#` heading, its own marker header). */
export function renderPageDocument(result: AuditResult, page: PageResult, opts: PageReportOpts = {}): string {
  const standard = opts.standard ?? CORE;
  const lang = opts.lang ?? "en";
  const s = L[lang];
  const out: string[] = [pagesReportMarker(standard), "", `# ${s.docTitle} — ${mdName(pageLabel(page, lang))}`, "", `- **${s.date}** : ${result.date}`, ""];
  out.push(renderPageReport(result, page, { ...opts, standard, lang, heading: "##" }));
  return out.join("\n");
}
