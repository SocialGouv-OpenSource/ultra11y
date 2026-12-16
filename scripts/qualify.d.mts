import type { Run, Truth } from "./judgment-eval.mjs";
import type { RunConfig, StageName } from "./judgment-run.mjs";

export type Group = "engine" | "pack" | "skill" | "harness" | "collectors" | "model" | "corpus" | "truth";
export const GROUPS: readonly Group[];
export type Groups = Record<Group, string>;
export interface Configuration {
  harness: string;
  model: string;
  /** Who serves the model, when it matters: the runs then have to name the same (--provider). */
  provider?: string;
  /** The other names the harness may report for that very model. */
  reportedAs?: string[];
}
/** What the engine does without a model: it has to be the same for a change to go without a campaign. */
export interface Trace {
  prompts: string;
  chain: string;
}
/** The reference recorded again in a browser: what it says otherwise than the frozen captures. */
export interface Replay {
  browser: string;
  captures: number;
  differences: string[];
}
/** Why some known mistakes are accepted: the ids are the names of the mistakes, given one by one. */
export interface Limit {
  ids: string[];
  reason: string;
}
/** Counts are written `n/d`. Mistakes are named as scripts/judgment-eval.mjs names them, with the
 *  number of passes that made them. */
export interface CampaignFacts {
  raw?: string;
  /** The configuration as it was declared when the campaign was recorded. */
  declared?: Configuration;
  config: Omit<RunConfig, "prompts"> & { prompts: Record<string, string> };
  heldTo: string;
  differences: string[];
  passes: {
    name: string;
    startedAt: string;
    sha256?: string;
    complete: boolean;
    /** Of a pass cut short: the C and NA without support its units already held. */
    unjustified?: string[];
    reading: { status: string; criteria: string; cells: string; findings: string; trial: string; gaps: string[] };
    stages: Record<StageName, Record<string, number>>;
  }[];
  mistakes: Record<string, number>;
  introducedByJudge: Record<string, number>;
  figures: Record<string, string[]>;
  /** Units left out, with the digest of the prompts they would receive. */
  omitted?: Record<string, string>;
  reference?: CampaignFacts;
}
interface Signed {
  date: string;
  by: string;
  reason: string;
}
export type Entry =
  | { kind: "statement"; date: string; reason: string }
  | (Signed & { kind: "campaign"; groups: Groups; trace: Trace; campaign: CampaignFacts })
  | (Signed & { kind: "no-campaign"; groups: Groups; trace: Trace; replay?: Replay })
  | (Signed & { kind: "limits"; groups: Groups; limits: Limit[] })
  | (Signed & { kind: "waiver"; groups: Groups });
export interface QualificationRecord {
  about: string;
  configuration: Configuration | null;
  entries: Entry[];
}
export type Rule = "passes" | "scope" | "second-reading" | "unjustified-c" | "unjustified-na" | "regression" | "judge-regression";
export const THRESHOLDS: Record<Rule, { text: string; waivable: boolean; curable: boolean }>;
export interface CampaignVerdict {
  blocking: { rule: Rule; list: string[] }[];
  notComparable: string[];
  comparison: { corrected: string[]; added: string[]; known: string[]; once: string[]; oftener: string[] } | null;
}
export interface Assessment {
  outcome: "not-required" | "required-passed" | "required-missing" | "failed" | "not-comparable";
  waived: boolean;
  ships: boolean;
  since: string | null;
  changed: Group[];
  dispensed?: Signed;
  waiver?: Signed;
  verdict?: CampaignVerdict;
  /** The known mistakes a released state lives with. */
  limits?: { explained: Record<string, string>; unexplained: string[] };
  answeredBy?: { provider: string; models: string[] };
  issues: string[];
}
export function readRecord(root?: string): QualificationRecord;
export function groupHashes(root?: string, record?: Pick<QualificationRecord, "configuration">): Promise<Groups>;
/** The code that produces evidence in a browser, and the sources it comes from. */
export function collectorsOf(root?: string): Promise<{ code: string; files: string[] }>;
/** `<capture> <file> <field>`, for all that two recordings say otherwise and that a second run repeats. */
export function captureDifferences(live: string, frozen: string, opts?: { files?: string[] }): string[];
/** `<file> <field>` that another font changes: compared on the machine of the recording only. */
export const FONT_BOUND: readonly string[];
export const DRIFT: readonly { since: string; why: string; what: string[] }[];
export function replayReference(): Promise<Replay>;
export function residualCredentials(command: string): string[];
export function traceOf(): Promise<Trace>;
export function campaignFacts(truth: Truth, runs: Run[], digests?: string[]): Promise<CampaignFacts>;
export function judgeCampaign(now: CampaignFacts, before?: CampaignFacts): CampaignVerdict;
export function assess(record: Pick<QualificationRecord, "entries">, groups: Groups): Assessment;
export function offlineIssues(root?: string): string[];
export function render(state: Assessment): string;
export function main(argv: string[], io?: { root?: string; env?: Record<string, string | undefined>; log?: (s: string) => void; error?: (s: string) => void; replay?: () => Promise<Replay> }): Promise<number>;
