#!/usr/bin/env node
// DEV-ONLY (not published). Run the audit path of the skill over the frozen reference, to measure
// what the AI judgement is worth (#270). scripts/judgment-eval.mjs reads what this writes.
//
//   node scripts/judgment-run.mjs --command "<harness>" --model <id>       the plan and its cost
//   node scripts/judgment-run.mjs … --out <dir> --execute                  the paid run
//   node scripts/judgment-run.mjs --answers <file> --out <dir>             frozen answers, no model
//
// A pass is one whole run of the steps `orchestrate --manifest` names: audit, adjudication, fold,
// second reading, fold, report, trial, fold. The engine does all of them but the judgement steps,
// whose batch prompts are handed as they are to the harness, on its standard input.
//
// THE JUDGE NEVER SEES THE TRUTH. Each unit of the reference is judged in its own temporary
// directory, which holds its captures, the engine and the prompts, under names that tell nothing.
// `leaks` searches that directory, the command and the environment before each step. It does not
// jail the harness: give it one that only reads its working directory (CONTRIBUTING.md).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { hashCorpus, loadReference, reseal } from "./reference-corpus.mjs";
import { CASE_UNITS, observe, scopeDir } from "./trap-catalogue.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGES = join(".ultra11y", "pages");
export const NOT_EXPOSED = "not exposed";
export const NO_PRICE = "no price given: --price-input and --price-output are required to run";
/** The stages of a unit that hold a grid, in the order the run goes through them. */
export const STAGES = ["engine", "first-draft", "second-reading", "final"];
/** The judgement steps, in order. `batch.phase` in run.json. */
export const PHASES = ["adjudicate", "judge", "verify-report"];
/** Declared with --param. What nobody declares is recorded as « not exposed », never guessed. */
const PARAMETERS = ["temperature", "seed", "budget", "effort"];

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const write = (file, data) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : `${JSON.stringify(data, null, 2)}\n`);
};
const walk = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .sort();
/** One digest for a set of files, by relative path. */
export const digest = (dir) => sha256(walk(dir).map((f) => `${relative(dir, f).split(sep).join("/")} ${sha256(readFileSync(f))}\n`).join(""));

// ---- the evidence --------------------------------------------------------------------------

/** What is judged apart: a unit is one audit. The two golden pages are renamed, because their
 *  own names give the answer. `scope` is how the truth calls a captured page or state. */
export function unitsOf(ref) {
  const rendered = join(ref.dir, "rendered");
  const units = {};
  for (const variant of ref.manifest.variants)
    units[variant] = Object.entries(ref.manifest.states).map(([state, s]) => ({
      from: join(rendered, variant, PAGES, s.capture),
      page: s.capture,
      scope: `${variant}/${state}`,
    }));
  for (const [unit, names] of Object.entries(CASE_UNITS))
    units[unit] = names.map((name) => {
      const from = scopeDir(ref, `cases/${name}`);
      return { from, page: basename(from), scope: `cases/${name}` };
    });
  for (const [unit, name] of Object.entries(GOLDEN)) units[unit] = [{ from: join(rendered, PAGES, `${name}-html`), page: `${unit}-html`, scope: `${unit}/page`, rename: [name, unit] }];
  return units;
}
/** Which unit judges each page or state. The name of a scope does not say it: « cases/page-4 » is judged
 *  in `cases-2`. The one map everything that goes from a scope to its unit reads. */
export const ownersOf = (ref) => new Map(Object.entries(unitsOf(ref)).flatMap(([unit, captures]) => captures.map((c) => [c.scope, unit])));
/** Unit to golden page. */
export const GOLDEN = { "town-1": "conforme", "town-2": "non-conforme" };

/** The working directory of the judge: the captures of one unit, and the engine. */
export function prepare(unit, root) {
  for (const { from, page, rename } of unit) {
    const to = join(root, PAGES, page);
    cpSync(from, to, { recursive: true });
    if (!rename) continue;
    for (const f of walk(to)) writeFileSync(f, readFileSync(f, "utf8").replace(new RegExp(`\\b${rename[0]}(?=-html|\\.html)`, "g"), rename[1]));
    const meta = json(join(to, "meta.json"));
    write(join(to, "meta.json"), { ...meta, notes: undefined });
    reseal(to);
  }
  const engine = join(root, "engine", "ultra11y.mjs");
  mkdirSync(dirname(engine));
  copyFileSync(join(REPO, "scripts", "ultra11y.mjs"), engine);
  return engine;
}

// ---- the truth stays out of reach ----------------------------------------------------------

/** Every checkout this repository has here: the truth is in each. */
let checkouts;
function roots() {
  if (checkouts) return checkouts;
  const git = spawnSync("git", ["worktree", "list", "--porcelain"], { cwd: REPO, encoding: "utf8" });
  const listed = [...(git.stdout ?? "").matchAll(/^worktree (.+)$/gm)].map((m) => m[1]);
  checkouts = [...new Set([resolve(REPO), realpathSync(REPO), ...listed])];
  return checkouts;
}

/** The environment of the harness, without anything that names a checkout. */
export function judgeEnv(env = process.env) {
  const named = (v) => roots().some((r) => v.includes(r));
  const kept = Object.entries(env).flatMap(([k, v]) => {
    if (v === undefined || /^(PWD|OLDPWD|INIT_CWD|npm_)/.test(k)) return [];
    if (k === "PATH") return [[k, v.split(delimiter).filter((p) => !named(p)).join(delimiter)]];
    return named(v) ? [] : [[k, v]];
  });
  return Object.fromEntries(kept);
}

