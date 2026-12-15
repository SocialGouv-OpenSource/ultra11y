// One defect two instruments find is one defect with two proofs (#268).
import { describe, expect, it } from "vitest";
import { findingId } from "../src/baseline.js";
import { foldProofs, indexProofs, proofsText } from "../src/proofs.js";
import { mergeDynamic, mergeSnapshotAudit } from "../src/scan.js";
import { derivePackResults, finalVerdicts } from "../src/standards/index.js";
import type { AuditResult, DynamicFinding, DynamicResult, Finding } from "../src/types.js";
import { auditPages, FAULTY, FIXED } from "./carousel-recipe.js";

const F = (over: Partial<Finding>): Finding => ({
  ruleId: "button-empty-name",
  criteriaId: "4.1.2",
  file: "p.html",
  line: 5,
  col: 1,
  selectorHint: "button",
  severity: "majeur",
  message: "m",
  remediation: "r",
  snippet: "<button></button>",
  sourceStart: 100,
  sourceEnd: 117,
  ...over,
});
const AXE = F({ ruleId: "axe:button-name", line: 1, selectorHint: ".x", element: { line: 5, start: 100 }, sourceStart: undefined, sourceEnd: undefined });
const fold = (...fs: Finding[]) => foldProofs(fs, indexProofs(fs));
const seen = (fs: Finding[]) => fs.map((f) => [f.ruleId, f.proofs?.map((p) => p.ruleId)]);
const row = (audit: AuditResult, id: string) => derivePackResults(audit, "rgaa").find((r) => r.id === id)!;

describe("folding the proofs of one defect", () => {
  it("one element and one question: one defect, both instruments named", () => {
    const [only, ...rest] = fold(F({}), AXE);
    expect(rest).toEqual([]);
    expect(only!.ruleId).toBe("button-empty-name");
    expect(proofsText(only!, "en")).toBe("Also found by: axe-core, `button-name` (`.x`)");
    expect(proofsText(only!, "fr")).toBe("Aussi relevé par : axe-core, `button-name` (`.x`)");
  });

  it("a zone of an image map with no alternative is one defect too (#266)", () => {
    const area = F({ ruleId: "area-alt-missing", criteriaId: "1.1.1", selectorHint: "area", snippet: '<area href="/a">' });
    expect(seen(fold(area, { ...AXE, ruleId: "axe:area-alt", criteriaId: "1.1.1" }))).toEqual([["area-alt-missing", ["axe:area-alt"]]]);
  });

  it("is as severe as the more severe of the two", () => {
    expect(fold(F({}), { ...AXE, severity: "bloquant" })[0]!.severity).toBe("bloquant");
  });

  it("two questions about one element stay two defects", () => {
    expect(fold(F({ ruleId: "duplicate-id" }), AXE)).toHaveLength(2);
  });

  it("two elements stay two defects, and one that was not found again is never guessed", () => {
    expect(fold(F({}), { ...AXE, element: { line: 6, start: 160 } })).toHaveLength(2);
    expect(fold(F({}), { ...AXE, element: undefined })).toHaveLength(2);
  });

  it("a recommendation never hides a non-conformity", () => {
    const folded = fold(F({ advisory: true }), AXE);
    expect(folded.filter((f) => !f.advisory)).toHaveLength(1);
  });
});

describe("on recorded pages", () => {
  it("three unnamed dots found twice are three defects, and the grid keeps its verdicts", () => {
    const alone = auditPages({ home: FAULTY.home }).audit();
    const both = auditPages({ home: FAULTY.home }, { axe: true }).audit();
    const dots = (a: AuditResult) => row(a, "7.1").findings.filter((f) => f.snippet.includes('class="dot'));
    expect(seen(dots(both))).toEqual(Array(3).fill(["button-empty-name", ["axe:button-name"]]));
    expect(dots(both)).toHaveLength(dots(alone).length);
    expect(both.findings.filter((f) => f.ruleId === "axe:button-name")).toHaveLength(3); // the audit keeps what axe said
    const grid = (a: AuditResult) => finalVerdicts(a, "rgaa").map((v) => `${v.id} ${v.status}`);
    expect(grid(both)).toEqual(grid(alone));
  });

  it("a live scan and the snapshot it recorded do not count one observation twice", () => {
    const snap = auditPages({ home: FAULTY.home }, { axe: true }).audit();
    const base = auditPages(FIXED).audit();
    const live: DynamicFinding[] = snap.findings
      .filter((f) => f.ruleId === "axe:button-name")
      .map((f) => ({
        engine: "axe",
        axeRule: "button-name",
        criteriaId: f.criteriaId,
        selector: f.selectorHint,
        impact: "critical",
        message: f.message,
        snippet: f.snippet,
        page: "https://example.test/home",
      })) as unknown as DynamicFinding[];
    const merged = mergeDynamic(base, { target: "https://example.test/home", findings: live } as unknown as DynamicResult);
    const all = mergeSnapshotAudit(merged, snap);
    const ids = all.findings.map(findingId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(row(all, "7.1").findings.filter((f) => f.snippet.includes('class="dot')).length).toBe(3);
    expect(all.scope.components).toMatchObject(snap.scope.components!);
  });
});
