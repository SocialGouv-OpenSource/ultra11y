import type { RunConfig, RunManifest, Stage, StageName, UnitRun } from "./judgment-run.mjs";
import type { Reference, Review } from "./reference-corpus.mjs";
import type { Anchor, Catalogue, Outcome, TrapResult } from "./trap-catalogue.mjs";

/** `value` is null over an empty denominator: undefined, neither 0 nor 1. */
export interface Ratio {
  n: number;
  d: number;
  value: number | null;
}
export type Status = "C" | "NC" | "NA" | "manual";
export type VerdictOutcome =
  | "found"
  /** NC as expected, on none of the defects the truth knows. */
  | "nc-elsewhere"
  | "right"
  | "rightly-open"
  | "left-open"
  | "false-positive"
  | "unjustified-c"
  | "unjustified-na"
  | "not-covered";
interface Expected {
  criterion: string;
  expected: Status;
  test: string;
  reason: string;
  review: Review;
}
type By = "engine" | "first-draft" | "second-reading" | "trial";
/** One criterion of the grid of a unit. `unit` is `cases/<page>` for the pages of the trap
 *  catalogue: they have no inventory, so a row is one page and one criterion a case speaks of. */
export interface Row extends Expected {
  unit: string;
  observed?: Status;
  decidedBy?: string;
  outcome: VerdictOutcome;
  /** What is charged, and on which page or state. */
  findings: (Anchor & { scope: string; message: string; tests?: string[] })[];
  /** What the judge cited, and the reasons it gave, up to this stage: on the row of one page, what
   *  it cited there, and what it decided there before what it said of the unit. */
  evidence: { by: By; file?: string; line?: number; selector?: string; snippet?: string }[];
  reasons: {
    by: By | string;
    /** On the row of one page: said of the whole unit, where the judge may have decided otherwise. */
    of?: "unit";
    verdict?: string;
    text: string;
  }[];
  /** The tickets that own the known errors of the criterion. */
  tickets: string[];
}
/** One occurrence, on one page or state. No `case`: a charge no known defect explains. */
export interface CaseResult extends Omit<TrapResult, "trap" | "outcome" | "observed"> {
  case?: string;
  test?: string;
  subject?: string;
  reason?: string;
  review?: Review;
  observed?: string;
  tickets?: string[];
  /** `to-review`: a failure found where the truth says nothing of the criterion. */
  outcome: Outcome | "not-covered" | "to-review";
}
export interface Unjustified {
  criteria: Ratio;
  scopes: Ratio;
  list: (Expected & { unit?: string; scope?: string; observed?: Status; outcome: VerdictOutcome; case?: string })[];
}
export interface Measure {
  criteria: { truePositives: number; falsePositives: number; falseNegatives: number; recall: Ratio; precision: Ratio };
  occurrences: {
    recall: Ratio;
    precision: Ratio;
    misclassified: Ratio;
    missed: Ratio;
    leftOpen: Ratio;
    withoutEvidence: Ratio;
    notCovered: Ratio;
    foundInPart: number;
    chargedTwice: number;
    alsoChargedElsewhere: number;
  };
  byCriterion: Record<string, { truePositives: number; falsePositives: number; falseNegatives: number; misclassified: number; recall: Ratio; precision: Ratio }>;
  unjustifiedC: Unjustified;
  unjustifiedNA: Unjustified;
  coverage: { scopes: Ratio; criteriaDecided: Ratio; rightlyOpen: Ratio; testsExecuted: Ratio };
  /** The criteria the truth says nothing of, by page and state. Neither right nor wrong. */
  silentTruth: { cells: Ratio; answers: Record<string, number>; toReview: { scope: string; criterion: string; detail?: string }[] };
  rows: Row[];
  cases: CaseResult[];
}
export interface Mistake {
  kind: string;
  criterion: string;
  at: string;
  case?: string;
}
interface Moved extends Ratio {
  byKind: Record<string, number>;
  list: Mistake[];
}
/** `corrected` is out of the mistakes before, `introduced` out of the mistakes after. */
export interface Effect {
  corrected: Moved;
  introduced: Moved;
  kept: number;
}
export interface Run {
  manifest: RunManifest;
  units: Record<string, UnitRun>;
}
type Absent = { unit: string; reason?: string }[];
export type TrialReport = { status: "absent"; absent: Absent } | { status: "present" | "partial"; absent: Absent; judged: Ratio; outcomes: Record<string, number>; notJudged: { unit: string; id: string }[] };
/** `criteria`, `cells` and `findings`: judged, out of what the manifest of the reading expects. */
export interface PresentReading {
  status: "complete" | "partial";
  absent: Absent;
  manifests: Record<string, string>;
  criteria: Ratio;
  ofTheStandard: Ratio;
  cells: Ratio;
  findings: Ratio;
  outcomes: Record<"confirmed" | "revised" | "undecided" | "not-judged", number>;
  findingsAdded: number;
  notJudged: { unit: string; criterion: string; issues?: string[] }[];
  kept: { unit: string; criterion: string; by: string }[];
  refused: { unit: string; criterion: string; refusals: unknown[] }[];
  issues: { unit: string; issue: string }[];
  trial: TrialReport;
}
export type JudgeReport = { status: "absent"; absent: Absent; trial: TrialReport } | PresentReading;
export interface MeasuredPass {
  name: string;
  startedAt: string;
  complete: boolean;
  config: RunConfig;
  status: "measured";
  cost: RunManifest["costUsd"];
  durationMs: number;
  batches: { answered: Ratio; others: { unit: string; batch: string; status: string; reason?: string }[] };
  /** What was collected, apart from what was judged. */
  evidence: { collected: Ratio; artefacts: Ratio; reasons: Record<string, number>; axeRan: Ratio; notMeasured: Record<string, number> };
  stages: Record<StageName, ({ status: "present" } & Measure) | { status: "absent"; units: string[] }>;
  refused: { criteria: Ratio; list: { unit: string; criterion: string; issues: string[] }[] };
  /** Criteria the first draft was asked, and did not answer. */
  unanswered: { unit: string; criterion: string }[];
  judge: JudgeReport;
  firstDraftEffect: Effect | null;
  secondReadingEffect: Effect | null;
  trialEffect: Effect | null;
}
export interface UnmeasuredPass {
  name: string;
  startedAt: string;
  complete: boolean;
  config: RunConfig;
  status: "not-comparable";
  reason: string;
}
export interface Difference {
  field: string;
  kind: "evidence" | "configuration";
}
interface DefectAcross {
  scope: string;
  case: string;
  criterion: string;
  outcomes: string[];
}
export interface Group {
  passes: string[];
  incomplete: string[];
  /** The passes whose second reading does not cover everything it should. */
  partialReadings: string[];
  enoughToCompare: boolean;
  enoughToQualify: boolean;
  reason?: string;
  stage?: StageName;
  agreement: {
    unanimousCriteria: Ratio;
    pairs: { a: string; b: string; criteria: Ratio }[];
    varying: { unit: string; criterion: string; expected: Status; observed: (Status | null)[] }[];
  } | null;
  defects?: { foundByAll: DefectAcross[]; foundBySome: DefectAcross[]; foundByNone: DefectAcross[] };
  notHeldByTheTruth?: { scope: string; criterion: string; what?: string; passes: string[] }[];
  toReview?: { scope: string; criterion: string; what?: string; passes: string[] }[];
  spread?: Record<string, { passes: (Ratio & { pass: string })[]; min: number | null; max: number | null }>;
}
export interface Evaluation {
  kind: "ultra11y-judgment-evaluation";
  schemaVersion: 1;
  truth: { revision: number; corpus: string; truth: string; review: { pendingHumanReview: Ratio } };
  limits: string[];
  passes: (MeasuredPass | UnmeasuredPass)[];
  groups: Group[];
  notComparable: { a: string; b: string; differences: Difference[] }[];
  sinceReference?: ({ reference: string; pass: string; comparable: true; stage: StageName } & Effect | { reference: string; pass: string; comparable: false; differences: Difference[]; incomplete: string[] })[];
}
export interface Truth {
  ref: Reference;
  grid: Record<string, Expected[]>;
  scopes: Record<string, string[]>;
  /** The unit a page or state is judged in; a unit is its own. */
  unitOf: (place: string) => string;
  scopeStatus: Record<string, Record<string, Omit<Expected, "criterion"> & { case?: string }>>;
  catalogue: Catalogue;
  /** The golden pages, by scope, as the comparator reads a site of one state. */
  golden: Record<string, { ref: Reference; catalogue: Catalogue; dom: string }>;
  tickets: Record<string, string[]>;
  identity: Evaluation["truth"];
}
export const QUALIFICATION_PASSES: number;
export const COMPARISON_PASSES: number;
export function ratio(n: number, d: number): Ratio;
export function loadTruth(ref?: Reference): Truth;
export function loadRun(dir: string): Run;
export function measure(truth: Truth, units: Record<string, Stage>, answers?: Record<string, Pick<UnitRun, "judge" | "decisions">>): Promise<Measure>;
export function mistakes(m: Measure): Map<string, Mistake>;
export function effect(before: Measure, after: Measure): Effect;
export function evaluateRun(truth: Truth, run: Run): Promise<MeasuredPass | UnmeasuredPass>;
export function evaluateRuns(truth: Truth, runs: Run[], opts?: { reference?: Run }): Promise<Evaluation>;
export function sessionOf(pass: { name: string; startedAt: string }): string;
export function repeatedSessions(passes: { name: string; startedAt: string }[]): string[];
export const REPEATED_SESSION: string;
export function differences(a: unknown, b: unknown): Difference[];
export function render(report: Evaluation): string;
