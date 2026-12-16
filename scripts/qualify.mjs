#!/usr/bin/env node
// DEV-ONLY (not published). May this commit be released? (#277). Deterministic: no model is called.
//
//   node scripts/qualify.mjs [--commit <sha>] [--json]     the release check: exits 1 when it must not ship
//   node scripts/qualify.mjs --advisory                    CI: fails on the offline part only, and
//                                                          says what the next release will need
// and, to add an entry to qualification.json (never edited, never removed):
//   --campaign <run dir>… --raw "<where the outputs are kept>" [--reference <run dir>]…
//   --no-campaign                                          the change reaches nothing the judge reads
//   --waive                                                a person takes the decision
// each with --by "<person>" --reason "<why>".
//
// What is hashed, by group, tells what moved since the last qualified state. The record keeps facts,
// not conclusions: the thresholds below are applied to them again at every check. The runs come from
// scripts/judgment-run.mjs and every figure from scripts/judgment-eval.mjs.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { differences, evaluateRuns, loadRun, loadTruth, measure, mistakes, QUALIFICATION_PASSES } from "./judgment-eval.mjs";
import { configOf, digest, FROZEN, planRun, promptsOf, recordedCommand, replayJudge, runPass, scrub, STAGES } from "./judgment-run.mjs";
import { hashCorpus, integrityIssues, loadReference } from "./reference-corpus.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = "qualification.json";
const REFERENCE = "tests/fixtures/rgaa-golden";
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha256 = (data) => createHash("sha256").update(typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data)).digest("hex");

// ---- what moved ----------------------------------------------------------------------------

/** What a qualification is about. The engine is read as it ships: the pack and the prompts it
 *  writes are in its bundle, so a change of theirs shows on both lines. This script is in none: its
 *  thresholds are applied to the recorded facts at every check. */
const FILES = {
  engine: ["scripts/ultra11y.mjs", "dist"],
  pack: ["src/data"],
  skill: ["skills", "src/orchestrate-templates.ts"],
  harness: ["hooks", ".opencode", "scripts/judgment-run.mjs", "scripts/judgment-eval.mjs", "scripts/reference-corpus.mjs", "scripts/trap-catalogue.mjs", "tests/fixtures/judgment-benchmark"],
};
export const GROUPS = [...Object.keys(FILES), "model", "corpus", "truth"];
/** What no deterministic trace can clear: only a campaign, or its outputs read again, can. */
const NEVER_DISPENSED = ["model", "corpus", "truth"];

