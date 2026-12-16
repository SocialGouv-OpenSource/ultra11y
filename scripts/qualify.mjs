#!/usr/bin/env node
// DEV-ONLY (not published). May this commit be released? (#277). Deterministic: no model is called.
//
//   node scripts/qualify.mjs [--commit <sha>] [--json]     the release check: exits 1 when it must not ship
//   node scripts/qualify.mjs --advisory                    CI: fails on the offline part only, and
//                                                          says what the next release will need
// and, to add an entry to qualification.json (never edited, never removed):
//   --campaign <run dir>… --raw "<where the outputs are kept>" [--reference <run dir>]…
//   --no-campaign                                          the change reaches nothing the judge reads
//   --limits <file>                                        why known mistakes of the campaign are accepted
//   --waive                                                a person takes the decision
// each with --by "<person>" --reason "<why>".
//
// What is hashed, by group, tells what moved since the last qualified state. The record keeps facts,
// not conclusions: the thresholds below are applied to them again at every check. The runs come from
// scripts/judgment-run.mjs and every figure from scripts/judgment-eval.mjs.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { differences, evaluateRuns, loadRun, loadTruth, measure, mistakes, QUALIFICATION_PASSES, repeatedSessions, REPEATED_SESSION, sessionOf } from "./judgment-eval.mjs";
import { configOf, digest, FROZEN, NOT_EXPOSED, ownersOf, planRun, promptsOf, replayJudge, runPass, scrub, STAGES } from "./judgment-run.mjs";
import { record as recordReference } from "./record-rgaa-golden.mjs";
import { hashCorpus, integrityIssues, loadReference, REFERENCE_DIR } from "./reference-corpus.mjs";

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
/** What records the reference: this script runs `scan` and `journey run`, which are these. */
const RECORDER = "scripts/record-rgaa-golden.mjs";
const RECORDERS = { "src/scan-local.ts": "runScanManyLocal", "src/journey-run.ts": "runJourneys" };
export const GROUPS = [...Object.keys(FILES), "collectors", "model", "corpus", "truth"];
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

/** The code that produces evidence in a browser: what the recorders reach by their imports, declaration
 *  by declaration, as the bundler of the engine follows them. Nobody keeps that list. */
export async function collectorsOf(root = REPO) {
  const { build } = createRequire(createRequire(import.meta.url).resolve("tsup"))("esbuild");
  // A module is followed for what is used of it, not for being imported.
  const used = { name: "used", setup: (b) => b.onResolve({ filter: /^\./ }, ({ path, resolveDir }) => ({ path: join(resolveDir, path.replace(/\.js$/, ".ts")), sideEffects: false })) };
  const contents = Object.entries(RECORDERS).map(([file, name]) => `export { ${name} } from "./${file}";`).join("\n");
  const { outputFiles, metafile } = await build({ stdin: { contents, resolveDir: root }, absWorkingDir: root, bundle: true, write: false, metafile: true, format: "esm", platform: "node", target: "node22", packages: "external", plugins: [used], logLevel: "silent" });
  const [{ inputs }] = Object.values(metafile.outputs);
  return { code: outputFiles[0].text, files: Object.keys(inputs).filter((f) => f !== "<stdin>" && inputs[f].bytesInOutput).sort() };
}
/** What they drive: the browser and axe, as the lockfile pins them. */
const drivers = (root) => [...new Set(readFileSync(join(root, "pnpm-lock.yaml"), "utf8").match(/(@playwright\/test|@axe-core\/playwright|axe-core)@\d[\w.-]*/g))].sort();

export async function groupHashes(root = REPO, { configuration } = readRecord(root)) {
  const { corpus, truth } = hashCorpus(join(root, REFERENCE));
  const hashOf = (paths) => sha256(paths.flatMap((p) => filesUnder(root, p)).map((f) => `${f} ${sha256(unversioned(f, readFileSync(join(root, f), "utf8")))}\n`).join(""));
  const collectors = sha256([(await collectorsOf(root)).code, drivers(root), readFileSync(join(root, RECORDER), "utf8")]);
  return { ...Object.fromEntries(Object.entries(FILES).map(([g, paths]) => [g, hashOf(paths)])), collectors, model: sha256(configuration), corpus, truth };
}

const changedGroups = (a, b) => GROUPS.filter((g) => a?.[g] !== b[g]);

/** What the engine of this checkout hands to a judge. It starts the command line once per prompt, and the
 *  same checkout answers the same: once per process is enough. */
let planned;
const plansHere = () => (planned ??= planRun());

/** Everything the engine shows a judge and does with its answers, without a model: what the three
 *  phases hand over, on the whole reference before any answer and on the frozen answers after it,
 *  then those answers through the whole chain, down to the figures. */
