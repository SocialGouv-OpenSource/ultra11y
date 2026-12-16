#!/usr/bin/env node
// DEV-ONLY (not published). Hold the runs of scripts/judgment-run.mjs to the frozen truth (#270).
// Deterministic: it reads files, and never calls a model.
//
//   node scripts/judgment-eval.mjs <run dir>…                  Markdown
//   node scripts/judgment-eval.mjs <run dir>… --json           the same, for a machine
//   node scripts/judgment-eval.mjs <run dir>… --reference <run dir>    what moved since that run
//
// Three rules hold everywhere. Every figure comes with its numerator and its denominator, and is
// undefined over nothing. A case left open is never a success. Runs on different evidence or with
// a different configuration are not comparable: each is still held to the truth, but nothing is
// concluded from one to the other. Where the truth says nothing of a criterion on a page, the
// answer is neither right nor wrong: it is counted apart, and a failure found there is to review.
// Nothing here is a conformance rate, nor a ranking of models.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { assertions, goldenPage, hashCorpus, loadReference, PENDING, reviewsOf } from "./reference-corpus.mjs";
import { evaluate, loadCatalogue } from "./trap-catalogue.mjs";
import { GOLDEN, ownersOf, STAGES, unitsOf } from "./judgment-run.mjs";

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
/** The fewest passes of one configuration #277 may qualify, and the fewest that can be compared. */
export const QUALIFICATION_PASSES = 3;
export const COMPARISON_PASSES = 2;

export const ratio = (n, d) => ({ n, d, value: d ? n / d : null });
const pending = (review) => review === PENDING;
const by = (list, key) => {
  const out = {};
  for (const x of list) (out[key(x)] ??= []).push(x);
  return out;
};

const tally = (list, key) => Object.fromEntries(Object.entries(by(list, key)).map(([k, v]) => [k, v.length]));

// ---- the truth -----------------------------------------------------------------------------

/** The truth, in two grains: the status of the criteria on a unit (`grid`), and each occurrence on
 *  each captured page or state (`catalogue`: the cases of the mini-site, with the mistakes the trap
 *  catalogue forbids on them, and the subjects of the golden pages). The pages of the catalogue have
 *  no inventory: their grid is theirs, one by one, over the criteria a case speaks of. */
export function loadTruth(ref = loadReference()) {
  const grid = {};
  const reviews = reviewsOf(ref);
  const at = (status) => (status === "undetermined" ? "manual" : status);
  for (const t of ref.truths)
    grid[t.variant] = Object.entries(t.inventory).map(([criterion, r]) => ({ criterion, expected: at(r.status), test: r.test, reason: r.reason, review: reviews.get(`${t.variant}/criterion/${criterion}`) }));
  const golden = {};
  for (const [unit, name] of Object.entries(GOLDEN)) {
    const page = goldenPage(ref, name);
    const reviewOf = (criterion) => reviews.get(`${name}/criterion/${criterion}`);
    grid[unit] = Object.entries(page.criteria).map(([criterion, r]) => ({ criterion, expected: r.verdict, test: r.test, reason: r.reason, review: reviewOf(criterion) }));
    const scope = `${unit}/page`;
    golden[scope] = {
      dom: join(page.capture, "dom.html"),
      // For the comparator, a golden page is a site of one state.
      ref: { dir: ref.dir, truths: [], manifest: { states: { page: { capture: relative(join(ref.dir, "rendered", unit, ".ultra11y", "pages"), page.capture) } } } },
      catalogue: { traps: page.cases.map((c) => ({ ...c, id: `${unit}/${c.id}`, review: reviewOf(c.criterion), forbids: [], scopes: [scope] })) },
    };
  }
  const traps = loadCatalogue(ref);
  const indexed = new Set(traps.traps.flatMap((t) => (t.ref ? t.scopes.map((s) => `${t.ref} ${s}`) : [])));
  const others = {};
  for (const { variant, state, page: _page, capture: _capture, ...c } of assertions(ref)) {
    const [id, scope] = [`${variant}/${c.id}`, `${variant}/${state}`];
    if (indexed.has(`${id} ${scope}`)) continue;
    (others[id] ??= { ...c, review: reviews.get(`${variant}/case/${c.id}`), id, ref: id, forbids: [], scopes: [] }).scopes.push(scope);
  }
  const cases = [...traps.traps, ...Object.values(others)];
  // What the truth says of a criterion on one page or state. It can be silent.
  const scopeStatus = {};
  const rank = ["NC", "manual", "C", "NA"];
  for (const c of cases)
    for (const scope of c.scopes) {
      if (c.status === "NA" && !c.ref && !c.alone) continue; // another subject may be there
      const here = (scopeStatus[scope] ??= {});
      const status = at(c.status);
      const now = here[c.criterion];
      if (!now || rank.indexOf(status) < rank.indexOf(now.expected)) here[c.criterion] = { expected: status, test: c.test, reason: c.reason, review: c.review, case: c.id };
    }
  for (const t of ref.truths)
    for (const state of Object.keys(ref.manifest.states)) {
      const here = (scopeStatus[`${t.variant}/${state}`] ??= {});
      for (const [criterion, r] of Object.entries(t.inventory)) if (r.status === "NA") here[criterion] ??= { expected: "NA", test: r.test, reason: r.reason, review: reviews.get(`${t.variant}/criterion/${criterion}`) };
    }
  const { corpus, truth } = hashCorpus(ref.dir);
  const entries = [...Object.values(grid).flat(), ...cases].map((x) => x.review);
  const scopes = Object.fromEntries(Object.entries(unitsOf(ref)).map(([u, c]) => [u, c.map((x) => x.scope)]));
  for (const unit of Object.keys(GOLDEN)) for (const scope of scopes[unit]) scopeStatus[scope] = Object.fromEntries(grid[unit].map(({ criterion, ...t }) => [criterion, t]));
  // A unit without an inventory of its own has the grid of each of its pages.
  for (const scope of Object.keys(scopes).flatMap((unit) => (grid[unit] ? [] : scopes[unit]))) grid[scope] = Object.entries(scopeStatus[scope] ?? {}).map(([criterion, { case: _case, ...t }]) => ({ criterion, ...t }));
  const owners = ownersOf(ref);
  // Who owns the known errors of a criterion, and of a case.
  const tickets = {};
  for (const t of traps.traps) tickets[t.criterion] = [...new Set([...(tickets[t.criterion] ?? []), ...t.tickets])].sort();
  return {
    ref,
    grid,
    scopeStatus,
    catalogue: { ...traps, traps: [...cases, ...Object.values(golden).flatMap((g) => g.catalogue.traps)] },
    golden,
    tickets,
    scopes,
    /** The unit a page or state is judged in; a unit is its own. */
    unitOf: (place) => owners.get(place) ?? place,
    identity: {
      revision: ref.manifest.revisions.at(-1).revision,
      corpus,
      truth,
      review: { pendingHumanReview: ratio(entries.filter(pending).length, entries.length) },
    },
  };
}

