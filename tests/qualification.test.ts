// MAY THIS COMMIT BE RELEASED (#277): scripts/qualify.mjs and qualification.json. No model is called.
//
// Every campaign here is made of the frozen answers of #270, replayed once through the real steps
// of the skill, then changed by code in one known way. None is a campaign: the record of the
// repository holds none.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadRun, loadTruth, type MeasuredPass, evaluateRuns, type Measure, type Run } from "../scripts/judgment-eval.mjs";
import { type FrozenAnswers, FROZEN, PHASES, planRun, replayJudge, runPass, type StageName, STAGES } from "../scripts/judgment-run.mjs";
import {
  assess,
  type CampaignFacts,
  campaignFacts,
  type Entry,
  GROUPS,
  type Group,
  groupHashes,
  type Groups,
  judgeCampaign,
  main,
  offlineIssues,
  type QualificationRecord,
  readRecord,
  render,
  THRESHOLDS,
  type Trace,
  traceOf,
} from "../scripts/qualify.mjs";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const REPO = join(import.meta.dirname, "..");
const truth = loadTruth();
const frozen = JSON.parse(readFileSync(FROZEN, "utf8")) as FrozenAnswers;
const { unit } = frozen.metadata;
const roots: string[] = [];
const tmp = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "u11y-qualify-")));
  roots.push(root);
  return root;
};
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

let replayed: string;
let frozenRun: Run;
/** The frozen run, its second reading completed and changing nothing: a campaign that passes. */
let clean: Run;
beforeAll(() => {
  replayed = join(tmp(), "pass-1");
  const harness = { name: "replay", version: "1", command: [], model: frozen.metadata.model, reportedModels: ["frozen"] };
  runPass({ out: replayed, name: "pass-1", plans: planRun({ units: [unit] }), judge: replayJudge(frozen), harness });
  frozenRun = loadRun(replayed);
  clean = completed(frozenRun);
});

const completed = (run: Run): Run => {
  const copy = structuredClone(run);
  const u = copy.units[unit]!;
  const reading = u.judge!.reading!;
  reading.status = "complete";
  reading.criteria.notJudged = 0;
  for (const part of [reading.cells, reading.findings]) part.judged = part.expected;
  for (const e of reading.entries) e.outcome = "confirmed";
  u["second-reading"] = structuredClone(u["first-draft"]!);
  u.final = structuredClone(u["first-draft"]!);
  return copy;
};

/** Three passes. `change` edits each of them, the engine's and the judge's output alike. */
const passes = (change: (run: Run, pass: number) => void = () => {}, from = clean): Run[] =>
  [1, 2, 3].map((n) => {
    const run = structuredClone(from);
    run.manifest.name = `pass-${n}`;
    change(run, n);
    return run;
  });
let unchanged: Promise<CampaignFacts> | undefined;
const campaign = async (change?: (run: Run, pass: number) => void, from?: Run) =>
  change || from ? campaignFacts(truth, passes(change, from)) : structuredClone(await (unchanged ??= campaignFacts(truth, passes())));
/** What one page is said of one criterion, at these stages. */
const say = (run: Run, scope: string, criterion: string, status: string, stages: StageName[] = ["first-draft", "second-reading", "final"]) => {
  for (const s of stages) {
    const o = run.units[unit]![s]!.scopes[scope]![criterion]!;
    Object.assign(o, { status, findings: status === "NC" ? o.findings : [], shown: undefined });
  }
};
/** A defect the frozen answers find on the first draft. */
const FOUND = { scope: "cases/page-2", criterion: "8.9", case: "8.9-empty-paragraph-as-spacer" };
const lose = (status: string) => (run: Run) => say(run, FOUND.scope, FOUND.criterion, status);
const rules = (v: { blocking: { rule: string }[] }) => v.blocking.map((b) => b.rule);

const hashes = (change: Partial<Groups> = {}) => ({ ...(Object.fromEntries(GROUPS.map((g) => [g, "0".repeat(64)])) as Groups), ...change });
const other = "1".repeat(64);
const trace: Trace = { prompts: "p", chain: "c" };
const signed = { date: "2026-01-01", by: "A. Person", reason: "As tested." };
const entry = {
  campaign: (facts: CampaignFacts, groups = hashes()): Entry => ({ ...signed, kind: "campaign", groups, trace, campaign: facts }),
  dispense: (groups: Groups, t = trace): Entry => ({ ...signed, kind: "no-campaign", groups, trace: t }),
  waive: (groups: Groups): Entry => ({ ...signed, kind: "waiver", groups }),
};
const stateAfter = (groups: Groups, ...entries: Entry[]) => assess({ entries }, groups);

