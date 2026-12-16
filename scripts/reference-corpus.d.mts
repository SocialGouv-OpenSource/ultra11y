export type TruthStatus = "C" | "NC" | "NA" | "undetermined";
export type Review = "pending-human-review" | { reviewedBy: string; date: string; revision: number };
/** Proof that something is absent: no captured state matches `selector`, no served file of the variant matches `pattern`. */
export interface Absence {
  selector?: string;
  pattern?: string;
}
export interface TruthCase {
  id: string;
  criterion: string;
  test: string;
  /** Every state the occurrence is asserted in. */
  states: string[];
  subject?: { selector: string; count: number };
  absence?: Absence;
  status: TruthStatus;
  reason: string;
  /** Artefacts of the capture that show it. */
  evidence: string[];
  /** Undetermined only: what would have to be collected to decide it. */
  missing?: string;
  review?: Review;
}
export interface InventoryRow {
  status: TruthStatus;
  test: string;
  reason: string;
  subject?: { state: string; selector: string };
  absence?: Absence;
  missing?: string;
  review?: Review;
}
export interface Truth {
  variant: string;
  standard: { key: string; version: string };
  review: Review;
  inventory: Record<string, InventoryRow>;
  cases: TruthCase[];
}
export interface ReferenceState {
  page: string;
  journey: string;
  step: number;
  /** Directory of the capture, under `rendered/<variant>/.ultra11y/pages/`. */
  capture: string;
  /** Selectors that all match once the state is really reached, on every variant. */
  expects: string[];
}
export interface Revision {
  revision: number;
  date: string;
  change: string;
  corpus: string;
  truth: string;
}
export interface ReferenceManifest {
  v: 1;
  standard: { key: string; version: string };
  variants: string[];
  states: Record<string, ReferenceState>;
  environment: { engine: string; browser: string; viewport: { width: number; height: number }; origin: string };
  /** sha256 of every frozen file, by path relative to tests/fixtures. */
  files: Record<string, string>;
  revisions: Revision[];
}
export interface Coverage {
  criteria: Record<string, { tickets: string[]; limit?: string }>;
  crossCutting: { topic: string; criterion?: string; limit?: string }[];
  limits: string[];
}
export interface Reference {
  dir: string;
  manifest: ReferenceManifest;
  truths: Truth[];
  coverage: Coverage;
}
/** One assertion: one occurrence, on one variant, page and state. */
export interface Assertion extends Omit<TruthCase, "states" | "review"> {
  variant: string;
  page: string;
  state: string;
  capture: string;
  review: Review;
}
export const REFERENCE_DIR: string;
export function loadReference(dir?: string): Reference;
export function assertions(ref: Reference): Assertion[];
export function hashCorpus(dir?: string): { files: Record<string, string>; corpus: string; truth: string };
export function integrityIssues(ref: Reference): string[];
/** Seal the manifest of a capture again, over the files its directory now holds. */
export function reseal(dir: string): void;
export function truthIssues(ref: Reference, tests: Record<string, string[]>): Promise<string[]>;
export function serveReference(port?: number, dir?: string): Promise<{ origin: string; close: () => Promise<void> }>;
