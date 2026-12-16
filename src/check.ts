// `check` — structural integrity gate on a produced report. Catches the ways a
// report can lie: a section dropped, a cited criterion that doesn't exist in the
// active standard, an NA without a justification, a conformity rate or level that no named
// human validated. Exit non-zero
// on any issue. This is the anti-hallucination guard around the audit deliverable.
// The canonical WCAG report is keyed by 3-segment success criteria (1.4.3); a pack
// report by the pack's own 2-segment ids (RGAA 8.3) — the id grammar is per-standard
// so the version token "WCAG 2.2 —" can never be mistaken for a criterion.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { answeredBy } from "./human-overlay.js";
import type { AuditResult, DecidedBy, Lang } from "./types.js";
import { automatability, hasSC } from "./wcag.js";
import {
  type StandardId,
  type StandardPack,
  CORE,
  criterionCoverage,
  isCore,
  loadPack,
  hasId,
  idCaptureSource,
  finalVerdicts,
  vocabularyFor,
} from "./standards/index.js";
import { applyVerdicts, conformityClaimsFromAudit, CRITERION_LABEL, expectedWorklist, heldToClaims, type VerifyItem, verifyGroundingInputs } from "./verify.js";
import { reportText } from "./md.js";
import { annexIssues } from "./report.js";
import { groundItems } from "./grounding.js";
import { isPagesReport, pageCriterionRows } from "./pages-report.js";
import { conformityStatus } from "./conformity.js";
import { consistencyIssues, isHtmlDocument, linearizeHtml, PAGE_MARK } from "./consistency.js";
import { conformanceRate, ratePct } from "./rates.js";
import { attributePages, derivePages, pagesOf } from "./pages.js";
import { PAGES_DIR } from "./snapshot.js";
import { isPersonName } from "./util.js";

export interface CheckResult {
  ok: boolean;
  issues: string[];
}

const M = {
  fr: {
    section: (n: number) => `Section ${n} manquante dans le rapport.`,
    crit: (id: string) => `Critère inexistant cité dans le rapport : ${id}.`,
    na: (id: string) => `Critère NA sans justification : ${id}.`,
    rateUnvalidated: (claim: string, line: number) =>
      `Taux ou niveau publié sans validation humaine complète (ligne ${line}) : « ${claim} ». Un rapport non validé affiche des nombres de critères et « non validé — taux indisponible ».`,
    rateRange: (v: string) => `Taux hors bornes (0–100) : ${v}%.`,
    rateArithmetic: (v: string, a: number, b: number, expected: number | null) =>
      `Taux incohérent avec les opérandes qu'il publie : ${v}% annoncé pour ${a} ÷ ${b}${expected === null ? ", un dénominateur vide qui n'a pas de taux" : ` = ${expected}%`}.`,
    rateUngrounded: (a: number, b: number) =>
      `Taux avec opérandes (${a} ÷ ${b}) mais aucune table de synthèse pour les vérifier : la ligne Total est absente ou non reconnue.`,
    synthesisImpossible: (c: number, na: number) =>
      `Synthèse impossible : NA (${na}) dépasse C (${c}), alors que NA est un sous-ensemble de C. La table est corrompue ou éditée à la main.`,
    rateOperands: (a: number, b: number, admissible: string) =>
      `Opérandes de taux introuvables dans la synthèse : ${a} ÷ ${b}. Le seul couple que la grille autorise est ${admissible}.`,
    overProject: (id: string) =>
      `Critère sur-projeté : ${id} est marqué non conforme dans le rapport mais l'audit ne le dérive pas comme NC (élément hors périmètre du critère).`,
    underProject: (id: string) => `Critère absent : l'audit dérive ${id} comme non conforme mais le rapport ne le présente pas.`,
    semanticMissing: (p: string) =>
      `Gate sémantique : aucun artefact de verdicts trouvé (${p}). Générez la worklist (\`verify --report <md>\`), statuez, puis relancez — ou passez \`--verdicts <fichier>\`.`,
    semanticUnreadable: (p: string) => `Gate sémantique : artefact de verdicts illisible ou JSON invalide : ${p}.`,
    semanticGate: (failed: number, total: number) => `Gate sémantique : ${failed}/${total} verdict(s) en échec (non statué, réfuté, non étayé ou non couvert).`,
    semanticHtml:
      "Contrôle impossible sur un rapport HTML : ses occurrences ne s'y relisent pas une à une. Passez le rapport Markdown du même audit, son annexe technique à côté (`report`, sans `--html`).",
    semanticGround: (issue: string) => `Gate sémantique : ${issue}`,
    unevidenced: (id: string, tier: string, tool: string) =>
      `Conformité non étayée : ${id} est déclaré conforme, mais ce critère se tranche au ${tier} et cet audit n'a produit aucune preuve de ce type. Lancez ${tool}, puis ré-auditez — ou laissez le critère « à évaluer ».`,
  },
  en: {
    section: (n: number) => `Section ${n} missing from the report.`,
    crit: (id: string) => `Non-existent criterion cited in the report: ${id}.`,
    na: (id: string) => `NA criterion without a justification: ${id}.`,
    rateUnvalidated: (claim: string, line: number) =>
      `Rate or level published without a complete human validation (line ${line}): “${claim}”. An unvalidated report states criteria counts and “not validated — rate unavailable”.`,
    rateRange: (v: string) => `Rate out of range (0–100): ${v}%.`,
    rateArithmetic: (v: string, a: number, b: number, expected: number | null) =>
      `Rate inconsistent with the operands it publishes: ${v}% announced for ${a} ÷ ${b}${expected === null ? ", an empty denominator, which has no rate" : ` = ${expected}%`}.`,
    rateUngrounded: (a: number, b: number) =>
      `Rate publishes operands (${a} ÷ ${b}) but there is no synthesis table to check them against: the Total row is missing or unrecognised.`,
    synthesisImpossible: (c: number, na: number) =>
      `Impossible synthesis: NA (${na}) exceeds C (${c}), while NA is a subset of C. The table is corrupt or hand-edited.`,
    rateOperands: (a: number, b: number, admissible: string) =>
      `Rate operands not found in the synthesis table: ${a} ÷ ${b}. The only pair the grid allows is ${admissible}.`,
    overProject: (id: string) =>
      `Over-projected criterion: ${id} is marked non-conformant in the report but the audit does not derive it as NC (element outside the criterion's scope).`,
    underProject: (id: string) => `Missing criterion: the audit derives ${id} as non-conformant but the report does not present it.`,
    semanticMissing: (p: string) =>
      `Semantic gate: no verdicts artifact found (${p}). Generate the worklist (\`verify --report <md>\`), adjudicate it, then re-run — or pass \`--verdicts <file>\`.`,
    semanticUnreadable: (p: string) => `Semantic gate: verdicts artifact unreadable or invalid JSON: ${p}.`,
    semanticGate: (failed: number, total: number) => `Semantic gate: ${failed}/${total} verdict(s) failing (unadjudicated, refuted, unsupported or uncovered).`,
    semanticHtml:
      "Not possible on an HTML report: its occurrences cannot be read back one by one. Give the Markdown report of the same audit, its technical annex beside it (`report`, without `--html`).",
    semanticGround: (issue: string) => `Semantic gate: ${issue}`,
    unevidenced: (id: string, tier: string, tool: string) =>
      `Unevidenced conformity: ${id} is declared conformant, but this criterion is decided on the ${tier} and this audit produced no evidence of that kind. Run ${tool}, then re-audit — or leave the criterion "to assess".`,
  },
} as const;

