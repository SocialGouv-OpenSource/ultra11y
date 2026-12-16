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

/** The golden pages: one page, one capture and one verdict per criterion each. */
export const GOLDEN_PAGES = ["conforme", "non-conforme"];

/** The truth of a golden page, and the occurrences it names: one per subject of an expected NC, in
 *  the form of the cases of the mini-site. `capture` is the directory of its recording. */
export function goldenPage({ dir }, name) {
  const { criteria } = json(join(dir, `${name}.expected.json`));
  return {
    name,
    criteria,
    capture: join(dir, "rendered", ".ultra11y", "pages", `${name}-html`),
    cases: Object.entries(criteria).flatMap(([criterion, r]) =>
      (r.subjects ?? []).map(({ selector, count, ...s }) => ({ ...s, criterion, status: r.verdict, subject: { selector, count } })),
    ),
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

// ---- the human reviews -----------------------------------------------------------------------

export const PENDING = "pending-human-review";
const isPending = (review) => !review || review === PENDING;

/** Why `review` is neither pending nor complete: a person, a day, and the revision they reviewed. */
function reviewFault(review, { revisions }) {
  if (review === PENDING) return undefined;
  if (review?.reviewedBy?.trim?.() && /^\d{4}-\d{2}-\d{2}$/.test(review.date) && revisions.some((r) => r.revision === review.revision)) return undefined;
  return "a review names its reviewer, its date and the revision reviewed; anything else is pending-human-review";
}

/** Entry key to the revision of its last change and the hash it has had since (`manifest.entries`). */
const recordedEntries = (manifest) =>
  new Map(Object.entries(manifest.entries ?? {}).flatMap(([revision, of]) => Object.entries(of).map(([key, sha]) => [key, { revision: Number(revision), sha }])));

/** Every truth file and its entries: what a person agrees with, one by one.
 *
 *  `sha` is the hash of the entry without its review. `review` is the one that holds today: its own,
 *  or that of the whole file, unless the entry changed after it. Two entries depend on others:
 *   - a line of the inventory that a case of the same verdict supports follows from the cases of its
 *     criterion (`follows`): it is reviewed once they all are, and nobody is asked twice;
 *   - a trap that points at a case is reviewed once both are. */
export function truthFiles({ dir, manifest }) {
  const recorded = recordedEntries(manifest);
  const read = (file, rowsOf) => {
    const data = json(join(dir, file));
    const entries = rowsOf(data).map(([key, row]) => {
      const { review: own, ...content } = row;
      const review = own ?? data.review;
      const late = !isPending(review) && !(recorded.get(key)?.revision <= review.revision);
      return { key, file, row, sha: sha256(JSON.stringify(content)), recordedReview: review, late, review: isPending(review) || late ? PENDING : review };
    });
    return { file, data, entries };
  };
  const files = [
    ...manifest.variants.map((v) =>
      read(`truth/${v}.json`, (t) => [...t.cases.map((c) => [`${v}/case/${c.id}`, c]), ...Object.entries(t.inventory).map(([id, row]) => [`${v}/criterion/${id}`, row])]),
    ),
    ...GOLDEN_PAGES.map((n) => read(`${n}.expected.json`, (t) => Object.entries(t.criteria).map(([id, row]) => [`${n}/criterion/${id}`, row]))),
    read("truth/traps.json", (t) => t.traps.map((x) => [`trap/${x.id}`, x])),
  ];
  const all = new Map(files.flatMap((f) => f.entries.map((e) => [e.key, e])));
  for (const v of manifest.variants) {
    const { data, entries } = files.find((f) => f.file === `truth/${v}.json`);
    for (const e of entries.filter((x) => x.key.startsWith(`${v}/criterion/`))) {
      const cases = data.cases.filter((c) => e.key === `${v}/criterion/${c.criterion}`);
      if (!cases.some((c) => c.status === e.row.status)) continue;
      e.follows = cases.map((c) => `${v}/case/${c.id}`);
      const reviews = e.follows.map((k) => all.get(k).review);
      if (isPending(e.recordedReview) && !reviews.some(isPending)) e.review = reviews.reduce((a, b) => (b.date > a.date ? b : a));
    }
  }
  for (const e of files.at(-1).entries) if (e.row.ref && isPending(all.get(e.row.ref.replace("/", "/case/"))?.review)) e.review = PENDING;
  return files;
}

/** Entry key to the review that holds, or PENDING. */
export const reviewsOf = (ref) => new Map(truthFiles(ref).flatMap((f) => f.entries.map((e) => [e.key, e.review])));

/** The entries by the revision of their last change. One that is new, or no longer the one recorded,
 *  changed in `revision`. */
export function entryRevisions(ref, revision) {
  const recorded = recordedEntries(ref.manifest);
  const out = {};
  for (const { key, sha } of truthFiles(ref).flatMap((f) => f.entries)) {
    const was = recorded.get(key);
    (out[was?.sha === sha ? was.revision : revision] ??= {})[key] = sha;
  }
  return out;
}

/** Seal what the reference now holds as a new revision. Returns it, or nothing when nothing moved. */
export function sealRevision(ref, change) {
  const { dir, manifest } = ref;
  const { files, corpus, truth } = hashCorpus(dir);
  const last = manifest.revisions.at(-1);
  if (last?.corpus === corpus && last?.truth === truth) return undefined;
  const revision = (last?.revision ?? 0) + 1;
  manifest.files = files;
  manifest.entries = entryRevisions(ref, revision);
  manifest.revisions.push({ revision, date: new Date().toISOString().slice(0, 10), change, corpus, truth });
  writeFileSync(join(dir, "reference.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return revision;
}

/** A review holds for what its reviewer read: complete, and on no entry that changed since. */
function reviewIssues(ref) {
  const recorded = recordedEntries(ref.manifest);
  return truthFiles(ref).flatMap(({ file, data, entries }) => {
    const issues = reviewFault(data.review, ref.manifest) ? [`${file}: ${reviewFault(data.review, ref.manifest)}`] : [];
    for (const { key, sha, row, recordedReview, late } of entries) {
      const was = recorded.get(key);
      const fault = row.review && reviewFault(row.review, ref.manifest);
      if (fault) issues.push(`${key}: ${fault}`);
      else if (ref.manifest.entries && was?.sha !== sha) issues.push(`${key}: modified since the last sealed revision`);
      else if (late && !reviewFault(recordedReview, ref.manifest))
        issues.push(
          was
            ? `${key}: changed in revision ${was.revision}, after its review on revision ${recordedReview.revision}: put ${PENDING} back`
            : `${key}: reviewed, but no revision sealed since says when it last changed`,
        );
    }
    return issues;
  });
}

/** What moved since the last sealed revision, and the reviews it leaves behind. Empty = the reference
 *  is the one it says it is. */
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
  if (!issues.some((i) => i.endsWith(": missing"))) issues.push(...reviewIssues({ dir, manifest }));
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

/** Why a proof of absence does not hold: it names nothing, or what it looks for is in one of
 *  `documents` (selector) or `sources` (pattern), each a [name, content] pair. */
export function absenceFaults({ selector, pattern }, documents, sources) {
  if (!selector && !pattern) return ["an absence needs a selector or a pattern"];
  return [
    ...(selector ? documents.filter(([, document]) => document.querySelector(selector)).map(([name]) => `${selector} is present in ${name}`) : []),
    ...(pattern ? sources.filter(([, text]) => new RegExp(pattern).test(text)).map(([name]) => `/${pattern}/ matches ${name}`) : []),
  ];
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
    const checkAbsence = (where, absence, states) => {
      const documents = states.flatMap((s) => (doms[s] ? [[s, doms[s].document]] : []));
      for (const fault of absenceFaults(absence, documents, sources)) at(where, fault);
    };
    const checkCommon = (where, row, criterion) => {
      if (!STATUSES.includes(row.status)) at(where, `unknown status ${row.status}`);
      if (!tests[criterion]) at(where, `${criterion} is not a criterion of ${key} ${version}`);
      else if (!tests[criterion].includes(row.test)) at(where, `${row.test} is not a test of ${criterion} in ${key} ${version}`);
      if (!row.reason?.trim()) at(where, "no reason");
      if ((row.status === "undetermined") !== Boolean(row.missing?.trim())) at(where, "`missing` goes with undetermined, and only with it");
    };
    const checkReview = (where, review) => {
      const fault = reviewFault(review, manifest);
      if (fault) at(where, fault);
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

  const golden = GOLDEN_PAGES.map((name) => {
    const page = goldenPage(ref, name);
    const copies = { source: readFileSync(join(dir, `${name}.html`), "utf8"), capture: readFileSync(join(page.capture, "dom.html"), "utf8") };
    return { ...page, documents: Object.entries(copies).map(([copy, html]) => [`the ${copy}`, documentOf(JSDOM, html)]), sources: [["the source", copies.source]] };
  });
  for (const { name, criteria, cases, documents, sources } of golden) {
    const at = (where, message) => issues.push(`${name} ${where}: ${message}`);
    const checkSubject = (where, { selector, count }) => {
      for (const [copy, document] of documents) {
        const found = document.querySelectorAll(selector).length;
        if (found !== count) at(where, `${selector} matches ${found} element(s) in ${copy}, expected ${count}`);
      }
    };
    const ids = new Set();
    for (const c of cases) {
      if (ids.has(c.id)) at(c.id, "duplicate id");
      ids.add(c.id);
      for (const t of [c.test, ...(c.alsoTests ?? [])]) if (!tests[c.criterion]?.includes(t)) at(c.id, `${t} is not a test of ${c.criterion} in ${key} ${version}`);
      if (!c.reason?.trim()) at(c.id, "no reason");
      if (c.atLeast !== undefined && !(c.atLeast >= 1 && c.atLeast < c.subject.count)) at(c.id, "atLeast is a part of its elements");
      checkSubject(c.id, c.subject);
    }
    for (const [id, row] of Object.entries(criteria)) {
      const own = cases.filter((c) => c.criterion === id);
      if ((row.verdict === "NC") !== own.length > 0) at(id, "an NC names the subjects it bears on, and only an NC does");
      if (own.length && !own.some((c) => c.test === row.test)) at(id, `no subject answers the test ${row.test}`);
      if ((row.verdict === "C") !== Boolean(row.subject)) at(id, "a C names the subjects it was read on, and only a C does");
      if (row.verdict === "NA" && !row.absence) at(id, "NA needs a proof of absence");
      if ((row.verdict === "manual") !== Boolean(row.missing?.trim())) at(id, "`missing` goes with manual, and only with it");
      if (row.subject) checkSubject(id, row.subject);
      if (!row.absence) continue;
      if (!["C", "NA"].includes(row.verdict)) at(id, "only a C or an NA is proven by an absence");
      for (const fault of absenceFaults(row.absence, documents, sources)) at(id, fault);
      // What is looked for has to exist somewhere: on the twin, where the criterion fails or applies.
      const twin = golden.find((g) => g.name !== name);
      const applies = twin.criteria[id].verdict === "NC" || (row.verdict === "NA" && twin.criteria[id].verdict === "C");
      if (applies && !absenceFaults(row.absence, twin.documents, twin.sources).length) at(id, `what is said to be absent is not on ${twin.name} either, where the criterion applies`);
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
