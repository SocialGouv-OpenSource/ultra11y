import type { Reference } from "./reference-corpus.mjs";
import type { Observation } from "./trap-catalogue.mjs";
import type { TestRecordSummary } from "../src/test-record.js";
import type { SecondReading } from "../src/types.js";

export const NOT_EXPOSED: "not exposed";
export const NO_PRICE: string;
export const STAGES: readonly ["engine", "first-draft", "second-reading", "final"];
export type StageName = "engine" | "first-draft" | "second-reading" | "final";
export type Phase = "adjudicate" | "judge" | "verify-report";
export const PHASES: readonly Phase[];
/** Unit to golden page: part of the answer, never shown to a judge. */
export const GOLDEN: Record<string, string>;

export interface UnitCapture {
  from: string;
  page: string;
  /** How the truth calls it: `a/accueil`, `cases/page-2`, `town-1/page`. */
  scope: string;
  rename?: [string, string];
}
export interface GridCell {
  status: "C" | "NC" | "NA" | "manual";
  decidedBy?: string;
  justification?: string;
  /** Occurrences, recommendations excluded. */
  findings: number;
}
/** One stage of one unit: what `units/<unit>/<stage>.json` holds. */
export interface Stage {
  grid: Record<string, GridCell>;
  scopes: Record<string, Observation>;
  collection: { entries: { page: string; status: string; expected: string[]; present: string[]; reasons: { code: string; artefact?: string }[] }[] } | null;
  coverage: Record<string, { axe?: boolean; unmeasured?: string[]; unexplored?: string[] }> | null;
  /** The tests really carried out (src/test-record.ts). Not a verdict. */
  tests: TestRecordSummary | null;
}
/** What was decided on the first draft: `units/<unit>/judge.json`. */
export interface JudgeDecisions {
  kind: "ultra11y-judge-decisions";
  schemaVersion: 1;
  status: "present" | "absent";
  reason?: string;
  /** The record the engine keeps in the audit, as it is. */
  reading?: SecondReading;
  /** The page of each place the second reading names, null for the sources. */
  places?: Record<string, string | null>;
  /** The claims the second reading had not settled. */
  trial: { status: "absent"; reason: string } | { status: "present"; expected: number; judged: number; claims: { id: string; criterion: string; outcome: "upheld" | "withdrawn" | "not-judged"; note: string }[] };
}
export interface Fold {
  applied: number;
  stillManual: number;
  rejectedCriteria: string[];
  refusals: unknown[];
  issues: string[];
  notInWorklist: string[];
}
export interface Verdict extends Record<string, unknown> {
  criteriaId?: string;
  n?: number;
  verdict?: string;
}
/** An answer of the judge: an entry of the second reading, by its id. */
export interface JudgedEntry extends Record<string, unknown> {
  id: string;
  decisions: Record<string, unknown>[];
}
export interface UnitRun {
  engine?: Stage;
  "first-draft"?: Stage;
  "second-reading"?: Stage;
  final?: Stage;
  judge?: JudgeDecisions;
  decisions?: { adjudicate: Verdict[]; judge: JudgedEntry[]; "verify-report": Verdict[]; fold?: Fold };
}
export interface RunConfig {
  evidence: { revision: number; corpus: string; browser: string; units: Record<string, string> };
  engine: { version: string; sha256: string };
  standard: { key: string; version: string; sha256: string };
  skill: { sha256: string };
  runner: { sha256: string };
  prompts: Record<string, Record<string, string>>;
  phases: Phase[];
  order: string;
  harness: Harness;
  parameters: Record<string, string>;
}
export interface Harness {
  name: string;
  version: string;
  command: string[];
  model: string;
  /** Who serves the model, as declared with --provider. « not exposed » once a run is over otherwise. */
  provider?: string;
  /** How the answers came: in the envelope of `--output-format json`, or bare. */
  format?: string;
  reportedModels?: string[];
}
export interface BatchRecord {
  order: number;
  unit: string;
  phase: Phase;
  batch: string;
  items: string[];
  promptSha256: string;
  promptBytes: number;
  status: "answered" | "incomplete-answer" | "invalid-output" | "failed" | "not-run";
  reason?: string;
  durationMs?: number;
  models?: string[];
  format?: string;
  costUsd?: number | "not exposed";
  costBasis?: string;
  usage?: { input: number; output: number } | "not exposed";
}
export interface RunManifest {
  kind: "ultra11y-judgment-run";
  schemaVersion: 1;
  name: string;
  startedAt: string;
  complete: boolean;
  config: RunConfig;
  batches: BatchRecord[];
  /** What each phase handed over, by unit: the later ones rest on the answers to the first. */
  handed?: Record<string, Partial<Record<Phase, string>>>;
  costUsd: "not exposed" | { reported: number; calls: number; of: number };
  durationMs: number;
}
export interface Batch {
  id: string;
  phase: Phase;
  ids: string[];
  items: { criteriaId: string; id?: string; n?: number }[];
}
export type Judge = (call: { batch: Batch; prompt: string; root: string; env: Record<string, string> }) => { stdout: string; failure?: string; stderr?: string };
/** Answers a model gave once, kept as they were: tests/fixtures/judgment-benchmark/answers.json. */
export interface FrozenAnswers {
  metadata: {
    unit: string;
    model: string;
    reportedModels: string[];
    date: string;
    harness: string;
    prompts: Record<string, string>;
    /** Outputs that were not JSON, by batch: each was asked again, on the same prompt. */
    unreadable: Record<string, number>;
    measured: Basis;
  };
  answers: { adjudicate: Verdict[]; judge: JudgedEntry[]; "verify-report": (Verdict & { claim: string })[] };
}
export interface Basis {
  source: string;
  inputPerPromptByte: number;
  outputPerCall: number;
}
export interface Plan {
  evidence: string;
  prompts: Record<string, { sha256: string; bytes: number }>;
  /** One digest per phase: its prompts, and the contract and briefs they name, before any answer. */
  handed: Partial<Record<Phase, string>>;
}
export function unitsOf(ref: Reference): Record<string, UnitCapture[]>;
/** The unit each page or state is judged in. */
export function ownersOf(ref: Reference): Map<string, string>;
export function prepare(unit: UnitCapture[], root: string): string;
export function judgeEnv(env?: Record<string, string | undefined>): Record<string, string>;
export function leaks(ref: Reference, root: string, given?: { command?: string[]; env?: Record<string, string> }): string[];
export function scrub(text: string, root?: string, env?: Record<string, string | undefined>): string;
export function recordedCommand(command: string[], env?: Record<string, string | undefined>): string[];
export function readAnswer(stdout: string): {
  models: string[];
  format: "json envelope" | "bare answer";
  costUsd: number | "not exposed";
  costBasis?: string;
  usage: { input: number; output: number } | "not exposed";
  answers?: (Verdict | JudgedEntry)[];
};
export function harnessJudge(o: { command: string[]; timeoutMs: number }): (call: Pick<Parameters<Judge>[0], "prompt" | "root"> & { env: NodeJS.ProcessEnv }) => ReturnType<Judge>;
export function harnessJudge(o: { command: string[]; timeoutMs: number }): (call: Pick<Parameters<Judge>[0], "prompt" | "root"> & { env: NodeJS.ProcessEnv }) => ReturnType<Judge>;
export function replayJudge(frozen: Pick<FrozenAnswers, "answers">): Judge;
export function planRun(opts?: { ref?: Reference; units?: string[] }): Record<string, Plan>;
export function estimateCost(opts: {
  plans: Record<string, Pick<Plan, "prompts">>;
  passes: number;
  secondReading: boolean;
  prices?: { input: number; output: number };
  basis: Basis;
}): { calls: number; inputTokens: number; outputTokens: number; costUsd: number | null; basis: string[] };
export function runPass(opts: {
  ref?: Reference;
  out: string;
  name: string;
  plans: Record<string, Plan>;
  judge: Judge;
  harness: Harness;
  parameters?: Record<string, string>;
  secondReading?: boolean;
  maxCost?: number;
  assumedCost?: (usage: { input: number; output: number } | "not exposed") => number;
  env?: Record<string, string | undefined>;
  command?: string[];
  now?: () => Date;
}): RunManifest;
export function promptsOf(plan: Pick<Plan, "prompts" | "handed">): Record<string, string>;
export function digest(dir: string): string;
/** The answers of an open-weights model, frozen: no model is called to replay them. */
export const FROZEN: string;
export function configOf(opts: {
  ref: Reference;
  units: string[];
  plans: Record<string, Plan>;
  harness: Harness;
  parameters: Record<string, string>;
  secondReading: boolean;
}): RunConfig;
export function main(argv: string[], io?: { env?: Record<string, string | undefined>; log?: (s: string) => void; error?: (s: string) => void }): number;