export interface CheckOpts {
  /** When given (with a pack standard), the applicability gate (R1) re-derives the pack
   *  view from this audit and fails on any NC criterion the report over- or under-projects.
   *  It also settles whether the report may publish a rate or a level (src/conformity.ts);
   *  without it, the report's own « Décidé par » column does. */
  audit?: AuditResult;
}

export function checkReport(text: string, standard: StandardId = "wcag", lang: Lang = "en", opts: CheckOpts = {}): CheckResult {
  const issues: string[] = [];
  // The HTML deliverable is read through the same gates, minus the §1–5 structure it never had.
  const html = isHtmlDocument(text);
  const md = html ? linearizeHtml(reportText(text)) : reportText(text);
  const s = M[lang];
  const core = isCore(standard);
  const pack = core ? null : loadPack(standard);
  const exists = (id: string) => (core ? hasSC(id) : hasId(pack!, id));
  // Core = the fixed 3-segment WCAG grammar (1.4.3). A pack's grammar is whatever its own
  // `idPattern` declares (RGAA's 2-segment "8.3", a hypothetical Section 508 "E205.4"…) —
  // built from the pack itself so the version token "WCAG 2.2 —" can never be mistaken
  // for a criterion, without the engine hardcoding a single fixed pack shape.
  const idGrammar = core ? "\\d{1,2}(?:\\.\\d{1,2}){2}" : idCaptureSource(pack!);
  const naItem = core ? /^-\s+(?:[A-Za-z]+\s+)?(\d{1,2}(?:\.\d{1,2}){2})\s*—/ : new RegExp(`^-\\s+(?:[A-Za-z]+\\s+)?(${idCaptureSource(pack!)})\\s*—`);

  // A PER-PAGE report (`pages --format report`) is a different deliverable: one dossier per
  // page, no §1–5 conformance structure and no single synthesis table. Gating it as a
  // conformance report would emit five misleading "missing section" errors — a confusing
  // refusal rather than an explicit one — so it runs a profile instead: the gates that still
  // mean something here (no invented criterion, a sane rate) and not the ones that do not.
  // The anti-hallucination gate is the point of `check`, and it is the one that is kept.
  const perPage = isPagesReport(md);

  // 1. required sections (language-agnostic: "## 1." … "## 5.")
  if (!perPage && !html) {
    for (let n = 1; n <= 5; n++) {
      if (!new RegExp(`^##\\s+${n}\\.`, "m").test(md)) issues.push(s.section(n));
    }
  }

  // 2. every cited criterion id must resolve to a real criterion in the active standard
  for (const id of citedCriteria(md, standard, idGrammar)) if (!exists(id)) issues.push(s.crit(id));

  // 3. every NA entry must carry a justification (section 4 list items)
  const naSection = sectionBody(md, 4);
  for (const line of naSection.split("\n")) {
    const item = naItem.exec(line);
    if (item && !line.includes("_")) issues.push(s.na(item[1]!));
  }

  // 4. A RATE OR A LEVEL NEEDS A VALIDATED GRID. The absence of one is the normal shape of a
  // diagnosis, so nothing requires it; its presence, anywhere in the document, is a claim. With
  // the audit in hand `conformityStatus` settles it; without, the exhaustive grid's own
  // « Décidé par » column does, and a document that carries none (a per-page report) cannot
  // prove anything — pass `--in`.
  const validated = opts.audit ? conformityStatus(opts.audit, standard).status === "available" : gridIsHuman(md, pack);
  if (!validated) for (const { text, line } of conformityClaims(md, pack)) issues.push(s.rateUnvalidated(text, line));

  // …and a validated rate still has to be arithmetically right. EVERY RATE IN THE HEADER: a
  // rate that publishes its operands is checked twice — the percentage must follow from the
  // pair, and the pair must be the one the synthesis table allows. Scoped to header bullets, so
  // an ordinary metric further down whose value is a percentage is not read as a rate.
  //
  // EVERY DOCUMENT'S HEADER: the deliverable is a report followed by its technical annex (see
  // src/report.ts `joinReportDocuments`).
  const rateLines = documentHeaders(md).flatMap((header) => [...header.matchAll(RATE_LINE)]);
  // A per-page report carries one rate per page, below its headers: a percentage outside 0–100
  // is wrong whatever grid it came from.
  if (perPage) {
    for (const m of md.matchAll(RATE_LINE)) {
      const raw = m[1]!;
      const pct = parseFloat(raw.replace(",", "."));
      if (pct < 0 || pct > 100) issues.push(s.rateRange(raw));
    }
  }
  const totals = perPage ? null : synthesisTotals(md);
  // `na` is a SUBSET of `c` by construction (src/rates.ts tallyRows): a table that says
  // otherwise is corrupt or hand-edited.
  if (totals && totals.na > totals.c) issues.push(s.synthesisImpossible(totals.c, totals.na));
  const grid = totals ? conformanceRate(totals) : null;
  for (const m of rateLines) {
    const raw = m[1]!;
    const pct = parseFloat(raw.replace(",", "."));
    if (pct < 0 || pct > 100) {
      issues.push(s.rateRange(raw));
      continue;
    }
    const ops = /\((\d+)\s*÷\s*(\d+)\)/.exec(m[2] ?? "");
    if (!ops) continue;
    const a = Number.parseInt(ops[1]!, 10);
    const b = Number.parseInt(ops[2]!, 10);
    const expected = ratePct(a, b);
    // EXACT: both integers are in the document and the same `Math.round` produced the number.
    if (pct !== expected) issues.push(s.rateArithmetic(raw, a, b, expected));
    if (grid && (a !== grid.validated || b !== grid.applicable)) issues.push(s.rateOperands(a, b, `${grid.validated} ÷ ${grid.applicable}`));
    // A rate that names its operands and NO synthesis table to check them against is a number
    // nobody can trace — reachable by deleting the Total row.
    if (!totals && !perPage) issues.push(s.rateUngrounded(a, b));
  }

  // 5. applicability gate (pack + --in audit): the report's non-conformant criteria set
  // must EQUAL what the audit derives with applicability (src/standards/derive.ts). Catches
  // a hand-edited report that over-projects an NC onto an inapplicable criterion (RGAA R1),
  // or drops a real one. Only runs for a pack standard with an audit in hand.
  // Skipped for a per-page report: its NC set is per page, so comparing it to the SCOPE-WIDE
  // derivation would flag every criterion that fails on one page and not another.
  if (!core && pack && opts.audit && !perPage && !html) {
    const derivedNc = new Set(
      finalVerdicts(opts.audit, standard)
        .filter((r) => r.status === "NC")
        .map((r) => r.id),
    );
    const reportNc = packReportNcIds(md, idCaptureSource(pack));
    for (const id of reportNc) if (!derivedNc.has(id)) issues.push(s.overProject(id));
    for (const id of derivedNc) if (!reportNc.has(id)) issues.push(s.underProject(id));
  }

  // 6. evidence gate: a criterion the report declares CONFORMANT whose verdict can only
  // come from a tier this audit never ran.
  //
  // Contrast, focus visibility and reflow are not decided by reading source — they are
  // measured on a render. An audit that never rendered anything and still publishes them
  // as conformant is making the one claim this tool must never make: a pass nobody tested.
  //
  // Scoped deliberately tight, so it refuses only what is unambiguously wrong:
  //   · needs `opts.audit` — without it there is no way to know what evidence exists;
  //   · reads only the ENGINE-decided half of section 3. An agent that rules a rendering
  //     criterion conformant has looked at something this audit cannot see, and section 3
  //     already separates that claim under its own heading;
  //   · treats an ABSENT `pagesAudited` as unknown, never as zero — an audit written
  //     before that field existed must not start failing.
  if (opts.audit && !html) {
    const engineC = sectionBody(md, 3).split(/^###\s/m)[0] ?? "";
    const cItem = new RegExp(`^-\\s+(?:[A-Za-z]+\\s+)?(${idGrammar})\\s*—`, "gm");
    const scanned = hasScanEvidence(opts.audit);
    const rendered = hasRenderedEvidence(opts.audit);
    const claimed = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = cItem.exec(engineC))) claimed.add(m[1]!);
    for (const id of claimed) {
      const tier = criterionCoverage(standard, id)?.tier;
      if (tier === "browser" && !scanned) issues.push(s.unevidenced(id, core ? "browser" : "navigateur", "`ultra11y scan <target> --merge`"));
      else if (tier === "rendered-page" && rendered === false && !scanned) {
        issues.push(s.unevidenced(id, core ? "rendered page" : "rendu de page", "`ultra11y render` (or an E2E capture)"));
      }
    }
  }

  // 7. consistency: what the document says twice, it says once. A grid status, a section title, a
  // counter and the details under it are four readings of one verdict (src/consistency.ts).
  issues.push(...consistencyIssues(text, standard, lang, opts.audit));
  // …and its annex is its own: another report's may say the same counts of other elements.
  if (!html) issues.push(...annexIssues(md, lang));

  return { ok: issues.length === 0, issues };
}