describe("a campaign held to the thresholds", () => {
  it("passes when three complete passes make no unjustified verdict, and keeps its mistakes as known limits", async () => {
    const facts = await campaign();
    expect(judgeCampaign(facts)).toEqual({ blocking: [], notComparable: [], comparison: null });
    expect(facts.passes.map((p) => p.name)).toEqual(["pass-1", "pass-2", "pass-3"]);
    // Pass by pass, each stage apart, and never a mean.
    for (const p of facts.passes) expect(Object.keys(p.stages)).toEqual([...STAGES]);
    expect(facts.figures["missed defects"]).toHaveLength(3);
    expect(facts.figures["misclassified defects"]![0]).toMatch(/^\d+\/\d+$/);
    expect(facts.mistakes["missed cases/page-2 12.11 12.11-choices-on-hover-only"]).toBe(3);
    const state = stateAfter(hashes(), entry.campaign(facts));
    expect(state).toMatchObject({ outcome: "required-passed", ships: true, issues: [] });
    expect(render(state)).toContain("nothing to compare it with");
    // The same limits again are named, and are no success.
    const again = stateAfter(hashes({ engine: other }), entry.campaign(facts), entry.campaign(facts, hashes({ engine: other })));
    expect(again.verdict!.comparison!.known).toContain("missed cases/page-2 12.11 12.11-choices-on-hover-only");
    expect(render(again)).toMatch(/known limits that remain .*missed 1/);
  });

  it("fails on two passes, and on three when one was cut short", async () => {
    const two = await campaignFacts(truth, passes().slice(1));
    expect(rules(judgeCampaign(two))).toEqual(["passes"]);
    const cut = await campaign((run, n) => void (n === 2 && Object.assign(run.manifest, { complete: false })));
    expect(judgeCampaign(cut).blocking).toEqual([{ rule: "passes", list: ["2 complete and distinct of 3"] }]);
  });

  it("fails on one run given three times, and on what a pass cut short already got wrong", async () => {
    const [run] = passes();
    expect(rules(judgeCampaign(await campaignFacts(truth, [run!, run!, run!])))).toEqual(["passes"]);
    const extra = structuredClone(clean);
    Object.assign(extra.manifest, { name: "pass-4", complete: false });
    lose("C")(extra);
    const named = `pass-4, cut short: unjustified-c ${FOUND.scope} ${FOUND.criterion} ${FOUND.case}`;
    expect(judgeCampaign(await campaignFacts(truth, [...passes(), extra])).blocking).toEqual([{ rule: "unjustified-c", list: [named] }]);
  });

  it("fails on an unjustified « not applicable » of a pass cut short, unless the reference had it", async () => {
    const lost = (run: Run) => say(run, "cases/page-2", "12.11", "NA");
    const extra = structuredClone(clean);
    Object.assign(extra.manifest, { name: "pass-4", complete: false });
    lost(extra);
    const reference = await campaign();
    const facts = await campaignFacts(truth, [...passes(), extra]);
    const list = [expect.stringMatching(/^pass-4, cut short: unjustified-na cases\/page-2 12\.11 /)];
    expect(judgeCampaign(facts, reference).blocking).toEqual([{ rule: "unjustified-na", list }]);
    expect(rules(judgeCampaign(facts, await campaign(lost)))).not.toContain("unjustified-na");
    // It stopped in another unit: that one has no final grid, what the others say still counts.
    extra.manifest.config.evidence.units.b = other;
    extra.units.b = {};
    expect(rules(judgeCampaign(await campaignFacts(truth, [...passes(), extra])))).toEqual(["unjustified-na"]);
  });

  it("fails on an unjustified conformity in a single pass, and nobody can waive it", async () => {
    const facts = await campaign((run, n) => void (n === 2 && lose("C")(run)));
    const verdict = judgeCampaign(facts);
    expect(verdict.blocking).toEqual([{ rule: "unjustified-c", list: [`unjustified-c ${FOUND.scope} ${FOUND.criterion} ${FOUND.case}`] }]);
    const state = stateAfter(hashes(), entry.campaign(facts), entry.waive(hashes()));
    expect(state).toMatchObject({ outcome: "failed", ships: false, waived: false });
    expect(state.issues).toEqual(["entry 2: an unjustified conformity or a confirmed regression cannot be waived"]);
  });

  it("fails on an unjustified « not applicable », unless the reference had it or a person decided", async () => {
    const facts = await campaign((run) => say(run, "cases/page-2", "12.11", "NA"));
    expect(rules(judgeCampaign(facts, await campaign()))).toEqual(["unjustified-na"]);
    expect(stateAfter(hashes(), entry.campaign(facts))).toMatchObject({ outcome: "failed", ships: false });
    const waived = stateAfter(hashes(), entry.campaign(facts), entry.waive(hashes()));
    expect(waived).toMatchObject({ outcome: "failed", waived: true, ships: true, issues: [] });
    expect(render(waived)).toMatch(/^Qualification: failed, waived\./);
    expect(judgeCampaign(facts, facts).blocking).toEqual([]);
  });

  it("fails on a partial second reading, whoever says it is complete", async () => {
    // As the model answered: a third of its entries could not be taken.
    expect(rules(judgeCampaign(await campaign(undefined, frozenRun)))).toContain("second-reading");
    const edits: [string, (run: Run) => void][] = [
      ["left out", (run) => void run.units[unit]!.judge!.reading!.entries.shift()],
      ["the first draft says", (run) => void Object.assign(run.units[unit]!.judge!.reading!.entries[0]!.first, { status: "other" })],
      ["finding(s) read of", (run) => void run.units[unit]!.judge!.reading!.entries.find((e) => e.first.findings.length)!.first.findings.pop()],
      ["claims on trial", (run) => void Object.assign(run.units[unit]!.judge!.trial, { judged: 0 })],
      ["no second reading", (run) => void delete run.units[unit]!.judge],
    ];
    for (const [says, edit] of edits) {
      const { blocking } = judgeCampaign(await campaign((run, n) => void (n === 3 && edit(run))));
      expect(blocking[0]!.rule, says).toBe("second-reading");
      expect(blocking[0]!.list.join("\n"), says).toMatch(new RegExp(`pass-3: .*${says.replace(/[()]/g, "\\$&")}`));
    }
  });

  it("fails on a wrong answer the judge brought, even when the final figures would hide it", async () => {
    // The frozen second reading counts a defect twice that the first draft had right.
    const asAnswered = structuredClone(clean);
    for (const s of ["second-reading", "final"] as const) asAnswered.units[unit]![s] = structuredClone(frozenRun.units[unit]![s]!);
    const { blocking } = judgeCampaign(await campaign(undefined, asAnswered));
    expect(blocking).toEqual([{ rule: "judge-regression", list: [`charged-twice ${FOUND.scope} ${FOUND.criterion} ${FOUND.case}`] }]);
    // One the judge clears, while it corrects two others.
    const traded = await campaign((run) => {
      say(run, FOUND.scope, FOUND.criterion, "C", ["second-reading", "final"]);
      for (const c of ["12.7", "10.8"]) say(run, "cases/page-2", c, "manual", ["second-reading", "final"]);
    });
    expect(Object.keys(traded.mistakes).length).toBeLessThanOrEqual(Object.keys((await campaign()).mistakes).length);
    expect(rules(judgeCampaign(traded))).toEqual(["unjustified-c", "judge-regression"]);
    expect(traded.passes[0]!.stages["first-draft"]["unjustified-c"]).toBeUndefined();
    expect(traded.passes[0]!.stages.final["unjustified-c"]).toBe(1);
  });
});