export async function traceOf() {
  const plans = plansHere();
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

// ---- are the captures still what the collectors record? ------------------------------------

const BLINKING = "non-conforme-html";
/** The same page recorded twice by the same engine differs by these, and only by these. */
const STEADY = {
  "meta.json": (meta) => void delete meta.capturedAt,
  // Clocks: how long the page was watched, and how fast its frames came.
  "scripts.json": (s) => ["idleMs", "windowMs"].forEach((k) => delete s[k]),
  "media.json": (m) => ["durationMs", "fps", "frames"].forEach((k) => delete m.flash?.[k]),
  // One text of this page blinks: its colours, and what axe makes of them and of the text it hides or
  // not, are those of whatever instant they are read at.
  "styles.json": ({ entries }, capture) => {
    const { css } = (capture === BLINKING && entries.find((e) => e.i === 42)) || { css: {} };
    for (const k of Object.keys(css)) if (/color$/i.test(k)) delete css[k];
  },
  "axe.json": (axe, capture) => {
    if (capture !== BLINKING) return;
    const steady = (node) => !/class="(alerte|bandeau nouveau)"/.test(node.html);
    if (axe.contrast) axe.contrast = axe.contrast.filter(steady);
    for (const v of axe.violations) v.nodes = v.nodes.filter(steady);
  },
  "probes.json": (probes) => {
    // The milliseconds between an action and the message it made appear.
    for (const c of probes.contexts ?? []) for (const m of c.messages ?? []) delete m.at;
    // By how many pixels, and where: they depend on the fonts of the machine. What is cut, and by
    // what, does not.
    for (const hit of Object.values(probes).flat()) {
      if (!hit?.msg?.params) continue;
      for (const k of ["px", "box", "at"]) delete hit.msg.params[k];
      hit.detail = hit.detail.replace(/-?\d+/g, "#");
    }
  },
};
/** What enlarging, spacing or narrowing a text takes away, and the criteria found clean of it: another
 *  font, so another machine than the one that recorded the reference, gives another answer. */
export const FONT_BOUND = ["reflowZoom", "textSpacing", "reflowLost", "reflow", "zoom", "probed"].map((field) => `probes.json ${field}`);
/** Sealed over the hashes and the dates of the others: it says nothing of its own. */
const SEAL = "manifest.json";
const steady = (file, text, capture) => {
  // The probes of the previous state used to leave this on the root: it is not the page's.
  if (!file.endsWith(".json")) return { "": text.replace('<html lang="fr" style="">', '<html lang="fr">') };
  const value = JSON.parse(text);
  STEADY[file]?.(value, capture);
  return Array.isArray(value) ? { "": value } : value;
};

const capturesUnder = (rendered) =>
  readdirSync(rendered, { recursive: true, withFileTypes: true })
    .filter((e) => e.name === SEAL)
    .map((e) => relative(rendered, e.parentPath).split(sep).join("/"));

/** What two recordings of the reference say otherwise: `<capture> <file> <field>`. `files`: these only. */
export function captureDifferences(live, frozen, { files } = {}) {
  const compared = new Set([live, frozen].flatMap(capturesUnder));
  return [...compared].sort().flatMap((at) => {
    const name = at.replace(".ultra11y/pages/", "");
    const [a, b] = [live, frozen].map((dir) => join(dir, at));
    if (!existsSync(a) || !existsSync(b)) return [`${name} ${existsSync(a) ? "not in the reference" : "not recorded"}`];
    return [...new Set([a, b].flatMap((dir) => readdirSync(dir)))].sort().flatMap((file) => {
      if (file === SEAL || (files && !files.includes(file))) return [];
      const [x, y] = [a, b].map((dir) => (existsSync(join(dir, file)) ? steady(file, readFileSync(join(dir, file), "utf8"), name) : undefined));
      if (!x || !y) return [`${name} ${file}`];
      return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k])).map((k) => `${name} ${file} ${k}`.trim());
    });
  });
}

/** KNOWN DRIFT: what the captures no longer are, since a fix of a collector. Recording them again is
 *  another pull request than the fix; until then the judge is measured on evidence the engine would
 *  not give today, and every check says so. The replay in CI fails on a difference that is not
 *  here, and on an entry that no longer happens; recording a capture again empties its entry. */