/** Did a dynamic scan actually run? Either it recorded which SCs it measured, or its
 *  engines left findings behind. Same signal `untestedNeedsRendering` reads. */
function hasScanEvidence(r: AuditResult): boolean {
  if ((r.scope.scan?.testedScs ?? []).length > 0) return true;
  return r.findings.some((f) => f.ruleId.startsWith("dyn-") || f.ruleId.startsWith("axe:"));
}

/** Was a page snapshot audited? `undefined` means UNKNOWN (an audit predating the field),
 *  and unknown must never be read as "no" — that would fail an old report on a technicality. */
function hasRenderedEvidence(r: AuditResult): boolean | undefined {
  if (r.findings.some((f) => f.ruleId.startsWith("rendered-"))) return true;
  const audited = r.scope.pagesAudited;
  return audited === undefined ? undefined : audited.length > 0;
}

/** The set of criterion ids the report presents as non-conformant — parsed from the
 *  section-2 auditor blocks' "**<criterion>** : <id> — …" lines (the theme line "8." can't
 *  match the 2-segment id grammar, so it's never mistaken for a criterion). */
function packReportNcIds(md: string, idGrammar: string): Set<string> {
  const body = sectionBody(md, 2);
  const re = new RegExp(`^${CRITERION_LABEL}\\s*(${idGrammar})\\s*—`, "gm");
  const ids = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) ids.add(m[1]!);
  return ids;
}

/** Why no claim can be read off an HTML report, for the commands that need them all. */
export const htmlReportRefusal = (lang: Lang): string => M[lang].semanticHtml;

export interface SemanticOptions {
  /** Path of the report file — anchors the artifact auto-discovery. */
  reportPath: string;
  /** Explicit verdicts artifact; default: `VERIFY.todo.json` next to the report. */
  verdictsPath?: string;
  standard?: StandardId;
  lang?: Lang;
  /** Base dir for resolving the citations' relative file paths (default: cwd). */
  cwd?: string;
  /** The audit the report comes from: what its claimed conformities cite is read there. */
  audit?: AuditResult;
}

export interface SemanticResult {
  ok: boolean;
  issues: string[];
  total: number;
  grounded: number;
  moved: number;
  failed: number;
}

/** `check --semantic` — the support-level gate above the structural `checkReport`.
 *  Fails CLOSED: no adjudicated verdicts artifact → fail (a green semantic exit must
 *  always mean the gate actually engaged). Coverage is re-derived from the report
 *  UNCAPPED, with the conformities the audit claims, so a truncated worklist can hide
 *  neither (`expectedWorklist`); every passing
 *  verdict is then re-grounded content-level against the cited source (grounding.ts). */
export function checkSemantic(md: string, opts: SemanticOptions): SemanticResult {
  const lang = opts.lang ?? "en";
  const standard = opts.standard ?? "wcag";
  const s = M[lang];
  const empty = { total: 0, grounded: 0, moved: 0, failed: 0 };
  // Its worklist would be empty, and no verdict at all would cover it.
  if (isHtmlDocument(md)) return { ok: false, issues: [s.semanticHtml], ...empty };

  const artifact = opts.verdictsPath ?? join(dirname(opts.reportPath), "VERIFY.todo.json");
  if (!existsSync(artifact)) return { ok: false, issues: [s.semanticMissing(artifact)], ...empty };
  let items: VerifyItem[];
  try {
    const parsed: unknown = JSON.parse(readFileSync(artifact, "utf8"));
    if (!Array.isArray(parsed)) throw new Error("not an array");
    items = parsed as VerifyItem[];
  } catch {
    return { ok: false, issues: [s.semanticUnreadable(artifact)], ...empty };
  }

  const issues: string[] = [];
  const expected = expectedWorklist(md, standard, opts.audit ? conformityClaimsFromAudit(opts.audit, standard) : []);
  items = heldToClaims(items, expected);
  const gate = applyVerdicts(items, expected);
  if (!gate.ok) issues.push(s.semanticGate(gate.failures.length, gate.total));

  // Content-level re-validation of every verdict that passed the adjudication gate.
  const passing = items.filter((it) => typeof it.verdict === "string" && ["supported", "partial"].includes(it.verdict.trim().toLowerCase()));
  const grounding = groundItems(verifyGroundingInputs(passing), { cwd: opts.cwd });
  for (const issue of grounding.issues) issues.push(s.semanticGround(issue));

  return { ok: issues.length === 0, issues, total: gate.total, grounded: grounding.grounded, moved: grounding.moved, failed: grounding.failed };
}