describe("against a reference", () => {
  it("reports an improvement, and passes", async () => {
    const better = await campaign((run) => say(run, "cases/page-2", "10.8", "manual"));
    const { blocking, comparison } = judgeCampaign(better, await campaign());
    expect(blocking).toEqual([]);
    expect(comparison!.corrected).toEqual([expect.stringMatching(/^false-positive cases\/page-2 10\.8/)]);
    expect(comparison!.known.length).toBeGreaterThan(10);
  });

  it("calls a regression what every pass lost, whatever replaces the defect", async () => {
    const before = await campaign();
    // Removed, open again, filed under another test, or an NC that names nothing: all are losses.
    const losses: [string, (run: Run) => void][] = [
      ["left-open", lose("manual")],
      [
        "misclassified",
        (run) => void run.units[unit]!.final!.scopes[FOUND.scope]![FOUND.criterion]!.findings.forEach((f) => Object.assign(f, { tests: ["8.9.9"] })),
      ],
      ["without-evidence", (run) => void Object.assign(run.units[unit]!.final!.scopes[FOUND.scope]![FOUND.criterion]!, { findings: [] })],
    ];
    for (const [kind, change] of losses) {
      const { blocking } = judgeCampaign(await campaign(change), before);
      const regression = blocking.find((b) => b.rule === "regression");
      expect(regression?.list, kind).toContainEqual(expect.stringMatching(new RegExp(`^${kind} ${FOUND.scope} ${FOUND.criterion} `)));
    }
    const state = stateAfter(
      hashes({ engine: other }),
      entry.campaign(before),
      entry.campaign(await campaign(lose("manual")), hashes({ engine: other })),
      entry.waive(hashes({ engine: other })),
    );
    expect(state).toMatchObject({ outcome: "failed", ships: false, changed: ["engine"] });
  });

  it("names what a single pass lost without concluding, and never averages it", async () => {
    const { blocking, comparison } = judgeCampaign(await campaign((run, n) => void (n === 1 && lose("manual")(run))), await campaign());
    expect(blocking).toEqual([]);
    const name = `left-open ${FOUND.scope} ${FOUND.criterion} ${FOUND.case}`;
    expect(comparison!.once).toEqual([name]);
    // Now in every pass: known since, and said to be seen more often.
    const once = await campaign((run, n) => void (n === 1 && lose("manual")(run)));
    expect(judgeCampaign(await campaign(lose("manual")), once)).toMatchObject({ blocking: [], comparison: { once: [], oftener: [name] } });
  });

  it("tells a judgement that moved from evidence or instructions that did", async () => {
    const before = await campaign();
    const reason = async (edit: (run: Run) => void) =>
      judgeCampaign(await campaign((run) => [lose("manual"), edit].forEach((change) => change(run))), before).blocking.find((b) => b.rule === "regression")!
        .list[0];
    expect(await reason(() => {})).toMatch(/\(judgement\)$/);
    expect(await reason((run) => void (run.manifest.config.prompts[unit]!["adjudicate-01"] = other))).toMatch(/\(evidence or instructions\)$/);
  });

  it("concludes nothing from another model, harness, parameter, evidence or truth", async () => {
    const before = await campaign();
    const edits: [string, (run: Run) => void][] = [
      ["harness.model", (run) => void (run.manifest.config.harness.model = "another")],
      ["harness.reportedModels.0", (run) => void (run.manifest.config.harness.reportedModels = ["another"])],
      ["parameters.effort", (run) => void (run.manifest.config.parameters.effort = "high")],
      [`evidence.units.${unit}`, (run) => void (run.manifest.config.evidence.units[unit] = other)],
    ];
    for (const [field, edit] of edits) {
      const facts = await campaign((run) => [lose("manual"), edit].forEach((change) => change(run)));
      expect(judgeCampaign(facts, before), field).toEqual({ blocking: [], notComparable: [field], comparison: null });
      const state = stateAfter(hashes({ model: other }), entry.campaign(before), entry.campaign(facts, hashes({ model: other })));
      expect(state, field).toMatchObject({ outcome: "not-comparable", ships: false });
    }
    expect(judgeCampaign({ ...before, heldTo: other }, before).notComparable).toEqual([expect.stringContaining("the truth or the evaluator changed")]);
    // A changed engine, pack, skill or prompt is what is compared.
    const changed = await campaign((run) => void Object.assign(run.manifest.config.engine, { sha256: other, version: "99.0.0" }));
    expect(judgeCampaign(changed, before).notComparable).toEqual([]);
    // Passes that differ between themselves repeat nothing.
    const mixed = await campaign((run, n) => void (run.manifest.config.parameters.effort = String(n)));
    expect(judgeCampaign(mixed).notComparable).toEqual(["between the passes: parameters.effort"]);
    expect(judgeCampaign(before, mixed)).toMatchObject({
      notComparable: ["parameters.effort", "between the passes of the reference: parameters.effort"],
      comparison: null,
    });
  });

  it("refuses reference runs that are not all of the qualified engine, or that are one run given again", async () => {
    const before = await campaign();
    const groups = hashes({ engine: other });
    const replacement = (run: Run) => {
      lose("manual")(run);
      run.manifest.config.engine.sha256 = other;
    };
    const now = await campaign(replacement);
    expect(stateAfter(groups, entry.campaign(before), entry.campaign(now, groups)).outcome).toBe("failed");
    // One pass of the qualified engine, two of its replacement: the regression would be a known limit.
    const mixed = await campaign((run, n) => void (n > 1 && replacement(run)));
    const state = stateAfter(groups, entry.campaign(before), entry.campaign({ ...now, reference: mixed }, groups));
    expect(state.ships).toBe(false);
    expect(state.issues).toEqual(["entry 2: its reference runs are not of the last qualified engine"]);
    const [run] = passes();
    const thrice = await campaignFacts(truth, [run!, run!, run!]);
    expect(stateAfter(groups, entry.campaign(before), entry.campaign({ ...now, reference: thrice }, groups))).toMatchObject({
      outcome: "not-comparable",
      verdict: { notComparable: ["the reference has fewer than 3 complete and distinct passes"] },
    });
  });

  it("compares again once the reference is read against the new truth, or a person accepts a new one", async () => {
    const before = await campaign();
    const groups = hashes({ truth: other });
    const now = { ...before, heldTo: other };
    expect(stateAfter(groups, entry.campaign(before), entry.campaign(now, groups)).outcome).toBe("not-comparable");
    expect(stateAfter(groups, entry.campaign(before), entry.campaign({ ...now, reference: now }, groups)).outcome).toBe("required-passed");
    const foreign = structuredClone(now);
    foreign.config.engine.sha256 = other;
    expect(stateAfter(groups, entry.campaign(before), entry.campaign({ ...now, reference: foreign }, groups)).issues).toEqual([
      "entry 2: its reference runs are not of the last qualified engine",
    ]);
    const accepted = [entry.campaign(before), entry.campaign(now, groups), entry.waive(groups)];
    expect(stateAfter(groups, ...accepted)).toMatchObject({ outcome: "not-comparable", waived: true, ships: true });
    const next = hashes({ truth: other, engine: other });
    expect(stateAfter(next, ...accepted, entry.campaign(now, next))).toMatchObject({ outcome: "required-passed", changed: [] });
  });

  it("takes a part of the reference only when the rest receives what it received", async () => {
    const before = await campaign();
    before.config.prompts.b = "prompts of b";
    before.config.evidence.units.b = "captures of b";
    before.mistakes["missed b/accueil 6.2 logo"] = 3;
    const now = { ...(await campaign()), omitted: { b: "prompts of b" } };
    expect(judgeCampaign(now, before)).toMatchObject({ blocking: [], notComparable: [], comparison: { corrected: [] } });
    expect(judgeCampaign({ ...now, omitted: { b: "others" } }, before).blocking).toEqual([
      { rule: "scope", list: ["b: left out, and what it receives changed"] },
    ]);
    expect(rules(judgeCampaign(now))).toEqual(["scope"]);
    // What is known of b stays known to the next campaign.
    const [s1, s2, s3] = [hashes(), hashes({ engine: other }), hashes({ pack: other })];
    const whole = structuredClone(before);
    const state = stateAfter(s3, entry.campaign(before, s1), entry.campaign(now, s2), entry.campaign(whole, s3));
    expect(state).toMatchObject({ outcome: "required-passed" });
    expect(state.verdict!.comparison!.known).toContain("missed b/accueil 6.2 logo");
  });
});