const COMMON = ["probes.json tabStops", "probes.json zoom", "probes.json reflow", "scripts.json v", "styles.json entries"];
const drifted = (captures) => Object.entries(captures).flatMap(([capture, fields]) => fields.map((f) => `${capture} ${f}`));
export const DRIFT = [
  {
    since: "2026-12-16T05:46:12Z",
    why: "A text whose words say no kind of message is no longer charged as one (#332).",
    what: ["a/recherche-02-click-css-nouveaute", "b/donnees-01-click-css-point-data-valeur-180", "b/recherche-02-click-css-nouveaute"].map((c) => `${c} probes.json liveRegion`),
  },
  {
    since: "2026-12-16T06:33:52Z",
    why: "What was typed is masked wherever the page repeats it, in the help of a field too (#333).",
    what: ["a/inscription-07-click-css-envoyer probes.json contexts"],
  },
  {
    since: "2026-12-16T06:34:23Z",
    why: "Recorded before the probes of the focus, of the enlarged text and of the 320px window were rewritten (#324, #326, #327, #334), and before the styles and the scripts of a page were read further.",
    what: drifted({
      "conforme-html": [...COMMON, "probes.json skipped"],
      "non-conforme-html": [...COMMON, "axe.json contrast", "boxes.json entries", "probes.json focusVisible", "probes.json keyboardTrap", "probes.json reflowZoom", "scripts.json listeners"],
      "cases/cases-page-1-html": [...COMMON, "axe.json contrast"],
      "cases/cases-page-2-html": [...COMMON, "axe.json contrast"],
      "cases/cases-page-3-html": [...COMMON, "axe.json contrast", "probes.json unsure", "scripts.json listeners"],
    }),
  },
];
/** The captures named above that were recorded since, and so can no longer have drifted. */
function emptied(root) {
  const recorded = (name) => json(join(root, REFERENCE, "rendered", name.replace(/([^/]+)$/, ".ultra11y/pages/$1"), "meta.json")).capturedAt;
  return DRIFT.flatMap(({ since, what }) => [...new Set(what.map((w) => w.split(" ")[0]))].filter((c) => Date.parse(recorded(c)) > Date.parse(since)));
}