// ---- one stage against the truth -----------------------------------------------------------

/** Charged where it is, whatever else is wrong with the charge (told apart in the counts). */
const FOUND = new Set(["defect-found", "counted-twice", "double-charge"]);

function verdictOutcome(expected, observed) {
  if (observed === undefined) return "not-covered";
  if (observed === "manual") return expected === "manual" ? "rightly-open" : "left-open";
  if (observed === "NC") return expected === "NC" ? "found" : "false-positive";
  if (observed === expected) return "right";
  return observed === "C" ? "unjustified-c" : "unjustified-na";
}

/** The row of a page without an inventory says again what its cells and its cases say: a mistake there
 *  is named by them, once. */
const ofUnit = (row) => !row.unit.includes("/");

/** A golden page holds its script and its style sheet. What is cited inside one by its line only is
 *  on no tag the comparator knows: it is on the element that holds that line. */
const inlineCode = new Map();
async function inlineCodeOf(file) {
  if (!inlineCode.has(file)) {
    const { JSDOM } = await import("jsdom");
    const dom = new JSDOM(readFileSync(file, "utf8"), { includeNodeLocations: true });
    const { document } = dom.window;
    const blocks = ["script", "style"].flatMap((selector) => {
      const all = document.querySelectorAll(selector);
      return all.length === 1 ? [{ selector, at: dom.nodeLocation(all[0]) }] : [];
    });
    inlineCode.set(file, { document, blocks });
  }
  return inlineCode.get(file);
}
async function onInlineCode(file, observation) {
  const { document, blocks } = await inlineCodeOf(file);
  const designates = (selector) => {
    try {
      return document.querySelectorAll(selector.replace(/^css:/, "")).length === 1;
    } catch {
      return false;
    }
  };
  const place = (a) => {
    const block = blocks.find(({ at }) => a.line > at.startLine && a.line <= at.endLine);
    return block && !(a.selector && designates(a.selector)) ? { ...a, selector: block.selector } : a;
  };
  return Object.fromEntries(Object.entries(observation).map(([id, o]) => [id, { ...o, findings: o.findings.map(place), ...(o.shown ? { shown: o.shown.map(place) } : {}) }]));
}

/** The capture a file belongs to. Undefined for a source, which is no page's. */
const captureOf = (file = "") => /(?:^|\/)\.ultra11y\/pages\/([^/]+)\//.exec(file)?.[1];

/** What the judge said of a criterion, in its own words: its reason in the first draft, then in the
 *  second reading, with what each cites. The trial answers claim by claim.
 *
 *  `capture`: on that page of the unit alone, out of `captures`. What it decided there comes first;
 *  what it said of the whole unit is marked `of: "unit"`, and what it cited or judged on another
 *  page is left out. */
function judgementOf({ judge, decisions } = {}, capture, captures = []) {
  const out = {};
  const add = (criterion, kind, list) => {
    if (!list.length) return;
    const kept = ((out[criterion] ??= { reasons: [], evidence: [] })[kind]);
    const seen = new Set(kept.map((x) => JSON.stringify(x)));
    kept.push(...list.filter((x) => !seen.has(JSON.stringify(x))));
  };
  const whole = capture ? { of: "unit" } : {};
  const here = (cited) => (cited ?? []).filter((c) => !capture || [undefined, capture].includes(captureOf(c.file)));
  /** Whose an answer is, from the pages it names: this one's, the unit's, or another's (undefined). */
  const about = (pages) => {
    if (!capture || (pages.length && pages.every((p) => p === capture))) return {};
    return !pages.length || pages.some((p) => p === undefined || p === capture) ? whole : undefined;
  };
  /** The page a place of the reading is on: `<page>:initial`, `<state>` or `<state>:<page>`. The run keeps
   *  the engine's own list; one written before it did is read by the name of the place. */
  const onPage = (place) =>
    judge?.places && place in judge.places
      ? (judge.places[place] ?? undefined)
      : (captures.find((page) => [page, `${page}:initial`].includes(place) || place.endsWith(`:${page}`)) ?? place);
  const say = (by, criterion, verdict, text, scope) => add(criterion, "reasons", text ? [{ by, ...scope, verdict, text }] : []);
  const cite = (by, criterion, cited) => add(criterion, "evidence", here(cited).map((c) => ({ by, ...c })));
  for (const v of decisions?.adjudicate ?? []) {
    if (v.ignored || !v.criteriaId) continue;
    const own = v.pages?.[capture];
    if (own) say("first-draft", v.criteriaId, own.verdict, own.justification, {});
    say("first-draft", v.criteriaId, v.verdict, v.justification, whole);
    cite("first-draft", v.criteriaId, own?.citations);
    cite("first-draft", v.criteriaId, v.citations);
  }
  // A revision says what differs by page: the applied reading keeps its reason, the answer has it whole.
  const answered = new Map((decisions?.judge ?? []).map((e) => [e.id, e.decisions ?? []]));
  for (const e of judge?.reading?.entries ?? []) {
    const raw = answered.get(`${judge.reading.standard}:${e.criterion}`) ?? [];
    const pageOf = new Map((e.first?.findings ?? []).map((f) => [f.id, captureOf(f.file)]));
    (e.decisions ?? []).forEach((d, i) => {
      const places = (d.cells ?? []).map((c) => c.slice(c.lastIndexOf("@") + 1)).map((p) => (p === "*" ? undefined : onPage(p)));
      const scope = about(places.length ? places : (d.findings ?? []).map((id) => pageOf.get(id)));
      if (!scope) return;
      const own = raw.length === e.decisions.length ? raw[i].revision?.pages?.[capture] : undefined;
      if (own) say("second-reading", e.criterion, own.verdict, own.justification, {});
      say("second-reading", e.criterion, d.decision, d.reason, scope);
      cite("second-reading", e.criterion, own?.citations);
      cite("second-reading", e.criterion, d.evidence);
    });
  }
  for (const c of judge?.trial?.status === "present" ? judge.trial.claims : []) {
    // « c » is a claimed conformity, of the unit unless it ends on a page; a defect is where it is.
    const scope = about([c.id.startsWith("c ") ? captures.find((p) => c.id.endsWith(` ${p}`)) : captureOf(c.id.split(" ")[2])]);
    if (scope) say("trial", c.criterion, c.outcome, c.note, scope);
  }
  return out;
}