/** What `leaks` looks for, read once; and what it found in a file it has already read. */
const sought = new Map();
function soughtIn(ref) {
  if (sought.has(ref.dir)) return sought.get(ref.dir);
  const truth = walk(join(ref.dir, "truth")).concat(walk(ref.dir).filter((f) => f.endsWith(".expected.json")));
  const reasons = new Set();
  const collect = (value) => {
    if (typeof value === "string") return;
    for (const [k, v] of Object.entries(value ?? {})) {
      if (["reason", "why"].includes(k) && typeof v === "string" && v.length > 20) reasons.add(v);
      else collect(v);
    }
  };
  for (const f of truth) collect(json(f));
  const found = { reasons: [...reasons], hashes: new Set(truth.map((f) => sha256(readFileSync(f)))), read: new Map() };
  sought.set(ref.dir, found);
  return found;
}

/** Everything the judge is given that holds an expected answer, or says where one is. */
export function leaks(ref, root, { command = [], env = {} } = {}) {
  const { reasons, hashes, read } = soughtIn(ref);
  const places = [...roots(), ref.dir, "rgaa-golden", ".expected.json", "traps.json", "pending-human-review", ...Object.values(GOLDEN).map((g) => `${g}.html`)];
  const named = (text) => places.filter((n) => text.includes(n)).map((n) => `names ${n}`);
  const told = (text) => [...named(text), ...reasons.filter((r) => text.includes(r)).map((r) => `holds a reason of the truth: « ${r.slice(0, 60)} »`)];
  const found = [];
  if (roots().some((r) => !relative(r, realpathSync(root)).startsWith(".."))) found.push("the working directory is inside a checkout");
  for (const f of walk(root)) {
    const bytes = readFileSync(f);
    const at = relative(root, f);
    const hash = sha256(bytes);
    // The captures and the engine are the same from one step to the next.
    if (!read.has(hash)) read.set(hash, [...(hashes.has(hash) ? ["is a file of the truth"] : []), ...told(bytes.toString("utf8"))]);
    found.push(...[...named(at), ...read.get(hash)].map((what) => `${at} ${what}`));
  }
  found.push(...told(command.join("\n")).map((what) => `the command ${what}`));
  found.push(...told(Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n")).map((what) => `the environment ${what}`));
  return found;
}

// ---- what may be recorded ------------------------------------------------------------------

const SECRET_NAME = /key|token|secret|passw|passphrase|credential|auth|cookie|session/i;
/** A text without the value of any secret variable, without a credential, a session id or a path
 *  of this machine. */
export function scrub(text, root, env = process.env) {
  let out = text;
  for (const [k, v] of Object.entries(env)) if (v && v.length >= 8 && SECRET_NAME.test(k)) out = out.replaceAll(v, "<secret>");
  if (root) for (const r of new Set([realpathSync(root), root])) out = out.replaceAll(r, "<work>");
  return out
    .replaceAll(homedir(), "~")
    .replace(/"(session_id|uuid)"\s*:\s*"[^"]*"/g, '"$1":"<removed>"')
    .replace(/\b(sk|pk|ghp|gho|github_pat|glpat|xox[abp])[-_][\w-]{12,}/g, "<secret>")
    .replace(/(\b[a-z][\w+.-]*:\/\/)[^/?#\s"'<>\\]+@/gi, "$1<secret>@")
    .replace(/\b(Bearer)\s+[\w.~+/-]{12,}=*/gi, "$1 <secret>");
}
/** Does this name hold a secret? `--max-tokens 4096` is a setting, `--no-session-persistence` a switch. */
const isSecret = (name, value) => SECRET_NAME.test(name) && !/^--?no-/i.test(name) && !(/tokens$/i.test(name) && /^\d+(?![\w.-])/.test(value));
/** `--flag=value`, `KEY=value`, `?name=value`, however many of them follow each other. */
function withoutAssigned(arg) {
  const at = arg.indexOf("=");
  if (at < 0) return arg;
  const [left, value] = [arg.slice(0, at), arg.slice(at + 1)];
  return `${left}=${isSecret(/[\w.-]*$/.exec(left)[0], value) ? "<secret>" : withoutAssigned(value)}`;
}
/** How a header announces its secret: the next word is the secret, or the first of several. */
const SCHEME = /^["'\\]*(bearer|basic|digest|token|negotiate|apikey)$/i;
/** `Header:value`, `"key":"value"`, wherever they are in the word. `runsOn`: the name whose value is not
 *  over when the word is. */
function withoutNamed(arg) {
  for (const m of arg.matchAll(/([\w-]+)\\?["']?:(?!\/\/)(?=.)/g)) {
    const at = m.index + m[0].length;
    const [head, value] = [arg.slice(0, at), arg.slice(at)];
    if (!isSecret(m[1], value)) continue;
    if (SCHEME.test(value)) return { text: arg, runsOn: m[1] };
    const quote = /^\\?["']/.exec(value)?.[0] ?? "";
    const end = quote ? value.indexOf(quote, quote.length) : -1;
    if (end < 0) return { text: `${head}<secret>`, runsOn: m[1] };
    const rest = withoutNamed(value.slice(end));
    return { ...rest, text: `${head}${quote}<secret>${rest.text}` };
  }
  return { text: arg };
}
/** The quote that is open once `word` is read, `open` being the one it starts in. An apostrophe inside
 *  a word opens nothing. */
function quoteAfter(word, open) {
  for (const [i, c] of [...word].entries()) {
    if (word[i - 1] === "\\") continue;
    if (open ? c === open : /["']/.test(c) && /^$|[=:([{,]/.test(word[i - 1] ?? "")) open = open ? "" : c;
  }
  return open;
}
/** The command as recorded: every option stays, the whole value of a secret one goes, whichever way it
 *  is passed. The command was split on spaces, so a value runs over several words: to the end of its
 *  quotes, or as long as `;` and `,` say that it goes on. */
export function recordedCommand(command, env) {
  let name = ""; // the secret option or header whose value comes next, or goes on
  let open = ""; // the quote this word starts in
  let until = ""; // the quote that closes a secret value
  const read = (arg, inside) => {
    const goesOn = (secret) => {
      until = open;
      name = !open && /[;,]$/.test(arg) ? secret : "";
    };
    if (until) {
      if (open !== until) until = "";
      return "<secret>";
    }
    const flag = !inside && /^(--[a-z][\w-]*(=.*)?|-[a-z])$/is.test(arg);
    if (name && !flag && isSecret(name, arg)) {
      if (!SCHEME.test(arg)) goesOn(name);
      return SCHEME.test(arg) ? arg : "<secret>";
    }
    const named = /^["'\\]*(--?[\w-]+)$|([\w-]+)\\?["']?:$/.exec(arg);
    name = named?.[1] ?? named?.[2] ?? "";
    const { text, runsOn } = withoutNamed(arg);
    const kept = withoutAssigned(text);
    if (runsOn && SCHEME.test(arg.slice(arg.lastIndexOf(":") + 1))) name = runsOn;
    else if (runsOn) goesOn(runsOn);
    else if (kept !== text) goesOn("cookie");
    return scrub(kept, undefined, env);
  };
  return command.map((arg) => {
    const inside = open;
    open = quoteAfter(arg, inside);
    const kept = read(arg, inside);
    // The quote that closed with the value stays: read again, the record opens and closes alike.
    return quoteAfter(kept, inside) === open ? kept : kept + (/\\?["'][\]}"'\\]*$/.exec(arg)?.[0] ?? "");
  });
}

// ---- the judge -----------------------------------------------------------------------------

/** What a harness printed: the answer, and what it says of itself. Claude Code's
 *  `--output-format json` envelope is read; any other output is the answer itself. */
export function readAnswer(stdout) {
  let text = stdout;
  const meta = { models: [], format: "bare answer", costUsd: NOT_EXPOSED, usage: NOT_EXPOSED };
  try {
    const envelope = JSON.parse(stdout);
    if (typeof envelope.result === "string") {
      text = envelope.result;
      meta.format = "json envelope";
      meta.models = Object.keys(envelope.modelUsage ?? {}).sort();
      if (typeof envelope.total_cost_usd === "number") {
        meta.costUsd = envelope.total_cost_usd;
        // A harness that does not know the prices of the provider says « unknown » here.
        meta.costBasis = [...new Set(Object.values(envelope.modelUsage ?? {}).map((m) => m.costBasis ?? NOT_EXPOSED))].join(", ") || NOT_EXPOSED;
      }
      const u = envelope.usage;
      if (u) meta.usage = { input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0 };
    }
  } catch {
    /* not an envelope */
  }
  for (const candidate of [text, /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(text)?.[1], text.slice(Math.max(0, text.search(/\{\s*"(?:verdicts|entries)"\s*:/)), text.lastIndexOf("}") + 1)]) {
    try {
      const { verdicts, entries } = JSON.parse(candidate);
      if (Array.isArray(verdicts ?? entries)) return { ...meta, answers: (verdicts ?? entries).filter((v) => v && typeof v === "object") };
    } catch {
      /* the next reading */
    }
  }
  return meta;
}

/** A judge that runs a real harness: the prompt on its standard input, its answer on its output.
 *  Out of time, it is killed, whatever it does of a polite signal, and so is what it started: a
 *  wrapper gone alone would leave its model call running, and paid for.
 *  Its standard input is a file, not a pipe: on macOS, Node has been seen never to close that pipe,
 *  and the harness then waits for the end of its prompt until the time limit. */
export function harnessJudge({ command, timeoutMs }) {
  return ({ prompt, root, env }) => {
    const dir = mkdtempSync(join(tmpdir(), "ultra11y-prompt-"));
    writeFileSync(join(dir, "prompt.md"), prompt, { mode: 0o600 });
    const input = openSync(join(dir, "prompt.md"), "r");
    let r;
    try {
      r = spawnSync(command[0], command.slice(1), { cwd: root, env: { ...env, PWD: root }, stdio: [input, "pipe", "pipe"], encoding: "utf8", timeout: timeoutMs, maxBuffer: 1 << 28, killSignal: "SIGKILL", detached: true });
    } finally {
      closeSync(input);
      rmSync(dir, { recursive: true, force: true });
    }
    if (r.error?.code === "ETIMEDOUT")
      try {
        process.kill(-r.pid, "SIGKILL");
      } catch {
        /* it left nothing behind */
      }
    const failure = typeof r.status === "number" ? r.status && `exit ${r.status}` : (r.error?.code ?? `killed by ${r.signal}`);
    return { stdout: r.stdout ?? "", ...(failure ? { failure, stderr: r.stderr ?? "" } : {}) };
  };
}

/** The identity of a claim on trial: its number changes with the list, not what it says. */
const claimKey = (it) => [it.kind ?? "nc", it.criteriaId, it.file, it.line, it.selector, ...(it.page ? [it.page] : [])].join(" ");

/** A judge that repeats frozen answers, by criterion, entry and claim: no model is called. */
export function replayJudge({ answers }) {
  return ({ batch }) => {
    const of = { adjudicate: (it) => answers.adjudicate.filter((v) => v.criteriaId === it.criteriaId), judge: (it) => answers.judge.filter((e) => e.id === it.id) };
    const trial = (it) => answers["verify-report"].filter((v) => v.claim === claimKey(it)).map(({ claim: _claim, ...v }) => ({ ...v, n: it.n }));
    return { stdout: JSON.stringify({ [batch.phase === "judge" ? "entries" : "verdicts"]: batch.items.flatMap(of[batch.phase] ?? trial) }) };
  };
}

// ---- one unit, through the steps of the skill ----------------------------------------------

/** What an answer of each phase is about. */
const KEYS = { adjudicate: "criteriaId", judge: "id", "verify-report": "n" };
/** The judgement step of the manifest, by phase: its id, but for the trial. */
const phaseOf = (step) => (step.id === "verify" ? "verify-report" : step.id);
/** Why a unit has no second reading when it stopped there. */
const STOPPED = "the run stopped after the first draft";

/** Drive one unit. `planning`: nobody answers, and only what each phase is handed is kept. */
function runUnit({ ref, unit, captures, judge, record = () => [], planning = false, secondReading = true, identity = {}, env = process.env, command = [] }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "audit-")));
  const result = { stages: {}, decisions: Object.fromEntries(PHASES.map((p) => [p, []])), prompts: {}, handed: {}, judge: { status: "absent", reason: STOPPED } };
  try {
    const engine = prepare(captures, root);
    result.evidence = digest(join(root, PAGES));
    const run = join(root, "run");
    mkdirSync(run);
    const cleanEnv = judgeEnv(env);
    const ultra11y = (args) => {
      const r = spawnSync(process.execPath, [engine, ...args], { cwd: root, env: { ...cleanEnv, PWD: root }, encoding: "utf8", maxBuffer: 1 << 28 });
      if (r.status !== 0 && r.status !== 1) throw new Error(`${unit}: ultra11y ${args[0]} exited ${r.status}: ${r.stderr}`);
      return r.stdout;
    };
    const manifest = () => JSON.parse(ultra11y(["orchestrate", "--run", run, "--manifest", "--json"]));
    const readStage = () => (planning ? undefined : stageOf(ultra11y, run, captures));
    const todo = (step) => json(step.worklist);
    let report = "";

    for (let id = "audit"; id && id !== "gate"; ) {
      const step = manifest().steps.find((s) => s.id === id);
      id = step.next;
      if (step.kind === "engine") {
        const args = step.argv.slice(2).map((a) => (a === "<globs>" ? PAGES : a === "<report.md>" ? report : a));
        // The trial covers every claim, and its outcome is applied: references/full-audit.md.
        if (step.id === "verify-worklist") args.push("--max-verify", "0");
        if (step.id === "verify-fold") args.push("--prune", "--out", run);
        const out = ultra11y([...args, "--json"]);
        if (step.id === "audit") result.stages.engine = readStage();
        if (step.id === "report") report = JSON.parse(out).path;
        if (step.id === "adjudicate-fold") {
          const fold = JSON.parse(out);
          result.fold = Object.fromEntries(["applied", "stillManual", "rejectedCriteria", "refusals", "issues", "notInWorklist"].map((k) => [k, fold[k]]));
          result.stages["first-draft"] = readStage();
          if (!secondReading) break;
        }
        if (step.id === "judge-fold") {
          // The record the engine keeps in the audit, as it is. A refused file leaves none.
          const { refused } = JSON.parse(out);
          const { secondReading: reading } = json(join(run, "audit-latest.json")).core;
          result.judge = refused ? { status: "absent", reason: `refused by the engine: ${refused}` } : { status: "present", reading };
          if (!refused) result.stages["second-reading"] = readStage();
        }
        if (step.id === "verify-fold") result.stages.final = readStage();
        continue;
      }
      // A judgement step. `orchestrate` writes its batches: the prompts are its own, untouched.
      const phase = phaseOf(step);
      const key = KEYS[phase];
      const { batches, schema } = step.ready ? (ultra11y(["orchestrate", "--run", run, "--phase", phase]), json(step.batchFile)) : { batches: [] };
      // The fields an answer fills: the ones the skill asks for.
      const fields = schema ? Object.keys(Object.values(schema.properties)[0].items.properties).filter((k) => k !== key) : [];
      if (phase === "adjudicate") {
        result.shown = todo(step).items;
        for (const b of batches) result.prompts[b.id] = { sha256: sha256(readFileSync(b.prompt, "utf8").replaceAll(root, "<work>")), bytes: readFileSync(b.prompt).length };
      }
      // All that the phase gives to read: its prompts, then the contract and the briefs they name.
      // The worklist is in the prompts. The report is named after the day.
      const neutral = (text) => [root, ...(report ? [basename(report)] : [])].reduce((s, name) => s.replaceAll(name, "<name>"), text);
      const read = [...batches.map((b) => b.prompt), ...step.inputs.filter((f) => f !== step.worklist).flatMap((f) => (f.endsWith(".md") ? [f] : walk(f)))];
      if (batches.length) result.handed[phase] = sha256(read.map((f) => `${relative(run, f)} ${sha256(neutral(readFileSync(f, "utf8")))}\n`).join(""));
      const list = step.ready ? todo(step) : [];
      const items = Array.isArray(list) ? list : (list.items ?? list.entries);
      // What the second reading settled comes to the trial with its verdict: it is not asked again.
      const asked = new Set(batches.flatMap((b) => b.ids));
      const keyOf = (x) => String(x[key]);
      const found = batches.length && !planning ? leaks(ref, root, { command, env: cleanEnv }) : [];
      if (found.length) throw new Error(`${unit}: the judge could reach the truth\n${found.join("\n")}`);
      for (const batch of batches) {
        const prompt = readFileSync(batch.prompt, "utf8");
        const answer = record(unit, batch, prompt, root, () => judge({ batch, prompt, root, env: cleanEnv }));
        for (const v of answer) {
          const item = batch.ids.includes(keyOf(v)) ? items.find((i) => keyOf(i) === keyOf(v)) : undefined;
          const claim = phase === "verify-report" && item ? { claim: claimKey(item) } : {};
          const taken = item && result.decisions[phase].some((d) => keyOf(d) === keyOf(v) && !d.ignored);
          result.decisions[phase].push({ batch: batch.id, ...claim, ...v, ...(!item ? { ignored: "not an item of this batch" } : taken ? { ignored: "answered twice" } : {}) });
          if (item && !taken) for (const k of fields) if (v[k] !== undefined) item[k] = v[k];
        }
      }
      if (phase === "judge") {
        list.judge = identity;
        // Which page each place is on: an answer names the place, the evaluation reads by page.
        if (step.ready) result.places = Object.fromEntries(list.places.map((p) => [p.id, p.page ?? null]));
      }
      if (step.ready) write(step.worklist, list);
      if (phase === "verify-report") result.trial = trialOf(items.filter((i) => asked.has(keyOf(i))));
    }
    result.judge = { kind: "ultra11y-judge-decisions", schemaVersion: 1, ...result.judge, ...(result.places ? { places: result.places } : {}), trial: result.trial ?? { status: "absent", reason: STOPPED } };
    return result;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The grid and the observations of the audit as it is now: for the whole unit, and for each
 *  captured page or state. Read off the documents the engine publishes, as any reader does. */
function stageOf(ultra11y, run, captures) {
  const audit = json(join(run, "audit-latest.json"));
  // A page carries the findings of its states. The truth speaks of each state apart, so each is
  // read as a declared page of its own, off a copy: the run itself is left as it is.
  const apart = ({ kind: _kind, parent: _parent, journey: _journey, ...page }) => ({ ...page, declared: true });
  const file = join(run, "states.json");
  const scope = { ...audit.scope, pages: audit.scope.pages.map(apart) };
  write(file, { ...audit, scope, ...(audit.core ? { core: { ...audit.core, scope: { ...audit.core.scope, pages: audit.core.scope.pages.map(apart) } } } : {}) });
  const { pages, testRecord } = JSON.parse(ultra11y(["pages", "--in", file, "--json"]));
  rmSync(file);
  const rows = audit.criteria;
  const status = (r) => (r.status === "C" && r.inapplicable ? "NA" : r.status);
  const grid = Object.fromEntries(
    rows.map((r) => [r.id, { status: status(r), ...(r.decidedBy ? { decidedBy: r.decidedBy } : {}), ...(r.justification ? { justification: r.justification } : {}), findings: r.findings.filter((f) => !f.advisory).length }]),
  );
  // A finding an agent filed names its capture by its path only.
  const pageOf = (f) => f.page ?? /(?:^|\/)\.ultra11y\/pages\/([^/]+)\//.exec(f.file)?.[1];
  const scopes = {};
  for (const { page, scope } of captures) {
    const here = pages.find((p) => p.id === page);
    if (!here) continue; // not audited: the evaluator reports the scope as not covered
    const derived = here.criteria.map((c) => ({ id: c.id, status: status(c), findings: rows.find((r) => r.id === c.id).findings.filter((f) => pageOf(f) === page) }));
    scopes[scope] = observe(derived, { criteria: rows });
  }
  return { grid, scopes, collection: audit.scope.collection ?? null, coverage: audit.scope.pageCoverage ?? null, tests: testRecord };
}

/** What the judge was shown on a page, for a criterion its output leaves open. */
export function addShown(stage, shown, captures) {
  for (const { page, scope } of captures) {
    const file = `${PAGES.split(sep).join("/")}/${page}/`;
    const here = (at) => at.startsWith(file);
    for (const item of shown) {
      const observed = stage.scopes[scope]?.[item.criteriaId];
      if (observed?.status !== "manual") continue;
      // Siblings are the same content elsewhere: what is said of the representative holds for them.
      const evidence = item.evidence.flatMap(({ alsoAt = [], ...e }) => [`${e.file}:${e.line}`, ...alsoAt].filter(here).map((at) => ({ ...e, line: Number(at.slice(at.lastIndexOf(":") + 1)) })));
      const signals = (item.signals ?? []).filter((s) => here(s.file ?? ""));
      observed.shown = observe([{ id: item.criteriaId, status: "manual", findings: [] }], { worklist: [{ ...item, evidence, signals }] })[item.criteriaId].shown;
    }
  }
}

/** The trial, as the evaluator reads it: the claims the second reading had not settled. */
function trialOf(items) {
  const OUTCOME = { supported: "upheld", partial: "upheld", refuted: "withdrawn", unsupported: "withdrawn" };
  const claims = items.map((it) => ({
    id: claimKey(it),
    criterion: it.criteriaId,
    outcome: OUTCOME[String(it.verdict ?? "").trim().toLowerCase()] ?? "not-judged",
    note: it.note ?? "",
  }));
  return { status: "present", expected: claims.length, judged: claims.filter((c) => c.outcome !== "not-judged").length, claims };
}

// ---- the run -------------------------------------------------------------------------------

/** The identity of what a unit hands to the judge: each prompt of the first phase, then each phase
 *  whole, briefs and contracts included. */
export const promptsOf = ({ prompts, handed }) => ({ ...Object.fromEntries(Object.entries(prompts).map(([id, p]) => [id, p.sha256])), ...handed });

/** What identifies a run. Two runs are comparable when this is the same, bit for bit. */
export function configOf({ ref, units, plans, harness, parameters, secondReading }) {
  const engine = readFileSync(join(REPO, "scripts", "ultra11y.mjs"));
  const standard = join(REPO, "src", "data", "standards");
  const skill = join(REPO, "skills", "ultra11y");
  return {
    evidence: {
      revision: ref.manifest.revisions.at(-1).revision,
      corpus: hashCorpus(ref.dir).corpus,
      browser: ref.manifest.environment.browser,
      units: Object.fromEntries(units.map((u) => [u, plans[u].evidence])),
    },
    engine: { version: json(join(REPO, "package.json")).version, sha256: sha256(engine) },
    standard: { ...ref.manifest.standard, sha256: sha256(Buffer.concat(["rgaa.json", "rgaa.glossary.json"].map((f) => readFileSync(join(standard, f))))) },
    skill: { sha256: sha256([join(skill, "SKILL.md"), ...walk(join(skill, "references"))].map((f) => sha256(readFileSync(f))).join("")) },
    runner: { sha256: sha256(readFileSync(fileURLToPath(import.meta.url))) },
    prompts: Object.fromEntries(units.map((u) => [u, promptsOf(plans[u])])),
    phases: secondReading ? PHASES : PHASES.slice(0, 1),
    order: "units then batches, one at a time, as listed",
    harness,
    parameters: { ...Object.fromEntries(PARAMETERS.map((p) => [p, NOT_EXPOSED])), ...parameters },
  };
}

/** What each phase hands to the judge, unit by unit, as long as nobody answers: free. The prompts of
 *  the first phase are also what the estimate rests on. */
export function planRun({ ref = loadReference(), units = Object.keys(unitsOf(ref)) } = {}) {
  const all = unitsOf(ref);
  return Object.fromEntries(
    units.map((unit) => {
      const { evidence, prompts, handed } = runUnit({ ref, unit, captures: all[unit], planning: true });
      return [unit, { evidence, prompts, handed }];
    }),
  );
}

/** The cost of `passes` runs of a plan. `basis`: tokens measured on earlier calls. */
export function estimateCost({ plans, passes, secondReading, prices, basis }) {
  const batches = Object.values(plans).flatMap((p) => Object.values(p.prompts));
  const readings = secondReading ? PHASES.length : 1;
  const calls = batches.length * passes * readings;
  const bytes = batches.reduce((n, b) => n + b.bytes, 0);
  const input = Math.round(bytes * basis.inputPerPromptByte * passes * readings);
  const output = Math.round(calls * basis.outputPerCall);
  return {
    calls,
    inputTokens: input,
    outputTokens: output,
    costUsd: prices ? (input * prices.input + output * prices.output) / 1e6 : null,
    basis: [
      `${batches.length} batch prompts, ${bytes} bytes, measured`,
      `${basis.inputPerPromptByte} input tokens per prompt byte and ${basis.outputPerCall} output tokens per call, as measured on ${basis.source}`,
      ...(secondReading ? ["the second reading and the trial depend on the first answers: each counted at the size of the first"] : []),
      `${passes} independent pass(es)`,
      prices ? `${prices.input} and ${prices.output} USD per million input and output tokens, as given` : NO_PRICE,
      "another model reads more or fewer files, and caching is not deducted: an order of magnitude, not a quote",
    ],
  };
}

/** Calls that fail one after the other before the rest of the pass is given up: a harness that is
 *  signed out, or out of quota, answers no better the hundredth time. */
const GIVE_UP = 3;

/** Run the plan once, and write everything under `out`. `assumedCost`: what a call whose cost the
 *  harness does not say counts for, against `maxCost`. */
export function runPass({ ref = loadReference(), out, name, plans, judge, harness, parameters = {}, secondReading = true, maxCost, assumedCost = () => 0, env = process.env, command = [], now = () => new Date() }) {
  if (existsSync(out)) throw new Error(`${out} exists: a run never overwrites another, nor resumes it. Give another --name or --out`);
  const units = Object.keys(plans);
  const captures = unitsOf(ref);
  const config = configOf({ ref, units, plans, harness, parameters, secondReading });
  const batches = [];
  const manifest = { kind: "ultra11y-judgment-run", schemaVersion: 1, name, startedAt: now().toISOString(), complete: false, config, batches };
  const save = () => write(join(out, "run.json"), manifest);
  const reportedCost = () => batches.reduce((n, b) => n + (typeof b.costUsd === "number" ? b.costUsd : 0), 0);
  let spent = 0;

  const identity = { session: name, model: harness.model, parameters: config.parameters };
  const record = (unit, batch, prompt, root, call) => {
    const entry = { order: batches.length + 1, unit, phase: batch.phase, batch: batch.id, items: batch.ids, promptSha256: sha256(prompt.replaceAll(root, "<work>")), promptBytes: Buffer.byteLength(prompt) };
    const last = batches.slice(-GIVE_UP);
    const givenUp = last.length === GIVE_UP && last.every((b) => b.status === "failed" || b.status === "not-run");
    const stop = maxCost !== undefined && spent >= maxCost ? `the ${maxCost} USD cap is reached` : givenUp ? `${GIVE_UP} calls in a row failed` : undefined;
    batches.push(entry);
    if (stop) {
      Object.assign(entry, { status: "not-run", reason: stop });
      save();
      return [];
    }
    const t0 = performance.now();
    const { stdout, failure, stderr = "" } = call();
    const clean = scrub(stdout, root, env);
    const { answers, ...meta } = readAnswer(clean);
    // An item nobody ruled on is a gap of the run, not a verdict.
    const missing = batch.ids.filter((id) => !answers?.some((v) => String(v?.[KEYS[batch.phase]]) === id));
    const status = failure ? "failed" : !answers ? "invalid-output" : missing.length ? "incomplete-answer" : "answered";
    // What it said last, on its way out: the one clue there is.
    const said = scrub(stderr, root, env).trim().split("\n").at(-1).slice(0, 200);
    const reason = failure ? `${failure}${said ? `: ${said}` : ""}` : (status === "incomplete-answer" ? `no answer for ${missing.join(", ")}` : undefined);
    spent += typeof meta.costUsd === "number" ? meta.costUsd : assumedCost(meta.usage);
    Object.assign(entry, { status, ...(reason ? { reason } : {}), durationMs: Math.round(performance.now() - t0), ...meta });
    write(join(out, "raw", unit, `${batch.id}.txt`), clean);
    save();
    // The judge named the files as it saw them.
    return failure || !answers ? [] : JSON.parse(JSON.stringify(answers).replaceAll("<work>/", ""));
  };

  save();
  for (const unit of units) {
    const r = runUnit({ ref, unit, captures: captures[unit], judge, record, secondReading, identity, env, command });
    const dir = join(out, "units", unit);
    for (const [stage, value] of Object.entries(r.stages)) {
      addShown(value, r.shown, captures[unit]);
      write(join(dir, `${stage}.json`), { kind: "ultra11y-judgment-stage", schemaVersion: 1, unit, stage, ...value });
    }
    write(join(dir, "decisions.json"), { ...r.decisions, fold: r.fold });
    write(join(dir, "judge.json"), r.judge);
    (manifest.handed ??= {})[unit] = r.handed;
  }
  // What nobody says is « not exposed »: the provider is declared, the rest is read off the answers.
  const reported = [...new Set(batches.flatMap((b) => b.models ?? []))].sort();
  const formats = [...new Set(batches.flatMap((b) => (["answered", "incomplete-answer"].includes(b.status) ? [b.format] : [])))].sort();
  config.harness = { ...harness, provider: harness.provider ?? NOT_EXPOSED, format: formats.join(", ") || NOT_EXPOSED, reportedModels: reported.length ? reported : (harness.reportedModels ?? [NOT_EXPOSED]) };
  const costs = batches.filter((b) => b.status !== "not-run").map((b) => b.costUsd);
  manifest.costUsd = costs.some((c) => typeof c === "number") ? { reported: reportedCost(), calls: costs.filter((c) => typeof c === "number").length, of: costs.length } : NOT_EXPOSED;
  manifest.durationMs = batches.reduce((n, b) => n + (b.durationMs ?? 0), 0);
  manifest.complete = batches.every((b) => b.status === "answered");
  save();
  return manifest;
}

// ---- the command line ----------------------------------------------------------------------

const USAGE = `usage: node scripts/judgment-run.mjs --command "<harness command, prompt on stdin>" --model <id> [options]
       node scripts/judgment-run.mjs --answers <file> --out <dir>

Without --execute, prints the plan and its estimated cost, and calls nothing.
  --units a,b,cases,cases-2,town-1,town-2   part of the reference (default: all)
  --passes <n>                      independent passes (default 3, the minimum for a qualification)
  --name <name>                     name of the passes: <name>-1, <name>-2…
  --out <dir>                       where the runs are written
  --first-draft-only                stop before the second reading and the trial
  --harness-version <v>             when \`<command> --version\` does not say it
  --provider <name>                 who serves the model: recorded, « not exposed » when not given
  --param <name>=<value>            an effective parameter of the model, repeatable
  --price-input, --price-output     USD per million tokens, required to run
  --max-cost <usd>                  stop calling once this much is spent, per pass. A call whose cost
                                    the harness does not report counts for its tokens at the prices
                                    given, or for the estimate
  --timeout <minutes>               per batch (default 30)
  --execute                         run it, and pay for it. Refused in CI`;
export const FROZEN = join(REPO, "tests", "fixtures", "judgment-benchmark", "answers.json");

export function main(argv, { env = process.env, log = console.log, error = console.error } = {}) {
  const usage = (message) => (error(`${message}\n\n${USAGE}`), 2);
  let o;
  try {
    const value = { type: "string" };
    const flag = { type: "boolean", default: false };
    o = parseArgs({
      args: argv,
      options: {
        command: value, model: value, units: value, passes: { ...value, default: "3" }, name: { ...value, default: "pass" }, out: value, answers: value,
        "harness-version": value, provider: value, param: { ...value, multiple: true, default: [] }, "price-input": value, "price-output": value, "max-cost": value,
        timeout: { ...value, default: "30" }, "first-draft-only": flag, execute: flag, help: flag,
      },
    }).values;
  } catch (e) {
    return usage(e.message);
  }
  if (o.help) return log(USAGE), 0;
  const numbers = Object.fromEntries(["passes", "price-input", "price-output", "max-cost", "timeout"].map((k) => [k, o[k] === undefined ? undefined : Number(o[k])]));
  for (const [k, n] of Object.entries(numbers)) if (n !== undefined && !(n >= 0)) return usage(`--${k} must be a positive number`);
  const { passes } = numbers;
  if (!Number.isInteger(passes) || passes < 1) return usage("--passes must be at least 1");
  const ref = loadReference();
  const known = Object.keys(unitsOf(ref));
  const secondReading = !o["first-draft-only"];

  if (o.answers) {
    if (o.execute || o.command) return usage("--answers replays frozen answers: it takes neither --command nor --execute");
    if (!o.out) return usage("--out is required");
    const frozen = json(o.answers);
    const units = o.units?.split(",") ?? [frozen.metadata.unit];
    if (units.some((u) => u !== frozen.metadata.unit)) return usage(`these answers are about ${frozen.metadata.unit} only`);
    const { model, date } = frozen.metadata;
    const harness = { name: "replay", version: sha256(readFileSync(o.answers)), command: [], model, reportedModels: [`${model}, frozen on ${date}`] };
    runPass({ ref, out: resolve(o.out), name: o.name, plans: planRun({ ref, units }), judge: replayJudge(frozen), harness, secondReading, env });
    log(`replayed ${units.join(", ")} → ${o.out} (no model called)`);
    return 0;
  }

  const units = o.units?.split(",") ?? known;
  const unknown = units.filter((u) => !known.includes(u));
  if (unknown.length) return usage(`unknown unit ${unknown.join(", ")}: expected ${known.join(", ")}`);
  if (!o.command?.trim() || !o.model) return usage("--command and --model are required");
  const parameters = Object.fromEntries(o.param.map((p) => [p.slice(0, p.indexOf("=")), scrub(withoutAssigned(p.slice(p.indexOf("=") + 1)), undefined, env)]));
  if (o.param.some((p) => !/^[\w-]+=./.test(p) || SECRET_NAME.test(p.slice(0, p.indexOf("="))))) return usage("--param takes <name>=<value>, and never a secret");

  const plans = planRun({ ref, units });
  const prices = numbers["price-input"] !== undefined && numbers["price-output"] !== undefined ? { input: numbers["price-input"], output: numbers["price-output"] } : undefined;
  const { metadata } = json(FROZEN);
  const estimate = estimateCost({ plans, passes, secondReading, prices, basis: metadata.measured });
  log(`units: ${units.join(", ")} · ${estimate.calls} calls · ${estimate.inputTokens} input and ${estimate.outputTokens} output tokens`);
  log(`estimated cost: ${estimate.costUsd === null ? "unknown" : `${estimate.costUsd.toFixed(2)} USD`}`);
  for (const b of estimate.basis) log(`  - ${b}`);
  if (!o.execute) return log("\nNothing was called. Add --execute to run it."), 0;

  if (env.CI) return error("refused: a paid run never starts in CI"), 2;
  if (!prices) return usage(NO_PRICE);
  if (!o.out) return usage("--out is required");
  // Before the first call: the passes before the one that cannot be written would be paid for nothing.
  const names = Array.from({ length: passes }, (_, i) => `${o.name}-${i + 1}`);
  const outs = names.map((name) => join(resolve(o.out), name));
  const taken = outs.filter((out) => existsSync(out));
  if (taken.length) return usage(`${taken.join(", ")} exists: a run never overwrites another, nor resumes it. Give another --name or --out`);
  const command = o.command.trim().split(/\s+/);
  const version = o["harness-version"] ?? (spawnSync(command[0], ["--version"], { encoding: "utf8", env: judgeEnv(env), cwd: tmpdir(), timeout: 30_000 }).stdout ?? "").trim().split("\n")[0];
  const harness = { name: command[0].split("/").at(-1), version: scrub(version, undefined, env) || NOT_EXPOSED, command: recordedCommand(command, env), model: o.model, ...(o.provider ? { provider: o.provider } : {}) };
  const perCall = estimate.costUsd / estimate.calls;
  const assumedCost = (usage) => (usage === NOT_EXPOSED ? perCall : (usage.input * prices.input + usage.output * prices.output) / 1e6);
  let incomplete = 0;
  for (const [i, out] of outs.entries()) {
    const run = runPass({ ref, out, name: names[i], plans, judge: harnessJudge({ command, timeoutMs: numbers.timeout * 60_000 }), harness, parameters, secondReading, maxCost: numbers["max-cost"], assumedCost, env, command });
    log(`${run.name}: ${run.complete ? "complete" : "INCOMPLETE, see run.json"} → ${out}`);
    if (run.complete) continue;
    incomplete++;
    if (run.batches.some((b) => b.status === "answered")) continue;
    error(`${run.name}: nothing was answered (${run.batches[0]?.reason ?? run.batches[0]?.status}), so no other pass is started`);
    break;
  }
  return incomplete ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
