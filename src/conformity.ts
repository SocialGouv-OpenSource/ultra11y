// WHO MAY PUBLISH A CONFORMITY RATE OR LEVEL — the one place that decides it.
//
// A conformity rate is what a declaration of accessibility reproduces, and a declaration rests
// on an audit somebody answers for. So the rate exists only when the WHOLE grid — every
// criterion of the standard, over every page of the sample — was decided by named human
// auditors, the engine's own verdicts included. Anything less is a diagnosis: it has counts, a
// coverage and findings, and no percentage that could be read as conformity.
//
// A HUMAN REVIEW (src/human-overlay.ts, #271) is how somebody confirms what they did not write
// themselves. Only a decision of a complete validation that still rests on the same evidence
// counts: a quality review by sampling never does, however large the sample, nor does a decision
// whose evidence has changed since.
//
// Every surface (report, annex, HTML, per-page dossier, grid, PRD, local server, JSON, `check`)
// asks `conformityStatus`. None recomputes it, none falls back on the automatic pass rate, and
// none reads a status recorded in a JSON file: it is derived from the verdicts every time, so
// an audit written before provenance was recorded is never promoted.
import { auditorOf } from "./adjudicate.js";
import { outdatedPages, uncollectedPages } from "./collection.js";
import { humanAnswers } from "./human-overlay.js";
import { derivePages, pagesOf, samplePages } from "./pages.js";
import { pageCriterionRows } from "./pages-report.js";
import { conformanceRate, type Tally, tallyRows } from "./rates.js";
import { finalVerdicts, isCore, type StandardId } from "./standards/index.js";
import type { AuditResult, Auditor, DecidedBy, HumanMark, Lang, Status } from "./types.js";

/** Why no rate can be published:
 *  - `no-regulatory-rate`   the active standard defines none (the WCAG core);
 *  - `open-criteria`        criteria are still to assess;
 *  - `not-human-validated`  decided, but not all by a named human auditor;
 *  - `incomplete-scope`     the audit does not cover the whole sample, or has no page at all;
 *  - `stale-evidence`       the evidence of a sample page was edited, replaced or removed since it
 *                           was audited, so the verdicts no longer rest on what is there;
 *  - `nothing-applicable`   validated, and no criterion applies: an empty denominator. */
export type ConformityReason = "no-regulatory-rate" | "open-criteria" | "not-human-validated" | "incomplete-scope" | "stale-evidence" | "nothing-applicable";

export interface AvailableConformity {
  status: "available";
  validation: "validated";
  /** `validated ÷ applicable`, rounded like every published percentage. */
  pct: number;
  validated: number;
  applicable: number;
  na: number;
  /** What the rate covers. */
  scope: { criteria: number; pages: { id: string; name: string; url: string }[] };
  /** The audit's own date. */
  date: string;
  auditors: Auditor[];
}

export interface UnavailableConformity {
  status: "unavailable";
  validation: "validated" | "not-validated";
  reason: ConformityReason;
  /** Over the run-wide grid: criteria decided by a named human, still open, and in all. */
  humanDecided: number;
  open: number;
  total: number;
  /** Of the criteria not decided by a human: those a named auditor had decided on evidence that has
   *  changed since, and those only a quality review looked at. */
  outdated?: number;
  sampled?: number;
  /** The sample pages whose own grid is not complete, that the audit did not read, or whose
   *  evidence is stale. */
  pendingPages?: string[];
}

export type ConformityStatus = AvailableConformity | UnavailableConformity;

interface DecidedRow {
  status: Status;
  inapplicable?: boolean;
  decidedBy?: DecidedBy;
  auditor?: Auditor;
  human?: HumanMark;
}

/** The named human who decided a row, if one did. An unnamed « human » verdict is nobody's. */
function humanOf(row: DecidedRow): Auditor | undefined {
  return humanAnswers(row) ? (row.human?.auditor ?? auditorOf(row)) : undefined;
}

const isDecided = (row: DecidedRow): boolean => row.status === "C" || row.status === "NC";