/** Record the whole reference again, in a browser, and hold it to the frozen captures. */
export async function replayReference() {
  const dir = mkdtempSync(join(tmpdir(), "ultra11y-replay-"));
  try {
    const { browser } = await recordReference(dir);
    return { browser, captures: capturesUnder(dir).length, differences: captureDifferences(dir, join(REFERENCE_DIR, "rendered")) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- the facts of a campaign ---------------------------------------------------------------

/** `missed b/accueil 6.2 <case>`: what is wrong, then where. */
const split = (name) => [name.slice(0, name.indexOf(" ")), name.slice(name.indexOf(" ") + 1)];
let owners;
/** The unit a mistake was made in. One the reference no longer has keeps the first part of its name. */
const unitOf = (name) => {
  const [place] = split(name)[1].split(" ");
  return (owners ??= ownersOf(loadReference())).get(place) ?? place.split("/")[0];
};
/** A question left open is less than a wrong answer. */
const OPEN = ["left-open", "not-covered", "without-evidence"];
const weight = (name) => (OPEN.includes(split(name)[0]) ? 1 : 2);

/** The mistakes of `after` where `before` had none, or only a question left open. A defect charged
 *  twice was found: that excuses charging it twice again, and never losing it. */
function worse(before, after) {
  const had = new Map();
  const twice = new Set();
  for (const n of before) {
    const [kind, where] = split(n);
    if (kind === "charged-twice") twice.add(where);
    else had.set(where, Math.max(had.get(where) ?? 0, weight(n)));
  }
  return after.filter((n) => {
    const [kind, where] = split(n);
    return weight(n) > (had.get(where) ?? 0) && !(kind === "charged-twice" && twice.has(where));
  });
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
  scope: { text: "a unit left out of the campaign receives what it received in the reference, read against the same truth", waivable: true, curable: true },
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
/** Which of these conditions moved between two campaigns, over the units of the second. */
function conditions({ config }, now) {
  const { evidence } = config;
  const units = own(evidence.units, Object.keys(now.config.evidence.units));
  return differences({ ...config, evidence: { ...evidence, units } }, now.config).map((d) => d.field).filter((f) => SAME.test(f));
}
const kinds = (names) => countOf([names.map((n) => split(n)[0])]);

/** The models that answered without being the one asked, nor one of the names `configuration` declares
 *  for it (`reportedAs`): an alias is never guessed. A harness that names none is « not exposed ». */
const otherModels = ({ config: { harness }, declared }) => (harness.reportedModels ?? []).filter((m) => m !== NOT_EXPOSED && ![harness.model, ...(declared?.reportedAs ?? [])].includes(m));

/** One run given twice is no second session. */
const sessionsOf = ({ passes }) => new Set(passes.filter((p) => p.complete).map(sessionOf)).size;

/** The complete passes whose second reading is not whole: every batch answered, and answers the engine
 *  did not take. What such a pass leaves open is no mistake of the judgement. */
function unread({ passes }) {
  const full = (f) => f.split("/")[0] === f.split("/")[1];
  return passes.filter((p) => p.complete).flatMap(({ name, reading: r }) => [
    ...(r.status === "complete" && [r.criteria, r.cells, r.findings, r.trial].every(full) ? [] : [`${name}: ${r.status}, ${r.criteria} criteria, ${r.cells} cells, ${r.findings} findings, ${r.trial} claims on trial`]),
    ...r.gaps.map((g) => `${name}: ${g}`),
  ]);
}

/** The facts of a campaign held to the thresholds, against the reference campaign when there is one.
 *  A unit left out is held to them as the reference knows it: nothing is forgotten for not being run. */
export function judgeCampaign(campaign, before) {
  const now = inherit(campaign, before);
  const blocking = [];
  const block = (rule, list) => list.length && blocking.push({ rule, list });
  const sessions = sessionsOf(now);
  if (sessions < QUALIFICATION_PASSES) block("passes", [`${sessions} complete and distinct of ${campaign.passes.length}`]);
  block("second-reading", unread(now));
  // Its prompts, if it was run under the conditions of this campaign and read against its truth.
  const ran = before && !conditions(before, now).length;
  const read = (u) => (ran && before.heldTo === now.heldTo ? before.config.prompts[u] : undefined);
  const unheld = (u) => (!before ? "there is no reference" : read(u) ? "what it receives changed" : !ran || before.notRun?.includes(u) ? "no campaign ran it under this configuration" : "no campaign read it against the current truth");
  block("scope", Object.entries(now.omitted ?? {}).filter(([u, prompts]) => read(u) !== prompts).map(([u]) => `${u}: left out, and ${unheld(u)}`));

  const units = Object.keys(now.config.evidence.units);
  const notComparable = [
    ...now.differences.map((f) => `between the passes: ${f}`),
    ...otherModels(now).map((m) => `${now.config.harness.model} was asked, ${m} answered: declare it in \`configuration.reportedAs\` if it is the same model`),
  ];
  if (before) {
    notComparable.push(...conditions(before, now));
    // It may keep the mistakes of a unit as an earlier campaign knew them, and nothing more.
    if (ran && before.heldTo === now.heldTo) {
      const known = Object.keys(campaign.config.evidence.units).filter((u) => before.config.evidence.units[u]);
      notComparable.push(...known.filter((u) => !read(u)).map((u) => `${u}: ${unheld(u)}, so the reference says nothing of it`));
    }
    if (before.heldTo !== now.heldTo) notComparable.push("the truth or the evaluator changed: read the outputs of the reference again (--reference)");
    notComparable.push(...before.differences.map((f) => `between the passes of the reference: ${f}`));
    if (sessionsOf(before) < QUALIFICATION_PASSES) notComparable.push(`the reference has fewer than ${QUALIFICATION_PASSES} complete and distinct passes`);
    // Its gaps would pass for mistakes that were already there.
    notComparable.push(...unread(before).map((u) => `the second reading of the reference is not whole: ${u}`));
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

/** A campaign, and the units it left out as the previous one knew them: what is judged, and the next
 *  reference. Read against another truth, or run under other conditions (the harness, the model, its
 *  parameters, the evidence), a unit keeps its mistakes and loses its prompts: the next campaign
 *  cannot leave it out again before it was read, or run. */
function inherit(now, before, left = Object.keys(now.omitted ?? {})) {
  if (!left.length || !before) return now;
  const { prompts, evidence } = now.config;
  const ran = !conditions(before, now).length;
  const notRun = left.filter((u) => !ran || before.notRun?.includes(u));
  const pick = (record) => Object.fromEntries(Object.entries(record).filter(([u]) => left.includes(u)));
  const theirs = (record) => Object.fromEntries(Object.entries(record).filter(([n]) => left.includes(unitOf(n))));
  // An unjustified conformity counts in a pass cut short too.
  const cut = before.passes.flatMap((p) => {
    const unjustified = (p.unjustified ?? []).filter((n) => split(n)[0] === "unjustified-c" && left.includes(unitOf(n)));
    return unjustified.length ? [{ ...p, unjustified }] : [];
  });
  return {
    ...now,
    config: { ...now.config, prompts: { ...(ran && before.heldTo === now.heldTo ? pick(before.config.prompts) : {}), ...prompts }, evidence: { ...evidence, units: { ...pick(before.config.evidence.units), ...evidence.units } } },
    ...(notRun.length ? { notRun } : {}),
    passes: [...now.passes, ...cut],
    mistakes: { ...theirs(before.mistakes), ...now.mistakes },
    introducedByJudge: { ...theirs(before.introducedByJudge), ...now.introducedByJudge },
  };
}
/** The reference runs read again, and what they do not cover as it was known. */
const readAgain = (again, before) => inherit(again, before, Object.keys(before.config.evidence.units).filter((u) => !again.config.evidence.units[u]));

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

/** Where the campaign behind a state is kept: a change that needed none rests on an earlier one. */
const campaigned = (state) => (state.campaign || !state.dispensed ? state : campaigned(state.dispensed.from));
const own = (record, names) => Object.fromEntries(Object.entries(record ?? {}).filter(([n]) => names.includes(n)));

/** What is wrong with the reasons given for known limits: `[{ "ids": [<mistake>…], "reason" }]`. */
function limitIssues(limits, known) {
  if (!known.length) return ["no campaign left a known limit on this state"];
  if (!Array.isArray(limits) || !limits.length) return ["the limits are a list of { ids, reason }"];
  return limits.flatMap(({ ids, reason }, i) => {
    if (!Array.isArray(ids) || !ids.length || !reason?.trim()) return [`limit ${i + 1}: needs the ids it covers, one by one, and a reason`];
    const unknown = ids.filter((id) => !known.includes(id));
    return unknown.length ? [`limit ${i + 1}: no pass of the campaign made ${list(unknown)}`] : [];
  });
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
  const base = () => chain.findLast((q) => q.state.campaign && outcomeOf(q.state).ships)?.state;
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
      const before = base()?.campaign;
      const again = e.campaign.reference;
      const repeated = [e.campaign, again].flatMap((c) => (c ? repeatedSessions(c.passes) : []));
      if (repeated.length) wrong(`${REPEATED_SESSION}: ${repeated.join(", ")}`);
      const moved = again && before && [...differences(before.config, again.config).map((d) => d.field), ...again.differences];
      if (again && (!before || ["engine.sha256", "standard.sha256", "skill.sha256"].some((f) => moved.includes(f)))) wrong("its reference runs are not of the last qualified engine");
      const reference = again && before ? readAgain(again, before) : before;
      const verdict = judgeCampaign(e.campaign, reference);
      if (standing(verdict) >= standing(state.verdict)) {
        const campaign = inherit(e.campaign, reference);
        // A reason given once holds as long as the mistake does: one corrected takes its reason away.
        const reasons = own({ ...base()?.reasons, ...state.reasons }, Object.keys(campaign.mistakes));
        Object.assign(state, { verdict: withEarlier(verdict, state.verdict), campaign, reasons, trace: e.trace });
        delete state.waiver; // it was given on other facts
      }
    } else if (e.kind === "no-campaign") {
      const refused = dispensationIssues(e, qualified());
      if (refused.length) wrong(`a campaign is required: ${refused.join("; ")}`);
      else Object.assign(state, { dispensed: { ...said, from: qualified().state }, trace: e.trace });
    } else if (e.kind === "waiver") {
      state.waiver = said;
      if (blocks(state.verdict, "waivable")) wrong("an unjustified conformity or a confirmed regression cannot be waived");
    } else if (e.kind === "limits") {
      const holder = campaigned(state);
      const refused = limitIssues(e.limits, Object.keys(holder.campaign?.mistakes ?? {}));
      if (refused.length) for (const r of refused) wrong(r);
      else Object.assign((holder.reasons ??= {}), ...e.limits.flatMap(({ ids, reason }) => ids.map((id) => ({ [id]: reason }))));
      continue;
    } else wrong(`unknown kind ${e.kind}`);
    if (outcomeOf(state).ships && outcomeOf(state).outcome !== "required-missing") chain.push({ groups: e.groups, date: e.date, state });
  }
  const last = qualified();
  const state = at(groups);
  const { dispensed, waiver, verdict } = state;
  const { campaign, reasons = {} } = campaigned(state);
  // What a blocked campaign got wrong is no limit: nobody may live with it.
  const known = campaign && outcomeOf(state).ships ? Object.keys(campaign.mistakes) : [];
  return {
    ...outcomeOf(state),
    since: last?.date ?? null,
    changed: changedGroups(last?.groups, groups),
    ...(dispensed ? { dispensed: { ...dispensed, from: undefined } } : {}),
    ...(waiver ? { waiver } : {}),
    ...(verdict ? { verdict } : {}),
    ...(known.length ? { limits: { explained: own(reasons, known), unexplained: known.filter((n) => !reasons[n]) } } : {}),
    ...(campaign ? { answeredBy: { provider: campaign.config.harness.provider ?? NOT_EXPOSED, models: campaign.config.harness.reportedModels ?? [NOT_EXPOSED] } } : {}),
    issues,
  };
}

const replayIssues = (replay) =>
  !replay?.captures
    ? ["the collectors changed, and no replay shows that they still record the same evidence"]
    : replay.differences.length
      ? [`the collectors changed, and no longer record what the captures hold (${list(replay.differences)}): record the reference again, in its own change`]
      : [];

/** Why a change cannot go without a campaign. */
function dispensationIssues(entry, qualified) {
  if (!qualified) return ["no state was ever qualified"];
  const never = changedGroups(qualified.groups, entry.groups).filter((g) => NEVER_DISPENSED.includes(g));
  const { trace } = qualified.state;
  return [
    ...(never.length ? [`${never.join(", ")} changed`] : []),
    ...(entry.trace?.prompts !== trace.prompts ? ["what the judge is handed changed"] : []),
    ...(entry.trace?.chain !== trace.chain ? ["what the engine does with the frozen answers changed"] : []),
    // The trace reads the frozen captures: it cannot see that a browser would give others today.
    ...(changedGroups(qualified.groups, entry.groups).includes("collectors") ? replayIssues(entry.replay) : []),
  ];
}

const gitAt = (root, ...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 }).stdout ?? "";
/** A file as a commit left it. Nothing when it was not there. */
const at = (root, commit, file) => {
  const text = gitAt(root, "show", `${commit}:${file}`);
  return text ? JSON.parse(text) : undefined;
};
/** Every version of a file on the main line, as far as this clone goes. CI needs two commits. */
const versions = (root, file) =>
  gitAt(root, "rev-list", "--first-parent", "HEAD", "--", file).split("\n").filter(Boolean).map((commit) => ({ commit, data: at(root, commit, file) })).filter((v) => v.data);
const past = (root, file) => versions(root, file).map((v) => v.data);

/** What the truth says, entry by entry: `b/logo-link` a case, `b/6.2` a line of an inventory or of a
 *  golden page (`conforme/6.2`), its own id a trap. Each is the list of what it states, without
 *  the prose that explains it. */
const PROSE = ["id", "reason", "why", "review", "tickets", "fix", "noFix", "counter", "evidence", "missing"];
function statedBy(file, data) {
  const name = basename(file, ".json").replace(".expected", "");
  const bare = (v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !PROSE.includes(k)).sort()) : v);
  const state = (e) => Object.entries(bare(e)).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => [k === "status" ? "verdict" : k === "forbids" ? "forbidden outcome" : k, JSON.stringify(bare(x))]));
  const lines = (record) => Object.entries(record ?? {}).map(([id, e]) => [`${name}/${id}`, state(e)]);
  return Object.fromEntries([...(data.traps ?? []).map((t) => [t.id, state(t)]), ...(data.cases ?? []).map((c) => [`${name}/${c.id}`, state(c)]), ...lines(data.inventory), ...lines(data.criteria)]);
}
/** The truths sealed before this revision were free to move without naming each case. */
const NAMED_SINCE = 3;