describe("the state of a commit", () => {
  it("is not qualified without a campaign: never, or not since something moved", async () => {
    expect(stateAfter(hashes())).toMatchObject({ outcome: "required-missing", ships: false, since: null });
    const facts = await campaign();
    for (const g of GROUPS) {
      const state = stateAfter(hashes({ [g]: other }), entry.campaign(facts));
      expect(state, g).toMatchObject({ outcome: "required-missing", ships: false, changed: [g], since: signed.date });
    }
  });

  it("goes without a campaign when the change reaches nothing the judge reads, and says why", async () => {
    const start = entry.campaign(await campaign());
    const groups = hashes({ engine: other });
    const state = stateAfter(groups, start, entry.dispense(groups));
    expect(state).toMatchObject({ outcome: "not-required", ships: true, dispensed: signed, issues: [] });
    expect(render(state)).toContain("No campaign needed, by A. Person on 2026-01-01: As tested.");

    const refused = (g: Groups, t: Trace) => stateAfter(g, start, entry.dispense(g, t));
    expect(refused(groups, { ...trace, prompts: "q" })).toMatchObject({
      outcome: "required-missing",
      issues: [expect.stringContaining("what the judge is handed")],
    });
    expect(refused(groups, { ...trace, chain: "d" })).toMatchObject({ outcome: "required-missing", issues: [expect.stringContaining("frozen answers")] });
    for (const g of ["model", "corpus", "truth"] as const)
      expect(refused(hashes({ [g]: other }), trace).issues, g).toEqual([expect.stringContaining(`${g} changed`)]);
    expect(stateAfter(groups, entry.dispense(groups)).issues).toEqual([expect.stringContaining("no state was ever qualified")]);
  });

  it("ships on a waiver of the missing campaign, for that state only, and qualifies nothing after it", () => {
    const waived = entry.waive(hashes());
    expect(stateAfter(hashes(), waived)).toMatchObject({ outcome: "required-missing", waived: true, ships: true, waiver: signed });
    const next = hashes({ engine: other });
    expect(stateAfter(next, waived)).toMatchObject({ outcome: "required-missing", ships: false });
    expect(stateAfter(next, waived, entry.dispense(next))).toMatchObject({ ships: false, issues: [expect.stringContaining("no state was ever qualified")] });
  });

  it("keeps a failure that a second campaign does not show again", async () => {
    const [good, bad, cut] = [await campaign(), await campaign(lose("C")), await campaignFacts(truth, passes().slice(1))];
    expect(stateAfter(hashes(), entry.campaign(bad), entry.campaign(good)).outcome).toBe("failed");
    expect(stateAfter(hashes(), entry.campaign(cut), entry.campaign(good)).outcome).toBe("required-passed");
    expect(stateAfter(hashes(), entry.campaign(good), entry.campaign(cut)).outcome).toBe("required-passed");
    // What rested on a state falls with it, and a waiver only covers what was known.
    const next = hashes({ engine: other });
    const rested = [entry.campaign(good), entry.dispense(next)];
    expect(stateAfter(next, ...rested).ships).toBe(true);
    expect(stateAfter(next, ...rested, entry.campaign(bad)).ships).toBe(false);
    const na = await campaign((run) => say(run, "cases/page-2", "12.11", "NA"));
    expect(stateAfter(hashes(), entry.waive(hashes()), entry.campaign(na))).toMatchObject({ outcome: "failed", ships: false });
  });

  it("keeps what no waiver covers when a later campaign fails on something a waiver does cover", async () => {
    const bad = await campaign(lose("C"));
    const na = await campaign((run) => say(run, "cases/page-2", "12.11", "NA"));
    for (const order of [
      [bad, na],
      [na, bad],
      [bad, na, na],
    ]) {
      const state = stateAfter(hashes(), ...order.map((facts) => entry.campaign(facts)), entry.waive(hashes()));
      expect(state).toMatchObject({ outcome: "failed", waived: false, ships: false });
      expect(rules(state.verdict!).sort()).toEqual(["unjustified-c", "unjustified-na"]);
      expect(state.issues).toEqual([expect.stringContaining("cannot be waived")]);
    }
  });

  it("refuses an entry without a name, a reason, a date or its hashes", () => {
    const bad = [
      { ...entry.waive(hashes()), by: " " },
      { ...entry.waive(hashes()), reason: "" },
      { ...entry.waive(hashes()), date: "now" },
      entry.waive(hashes({ pack: "x" })),
    ];
    expect(stateAfter(hashes(), ...(bad as Entry[])).issues).toEqual([
      "entry 1: nobody's name",
      "entry 2: no date or no reason",
      "entry 3: no date or no reason",
      "entry 4: a group has no hash",
    ]);
  });
});