/** `units`: the stage of each unit, as the runner wrote it. `answers`: the judgement of each unit
 *  (`judge` and `decisions` of the run), for the stages it took part in. */
export async function measure(truth, units, answers = {}) {
  const { unitOf } = truth;
  const observed = Object.assign({}, ...Object.values(units).map((u) => u.scopes));
  const scopes = Object.keys(units).flatMap((u) => truth.scopes[u]);
  const located = Object.fromEntries(Object.entries(observed).filter(([scope]) => !truth.golden[scope]));
  const results = await evaluate(truth.ref, truth.catalogue, located);
  for (const [scope, { ref, catalogue, dom }] of Object.entries(truth.golden))
    if (observed[scope]) results.push(...(await evaluate(ref, catalogue, { [scope]: await onInlineCode(dom, observed[scope]) })));
  // What the truth says of a criterion on one page or state. Nothing there, and its unit does not
  // settle it either: a failure found there is nobody's mistake, it awaits a person.
  const inventory = new Map(Object.entries(truth.grid).flatMap(([unit, rows]) => rows.map((r) => [`${unit} ${r.criterion}`, r.expected])));
  const silent = (scope, criterion) => !truth.scopeStatus[scope]?.[criterion];
  const unsettled = (scope, criterion) => silent(scope, criterion) && !["C", "NA"].includes(inventory.get(`${unitOf(scope)} ${criterion}`));
  const cases = new Map(truth.catalogue.traps.map((t) => [t.id, t]));
  const occurrences = results.map((r) => {
    const c = cases.get(r.trap);
    if (!c) return { ...r, trap: undefined, ...(r.outcome === "unjustified-nc" && unsettled(r.scope, r.criterion) ? { outcome: "to-review" } : {}) };
    return { ...r, case: r.trap, test: c.test, subject: c.subject?.selector, reason: c.reason, review: c.review, tickets: c.tickets ?? truth.tickets[c.criterion] ?? [], trap: undefined };
  });
  for (const c of truth.catalogue.traps)
    for (const scope of c.scopes)
      if (scopes.includes(scope) && !observed[scope])
        occurrences.push({ case: c.id, scope, criterion: c.criterion, test: c.test, subject: c.subject?.selector, reason: c.reason, review: c.review, expected: c.status, observed: undefined, outcome: "not-covered" });

  const found = new Set(occurrences.filter((o) => o.expected === "NC" && (FOUND.has(o.outcome) || o.inPart)).map((o) => [`${unitOf(o.scope)} ${o.criterion}`, `${o.scope} ${o.criterion}`]).flat());
  const captured = Object.fromEntries(Object.entries(unitsOf(truth.ref)).flatMap(([unit, list]) => list.map((c) => [c.scope, { capture: c.page, captures: list.map((x) => x.page) }])));
  const judged = Object.fromEntries(
    Object.keys(truth.grid).flatMap((place) => {
      const unit = unitOf(place);
      const { capture, captures } = place === unit ? {} : captured[place];
      return units[unit] ? [[place, judgementOf(answers[unit], capture, captures)]] : [];
    }),
  );
  const rows = Object.entries(truth.grid)
    .filter(([place]) => units[unitOf(place)])
    .flatMap(([place, expected]) => {
      const { grid, scopes: own } = units[unitOf(place)];
      // A unit, or one page of it when it has no inventory of its own.
      const [whole, at] = place === unitOf(place) ? [grid, truth.scopes[place]] : [own[place] ?? {}, [place]];
      return expected.map((t) => {
        const got = whole[t.criterion];
        let outcome = verdictOutcome(t.expected, got?.status);
        // The truth says where each defect is: an NC that rests on none of them found nothing.
        if (outcome === "found" && !found.has(`${place} ${t.criterion}`)) outcome = "nc-elsewhere";
        const { decidedBy, justification } = grid[t.criterion] ?? {};
        const said = judged[place][t.criterion];
        return {
          unit: place,
          ...t,
          observed: got?.status,
          ...(decidedBy ? { decidedBy } : {}),
          outcome,
          findings: at.flatMap((scope) => (own[scope]?.[t.criterion]?.findings ?? []).map((f) => ({ scope, ...f }))),
          evidence: said?.evidence ?? [],
          reasons: said?.reasons.length ? said.reasons : justification ? [{ by: decidedBy ?? "engine", ...(place === unitOf(place) ? {} : { of: "unit" }), verdict: grid[t.criterion].status, text: justification }] : [],
          tickets: truth.tickets[t.criterion] ?? [],
        };
      });
    });
  const clears = scopes.flatMap((scope) =>
    Object.entries(truth.scopeStatus[scope] ?? {}).map(([criterion, t]) => {
      const status = observed[scope]?.[criterion]?.status;
      return { scope, criterion, ...t, observed: status, outcome: verdictOutcome(t.expected, status) };
    }),
  );

  // Where the truth says nothing of a criterion, what is answered is neither right nor wrong.
  const criteria = [...new Set(Object.values(truth.grid).flatMap((list) => list.map((r) => r.criterion)))];
  const unheld = scopes.flatMap((scope) => criteria.filter((c) => silent(scope, c)).map((criterion) => ({ scope, criterion, observed: observed[scope]?.[criterion]?.status })));

  const defects = occurrences.filter((o) => o.expected === "NC");
  const of = (list, ...outcomes) => list.filter((x) => outcomes.includes(x.outcome));
  const expectedNc = rows.filter((r) => r.expected === "NC");
  const decidable = rows.filter((r) => r.expected !== "manual");
  /** C or NA the truth does not hold, in both grains, each with what it rests on. */
  const unjustified = (status, outcome) => ({
    criteria: ratio(of(rows, outcome).length, rows.filter((r) => r.observed === status).length),
    scopes: ratio(of(clears, outcome).length, clears.filter((r) => r.observed === status).length),
    list: [...of(rows, outcome).filter(ofUnit), ...of(clears, outcome)],
  });
  const executed = Object.values(units).flatMap((u) => (u.tests ? [u.tests.cells] : []));
  const charged = occurrences.filter((o) => FOUND.has(o.outcome) || ["unjustified-nc", "wrong-attribution"].includes(o.outcome));
  return {
    criteria: {
      truePositives: of(rows, "found").length,
      falsePositives: of(rows, "false-positive", "nc-elsewhere").length,
      falseNegatives: expectedNc.length - of(rows, "found").length,
      recall: ratio(of(rows, "found").length, expectedNc.length),
      precision: ratio(of(rows, "found").length, rows.filter((r) => r.observed === "NC").length),
    },
    occurrences: {
      recall: ratio(defects.filter((o) => FOUND.has(o.outcome)).length, defects.length),
      precision: ratio(charged.filter((o) => FOUND.has(o.outcome)).length, charged.length),
      misclassified: ratio(of(defects, "wrong-attribution").length, defects.length),
      missed: ratio(of(defects, "defect-missed").length, defects.length),
      leftOpen: ratio(of(defects, "left-open").length, defects.length),
      withoutEvidence: ratio(of(defects, "evidence-missing").length, defects.length),
      notCovered: ratio(of(defects, "not-covered").length, defects.length),
      // Counted as missed above: one dot out of three is not the defect.
      foundInPart: defects.filter((o) => o.inPart).length,
      chargedTwice: of(defects, "counted-twice").length,
      alsoChargedElsewhere: of(defects, "double-charge").length,
    },
    byCriterion: Object.fromEntries(
      Object.entries(by(occurrences, (o) => o.criterion)).map(([id, list]) => {
        const [real, hits] = [list.filter((o) => o.expected === "NC"), list.filter((o) => FOUND.has(o.outcome)).length];
        const wrong = of(list, "unjustified-nc").length;
        return [id, { truePositives: hits, falsePositives: wrong, falseNegatives: real.length - hits, misclassified: of(real, "wrong-attribution").length, recall: ratio(hits, real.length), precision: ratio(hits, hits + wrong + of(real, "wrong-attribution").length) }];
      }),
    ),
    unjustifiedC: unjustified("C", "unjustified-c"),
    unjustifiedNA: unjustified("NA", "unjustified-na"),
    coverage: {
      scopes: ratio(scopes.filter((s) => observed[s]).length, scopes.length),
      criteriaDecided: ratio(decidable.filter((r) => r.observed !== undefined && r.observed !== "manual").length, decidable.length),
      rightlyOpen: ratio(of(rows, "rightly-open").length, rows.length - decidable.length),
      // What was carried out, by test, page and state: it says nothing of what is right.
      testsExecuted: ratio(executed.reduce((n, c) => n + c.executed, 0), executed.reduce((n, c) => n + c.total, 0)),
    },
    silentTruth: {
      cells: ratio(unheld.length, scopes.length * criteria.length),
      answers: tally(unheld, (x) => x.observed ?? "not covered"),
      toReview: occurrences.filter((o) => o.outcome === "to-review").map(({ scope, criterion, detail }) => ({ scope, criterion, detail })),
    },
    rows,
    cases: occurrences,
  };
}

