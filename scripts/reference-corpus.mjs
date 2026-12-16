// The frozen RGAA reference: its loader, its integrity check and its local server.
//
//   tests/fixtures/rgaa-golden/
//     site/<variant>/, site/img/       the pages, served as they are, no network needed
//     site/.ultra11y/journeys/         the journeys that reach each state, shared by the variants
//     rendered/<variant>/.ultra11y/    one browser capture per state, and the replay record
//     cases/, rendered/cases/          the pages of the trap catalogue and their captures
//     truth/                           the expected verdicts and the trap catalogue: never copy this directory, nor
//                                      *.expected.json, next to pages handed to a model
//     reference.json                   states, parameters, sha256 of every file, revisions
//
//   node scripts/reference-corpus.mjs            check the integrity
//   node scripts/reference-corpus.mjs --serve    serve the site on a local port
//
// scripts/record-rgaa-golden.mjs records the captures and seals a revision.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REFERENCE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "tests", "fixtures", "rgaa-golden");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
  ".vtt": "text/vtt",
};
const STATUSES = ["C", "NC", "NA", "undetermined"];

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
/** Every file under a directory, posix paths relative to it, sorted. */
const walk = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name !== ".DS_Store")
    .map((e) => join(e.parentPath, e.name).slice(dir.length + 1).split(sep).join("/"))
    .sort();

export function loadReference(dir = REFERENCE_DIR) {
  const manifest = json(join(dir, "reference.json"));
  return {
    dir,
    manifest,
    truths: manifest.variants.map((v) => json(join(dir, "truth", `${v}.json`))),
    coverage: json(join(dir, "truth", "coverage.json")),
  };
}

/** The truth, one assertion per occurrence and state. */
export function assertions({ manifest, truths }) {
  return truths.flatMap((t) =>
    t.cases.flatMap(({ states, review = t.review, ...c }) =>
      states.map((state) => ({ ...c, review, variant: t.variant, state, page: manifest.states[state]?.page, capture: manifest.states[state]?.capture })),
    ),
  );
}

/** Hash the corpus (pages, resources, scripts, journeys, captures) and the truth separately:
 *  a result is attributable to the two digests it was measured against. The multi-page
 *  application of the full-audit run is frozen with it. */
export function hashCorpus(dir = REFERENCE_DIR) {
  const files = {};
  const app = join(dir, "..", "full-audit-app");
  if (existsSync(app)) for (const f of walk(app)) files[`full-audit-app/${f}`] = sha256(readFileSync(join(app, f)));
  for (const f of walk(dir)) if (f !== "reference.json") files[`rgaa-golden/${f}`] = sha256(readFileSync(join(dir, f)));
  const isTruth = (f) => f.startsWith("rgaa-golden/truth/") || f.endsWith(".expected.json");
  const digest = (keep) =>
    sha256(
      Object.keys(files)
        .filter(keep)
        .map((f) => `${f} ${files[f]}\n`)
        .join(""),
    );
  return { files, corpus: digest((f) => !isTruth(f)), truth: digest(isTruth) };
}

/** What moved since the last sealed revision. Empty = the reference is the one it says it is. */
export function integrityIssues({ dir, manifest }) {
  const now = hashCorpus(dir);
  const issues = [];
  for (const f of Object.keys(manifest.files)) {
    if (!now.files[f]) issues.push(`${f}: missing`);
    else if (now.files[f] !== manifest.files[f]) issues.push(`${f}: modified`);
  }
  for (const f of Object.keys(now.files)) if (!manifest.files[f]) issues.push(`${f}: not in the manifest`);
  const last = manifest.revisions.at(-1);
  if (last?.corpus !== now.corpus) issues.push(`corpus digest differs from revision ${last?.revision}`);
  if (last?.truth !== now.truth) issues.push(`truth digest differs from revision ${last?.revision}`);
  if (manifest.revisions.some((r, i) => r.revision !== i + 1 || !r.change?.trim())) issues.push("revisions must be numbered from 1 and say what changed");
  return issues;
}