/** The Conforming/Non-conforming counts from the synthesis table's bold Total row —
 *  `| **Total** | **C** | **NC** | **NA** | **To assess** |` (label is localized but
 *  always bold; the data rows' numeric cells are NOT bold, so only the Total row matches).
 *  null when no such row is present (nothing to cross-check against). */
function synthesisTotals(md: string): { c: number; nc: number; na: number; manual: number } | null {
  const m = /^\|\s*\*\*[^|*]+\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|\s*\*\*(\d+)\*\*\s*\|/m.exec(md);
  if (!m) return null;
  // NA is a SUBSET of C (src/rates.ts tallyRows), which is why the conformity rate below has
  // to subtract it from both halves rather than from the denominator alone.
  return { c: Number.parseInt(m[1]!, 10), nc: Number.parseInt(m[2]!, 10), na: Number.parseInt(m[3]!, 10), manual: Number.parseInt(m[4]!, 10) };
}

/** The cells of a Markdown table row, unescaped pipes only; undefined for any other line. */
function tableCells(line: string): string[] | undefined {
  if (!line.startsWith("|")) return undefined;
  return line
    .replace(/^\|/, "")
    .replace(/\|\s*$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());
}

/** Does the report's exhaustive grid name a human auditor on EVERY criterion of the standard, each on
 *  one row? « auditeur (Jeanne Dupont) », with who had proposed it when it is not them (#271): an
 *  unnamed auditor validates nothing, and any other state of a review does not open on their name. */
function gridIsHuman(md: string, pack: StandardPack | null): boolean {
  if (!pack) return false;
  const lines = md.split("\n").map(tableCells);
  const header = lines.findIndex((c) => c?.length === 4 && /^(?:Décidé par|Decided by)$/.test(c[3]!));
  if (header < 0) return false;
  const after = lines.slice(header + 2);
  const end = after.indexOf(undefined);
  const rows = after.slice(0, end < 0 ? undefined : end) as string[][];
  const criterion = new RegExp(`^${pack.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (${idCaptureSource(pack)}) —`);
  const left = new Set(pack.criteria.map((c) => c.id));
  return (
    rows.every((c) => {
      // « name, organisation »: an organisation signs nothing in the place of a name.
      const name = /^audit(?:eur|or) \((.+)\)(?: — \S.*)?$/.exec(c[3] ?? "")?.[1]?.split(",")[0];
      return /^(?:C|NC|NA)$/.test(c[1]!) && isPersonName(name) && left.delete(criterion.exec(c[0]!)?.[1] ?? "");
    }) && !left.size
  );
}

/** The words a report announces a rate or a level with, in either language. Not « non-conformité ». */
const RATE_WORD = /(?<![\p{L}-])(?:taux|rate|score|niveau|level|conformité|conformity|conformance|compliance)(?!\p{L})/iu;
/** In running prose the single words are ordinary French (« un titre de niveau 2, agrandi à 200 % »). */
const RATE_PHRASE =
  /taux (?:\p{L}+ )?de (?:conformité|réussite)|niveau de conformité|(?:conformity|conformance|compliance|pass) (?:rate|level|score)|(?<!\p{L})score(?!\p{L})/iu;
const PERCENT = /\d+(?:[.,]\d+)?\s*%/;
/** A percentage published with its operands: `83 % (10/12)`, `63% — validated ÷ applicable (36 ÷ 57)`. */
const RATIO = /\d\s*%(?:\s*\(\d+\s*\/\s*\d+\)|[^\n]*\(\d+\s*÷\s*\d+\))/;
/** A list item as Markdown reads one: up to three spaces, then any of its markers. */
const ITEM = " {0,3}(?:[-*+]|\\d{1,9}[.)])[ \\t]+";
const ITEMS = new RegExp(`^(?:${ITEM})+`);
/** « - **Label** : 63 % … »: the rate, then what follows it on the line. */
const RATE_LINE = new RegExp(`^${ITEM}\\*\\*[^*\\n]*\\*\\*\\s*:\\s*\\**\\s*(\\d+(?:[.,]\\d+)?)\\s*%([^\\n]*)$`, "gm");
/** « 💡 **criterion** — … »: a recommendation, up to what it quotes. */
const ADVICE = /^💡 \*\*(?:[^*]|\*(?!\*))+\*\*(?= — )/;
/** What a list quotes: a checklist, a finding of a page (`[8.5] \`selector\` — …`), and the pages a
 *  defect is on (`name : <url> (2)`), whose names are the site's words. */
const QUOTING_ITEM = /^(?:\[[ xX]\]|\[[\w., ]+\] `|.* : (?:<[^>]*>|`[^`]*`) \(\d+\)$)/;

/** The lines a report fills with the audited page's words: a finding, the names of the pages it read
 *  or the pages a defect is on, the caption of one page's grid. */
const QUOTING_LINE = new RegExp(
  [
    "\\*\\*(?:Problème constaté|Problem found)\\*\\* : ",
    "\\*\\*(?:Constat|Finding) \\(.+?\\)\\*\\* : ",
    "\\*\\*(?:Constat|Finding|Observation)\\*\\* : \\d+ occurrence\\(s\\) — ",
    "\\*\\*(?:Pages auditées|Pages audited|États de parcours|Journey states|Autres captures d'une même page|Other captures of one page|Routes hors échantillon|Routes outside the sample)\\*\\* : \\d+ — ",
    "\\*\\*Pages\\*\\* : \\[",
    "(?:Statut de chaque critère pour la page .+|Each criterion's status for the .+ page)\\.$",
  ]
    .map((shape) => `^${shape}`)
    .join("|"),
);
/** What a person noted about a page: the italic item under its count of non-conforming criteria. */
const PAGE_NOTE = /^- _.+_$/;
const PAGE_COUNT = /^- \d+ (?:critère\(s\) non conforme\(s\) sur cette page|non-conforming criterion\/criteria on this page)/;
/** The columns that name a page or a step of a journey, and those that repeat what was found there:
 *  a « Constat » alone is the report's, next to a location or a piece of evidence it is a quotation. */
const NAMING_COLUMN = /^(?:Pages?|Parcours|Journey|Étape|Step|Action|Remarque|Note)$/;
const LOCATING_COLUMN = /^(?:Emplacement|Location|Preuves|Evidence)$/;
const FOUND_COLUMN = /^(?:Constat|Finding|Constat retiré|Withdrawn finding|Motif|Reason)$/;

/** A row that opens on a criterion is about it: « niveau » is then its title's word. */
const CRITERION_CELL = /^(?:\p{L}+ )?\d+(?:\.\d+)+(?= )/u;

/** The headings that are a page's name, by line: the one its marker follows, and the title of a
 *  document about that page alone. An HTML sheet has no other heading for the name: there the marker
 *  opens the document, and the title is the page's. */
