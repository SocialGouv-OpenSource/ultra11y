import type { Absence, Reference, Review, TruthStatus } from "./reference-corpus.mjs";

export interface ForbiddenVerdict {
  criterion: string;
  status: "C" | "NC" | "NA";
  why: string;
  /** The one test ruled out, when the verdict is the one expected under another test. */
  test?: string;
  /** Where the mistake would land, when it is not on the subject itself. */
  selector?: string;
}
/** What became of the mistake an entry forbids. */
export interface Correction {
  /** The pull request that corrected it, and a test of the suite that holds the correction. */
  fix?: { by: string; test: { file: string; name: string } };
  /** Why no correction is named: `control: …` a counter-example nobody saw go wrong, `held: …` a defect
   *  the engine never lost, `open: …` a gap nothing has closed. */
  noFix?: string;
}
export interface Trap extends Correction {
  id: string;
  criterion: string;
  test: string;
  /** Other tests of the criterion the same defect fails, explained by `why`. */
  alsoTests?: string[];
  why?: string;
  /** The case of the mini-site it indexes, as `<variant>/<id>`. */
  ref?: string;
  states?: string[];
  /** Captures it is asserted on: `<variant>/<state>`, `cases/<page>` or a state of CASE_STATES. */
  scopes: string[];
  subject?: { selector: string; count: number };
  /** How many of the subjects carry the defect, when not all of them do. */
  atLeast?: number;
  absence?: Absence;
  /** No other subject of the criterion on these pages: the criterion has the status of the case. */
  alone?: boolean;
  /** What the evidence has to say for the defect to be seen, beyond showing its subject. */
  needs?: string;
  status: TruthStatus;
  reason: string;
  missing?: string;
  evidence: string[];
  forbids: ForbiddenVerdict[];
  counter: string;
  tickets: string[];
  review: Review;
  broken?: string;
}
/** A trap of the engine or of the judgement chain, not of a page. */
export interface ChainTrap extends Correction {
  id: string;
  topic: string;
  tickets: string[];
  forbidden: string;
  expected: string;
  reason: string;
  counter: string;
}
/** An error that was corrected and that no case can hold. */
export interface UncasedError {
  /** The pull request that corrected it. */
  by: string;
  error: string;
  why: string;
  test: { file: string; name: string };
}
export interface Catalogue {
  v: 1;
  standard: { key: string; version: string };
  review: Review;
  /** Criteria without a conforming or not applicable control, and why. */
  limits: Record<string, string>;
  /** Criteria the engine has to report by itself. */
  mandatory: string[];
  traps: Trap[];
  chain: ChainTrap[];
  withoutCase: UncasedError[];
}
export interface Anchor {
  line: number;
  selector?: string;
  snippet?: string;
  note?: string;
}
export interface ObservedCriterion {
  status: "C" | "NC" | "NA" | "manual";
  findings: (Anchor & { message: string; tests?: string[] })[];
  /** The evidence handed to the judge, when the output leaves the criterion open. */
  shown?: Anchor[];
}
export type Observation = Record<string, ObservedCriterion>;
export type Outcome =
  | "defect-found"
  | "clean"
  | "undeterminable"
  | "defect-missed"
  | "left-open"
  | "evidence-missing"
  | "unjustified-nc"
  | "wrong-attribution"
  | "double-charge"
  | "counted-twice"
  | "wrong-status";
export interface TrapResult {
  /** Absent on a non-conformity that no known defect explains. */
  trap?: string;
  scope: string;
  criterion: string;
  expected: TruthStatus | null;
  observed: string;
  outcome: Outcome;
  detail?: string;
  /** `defect-missed` only: some of its occurrences are charged, not all. */
  inPart?: true;
}
export interface ReadingChange {
  trap: string;
  scope: string;
  from: Outcome;
  to: Outcome;
  change: "fixed" | "introduced" | "right" | "wrong";
}
interface DerivedCriterion {
  id: string;
  status: "C" | "NC" | "NA" | "manual";
  inapplicable?: boolean;
  findings: { ruleId: string; line: number; selectorHint: string; snippet: string; message: string; normativeRef?: string; advisory?: boolean }[];
}
interface WorklistItem {
  criteriaId: string;
  evidence: { line: number; selector: string; snippet: string; note?: string; alsoAt?: string[] }[];
  signals?: { line: number; selector?: string; snippet?: string }[];
}
/** The states of `cases/` a journey reaches, and their captures. */
export const CASE_STATES: Record<string, string>;
/** What is recorded of `cases/`, by the audit that reads it. */
export const CASE_UNITS: Record<"cases" | "cases-2", string[]>;
/** The ones captured as they load. */
export const CASE_PAGES: string[];
export const RIGHT: ReadonlySet<Outcome>;
export function scopeDir(ref: Reference, scope: string): string;
export function loadCatalogue(ref: Reference): Catalogue;
export function observe(
  derived: DerivedCriterion[],
  opts?: { worklist?: WorklistItem[]; criteria?: { id: string; automation?: { rules: { id: string; tests: string[] }[] } }[] },
): Observation;
export function evaluate(ref: Reference, catalogue: Catalogue, observed: Record<string, Observation>): Promise<TrapResult[]>;
export function compareReadings(first: TrapResult[], final: TrapResult[]): ReadingChange[];
export function catalogueIssues(
  ref: Reference,
  catalogue: Catalogue,
  tests: Record<string, string[]>,
  required: Record<string, string[]>,
): Promise<string[]>;
