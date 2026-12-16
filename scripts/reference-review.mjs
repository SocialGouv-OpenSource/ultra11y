#!/usr/bin/env node
// DEV-ONLY (not published). The human review of the frozen RGAA reference (#273, #274): a person
// reads each expected verdict beside the official test and the recorded page, and says whether they
// agree.
//
//   node scripts/reference-review.mjs [--out <file.html>] [--lang fr|en]   write the page to review on
//   node scripts/reference-review.mjs --apply <answers.json> --by "<name>"  record what was agreed with
//   node scripts/reference-review.mjs --status [--answers <answers.json>]   where the review stands
//
// The page shows the answers of the truth: never hand it to a model under evaluation. It asks for an
// answer and suggests none. `--apply` records agreements only, under the name given, and never from a
// session a coding agent announces; it changes no expected verdict, whatever the answers say.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { agentSession } from "../src/agent-session.ts";
import { GOLDEN_PAGES, integrityIssues, loadReference, PENDING, REFERENCE_DIR, sealRevision, truthFiles } from "./reference-corpus.mjs";
import { scopeDir } from "./trap-catalogue.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const FORMAT = "ultra11y-reference-review";

// ---- the answers ---------------------------------------------------------------------------

/** Record the answers of `by`. Nothing is written when `refused` is set. */
export function applyAnswers(ref, file, { by, env = process.env, date = new Date().toISOString().slice(0, 10) } = {}) {
  const no = (message) => ({ refused: message });
  const agent = agentSession(env);
  if (agent) return no(`${agent} is set: a coding agent runs this session. A review is a person's, recorded from their own terminal.`);
  if (!by?.trim()) return no('who reviewed? Give --by "<name>". The name is written in the truth, which is public.');
  const { key, version } = ref.manifest.standard;
  if (file?.format !== FORMAT || !file.answers || typeof file.answers !== "object") return no("this is not a file of answers exported by the review page.");
  if (file.standard?.key !== key || file.standard?.version !== version) return no(`these answers are about ${file.standard?.key} ${file.standard?.version}, the reference is ${key} ${version}.`);
  const moved = integrityIssues(ref);
  if (moved.length) return no(`the reference is not the one its last revision sealed:\n${moved.slice(0, 10).map((m) => `  ${m}`).join("\n")}`);

  const files = truthFiles(ref);
  const entries = new Map(files.flatMap((f) => f.entries.map((e) => [e.key, e])));
  const out = { agreed: [], already: [], left: [], stale: [], invalid: [] };
  for (const [id, a] of Object.entries(file.answers)) {
    const e = entries.get(id);
    const comment = typeof a?.comment === "string" ? a.comment.trim() : "";
    if (!e || a?.sha !== e.sha) out.stale.push({ key: id, answer: a?.answer, comment });
    else if (a.answer === "disagree" || a.answer === "cannot-tell") out.left.push({ key: id, answer: a.answer, comment });
    else if (a.answer !== "agree") out.invalid.push({ key: id });
    else if (e.row.review && e.row.review !== PENDING) out.already.push(id);
    else out.agreed.push(id);
  }
  const revision = ref.manifest.revisions.at(-1).revision;
  out.unanswered = files.flatMap((f) => f.entries).filter((e) => e.review === PENDING && !e.follows && !file.answers[e.key]).length;
  if (!out.agreed.length) return out;

  // What was reviewed is the truth of the last revision: an entry nobody recorded yet dates from it.
  ref.manifest.entries ??= { [revision]: Object.fromEntries([...entries].map(([id, e]) => [id, e.sha])) };
  const counts = [];
  for (const { file: name, data, entries: rows } of files) {
    const mine = rows.filter((e) => out.agreed.includes(e.key));
    if (!mine.length) continue;
    for (const e of mine) e.row.review = { reviewedBy: by.trim(), date, revision };
    if (typeof data.$comment === "string") data.$comment = data.$comment.replace(" No human review of this grid is on record.", "");
    writeFileSync(join(ref.dir, name), `${JSON.stringify(data, null, 2)}\n`);
    counts.push(`${basename(name)}: ${mine.length}`);
  }
  out.sealed = sealRevision(ref, `Human review: ${plural(out.agreed.length, "entry", "entries")} agreed with (${counts.join(", ")}). No expected verdict changed.`);
  return out;
}

