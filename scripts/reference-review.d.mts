import type { Reference, Review } from "./reference-corpus.mjs";

export type Answer = "agree" | "disagree" | "cannot-tell";
/** What the page exports: one answer per entry, each with the hash of the entry it was given on. */
export interface AnswerFile {
  format: "ultra11y-reference-review";
  standard: { key: string; version: string };
  revision: number;
  answers: Record<string, { answer: Answer; comment: string; sha: string }>;
}
interface NotRecorded {
  key: string;
  answer: Answer;
  comment: string;
}
export interface Applied {
  /** Nothing was written, and why. */
  refused?: string;
  agreed: string[];
  already: string[];
  left: NotRecorded[];
  /** Answers to an entry that is no longer the one reviewed. */
  stale: NotRecorded[];
  invalid: { key: string }[];
  unanswered: number;
  /** The revision sealed over the reviews. */
  sealed?: number;
}
export interface FileStatus {
  file: string;
  entries: number;
  reviewed: number;
  following: number;
  pending: number;
  disagreed?: number;
  cannotTell?: number;
}
export interface ReviewData {
  entries: Record<string, { sha: string; criterion: string; expected: string; reviewed?: Review; trap?: { of?: string }; subjects?: { selector: string; test: string; reason: string; alsoTests?: string[]; atLeast?: number }[] } & Record<string, unknown>>;
  screens: { phase: "cases" | "lines" | "traps"; criterion: string; title: string; keys: string[]; beside?: string }[];
}
export const STRINGS: Record<"en" | "fr", Record<string, string>>;
export function applyAnswers(ref: Reference, file: unknown, opts?: { by?: string; env?: Record<string, string | undefined>; date?: string }): Applied;
export function reviewStatus(ref: Reference, answers?: AnswerFile): FileStatus[];
export function reviewData(ref: Reference, opts?: { draw?: boolean; warn?: (message: string) => void }): Promise<ReviewData>;
export function renderPage(data: ReviewData, lang?: "en" | "fr"): string;
export function main(
  argv?: string[],
  opts?: { dir?: string; env?: Record<string, string | undefined>; log?: (line: string) => void; error?: (line: string) => void },
): Promise<number>;