/** The mistakes of a stage, each under a stable name: what two stages, or two runs, compare. */
export function mistakes(m) {
  const named = (kind, list, key) => list.map((x) => [`${kind} ${key(x)}`, { kind, criterion: x.criterion, at: x.unit ?? x.scope, ...(x.case ? { case: x.case } : {}) }]);
  const where = (x) => `${x.unit ?? x.scope} ${x.criterion} ${x.case ?? x.detail ?? ""}`.trim();
  const pick = (outcome) => m.cases.filter((c) => c.outcome === outcome);
  const rows = m.rows.filter(ofUnit);
  return new Map([
    ...named("missed", pick("defect-missed"), where),
    ...named("misclassified", pick("wrong-attribution"), where),
    ...named("left-open", pick("left-open"), where),
    ...named("without-evidence", pick("evidence-missing"), where),
    ...named("not-covered", pick("not-covered"), where),
    ...named("charged-twice", [...pick("counted-twice"), ...pick("double-charge")], where),
    ...named("false-positive", [...pick("unjustified-nc"), ...rows.filter((r) => ["false-positive", "nc-elsewhere"].includes(r.outcome))], where),
    ...named("left-open", rows.filter((r) => r.outcome === "left-open"), where),
    ...named("not-covered", rows.filter((r) => r.outcome === "not-covered"), where),
    ...named("unjustified-c", m.unjustifiedC.list, where),
    ...named("unjustified-na", m.unjustifiedNA.list, where),
  ]);
}

/** What the second of two measures corrected, introduced and kept of the first one's mistakes. */
export function effect(before, after) {
  const [a, b] = [mistakes(before), mistakes(after)];
  const only = (x, y) => [...x].filter(([k]) => !y.has(k)).map(([, v]) => v);
  const count = (list) => tally(list, (v) => v.kind);
  const [corrected, introduced] = [only(a, b), only(b, a)];
  return {
    corrected: { ...ratio(corrected.length, a.size), byKind: count(corrected), list: corrected },
    introduced: { ...ratio(introduced.length, b.size), byKind: count(introduced), list: introduced },
    kept: a.size - corrected.length,
  };
}

// ---- one run -------------------------------------------------------------------------------

export function loadRun(dir) {
  const manifest = json(join(dir, "run.json"));
  if (manifest.kind !== "ultra11y-judgment-run" || manifest.schemaVersion !== 1) throw new Error(`${dir}: not a judgment run`);
  const read = (unit, name) => {
    const file = join(dir, "units", unit, `${name}.json`);
    return existsSync(file) ? json(file) : undefined;
  };
  const units = Object.fromEntries(Object.keys(manifest.config.evidence.units).map((u) => [u, Object.fromEntries([...STAGES, "judge", "decisions"].map((n) => [n, read(u, n)]))]));
  return { manifest, units };
}

const OUTCOMES = ["confirmed", "revised", "undecided", "not-judged"];
/** The second reading of a run, off the record the engine keeps of it, and the trial of what it
 *  left. Either may be absent, and says so. Short of one entry, or of one unit, it is partial. */
