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
  captureDifferences,
  collectorsOf,
  DRIFT,
  type Entry,
  GROUPS,
  type Group,
  groupHashes,
  type Groups,
  judgeCampaign,
  type Limit,
  main,
  offlineIssues,
  type QualificationRecord,
  readRecord,
  render,
  type Replay,
  residualCredentials,
  THRESHOLDS,
  type Trace,
  traceOf,
} from "../scripts/qualify.mjs";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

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
  const harness = { name: "replay", version: "1", command: [], model: frozen.metadata.model, reportedModels: [frozen.metadata.model] };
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
  dispense: (groups: Groups, t = trace, replay?: Replay): Entry => ({ ...signed, kind: "no-campaign", groups, trace: t, ...(replay ? { replay } : {}) }),
  limits: (limits: Limit[], groups = hashes()): Entry => ({ ...signed, kind: "limits", groups, limits }),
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

  it("refuses a session given twice, beside three distinct ones or not, before it counts as a mistake repeated", async () => {
    const [p1, p2, p3] = passes((run, n) => void (n === 1 && lose("manual")(run)));
    for (const runs of [
      [p1!, p1!, p1!],
      [p1!, p2!, p3!, structuredClone(p1!)],
    ])
      await expect(campaignFacts(truth, runs)).rejects.toThrow(/given more than once: pass-1/);
    const once = await campaignFacts(truth, [p1!, p2!, p3!]);
    expect(judgeCampaign(once, await campaign()).blocking).toEqual([]);
    // A record that holds one all the same says so.
    const twice = { ...once, passes: [...once.passes, once.passes[0]!] };
    expect(stateAfter(hashes(), entry.campaign(twice)).issues).toEqual([expect.stringContaining("given more than once: pass-1")]);
  });

  it("fails on what a pass cut short already got wrong", async () => {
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
      for (const c of ["7.1", "9.1"]) say(run, "cases/page-3", c, "C", ["second-reading", "final"]);
    });
    expect(Object.keys(traded.mistakes).length).toBeLessThanOrEqual(Object.keys((await campaign()).mistakes).length);
    expect(rules(judgeCampaign(traded))).toEqual(["unjustified-c", "judge-regression"]);
    expect(traded.passes[0]!.stages["first-draft"]["unjustified-c"]).toBeUndefined();
    expect(traded.passes[0]!.stages.final["unjustified-c"]).toBe(1);
  });
});

