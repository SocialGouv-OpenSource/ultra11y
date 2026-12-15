// HOW A RATE IS COMPUTED — the operands, the formula and the rounding, once.
//
// WHETHER one may be published is another question, answered by `conformityStatus`
// (src/conformity.ts) before anything here is printed. The global rate, each page's rate, the
// mean, the automatic pass rate and the pair `check` recomputes all come from this file: a second
// copy of the division is how a page, the report and its JSON came to disagree (#148, #156).
import type { DecidedBy, Status } from "./types.js";
import { isAdjudicated } from "./types.js";

/** Criteria per status. `na` is a SUBSET of `c`, never a fourth bucket: a criterion with no
 *  subject in scope reads as conforming (INAPPLICABLE_STATUS), so c + nc + manual is the criterion
 *  count and a reader adding all four would overshoot it. */
export interface Tally {
  c: number;
  nc: number;
  na: number;
  manual: number;
}

interface RatedRow {
  status: Status;
  inapplicable?: boolean;
}

/** The one count of a grid, whatever it is the grid of: the run, a theme, a page. */
export function tallyRows(rows: RatedRow[]): Tally {
  return {
    c: rows.filter((r) => r.status === "C").length,
    nc: rows.filter((r) => r.status === "NC").length,
    // NA within C, structurally: a row that carried `inapplicable` under another status (a
    // criterion that stayed open, say) must not be counted in both columns.
    na: rows.filter((r) => r.status === "C" && r.inapplicable).length,
    manual: rows.filter((r) => r.status === "manual").length,
  };
}

/** A rate and the operands a reader has to be able to check. */
export interface ConformanceRate {
  /** Rounded once, to the nearest whole per cent. NULL over an empty denominator and while a
   *  criterion is open: neither is 100 %, nor 0 %. Thresholds are read on the operands. */
  pct: number | null;
  /** Conforming criteria, the ones conforming for want of a subject taken out. */
  validated: number;
  nc: number;
  /** `validated + nc`: the denominator. */
  applicable: number;
  /** In neither term. */
  na: number;
  /** Still to assess: in neither term, and there is no rate while there are any. */
  open: number;
  /** Coverage, not a rate: the criteria with a verdict (NA included), of all. */
  decided: number;
  total: number;
}

const rounded = (ratio: number): number => Math.round(ratio * 100);

/** `validated ÷ applicable` as every document prints it; null when nothing is applicable. */
export function ratePct(validated: number, applicable: number): number | null {
  return applicable === 0 ? null : rounded(validated / applicable);
}

/** THE RGAA CONFORMITY RATE: validated ÷ applicable criteria, « critères validés ÷ critères
 *  applicables » — the formula a French declaration of accessibility reproduces. The same one for
 *  the sample and for a page; only the grid counted differs.
 *
 *  NA leaves BOTH terms, being counted inside `c`. An open criterion enters neither: counting it
 *  in the denominator weighed it exactly like a non-conformity (#156). */
export function conformanceRate(t: Tally): ConformanceRate {
  const validated = Math.max(0, t.c - t.na);
  const applicable = validated + t.nc;
  return {
    pct: t.manual > 0 ? null : ratePct(validated, applicable),
    validated,
    nc: t.nc,
    applicable,
    na: t.na,
    open: t.manual,
    decided: t.c + t.nc,
    total: t.c + t.nc + t.manual,
  };
}

/** The unweighted arithmetic mean of several rates, taken on the exact ratios and rounded once.
 *  A rate over nothing is no term of it; null when none is left. */
export function meanRatePct(rates: Pick<ConformanceRate, "validated" | "applicable">[]): number | null {
  const rated = rates.filter((r) => r.applicable > 0);
  return rated.length ? rounded(rated.reduce((n, r) => n + r.validated / r.applicable, 0) / rated.length) : null;
}

/** What the engine settled alone, as the operands of its pass rate: a conformity somebody ruled,
 *  agent or human, is not an automatic verification and is left out. A ruled non-conformity stays:
 *  it is evidenced, and lowering this figure is the safe direction. */
export function automaticRate(rows: (RatedRow & { decidedBy?: DecidedBy })[]): ConformanceRate {
  const own = rows.filter((r) => r.status === "NC" || (r.status === "C" && !isAdjudicated(r.decidedBy)));
  return conformanceRate(tallyRows(own));
}

/** `automaticPassRatePct`: the engine's own pass rate, a diagnosis that lives in the JSON and is
 *  never a conformity rate. Null when the engine validated or failed nothing applicable. */
export function automaticPassRate(rows: (RatedRow & { decidedBy?: DecidedBy })[]): number | null {
  return automaticRate(rows).pct;
}