function judgeReport(units) {
  const all = Object.entries(units).map(([unit, u]) => ({ unit, ...(u.judge ?? { status: "absent", reason: "no judge.json" }) }));
  const split = (list) => ({ present: list.filter((x) => x.status === "present"), absent: list.filter((x) => x.status !== "present").map(({ unit, reason }) => ({ unit, reason })) });
  const { present, absent } = split(all);
  const trials = split(all.map(({ unit, trial }) => ({ unit, ...(trial ?? { status: "absent", reason: "no trial" }) })));
  const total = (list, f) => list.reduce((n, x) => n + f(x), 0);
  const claims = trials.present.flatMap((t) => t.claims.map((c) => ({ unit: t.unit, ...c })));
  const trial = trials.present.length
    ? { status: trials.absent.length ? "partial" : "present", absent: trials.absent, judged: ratio(total(trials.present, (t) => t.judged), total(trials.present, (t) => t.expected)), outcomes: tally(claims, (c) => c.outcome), notJudged: claims.filter((c) => c.outcome === "not-judged").map(({ unit, id }) => ({ unit, id })) }
    : { status: "absent", absent: trials.absent };
  if (!present.length) return { status: "absent", absent, trial };
  const entries = present.flatMap((j) => j.reading.entries.map((e) => ({ unit: j.unit, ...e })));
  const wrong = entries.find((e) => !OUTCOMES.includes(e.outcome));
  if (wrong) throw new Error(`unknown outcome of the second reading: ${wrong.outcome}`);
  const judged = (j) => j.reading.criteria.expected - j.reading.criteria.notJudged;
  const of = (key) => ratio(total(present, (j) => j.reading[key].judged), total(present, (j) => j.reading[key].expected));
  return {
    status: !absent.length && present.every((j) => j.reading.status === "complete") ? "complete" : "partial",
    absent,
    manifests: Object.fromEntries(present.map((j) => [j.unit, j.reading.manifest])),
    criteria: ratio(total(present, judged), total(present, (j) => j.reading.criteria.expected)),
    ofTheStandard: ratio(total(present, judged), total(present, (j) => j.reading.criteria.standard)),
    cells: of("cells"),
    findings: of("findings"),
    outcomes: { ...Object.fromEntries(OUTCOMES.map((o) => [o, 0])), ...tally(entries, (e) => e.outcome) },
    findingsAdded: total(present, (j) => j.reading.findings.added),
    notJudged: entries.filter((e) => e.outcome === "not-judged").map(({ unit, criterion, issues }) => ({ unit, criterion, issues })),
    // Contested, and not the judge's to change: what the engine proved, what a human ruled.
    kept: entries.filter((e) => e.kept).map(({ unit, criterion, kept }) => ({ unit, criterion, by: kept })),
    refused: entries.filter((e) => e.refusals).map(({ unit, criterion, refusals }) => ({ unit, criterion, refusals })),
    issues: present.flatMap((j) => (j.reading.issues ?? []).map((issue) => ({ unit: j.unit, issue }))),
    trial,
  };
}

/** What was collected, apart from what was judged: a regression of one is not one of the other. */
function evidenceReport(units) {
  const entries = Object.entries(units).flatMap(([unit, u]) => (u.engine?.collection?.entries ?? []).map((e) => ({ unit, ...e })));
  const coverage = Object.values(units).flatMap((u) => Object.values(u.engine?.coverage ?? {}));
  const reasons = entries.flatMap((e) => (e.reasons ?? []).map((r) => `${r.code} ${r.artefact ?? ""}`.trim()));
  return {
    collected: ratio(entries.filter((e) => e.status === "complete").length, entries.length),
    artefacts: ratio(entries.reduce((n, e) => n + e.present.length, 0), entries.reduce((n, e) => n + e.expected.length, 0)),
    reasons: tally(reasons, (r) => r),
    axeRan: ratio(coverage.filter((c) => c.axe).length, coverage.length),
    notMeasured: tally(coverage.flatMap((c) => [...(c.unmeasured ?? []), ...(c.unexplored ?? [])]), (r) => r),
  };
}

/** What had been answered when each stage was written. */
const ANSWERED = {
  engine: () => ({}),
  "first-draft": ({ decisions }) => ({ decisions }),
  "second-reading": ({ decisions, judge }) => ({ decisions, judge: judge && { ...judge, trial: undefined } }),
  final: (u) => u,
};

export async function evaluateRun(truth, { manifest, units }) {
  const { config } = manifest;
  const base = { name: manifest.name, startedAt: manifest.startedAt, complete: manifest.complete, config };
  if (config.evidence.corpus !== truth.identity.corpus)
    return { ...base, status: "not-comparable", reason: `captured evidence ${config.evidence.corpus.slice(0, 12)} is not the evidence this truth is about (${truth.identity.corpus.slice(0, 12)})` };
  const stages = {};
  for (const stage of STAGES) {
    const present = Object.fromEntries(Object.entries(units).flatMap(([u, s]) => (s[stage] ? [[u, s[stage]]] : [])));
    const missing = Object.keys(units).filter((u) => !present[u]);
    // Part of a stage would be measured on other cases than the stage before it.
    // What the judge said belongs to the stages it took part in.
    const answers = Object.fromEntries(Object.entries(units).map(([u, { judge, decisions }]) => [u, ANSWERED[stage]({ judge, decisions })]));
    stages[stage] = missing.length ? { status: "absent", units: missing } : { status: "present", ...(await measure(truth, present, answers)) };
  }
  const here = (s) => stages[s].status === "present";
  // A criterion nobody answered is turned down by the same gate: it is no refusal of a verdict.
  const folds = Object.entries(units).flatMap(([unit, u]) => {
    if (!u.decisions?.fold) return [];
    const { fold, adjudicate } = u.decisions;
    const answered = new Set(adjudicate.filter((v) => !v.ignored).map((v) => v.criteriaId));
    return [{ unit, ...fold, refused: fold.rejectedCriteria.filter((c) => answered.has(c)), unanswered: fold.rejectedCriteria.filter((c) => !answered.has(c)), answers: answered.size }];
  });
  return {
    ...base,
    status: "measured",
    cost: manifest.costUsd,
    durationMs: manifest.durationMs,
    batches: { answered: ratio(manifest.batches.filter((b) => b.status === "answered").length, manifest.batches.length), others: manifest.batches.filter((b) => b.status !== "answered").map(({ unit, batch, status, reason }) => ({ unit, batch, status, reason })) },
    evidence: evidenceReport(units),
    stages,
    refused: {
      criteria: ratio(folds.reduce((n, f) => n + f.refused.length, 0), folds.reduce((n, f) => n + f.answers, 0)),
      list: folds.flatMap((f) => f.refused.map((criterion) => ({ unit: f.unit, criterion, issues: f.issues.filter((i) => i.startsWith(`criterion ${criterion}:`) || i.startsWith(`criterion ${criterion},`)) }))),
    },
    unanswered: folds.flatMap((f) => f.unanswered.map((criterion) => ({ unit: f.unit, criterion }))),
    judge: judgeReport(units),
    // What each stage did to the one before it.
    firstDraftEffect: here("engine") && here("first-draft") ? effect(stages.engine, stages["first-draft"]) : null,
    secondReadingEffect: here("first-draft") && here("second-reading") ? effect(stages["first-draft"], stages["second-reading"]) : null,
    trialEffect: here("second-reading") && here("final") ? effect(stages["second-reading"], stages.final) : null,
  };
}