/** Seal the snapshot's own manifest again over the bytes it now holds: the reference keeps
 *  no screenshot and a frozen origin, and the judgement runner renames pages (#270). Same identity
 *  and id as src/snapshot.ts (`evidenceId`); tests/reference-corpus.test.ts holds the two together. */
export function reseal(to) {
  const file = join(to, "manifest.json");
  const { evidence: _recorded, ...body } = JSON.parse(readFileSync(file, "utf8"));
  const artefacts = {};
  for (const [f, a] of Object.entries(body.artefacts)) {
    if (!existsSync(join(to, f))) continue;
    const bytes = readFileSync(join(to, f));
    artefacts[f] = { ...a, sha256: sha256(bytes), bytes: bytes.length };
  }
  const { v, page, url, journey, viewport, capturedAt, runner } = body;
  const sorted = Object.entries(artefacts).sort(([a], [b]) => (a < b ? -1 : 1));
  const id = JSON.stringify([v, page, url, journey ?? null, viewport ?? null, capturedAt ?? null, runner ?? null, sorted]);
  const evidence = `sha256:${sha256(id)}`;
  writeFileSync(file, `${JSON.stringify({ evidence, ...body, artefacts }, null, 2)}\n`);
}

/** Parsed captures, by content: they are only queried, and parsing 26 of them is the whole cost. */
const documents = new Map();
function documentOf(JSDOM, html) {
  if (!documents.has(html)) documents.set(html, new JSDOM(html).window.document);
  return documents.get(html);
}

/** Check the truth against the official tests (`tests`: criterion id to its test ids) and the
 *  captures: every anchor, every proof of absence, every state, every criterion. */
