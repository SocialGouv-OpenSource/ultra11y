// A NON-CONFORMITY OF THE WHOLE SITE IS A CLAIM LIKE THE OTHERS. Nothing carries it: what it states is
// missing. The report printed it as a sentence, so no worklist held it, an empty verdicts file passed the
// gate, and the one defect that speaks of every page was the one nobody was asked to refute.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkReport, checkSemantic } from "../src/check.js";
import { main } from "../src/cli.js";
import { emptyLedger, entriesFrom, mergeLedger, pruneLedger } from "../src/ledger.js";
import { pruneRefuted } from "../src/refute.js";
import { renderPackReport } from "../src/report.js";
import { unwrapAudit } from "../src/standards/document.js";
import { finalVerdicts, loadPack, retiredFindings } from "../src/standards/index.js";
import type { AuditResult, Finding } from "../src/types.js";
import { buildWorklist, formatWorklist, type VerifyItem } from "../src/verify.js";
import { CAPTURES, cleared, fold, mixedAudit } from "./mixed-audit.js";

const WHY = "No site map, no `search` and\nno <nav> exist on any page.";
const prev = process.cwd();
let root: string;
let audit: AuditResult;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "u-site-wide-")));
  process.chdir(root);
  const draft = mixedAudit(root, { closed: true, measured: true });
  const item = cleared(draft, root, "12.1", CAPTURES, { verdict: "NC", siteWide: "12.1.1", justification: WHY, findings: [] });
  audit = fold(draft, root, item).audit;
  const adj = { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: draft.date, items: [item] } as never;
  mkdirSync("out");
  writeFileSync("audit.json", JSON.stringify(audit));
  writeFileSync("ledger.json", JSON.stringify(mergeLedger(emptyLedger("rgaa"), "rgaa", entriesFrom(adj, new Set(["12.1"]), draft.date, root))));
});
afterEach(() => {
  process.chdir(prev);
  rmSync(root, { recursive: true, force: true });
});

const record = (a: AuditResult) => a.packAdjudication!.criteria.find((c) => c.id === "12.1")!;
const read = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
const answered = (items: VerifyItem[], verdict: VerifyItem["verdict"] = "supported"): VerifyItem[] =>
  items.map((it) => ({ ...it, verdict: it.siteWide ? verdict : "supported" }));
async function cli(...argv: string[]): Promise<{ code: number; out: string }> {
  const out: string[] = [];
  const spies = (["log", "error"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void out.push(a.join(" "))));
  try {
    return { code: await main(argv), out: out.join("\n") };
  } finally {
    for (const s of spies) s.mockRestore();
  }
}