// ---- several runs --------------------------------------------------------------------------

/** One session of a judge: what a run is counted as, here and in scripts/qualify.mjs, wherever its
 *  directory was copied. Takes the manifest of a run, or what a record keeps of a pass. */
export const sessionOf = ({ name, startedAt }) => `${name} (${startedAt})`;

/** The sessions a list holds more than once: they would agree with themselves, and repeat their own
 *  mistakes. */
export const repeatedSessions = (passes) => {
  const all = passes.map(sessionOf);
  return [...new Set(all.filter((s, i) => all.indexOf(s) < i))];
};
export const REPEATED_SESSION = "a session counts once, and is given more than once";

const flat = (value, path = "") => (value !== null && typeof value === "object" && Object.keys(value).length ? Object.entries(value).flatMap(([k, v]) => flat(v, path ? `${path}.${k}` : k)) : [[path, JSON.stringify(value)]]);

/** Why two runs cannot be compared: what differs in the evidence, or in the configuration. */
export function differences(a, b) {
  const [x, y] = [new Map(flat(a)), new Map(flat(b))];
  return [...new Set([...x.keys(), ...y.keys()])].filter((k) => x.get(k) !== y.get(k)).map((field) => ({ field, kind: field.startsWith("evidence.") ? "evidence" : "configuration" }));
}

/** The last stage every one of these runs has. */
const lastStage = (runs) => STAGES.findLast((s) => runs.every((r) => r.stages[s].status === "present"));

const FIGURES = {
  "criterion recall": (m) => m.criteria.recall,
  "criterion precision": (m) => m.criteria.precision,
  "occurrence recall": (m) => m.occurrences.recall,
  "occurrence precision": (m) => m.occurrences.precision,
  "misclassified defects": (m) => m.occurrences.misclassified,
  "missed defects": (m) => m.occurrences.missed,
  "defects left open": (m) => m.occurrences.leftOpen,
  "defects without evidence": (m) => m.occurrences.withoutEvidence,
  "unjustified C, criteria": (m) => m.unjustifiedC.criteria,
  "unjustified C, pages and states": (m) => m.unjustifiedC.scopes,
  "unjustified NA, criteria": (m) => m.unjustifiedNA.criteria,
  "unjustified NA, pages and states": (m) => m.unjustifiedNA.scopes,
  "criteria decided": (m) => m.coverage.criteriaDecided,
  "criteria rightly left open": (m) => m.coverage.rightlyOpen,
  "tests executed, by page and state": (m) => m.coverage.testsExecuted,
};

/** The passes of one configuration, side by side: never an average. */
function repeats(runs) {
  const stage = lastStage(runs);
  const of = (r) => r.stages[stage];
  const same = (a, b, list, key) => ratio(list(a).filter((x, i) => x.observed === list(b)[i].observed && key(x) === key(list(b)[i])).length, list(a).length);
  const pairs = runs.flatMap((a, i) => runs.slice(i + 1).map((b) => ({ a: a.name, b: b.name, criteria: same(of(a), of(b), (m) => m.rows, (r) => `${r.unit} ${r.criterion}`) })));
  const rows = of(runs[0]).rows.map((r, i) => ({ unit: r.unit, criterion: r.criterion, expected: r.expected, observed: runs.map((x) => of(x).rows[i].observed ?? null) }));
  const varying = rows.filter((r) => new Set(r.observed).size > 1);
  const defects = {};
  const charged = { "unjustified-nc": {}, "to-review": {} };
  runs.forEach((r) => {
    for (const c of of(r).cases) {
      if (c.expected === "NC") (defects[`${c.scope} ${c.case}`] ??= { scope: c.scope, case: c.case, criterion: c.criterion, outcomes: [] }).outcomes.push(c.outcome);
      if (charged[c.outcome]) {
        const key = `${c.scope} ${c.criterion} ${c.case ?? c.detail}`;
        const entry = (charged[c.outcome][key] ??= { scope: c.scope, criterion: c.criterion, what: c.case ?? c.detail, passes: [] });
        if (!entry.passes.includes(r.name)) entry.passes.push(r.name);
      }
    }
  });
  const hits = (d) => d.outcomes.filter((o) => FOUND.has(o)).length;
  const all = Object.values(defects);
  return {
    stage,
    agreement: { unanimousCriteria: ratio(rows.length - varying.length, rows.length), pairs, varying },
    defects: {
      foundByAll: all.filter((d) => hits(d) === runs.length),
      foundBySome: all.filter((d) => hits(d) > 0 && hits(d) < runs.length),
      foundByNone: all.filter((d) => hits(d) === 0),
    },
    notHeldByTheTruth: Object.values(charged["unjustified-nc"]),
    toReview: Object.values(charged["to-review"]),
    spread: Object.fromEntries(
      Object.entries(FIGURES).map(([name, figure]) => {
        const passes = runs.map((r) => ({ pass: r.name, ...figure(of(r)) }));
        const values = passes.map((p) => p.value).filter((v) => v !== null);
        return [name, { passes, min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null }];
      }),
    ),
  };
}

export async function evaluateRuns(truth, runs, { reference } = {}) {
  const repeated = repeatedSessions([...runs, ...(reference ? [reference] : [])].map((r) => r.manifest));
  if (repeated.length) throw new Error(`${REPEATED_SESSION}: ${repeated.join(", ")}`);
  const passes = [];
  for (const r of runs) passes.push(await evaluateRun(truth, r));
  const measured = passes.filter((p) => p.status === "measured");
  const groups = Object.values(by(measured, (p) => JSON.stringify(flat(p.config).sort()))).map((list) => {
    const complete = list.filter((p) => p.complete);
    return {
      passes: list.map((p) => p.name),
      incomplete: list.filter((p) => !p.complete).map((p) => p.name),
      // Every batch answered, and answers the engine did not take: the reading is still not whole.
      partialReadings: list.filter((p) => p.judge.status === "partial").map((p) => p.name),
      enoughToCompare: ratio(complete.length, COMPARISON_PASSES).value >= 1,
      enoughToQualify: complete.length >= QUALIFICATION_PASSES,
      // An interrupted pass differs by its gaps, not by its judgement.
      ...(complete.length >= COMPARISON_PASSES ? repeats(complete) : { agreement: null, reason: `${complete.length} complete pass(es) of this configuration: ${COMPARISON_PASSES} are needed to compare, ${QUALIFICATION_PASSES} to qualify` }),
    };
  });
  let since = null;
  if (reference) {
    const old = await evaluateRun(truth, reference);
    since = passes.map((p) => {
      const moved = differences(old.config, p.config);
      if (moved.length || p.status !== "measured" || !p.complete || !old.complete) return { reference: old.name, pass: p.name, comparable: false, differences: moved, incomplete: [old, p].filter((x) => !x.complete).map((x) => x.name) };
      const stage = lastStage([old, p]);
      return { reference: old.name, pass: p.name, comparable: true, stage, ...effect(old.stages[stage], p.stages[stage]) };
    });
  }
  return {
    kind: "ultra11y-judgment-evaluation",
    schemaVersion: 1,
    truth: truth.identity,
    limits: [
      "The truth is provisional wherever its review is pending: see truth.review.",
      "The corpus is small and synthetic: these figures do not generalise to a site, rank no model or provider, and are no conformance rate.",
    ],
    passes,
    groups,
    notComparable: measured.flatMap((a, i) => measured.slice(i + 1).map((b) => ({ a: a.name, b: b.name, differences: differences(a.config, b.config) }))).filter((p) => p.differences.length),
    ...(since ? { sinceReference: since } : {}),
  };
}

