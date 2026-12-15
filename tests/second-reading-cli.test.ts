// The second reading through the command line (#278): written, interrupted, taken up again, applied,
// down to the report, its check and the ledger. The judge is a script: no model, no browser.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { type PhaseBatches, batchPaths, listPhases, orchestrateRun } from "../src/orchestrate.js";
import type { ReadingEntry, SecondReadingFile } from "../src/second-reading.js";
import { unwrapAudit } from "../src/standards/document.js";
import type { AuditResult } from "../src/types.js";
import { writeSnapshot, wholeCapture } from "./complete-capture.js";
import { CAPTURES, HOME, cleared, fold, mixedAudit } from "./mixed-audit.js";

const prev = process.cwd();
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u-judge-"));
  const base = mixedAudit(root, { closed: true, measured: true });
  const draft = fold(base, root, cleared(base, root, "8.6", CAPTURES), cleared(base, root, "8.2", CAPTURES)).audit;
  process.chdir(root);
  writeFileSync("draft.json", JSON.stringify(draft));
});
afterEach(() => {
  process.chdir(prev);
  rmSync(root, { recursive: true, force: true });
});

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" ")));
  try {
    const code = await main([...argv, "--standard", "rgaa"]);
    return { code, out: out.join("\n"), err: err.join("\n") };
  } finally {
    vi.restoreAllMocks();
  }
}
const read = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
const todo = (): SecondReadingFile => read("run/JUDGE.todo.json");
const audit = (): AuditResult => unwrapAudit(read("run/audit-latest.json")) as AuditResult;
const judge = (from = "draft.json") => run("verify", "--judge", "--in", from, "--out", "run", "--lang", "en", "--json");
const apply = (...extra: string[]) =>
  run("verify", "--apply", "run/JUDGE.todo.json", "--in", "run/audit-first-draft.json", "--out", "run", "--lang", "en", ...extra);

function answer(pick: (e: ReadingEntry) => boolean): void {
  const file = todo();
  for (const e of file.entries)
    if (pick(e))
      e.decisions = [
        {
          cells: [`rgaa:${e.criterion}.*@*`],
          findings: e.proposal.findings.map((f) => f.id),
          decision: "confirmed",
          reason: "Read again.",
          evidence: [
            {
              file: ".ultra11y/pages/accueil/dom.html",
              line: 1,
              selector: "html",
              snippet: readFileSync(".ultra11y/pages/accueil/dom.html", "utf8").split("\n")[0]!,
            },
          ],
        },
      ];
  file.judge = { session: "judge-1", model: "none", parameters: {} };
  writeFileSync("run/JUDGE.todo.json", JSON.stringify(file));
}