/** Every criterion of this grid decided, and by a named human. */
export function isHumanGrid(rows: DecidedRow[]): boolean {
  return rows.length > 0 && rows.every((row) => isDecided(row) && humanOf(row) !== undefined);
}

/** The run-wide grid, as the report's own rows state it. */
function runRows(result: AuditResult, standard: StandardId): DecidedRow[] {
  return isCore(standard) ? result.criteria : finalVerdicts(result, standard);
}

/** The run-wide counts — what a diagnosis shows where a rate would mislead. */
export function runTally(result: AuditResult, standard: StandardId): Tally {
  return tallyRows(runRows(result, standard));
}

export function conformityStatus(result: AuditResult, standard: StandardId): ConformityStatus {
  const rows = runRows(result, standard);
  const open = rows.filter((row) => !isDecided(row)).length;
  const humanDecided = rows.filter((row) => isDecided(row) && humanOf(row)).length;
  const inState = (state: HumanMark["state"]): number => rows.filter((row) => row.human?.state === state).length;
  const unavailable = (reason: ConformityReason, pendingPages?: string[]): UnavailableConformity => ({
    status: "unavailable",
    validation: reason === "nothing-applicable" ? "validated" : "not-validated",
    reason,
    humanDecided,
    open,
    total: rows.length,
    ...(inState("outdated") ? { outdated: inState("outdated") } : {}),
    ...(inState("sampled") ? { sampled: inState("sampled") } : {}),
    ...(pendingPages?.length ? { pendingPages } : {}),
  });

  if (isCore(standard)) return unavailable("no-regulatory-rate");
  // The run-wide grid first: it settles almost every audit, without deriving a single page.
  if (open > 0) return unavailable("open-criteria");
  // A page of the required sample that nobody captured (src/collection.ts): no validation covers it.
  const absent = uncollectedPages(result);
  if (!absent.length && !isHumanGrid(rows)) return unavailable("not-human-validated");

  // THE REQUIRED SCOPE. The method rates a sample of pages, so a source-only audit has none; an
  // audit of a diff or of a truncated file list, and a page the browser could not record, leave
  // part of the sample unseen.
  const pages = samplePages(pagesOf(result));
  const unread = pages.filter((page) => page.basis !== "snapshot").map((page) => page.id);
  const missed = [...(result.scope.redirected ?? []).map((page) => page.id), ...absent];
  if (!pages.length || unread.length || missed.length || result.scope.diff || result.scope.truncated)
    return unavailable("incomplete-scope", [...new Set([...unread, ...missed])]);

  // THE EVIDENCE THE VERDICTS REST ON. A collection that was merely incomplete does not block: a
  // named human may have validated with complementary evidence. One that changed since does.
  const outdated = outdatedPages(result);
  const stale = pages.filter((page) => outdated.has(page.id)).map((page) => page.id);
  if (stale.length) return unavailable("stale-evidence", stale);

  // EACH PAGE'S OWN GRID. A criterion non-conforming on one page is settled for the run while
  // nobody has ruled on it on the others, and the per-page rates would rest on that silence.
  const auditors = new Map<string, Auditor>();
  const note = (list: DecidedRow[]) => {
    for (const row of list) {
      const who = humanOf(row);
      if (who) for (const a of row.human?.auditors ?? [who]) auditors.set(`${a.name}\0${a.organisation ?? ""}`, a);
    }
  };
  note(rows);
  const sampleIds = new Set(pages.map((page) => page.id));
  const grids = derivePages(result, pagesOf(result))
    .filter((page) => sampleIds.has(page.id))
    .map((page) => ({ id: page.id, rows: pageCriterionRows(result, page, standard, "en") }));
  const openPages = grids.filter((grid) => grid.rows.some((row) => !isDecided(row))).map((grid) => grid.id);
  if (openPages.length) return unavailable("open-criteria", openPages);
  const unvalidated = grids.filter((grid) => !isHumanGrid(grid.rows)).map((grid) => grid.id);
  if (unvalidated.length) return unavailable("not-human-validated", unvalidated);
  for (const grid of grids) note(grid.rows);

  const rate = conformanceRate(tallyRows(rows));
  if (rate.pct === null) return unavailable("nothing-applicable");
  return {
    status: "available",
    validation: "validated",
    pct: rate.pct,
    validated: rate.validated,
    applicable: rate.applicable,
    na: rate.na,
    scope: { criteria: rows.length, pages: pages.map(({ id, name, url }) => ({ id, name, url })) },
    date: result.date,
    auditors: [...auditors.values()],
  };
}