describe("a non-conformity of the whole site", () => {
  for (const lang of ["fr", "en"] as const)
    it(`is one claim of the report, with its test, its reason and where it was looked for (${lang})`, () => {
      const md = renderPackReport(audit, loadPack("rgaa"), lang);
      expect(checkReport(md, "rgaa", lang, { audit }).issues).toEqual([]);
      const items = buildWorklist(md, "rgaa", Number.POSITIVE_INFINITY).filter((i) => i.criteriaId === "12.1");
      expect(items).toEqual([expect.objectContaining({ siteWide: "12.1.1", claim: "No site map, no `search` and no `<nav>` exist on any page." })]);
      expect(items[0]!.citations!.map((c) => c.file)).toEqual(CAPTURES.map((p) => `.ultra11y/pages/${p}/dom.html`));
      const asked = formatWorklist(items, true, "rgaa", lang);
      expect(asked).toContain("`12.1.1`");
      for (const c of items[0]!.citations!) expect(asked).toContain(c.file);
      // The numbered test that fails, and not the other ones of the criterion.
      expect(md).toMatch(/^\*\*Crit.*\*\* : 12\.1 — .* \(12\.1\.1\)$/m);
    });

  it("is not covered by a verdicts file that says nothing of it, nor by one whose evidence is gone", () => {
    const md = renderPackReport(audit, loadPack("rgaa"), "fr");
    writeFileSync("report.md", md);
    const items = answered(buildWorklist(md, "rgaa", Number.POSITIVE_INFINITY));
    const gate = (given: VerifyItem[]) => {
      writeFileSync("VERIFY.todo.json", JSON.stringify(given));
      return checkSemantic(md, { reportPath: "report.md", standard: "rgaa", lang: "fr", audit });
    };
    expect(gate(items).issues).toEqual([]);
    expect(gate(items.filter((i) => !i.siteWide)).ok).toBe(false);
    expect(gate(answered(items, null)).ok).toBe(false);
    expect(gate(answered(items, "refuted")).ok).toBe(false);
    // The verdict has to be on this test and this evidence.
    expect(gate(items.map((i) => (i.siteWide ? { ...i, siteWide: "12.1.2" } : i))).ok).toBe(false);
    expect(gate(items.map((i) => (i.siteWide ? { ...i, citations: i.citations!.slice(0, 1) } : i))).ok).toBe(false);
    unlinkSync(".ultra11y/pages/contact/dom.html");
    expect(gate(items).issues.join("\n")).toContain(".ultra11y/pages/contact/dom.html");
  });

  it("goes back to « to assess » once refuted: report, ledger and summary say the same", async () => {
    const std = ["--standard", "rgaa", "--lang", "fr"];
    const report = async (from: string, out: string) => {
      expect((await cli("report", "--in", from, ...std, "--out", out)).code).toBe(0);
      return join(out, readdirSync(out).find((f) => /^rgaa-[\d-]+\.md$/.test(f))!);
    };
    const first = await report("audit.json", "out");
    expect((await cli("verify", "--report", first, "--in", "audit.json", ...std, "--out", "out")).code).toBe(0);
    const todo = join("out", "VERIFY.todo.json");
    const asked = read<VerifyItem[]>(todo);
    expect(asked.filter((i) => i.siteWide)).toHaveLength(1);
    const apply = (...more: string[]) => cli("verify", "--apply", todo, "--report", first, "--in", "audit.json", ...std, ...more);

    writeFileSync(todo, JSON.stringify(answered(asked).filter((i) => !i.siteWide)));
    expect((await apply()).code).toBe(1);
    writeFileSync(todo, JSON.stringify(answered(asked)));
    expect(await apply()).toMatchObject({ code: 0 });
    writeFileSync(todo, JSON.stringify(answered(asked, "refuted").map((i) => ({ ...i, note: i.siteWide ? "The home page has a search form." : "" }))));
    expect((await apply()).code).toBe(1);
    const pruned = await apply("--prune", "--ledger", "ledger.json", "--out", "pruned");
    expect(pruned.code, pruned.out).toBe(0);

    const after = unwrapAudit(read(join("pruned", "audit-latest.json"))) as AuditResult;
    expect(record(after)).toMatchObject({
      status: "manual",
      reason: "undecidable",
      earlier: [{ status: "NC", outcome: "withdrawn", citations: expect.any(Array) }],
    });
    expect(record(after).justification).toContain("The home page has a search form.");
    for (const gone of ["siteWide", "citations", "decidedBy"]) expect(record(after)).not.toHaveProperty(gone);
    expect(read<{ entries: unknown[] }>("ledger.json").entries).toEqual([]);

    const second = await report(join("pruned", "audit-latest.json"), "again");
    expect((await cli("check", "--report", second, ...std, "--in", join("pruned", "audit-latest.json"))).code).toBe(0);
    expect(buildWorklist(readFileSync(second, "utf8"), "rgaa", Number.POSITIVE_INFINITY).filter((i) => i.siteWide)).toEqual([]);
    expect(retiredFindings(after, "rgaa")).toEqual([expect.objectContaining({ outcome: "refuted", siteWide: "12.1.1" })]);

    const summary = async (...more: string[]) =>
      JSON.parse((await cli("verify", "--summary", "--verdicts", todo, "--report", first, "--in", "audit.json", ...std, "--json", ...more)).out) as {
        withdrawals: Record<"applied" | "notApplied", unknown[]>;
        contestedEngine: unknown[];
        foreign: unknown[];
      };
    const claim = expect.objectContaining({ criteriaId: "12.1", siteWide: "12.1.1" });
    expect(await summary()).toMatchObject({ withdrawals: { applied: [], notApplied: [claim] }, contestedEngine: [], foreign: [] });
    expect(await summary("--pruned", join("pruned", "audit-latest.json"))).toMatchObject({ withdrawals: { applied: [claim], notApplied: [] } });
  });

  it("leaves what a page or an occurrence of the same criterion establishes", () => {
    const [claim] = buildWorklist(renderPackReport(audit, loadPack("rgaa"), "fr"), "rgaa", Number.POSITIVE_INFINITY).filter((i) => i.siteWide);
    const found: Finding = {
      ruleId: "agent:12.1",
      criteriaId: "12.1",
      file: ".ultra11y/pages/contact/dom.html",
      line: 1,
      col: 1,
      selectorHint: "a",
      severity: "majeur",
      message: "The site map is out of reach here.",
      remediation: "",
      snippet: "",
    };
    const entry = () => read<Parameters<typeof pruneLedger>[0]>("ledger.json");
    const { ruleId: _rule, criteriaId: _id, col: _col, remediation: _fix, selectorHint: selector, ...said } = found;

    // A page that fails on its own keeps the criterion non-conforming, on that failure alone.
    const paged = structuredClone(audit);
    record(paged).pages = { contact: { status: "NC", findings: [found] } };
    const refuted = [{ ...claim!, verdict: "refuted" as const }];
    const left = pruneRefuted(paged, "rgaa", refuted, "fr", [], root);
    expect(left).toMatchObject({ reopenedCriteria: [], removedFindings: 1, skippedEngine: 0 });
    expect(record(left.audit)).toMatchObject({ status: "NC", findings: [found] });
    expect(record(left.audit).siteWide).toBeUndefined();
    const ledger = entry();
    ledger.entries[0]!.pages = { contact: { verdict: "NC", status: "NC", findings: [{ ...said, selector }] } } as never;
    const kept = pruneLedger(ledger, refuted, left.reopenedCriteria, [], root, left.withdrawn).ledger.entries;
    expect(kept).toEqual([expect.objectContaining({ verdict: "NC", findings: [expect.objectContaining({ selector: "a" })] })]);
    expect(kept[0]).not.toHaveProperty("siteWide");

    // An occurrence that does not hold takes nothing from what is missing everywhere.
    const beside = structuredClone(audit);
    record(beside).findings = [found];
    beside.findings.push(found);
    const occurrence = [{ ...claim!, siteWide: undefined, citations: undefined, file: found.file, line: 1, selector: "a", verdict: "refuted" as const }];
    const still = pruneRefuted(beside, "rgaa", occurrence, "fr", [], root);
    expect(still.reopenedCriteria).toEqual([]);
    expect(finalVerdicts(still.audit, "rgaa").find((v) => v.id === "12.1")).toMatchObject({ status: "NC", occurrences: [], siteWide: "12.1.1" });
    const both = entry();
    both.entries[0]!.findings = [{ ...said, selector }] as never;
    expect(pruneLedger(both, occurrence, [], [], root, still.withdrawn).ledger.entries).toEqual([
      expect.objectContaining({ verdict: "NC", siteWide: "12.1.1" }),
    ]);
  });
});
