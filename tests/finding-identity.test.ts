// TWO FINDINGS ON ONE ELEMENT ARE TWO CLAIMS. The report, the trial, the pruning and the ledger name a
// finding by its id, never by the place it was seen at. Synthetic captures, no model, no browser.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AdjudicationFile, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { main } from "../src/cli.js";
import { entriesFrom, mergeLedger, pruneLedger } from "../src/ledger.js";
import { pruneRefuted } from "../src/refute.js";
import { renderPackReportDocuments } from "../src/report.js";
import { finalVerdicts, loadPack } from "../src/standards/index.js";
import type { AuditResult, Finding } from "../src/types.js";
import { type VerifyItem, applyVerdicts, buildWorklist, heldToClaims, writeWorklist } from "../src/verify.js";
import { auditCaptures, wholeCapture, writeSnapshot } from "./complete-capture.js";
import { fold } from "./mixed-audit.js";

const FILE = ".ultra11y/pages/accueil/dom.html";
const VAGUE = "The link does not say where it goes.";
const PICTURE = "The vector image of the link has no alternative.";
const LINK = '<a id="one" href="/a">ici</a>';

const prev = process.cwd();
let root: string;
let audit: AuditResult;
let adj: AdjudicationFile;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u-identity-"));
  process.chdir(root);
  writeSnapshot(
    ".",
    wholeCapture(
      "accueil",
      `<html lang="fr"><head><title>Accueil</title></head><body><main><h1>Accueil</h1>\n<p>${LINK}</p>\n<p><a id="two" href="/b">là</a></p>\n</main></body></html>`,
    ),
  );
  const base = auditCaptures(".");
  const line = readFileSync(FILE, "utf8")
    .split("\n")
    .findIndex((l) => l.includes(LINK));
  const at = { file: FILE, line: line + 1, selector: "a#one", snippet: LINK, severity: "majeur" as const };
  const item = {
    ...buildAdjudicationWorklist(base, { standard: "rgaa", cwd: "." }).find((i) => i.criteriaId === "6.1")!,
    verdict: "NC" as const,
    justification: "Two failures on one link.",
    findings: [
      { ...at, message: VAGUE, normativeRef: "6.1.1" },
      { ...at, message: PICTURE, normativeRef: "6.1.5" },
    ],
  };
  adj = { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: base.date, items: [item] };
  audit = fold(base, ".", structuredClone(item)).audit;
});
afterEach(() => {
  process.chdir(prev);
  rmSync(root, { recursive: true, force: true });
});

const worklist = (a = audit): VerifyItem[] => {
  const { report, annex } = renderPackReportDocuments(a, loadPack("rgaa"), "en");
  return buildWorklist(`${report}\n${annex}`, "rgaa", Number.POSITIVE_INFINITY);
};
const about = (items: VerifyItem[], claim: string): VerifyItem => items.find((i) => i.claim === claim)!;
const said = (items: VerifyItem[], verdicts: Record<string, VerifyItem["verdict"]>): VerifyItem[] =>
  items.flatMap((i) => (verdicts[i.claim] ? [{ ...i, verdict: verdicts[i.claim]!, note: "Read again." }] : []));
/** As a file written before the report named its findings. */
const legacy = (items: VerifyItem[]): VerifyItem[] => items.map(({ id: _id, ...i }) => i);
const left = (a: AuditResult): string[] =>
  finalVerdicts(a, "rgaa")
    .find((v) => v.id === "6.1")!
    .occurrences.map((f: Finding) => f.message);