// ---- Markdown ------------------------------------------------------------------------------

const show = ({ n, d, value }) => `${n}/${d}${value === null ? " (undefined)" : ` (${(value * 100).toFixed(1)} %)`}`;
const cell = (v) => String(v ?? "").replaceAll("|", "\\|").replace(/\s+/g, " ");
const table = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`), ""];
const reviewed = (r) => (pending(r) ? "pending human review" : r ? `reviewed ${r.date}` : "");
const status = (s) => ({ manual: "to assess", undefined: "not covered" })[String(s)] ?? s;
const counts = (o) => Object.entries(o).map(([k, n]) => `${k} ${n}`).join(", ") || "none";

const CUT = 160;
const cut = (text) => (text.length > CUT ? `${text.slice(0, CUT).trimEnd()}…` : text);
const anchor = ({ file, line, selector }) => [file ? `${file}:${line}` : `line ${line}`, selector].filter(Boolean).join(" ");
/** The last word on a row: of the last stage that spoke, what it said of that page if it did. */
const lastReason = ({ reasons }) => {
  const last = reasons.filter((x) => x.by === reasons.at(-1).by);
  return (last.some((x) => !x.of) ? last.filter((x) => !x.of) : last).slice(-1);
};
const few = (list, say) => [...list.slice(0, 2).map((x) => cut(say(x))), ...(list.length > 2 ? [`and ${list.length - 2} more`] : [])].join(" / ");

export function render(report) {
  const { truth } = report;
  const out = [
    "# Judgement against the frozen reference",
    "",
    `Truth: revision ${truth.revision}, sha256 ${truth.truth.slice(0, 12)}. **Pending human review: ${show(truth.review.pendingHumanReview)} of its entries.**`,
    "",
    ...report.limits.map((l) => `- ${l}`),
    "",
  ];
  for (const p of report.passes) {
    out.push(`## ${p.name}${p.complete ? "" : " (incomplete run)"}`, "");
    if (p.status !== "measured") {
      out.push(`**Not comparable to the truth:** ${p.reason}.`, "");
      continue;
    }
    const { harness, engine } = p.config;
    out.push(
      `- Harness: ${harness.name} ${harness.version} · model asked: ${harness.model} · model reported: ${harness.reportedModels.join(", ")}`,
      `- Engine ${engine.version} (${engine.sha256.slice(0, 12)}) · parameters: ${Object.entries(p.config.parameters).map(([k, v]) => `${k} ${v}`).join(", ")}`,
      `- Batches answered: ${show(p.batches.answered)} · cost: ${typeof p.cost === "string" ? p.cost : `${p.cost.reported.toFixed(2)} USD reported by ${p.cost.calls} of ${p.cost.of} calls`} · ${Math.round(p.durationMs / 1000)} s`,
      `- Evidence: captures complete ${show(p.evidence.collected)}, artefacts ${show(p.evidence.artefacts)}; ${counts(p.evidence.reasons)}`,
      `- axe ran on ${show(p.evidence.axeRan)} of the captures · not measured: ${counts(p.evidence.notMeasured)}`,
      `- Verdicts refused by the engine: ${show(p.refused.criteria)}${p.refused.list.length ? ` (${p.refused.list.map((r) => `${r.unit} ${r.criterion}`).join(", ")})` : ""}`,
      ...(p.unanswered.length ? [`- Left without an answer: ${p.unanswered.map((r) => `${r.unit} ${r.criterion}`).join(", ")}`] : []),
      p.judge.status === "absent"
        ? `- Second reading: absent (${p.judge.absent[0].reason})`
        : `- Second reading, ${p.judge.status === "complete" ? "complete" : "PARTIAL"}: ${show(p.judge.criteria)} criteria judged, ${show(p.judge.cells)} tests by page and state, ${show(p.judge.findings)} findings; ${counts(p.judge.outcomes)}; ${p.judge.findingsAdded} finding(s) added${p.judge.absent.length ? `; absent on ${p.judge.absent.map((a) => a.unit).join(", ")}` : ""}`,
      ...[["Contested by the judge, and kept", p.judge.kept, (k) => ` (${k.by})`], ["Revisions the evidence does not support", p.judge.refused, () => ""]].flatMap(([title, list, more]) => (list?.length ? [`- ${title}: ${list.map((e) => `${e.unit} ${e.criterion}${more(e)}`).join(", ")}`] : [])),
      ...(p.judge.notJudged?.length ? [`- Not judged: ${p.judge.notJudged.map((e) => `${e.unit} ${e.criterion}`).join(", ")}`] : []),
      p.judge.trial.status === "absent" ? `- Trial of the claims left: absent (${p.judge.trial.absent[0].reason})` : `- Trial of the claims left: ${show(p.judge.trial.judged)} judged; ${counts(p.judge.trial.outcomes)}`,
      "",
    );
    const present = STAGES.filter((s) => p.stages[s].status === "present");
    out.push(...table(["", ...STAGES], Object.entries(FIGURES).map(([name, figure]) => [name, ...STAGES.map((s) => (present.includes(s) ? show(figure(p.stages[s])) : "absent"))])));
    for (const [title, e] of [["What the AI changed to the engine's grid", p.firstDraftEffect], ["What the second reading changed to the first draft", p.secondReadingEffect], ["What the trial changed after it", p.trialEffect]])
      if (e) out.push(`**${title}:** mistakes corrected ${show(e.corrected)} (${counts(e.corrected.byKind)}); introduced ${show(e.introduced)} (${counts(e.introduced.byKind)}); kept ${e.kept}.`, "");
    if (!present.length) continue;
    const last = p.stages[present.at(-1)];
    for (const [title, u] of [["Unjustified C", last.unjustifiedC], ["Unjustified NA", last.unjustifiedNA]]) {
      out.push(`### ${title}, one by one (${present.at(-1)})`, "");
      out.push(...(u.list.length ? table(["where", "criterion", "test", "expected", "why", "truth"], u.list.map((x) => [x.unit ?? x.scope, x.criterion, x.test, status(x.expected), x.reason, reviewed(x.review)])) : ["None.", ""]));
    }
    const { cells, answers, toReview } = last.silentTruth;
    out.push(`### To review: the truth says nothing there (${present.at(-1)})`, "", `Cells (criterion by page and state) without an expected verdict: ${show(cells)}, answered ${counts(Object.fromEntries(Object.entries(answers).map(([k, n]) => [status(k), n])))}. Neither right nor wrong.`, "");
    out.push(...(toReview.length ? table(["where", "criterion", "charged at"], toReview.map((x) => [x.scope, x.criterion, x.detail])) : ["No failure was found on one.", ""]));
    const wrong = last.cases.filter((c) => !["defect-found", "clean", "undeterminable", "to-review"].includes(c.outcome));
    out.push(`### Defects not found, misclassified or invented (${present.at(-1)})`, "");
    out.push(...(wrong.length ? table(["where", "criterion", "case", "subject", "expected", "observed", "outcome", "detail"], wrong.map((c) => [c.scope, c.criterion, c.case ?? "not in the truth", c.subject, status(c.expected ?? "nothing to charge"), status(c.observed), c.outcome, c.detail])) : ["None.", ""]));
    const rows = last.rows;
    if (rows.length) {
      const at = (s, i) => (p.stages[s].status === "present" ? status(p.stages[s].rows[i].observed) : "absent");
      out.push("### Criterion by criterion", "", "The findings, what the judge cited and its last reason are cut here: --json has them whole.", "");
      out.push(...table(
        ["unit", "criterion", "expected", ...STAGES, "outcome", "why", "findings", "evidence cited", "reason given", "tickets", "truth"],
        rows.map((r, i) => [r.unit, r.criterion, status(r.expected), ...STAGES.map((s) => at(s, i)), r.outcome, r.reason, few(r.findings, (f) => `${f.scope} ${anchor(f)}: ${f.message}`), few(r.evidence, anchor), few(lastReason(r), (x) => `${x.by}${x.of ? ", of the whole unit" : ""}, ${x.verdict}: ${x.text}`), r.tickets.join(" "), reviewed(r.review)]),
      ));
    }
  }
  out.push("## Repeated passes", "");
  for (const g of report.groups) {
    out.push(`### ${g.passes.join(", ")}`, "");
    if (g.incomplete.length) out.push(`Left out, incomplete: ${g.incomplete.join(", ")}.`, "");
    if (g.partialReadings.length) out.push(`Second reading partial: ${g.partialReadings.join(", ")}.`, "");
    if (!g.agreement) {
      out.push(`${g.reason}.`, "");
      continue;
    }
    out.push(`Same evidence, same configuration${g.enoughToQualify ? "" : `: an investigation, not a qualification (${QUALIFICATION_PASSES} passes)`}. Criteria with the same status in every pass (${g.stage}): ${show(g.agreement.unanimousCriteria)}.`, "");
    out.push(...table(["pass", "pass", "same status"], g.agreement.pairs.map((x) => [x.a, x.b, show(x.criteria)])));
    const bound = (v) => (v === null ? "undefined" : `${(v * 100).toFixed(1)} %`);
    out.push(...table(["", ...g.spread["criterion recall"].passes.map((x) => x.pass), "min", "max"], Object.entries(g.spread).map(([k, s]) => [k, ...s.passes.map(show), bound(s.min), bound(s.max)])));
    const passesOf = (list) => list.map((x) => `${x.scope} ${x.criterion} ${x.what} (${x.passes.length} pass)`).join(", ") || "none";
    const names = (list) => (list.length ? list.map((d) => `${d.scope} ${d.case}`).join(", ") : "none");
    out.push(`- Defects found by every pass: ${g.defects.foundByAll.length}`, `- By some: ${g.defects.foundBySome.length} (${names(g.defects.foundBySome)})`, `- By none: ${g.defects.foundByNone.length} (${names(g.defects.foundByNone)})`, `- Charged, and not held by the truth: ${passesOf(g.notHeldByTheTruth)}`, `- Charged where the truth says nothing, to review: ${passesOf(g.toReview)}`, "");
    if (g.agreement.varying.length) out.push(...table(["unit", "criterion", "expected", ...g.spread["criterion recall"].passes.map((x) => x.pass)], g.agreement.varying.map((r) => [r.unit, r.criterion, status(r.expected), ...r.observed.map((o) => status(o ?? undefined))])));
  }
  const why = (d) => Object.entries(by(d, (x) => x.kind)).map(([k, v]) => `${k} (${v.slice(0, 5).map((x) => x.field).join(", ")}${v.length > 5 ? ` and ${v.length - 5} more` : ""})`).join("; ");
  if (report.notComparable.length) out.push("## Not comparable", "", "A difference between these is not a variation of the judgement.", "", ...report.notComparable.map((p) => `- ${p.a} and ${p.b}: ${why(p.differences)}`), "");
  if (report.sinceReference)
    out.push("## Since the reference run", "", ...report.sinceReference.map((s) => (s.comparable ? `- ${s.pass} against ${s.reference} (${s.stage}): mistakes corrected ${show(s.corrected)} (${counts(s.corrected.byKind)}), introduced ${show(s.introduced)} (${counts(s.introduced.byKind)})` : `- ${s.pass} against ${s.reference}: not comparable; ${why(s.differences) || `incomplete: ${s.incomplete.join(", ")}`}`)), "");
  return `${out.join("\n").trimEnd()}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { json: { type: "boolean" }, reference: { type: "string" } } });
    if (!positionals.length) throw new Error("usage: node scripts/judgment-eval.mjs <run dir>… [--reference <run dir>] [--json]");
    const report = await evaluateRuns(loadTruth(), positionals.map(loadRun), values.reference ? { reference: loadRun(values.reference) } : {});
    console.log(values.json ? JSON.stringify(report, null, 2) : render(report));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