function pageHeadings(lines: string[]): Set<number> {
  const said = lines.flatMap((line, n) => (line.trim() ? [{ line, n }] : []));
  const named = said.filter(({ line }, i) => /^#{1,6} /.test(line) && PAGE_MARK.test(said[i + 1]?.line ?? ""));
  const names = named.map(({ line }) => line.replace(/^#+ /, ""));
  const titles = said.filter(
    ({ line }, i) => /^# /.test(line) && ((i === 1 && PAGE_MARK.test(said[0]!.line)) || names.some((name) => line.endsWith(` — ${name}`))),
  );
  return new Set([...named, ...titles].map(({ n }) => n));
}

/** A line of what the document itself says: what it quotes is taken out. */
interface Statement {
  line: number;
  raw: string;
  text: string;
  /** The cells of a table's row, the ones that name a page or repeat a finding apart; `header` on
   *  the row that names the columns. */
  cells?: string[];
  quoted: Set<number>;
  header?: true;
}

/** The document line by line, in the SHAPES a report states something in — a labelled line, a bold
 *  sentence, a plain paragraph or list item, a table cell — and not what it quotes: the audited site
 *  is evidence, and a French public site prints « Accessibilité : partiellement conforme » in its
 *  footer. So code, quotations, justifications, findings and occurrence checklists are skipped, and
 *  so is the name of a page wherever the report prints it. Only the place is looked at, never the
 *  name: what the report states stays stated when a page is called the same. */
function statements(md: string): Statement[] {
  const out: Statement[] = [];
  const lines = md.split("\n");
  const names = pageHeadings(lines);
  let fence: string | null = null;
  let quoted = new Set<number>();
  lines.forEach((raw, i) => {
    const f = /^\s*(```+|~~~+)/.exec(raw);
    if (f) {
      const mark = f[1]!;
      if (fence === null) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      return;
    }
    // Four spaces, or a tab, are code.
    if (fence !== null || /^(?: {4}| {0,3}\t)/.test(raw)) return;
    const marker = ITEMS.exec(raw)?.[0] ?? "";
    let said = raw.slice(marker.length).trimStart();
    if (!said || /^(?:<|!\[)/.test(said)) return;
    // A recommendation quotes what was found: the criterion it opens on is the report's.
    const advised = marker && ADVICE.exec(said);
    if (advised) said = advised[0];
    else if (marker && QUOTING_ITEM.test(said)) return;
    if (names.has(i) || QUOTING_LINE.test(said) || (PAGE_NOTE.test(raw) && PAGE_COUNT.test(lines[i - 1] ?? ""))) return;
    const text = said
      .replace(/`[^`]*`/g, "")
      .replace(/«[^»]*»|“[^”]*”|"[^"]*"/g, "")
      .replace(/ — _.*_(?= — |$)/, "");
    const cells = tableCells(text);
    const header = cells !== undefined && /^\|(?:\s*:?-+:?\s*\|)+\s*$/.test(lines[i + 1] ?? "");
    if (header) {
      const located = cells.some((c) => LOCATING_COLUMN.test(c));
      quoted = new Set(cells.flatMap((c, n) => (NAMING_COLUMN.test(c) || (located && FOUND_COLUMN.test(c)) ? [n] : [])));
    }
    out.push({ line: i + 1, raw, text, quoted, ...(cells ? { cells } : {}), ...(header ? { header } : {}) });
  });
  return out;
}

/** The criteria a report cites, each once: what opens a heading, an item, a cell or the value of a
 *  « Critère » line, and what is called a criterion of the standard in so many words (« RGAA 8.3 — »).
 *  Anywhere else, a number before a dash is a version, a price, the name of a page. An invented
 *  criterion has no title: where only a criterion can stand, its id is enough. */
function citedCriteria(md: string, standard: StandardId, idGrammar: string): Set<string> {
  const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const terms = ["fr", "en"].map((l) => vocabularyFor(standard, l).criterion);
  const word = `(?:${[...terms, "critère", "criterion", "WCAG", "SC", ...(isCore(standard) ? [] : [loadPack(standard).name])].map(escaped).join("|")})`;
  const bound = "(?=\\s|—|$)";
  const opening = `^(?:💡 )?[*_]*(?:${word}\\s+)?(${idGrammar})[*_]*\\s*—`;
  const inText = [
    opening,
    `^#{1,6}\\s+(?:[^\\p{L}\\p{N}\\s]+\\s+(?:${word}\\s+)?|${word}\\s+)(${idGrammar})${bound}`,
    `^#{1,6}\\s+(${idGrammar})\\s*(?:—|$)`,
    `^\\*\\*${word}[^*]*\\*\\*\\s*:\\s*(?:${word}\\s+)?(${idGrammar})${bound}`,
  ];
  const named = `(?<![\\p{L}\\p{N}])${word}\\s+(${idGrammar})\\s*—`;
  const [text, cell, anywhere] = [inText.join("|"), opening, named].map((re) => new RegExp(re, "giu")) as [RegExp, RegExp, RegExp];
  return new Set(
    statements(md).flatMap((x) => {
      const parts = x.cells?.filter((_, n) => !x.quoted.has(n)) ?? [x.text];
      return parts.flatMap((part) => [x.cells ? cell : text, anywhere].flatMap((re) => [...part.matchAll(re)].map((m) => m.slice(1).find(Boolean)!)));
    }),
  );
}

/** Every line where a document states a conformity rate or level, whatever the section: header
 *  bullets, the summary's headline, facts and steps, the page table, the grid's rate row. Of what
 *  the document says itself, never of what it quotes (`statements`). */
function conformityClaims(md: string, pack: StandardPack | null): { text: string; line: number }[] {
  const scale = pack?.conformityLevels ?? [];
  const oneOf = (levels: typeof scale): RegExp | undefined => {
    const labels = levels.flatMap((l) => Object.values(l.label)).filter((l): l is string => !!l);
    return labels.length ? new RegExp(`(?<!\\p{L})(?:${labels.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?!\\p{L})`, "iu") : undefined;
  };
  // The lowest step (« Non conforme ») is also a criterion's status: alone it claims nothing, and
  // only counts as the value of something called a level or a conformity.
  const anyLevel = oneOf(scale);
  const reachedLevel = oneOf(scale.filter((l) => (l.min ?? 0) > 0));
  const opensWith = (text: string, level: RegExp | undefined): boolean => level !== undefined && text.replace(/^[*_\s]+/, "").search(level) === 0;

  const out: { text: string; line: number }[] = [];
  let rateColumns = new Set<number>();
  for (const { line, raw, text, cells, quoted, header } of statements(md)) {
    let claimed: boolean;
    if (cells) {
      if (header) rateColumns = new Set(cells.flatMap((c, n) => (RATE_WORD.test(c) ? [n] : [])));
      const rateRow = RATE_WORD.test(cells[0]!) && !quoted.has(0) && !CRITERION_CELL.test(cells[0]!);
      claimed = cells.some((c, n) => {
        if (quoted.has(n)) return false;
        if (RATIO.test(c)) return true;
        if (n > 0 && (rateRow || rateColumns.has(n)) && (PERCENT.test(c) || opensWith(c, anyLevel))) return true;
        return n > 0 && opensWith(c, reachedLevel);
      });
    } else {
      // « - **Label** : value », « **Label : value** », « ## Label : value », « > Label : value ».
      const labelled = /^(?:>|#{1,6})?\s*(\*{0,2}[^*:]{1,120}\*{0,2})\s*:(.*)$/.exec(text);
      const bold = [...text.matchAll(/\*\*([^*]+)\*\*/g)].some((b) => opensWith(b[1]!, reachedLevel));
      // A heading of its own is read as a sentence is, and so is a sentence in emphasis: only the
      // value of a label is read by its label.
      const plain = text.replace(/\*+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, "");
      const prose = /^(?:#{1,6}\s|[\p{L}\d])/u.test(plain) && !/^\*\*[^*]+(?:\*\*\s*:|:\s*\*\*)/.test(text);
      claimed =
        RATIO.test(text) ||
        bold ||
        (labelled !== null && RATE_WORD.test(labelled[1]!) && (/^[\s*]*\d+(?:[.,]\d+)?\s*%/.test(labelled[2]!) || opensWith(labelled[2]!, anyLevel))) ||
        (prose && ((RATE_PHRASE.test(plain) && PERCENT.test(plain)) || (reachedLevel?.test(plain) ?? false)));
    }
    if (claimed) out.push({ text: raw.trim().slice(0, 120), line });
  }
  return out;
}

/** The header of each top-level document in `md` — everything between a `# ` title and its first
 *  `## `. Fence-aware: an audited snippet may contain a line starting with `# `. */
function documentHeaders(md: string): string[] {
  const headers: string[] = [];
  let current: string[] | null = [];
  let fence: string | null = null;
  for (const line of md.split("\n")) {
    const f = /^\s*(```+|~~~+)/.exec(line);
    if (f) {
      const mark = f[1]!;
      if (fence === null) fence = mark[0]!.repeat(mark.length);
      else if (mark.startsWith(fence[0]!) && mark.length >= fence.length) fence = null;
    }
    if (fence === null && /^#\s/.test(line)) {
      if (current?.length) headers.push(current.join("\n"));
      current = [line];
      continue;
    }
    if (fence === null && /^##\s/.test(line)) {
      if (current?.length) headers.push(current.join("\n"));
      current = null;
      continue;
    }
    current?.push(line);
  }
  if (current?.length) headers.push(current.join("\n"));
  return headers;
}

/** The body of section N (between "## N." and the next "## "). */
function sectionBody(md: string, n: number): string {
  const start = new RegExp(`^##\\s+${n}\\.`, "m").exec(md);
  if (!start) return "";
  const from = start.index + start[0].length;
  const next = /^##\s+/m.exec(md.slice(from));
  return next ? md.slice(from, from + next.index) : md.slice(from);
}

// ---- the completeness gate --------------------------------------------------------------
//
// `check --require-decided` — does every criterion of the active standard carry a real
// verdict, or does the grid still say « à évaluer » somewhere?
//
// Why this exists as a GATE rather than a number in a report: a job can be green while
// deciding almost nothing. Measured on a real pull request, the page tier ran, adjudicated
// nothing, published 94 of 106 criteria as « à évaluer » — and reported success, because
// `fail-on` governs non-conformities and an adjudication that lands nothing only warns. A
// reader who trusts the green tick reads a grid that was never filled in.
//
// The escape hatch is a NAMED list, never a threshold. A percentage lets anything through so
// long as enough else passes, and it is precisely the criteria nobody could decide that a
// threshold would hide. An entry states which criterion and why; an entry with no reason
// fails the gate, because "documented" has to mean something.

// ---- the COVERAGE gate ------------------------------------------------------------------
//
// `--require-decided` asks whether every criterion carries a verdict. This asks the question one
// level below it, and it is the one that went unasked for a long time: a sweep that loses pages
// produces a report that is simply SHORTER, and a shorter deliverable reads exactly like a
// complete one. Measured on a real run — a hung probe killed two specs, a serial group took
// fifteen more with it, and the RGAA report shipped with 20 of the 35 declared pages, green,
// with nothing anywhere naming the missing fifteen or saying that any were missing.
//
// A declared page with no capture is not a page that passed. It is a page nobody looked at.

/** One declared page that produced no capture. */
export interface UncapturedPage {
  id: string;
  name: string;
  url: string;
}

export interface SampleCoverage {
  ok: boolean;
  issues: string[];
  /** Declared pages with no snapshot under `.ultra11y/pages/`. */
  missing: UncapturedPage[];
  declared: number;
  captured: number;
}

/** Hold the sample a repository DECLARES against the snapshots a run actually produced.
 *
 *  Reads `.ultra11yrc.json` for the declaration and the pages directory for the captures, so it
 *  answers for the working tree rather than for an audit JSON that may have been produced
 *  elsewhere. A repository that declares no sample has nothing to answer — a gate that fails on
 *  its own absence is a gate that gets turned off. */
export function checkSampleCaptured(root = ".", lang: Lang = "en"): SampleCoverage {
  const fr = lang === "fr";
  let declared: { id: string; name?: string; url?: string }[] = [];
  const rc = join(root, ".ultra11yrc.json");
  let raw: string;
  try {
    raw = readFileSync(rc, "utf8");
  } catch {
    // NO CONFIG AT ALL — nothing is declared, so there is nothing to answer for. This is the
    // one silence that may pass: a gate that fails on its own absence is a gate that gets
    // turned off.
    return { ok: true, issues: [], missing: [], declared: 0, captured: 0 };
  }
  try {
    const cfg = JSON.parse(raw) as { sample?: { pages?: { id: string; name?: string; url?: string }[] } };
    declared = cfg.sample?.pages ?? [];
  } catch (e) {
    // A CONFIG THAT EXISTS AND CANNOT BE READ is the opposite case, and it must not pass. The
    // file is where the sample is declared, so an unparseable one means this gate does not know
    // what the run was supposed to cover — and answering "covered" to that is how a gate
    // disarms itself at exactly the moment something is wrong.
    return {
      ok: false,
      issues: [
        fr
          ? `.ultra11yrc.json est présent mais illisible (${e instanceof Error ? e.message : String(e)}) — impossible de savoir quelles pages ce run devait couvrir. La porte de couverture ne peut pas répondre, et ne répondra donc pas « couvert ».`
          : `.ultra11yrc.json is present but unreadable (${e instanceof Error ? e.message : String(e)}) — there is no way to know which pages this run was meant to cover. The coverage gate cannot answer, so it does not answer "covered".`,
      ],
      missing: [],
      declared: 0,
      captured: 0,
    };
  }
  if (!declared.length) return { ok: true, issues: [], missing: [], declared: 0, captured: 0 };

  let captured = new Set<string>();
  try {
    captured = new Set(
      readdirSync(join(root, PAGES_DIR), { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .filter((id) => existsSync(join(root, PAGES_DIR, id, "dom.html"))),
    );
  } catch {
    /* no pages directory at all — every declared page is missing, which is what we report */
  }
  const missing = declared.filter((p) => !captured.has(p.id)).map((p) => ({ id: p.id, name: p.name ?? p.id, url: p.url ?? "" }));

  const issues: string[] = [];
  if (missing.length) {
    const kept = declared.length - missing.length;
    issues.push(
      fr
        ? `${kept}/${declared.length} page(s) déclarée(s) ont été capturées. Aucune capture pour : ${missing.map((m) => `${m.name} (${m.id})`).join(", ")}. Une page déclarée sans capture n'est pas une page conforme, c'est une page que personne n'a regardée.`
        : `${kept}/${declared.length} declared page(s) were captured. No capture for: ${missing.map((m) => `${m.name} (${m.id})`).join(", ")}. A declared page with no capture is not a page that passed — it is a page nobody looked at.`,
    );
  }
  return { ok: issues.length === 0, issues, missing, declared: declared.length, captured: captured.size };
}

/** Numeric-segment order, so 2.1 comes before 10.1. */
function byCriterionId(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** One criterion a project declares it cannot decide, and why. */
export interface UndecidedAllowance {
  criteriaId: string;
  reason: string;
  recordedBy?: string;
  date?: string;
}

export interface UndecidedFile {
  tool?: string;
  kind?: string;
  standard?: string;
  entries: UndecidedAllowance[];
}

export interface DecidedResult {
  ok: boolean;
  issues: string[];
  /** Criteria still « to assess » and NOT covered by an allowance. */
  undecided: string[];
  /** Criteria still « to assess » but declared, with their stated reason. */
  allowed: UndecidedAllowance[];
  total: number;
  /** Per page, the criteria still « to assess » there and not declared. PRESENT — possibly
   *  empty — whenever the caller asked for the page dimension, absent when it did not: `[]`
   *  says the pages were checked and nothing is open, `undefined` says nobody looked, and a
   *  reader of this result must be able to tell those apart. A criterion can be settled for
   *  the RUN and open on a page — that is the normal shape of a per-page norm, and it is
   *  exactly what a page-by-page deliverable is judged on. */
  pages?: { id: string; name: string; undecided: string[] }[];
  /** WHO SETTLED THE STANDARD, this run — the answer to « did all 106 actually run? ».
   *
   *  The question has been asked by hand every time, by counting ledger entries against a
   *  worklist, and the hand count answers the wrong thing: a criterion the static engine
   *  decided never appears in either. The split says it directly, and it is the number worth
   *  watching between runs — every criterion that moves from `agent` to `engine` or `scan` is
   *  one the pass no longer pays a model to read. */
  provenance: { total: number; engine: number; scan: number; agent: number; human: number; declared: number; undecided: number };
}

export function isUndecidedFile(v: unknown): v is UndecidedFile {
  return !!v && typeof v === "object" && Array.isArray((v as UndecidedFile).entries);
}

/** Every criterion of `standard` that carries no verdict, minus the ones declared. */
export function checkDecided(
  audit: AuditResult,
  standard: StandardId = CORE,
  lang: Lang = "en",
  opts: { allow?: UndecidedFile; pages?: boolean; allowStale?: boolean } = {},
): DecidedResult {
  const fr = lang === "fr";
  // Subject absence is evidence for adjudicating a judgment criterion, not a verdict: the final
  // projection keeps that shape open, and so does this count of the residual work.
  const rows = finalVerdicts(audit, standard);
  const issues: string[] = [];

  const declared = new Map<string, UndecidedAllowance>();
  for (const e of opts.allow?.entries ?? []) {
    if (!e.criteriaId) continue;
    if (!e.reason?.trim()) {
      issues.push(
        fr
          ? `Critère ${e.criteriaId} déclaré indécidable sans motif — un critère laissé ouvert doit dire pourquoi, sinon la déclaration ne vaut rien.`
          : `Criterion ${e.criteriaId} is declared undecidable with no reason — an open criterion must say why, or the declaration means nothing.`,
      );
      continue;
    }
    declared.set(e.criteriaId, e);
  }
  // THE PAGE DIMENSION — a different question, and the one a per-page norm is judged on.
  //
  // The run-wide grid can be complete while a page's is not: a criterion non-conforming
  // somewhere is settled FOR THE RUN, and on a page the failure did not fire on it may still be
  // nobody's verdict. A deliverable that publishes one sheet per page is only complete when
  // every sheet is, so a gate that stops at the run's own grid passes green over exactly the
  // gap the deliverable is about. Measured on egapro: 104/106 decided for the run, 8 to 11 open
  // on each of the 37 pages.
  //
  // Off by default: it is a stricter question, it needs pages in scope, and a project that
  // audits code only has nothing to answer.
  //
  // Computed HERE, before the staleness check below, because the two interact: a criterion open
  // only on a page is not open for the run, and a declaration covering it would otherwise be
  // reported as a stale exception for the thing it is actively excusing.
  const perPage = opts.pages ? openPerPage(audit, standard, lang) : [];

  // A declaration that no longer matches an open criterion is stale, and a stale allowance is
  // how an exception list quietly outlives the thing it excused.
  const open = new Set(rows.filter((r) => r.status === "manual").map((r) => r.id));
  const openAnywhere = new Set([...open, ...perPage.flatMap((p) => p.undecided)]);
  for (const id of declared.keys()) {
    if (!openAnywhere.has(id)) {
      // A paid refresh is allowed to improve on yesterday's explicit residual: the new verdict
      // wins and the obsolete declaration is ignored for this run. The default stays strict so
      // a deterministic gate still forces the repository to clean exceptions that outlived
      // their subject. A caller enables this only while an adjudicator is active.
      if (opts.allowStale) continue;
      issues.push(
        fr
          ? `Critère ${id} déclaré indécidable, mais il porte désormais un verdict — retirez-le de la liste.`
          : `Criterion ${id} is declared undecidable but now carries a verdict — remove it from the list.`,
      );
    }
  }

  // Sorted the way a criterion id reads, not the way a string does: lexicographic order puts
  // 10.1 before 2.1, and this list is meant to be worked through.
  const undecided = [...open].filter((id) => !declared.has(id)).sort(byCriterionId);
  const allowed = [...open].filter((id) => declared.has(id)).map((id) => declared.get(id)!);
  if (undecided.length) {
    issues.push(
      fr
        ? `${undecided.length}/${rows.length} critère(s) encore « à évaluer » : ${undecided.join(", ")}.`
        : `${undecided.length}/${rows.length} criterion(ia) still to assess: ${undecided.join(", ")}.`,
    );
  }

  // The declared exceptions apply per page too: an allowance a reader signed off once should
  // not have to be signed off again for every route it shows up on.
  const pages = opts.pages
    ? perPage.map((p) => ({ ...p, undecided: p.undecided.filter((id) => !declared.has(id)) })).filter((p) => p.undecided.length)
    : undefined;
  // ONE LINE FOR WHAT IS OPEN EVERYWHERE. Under a per-page norm the usual shape is a criterion
  // the engine cannot decide anywhere, so the naive rendering is thirty-seven identical lines
  // saying « 11.9, 12.3 » — a wall that hides the one page with a problem of its own. What is
  // open on every page is stated once; what is specific to a page is stated on that page.
  const pageCount = pages?.length ?? 0;
  const everywhere = pageCount && pages ? pages[0]!.undecided.filter((id) => pages.every((p) => p.undecided.includes(id))) : [];
  if (everywhere.length) {
    issues.push(
      fr
        ? `Sur les ${pageCount} page(s) concernée(s) : ${everywhere.length} critère(s) encore « à évaluer » — ${everywhere.join(", ")}.`
        : `On all ${pageCount} affected page(s): ${everywhere.length} criterion(ia) still to assess — ${everywhere.join(", ")}.`,
    );
  }
  for (const p of pages ?? []) {
    const own = p.undecided.filter((id) => !everywhere.includes(id));
    if (!own.length) continue;
    issues.push(
      fr
        ? `Page « ${p.name} » : ${own.length} critère(s) encore « à évaluer » — ${own.join(", ")}.`
        : `Page “${p.name}”: ${own.length} criterion(ia) still to assess — ${own.join(", ")}.`,
    );
  }
  // A criterion is counted exactly once, and `manual` wins over its provenance: a still-open
  // criterion recorded as agent-decided (the shape a refused verdict leaves behind) is open,
  // not adjudicated, and counting it under `agent` would be the laundering the gate refuses.
  const settled = rows.filter((r) => r.status !== "manual").map((r) => answeredBy(r) ?? "engine");
  const n = (by: DecidedBy): number => settled.filter((x) => x === by).length;
  const provenance = {
    total: rows.length,
    engine: n("engine"),
    scan: n("scan"),
    agent: n("agent"),
    human: n("human"),
    declared: allowed.length,
    undecided: undecided.length,
  };
  return { ok: issues.length === 0, issues, undecided, allowed, total: rows.length, provenance, ...(pages ? { pages } : {}) };
}

export interface RenderedCoverage {
  ok: boolean;
  issues: string[];
  /** Rendering criteria still « to assess » that nothing in this run could have measured. */
  open: string[];
  /** Rendering criteria still open but declared, with their stated reason. */
  allowed: UndecidedAllowance[];
  /** Pages whose real DOM this audit read. Zero is what makes the gate fire. */
  pagesAudited: number;
}

/** THE INSTRUMENT GATE — were the criteria that need a browser given one?
 *
 *  `--require-decided` asks whether every criterion carries a verdict; `--require-sample` asks
 *  whether the run looked at every page it declares. This asks the question underneath both,
 *  and it is the one that went unasked. Measured on the 2026-08-20 RGAA cascade — three passes,
 *  311 turns, $24.90 — seven criteria came back `needs-rendered-dom` and every one of them was
 *  RIGHT: the workflow audited sources only and no page was ever snapshotted. The job was
 *  green, the report said « à évaluer », and nothing anywhere said *because nobody rendered
 *  anything* — so two further passes were bought to rediscover it.
 *
 *  It asks about the INSTRUMENT, never about the answer. A run that rendered a page and still
 *  could not settle 1.4.5 passes: that is the honest residual this whole tool exists to
 *  preserve, and failing on it would push a project to manufacture a verdict. What fails is
 *  a rendering criterion left open by a run where the tier never ran at all.
 *
 *  `scope.pagesAudited === undefined` is UNKNOWN, not none — an audit written before that
 *  field existed cannot answer, and a gate that fails on "unknown" is one that gets turned
 *  off on the next run. */
export function checkRendered(audit: AuditResult, standard: StandardId = CORE, lang: Lang = "en", opts: { allow?: UndecidedFile } = {}): RenderedCoverage {
  const fr = lang === "fr";
  const issues: string[] = [];

  const declared = new Map<string, UndecidedAllowance>();
  for (const e of opts.allow?.entries ?? []) {
    if (!e.criteriaId) continue;
    if (!e.reason?.trim()) {
      issues.push(
        fr
          ? `Critère ${e.criteriaId} déclaré indécidable sans motif — un critère laissé ouvert doit dire pourquoi.`
          : `Criterion ${e.criteriaId} is declared undecidable with no reason — an open criterion must say why.`,
      );
      continue;
    }
    declared.set(e.criteriaId, e);
  }

  const audited = audit.scope.pagesAudited;
  const pagesAudited = audited?.length ?? 0;
  const unknown = audited === undefined && (audit.scope.pages ?? []).length > 0;
  if (pagesAudited > 0 || unknown) {
    return { ok: issues.length === 0, issues, open: [], allowed: [], pagesAudited };
  }

  const rendering = renderingCriteriaOpen(audit, standard);
  const open = rendering.filter((id) => !declared.has(id)).sort(byCriterionId);
  const allowed = rendering.filter((id) => declared.has(id)).map((id) => declared.get(id)!);
  if (open.length) {
    issues.push(
      fr
        ? `${open.length} critère(s) exigent une page rendue et aucune page n'a été instantanée : ${open.join(", ")}. Lancez \`ultra11y scan <url> --merge <audit.json>\` (ou \`scan --sample\`) avant d'adjuger — la mesure en ferme la plupart sans modèle.`
        : `${open.length} criterion(ia) need a rendered page and no page was snapshotted: ${open.join(", ")}. Run \`ultra11y scan <url> --merge <audit.json>\` (or \`scan --sample\`) before adjudicating — the measurement closes most of them with no model in the loop.`,
    );
  }
  return { ok: issues.length === 0, issues, open, allowed, pagesAudited };
}

/** The active standard's still-undecided criteria whose WCAG class is `needs-rendering`.
 *
 *  A pack criterion inherits the WORST class among the success criteria it maps to — the same
 *  fold `buildAdjudicationWorklist` applies — because a criterion needing a rendered DOM for
 *  any one of them needs one, full stop. */
function renderingCriteriaOpen(audit: AuditResult, standard: StandardId): string[] {
  return finalVerdicts(audit, standard)
    .filter((v) => v.status === "manual" && v.scs.some((sc) => automatability(sc) === "needs-rendering"))
    .map((v) => v.id);
}

/** Every page in scope, with the criteria still « to assess » on it — BEFORE any allowance is
 *  applied, because the staleness check needs to know what is open regardless of what is
 *  excused. Empty when nothing was snapshotted: a repository that audits code only has no page
 *  dimension to answer for, and inventing one would fail a gate over an absence. */
function openPerPage(audit: AuditResult, standard: StandardId, lang: Lang): { id: string; name: string; undecided: string[] }[] {
  const scope = pagesOf(audit);
  if (!scope.length) return [];
  attributePages(audit, scope);
  const out: { id: string; name: string; undecided: string[] }[] = [];
  for (const page of derivePages(audit, scope)) {
    const openHere = pageCriterionRows(audit, page, standard, lang)
      .filter((r) => r.status === "manual")
      .map((r) => r.id)
      .sort(byCriterionId);
    if (openHere.length) out.push({ id: page.id, name: page.name, undecided: openHere });
  }
  return out;
}