describe("the repository", () => {
  /** What a qualification is about, copied, in a repository of its own whose record is only opened. */
  function checkout() {
    const root = tmp();
    for (const path of [
      ...["scripts", "dist", "skills", "hooks", ".opencode", ".claude-plugin", ".codex-plugin", "package.json", "qualification.json"],
      ...["src/data", "src/types.ts", "src/orchestrate-templates.ts"],
      ...["rgaa-golden", "full-audit-app", "judgment-benchmark"].map((f) => `tests/fixtures/${f}`),
    ])
      cpSync(join(REPO, path), join(root, path), { recursive: true });
    editJson<QualificationRecord>(join(root, "qualification.json"), (r) => void Object.assign(r, { configuration: null, entries: r.entries.slice(0, 1) }));
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
        cwd: root,
        encoding: "utf8",
      }).trim();
    git("init", "-q", "-b", "main");
    const commit = (): string => {
      git("add", "-A");
      git("commit", "-qm", "c");
      return git("rev-parse", "HEAD");
    };
    commit();
    return { root, commit };
  }
  const edit = (file: string, change: (text: string) => string) => writeFileSync(file, change(readFileSync(file, "utf8")));
  const editJson = <T>(file: string, change: (value: T) => void) =>
    edit(file, (text) => {
      const value = JSON.parse(text) as T;
      change(value);
      return `${JSON.stringify(value, null, 2)}\n`;
    });
  const call = async (root: string, args: string[], env: Record<string, string> = {}) => {
    const lines: string[] = [];
    const code = await main(args, { root, env, log: (s) => lines.push(s), error: (s) => lines.push(s) });
    return { code, text: lines.join("\n") };
  };

  it("opens its record on what it is: not qualified, no campaign, and nobody's name", async () => {
    const opening = readRecord().entries[0]!;
    expect(opening).toEqual({ date: "2026-12-16", kind: "statement", reason: expect.stringContaining("Not qualified. No real campaign has run") });
    const { root } = checkout();
    expect(await call(root, [])).toMatchObject({ code: 1, text: expect.stringContaining("must not be released") });
  });

  it("holds its offline part, and never fails a change because a campaign is missing", async () => {
    expect(offlineIssues()).toEqual([]);
    expect(assess(readRecord(), groupHashes()).issues).toEqual([]);
    const { root } = checkout();
    edit(join(root, "scripts/ultra11y.mjs"), (t) => `${t}\n`);
    expect(await call(root, ["--advisory"], { GITHUB_ACTIONS: "true" })).toMatchObject({
      code: 0,
      text: expect.stringContaining("::notice::Nothing here blocks this change. The next release"),
    });
  });

  it("sees a change of each group, and none in the version a release writes", () => {
    const { root } = checkout();
    const before = groupHashes(root);
    expect(before).toEqual(groupHashes(REPO, { configuration: null }));
    const moved = () => GROUPS.filter((g) => groupHashes(root)[g] !== before[g]);

    execFileSync(process.execPath, ["scripts/sync-version.mjs", "99.1.0"], { cwd: root });
    edit(join(root, "scripts/ultra11y.mjs"), (t) => t.replace(/\nvar VERSION = "[^"]+"/, '\nvar VERSION = "99.1.0"'));
    expect(readFileSync(join(root, "skills/ultra11y/SKILL.md"), "utf8")).toContain("version: 99.1.0");
    expect(moved()).toEqual([]);

    const files: Record<Group, string> = {
      engine: "scripts/ultra11y.mjs",
      pack: "src/data/standards/rgaa.json",
      skill: "skills/ultra11y/references/judgment.md",
      harness: "scripts/judgment-run.mjs",
      model: "qualification.json",
      corpus: "tests/fixtures/rgaa-golden/cases/page-1.html",
      truth: "tests/fixtures/rgaa-golden/truth/traps.json",
    };
    for (const g of GROUPS) {
      const file = join(root, files[g]);
      const kept = readFileSync(file, "utf8");
      if (g === "model") editJson<QualificationRecord>(file, (r) => void (r.configuration = { harness: "h", model: "another" }));
      else writeFileSync(file, `${kept}\n`);
      expect(moved(), g).toEqual([g]);
      writeFileSync(file, kept);
    }
  });

  it("turns red on evidence that is missing, a case that disappears and a past that is rewritten", async () => {
    const { root, commit } = checkout();
    const reference = join(root, "tests/fixtures/rgaa-golden");
    const capture = join(reference, "rendered/cases/.ultra11y/pages/cases-page-2-html/dom.html");
    const kept = readFileSync(capture);
    rmSync(capture);
    expect(await call(root, ["--advisory"])).toMatchObject({ code: 1, text: expect.stringContaining("cases-page-2-html/dom.html: missing") });
    writeFileSync(capture, kept);

    const traps = join(reference, "truth/traps.json");
    const whole = readFileSync(traps, "utf8");
    editJson<{ traps: { id: string }[] }>(traps, (t) => void (t.traps = t.traps.filter((x) => x.id !== FOUND.case)));
    const gone = `tests/fixtures/rgaa-golden/truth/traps.json: the case ${FOUND.case} is gone, and no revision says why`;
    expect(offlineIssues(root)).toContain(gone);
    commit();
    expect(offlineIssues(root)).toContain(gone);
    editJson<{ revisions: { change: string }[] }>(join(reference, "reference.json"), (m) => void (m.revisions.at(-1)!.change += ` Without ${FOUND.case}.`));
    expect(offlineIssues(root)).not.toContain(gone);
    writeFileSync(traps, whole);

    const record = join(root, "qualification.json");
    editJson<QualificationRecord>(record, (r) => void r.entries.push(entry.waive(hashes())));
    commit();
    expect(offlineIssues(root).filter((i) => i.startsWith("qualification"))).toEqual([]);
    for (const rewrite of [(r: QualificationRecord) => void r.entries.pop(), (r: QualificationRecord) => void (r.entries[0]!.reason = "All is well.")]) {
      const text = readFileSync(record, "utf8");
      editJson(record, rewrite);
      commit();
      expect(offlineIssues(root)).toContain("qualification.json: an entry of the past was changed or removed");
      writeFileSync(record, text);
    }
    editJson<QualificationRecord>(record, (r) => void r.entries.push({ ...entry.waive(hashes()), reason: "see /home/someone/runs" } as Entry));
    expect(offlineIssues(root)).toContain("qualification.json: holds a local path or a secret");
    // A credential in the command of the harness, in a record somebody wrote by hand.
    const withCommand = async (command: string[]) => {
      const facts = await campaign();
      facts.config.harness.command = command;
      editJson<QualificationRecord>(record, (r) => void r.entries.splice(-1, 1, entry.campaign(facts)));
      return offlineIssues(root).filter((i) => i.endsWith("a secret"));
    };
    expect(await withCommand(["judge", "--auth=<secret>", "--max-tokens=4096"])).toEqual([]);
    expect(await withCommand(["judge", "--auth=EXAMPLE_ONLY_12345"])).toHaveLength(1);
  });

  it("sees what each phase gives the judge to read, and nothing in a document it never reads", async () => {
    const { root } = checkout();
    const url = pathToFileURL(join(root, "scripts/judgment-run.mjs")).href;
    const { planRun: plan } = (await import(/* @vite-ignore */ url)) as { planRun: typeof planRun };
    const handed = () => plan({ units: ["town-2"] })["town-2"]!;
    const before = handed();
    expect(Object.keys(before.handed)).toEqual(["adjudicate", "judge", "verify-report"]);
    edit(join(root, "skills/ultra11y/references/judgment.md"), (t) => `${t}\nAnother wording.\n`);
    expect(handed()).toEqual(before);

    const engine = join(root, "scripts/ultra11y.mjs");
    const kept = readFileSync(engine, "utf8");
    const instructions: [string, string[]][] = [
      ["You read again the first draft of an ultra11y audit", ["judge"]], // the instruction of the second reading
      ["Open the files it names; collect nothing new", ["judge"]],
      ["You are an adversarial skeptic verifying the non-conformities", ["verify-report"]],
      ["cherchez activement un contre-exemple", ["judge"]], // its contract, a file of its own
    ];
    for (const [sentence, phases] of instructions) {
      expect(kept, sentence).toContain(sentence);
      writeFileSync(engine, kept.replaceAll(sentence, `${sentence} Or not`));
      const now = handed();
      expect(now.prompts, sentence).toEqual(before.prompts); // the first phase alone shows nothing
      expect(
        PHASES.filter((p) => now.handed[p] !== before.handed[p]),
        sentence,
      ).toEqual(phases);
    }
  });

  it("is checked for the very commit to release, and a waiver needs a name and a reason", async () => {
    const { root, commit } = checkout();
    const head = commitOf(root);
    expect((await call(root, ["--commit", head])).code).toBe(1);
    expect(await call(root, ["--commit", "0".repeat(40)])).toMatchObject({ code: 2, text: expect.stringContaining("not exactly") });
    expect((await call(root, ["--commit", ""])).code).toBe(2);
    expect((await call(root, ["--waive", "--reason", "Urgent."])).code).toBe(2);
    expect((await call(root, ["--waive", "--by", "A. Person"])).code).toBe(2);
    expect(readRecord(root).entries).toHaveLength(1);

    expect(await call(root, ["--waive", "--by", "A. Person", "--reason", "Urgent."])).toMatchObject({
      code: 0,
      text: expect.stringContaining("Waiver by A. Person"),
    });
    expect(await call(root, ["--commit", head])).toMatchObject({ code: 2 }); // the waiver is not committed
    const released = commit();
    expect((await call(root, ["--commit", released])).code).toBe(0);
    edit(join(root, "hooks/pre-tool-use.mjs"), (t) => `${t}\n`);
    expect((await call(root, ["--commit", commit()], { GITHUB_ACTIONS: "true" })).text).toContain("::error::Qualification: required-missing");
    expect((await call(root, ["--no-campaign", "--by", "A. Person", "--reason", "A blank line."])).code).toBe(2);
    expect(readRecord(root).entries).toHaveLength(2);
  });

  it("records the runs of this checkout only, under the declared configuration, with where they are kept", async () => {
    const { root } = checkout();
    const add = (dir: string) => call(root, ["--campaign", dir, "--by", "A. Person", "--reason", "A test.", "--raw", "Nowhere: a test."]);
    expect((await call(root, ["--campaign", replayed, "--by", "A. Person", "--reason", "A test."])).text).toContain("--raw");
    expect((await add(replayed)).text).toContain("declare the supported configuration");
    const declare = (model: string) =>
      editJson<QualificationRecord>(join(root, "qualification.json"), (r) => void (r.configuration = { harness: "replay", model }));
    declare("another");
    expect((await add(replayed)).text).toContain("replay with zai/glm-5.3-flash is not the configuration declared");
    declare(frozen.metadata.model);
    const stale = join(tmp(), "stale");
    cpSync(replayed, stale, { recursive: true });
    edit(join(stale, "run.json"), (t) => t.replace(frozenRun.manifest.config.engine.sha256, other));
    expect(await add(stale)).toMatchObject({ code: 2, text: "pass-1 is not a run of this checkout: engine.sha256" });
    expect(readRecord(root).entries).toHaveLength(1);

    // A failed campaign is recorded too, and stays.
    // Made under an earlier revision of the truth: it is read against this one.
    const kept = join(tmp(), "kept");
    cpSync(replayed, kept, { recursive: true });
    edit(join(kept, "run.json"), (t) => t.replace(/"revision": \d+/, '"revision": 1'));
    const { code, text } = await add(kept);
    expect(code).toBe(1);
    expect(text).toMatch(/^Qualification: failed\./);
    const [, made] = readRecord(root).entries as [Entry, Extract<Entry, { kind: "campaign" }>];
    expect(made.campaign).toMatchObject({ raw: "Nowhere: a test.", passes: [{ name: "pass-1", sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }] });
    expect(Object.keys(made.campaign.omitted!)).toEqual(["a", "b", "cases-2", "town-1", "town-2"]);
    expect(made.trace).toEqual(await traceOf());
    expect(offlineIssues(root)).toEqual([]);
  }, 240_000);
});

