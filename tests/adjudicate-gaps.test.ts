// Three holes the second reading (#278) could not be built over: a C beside a declared state nobody
// captured, a site-wide failure that could not be entered, and a first draft lost on the next fold.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AdjudicationItem, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { checkReport } from "../src/check.js";
import { entriesFrom, emptyLedger, mergeLedger, replayLedger } from "../src/ledger.js";
import { derivePages, pageView, pagesOf } from "../src/pages.js";
import { renderPackReport } from "../src/report.js";
import { finalVerdicts, loadPack } from "../src/standards/index.js";
import { testRecord } from "../src/test-record.js";
import type { AuditResult } from "../src/types.js";
import { CAPTURES, CLICKED, CLOSED, OPENED, cleared, fold, mixedAudit } from "./mixed-audit.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u-gaps-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});
const status = (audit: AuditResult, id: string) => finalVerdicts(audit, "rgaa").find((v) => v.id === id)!;

describe("a C while a declared state was never captured", () => {
  it("is refused, and names the state", () => {
    const audit = mixedAudit(root, { measured: true });
    const r = fold(audit, root, cleared(audit, root, "8.6", ["accueil", "contact", OPENED, CLICKED]));
    expect(r.ok).toBe(false);
    expect(status(r.audit, "8.6")).toMatchObject({ status: "manual" });
    expect(r.refusals).toEqual(expect.arrayContaining([expect.objectContaining({ criterion: "8.6", cause: "absent", page: CLOSED, state: "menu#2" })]));
  });

  it("stands once the state is captured", () => {
    const audit = mixedAudit(root, { measured: true, closed: true });
    expect(status(fold(audit, root, cleared(audit, root, "8.6", CAPTURES)).audit, "8.6").status).toBe("C");
  });

  it("keeps a failure: one is enough, whatever was not captured", () => {
    const audit = mixedAudit(root, { measured: true });
    const item = cleared(audit, root, "8.6", ["contact"]);
    const [{ tests: _tests, ...at }] = item.citations as [NonNullable<AdjudicationItem["citations"]>[number] & object];
    const finding = { ...(at as { file: string; line: number; selector: string; snippet: string }), message: "The title says nothing.", normativeRef: "8.6.1" };
    const r = fold(audit, root, { ...item, verdict: "NC", citations: [], findings: [finding] });
    expect(status(r.audit, "8.6").status).toBe("NC");
  });
});

describe("a failure with nothing to point at", () => {
  const WHY = "No site map, no search and no menu exist on any page.";
  const missing = (audit: AuditResult, over: Partial<AdjudicationItem> = {}, pages = CAPTURES): AdjudicationItem =>
    cleared(audit, root, "12.1", pages, { verdict: "NC", siteWide: "12.1.1", justification: WHY, findings: [], ...over });

  it("is recorded with its test, its reason and where it was looked for", () => {
    const audit = mixedAudit(root, { closed: true, measured: true });
    const r = fold(audit, root, missing(audit));
    expect(r.issues).toEqual([]);
    expect(status(r.audit, "12.1")).toMatchObject({ status: "NC", occurrences: [], justification: WHY });
    expect(r.audit.packAdjudication!.criteria.find((c) => c.id === "12.1")).toMatchObject({ siteWide: "12.1.1", citations: expect.any(Array) });
    for (const p of derivePages(r.audit, pagesOf(r.audit)))
      expect(finalVerdicts(pageView(r.audit, p), "rgaa", p.id).find((v) => v.id === "12.1")!.status, p.id).toBe("NC");

    const md = renderPackReport(r.audit, loadPack("rgaa"), "fr");
    expect(md).toContain(WHY);
    expect(checkReport(md, "rgaa", "fr", { audit: r.audit }).issues).toEqual([]);
  });

  it("is replayed from the ledger", () => {
    const audit = mixedAudit(root, { closed: true, measured: true });
    const items = [missing(audit)];
    const adj = { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: audit.date, items } as never;
    const ledger = mergeLedger(emptyLedger("rgaa"), "rgaa", entriesFrom(adj, new Set(["12.1"]), audit.date, root));
    const again = fold(audit, root, ...replayLedger(audit, ledger, { cwd: root, standard: "rgaa" }).adj.items);
    expect(status(again.audit, "12.1")).toMatchObject({ status: "NC", justification: WHY });
  });

  it.each([
    ["another criterion's test", { siteWide: "12.2.1" }],
    ["no reason", { justification: "" }],
    ["nowhere it was looked for", { citations: [] }],
  ] as [string, Partial<AdjudicationItem>][])("is refused with %s", (_name, over) => {
    const audit = mixedAudit(root, { closed: true, measured: true });
    const r = fold(audit, root, missing(audit, over));
    expect(r.rejectedCriteria).toEqual(["12.1"]);
    expect(status(r.audit, "12.1").status).toBe("manual");
  });

  it("is refused while a page or a state it speaks of was not captured", () => {
    const audit = mixedAudit(root, { measured: true });
    const r = fold(audit, root, missing(audit, {}, ["accueil", "contact", OPENED, CLICKED]));
    expect(status(r.audit, "12.1").status).toBe("manual");
  });

  it("is still refused without either a finding or a test", () => {
    const audit = mixedAudit(root, { closed: true, measured: true });
    expect(fold(audit, root, missing(audit, { siteWide: undefined })).rejectedCriteria).toEqual(["12.1"]);
  });
});

describe("the first draft, after another one", () => {
  const abstain = (audit: AuditResult, justification: string): AdjudicationItem => ({
    ...buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root }).find((i) => i.criteriaId === "8.6")!,
    verdict: "manual",
    reason: "undecidable",
    justification,
  });

  it("stays on record, with the words it was given in", () => {
    const audit = mixedAudit(root, { closed: true, measured: true });
    const first = fold(audit, root, abstain(audit, "The titles are truncated on screen.")).audit;
    expect(status(first, "8.6").justification).toBe("The titles are truncated on screen.");
    const second = fold(first, root, cleared(first, root, "8.6", CAPTURES)).audit;
    const rec = second.packAdjudication!.criteria.find((c) => c.id === "8.6")!;
    expect(rec).toMatchObject({ status: "C", earlier: [{ status: "manual", outcome: "superseded", justification: "The titles are truncated on screen." }] });
    expect(testRecord(second, "rgaa").criteria.find((c) => c.id === "8.6")).toMatchObject({
      firstVerdict: { status: "manual", by: "agent" },
      verdict: { status: "C" },
    });
  });

  it("is the one the gate refused, when it was", () => {
    const audit = mixedAudit(root, { measured: true });
    const refused = fold(audit, root, cleared(audit, root, "8.6", ["accueil", "contact", OPENED, CLICKED])).audit;
    expect(status(refused, "8.6").status).toBe("manual");
    const then = fold(refused, root, abstain(refused, "Not settled.")).audit;
    expect(testRecord(then, "rgaa").criteria.find((c) => c.id === "8.6")).toMatchObject({
      firstVerdict: { status: "C", by: "agent" },
      verdict: { status: "manual" },
    });
  });
});