/** How many entries each truth file holds, and where their review stands. The truth only knows what
 *  was agreed with: what was disagreed with is read in `answers`, when it is given. */
export function reviewStatus(ref, answers) {
  return truthFiles(ref).map(({ file, entries }) => {
    const said = (answer) => entries.filter((e) => e.review === PENDING && answers?.answers?.[e.key]?.answer === answer && answers.answers[e.key].sha === e.sha).length;
    const reviewed = entries.filter((e) => e.review !== PENDING);
    return {
      file,
      entries: entries.length,
      reviewed: reviewed.length,
      /** Reviewed through the cases they rest on, never asked on their own. */
      following: reviewed.filter((e) => e.follows && (!e.row.review || e.row.review === PENDING)).length,
      pending: entries.length - reviewed.length,
      ...(answers ? { disagreed: said("disagree"), cannotTell: said("cannot-tell") } : {}),
    };
  });
}

// ---- what the page shows -------------------------------------------------------------------

const byCriterion = (a, b) => a.split(".").reduce((d, n, i) => d || n - b.split(".")[i], 0);
const MAX_EXCERPT = 1400;
const cut = (s, max = MAX_EXCERPT) => (s.length > max ? `${s.slice(0, max).trimEnd()}\n[…]` : s);
/** The markup of an element, its inner lines brought back to the margin. */
function excerptOf(el) {
  const lines = el.outerHTML.split("\n");
  const margin = Math.min(...lines.slice(1).filter((l) => l.trim()).map((l) => /^ */.exec(l)[0].length));
  return cut([lines[0], ...lines.slice(1).map((l) => l.slice(Number.isFinite(margin) ? margin : 0))].join("\n"));
}

/** The pages and states of the reference, each with its recorded DOM and boxes. */
async function readScopes(ref) {
  const { JSDOM } = await import("jsdom");
  const names = [
    ...ref.manifest.variants.flatMap((v) => Object.entries(ref.manifest.states).map(([state, s]) => [`${v}/${state}`, { group: v, page: s.page, state, journey: s.journey, step: s.step }])),
    ...GOLDEN_PAGES.map((g) => [g, { group: g, page: `${g}.html` }]),
    ...[...new Set(json(join(ref.dir, "truth", "traps.json")).traps.flatMap((t) => (t.ref ? [] : t.scopes)))].filter((s) => s.startsWith("cases/")).map((s) => [s, { group: "cases", page: `${s}.html` }]),
  ];
  return new Map(
    names.map(([name, info]) => {
      const dir = GOLDEN_PAGES.includes(name) ? join(ref.dir, "rendered", ".ultra11y", "pages", `${name}-html`) : scopeDir(ref, name);
      const html = readFileSync(join(dir, "dom.html"), "utf8").replace(/^<!-- ultra11y:capture [\s\S]*?-->\s*/, "");
      const meta = json(join(dir, "meta.json"));
      const document = new JSDOM(`${meta.doctype ?? ""}${html}`).window.document;
      const boxes = json(join(dir, "boxes.json")).entries;
      // Boxes are measured in the window: the root's own offset is how far the page was scrolled.
      const top = boxes[0] ?? { x: 0, y: 0 };
      const at = new Map(boxes.map((b) => [b.i, { ...b, x: b.x - top.x, y: b.y - top.y }]));
      return [name, { ...info, name, dir, path: dir.slice(ref.dir.length + 1).split(sep).join("/"), html, meta, document, all: [...document.querySelectorAll("*")], boxes: at }];
    }),
  );
}