const commitOf = (root: string) => execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();

describe("the rules", () => {
  it("are written down as they are applied, and no waiver covers an unjustified conformity or a regression", () => {
    expect(Object.entries(THRESHOLDS).flatMap(([id, t]) => (t.waivable ? [] : [id]))).toEqual(["unjustified-c", "regression", "judge-regression"]);
    const guide = readFileSync(join(REPO, "CONTRIBUTING.md"), "utf8").replace(/\s+/g, " ");
    for (const { text } of Object.values(THRESHOLDS)) expect(guide.toLowerCase()).toContain(text.toLowerCase());
    for (const option of ["--campaign", "--reference", "--raw", "--no-campaign", "--waive", "--by", "--reason", "--advisory"]) expect(guide).toContain(option);
  });

  it("are not published, and no script of the package starts a campaign", () => {
    const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { files: string[]; scripts: Record<string, string> };
    expect(pkg.files).toContain("!scripts/qualify.*");
    expect(pkg.files.some((f) => f.includes("qualification"))).toBe(false);
    expect(JSON.stringify(pkg.scripts)).not.toContain("--execute");
    expect(existsSync(join(REPO, "qualification.json"))).toBe(true);
  });

  it("hold the frozen figures to the truth, not to what the model says of itself", async () => {
    const pass = (await evaluateRuns(truth, [clean])).passes[0] as MeasuredPass;
    expect((pass.stages.final as Measure).cases.find((c) => c.case === FOUND.case)!.outcome).toBe("defect-found");
  });
});