describe("against a reference", () => {
  it("reports an improvement, and passes", async () => {
    const better = await campaign((run) => say(run, "cases/page-3", "7.1", "C"));
    const { blocking, comparison } = judgeCampaign(better, await campaign());
    expect(blocking).toEqual([]);
    expect(comparison!.corrected).toEqual(["left-open cases/page-3 7.1 7.1-command-with-relevant-name"]);
    expect(comparison!.known.length).toBeGreaterThan(9);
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
      ["harness.provider", (run) => void (run.manifest.config.harness.provider = "another")],
      ["harness.format", (run) => void (run.manifest.config.harness.format = "another")],
      ["parameters.effort", (run) => void (run.manifest.config.parameters.effort = "high")],
      [`evidence.units.${unit}`, (run) => void (run.manifest.config.evidence.units[unit] = other)],
    ];
    for (const [field, edit] of edits) {
      const facts = await campaign((run) => [lose("manual"), edit].forEach((change) => change(run)));
      const verdict = judgeCampaign(facts, before);
      // A model that is not the one asked is a reason of its own, whatever the reference.
      const notComparable = verdict.notComparable.filter((n) => !n.includes(" was asked, "));
      expect({ ...verdict, notComparable }, field).toEqual({ blocking: [], notComparable: [field], comparison: null });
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
    const thrice = { ...before, passes: [1, 2, 3].map(() => before.passes[0]!) };
    expect(stateAfter(groups, entry.campaign(before), entry.campaign({ ...now, reference: thrice }, groups))).toMatchObject({
      outcome: "not-comparable",
      issues: [`entry 2: a session counts once, and is given more than once: pass-1 (${before.passes[0]!.startedAt})`],
      verdict: { notComparable: ["the reference has fewer than 3 complete and distinct passes"] },
    });
  });

  it("accepts no reference whose second reading is not whole: what it left open would pass for a known mistake", async () => {
    const before = await campaign();
    const groups = hashes({ engine: other });
    const now = await campaign(lose("manual"));
    expect(stateAfter(groups, entry.campaign(before), entry.campaign(now, groups)).outcome).toBe("failed");
    // Every batch answered, one entry the engine did not take: complete runs, and one partial reading.
    const partial = await campaign((run, n) => {
      if (n !== 2) return;
      lose("manual")(run);
      const reading = run.units[unit]!.judge!.reading!;
      reading.status = "partial";
      reading.criteria.notJudged = 1;
    });
    expect(partial.passes.map((p) => p.complete)).toEqual([true, true, true]);
    const state = stateAfter(groups, entry.campaign(before), entry.campaign({ ...now, reference: partial }, groups));
    expect(state).toMatchObject({ outcome: "not-comparable", ships: false, issues: [], verdict: { comparison: null } });
    expect(state.verdict!.notComparable).toEqual([expect.stringMatching(/^the second reading of the reference is not whole: pass-2: partial, /)]);
    // Nor one whose record says it is whole when an entry is missing.
    const gap = await campaign((run, n) => void (n === 3 && run.units[unit]!.judge!.reading!.entries.shift()));
    expect(judgeCampaign(now, gap).notComparable).toContainEqual(expect.stringMatching(/not whole: pass-3: .*left out/));
  });

  it("concludes nothing when another model answered than the one asked, unless its name is declared", async () => {
    const answeredBy = (...models: string[]) => campaign((run) => void (run.manifest.config.harness.reportedModels = models));
    const facts = await answeredBy(frozen.metadata.model, "something-else");
    const first = stateAfter(hashes(), entry.campaign(facts));
    expect(first).toMatchObject({ outcome: "not-comparable", ships: false, answeredBy: { models: [frozen.metadata.model, "something-else"] } });
    expect(render(first)).toContain(`${frozen.metadata.model} was asked, something-else answered`);
    // Never guessed, however close the name is.
    const short = await answeredBy("glm-5.3-flash");
    expect(judgeCampaign(short).notComparable).toHaveLength(1);
    const declared = { harness: "replay", model: frozen.metadata.model, reportedAs: ["glm-5.3-flash"] };
    expect(judgeCampaign({ ...short, declared }).notComparable).toEqual([]);
    const silent = stateAfter(hashes(), entry.campaign(await answeredBy("not exposed")));
    expect(silent.outcome).toBe("required-passed");
    expect(render(silent)).toContain("Model reported by the harness: not exposed; provider: not exposed.");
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

/** One mistake, where its name says it is: what a qualification must never lose sight of. */
const unread = { b: "prompts of b" };
const withB = (facts: CampaignFacts, mistakes: Record<string, number> = {}): CampaignFacts => {
  const copy = structuredClone(facts);
  copy.config.prompts.b = unread.b;
  copy.config.evidence.units.b = "captures of b";
  Object.assign(copy.mistakes, mistakes);
  return copy;
};

describe("nothing found is lost between two campaigns", () => {
  const [old, next, last] = [hashes(), hashes({ truth: other, engine: other }), hashes({ truth: other, pack: other })];
  const conformity = "unjustified-c b/accueil 6.2 6.2-link-with-silent-image";

  it("holds a unit left out to what the reference, read again, knows of it", async () => {
    const facts = await campaign();
    const before = withB(facts);
    const now = { ...facts, heldTo: other, omitted: unread };
    const reread = (mistakes: Record<string, number>) => ({ ...withB(facts, mistakes), heldTo: other });
    const given = (reference: CampaignFacts) => stateAfter(next, entry.campaign(before, old), entry.campaign({ ...now, reference }, next), entry.waive(next));

    // The revised truth turns an answer of the reference into an unjustified conformity.
    const found = given(reread({ [conformity]: 3 }));
    expect(found.verdict!.blocking).toEqual([{ rule: "unjustified-c", list: [conformity] }]);
    expect(found).toMatchObject({ outcome: "failed", ships: false });
    // So does one only a pass cut short gave, and a wrong answer its judge brought.
    const cut = reread({});
    cut.passes.push({ ...cut.passes[0]!, name: "pass-4", complete: false, unjustified: [conformity] });
    expect(given(cut).verdict!.blocking).toEqual([{ rule: "unjustified-c", list: [`pass-4, cut short: ${conformity}`] }]);
    const brought = { ...reread({ "missed b/accueil 6.2 logo": 3 }), introducedByJudge: { "missed b/accueil 6.2 logo": 3 } };
    expect(rules(given(brought).verdict!)).toEqual(["judge-regression"]);
    // What no threshold forbids is a known limit, of this campaign and for the next one.
    const held = stateAfter(next, entry.campaign(before, old), entry.campaign({ ...now, reference: reread({ "missed b/accueil 6.2 logo": 3 }) }, next));
    expect(held).toMatchObject({ outcome: "required-passed", ships: true, issues: [] });
    expect(held.limits!.unexplained).toContain("missed b/accueil 6.2 logo");
  });

  it("leaves no unit out that nobody read against the current truth", async () => {
    const facts = await campaign();
    const before = withB(facts, { "missed b/accueil 6.2 logo": 3 });
    const now = { ...facts, heldTo: other, omitted: unread };
    const scope = [{ rule: "scope", list: ["b: left out, and no campaign read it against the current truth"] }];
    const start = [entry.campaign(before, old), entry.campaign(now, next)];
    expect(stateAfter(next, ...start).verdict!.blocking).toEqual(scope);
    // A reference read again without it says nothing of it either.
    const partly = entry.campaign({ ...now, reference: { ...facts, heldTo: other } }, next);
    expect(stateAfter(next, start[0]!, partly).verdict!.blocking).toEqual(scope);
    // A person may ship it, once: the next campaign is told again, and what was known still is.
    for (const second of [start[1]!, partly]) {
      const state = stateAfter(last, start[0]!, second, entry.waive(next), entry.campaign(now, last));
      expect(state.verdict!.blocking).toEqual(scope);
      expect(state.verdict!.comparison!.known).toContain("missed b/accueil 6.2 logo");
    }
  });

  it("compares no unit with a reference that did not run it, or read it, under the same conditions", async () => {
    const found = "missed b/accueil 6.2 6.2-link-with-silent-image";
    const facts = await campaign();
    const moved = (c: CampaignFacts) => {
      const copy = structuredClone(c);
      copy.config.harness.version = "2";
      return copy;
    };
    const start = entry.campaign(withB(facts, { [found]: 3 }), old);
    // The candidate covers both units; the reference was run again on the first one only.
    const given = (now: CampaignFacts, reference: CampaignFacts) => stateAfter(next, start, entry.campaign({ ...now, reference }, next));
    const partly = given(moved(withB(facts, { [found]: 3 })), moved(facts));
    expect(partly).toMatchObject({ outcome: "not-comparable", ships: false });
    expect(partly.verdict).toMatchObject({ blocking: [], comparison: null });
    expect(partly.verdict!.notComparable).toEqual(["b: no campaign ran it under this configuration, so the reference says nothing of it"]);
    const reread = (c: CampaignFacts) => ({ ...structuredClone(c), heldTo: other });
    expect(given(reread(withB(facts, { [found]: 3 })), reread(facts)).verdict!.notComparable).toEqual([
      "b: no campaign read it against the current truth, so the reference says nothing of it",
    ]);
    // Run again on both, the defect is a known one.
    const whole = given(moved(withB(facts, { [found]: 3 })), moved(withB(facts, { [found]: 3 })));
    expect(whole).toMatchObject({ outcome: "required-passed", ships: true });
    expect(whole.verdict!.comparison!.known).toContain(found);
  });

  it("leaves no unit out that nobody ran under the configuration of the campaign", async () => {
    const asked = {
      harness: (c: CampaignFacts["config"]) => void Object.assign(c.harness, { model: "B", reportedModels: ["B"] }),
      effort: (c: CampaignFacts["config"]) => void (c.parameters.effort = "high"),
      corpus: (c: CampaignFacts["config"]) => void (c.evidence.corpus = other),
    };
    for (const [name, change] of Object.entries(asked)) {
      const facts = await campaign();
      const before = withB(facts, { "missed b/accueil 6.2 logo": 3 });
      const mine = structuredClone(facts);
      change(mine.config);
      const now = { ...mine, omitted: unread };
      const scope = { rule: "scope", list: ["b: left out, and no campaign ran it under this configuration"] };
      // The reference run again without it, then the next campaign once a person waived that one.
      const again = stateAfter(hashes({ engine: other }), entry.campaign(before), entry.campaign({ ...now, reference: mine }, hashes({ engine: other })));
      expect(again, name).toMatchObject({ outcome: "failed", ships: false });
      expect(again.verdict!.blocking, name).toEqual([scope]);
      const waived = hashes({ engine: other });
      const next = stateAfter(
        hashes({ skill: other }),
        entry.campaign(before),
        entry.campaign(now, waived),
        entry.waive(waived),
        entry.campaign(now, hashes({ skill: other })),
      );
      expect(next.verdict!.blocking, name).toEqual([scope]);
      // What was known of it is not forgotten, and running it under that configuration settles it.
      expect(next.verdict!.comparison!.known, name).toContain("missed b/accueil 6.2 logo");
      const whole = withB(mine);
      expect(judgeCampaign({ ...now }, whole).blocking, name).toEqual([]);
    }
  });

  it("knows the unit of a page whatever its name begins with", async () => {
    // cases/page-4 is judged in cases-2, cases/page-2 in cases.
    const facts = await campaign();
    const missed = "missed cases/page-4 3.2 3.2-regular-text-fails-one-test";
    const before = structuredClone(facts);
    before.config.prompts["cases-2"] = "prompts";
    before.config.evidence.units["cases-2"] = "captures";
    before.mistakes[missed] = 3;
    const { blocking, comparison } = judgeCampaign({ ...facts, omitted: { "cases-2": "prompts" } }, before);
    expect(blocking).toEqual([]);
    expect(comparison!.corrected).toEqual([]);
    expect(comparison!.known).toContain(missed);
  });

  it("sees a defect lost behind one the reference charged twice", async () => {
    const at = `${FOUND.scope} ${FOUND.criterion} ${FOUND.case}`;
    const twice = structuredClone(await campaign());
    twice.mistakes[`charged-twice ${at}`] = 1;
    for (const [kind, change] of [
      ["left-open", lose("manual")],
      [
        "misclassified",
        (run: Run) => void run.units[unit]!.final!.scopes[FOUND.scope]![FOUND.criterion]!.findings.forEach((f) => Object.assign(f, { tests: ["8.9.9"] })),
      ],
    ] as const) {
      const { blocking } = judgeCampaign(await campaign(change), twice);
      expect(blocking.find((b) => b.rule === "regression")?.list, kind).toContainEqual(expect.stringContaining(`${kind} ${at}`));
    }
    // Charged twice again, it is the same mistake; found twice where it was missed, none is added.
    const again = structuredClone(twice);
    again.mistakes[`charged-twice ${at}`] = 3;
    expect(judgeCampaign(again, twice).blocking).toEqual([]);
    const missed = structuredClone(await campaign());
    missed.mistakes[`missed ${at}`] = 3;
    expect(judgeCampaign(again, missed).blocking).toEqual([]);
    // Lost and charged twice by different passes of the reference: both were known.
    const both = structuredClone(twice);
    both.mistakes[`left-open ${at}`] = 1;
    expect(judgeCampaign(await campaign(lose("manual")), both).blocking).toEqual([]);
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

  it("goes without a campaign when the collectors changed only if a replay finds what the captures hold", async () => {
    const start = entry.campaign(await campaign());
    const groups = hashes({ engine: other, collectors: other });
    const replay: Replay = { browser: "chromium 1", captures: 31, differences: [] };
    const withReplay = (r?: Replay) => stateAfter(groups, start, entry.dispense(groups, trace, r));
    expect(withReplay(replay)).toMatchObject({ outcome: "not-required", ships: true, issues: [] });
    expect(withReplay()).toMatchObject({ outcome: "required-missing", issues: [expect.stringContaining("no replay shows")] });
    expect(withReplay({ ...replay, captures: 0 }).ships).toBe(false);
    const drifted = withReplay({ ...replay, differences: ["a/accueil-00-start probes.json tabStops"] });
    expect(drifted).toMatchObject({ ships: false, issues: [expect.stringContaining("a/accueil-00-start probes.json tabStops")] });
  });

  it("names the known limits nobody explained, and keeps a reason as long as its mistake", async () => {
    const facts = await campaign();
    const known = Object.keys(facts.mistakes);
    const [one, ...others] = known as [string, ...string[]];
    const start = entry.campaign(facts);
    const bare = stateAfter(hashes(), start);
    expect(bare).toMatchObject({ ships: true, limits: { explained: {}, unexplained: known } });
    expect(render(bare)).toContain(`Known limits: ${known.length}, 0 with a reason. UNEXPLAINED, ${known.length}: `);
    // One reason for a list of them, each named.
    const given = entry.limits([
      { ids: others, reason: "The page shows no evidence of it." },
      { ids: [one], reason: "Accepted until #1." },
    ]);
    const explained = stateAfter(hashes(), start, given);
    expect(explained).toMatchObject({ ships: true, issues: [], limits: { unexplained: [] } });
    expect(explained.limits!.explained[one]).toBe("Accepted until #1.");
    expect(render(explained)).toContain(`Known limits: ${known.length}, ${known.length} with a reason.`);
    expect(render(explained)).not.toContain("UNEXPLAINED");

    // The next campaign corrects one and brings another: the first reason goes, the second is missing.
    const next = hashes({ engine: other });
    const changed = structuredClone(facts);
    delete changed.mistakes[one];
    changed.mistakes["false-positive cases/page-1 9.9 new"] = 1;
    const later = stateAfter(next, start, given, entry.campaign(changed, next));
    expect(later.limits!.unexplained).toEqual(["false-positive cases/page-1 9.9 new"]);
    expect(Object.keys(later.limits!.explained).sort()).toEqual([...others].sort());
    const dispensed = hashes({ pack: other });
    expect(stateAfter(dispensed, start, given, entry.dispense(dispensed)).limits!.unexplained).toEqual([]);

    const wrong = (limits: unknown) => stateAfter(hashes(), start, entry.limits(limits as Limit[])).issues;
    expect(wrong([{ ids: ["all of them"], reason: "x" }])).toEqual([expect.stringContaining("no pass of the campaign made all of them")]);
    expect(wrong([{ ids: [one], reason: " " }])).toEqual([expect.stringContaining("a reason")]);
    expect(wrong([{ reason: "Everything." }])).toEqual([expect.stringContaining("one by one")]);
    expect(stateAfter(next, start, entry.limits([{ ids: [one], reason: "x" }], next)).issues).toEqual([expect.stringContaining("no campaign left")]);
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
      ...["src", "pnpm-lock.yaml"],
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
    expect(assess(readRecord(), await groupHashes()).issues).toEqual([]);
    const { root } = checkout();
    edit(join(root, "scripts/ultra11y.mjs"), (t) => `${t}\n`);
    expect(await call(root, ["--advisory"], { GITHUB_ACTIONS: "true" })).toMatchObject({
      code: 0,
      text: expect.stringContaining("::notice::Nothing here blocks this change. The next release"),
    });
  });

  it("sees a change of each group, and none in the version a release writes", async () => {
    const { root } = checkout();
    const before = await groupHashes(root);
    expect(before).toEqual(await groupHashes(REPO, { configuration: null }));
    const moved = async () => {
      const now = await groupHashes(root);
      return GROUPS.filter((g) => now[g] !== before[g]);
    };

    execFileSync(process.execPath, ["scripts/sync-version.mjs", "99.1.0"], { cwd: root });
    edit(join(root, "scripts/ultra11y.mjs"), (t) => t.replace(/\nvar VERSION = "[^"]+"/, '\nvar VERSION = "99.1.0"'));
    expect(readFileSync(join(root, "skills/ultra11y/SKILL.md"), "utf8")).toContain("version: 99.1.0");
    expect(await moved()).toEqual([]);

    const files: Record<Group, string> = {
      engine: "scripts/ultra11y.mjs",
      pack: "src/data/standards/rgaa.json",
      skill: "skills/ultra11y/references/judgment.md",
      harness: "scripts/judgment-run.mjs",
      collectors: "src/probes.ts",
      model: "qualification.json",
      corpus: "tests/fixtures/rgaa-golden/cases/page-1.html",
      truth: "tests/fixtures/rgaa-golden/truth/traps.json",
    };
    for (const g of GROUPS) {
      const file = join(root, files[g]);
      const kept = readFileSync(file, "utf8");
      if (g === "model") editJson<QualificationRecord>(file, (r) => void (r.configuration = { harness: "h", model: "another" }));
      else if (g === "collectors") writeFileSync(file, kept.replace("PROBES_VERSION = 2", "PROBES_VERSION = 3"));
      else writeFileSync(file, `${kept}\n`);
      expect(await moved(), g).toEqual([g]);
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

  it("finds the collectors by their imports, whatever the file, and nothing that only reads what they record", async () => {
    const { root } = checkout();
    const { files, code } = await collectorsOf(root);
    for (const f of ["probes", "journey-run", "scan-local", "snapshot", "collector", "behaviour", "media", "axe-engine"])
      expect(files).toContain(`src/${f}.ts`);
    for (const f of ["report", "adjudicate", "audit", "cli", "verdict-support"]) expect(files).not.toContain(`src/${f}.ts`);
    // A comment changes nothing; a new module is seen as soon as a collector uses it.
    writeFileSync(join(root, "src/new-probe.ts"), "export const WATCHED = 'this';\n");
    edit(join(root, "src/collector.ts"), (t) => `// Another comment.\n${t}`);
    expect((await collectorsOf(root)).code).toBe(code);
    edit(join(root, "src/held-writes.ts"), (t) =>
      `import { WATCHED } from "./new-probe.js";\n${t}`.replace(/(export async function gateWrites\(.*\{\n)/, "$1  console.log(WATCHED);\n"),
    );
    expect((await collectorsOf(root)).files).toContain("src/new-probe.ts");
  });

  it("compares two recordings but for their clocks, and knows when a drift is over", () => {
    const { root } = checkout();
    const frozenAt = join(REPO, "tests/fixtures/rgaa-golden/rendered");
    const live = join(root, "tests/fixtures/rgaa-golden/rendered");
    const at = (file: string) => join(live, "b/.ultra11y/pages/accueil-00-start", file);
    expect(captureDifferences(live, frozenAt)).toEqual([]);
    editJson<{ capturedAt: string }>(at("meta.json"), (m) => void (m.capturedAt = "2027-01-01T00:00:00Z"));
    editJson<{ windowMs: number }>(at("scripts.json"), (m) => void (m.windowMs = 1));
    editJson<{ reflowZoom: { detail: string; msg: { params: { px: number } } }[] }>(at("probes.json"), (p) => {
      const [hit] = p.reflowZoom;
      hit!.msg.params.px = 12;
      hit!.detail = hit!.detail.replace("by 90px", "by 12px");
    });
    expect(captureDifferences(live, frozenAt)).toEqual([]);
    editJson<{ tabStops: unknown[] }>(at("probes.json"), (p) => void p.tabStops.pop());
    rmSync(at("sr.json"));
    expect(captureDifferences(live, frozenAt)).toEqual(["b/accueil-00-start probes.json tabStops", "b/accueil-00-start sr.json"]);
    expect(captureDifferences(live, frozenAt, { files: ["dom.html"] })).toEqual([]);

    for (const { since, why, what } of DRIFT) {
      expect(Date.parse(since), why).not.toBeNaN();
      expect(why).toMatch(/#\d+/);
      expect(what.length).toBeGreaterThan(0);
    }
    // Only while there is a drift to speak of: a recording empties the list.
    for (const name of DRIFT.slice(0, 1).flatMap((d) => d.what.slice(0, 1))) {
      const [capture] = name.split(" ") as [string];
      const meta = join(live, capture.replace(/([^/]+)$/, ".ultra11y/pages/$1"), "meta.json");
      editJson<{ capturedAt: string }>(meta, (m) => void (m.capturedAt = "2027-01-01T00:00:00Z"));
      expect(offlineIssues(root)).toContain(`${capture}: recorded again, so it no longer drifts: empty its entry of DRIFT in scripts/qualify.mjs`);
    }
  });

  it("replays the reference before it lets a change of the collectors go", async () => {
    const { root } = checkout();
    const start = { ...entry.campaign(await campaign(), await groupHashes(root)), trace: await traceOf() };
    editJson<QualificationRecord>(join(root, "qualification.json"), (r) => void r.entries.push(start));
    edit(join(root, "src/probes.ts"), (t) => t.replace("PROBES_VERSION = 2", "PROBES_VERSION = 3"));
    const same: Replay = { browser: "chromium 1", captures: 31, differences: [] };
    const replay = vi.fn(async () => same);
    const args = ["--no-campaign", "--by", "A. Person", "--reason", "A test."];
    expect(await main(args, { root, env: {}, log: () => {}, error: () => {}, replay })).toBe(0);
    expect(replay).toHaveBeenCalledOnce();
    expect(readRecord(root).entries.at(-1)).toMatchObject({ kind: "no-campaign", replay: same });
  }, 240_000);

  it("names an expected verdict that moved on an existing case, golden pages included, until a revision gives it its line", () => {
    const { root, commit } = checkout();
    const reference = join(root, "tests/fixtures/rgaa-golden");
    type Case = { id: string; status: string; subject?: unknown; forbids?: unknown[] };
    const moved = () => offlineIssues(root).filter((i) => i.includes("and no revision has a line"));
    expect(moved()).toEqual([]);
    editJson<{ cases: Case[] }>(join(reference, "truth/b.json"), (t) => void (t.cases.find((c) => c.id === "logo-link")!.status = "C"));
    editJson<{ criteria: Record<string, { verdict: string }> }>(join(reference, "non-conforme.expected.json"), (t) => void (t.criteria["1.1"]!.verdict = "C"));
    editJson<{ traps: Case[] }>(join(reference, "truth/traps.json"), (t) => {
      t.traps.find((c) => c.id === "6.2-link-with-silent-image")!.forbids!.pop();
      // What is added takes nothing back, and prose states nothing.
      Object.assign(t.traps.find((c) => c.id === "6.2-link-with-image-and-text")!, {
        reason: "Said better.",
        noFix: "open: named later.",
        subject: { selector: "#logo", count: 1 },
      });
    });
    const named = [
      "truth/traps.json: 6.2-link-with-silent-image no longer states the same forbidden outcome, and no revision has a line « 6.2-link-with-silent-image: <why> »",
      "truth/b.json: b/logo-link no longer states the same verdict, and no revision has a line « b/logo-link: <why> »",
      "non-conforme.expected.json: non-conforme/1.1 no longer states the same verdict, and no revision has a line « non-conforme/1.1: <why> »",
    ].map((i) => `tests/fixtures/rgaa-golden/${i}`);
    expect(moved()).toEqual(named);
    commit();
    expect(moved()).toEqual(named); // the commit before still tells
    const seal = (change: string) => editJson<{ revisions: { change: string }[] }>(join(reference, "reference.json"), (m) => void m.revisions.push({ change }));
    seal("The verdicts of b/logo-link and of a golden page were read again.");
    expect(moved()).toEqual(named); // a mention is no line of its own
    seal("Read again.\n- b/logo-link: the link has a name.\n- non-conforme/1.1: it is decorative.\n- 6.2-link-with-silent-image: 6.1 may be charged.");
    expect(moved()).toEqual([]);
  });

  it("tells a change of the truth that comes with one of the engine, and blocks nothing for it", async () => {
    const { root, commit } = checkout();
    const blank = (file: string) => edit(join(root, file), (t) => `${t}\n`);
    const warned = async () => (await call(root, ["--advisory"], { GITHUB_ACTIONS: "true" })).text.split("\n").filter((l) => l.startsWith("::warning::"));
    blank("src/cli.ts");
    commit();
    expect(await warned()).toEqual([]);
    blank("src/cli.ts");
    blank("tests/fixtures/rgaa-golden/truth/a.json");
    commit();
    expect(await warned()).toEqual([expect.stringMatching(/moves the truth \(truth\/a\.json\) and the engine \(src\/cli\.ts\) together/)]);
    expect(offlineIssues(root).join("\n")).not.toContain("together");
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
  it("refuse a credential left in a recorded command, whoever redacted it", () => {
    for (const left of [
      '-H "Authorization:<secret> EXAMPLE_ONLY_12345"',
      '-H "Cookie: <secret> sid=EXAMPLE_ONLY_12345"',
      "-H Cookie: <secret> sid=EXAMPLE_ONLY_12345",
      "-H 'Authorization:Bearer EXAMPLE_ONLY_12345'",
      '--config {"Authorization":"<secret> EXAMPLE_ONLY_12345"}',
      "--api-key EXAMPLE_ONLY_12345",
      "--base-url https://user:EXAMPLE_ONLY_12345@host.example/v1",
    ])
      expect(residualCredentials(`judge ${left} --model m`), left).toHaveLength(1);
    for (const clean of [
      '-H "Authorization: Bearer <secret>" --max-tokens 4096',
      '-H "Cookie: <secret> <secret>" --session --model auth',
      '--config {"API_KEY":"<secret>","max_tokens":4096} --no-session-persistence run',
      "--api-key <secret> run --base-url https://auth.example.org/v1?version=2",
    ])
      expect(residualCredentials(`judge ${clean}`), clean).toEqual([]);
  });

  it("are written down as they are applied, and no waiver covers an unjustified conformity or a regression", () => {
    expect(Object.entries(THRESHOLDS).flatMap(([id, t]) => (t.waivable ? [] : [id]))).toEqual(["unjustified-c", "regression", "judge-regression"]);
    const guide = readFileSync(join(REPO, "CONTRIBUTING.md"), "utf8").replace(/\s+/g, " ");
    for (const { text } of Object.values(THRESHOLDS)) expect(guide.toLowerCase()).toContain(text.toLowerCase());
    for (const option of [
      "--limits",
      "reportedAs",
      "--provider",
      "--campaign",
      "--reference",
      "--raw",
      "--no-campaign",
      "--waive",
      "--by",
      "--reason",
      "--advisory",
    ])
      expect(guide).toContain(option);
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