describe("two findings on one element", () => {
  it("are two entries of the worklist, each with its id, and the claim is the report's words alone", () => {
    const items = worklist().filter((i) => i.criteriaId === "6.1");
    expect(items.map((i) => i.claim)).toEqual([VAGUE, PICTURE]);
    expect(new Set(items.map((i) => i.id)).size).toBe(2);
    for (const i of items) expect(i.id).toMatch(/^f-[0-9a-f]{12}-[0-9a-f]{8}$/);
  });

  it("are each to be answered: one says nothing of the other", () => {
    const expected = worklist();
    const r = applyVerdicts(said(expected, { [PICTURE]: "supported" }), expected);
    expect(r).toMatchObject({ ok: false, missing: 1 });
    expect(r.failures.map((f) => f.claim)).toEqual([VAGUE]);
    expect(applyVerdicts(said(expected, { [PICTURE]: "supported", [VAGUE]: "supported" }), expected).ok).toBe(true);
  });

  it("keep their own verdicts when a file is read against the claims, in whatever order", () => {
    const expected = worklist();
    const answers = said(expected, { [VAGUE]: "refuted", [PICTURE]: "supported" });
    for (const file of [answers, [...answers].reverse()]) {
      const held = heldToClaims(file, expected).filter((i) => i.criteriaId === "6.1");
      for (const claim of [VAGUE, PICTURE]) expect(about(held, claim)).toMatchObject({ id: about(expected, claim).id, verdict: about(answers, claim).verdict });
    }
    // One that could be about either is put on neither.
    expect(applyVerdicts(heldToClaims(legacy(answers), expected), expected).missing).toBe(2);
  });

  it("lose the refuted one, and the other stands with the criterion", () => {
    const pruned = pruneRefuted(audit, "rgaa", said(worklist(), { [VAGUE]: "refuted", [PICTURE]: "supported" }), "en", [], ".");
    expect(pruned.removedFindings).toBe(1);
    expect(pruned.reopenedCriteria).toEqual([]);
    expect(left(pruned.audit)).toEqual([PICTURE]);
    expect(pruned.audit.findings.filter((f) => f.criteriaId === "6.1").map((f) => f.message)).toEqual([PICTURE]);
    expect(pruned.audit.withdrawn!.map((w) => w.finding.message)).toEqual([VAGUE]);
  });

  it("are told apart in the ledger too", () => {
    const ledger = mergeLedger(undefined, "rgaa", entriesFrom(adj, new Set(["6.1"]), audit.date, "."));
    const items = said(worklist(), { [VAGUE]: "refuted", [PICTURE]: "supported" });
    const pruned = pruneRefuted(audit, "rgaa", items, "en", [], ".");
    const repaired = pruneLedger(ledger, items, pruned.reopenedCriteria, pruned.clearedConformities, ".", pruned.withdrawn);
    expect(repaired.removedFindings).toBe(1);
    expect(repaired.ledger.entries[0]!.findings!.map((f) => f.message)).toEqual([PICTURE]);
  });

  it("keep their own verdicts when the list is written again", () => {
    const items = worklist().filter((i) => i.criteriaId === "6.1");
    writeWorklist(said(items, { [VAGUE]: "refuted", [PICTURE]: "supported" }), "run", false, "rgaa");
    writeWorklist(items, "run", false, "rgaa");
    const again = JSON.parse(readFileSync("run/VERIFY.todo.json", "utf8")) as VerifyItem[];
    expect([about(again, VAGUE).verdict, about(again, PICTURE).verdict]).toEqual(["refuted", "supported"]);
  });
});

describe("a verdict written before findings had an id", () => {
  it("that fits two findings covers neither, withdraws neither and says so", () => {
    const items = legacy(said(worklist(), { [VAGUE]: "refuted" }));
    expect(applyVerdicts(items, worklist()).missing).toBe(2);
    const pruned = pruneRefuted(audit, "rgaa", items, "en", [], ".");
    expect(pruned).toMatchObject({ removedFindings: 0, reopenedCriteria: [] });
    expect(pruned.ambiguousClaims.map((c) => c.claim)).toEqual([VAGUE]);
    expect(left(pruned.audit)).toEqual([VAGUE, PICTURE]);
    const ledger = mergeLedger(undefined, "rgaa", entriesFrom(adj, new Set(["6.1"]), audit.date, "."));
    expect(pruneLedger(ledger, items, [], [], ".", pruned.withdrawn)).toMatchObject({ removedFindings: 0, removedEntries: 0 });
  });

  it("that fits one finding applies to it as it did", () => {
    const one = structuredClone(audit);
    const rec = one.packAdjudication!.criteria.find((c) => c.id === "6.1")!;
    rec.findings = rec.findings.filter((f) => f.message === VAGUE);
    const items = legacy(said(worklist(one), { [VAGUE]: "refuted" }));
    expect(applyVerdicts(items, worklist(one)).missing).toBe(0);
    expect(pruneRefuted(one, "rgaa", items, "en", [], ".")).toMatchObject({ removedFindings: 1, reopenedCriteria: ["6.1"], ambiguousClaims: [] });
  });

  it("is refused by the command, which leaves both standing", async () => {
    const run = async (...argv: string[]): Promise<{ code: number; err: string }> => {
      const err: string[] = [];
      const spies = [
        vi.spyOn(console, "log").mockImplementation(() => {}),
        vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" "))),
      ];
      try {
        return { code: await main([...argv, "--standard", "rgaa", "--lang", "en"]), err: err.join("\n") };
      } finally {
        for (const s of spies) s.mockRestore();
      }
    };
    writeFileSync("audit.json", JSON.stringify(audit));
    await run("report", "--in", "audit.json", "--out", "out");
    const report = join("out", readdirSync("out").find((f) => /^rgaa-[\d-]+\.md$/.test(f))!);
    const todo = (items: VerifyItem[]) => writeFileSync("VERIFY.json", JSON.stringify(items));
    const apply = () => run("verify", "--apply", "VERIFY.json", "--prune", "--in", "audit.json", "--report", report, "--out", "pruned");
    const all = worklist().map((i): VerifyItem => ({ ...i, verdict: i.claim === VAGUE ? "refuted" : "supported", note: "" }));
    todo(legacy(all));
    const refused = await apply();
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("1 withdrawn verdict(s) fit several findings");
    const standing = () => left((JSON.parse(readFileSync("pruned/audit-latest.json", "utf8")) as { core: AuditResult }).core);
    expect(standing()).toEqual([VAGUE, PICTURE]);
    todo(all);
    expect((await apply()).code).toBe(0);
    expect(standing()).toEqual([PICTURE]);
  });
});
