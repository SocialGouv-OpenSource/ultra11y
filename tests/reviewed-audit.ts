// An audit a named person has reviewed (#271), for the tests of what a review gives and loses. The
// auditor is made up, the captures are synthetic, and the answers are a script's: what is tested is
// the record and the gate, never the judgement.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AdjudicationFile, type AdjudicationItem, applyAdjudication } from "../src/adjudicate.js";
import { recheckCollection } from "../src/collection.js";
import {
  type ApplyHumanReviewResult,
  type HumanReviewEntry,
  type HumanReviewOptions,
  applyHumanReview,
  buildHumanReview,
  refreshHumanReview,
} from "../src/human-review.js";
import { type FinalVerdict, finalVerdicts } from "../src/standards/index.js";
import type { AuditResult } from "../src/types.js";
import { CAPTURES, HOME, cleared, mixedAudit } from "./mixed-audit.js";
import { wholeCapture, writeSnapshot } from "./complete-capture.js";

export const AUDITOR_ONE = { name: "Auditor One", organisation: "Example Audits" };
/** No coding agent announced: what a person's own terminal looks like. */
export const TERMINAL = {};
export const BY_HAND = "Went through it by hand, page by page, with the keyboard and a screen reader.";

/** The scenario of the ticket: RGAA 1.1 non-conforming by the engine, 8.6 conforming by a model, 8.3
 *  by the engine, « not applicable » proposed for want of a table (5.1), and 8.2 left open. */
export function proposedAudit(): { root: string; audit: AuditResult } {
  const root = mkdtempSync(join(tmpdir(), "u11y-review-"));
  const base = mixedAudit(root, { closed: true, measured: true });
  // Scoped to the one criterion the model ruled: the others were not asked, and stay as they were.
  const adj: AdjudicationFile = {
    tool: "ultra11y",
    kind: "adjudication",
    schemaVersion: 2,
    standard: "rgaa",
    auditDate: base.date,
    scope: { criteria: ["8.6"] },
    items: [cleared(base, root, "8.6", CAPTURES)],
  };
  return { root, audit: applyAdjudication(base, adj, { cwd: root }).audit };
}

type Over = Partial<Omit<HumanReviewEntry, "revision">> & { revision?: Record<string, unknown> | null };
export type Script = (e: HumanReviewEntry, item: AdjudicationItem) => Over | undefined;

/** Every proposal confirmed, and every open criterion ruled conforming on what was seen by hand. The
 *  pages a non-conformity leaves open are settled too. */
export const answered: Script = (e, item) => {
  const seen = { justification: BY_HAND, complementaryEvidence: BY_HAND };
  const examined = item.evidence.slice(0, 1).map(({ file, line, selector, snippet }) => ({ file, line, selector, snippet }));
  if (e.proposal.status === "NC")
    return { decision: "confirmed", reason: "Reproduced on each page named.", pages: { contact: { verdict: "NA", ...seen, citations: [] } } };
  if (e.proposal.status === "manual" && !e.proposal.provisional)
    return { decision: "revised", reason: BY_HAND, examined, revision: { verdict: examined.length ? "C" : "NA", ...seen } };
  return { decision: "confirmed", reason: "Checked on each page and state." };
};

/** Only these criteria answered; the others stay blank. */
export const only =
  (answers: Record<string, Over>): Script =>
  (e) =>
    answers[e.criterion];

export function review(
  audit: AuditResult,
  root: string,
  script: Script,
  opts: Partial<HumanReviewOptions> & { date?: string; auditor?: { name: string; organisation: string }; env?: Record<string, string> } = {},
): ApplyHumanReviewResult {
  const { date = "2026-02-03", auditor = AUDITOR_ONE, env = TERMINAL, ...asked } = opts;
  const { file, built } = buildHumanReview(audit, { standard: "rgaa", cwd: root, ...asked });
  const items = new Map(built.items.map((it) => [it.criteriaId, it]));
  for (const e of file.entries) Object.assign(e, script(e, items.get(e.criterion)!));
  return applyHumanReview(audit, { ...structuredClone(file), auditor }, { cwd: root, date, env });
}

export const rowOf = (audit: AuditResult, id: string): FinalVerdict => finalVerdicts(audit, "rgaa").find((v) => v.id === id)!;

/** Write a page again, as a later run would: the same content unless told otherwise. */
export function recapture(root: string, id: string, dom = HOME): void {
  writeSnapshot(root, wholeCapture(id, dom, {}, { url: `https://example.test/${id}`, capturedAt: "2026-03-01T10:00:00.000Z" }));
}

/** What every command does before it reads an audit: hold it against the disk. */
export function reread(audit: AuditResult, root: string): AuditResult {
  const next = structuredClone(audit);
  next.scope.collection = recheckCollection(next, root);
  refreshHumanReview(next, root);
  return next;
}

export const firstLine = (root: string, page: string): string => readFileSync(join(root, ".ultra11y/pages", page, "dom.html"), "utf8").split("\n")[0]!;