describe("verify --judge", () => {
  it("writes the manifest, one contract and one brief per criterion, and freezes the draft", async () => {
    const r = await judge();
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({ count: 106, pending: 106, standard: 106, places: 5 });
    expect(readdirSync("run/judge")).toHaveLength(106);
    const contract = readFileSync("run/JUDGE.contract.md", "utf8");
    expect(contract).toContain("you did not write it");
    expect(contract).toContain("@contact:initial");
    const brief = readFileSync("run/judge/8.6.md", "utf8");
    expect(brief).toContain("Every test was checked on the pages named.");
    expect(brief).toContain("8.6.1");
  });

  it("is interrupted, stays partial, and goes on where it stopped", async () => {
    await judge();
    answer((e) => e.criterion !== "8.2");
    const part = await apply();
    expect(part.code).toBe(1);
    expect(part.out).toContain("Second reading partial: 105 confirmed");
    expect(part.err).toContain("8.2: not judged — no decision");
    // Nobody upheld this model's claim: it does not stand meanwhile.
    expect(audit().packAdjudication!.criteria.find((c) => c.id === "8.2")!.status).toBe("manual");

    // From what the partial reading left, only the missing entry is asked for, on the same draft.
    const again = await judge("run/audit-latest.json");
    expect(JSON.parse(again.out)).toMatchObject({ count: 106, pending: 1 });
    expect(todo().entries.find((e) => e.criterion === "8.2")!.proposal.status).toBe("C");
    expect(todo().judge).toMatchObject({ session: "judge-1" });
    answer((e) => e.criterion === "8.2");
    const whole = await apply("--json");
    expect(whole.code).toBe(0);
    expect(JSON.parse(whole.out)).toMatchObject({ ok: true, status: "complete", criteria: { confirmed: 106, notJudged: 0 }, notJudged: [] });
    expect(audit().packAdjudication!.criteria.find((c) => c.id === "8.2")!.status).toBe("C");
    expect(audit().secondReading!.earlier).toBeUndefined();
  });

  it("asks again for everything once a capture has changed, and refuses the old answers", async () => {
    await judge();
    answer(() => true);
    writeSnapshot(root, wholeCapture("contact", HOME, {}, { capturedAt: "2026-03-01T10:00:00.000Z" }));
    const r = await apply();
    expect(r.code).toBe(1);
    expect(r.err).toContain("nothing is applied");
    expect(readdirSync("run")).not.toContain("audit-latest.json");
    expect(JSON.parse((await judge()).out)).toMatchObject({ pending: 106 });
  });

  it("says in the report what was drafted, judged and left, in both languages, and the report checks", async () => {
    await judge();
    const file = todo();
    answer((e) => e.criterion !== "1.2");
    const next = todo();
    next.entries.find((e) => e.criterion === "8.6")!.decisions = [{ cells: ["rgaa:8.6.*@*"], decision: "undecided", reason: "One title was not read." }];
    writeFileSync("run/JUDGE.todo.json", JSON.stringify(next));
    expect(file.entries).toHaveLength(106);
    expect((await apply()).code).toBe(1);
    for (const [lang, tally, partial] of [
      ["fr", "105/106 critères jugés : 104 confirmé(s), 0 révisé(s), 1 sans conclusion ; 1 sans réponse exploitable", "Seconde lecture partielle"],
      ["en", "105/106 criteria judged: 104 confirmed, 0 revised, 1 with no conclusion; 1 with no usable answer", "Partial second reading"],
    ] as const) {
      const out = `report-${lang}`;
      expect((await run("report", "--in", "run/audit-latest.json", "--out", out, "--lang", lang, "--html")).code).toBe(0);
      const docs = readdirSync(out).filter((f) => /\.(md|html)$/.test(f));
      const main = docs.find((f) => f.endsWith(".md") && readFileSync(join(out, f), "utf8").includes(tally))!;
      expect(main, docs.join()).toBeDefined();
      const text = readFileSync(join(out, main), "utf8");
      expect(text).toContain(partial);
      expect(docs.some((f) => f.endsWith(".html") && readFileSync(join(out, f), "utf8").includes(tally))).toBe(true);
      // The differences name the draft, what is left of it, and the judge's words.
      expect(docs.some((f) => f !== main && readFileSync(join(out, f), "utf8").includes("One title was not read."))).toBe(true);
      const checked = await run("check", "--report", join(out, main), "--in", "run/audit-latest.json", "--lang", lang);
      expect(checked.err).toBe("");
      expect(checked.out).toContain(tally);
      expect(checked.code).toBe(0);
    }
  });

  it("repairs the ledger, so that a replay does not bring the withdrawn draft back", async () => {
    await judge();
    answer((e) => e.criterion !== "8.2");
    expect((await apply("--ledger", "verdicts.json")).code).toBe(1);
    expect(read<{ entries: unknown[] }>("verdicts.json").entries).toEqual([]);
  });

  it("is fanned out by criterion, and only what is still to judge is", async () => {
    await judge();
    const pending = (): PhaseBatches | undefined => {
      orchestrateRun("run", "/engine.mjs");
      const { file } = batchPaths("run", "judge");
      return existsSync(file) ? read<PhaseBatches>(file) : undefined;
    };
    const all = pending()!;
    expect(all).toMatchObject({ role: "judge", items: 106 });
    expect(all.batches).toHaveLength(14);
    const prompt = readFileSync(all.batches[0]!.prompt, "utf8");
    expect(prompt).toContain("which you did not write");
    expect(prompt).toContain("judge/1.1.md");
    expect(prompt).toContain("JUDGE.contract.md");
    expect(prompt).toContain("When in doubt");
    answer((e) => e.criterion !== "8.2");
    expect(pending()!.batches.map((b) => b.ids)).toEqual([["rgaa:8.2"]]);
    answer(() => true);
    expect(pending()).toBeUndefined();

    // The report's trial then has nothing left to ask, and its gate still holds.
    expect((await apply()).code).toBe(0);
    expect((await run("report", "--in", "run/audit-latest.json", "--out", "run", "--lang", "en")).code).toBe(0);
    const report = join("run", readdirSync("run").find((f) => /^rgaa-.*\.md$/.test(f) && !f.includes("annex"))!);
    expect((await run("verify", "--report", report, "--in", "run/audit-latest.json", "--out", "run", "--lang", "en")).code).toBe(0);
    const trial = read<{ verdict: string; note: string }[]>("run/VERIFY.todo.json");
    expect(trial.length).toBeGreaterThan(2);
    expect(trial.map((i) => i.verdict)).toEqual(trial.map(() => "supported"));
    expect(listPhases("run", "/engine.mjs")[2]).toMatchObject({ name: "verify-report", ready: true, items: 0 });
    const gate = await run("verify", "--apply", "run/VERIFY.todo.json", "--report", report, "--in", "run/audit-latest.json", "--lang", "en");
    expect(gate.err).toBe("");
    expect(gate.code).toBe(0);
  });

  it("is a usage error without an audit", async () => {
    expect((await run("verify", "--judge", "--out", "run")).code).toBe(2);
    expect((await run("verify", "--judge", "--in", "nowhere.json", "--out", "run")).code).toBe(2);
  });
});