/** The release commit only writes the new version: it is not a change (scripts/sync-version.mjs). */
const unversioned = (file, text) => (file.endsWith("SKILL.md") ? text.replace(/(\n[ \t]+version:[ \t]*)[^\n]+/, "$1") : text.replace(/(VERSION = ")[^"]+"/g, '$1"'));

function filesUnder(root, path) {
  const at = join(root, path);
  if (statSync(at).isFile()) return [path];
  return readdirSync(at, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name !== ".DS_Store")
    .map((e) => relative(root, join(e.parentPath, e.name)).split(sep).join("/"))
    .filter((f) => !/^skills\/[^/]+\/scripts\//.test(f)) // copies of the bundle
    .sort();
}

export function groupHashes(root = REPO, { configuration } = readRecord(root)) {
  const { corpus, truth } = hashCorpus(join(root, REFERENCE));
  const hashOf = (paths) => sha256(paths.flatMap((p) => filesUnder(root, p)).map((f) => `${f} ${sha256(unversioned(f, readFileSync(join(root, f), "utf8")))}\n`).join(""));
  return { ...Object.fromEntries(Object.entries(FILES).map(([g, paths]) => [g, hashOf(paths)])), model: sha256(configuration), corpus, truth };
}

const changedGroups = (a, b) => GROUPS.filter((g) => a?.[g] !== b[g]);

/** Everything the engine shows a judge and does with its answers, without a model: what the three
 *  phases hand over, on the whole reference before any answer and on the frozen answers after it,
 *  then those answers through the whole chain, down to the figures. */
export async function traceOf() {
  const plans = planRun();
  const frozen = json(FROZEN);
  const { unit } = frozen.metadata;
  const dir = mkdtempSync(join(tmpdir(), "ultra11y-trace-"));
  try {
    const out = join(dir, "run");
    runPass({ out, name: "trace", plans: { [unit]: plans[unit] }, judge: replayJudge(frozen), harness: { name: "replay", version: "", command: [], model: "" } });
    const run = loadRun(out);
    const { passes } = await evaluateRuns(loadTruth(), [run]);
    const stages = STAGES.map((s) => [run.units[unit][s].grid, run.units[unit][s].scopes, [...mistakes(passes[0].stages[s]).keys()]]);
    return { prompts: sha256([plans, run.manifest.handed]), chain: sha256([stages, run.units[unit].judge.reading.entries, run.units[unit].judge.trial]) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- the facts of a campaign ---------------------------------------------------------------

/** `missed b/accueil 6.2 <case>`: what is wrong, then where. */
const split = (name) => [name.slice(0, name.indexOf(" ")), name.slice(name.indexOf(" ") + 1)];
const unitOf = (name) => /^[^\s/]+/.exec(split(name)[1])[0];
/** A question left open is less than a wrong answer. */
const OPEN = ["left-open", "not-covered", "without-evidence"];
const weight = (name) => (OPEN.includes(split(name)[0]) ? 1 : 2);

/** The mistakes of `after` where `before` had none, or only a question left open. */
function worse(before, after) {
  const had = new Map();
  for (const n of before) had.set(split(n)[1], Math.max(had.get(split(n)[1]) ?? 0, weight(n)));
  return after.filter((n) => weight(n) > (had.get(split(n)[1]) ?? 0));
}
const countOf = (lists) => {
  const out = {};
  for (const n of lists.flat().sort()) out[n] = (out[n] ?? 0) + 1;
  return out;
};

/** What the second reading of a run does not say: an entry, a status or a finding of the first
 *  draft it left out, or read in another state. The engine's own counts cannot show the latter. */
function readingGaps(run) {
  return Object.entries(run.units).flatMap(([unit, u]) => {
    if (u.judge?.status !== "present" || !u["first-draft"]) return [`${unit}: no second reading`];
    const read = new Map(u.judge.reading.entries.map((e) => [e.criterion, e.first]));
    return Object.entries(u["first-draft"].grid).flatMap(([id, draft]) => {
      const first = read.get(id);
      if (!first) return [`${unit} ${id}: left out`];
      if (first.status !== draft.status) return [`${unit} ${id}: read as ${first.status}, the first draft says ${draft.status}`];
      return first.findings.length === draft.findings ? [] : [`${unit} ${id}: ${first.findings.length} finding(s) read of ${draft.findings}`];
    });
  });
}

const fraction = (r) => (r ? `${r.n}/${r.d}` : "absent");

/** The C and NA without support of a pass that did not go to its end, in the units that did. */
async function unjustifiedIn(truth, { units }) {
  const finals = Object.fromEntries(Object.entries(units).flatMap(([u, s]) => (s.final ? [[u, s.final]] : [])));
  return [...mistakes(await measure(truth, finals)).keys()].filter((n) => /^unjustified-/.test(n));
}

/** What the record keeps of the passes of one configuration. `digests`: one per run. */
export async function campaignFacts(truth, runs, digests = []) {
  const report = await evaluateRuns(truth, runs);
  const foreign = report.passes.find((p) => p.status !== "measured");
  if (foreign) throw new Error(`${foreign.name}: ${foreign.reason}`);
  const keys = (p, stage) => (p.stages[stage].status === "present" ? [...mistakes(p.stages[stage]).keys()] : []);
  const whole = report.passes.filter((p) => p.complete && p.stages.final.status === "present");
  const [{ config }] = report.passes;
  const cutShort = await Promise.all(report.passes.map((p, i) => (whole.includes(p) ? undefined : unjustifiedIn(truth, runs[i]))));
  return {
    config: { ...config, prompts: Object.fromEntries(Object.entries(config.prompts).map(([u, p]) => [u, sha256(p)])) },
    heldTo: sha256([truth.identity.truth, ...["judgment-eval.mjs", "trap-catalogue.mjs"].map((f) => sha256(readFileSync(join(REPO, "scripts", f))))]),
    // Between the passes themselves: they are then no repetition of anything.
    differences: [...new Set(runs.slice(1).flatMap((r) => differences(config, r.manifest.config).map((d) => d.field)))],
    passes: report.passes.map((p, i) => ({
      name: p.name,
      startedAt: p.startedAt,
      ...(digests[i] ? { sha256: digests[i] } : {}),
      complete: whole.includes(p),
      ...(cutShort[i] ? { unjustified: cutShort[i] } : {}),
      reading: { status: p.judge.status, criteria: fraction(p.judge.criteria), cells: fraction(p.judge.cells), findings: fraction(p.judge.findings), trial: fraction(p.judge.trial.judged), gaps: readingGaps(runs[i]) },
      stages: Object.fromEntries(STAGES.map((s) => [s, countOf([keys(p, s).map((n) => split(n)[0])])])),
    })),
    mistakes: countOf(whole.map((p) => keys(p, "final"))),
    introducedByJudge: countOf(whole.map((p) => worse(keys(p, "first-draft"), keys(p, "final")))),
    figures: Object.fromEntries(Object.entries(report.groups[0].spread ?? {}).map(([name, s]) => [name, s.passes.map(fraction)])),
  };
}

// ---- the thresholds ------------------------------------------------------------------------

/** What blocks a release. `waivable`: a named person may decide otherwise. `curable`: more passes on
 *  the same state can answer it; the others stay, whatever the next campaign says. */
export const THRESHOLDS = {
  passes: { text: `at least ${QUALIFICATION_PASSES} complete passes of one configuration`, waivable: true, curable: true },
  scope: { text: "a unit left out of the campaign receives what it received in the reference", waivable: true, curable: true },
  "second-reading": { text: "the second reading answers for every status and every finding of the first draft", waivable: true, curable: true },
  "unjustified-c": { text: "no unjustified conformity, in any pass", waivable: false, curable: false },
  "unjustified-na": { text: "no unjustified « not applicable » the reference did not have, in any pass", waivable: true, curable: false },
  regression: { text: "no mistake repeated over two passes or more that no pass of the reference made", waivable: false, curable: false },
  "judge-regression": { text: "no wrong answer the second reading or the trial brought, repeated over two passes or more", waivable: false, curable: false },
};
const REPEATED = 2;
/** What has to be the same for two campaigns to be compared. The engine, the pack, the skill and the
 *  prompts are what is under test; everything else that differs forbids a conclusion. */
const SAME = /^(evidence\.(?!revision)|harness\.|parameters\.|phases\.)/;
const kinds = (names) => countOf([names.map((n) => split(n)[0])]);

/** One run given twice is no second session. */
const sessionsOf = ({ passes }) => new Set(passes.filter((p) => p.complete).map((p) => `${p.name} ${p.startedAt}`)).size;

/** The facts of a campaign held to the thresholds, against the reference campaign when there is one. */
export function judgeCampaign(now, before) {
  const blocking = [];
  const block = (rule, list) => list.length && blocking.push({ rule, list });
  const complete = now.passes.filter((p) => p.complete);
  const sessions = sessionsOf(now);
  if (sessions < QUALIFICATION_PASSES) block("passes", [`${sessions} complete and distinct of ${now.passes.length}`]);
  const full = (f) => f.split("/")[0] === f.split("/")[1];
  block("second-reading", complete.flatMap(({ name, reading: r }) => [
    ...(r.status === "complete" && [r.criteria, r.cells, r.findings, r.trial].every(full) ? [] : [`${name}: ${r.status}, ${r.criteria} criteria, ${r.cells} cells, ${r.findings} findings, ${r.trial} claims on trial`]),
    ...r.gaps.map((g) => `${name}: ${g}`),
  ]));
  block("scope", Object.entries(now.omitted ?? {}).filter(([u, prompts]) => before?.config.prompts[u] !== prompts).map(([u]) => `${u}: left out, and ${before ? "what it receives changed" : "there is no reference"}`));

  const units = Object.keys(now.config.evidence.units);
  const mine = (record) => Object.fromEntries(Object.entries(record).filter(([u]) => units.includes(u)));
  const notComparable = [...now.differences.map((f) => `between the passes: ${f}`)];
  if (before) {
    const evidence = { ...before.config.evidence, units: mine(before.config.evidence.units) };
    notComparable.push(...differences({ ...before.config, evidence }, now.config).map((d) => d.field).filter((f) => SAME.test(f)));
    if (before.heldTo !== now.heldTo) notComparable.push("the truth or the evaluator changed: read the outputs of the reference again (--reference)");
    notComparable.push(...before.differences.map((f) => `between the passes of the reference: ${f}`));
    if (sessionsOf(before) < QUALIFICATION_PASSES) notComparable.push(`the reference has fewer than ${QUALIFICATION_PASSES} complete and distinct passes`);
  }
  const reference = before && !notComparable.length ? Object.keys(before.mistakes).filter((n) => units.includes(unitOf(n))) : undefined;
  const all = Object.keys(now.mistakes);
  const of = (kind) => all.filter((n) => split(n)[0] === kind);
  const repeated = (counts) => (n) => counts[n] >= REPEATED;
  // What a pass cut short already got wrong is no known limit, but it is wrong all the same.
  const cutShort = (kind, kept = () => true) => now.passes.flatMap((p) => (p.unjustified ?? []).filter((n) => split(n)[0] === kind && kept(n)).map((n) => `${p.name}, cut short: ${n}`));
  const unknown = (n) => !reference?.includes(n);
  block("unjustified-c", [...of("unjustified-c"), ...cutShort("unjustified-c")]);
  block("unjustified-na", [...of("unjustified-na").filter(unknown), ...cutShort("unjustified-na", unknown)]);
  block("judge-regression", Object.keys(now.introducedByJudge).filter((n) => weight(n) === 2).filter(repeated(now.introducedByJudge)));
  let comparison = null;
  if (reference) {
    const lost = worse(reference, all);
    // Same prompts, same evidence: the judgement moved. Otherwise what it was handed did.
    const source = (n) => (before.config.prompts[unitOf(n)] === now.config.prompts[unitOf(n)] ? "judgement" : "evidence or instructions");
    block("regression", lost.filter(repeated(now.mistakes)).map((n) => `${n} (${source(n)})`));
    comparison = {
      corrected: reference.filter((n) => !now.mistakes[n]),
      added: all.filter((n) => !reference.includes(n)),
      known: all.filter((n) => reference.includes(n)),
      once: lost.filter((n) => now.mistakes[n] < REPEATED),
      oftener: all.filter((n) => reference.includes(n) && now.mistakes[n] > before.mistakes[n]),
    };
  }
  return { blocking, notComparable, comparison };
}

/** The next reference: the campaign, and the units it left out as the previous one knew them. */
function inherit(now, before) {
  const left = Object.keys(now.omitted ?? {});
  if (!left.length || !before) return now;
  const { prompts, evidence } = now.config;
  const pick = (record) => Object.fromEntries(Object.entries(record).filter(([u]) => left.includes(u)));
  return {
    ...now,
    config: { ...now.config, prompts: { ...pick(before.config.prompts), ...prompts }, evidence: { ...evidence, units: { ...pick(before.config.evidence.units), ...evidence.units } } },
    mistakes: { ...Object.fromEntries(Object.entries(before.mistakes).filter(([n]) => left.includes(unitOf(n)))), ...now.mistakes },
  };
}

// ---- the record ----------------------------------------------------------------------------

export const readRecord = (root = REPO) => json(join(root, RECORD));

const blocks = (verdict, property) => verdict?.blocking.some((b) => !THRESHOLDS[b.rule][property]) ?? false;

function outcomeOf({ verdict, dispensed, waiver }) {
  const outcome = verdict
    ? verdict.blocking.length
      ? "failed"
      : verdict.notComparable.length
        ? "not-comparable"
        : "required-passed"
    : dispensed && outcomeOf(dispensed.from).ships
      ? "not-required"
      : "required-missing";
  const passed = outcome === "required-passed" || outcome === "not-required";
  const waived = !passed && Boolean(waiver) && !blocks(verdict, "waivable");
  return { outcome, waived, ships: passed || waived };
}

/** Running again until it passes is not a qualification: a failure that is no accident of a run
 *  stays, and a campaign cut short takes nothing back from one that passed. */
const standing = (verdict) => (!verdict ? -1 : blocks(verdict, "curable") ? 2 : verdict.blocking.length ? 0 : 1);

/** A verdict, with the failures an earlier campaign on the same state left for good. */
function withEarlier(verdict, earlier) {
  const lists = new Map(verdict.blocking.map((b) => [b.rule, b.list]));
  for (const { rule, list } of earlier?.blocking ?? []) if (!THRESHOLDS[rule].curable) lists.set(rule, [...new Set([...(lists.get(rule) ?? []), ...list])]);
  return { ...verdict, blocking: [...lists].map(([rule, list]) => ({ rule, list })) };
}

/** Go through the record, oldest first, then answer for the state `groups` describe. */
export function assess(record, groups) {
  const states = new Map();
  const issues = [];
  const at = (g) => {
    const key = GROUPS.map((k) => g[k]).join();
    if (!states.has(key)) states.set(key, {});
    return states.get(key);
  };
  // A state shipped without any campaign behind it is no base for the next one.
  const chain = [];
  const qualified = () => chain.findLast((q) => outcomeOf(q.state).ships);
  const reference = () => chain.findLast((q) => q.state.campaign && outcomeOf(q.state).ships)?.state.campaign;
  for (const [i, e] of record.entries.entries()) {
    const wrong = (message) => issues.push(`entry ${i + 1}: ${message}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date ?? "") || !e.reason?.trim()) wrong("no date or no reason");
    if (e.kind === "statement") continue;
    if (!e.by?.trim()) wrong("nobody's name");
    if (GROUPS.some((g) => !/^[0-9a-f]{64}$/.test(e.groups?.[g] ?? ""))) {
      wrong("a group has no hash");
      continue;
    }
    const state = at(e.groups);
    const said = { by: e.by, date: e.date, reason: e.reason };
    if (e.kind === "campaign") {
      const before = reference();
      const again = e.campaign.reference;
      const moved = again && before && [...differences(before.config, again.config).map((d) => d.field), ...again.differences];
      if (again && (!before || ["engine.sha256", "standard.sha256", "skill.sha256"].some((f) => moved.includes(f)))) wrong("its reference runs are not of the last qualified engine");
      const verdict = judgeCampaign(e.campaign, again ?? before);
      if (standing(verdict) >= standing(state.verdict)) {
        Object.assign(state, { verdict: withEarlier(verdict, state.verdict), campaign: inherit(e.campaign, before), trace: e.trace });
        delete state.waiver; // it was given on other facts
      }
    } else if (e.kind === "no-campaign") {
      const refused = dispensationIssues(e, qualified());
      if (refused.length) wrong(`a campaign is required: ${refused.join("; ")}`);
      else Object.assign(state, { dispensed: { ...said, from: qualified().state }, trace: e.trace });
    } else if (e.kind === "waiver") {
      state.waiver = said;
      if (blocks(state.verdict, "waivable")) wrong("an unjustified conformity or a confirmed regression cannot be waived");
    } else wrong(`unknown kind ${e.kind}`);
    if (outcomeOf(state).ships && outcomeOf(state).outcome !== "required-missing") chain.push({ groups: e.groups, date: e.date, state });
  }
  const last = qualified();
  const state = at(groups);
  const { dispensed, waiver, verdict } = state;
  return {
    ...outcomeOf(state),
    since: last?.date ?? null,
    changed: changedGroups(last?.groups, groups),
    ...(dispensed ? { dispensed: { ...dispensed, from: undefined } } : {}),
    ...(waiver ? { waiver } : {}),
    ...(verdict ? { verdict } : {}),
    issues,
  };
}

/** Why a change cannot go without a campaign. */
function dispensationIssues(entry, qualified) {
  if (!qualified) return ["no state was ever qualified"];
  const never = changedGroups(qualified.groups, entry.groups).filter((g) => NEVER_DISPENSED.includes(g));
  const { trace } = qualified.state;
  return [
    ...(never.length ? [`${never.join(", ")} changed`] : []),
    ...(entry.trace?.prompts !== trace.prompts ? ["what the judge is handed changed"] : []),
    ...(entry.trace?.chain !== trace.chain ? ["what the engine does with the frozen answers changed"] : []),
  ];
}

/** Every version of a file on the main line, as far as this clone goes. CI needs two commits. */
function past(root, file) {
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 }).stdout ?? "";
  return git("rev-list", "--first-parent", "HEAD", "--", file).split("\n").filter(Boolean).flatMap((c) => {
    const text = git("show", `${c}:${file}`);
    return text ? [JSON.parse(text)] : []; // a commit that deletes it
  });
}

/** What can be checked without a model, on every commit. */
export function offlineIssues(root = REPO) {
  const ref = loadReference(join(root, REFERENCE));
  const record = readRecord(root);
  const issues = integrityIssues(ref).map((i) => `reference: ${i}`);
  for (const old of past(root, RECORD))
    if (old.entries.some((e, i) => JSON.stringify(e) !== JSON.stringify(record.entries[i]))) {
      issues.push(`${RECORD}: an entry of the past was changed or removed`);
      break;
    }
  // A confirmed error keeps its case. Taking one out is a decision on the truth: a revision names it.
  const caseIds = (f) => (f.traps ?? f.cases).map((c) => c.id);
  const changes = ref.manifest.revisions.map((r) => r.change).join("\n");
  for (const file of ["traps", ...ref.manifest.variants].map((f) => `${REFERENCE}/truth/${f}.json`)) {
    const now = new Set(caseIds(json(join(root, file))));
    for (const id of new Set(past(root, file).flatMap(caseIds))) if (!now.has(id) && !changes.includes(id)) issues.push(`${file}: the case ${id} is gone, and no revision says why`);
  }
  const commands = record.entries.flatMap((e) => [e.campaign, e.campaign?.reference]).flatMap((c) => (c ? [c.config.harness.command] : []));
  if (commands.some((c) => recordedCommand(c, {}).join(" ") !== c.join(" ")) || /\/Users\/|\/home\/|\/private\/|[A-Z]:\\\\|\b(sk|ghp|gho|glpat)[-_]\w{12}/.test(JSON.stringify(record))) issues.push(`${RECORD}: holds a local path or a secret`);
  return issues;
}

// ---- new entries ---------------------------------------------------------------------------

/** The entry of a campaign. The runs must be of this very checkout, under the declared configuration. */
export async function campaignEntry({ root = REPO, record, runs, referenceRuns, raw }) {
  const ref = loadReference();
  const truth = loadTruth(ref);
  if (!record.configuration) throw new Error(`${RECORD}: declare the supported configuration first ({ "harness", "model" })`);
  for (const { manifest } of runs) {
    const { name, model } = manifest.config.harness;
    if (name !== record.configuration.harness || model !== record.configuration.model) throw new Error(`${manifest.name}: ${name} with ${model} is not the configuration declared in ${RECORD}`);
  }
  const plans = planRun({ ref });
  for (const { manifest } of runs) {
    const { config, name } = manifest;
    const here = configOf({ ref, units: Object.keys(config.evidence.units), plans, harness: config.harness, parameters: config.parameters, secondReading: true });
    // A new revision of the truth alone leaves the runs what they are: the captures are hashed apart.
    const stale = differences(here, config).map((d) => d.field).filter((f) => f !== "evidence.revision");
    if (stale.length) throw new Error(`${name} is not a run of this checkout: ${stale.join(", ")}`);
  }
  const facts = async (list) => campaignFacts(truth, list, list.map((r) => r.digest));
  const campaign = { raw, ...(await facts(runs)) };
  const omitted = Object.keys(plans).filter((u) => !campaign.config.evidence.units[u]);
  if (omitted.length) campaign.omitted = Object.fromEntries(omitted.map((u) => [u, sha256(promptsOf(plans[u]))]));
  // The engine of the reference, read against today's truth, or run again on today's evidence or harness.
  if (referenceRuns?.length) campaign.reference = await facts(referenceRuns);
  return { kind: "campaign", groups: groupHashes(root, record), trace: await traceOf(), campaign };
}

// ---- the command line ----------------------------------------------------------------------

const list = (names, n = 12) => `${names.slice(0, n).join(", ")}${names.length > n ? ` and ${names.length - n} more` : ""}`;
const tally = (names) => Object.entries(kinds(names)).map(([k, n]) => `${k} ${n}`).join(", ") || "none";

export function render(state) {
  const { outcome, waiver, waived, verdict, dispensed } = state;
  const out = [`Qualification: ${outcome}${waived ? ", waived" : ""}. ${state.ships ? "This commit may be released." : "This commit must not be released."}`];
  out.push(state.since ? `Changed since the state qualified on ${state.since}: ${state.changed.join(", ") || "nothing"}.` : "No state was ever qualified.");
  if (dispensed) out.push(`No campaign needed, by ${dispensed.by} on ${dispensed.date}: ${dispensed.reason}`);
  if (waiver) out.push(`Waiver by ${waiver.by} on ${waiver.date}${waived ? "" : " (it does not cover this)"}: ${waiver.reason}`);
  for (const b of verdict?.blocking ?? []) out.push(`Blocked: ${THRESHOLDS[b.rule].text}. ${list(b.list)}`);
  if (verdict?.notComparable.length) out.push(`Not comparable with the reference, so no regression is concluded: ${list(verdict.notComparable)}`);
  if (verdict?.comparison) {
    const { corrected, added, known, once, oftener } = verdict.comparison;
    out.push(`Against the reference: corrected ${tally(corrected)}; new ${tally(added)}; known limits that remain ${tally(known)}.`);
    if (once.length) out.push(`Seen in one pass only, to be looked into: ${list(once)}`);
    if (oftener.length) out.push(`Known, and seen in more passes than before, to be looked into: ${list(oftener)}`);
  } else if (verdict && !verdict.notComparable.length) out.push("First campaign: held to the truth alone, there is nothing to compare it with.");
  if (outcome === "required-missing") out.push("A real campaign has to pass, or a named person has to decide: « Qualifying a release » in CONTRIBUTING.md.");
  return out.join("\n");
}

export async function main(argv, { root = REPO, env = process.env, log = console.log, error = console.error } = {}) {
  const flag = { type: "boolean", default: false };
  const text = { type: "string" };
  let o;
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { advisory: flag, json: flag, commit: text, campaign: flag, reference: { ...text, multiple: true }, "no-campaign": flag, waive: flag, by: text, reason: text, raw: text } });
    o = values;
    if (Boolean(positionals.length) !== o.campaign) throw new Error(o.campaign ? "--campaign needs its run directories" : `unexpected ${positionals[0]}`);
    const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout.trim();
    if (o.commit !== undefined && (git("rev-parse", "HEAD") !== o.commit || git("status", "--porcelain"))) throw new Error(`the checkout is not exactly ${o.commit || "the commit to release"}`);

    const asked = [o.campaign && "campaign", o["no-campaign"] && "no-campaign", o.waive && "waiver"].filter(Boolean);
    if (asked.length) {
      if (asked.length > 1) throw new Error("one entry at a time");
      if (!o.by?.trim() || !o.reason?.trim()) throw new Error("an entry needs --by <person> and --reason <why>");
      if (o.campaign && !o.raw?.trim()) throw new Error("a campaign needs --raw <where its outputs are kept>: they stay out of the repository");
      const record = readRecord(root);
      const load = (dirs) => dirs?.map((dir) => ({ ...loadRun(dir), digest: digest(dir) }));
      const made = o.campaign
        ? await campaignEntry({ root, record, runs: load(positionals), referenceRuns: load(o.reference), raw: scrub(o.raw) })
        : { kind: asked[0], groups: groupHashes(root, record), ...(o.waive ? {} : { trace: await traceOf() }) };
      const entry = { date: new Date().toISOString().slice(0, 10), by: o.by.trim(), reason: scrub(o.reason.trim()), ...made };
      const next = { ...record, entries: [...record.entries, entry] };
      const before = assess(record, entry.groups).issues.length;
      const { issues } = assess(next, entry.groups);
      if (issues.length > before) throw new Error(`not recorded: ${issues.at(-1)}`);
      writeFileSync(join(root, RECORD), `${JSON.stringify(next, null, 2)}\n`);
    }
  } catch (e) {
    error(e.message);
    return 2;
  }
  const record = readRecord(root);
  const state = assess(record, groupHashes(root, record));
  const issues = [...offlineIssues(root), ...state.issues];
  if (o.json) log(JSON.stringify({ ...state, issues }, null, 2));
  else log(render(state));
  for (const i of issues) error(`${env.GITHUB_ACTIONS ? "::error::" : ""}${i}`);
  if (issues.length) return 1;
  if (state.ships) return 0;
  if (o.advisory) {
    log(`${env.GITHUB_ACTIONS ? "::notice::" : ""}Nothing here blocks this change. The next release does need a campaign, or a named decision.`);
    return 0;
  }
  if (env.GITHUB_ACTIONS) error(`::error::${render(state).split("\n")[0]}`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