/** What an earlier truth stated and this one no longer does, unless a revision sealed since gives the
 *  entry its own line: `<id>: <why>`. What is added to an entry takes nothing back. */
function silentChanges(root, { manifest }) {
  const files = [...["traps", ...manifest.variants].map((f) => `${REFERENCE}/truth/${f}.json`), ...["conforme", "non-conforme"].map((f) => `${REFERENCE}/${f}.expected.json`)];
  const issues = files.flatMap((file) => {
    const now = statedBy(file, json(join(root, file)));
    return versions(root, file).flatMap(({ commit, data }) => {
      const { revisions } = at(root, commit, `${REFERENCE}/reference.json`) ?? { revisions: [] };
      if (revisions.length < NAMED_SINCE) return [];
      const said = manifest.revisions.slice(revisions.length).flatMap((r) => r.change.split("\n").map((l) => l.replace(/^[\s*-]+/, "")));
      return Object.entries(statedBy(file, data)).flatMap(([id, before]) => {
        const kept = new Set((now[id] ?? []).map(String));
        const lost = [...new Set(before.filter((x) => !kept.has(String(x))).map(([k]) => k))];
        if (!lost.length || said.some((l) => l.startsWith(`${id}:`) && l.slice(id.length + 1).trim())) return [];
        return [`${file}: ${id} ${now[id] ? `no longer states the same ${lost.join(", ")}` : "is gone"}, and no revision has a line « ${id}: <why> »`];
      });
    });
  });
  return [...new Set(issues)];
}