const L = {
  fr: {
    unavailable: "non validé — taux indisponible",
    noneApplicable: "validé, aucun critère applicable — taux indisponible",
    progress: (human: number, total: number, open: number) => `${human}/${total} critère(s) confirmé(s) par un auditeur nommé, ${open} à évaluer`,
    outdated: (n: number) => `${n} confirmation(s) humaine(s) à revalider, leur preuve a changé`,
    sampled: (n: number) => `${n} critère(s) vu(s) seulement par une revue de qualité sur échantillon`,
    scope: "périmètre incomplet",
    stale: (n: number) => `preuves modifiées, remplacées ou supprimées depuis l'audit sur ${n} page(s)`,
    pages: (n: number) => `${n} page(s) à compléter`,
    rate: (pct: number, v: number, a: number) => `${pct} % (${v} ÷ ${a})`,
    proof: (who: string, criteria: number, pages: number, date: string) =>
      `grille complète validée par ${who} ; ${criteria} critères sur ${pages} page(s) ; audit du ${date}`,
  },
  en: {
    unavailable: "not validated — rate unavailable",
    noneApplicable: "validated, no applicable criterion — rate unavailable",
    progress: (human: number, total: number, open: number) => `${human}/${total} criteria confirmed by a named auditor, ${open} to assess`,
    outdated: (n: number) => `${n} human confirmation(s) to validate again, their evidence changed`,
    sampled: (n: number) => `${n} criterion(ia) seen only by a quality review of a sample`,
    scope: "incomplete scope",
    stale: (n: number) => `evidence edited, replaced or removed since the audit on ${n} page(s)`,
    pages: (n: number) => `${n} page(s) to complete`,
    rate: (pct: number, v: number, a: number) => `${pct}% (${v} ÷ ${a})`,
    proof: (who: string, criteria: number, pages: number, date: string) =>
      `complete grid validated by ${who}; ${criteria} criteria over ${pages} page(s); audit of ${date}`,
  },
} as const;

/** « non validé — taux indisponible », the words every surface prints in place of a rate. */
export function unavailableLabel(c: UnavailableConformity, lang: Lang): string {
  return c.reason === "nothing-applicable" ? L[lang].noneApplicable : L[lang].unavailable;
}

/** What is missing before a rate may be published, as counts. */
export function unavailableReason(c: UnavailableConformity, lang: Lang): string {
  const s = L[lang];
  return [
    s.progress(c.humanDecided, c.total, c.open),
    c.outdated ? s.outdated(c.outdated) : "",
    c.sampled ? s.sampled(c.sampled) : "",
    c.reason === "incomplete-scope" ? s.scope : "",
    c.pendingPages?.length ? (c.reason === "stale-evidence" ? s.stale : s.pages)(c.pendingPages.length) : "",
  ]
    .filter(Boolean)
    .join(" ; ");
}

/** The rate with its operands, or the words that replace it. One line, for any surface. */
export function conformityText(c: ConformityStatus, lang: Lang): string {
  return c.status === "available" ? L[lang].rate(c.pct, c.validated, c.applicable) : unavailableLabel(c, lang);
}

/** The sentence that stands above a table of counts or of rates: who validated the grid, or that
 *  nobody did and what is missing. */
export function conformityNotice(c: ConformityStatus, lang: Lang): string {
  return c.status === "available" ? conformityProof(c, lang) : `${unavailableLabel(c, lang)} (${unavailableReason(c, lang)})`;
}

/** Who validated what, and when: published beside every available rate. */
export function conformityProof(c: AvailableConformity, lang: Lang): string {
  const who = c.auditors.map((a) => (a.organisation ? `${a.name} (${a.organisation})` : a.name)).join(", ");
  return L[lang].proof(who, c.scope.criteria, c.scope.pages.length, c.date);
}
