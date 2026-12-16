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
/** One subject of an expected NC of a golden page: `test` and `reason` are its own. */
export interface GoldenSubject {
  id: string;
  test: string;
  /** Other tests of the criterion the same defect fails. */
  alsoTests?: string[];
  selector: string;
  count: number;
  /** One defect that shows on any of its elements: how many have to be charged. */
  atLeast?: number;
  reason: string;
}
export interface GoldenRow {
  verdict: "C" | "NC" | "NA" | "manual";
  test: string;
  reason: string;
  /** Goes with NC, and only with it. */
  subjects?: GoldenSubject[];
  /** Goes with C, and only with it: the elements the verdict was read on. */
  subject?: { selector: string; count: number };
  /** What was looked for and is not on the page: required for NA, possible for C. */
  absence?: Absence;
  /** `manual` only: what would have to be collected to decide it. */
  missing?: string;
  review?: Review;
}
export interface GoldenPage {
  name: string;
  criteria: Record<string, GoldenRow>;
  capture: string;
  cases: (Omit<GoldenSubject, "selector" | "count"> & { criterion: string; status: GoldenRow["verdict"]; subject: { selector: string; count: number } })[];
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
  /** Every entry of the truth (`truthFiles`) and its hash, under the revision of its last change. */
  entries?: Record<string, Record<string, string>>;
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
export const GOLDEN_PAGES: string[];
export function goldenPage(ref: Pick<Reference, "dir">, name: string): GoldenPage;
export function assertions(ref: Reference): Assertion[];
export function hashCorpus(dir?: string): { files: Record<string, string>; corpus: string; truth: string };
export const PENDING: "pending-human-review";
/** One expected verdict to review: `a/case/<id>`, `a/criterion/<id>`, `conforme/criterion/<id>`, `trap/<id>`. */
export interface TruthEntry {
  key: string;
  file: string;
  /** As the file holds it. */
  row: Record<string, unknown> & { review?: Review };
  /** Hash of the entry without its review. */
  sha: string;
  /** The review the file holds for it, its own or that of the whole file. */
  recordedReview: Review;
  /** The entry changed after that review. */
  late: boolean;
  /** The review that holds. */
  review: Review;
  /** The cases an inventory line follows from. */
  follows?: string[];
}
export function truthFiles(ref: Pick<Reference, "dir" | "manifest">): { file: string; data: { review: Review }; entries: TruthEntry[] }[];
export function reviewsOf(ref: Pick<Reference, "dir" | "manifest">): Map<string, Review>;
export function entryRevisions(ref: Pick<Reference, "dir" | "manifest">, revision: number): Record<string, Record<string, string>>;
/** Seal what the reference now holds as a new revision: its number, or nothing when nothing moved. */
export function sealRevision(ref: Pick<Reference, "dir" | "manifest">, change: string): number | undefined;
export function integrityIssues(ref: Reference): string[];
/** Seal the manifest of a capture again, over the files its directory now holds. */
export function reseal(dir: string): void;
export function truthIssues(ref: Reference, tests: Record<string, string[]>): Promise<string[]>;
export function serveReference(port?: number, dir?: string): Promise<{ origin: string; close: () => Promise<void> }>;