/** An expected verdict does not move to make a test pass: the truth and the engine change apart. It is
 *  said, and blocks nothing: a comment in a source, or a case that comes with its gap, is no fault. */
function truthWithEngine(root) {
  const changed = spawnSync("git", ["diff", "--name-only", "HEAD^1"], { cwd: root, encoding: "utf8" }).stdout?.split("\n") ?? [];
  const truth = changed.filter((f) => f.startsWith(`${REFERENCE}/`) && (f.startsWith(`${REFERENCE}/truth/`) || f.endsWith(".expected.json")));
  const engine = changed.filter((f) => f.startsWith("src/"));
  return truth.length && engine.length ? `This change moves the truth (${list(truth.map((f) => f.slice(REFERENCE.length + 1)))}) and the engine (${list(engine, 4)}) together. Seal the truth in a pull request of its own: an expected verdict does not move to make a test pass.` : undefined;
}

/** The names of a recorded command whose value still holds something else than « <secret> ». It shares
 *  nothing with the redaction of the runner: what that one does not see has to be seen here. */
export function residualCredentials(command) {
  const named = /([\w-]*(?:key|token|secret|passw|passphrase|credential|auth|cookie|session)[\w-]*)\\?["']?(\s*:(?!\/\/)\s*|\s*=\s*|\s+)/gi;
  const gone = /^(?:<secret>|\b(?:bearer|basic|digest|token|negotiate|apikey)\b|[\s"'\\{}[\],;])*$/i;
  const left = [...command.matchAll(named)].flatMap((m) => {
    const [whole, name, sign] = m;
    const rest = command.slice(m.index + whole.length);
    // `--name value` is an option; a word before another is no name at all.
    if (/^--?no-/i.test(name) || (!sign.trim() && (!name.startsWith("-") || rest.startsWith("-")))) return [];
    if (/tokens$/i.test(name) && /^\\?["']?\d+(?![\w.-])/.test(rest)) return [];
    // To the end of its own quotes, else of the ones around it, else of its words.
    const quote = /^\\?["']/.exec(rest)?.[0] ?? /(?:^|[\s=:([{,])(["'])(?:(?!\1).)*$/s.exec(command.slice(0, m.index))?.[1];
    const words = /cookie/i.test(name) ? /^\S+(?:\s+(?:<secret>|[^\s-]\S*[=;,]\S*))*/ : /^(?:(?:bearer|basic|digest|token|negotiate|apikey|\S*[;,])\s+)*[^\s&]*/i;
    const value = quote ? rest.replace(/^\\?["']/, "").split(quote)[0] : words.exec(rest)[0];
    return gone.test(value) ? [] : [name];
  });
  return /:\/\/[^/?#\s"'<>]+@/.test(command) ? [...left, "a user in an address"] : left;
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
  issues.push(...silentChanges(root, ref));
  for (const c of emptied(root)) issues.push(`${c}: recorded again, so it no longer drifts: empty its entry of DRIFT in scripts/qualify.mjs`);
  const commands = record.entries.flatMap((e) => [e.campaign, e.campaign?.reference]).flatMap((c) => (c ? [c.config.harness.command.join(" ")] : []));
  if (commands.some((c) => residualCredentials(c).length) || /\/Users\/|\/home\/|\/private\/|[A-Z]:\\\\|\b(sk|ghp|gho|glpat)[-_]\w{12}/.test(JSON.stringify(record))) issues.push(`${RECORD}: holds a local path or a secret`);
  return issues;
}

// ---- new entries ---------------------------------------------------------------------------

/** The entry of a campaign. The runs must be of this very checkout, under the declared configuration. */
export async function campaignEntry({ root = REPO, record, runs, referenceRuns, raw }) {
  const ref = loadReference();
  const truth = loadTruth(ref);
  if (!record.configuration) throw new Error(`${RECORD}: declare the supported configuration first ({ "harness", "model" })`);
  for (const { manifest } of runs) {
    const { name, model, provider } = manifest.config.harness;
    const declared = record.configuration;
    if (name !== declared.harness || model !== declared.model || (declared.provider && provider !== declared.provider)) throw new Error(`${manifest.name}: ${name} with ${model}${declared.provider ? ` from ${provider}` : ""} is not the configuration declared in ${RECORD}`);
  }
  const plans = plansHere();
  for (const { manifest } of runs) {
    const { config, name } = manifest;
    const here = configOf({ ref, units: Object.keys(config.evidence.units), plans, harness: config.harness, parameters: config.parameters, secondReading: true });
    // A new revision of the truth alone leaves the runs what they are: the captures are hashed apart.
    const stale = differences(here, config).map((d) => d.field).filter((f) => f !== "evidence.revision");
    if (stale.length) throw new Error(`${name} is not a run of this checkout: ${stale.join(", ")}`);
  }
  // One pass cannot be held against itself either.
  const repeated = repeatedSessions([...runs, ...(referenceRuns ?? [])].map((r) => r.manifest));
  if (repeated.length) throw new Error(`${REPEATED_SESSION}: ${repeated.join(", ")}`);
  const facts = async (list) => campaignFacts(truth, list, list.map((r) => r.digest));
  const campaign = { raw, declared: record.configuration, ...(await facts(runs)) };
  const omitted = Object.keys(plans).filter((u) => !campaign.config.evidence.units[u]);
  if (omitted.length) campaign.omitted = Object.fromEntries(omitted.map((u) => [u, sha256(promptsOf(plans[u]))]));
  // The engine of the reference, read against today's truth, or run again on today's evidence or harness.
  if (referenceRuns?.length) campaign.reference = await facts(referenceRuns);
  return { kind: "campaign", groups: await groupHashes(root, record), trace: await traceOf(), campaign };
}

// ---- the command line ----------------------------------------------------------------------

const list = (names, n = 12) => `${names.slice(0, n).join(", ")}${names.length > n ? ` and ${names.length - n} more` : ""}`;
const tally = (names) => Object.entries(kinds(names)).map(([k, n]) => `${k} ${n}`).join(", ") || "none";

export function render(state) {
  const { outcome, waiver, waived, verdict, dispensed, limits, answeredBy } = state;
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
  if (answeredBy) out.push(`Model reported by the harness: ${answeredBy.models.join(", ")}; provider: ${answeredBy.provider}.`);
  if (limits) {
    const [given, missing] = [Object.keys(limits.explained).length, limits.unexplained.length];
    out.push(`Known limits: ${given + missing}, ${given} with a reason.${missing ? ` UNEXPLAINED, ${missing}: ${list(limits.unexplained)}. Say why each is accepted with --limits; --json names them all.` : ""}`);
  }
  if (outcome === "required-missing") out.push("A real campaign has to pass, or a named person has to decide: « Qualifying a release » in CONTRIBUTING.md.");
  return out.join("\n");
}

export async function main(argv, { root = REPO, env = process.env, log = console.log, error = console.error, replay = replayReference } = {}) {
  const flag = { type: "boolean", default: false };
  const text = { type: "string" };
  let o;
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { advisory: flag, json: flag, commit: text, campaign: flag, reference: { ...text, multiple: true }, "no-campaign": flag, waive: flag, limits: text, by: text, reason: text, raw: text } });
    o = values;
    if (Boolean(positionals.length) !== o.campaign) throw new Error(o.campaign ? "--campaign needs its run directories" : `unexpected ${positionals[0]}`);
    const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout.trim();
    if (o.commit !== undefined && (git("rev-parse", "HEAD") !== o.commit || git("status", "--porcelain"))) throw new Error(`the checkout is not exactly ${o.commit || "the commit to release"}`);

    const asked = [o.campaign && "campaign", o["no-campaign"] && "no-campaign", o.waive && "waiver", o.limits !== undefined && "limits"].filter(Boolean);
    if (asked.length) {
      if (asked.length > 1) throw new Error("one entry at a time");
      if (!o.by?.trim() || !o.reason?.trim()) throw new Error("an entry needs --by <person> and --reason <why>");
      if (o.campaign && !o.raw?.trim()) throw new Error("a campaign needs --raw <where its outputs are kept>: they stay out of the repository");
      const record = readRecord(root);
      const load = (dirs) => dirs?.map((dir) => ({ ...loadRun(dir), digest: digest(dir) }));
      const groups = await groupHashes(root, record);
      const now = assess(record, groups);
      const make = {
        campaign: () => campaignEntry({ root, record, runs: load(positionals), referenceRuns: load(o.reference), raw: scrub(o.raw) }),
        "no-campaign": async () => ({ kind: "no-campaign", groups, trace: await traceOf(), ...(now.since && now.changed.includes("collectors") ? { replay: await replay() } : {}) }),
        waiver: () => ({ kind: "waiver", groups }),
        limits: () => ({ kind: "limits", groups, limits: json(o.limits) }),
      };
      const made = await make[asked[0]]();
      const entry = { date: new Date().toISOString().slice(0, 10), by: o.by.trim(), reason: scrub(o.reason.trim()), ...made };
      const next = { ...record, entries: [...record.entries, entry] };
      const { issues } = assess(next, entry.groups);
      if (issues.length > now.issues.length) throw new Error(`not recorded: ${issues.at(-1)}`);
      writeFileSync(join(root, RECORD), `${JSON.stringify(next, null, 2)}\n`);
    }
  } catch (e) {
    error(e.message);
    return 2;
  }
  const record = readRecord(root);
  const state = assess(record, await groupHashes(root, record));
  const issues = [...offlineIssues(root), ...state.issues];
  if (o.json) log(JSON.stringify({ ...state, issues, drift: DRIFT }, null, 2));
  else {
    log(render(state));
    for (const { since, why, what } of DRIFT) log(`Captures that drifted on ${since.slice(0, 10)}, until they are recorded again: ${list(what, 4)}. ${why}`);
  }
  const together = o.advisory && truthWithEngine(root);
  if (together) log(`${env.GITHUB_ACTIONS ? "::warning::" : ""}${together}`);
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