/** A picture of each recorded state. The reference keeps no screenshot: the recorded DOM is opened
 *  with the styles and images of the corpus, no script runs and nothing is fetched elsewhere. */
async function drawScopes(ref, scopes, warn) {
  let browser;
  try {
    browser = await (await import("@playwright/test")).chromium.launch();
  } catch (e) {
    warn(`No picture in the page: Chromium could not be started (${String(e.message ?? e).split("\n")[0]}). Run « pnpm exec playwright install chromium ».`);
    return;
  }
  try {
    const { viewport } = ref.manifest.environment;
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    for (const s of scopes.values()) {
      const page = await context.newPage();
      const url = new URL(s.meta.url);
      const root = ref.manifest.variants.includes(s.group) ? join(ref.dir, "site") : ref.dir;
      await page.route("**/*", (route) => {
        const asked = new URL(route.request().url());
        if (asked.href === url.href) return route.fulfill({ contentType: "text/html; charset=utf-8", headers: { "content-security-policy": "script-src 'none'" }, body: `${s.meta.doctype ?? "<!DOCTYPE html>"}${s.html}` });
        const file = join(root, decodeURIComponent(asked.pathname));
        if (asked.origin !== url.origin || !file.startsWith(root + sep) || !existsSync(file) || !extname(file)) return route.abort();
        return route.fulfill({ path: file });
      });
      await page.goto(url.href, { waitUntil: "load" });
      for (const i of s.meta.modals ?? [])
        await page.evaluate((n) => {
          const dialog = document.querySelectorAll("*")[n];
          dialog.removeAttribute("open");
          dialog.showModal();
          document.activeElement.blur();
        }, i);
      const { drawn, width, height } = await page.evaluate(() => ({
        drawn: [...document.querySelectorAll("*")].map((e) => [e.localName, ...Object.values((({ x, y, width, height }) => ({ x: x + scrollX, y: y + scrollY, width, height }))(e.getBoundingClientRect())).map(Math.round)]),
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      }));
      s.drawn = drawn;
      s.picture = { src: `data:image/png;base64,${(await page.screenshot({ fullPage: true, animations: "disabled" })).toString("base64")}`, width, height: Math.max(height, viewport.height) };
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

/** Where each element stands on the picture. `moved`: the recording has it elsewhere, because this
 *  machine lays the page out differently (its fonts, another browser). */
function framesOf(scope, elements) {
  let moved = false;
  const boxOf = (el) => {
    const i = scope.all.indexOf(el);
    const recorded = scope.boxes.get(i);
    const [tag, x, y, w, h] = scope.drawn?.[i] ?? [];
    if (recorded?.tag !== el.localName || tag !== el.localName || !recorded.w || !recorded.h || !w || !h) return [];
    if ([x - recorded.x, y - recorded.y, w - recorded.w, h - recorded.h].some((d) => Math.abs(d) > 4)) moved = true;
    return [[x, y, x + w, y + h]];
  };
  // The box of a link is its line of text: the image it holds stands above it.
  const frames = elements.flatMap((el) => {
    const boxes = [el, ...(boxOf(el).length ? el.querySelectorAll("img, svg") : [])].flatMap(boxOf);
    if (!boxes.length) return [];
    const [x, y, right, bottom] = [Math.min, Math.min, Math.max, Math.max].map((edge, n) => edge(...boxes.map((b) => b[n])));
    return [[x, y, right - x, bottom - y]];
  });
  return { frames, ...(moved ? { moved } : {}) };
}

/** What a recorded file says of the subject, short enough to be read. */
function evidenceOf(scope, file, elements) {
  const raw = readFileSync(join(scope.dir, file), "utf8");
  if (!file.endsWith(".json")) return cut(raw, 4000);
  const data = JSON.parse(raw);
  const at = new Set(elements.map((e) => scope.all.indexOf(e)));
  const line = (o) => Object.entries(o).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join("\n");
  const pick = (list, show) => list.filter((e) => at.has(e.i)).map(show).join("\n\n");
  if (file === "boxes.json") return pick(data.entries, ({ tag, x, y, w, h }) => `<${tag}> x ${x}, y ${y}, ${w} × ${h} px`);
  if (file === "styles.json") return pick(data.entries, (e) => `<${e.tag}>\n${line(e.css)}`);
  if (file === "axtree.json") {
    const found = [];
    const print = ({ children = [], i: _i, tag, ...node }, depth) => `${"  ".repeat(depth)}${tag ? `<${tag}> ` : ""}${JSON.stringify(node)}\n${children.map((c) => print(c, depth + 1)).join("")}`;
    const walk = (node) => (at.has(node.i) ? found.push(print(node, 0)) : (node.children ?? []).forEach(walk));
    walk(data);
    return cut(found.join("\n"), 4000);
  }
  if (file === "scripts.json") return cut(pick(data.listeners ?? [], (l) => JSON.stringify(l, null, 2)), 4000);
  if (file === "css.json") {
    const matches = (selector) => {
      try {
        return elements.some((e) => e.matches(selector));
      } catch {
        return false;
      }
    };
    return cut(data.rules.filter((r) => matches(r.selector)).map((r) => `${r.selector} {\n${line(r.decls)}\n}`).join("\n\n"), 4000);
  }
  return cut(JSON.stringify(data, null, 2), 4000);
}

const statusOf = (row) => ((row.status ?? row.verdict) === "manual" ? "undetermined" : (row.status ?? row.verdict));

/** Everything the page holds: the entries, the screens in the order that asks the least, and the
 *  official texts they cite. */
export async function reviewData(ref, { draw = true, warn = () => {} } = {}) {
  const pack = json(join(REPO, "src", "data", "standards", "rgaa.json"));
  const glossary = json(join(REPO, "src", "data", "standards", "rgaa.glossary.json"));
  const all = truthFiles(ref).flatMap((f) => f.entries);
  const byKey = new Map(all.map((e) => [e.key, e]));
  const scopes = await readScopes(ref);
  if (draw) await drawScopes(ref, scopes, warn);

  const caseKey = (r) => r.replace("/", "/case/");
  const follows = all.filter((e) => e.follows);
  const entries = {};
  for (const e of all) {
    const { row, key } = e;
    const [group, kind, id] = key.startsWith("trap/") ? ["trap", "trap", key.slice(5)] : [key.split("/")[0], key.split("/")[1], key.split("/").slice(2).join("/")];
    const known = kind === "trap" && row.ref ? byKey.get(caseKey(row.ref))?.row : undefined;
    if (row.ref && !known) throw new Error(`${key}: ${row.ref} is not a case of the reference`);
    const shown = { ...known, ...row };
    const variant = row.ref ? row.ref.split("/")[0] : group;
    const states = (known?.states ?? shown.states ?? []).filter((s) => !row.states || row.states.includes(s));
    const where = kind === "criterion" ? (row.subject?.state ? [`${group}/${row.subject.state}`] : GOLDEN_PAGES.includes(group) ? [group] : Object.keys(ref.manifest.states).map((s) => `${group}/${s}`)) : (row.scopes ?? states.map((s) => `${variant}/${s}`));

    const excerpts = [];
    const views = where.map((name) => {
      const scope = scopes.get(name);
      const find = ({ selector }) => [...scope.document.querySelectorAll(selector)];
      // An expected failure of a golden page can bear on several subjects: the markup of each is read.
      const elements = shown.subject ? find(shown.subject) : [...new Set((shown.subjects ?? []).flatMap(find))];
      const read = shown.subject ? elements.slice(0, 4) : [...new Set((shown.subjects ?? []).flatMap((s) => find(s).slice(0, 4)))];
      const text = [...read.map(excerptOf), ...(elements.length > read.length ? [`[… +${elements.length - read.length}]`] : [])].join("\n\n");
      if (text && !excerpts.includes(text)) excerpts.push(text);
      return { scope: name, ...(text ? { excerpt: excerpts.indexOf(text), ...framesOf(scope, elements) } : {}), elements };
    });
    const first = scopes.get(where[0]);
    entries[key] = {
      key,
      sha: e.sha,
      kind,
      id,
      group: kind === "trap" ? (row.ref ? variant : row.scopes[0].split("/")[0]) : group,
      criterion: shown.criterion ?? id,
      tests: [...new Set([shown, ...(shown.subjects ?? [])].flatMap((x) => [x.test, ...(x.alsoTests ?? [])]))],
      expected: statusOf(shown),
      reason: shown.reason,
      ...(shown.missing ? { missing: shown.missing } : {}),
      ...(shown.subject ? { subject: shown.subject.selector } : {}),
      ...(shown.subjects ? { subjects: shown.subjects.map(({ selector, test, alsoTests, atLeast, reason }) => ({ selector, test, reason, ...(alsoTests ? { alsoTests } : {}), ...(atLeast ? { atLeast } : {}) })) } : {}),
      ...(shown.absence ? { absence: shown.absence } : {}),
      ...(shown.evidence ? { evidence: shown.evidence.map((f) => ({ file: `${first.path}/${f}`, ...(f === "dom.html" ? {} : { text: evidenceOf(first, f, views[0].elements) }) })) } : {}),
      excerpts,
      views: views.map(({ elements: _elements, ...v }) => v),
      ...(kind === "trap"
        ? { trap: { ...(row.ref ? { of: caseKey(row.ref) } : {}), forbids: row.forbids, counter: `trap/${row.counter}`, ...Object.fromEntries(["alsoTests", "why", "needs", "atLeast", "alone"].flatMap((k) => (row[k] ? [[k, row[k]]] : []))) } }
        : {}),
      settles: follows.filter((f) => f.follows.includes(key)).map((f) => ({ criterion: f.key.split("/")[2], group, expected: statusOf(f.row), of: f.follows })),
      ...(e.review !== PENDING ? { reviewed: e.review } : {}),
    };
  }

  // The case shown beside a lone one: its counter-example in the catalogue, else a case of the other
  // variant that answers the same criterion otherwise, else what the other variant expects.
  const traps = all.filter((e) => e.key.startsWith("trap/"));
  const shownAs = (trapKey) => entries[trapKey]?.trap.of ?? trapKey;
  const besideOf = (key) => {
    const e = entries[key];
    if (e.kind === "trap") return e.trap.of ? e.trap.counter : shownAs(e.trap.counter);
    const trap = traps.find((t) => t.row.ref && caseKey(t.row.ref) === key);
    if (trap) return shownAs(`trap/${trap.row.counter}`);
    const others = Object.values(entries).filter((o) => o.criterion === e.criterion && o.group !== e.group && ref.manifest.variants.includes(o.group));
    return (others.find((o) => o.kind === "case" && o.expected !== e.expected) ?? others.find((o) => o.kind === "criterion"))?.key;
  };
  const asks = (key) => !entries[key].reviewed && !byKey.get(key).follows;
  const screens = [];
  const screen = (phase, keys) => {
    if (!keys.some(asks)) return;
    const beside = keys.length === 1 && phase !== "lines" ? besideOf(keys[0]) : undefined;
    screens.push({ phase, criterion: entries[keys[0]].criterion, title: entries[keys[0]].id, keys, ...(beside ? { beside } : {}) });
  };
  const ordered = (groups) => groups.sort((a, b) => byCriterion(entries[a[0]].criterion, entries[b[0]].criterion));
  const ids = [...new Set(Object.values(entries).filter((e) => e.kind === "case").map((e) => e.id))];
  const twins = ids.map((id) => ref.manifest.variants.map((v) => `${v}/case/${id}`).filter((k) => entries[k]));
  const pairs = (list) => {
    const done = new Set();
    return list.flatMap((t) => {
      if (done.has(t.key)) return [];
      const counter = list.find((c) => c.key === `trap/${t.row.counter}` && `trap/${c.row.counter}` === t.key);
      const pair = [t.key, ...(counter ? [counter.key] : [])];
      for (const k of pair) done.add(k);
      return [pair];
    });
  };
  // Twins of one id can answer different criteria: each then has its own screen.
  for (const keys of ordered(twins.flatMap((t) => (new Set(t.map((k) => entries[k].criterion)).size > 1 ? t.map((k) => [k]) : [t])))) screen("cases", keys);
  for (const keys of ordered(pairs(traps.filter((t) => !t.row.ref)))) screen("cases", keys);
  for (const { id } of pack.criteria) {
    const lines = [...ref.manifest.variants, ...GOLDEN_PAGES].map((g) => `${g}/criterion/${id}`).filter((k) => entries[k] && !byKey.get(k).follows);
    if (lines.length) screen("lines", lines);
  }
  for (const keys of ordered(pairs(traps.filter((t) => t.row.ref)))) screen("traps", keys);

  // Only the official texts the entries cite.
  const criteria = {};
  const terms = new Set();
  const used = new Set([...screens.map((s) => s.criterion), ...Object.values(entries).flatMap((e) => (e.trap?.forbids ?? []).map((f) => f.criterion))]);
  const slugs = (text) => [...String(text).matchAll(/\]\(#([\w-]+)\)/g)].map((m) => m[1]);
  for (const c of pack.criteria.filter((x) => used.has(x.id))) {
    const cited = new Set(Object.values(entries).flatMap((e) => (e.criterion === c.id ? e.tests : [])));
    const keep = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([n]) => cited.has(`${c.id}.${n}`)));
    criteria[c.id] = { title: c.title.fr, tests: keep(c.tests), methodology: keep(c.methodology), particularCases: c.particularCases ?? [] };
    for (const t of slugs(JSON.stringify(criteria[c.id]))) terms.add(t);
  }
  const prose = (e) => [e.reason, e.missing, ...(e.subjects ?? []).map((x) => x.reason), e.trap?.why, ...(e.trap?.forbids ?? []).map((f) => f.why)].filter(Boolean).join(" ");
  for (const e of Object.values(entries)) {
    e.cites = Object.keys(glossary).filter((slug) => slug.includes("-") && prose(e).includes(slug));
    for (const t of e.cites) terms.add(t);
  }

  const group = (g) => [...scopes.values()].filter((s) => s.group === g).map((s) => s.name);
  return {
    format: FORMAT,
    standard: ref.manifest.standard,
    revision: ref.manifest.revisions.at(-1).revision,
    entries,
    screens,
    texts: { criteria, glossary: Object.fromEntries([...terms].filter((t) => glossary[t]).map((t) => [t, glossary[t]])) },
    scopes: Object.fromEntries([...scopes].map(([name, { page, state, journey, step, picture, group: g }]) => [name, { group: g, page, ...(state ? { state, journey, step } : {}), ...(picture ? { picture } : {}) }])),
    pages: Object.fromEntries([...ref.manifest.variants, ...GOLDEN_PAGES].map((g) => [g, group(g)])),
  };
}

// ---- the page ------------------------------------------------------------------------------

export const STRINGS = json(join(REPO, "scripts", "reference-review.strings.json"));
const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function renderPage(data, lang = "fr") {
  const t = { ...STRINGS.en, ...STRINGS[lang] };
  const safe = JSON.stringify({ ...data, lang, t }).replace(/</g, "\\u003c");
  return readFileSync(join(REPO, "scripts", "reference-review.page.html"), "utf8")
    .replace(/\{\{(\w+)\}\}/g, (_, k) => (k === "lang" ? lang : escape(t[k])))
    .replace('"__DATA__"', () => safe);
}

// ---- the command ---------------------------------------------------------------------------

const USAGE = `usage: node scripts/reference-review.mjs [--out <file.html>] [--lang fr|en]
       node scripts/reference-review.mjs --apply <answers.json> --by "<name>"
       node scripts/reference-review.mjs --status [--answers <answers.json>]`;
const SAID = { disagree: "disagree", "cannot-tell": "cannot tell" };

export async function main(argv = process.argv.slice(2), { dir = REFERENCE_DIR, env = process.env, log = console.log, error = console.error } = {}) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { out: { type: "string" }, lang: { type: "string", default: "fr" }, apply: { type: "string" }, by: { type: "string" }, status: { type: "boolean" }, answers: { type: "string" } } }));
    if (!STRINGS[values.lang]) throw new Error(`--lang is fr or en, not ${values.lang}`);
  } catch (e) {
    error(`${e.message}\n${USAGE}`);
    return 2;
  }
  const ref = loadReference(dir);
  const given = values.apply ?? values.answers;
  let answers;
  if (given !== undefined) {
    try {
      answers = json(given);
    } catch (e) {
      error(`${given} cannot be read: ${e.message}`);
      return 2;
    }
  }

  if (values.status) {
    const rows = reviewStatus(ref, answers);
    for (const r of rows)
      log(`${r.file}: ${r.reviewed} of ${r.entries} reviewed${r.following ? ` (${r.following} through their cases)` : ""}, ${r.pending} pending${answers ? `, of which ${r.disagreed} disagreed with and ${r.cannotTell} that could not be told` : ""}`);
    if (!answers) log("What was disagreed with is not in the truth: give the exported answers with --answers.");
    return 0;
  }

  if (values.apply !== undefined) {
    const r = applyAnswers(ref, answers, { by: values.by, env });
    if (r.refused) {
      error(`Refused, nothing is recorded: ${r.refused}`);
      return 1;
    }
    log(r.sealed ? `${plural(r.agreed.length, "entry", "entries")} recorded as reviewed by ${values.by.trim()}. Revision ${r.sealed} is sealed.` : "Nothing new to record.");
    if (r.already.length) log(`${plural(r.already.length, "entry", "entries")} already reviewed: left as ${r.already.length === 1 ? "it is" : "they are"}.`);
    const list = (title, items, show) => {
      if (items.length) log(`\n${title}\n${items.map((x) => `  ${x.key}${show(x)}`).join("\n")}`);
    };
    list("Still pending, not agreed with. No expected verdict was changed:", r.left, (x) => ` (${SAID[x.answer]}): ${x.comment.replace(/\s*\n\s*/g, " ") || "NO COMMENT, ask the reviewer why"}`);
    list("Refused, the entry is not the one that was reviewed. Make the page again and answer these again:", r.stale, (x) => (x.comment ? ` (${SAID[x.answer] ?? x.answer}): ${x.comment}` : ""));
    list("Refused, no such answer:", r.invalid, () => "");
    if (r.unanswered) log(`\n${plural(r.unanswered, "entry", "entries")} not answered yet.`);
    return r.stale.length || r.invalid.length ? 1 : 0;
  }

  const moved = integrityIssues(ref);
  if (moved.length) {
    error(`The reference is not the one its last revision sealed: seal it first, or the answers could not be recorded.\n${moved.slice(0, 10).join("\n")}`);
    return 1;
  }
  const out = resolve(values.out ?? join(tmpdir(), "ultra11y-reference-review.html"));
  const data = await reviewData(ref, { warn: error });
  if (!data.screens.length) {
    log("Every entry is reviewed: there is nothing to ask.");
    return 0;
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, renderPage(data, values.lang));
  const asked = new Set(data.screens.flatMap((s) => s.keys.filter((k) => !data.entries[k].reviewed))).size;
  log(`${plural(asked, "entry", "entries")} to review, on ${plural(data.screens.length, "screen")}. Open in a browser:\n${out}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = await main();