export async function truthIssues(ref, tests) {
  const { JSDOM } = await import("jsdom");
  const { dir, manifest, truths, coverage } = ref;
  const issues = [];
  const { key, version } = manifest.standard;
  for (const t of truths) {
    const at = (where, message) => issues.push(`${t.variant} ${where}: ${message}`);
    if (t.standard.key !== key || t.standard.version !== version) at("standard", `${t.standard.key} ${t.standard.version} is not ${key} ${version}`);
    const doms = {};
    for (const [state, s] of Object.entries(manifest.states)) {
      const capture = join(dir, "rendered", t.variant, ".ultra11y", "pages", s.capture);
      if (!existsSync(join(capture, "dom.html"))) {
        at(state, `state has no capture (${s.capture})`);
        continue;
      }
      const document = documentOf(JSDOM, readFileSync(join(capture, "dom.html"), "utf8"));
      doms[state] = { document, capture };
      for (const e of s.expects) if (!document.querySelector(e)) at(state, `state not reached: nothing matches ${e}`);
      const meta = json(join(capture, "meta.json"));
      if (meta.journey?.name !== s.journey || meta.journey?.step !== s.step) at(state, `capture is not step ${s.step} of ${s.journey}`);
    }
    const served = walk(join(dir, "site")).filter((f) => f.startsWith(`${t.variant}/`) || f.startsWith("img/"));
    const sources = served.map((f) => [f, readFileSync(join(dir, "site", f), "utf8")]);
    const checkAbsence = (where, { selector, pattern }, states) => {
      if (!selector && !pattern) at(where, "an absence needs a selector or a pattern");
      if (selector) for (const s of states) if (doms[s]?.document.querySelector(selector)) at(where, `${selector} is present in ${s}`);
      if (pattern) for (const [f, text] of sources) if (new RegExp(pattern).test(text)) at(where, `/${pattern}/ matches ${f}`);
    };
    const checkCommon = (where, row, criterion) => {
      if (!STATUSES.includes(row.status)) at(where, `unknown status ${row.status}`);
      if (!tests[criterion]) at(where, `${criterion} is not a criterion of ${key} ${version}`);
      else if (!tests[criterion].includes(row.test)) at(where, `${row.test} is not a test of ${criterion} in ${key} ${version}`);
      if (!row.reason?.trim()) at(where, "no reason");
      if ((row.status === "undetermined") !== Boolean(row.missing?.trim())) at(where, "`missing` goes with undetermined, and only with it");
    };
    const checkReview = (where, review) => {
      if (review === "pending-human-review") return;
      if (!review?.reviewedBy || !/^\d{4}-\d{2}-\d{2}$/.test(review.date) || !manifest.revisions.some((r) => r.revision === review.revision))
        at(where, "a review names its reviewer, its date and the revision reviewed; anything else is pending-human-review");
    };
    checkReview("review", t.review);

    const ids = new Set();
    for (const c of t.cases) {
      if (ids.has(c.id)) at(c.id, "duplicate id");
      ids.add(c.id);
      checkCommon(c.id, c, c.criterion);
      if (c.review) checkReview(c.id, c.review);
      if (!c.states?.length) at(c.id, "no state");
      if (Boolean(c.subject) === Boolean(c.absence)) at(c.id, "needs a subject or an absence, not both");
      if (c.absence) checkAbsence(c.id, c.absence, c.states ?? []);
      for (const s of c.states ?? []) {
        if (!manifest.states[s]) at(c.id, `unknown state ${s}`);
        if (!doms[s]) continue;
        const found = c.subject ? doms[s].document.querySelectorAll(c.subject.selector).length : 0;
        if (c.subject && found !== c.subject.count) at(c.id, `${c.subject.selector} matches ${found} element(s) in ${s}, expected ${c.subject.count}`);
        for (const e of c.evidence ?? []) if (!existsSync(join(doms[s].capture, e))) at(c.id, `evidence ${e} is not in the capture of ${s}`);
      }
      if (!c.evidence?.length) at(c.id, "no evidence");
    }

    for (const id of Object.keys(tests)) if (!t.inventory[id]) at(id, "criterion missing from the inventory");
    for (const [id, row] of Object.entries(t.inventory)) {
      checkCommon(id, row, id);
      if (row.review) checkReview(id, row.review);
      const statuses = new Set(t.cases.filter((c) => c.criterion === id).map((c) => c.status));
      if ((row.status === "NC") !== statuses.has("NC")) at(id, "NC in the inventory and NC among the cases go together");
      if (row.status === "NA" && statuses.has("C")) at(id, "NA although a case is C");
      if (row.status === "C" && statuses.has("undetermined")) at(id, "C although a case is undetermined");
      if (row.subject && !doms[row.subject.state]?.document.querySelector(row.subject.selector)) at(id, `nothing matches ${row.subject.selector} in ${row.subject.state}`);
      if (row.absence) checkAbsence(id, row.absence, Object.keys(manifest.states));
      if (row.status === "C" && !statuses.has("C") && !row.subject) at(id, "C needs a case or a subject");
      if (row.status === "NA" && !row.absence && !statuses.has("NA")) at(id, "NA needs a proof of absence");
    }
  }

  const all = truths.flatMap((t) => t.cases);
  for (const [id, { limit }] of Object.entries(coverage.criteria)) {
    const has = (...statuses) => all.some((c) => c.criterion === id && statuses.includes(c.status));
    if (!limit && !(has("NC") && has("C", "NA"))) issues.push(`coverage ${id}: needs a failing case and a control, or a stated limit`);
  }
  for (const c of coverage.crossCutting)
    if (!c.limit && !all.some((x) => x.criterion === c.criterion)) issues.push(`coverage « ${c.topic} »: needs a case or a stated limit`);
  return issues;
}

/** Serve the site: `/a/index.html`, `/b/index.html`… Nothing else is reachable, the truth least of all. */
export async function serveReference(port = 0, dir = join(REFERENCE_DIR, "site")) {
  const server = createServer((req, res) => {
    const path = join(dir, decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname));
    if (!path.startsWith(dir + sep) || !existsSync(path) || !TYPES[extname(path)]) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[extname(path)] }).end(readFileSync(path));
  });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((ok) => {
        server.close(ok);
        server.closeAllConnections();
      }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--serve")) {
    const { origin } = await serveReference(Number(process.argv[process.argv.indexOf("--serve") + 1]) || 0);
    for (const v of loadReference().manifest.variants) console.log(`${origin}/${v}/index.html`);
  } else {
    const issues = integrityIssues(loadReference());
    for (const i of issues) console.error(i);
    if (issues.length) process.exitCode = 1;
    else console.log("reference corpus: unchanged since its last revision");
  }
}
