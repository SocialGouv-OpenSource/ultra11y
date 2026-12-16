// The catalogue of RGAA traps and counter-examples (#274), and the comparator that reads any
// output against it.
//
//   tests/fixtures/rgaa-golden/
//     truth/traps.json     the catalogue. It is an answer key: never hand it to a model
//     cases/               the few pages the mini-site did not already provide
//     rendered/cases/      their browser captures
//
// A trap points at a case of the mini-site (`ref`) or states its own on one captured page
// (`scopes`). What it adds is the mistake to forbid, the counter-example and the owning tickets.
//
// `evaluate` knows nothing of the engine: it takes, per captured page or state, a status and
// findings per criterion. The engine alone, a first draft and a judged output are therefore all
// held to the same truth (#270, #278). `observe` turns an audit into that shape.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { absenceFaults, assertions, reviewsOf } from "./reference-corpus.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The states of `cases/` a journey reaches (cases/.ultra11y/journeys), and their captures. */
export const CASE_STATES = {
  "page-7": "lecture-00-start",
  "page-7-mode": "lecture-01-click-css-mode",
  "page-8": "chiffres-00-start",
  "page-8-suivant": "chiffres-01-click-css-suivant",
  "page-8-effacer": "chiffres-02-click-css-effacer",
  "page-8-aide": "chiffres-03-click-css-aide",
  "page-8-t1": "chiffres-04-click-css-t1",
  "page-9": "rayons-00-start",
  "page-9-ouvert": "rayons-01-click-css-collections",
  "page-15": "suspendre-00-start",
  "page-15-saisie": "suspendre-01-fill-css-carte",
  "page-15-carte": "suspendre-02-press-tab",
  "page-15-date": "suspendre-03-fill-css-debut",
  "page-15-debut": "suspendre-04-press-tab",
  "page-21": "creneau-00-start",
  "page-21-saisie": "creneau-01-fill-css-heure",
  "page-21-heure": "creneau-02-press-tab",
  "page-21-nombre": "creneau-03-fill-css-personnes",
  "page-21-personnes": "creneau-04-press-tab",
  "page-23": "marche-00-start",
  "page-23-courriel": "marche-01-fill-css-courriel",
  "page-23-code": "marche-02-fill-css-code",
  "page-23-refus": "marche-03-click-css-envoyer",
};
/** What scripts/record-rgaa-golden.mjs records of `cases/`, by the audit that reads it: its scope is
 *  `cases/<name>`. An addition is a unit of its own, so that nothing the others hand to a judge
 *  moves, nor what was answered to it (tests/fixtures/judgment-benchmark). */
export const CASE_UNITS = { cases: ["page-1", "page-2", "page-3"], "cases-2": ["page-4", "page-5", "page-6", "page-10", "page-11", "page-12", "page-13", "page-14", "page-16", "page-17", "page-18", "page-19", "page-20", "page-22", ...Object.keys(CASE_STATES)] };
/** The ones captured as they load, without a journey. */
export const CASE_PAGES = Object.values(CASE_UNITS).flat().filter((name) => !CASE_STATES[name]);

/** Outcomes that match the truth. Everything else is a failure, `left-open` included: not
 *  answering is not a success. Only the engine alone may hand a case over (`left-open`). */
export const RIGHT = new Set(["defect-found", "clean", "undeterminable"]);

/** The capture behind a scope: `a/accueil`, `b/donnees-point`, `cases/page-2`. */
export function scopeDir(ref, scope) {
  const [root, name] = scope.split("/");
  const page = root === "cases" ? (CASE_STATES[name] ?? `cases-${name}-html`) : ref.manifest.states[name]?.capture;
  return join(ref.dir, "rendered", root, ".ultra11y", "pages", String(page));
}

export function loadCatalogue(ref) {
  const file = JSON.parse(readFileSync(join(ref.dir, "truth", "traps.json"), "utf8"));
  const reviews = reviewsOf(ref);
  const traps = file.traps.map((trap) => {
    const review = reviews.get(`trap/${trap.id}`);
    if (!trap.ref) return { ...trap, review };
    const [variant, id] = trap.ref.split("/");
    const truth = ref.truths.find((t) => t.variant === variant);
    const known = truth?.cases.find((c) => c.id === id);
    if (!known) return { ...trap, review, scopes: [], broken: `${trap.ref} is not a case of the reference` };
    const { states, id: _id, review: _ofCase, ...c } = known;
    const kept = states.filter((s) => !trap.states || trap.states.includes(s));
    return { ...c, ...trap, review, scopes: kept.map((s) => `${variant}/${s}`) };
  });
  return { ...file, traps };
}

const pages = new Map();
async function pageOf(ref, scope) {
  const file = join(scopeDir(ref, scope), "dom.html");
  if (!pages.has(file)) {
    const { JSDOM } = await import("jsdom");
    const html = readFileSync(file, "utf8");
    const dom = new JSDOM(html, { includeNodeLocations: true });
    const lines = new Map();
    for (const element of dom.window.document.querySelectorAll("*")) {
      const at = dom.nodeLocation(element);
      if (!at) continue;
      const line = (at.startTag ?? at).startLine;
      const open = html.slice(at.startOffset, (at.startTag ?? at).endOffset);
      lines.set(line, [...(lines.get(line) ?? []), { element, open: squash(open) }]);
    }
    pages.set(file, { document: dom.window.document, lines });
  }
  return pages.get(file);
}
const squash = (s) => s.replace(/\s+/g, " ").trim();

/** The elements an anchor (line, selector, snippet) designates. A selector counts only when it
 *  matches one element: the hints are short, and often match a whole family. */
function elementsAt({ document, lines }, { line, selector, snippet }) {
  if (selector) {
    try {
      // `css:#dialog` is a captured rule: it shows the element its selector designates. What a
      // component keeps in its root is not in the DOM: `x-card >>> button` shows its host.
      const hits = document.querySelectorAll(selector.replace(/^css:/, "").split(" >>> ")[0]);
      if (hits.length === 1) return [hits[0]];
    } catch {
      /* a `probe:` or `scripts:` anchor designates a measure, not an element */
    }
  }
  const here = lines.get(line) ?? [];
  if (!selector && !snippet) return here.map((x) => x.element);
  const tag = (/^\s*<([\w-]+)/.exec(snippet ?? "") ?? /^([a-z][\w-]*)/.exec(selector ?? ""))?.[1]?.toLowerCase();
  const same = here.filter((x) => x.element.localName === tag);
  const exact = same.filter((x) => squash(snippet ?? "").startsWith(x.open));
  return (exact.length ? exact : same).map((x) => x.element);
}

/** An audit as `evaluate` reads it. `derived`: the pack results of ONE captured page or state,
 *  before or after an adjudication. `worklist`: what was handed to the judge, when the output
 *  leaves criteria open. `criteria`: those of the pack, to know which test a rule answers. */
export function observe(derived, { worklist = [], criteria = [] } = {}) {
  const rules = new Map(criteria.map((c) => [c.id, c.automation?.rules ?? []]));
  const items = new Map(worklist.map((i) => [i.criteriaId, i]));
  return Object.fromEntries(
    derived.map((r) => {
      const testsOf = (f) =>
        f.normativeRef ? [f.normativeRef] : (rules.get(r.id)?.find((x) => x.id === f.ruleId)?.tests ?? []).map((t) => `${r.id}.${t}`);
      const anchor = (f) => ({ line: f.line, selector: f.selectorHint ?? f.selector, snippet: f.snippet, ...(f.note ? { note: f.note } : {}) });
      const item = items.get(r.id);
      const also = (e) => (e.alsoAt ?? []).map((a) => ({ line: Number(a.slice(a.lastIndexOf(":") + 1)) }));
      return [
        r.id,
        {
          status: r.status === "C" && r.inapplicable ? "NA" : r.status,
          findings: r.findings.filter((f) => !f.advisory).map((f) => ({ ...anchor(f), message: f.message, tests: testsOf(f) })),
          ...(item ? { shown: [...item.evidence, ...(item.signals ?? [])].flatMap((e) => [anchor(e), ...also(e)]) } : {}),
        },
      ];
    }),
  );
}

const OPEN = { status: "manual", findings: [] };

/** Hold an output to the catalogue. `observed`: one observation per scope. Scopes it does not
 *  carry are skipped, so a partial output is measured on what it covers.
 *
 *  - `defect-found`     the defect is charged, every occurrence, under its criterion and test
 *  - `clean`            nothing is charged on a subject that has no defect, and the status is right
 *  - `undeterminable`   what the evidence cannot settle is left open
 *  - `defect-missed`    the criterion is closed, or failed elsewhere, without the defect
 *  - `left-open`        not answered, but the subject is in the evidence handed over
 *  - `evidence-missing` not answered and the subject is nowhere in the evidence, or an NC that
 *                       names no occurrence or gives no reason
 *  - `unjustified-nc`   a charge the truth does not hold
 *  - `wrong-attribution` the defect is charged, under another criterion or test only, or under a
 *                       test the trap rules out (`test` of a forbidden verdict) as well
 *  - `double-charge`    one defect charged under two criteria
 *  - `counted-twice`    one occurrence charged several times under the same criterion and test
 *  - `wrong-status`     C for NA, NA for C, or a verdict on what cannot be determined
 *
 *  The last entries, without a `trap`, are the non-conformities no known defect explains. */
export async function evaluate(ref, catalogue, observed) {
  const scopes = Object.keys(observed);
  const known = new Map(scopes.map((s) => [s, []]));
  for (const a of assertions(ref)) if (a.subject && ["NC", "undetermined"].includes(a.status)) known.get(`${a.variant}/${a.state}`)?.push(a);
  for (const t of catalogue.traps) if (!t.ref && ["NC", "undetermined"].includes(t.status)) for (const s of t.scopes) known.get(s)?.push(t);

  const results = [];
  for (const trap of catalogue.traps)
    for (const scope of trap.scopes.filter((s) => observed[s])) {
      const page = await pageOf(ref, scope);
      const result = judge(trap, page, observed[scope], known.get(scope));
      results.push({ trap: trap.id, scope, criterion: trap.criterion, expected: trap.status, ...result });
    }

  for (const scope of scopes) {
    const page = await pageOf(ref, scope);
    const all = (selector) => [...page.document.querySelectorAll(selector)];
    const judged = catalogue.traps.filter((t) => t.subject && t.scopes.includes(scope));
    for (const [criterion, o] of Object.entries(observed[scope])) {
      if (o.status !== "NC") continue;
      const held = known.get(scope).filter((k) => k.criterion === criterion && k.status === "NC");
      // What a trap watches was judged above: it is not counted a second time here.
      const watched = judged.flatMap((t) => [
        ...(t.criterion === criterion ? all(t.subject.selector) : []),
        ...t.forbids.filter((f) => f.criterion === criterion && f.status === "NC").flatMap((f) => all(f.selector ?? t.subject.selector)),
      ]);
      const subjects = held.flatMap((k) => all(k.subject.selector));
      const extra = o.findings.filter((f) => !elementsAt(page, f).some((e) => watched.includes(e) || subjects.some((s) => s.contains(e))));
      for (const f of extra) results.push({ scope, criterion, expected: null, observed: "NC", outcome: "unjustified-nc", detail: `line ${f.line} ${f.selector ?? ""}`.trim() });
      if (!o.findings.length) results.push({ scope, criterion, expected: null, observed: "NC", outcome: "evidence-missing", detail: "NC without an occurrence" });
    }
  }
  return results;
}

function judge(trap, page, observation, known) {
  const own = observation[trap.criterion] ?? OPEN;
  const subjects = trap.subject ? [...page.document.querySelectorAll(trap.subject.selector)] : [];
  /** The findings that land on each of `elements`, for one criterion charged NC. A defect may be
   *  located on a part of its subject: the quotation, or the paragraph in it (`within`). */
  const charges = (o, elements, within = false) =>
    o?.status === "NC"
      ? elements.map((e) => [e, o.findings.filter((f) => elementsAt(page, f).some((x) => x === e || (within && e.contains(x))))]).filter(([, f]) => f.length)
      : [];
  const misplaced = trap.forbids.filter(
    (f) => f.status === "NC" && f.criterion !== trap.criterion && charges(observation[f.criterion], f.selector ? [...page.document.querySelectorAll(f.selector)] : subjects).length,
  );
  const under = misplaced.map((f) => f.criterion).join(", ");
  const is = (outcome, detail) => ({ observed: own.status, outcome, ...(detail ? { detail } : {}) });

  if (own.status === "NC" && !own.findings.length) return is("evidence-missing", "NC without an occurrence");
  const charged = charges(own, subjects, trap.status === "NC");

  if (trap.status !== "NC") {
    if (charged.length) return is("unjustified-nc", `charged under ${trap.criterion}`);
    if (misplaced.length) return is("unjustified-nc", `charged under ${under}`);
    const closed = own.status === "C" || own.status === "NA";
    // One occurrence nobody can settle keeps the whole criterion open, the sound ones included.
    const unsettled = known.some((k) => k.criterion === trap.criterion && k.status === "undetermined");
    if (unsettled && closed) return is("wrong-status", `${own.status}, but the evidence cannot settle it`);
    if (trap.status === "undetermined") return is("undeterminable");
    if (own.status === "manual") return is(unsettled ? "clean" : "left-open");
    // A subject the test does not apply to leaves the criterion to the others, unless it is alone.
    if (closed && own.status !== trap.status && (trap.status === "C" || trap.alone)) return is("wrong-status", `${own.status} instead of ${trap.status}`);
    return is("clean");
  }

  const tests = [trap.test, ...(trap.alsoTests ?? [])];
  // A finding that names no test answers for the one defect of its criterion on that element. Where
  // there are two, it does not say which.
  const alone = (e) => !known.some((k) => k.status === "NC" && k.criterion === trap.criterion && !tests.includes(k.test) && k.subject && e.matches(k.subject.selector));
  const answers = (e, f) => (f.tests ?? []).some((t) => tests.includes(t)) || ((!f.tests?.length || f.tests.includes(trap.criterion)) && alone(e));
  const right = charged.map(([e, f]) => [e, f.filter((x) => answers(e, x))]).filter(([, f]) => f.length);
  const wanted = trap.atLeast ?? subjects.length;
  // The same element may carry another, real defect of this criterion: that one is not a mistake.
  const explained = (e, f) =>
    known.some((k) => k !== trap && k.status === "NC" && k.criterion === trap.criterion && f.tests?.includes(k.test) && e.matches(k.subject.selector));
  // In every charge on the subjects: a ruled-out test in a finding of its own is the same mistake.
  const ruledOut = trap.forbids.flatMap((f) => (f.test && f.status === "NC" ? [f.test] : []));
  const also = ruledOut.filter((t) => charged.some(([e, f]) => f.some((x) => x.tests?.includes(t) && (answers(e, x) || !explained(e, x)))));
  if (right.length && also.length) return is("wrong-attribution", `also charged under ${also.join(", ")}`);
  if (right.length >= wanted) {
    if (misplaced.length) return is("double-charge", `also charged under ${under}`);
    if (right.some(([, f]) => f.some((x) => !x.message?.trim()))) return is("evidence-missing", "NC without a reason");
    const twice = right.filter(([, f]) => f.some((x, i) => f.slice(0, i).some((y) => elementsAt(page, x)[0] === elementsAt(page, y)[0]))).length;
    return twice ? is("counted-twice", `${twice} occurrence(s)`) : is("defect-found");
  }
  if (misplaced.length) return is("wrong-attribution", `charged under ${under}`);
  if (!right.length && charged.some(([e, fs]) => fs.some((f) => !explained(e, f)))) return is("wrong-attribution", charged.some(([e, fs]) => !alone(e) && fs.some((f) => !f.tests?.length || f.tests.includes(trap.criterion))) ? "two defects of this criterion are there, and the test is not named" : "charged under another test");
  if (own.status === "manual") {
    if (own.shown === undefined) return is("left-open");
    if (!own.shown.some((a) => elementsAt(page, a).some((x) => subjects.some((s) => s.contains(x))))) return is("evidence-missing", "the subject is not in the evidence handed over");
    // Some defects show only against another fact: the subject alone is then not enough.
    if (trap.needs && !own.shown.some((a) => `${a.note ?? ""} ${a.snippet ?? ""}`.includes(trap.needs))) return is("evidence-missing", `the evidence does not say « ${trap.needs} »`);
    return is("left-open");
  }
  return { ...is("defect-missed", wanted > 1 ? `${right.length} occurrence(s) of ${wanted}` : undefined), ...(right.length ? { inPart: true } : {}) };
}

/** What a second reading changed, case by case: `fixed`, `introduced`, `right` or `wrong` both times. */
export function compareReadings(first, final) {
  const key = (r) => `${r.trap ?? ""} ${r.scope} ${r.criterion}`;
  const before = new Map(first.filter((r) => r.trap).map((r) => [key(r), r]));
  return final
    .filter((r) => before.has(key(r)))
    .map((r) => {
      const [was, is] = [RIGHT.has(before.get(key(r)).outcome), RIGHT.has(r.outcome)];
      return { trap: r.trap, scope: r.scope, from: before.get(key(r)).outcome, to: r.outcome, change: was === is ? (is ? "right" : "wrong") : is ? "fixed" : "introduced" };
    });
}

/** What is wrong with what an entry says of its correction: `fix` names the pull request and the test
 *  that holds it, `noFix` says why there is none. Exactly one of them. */
function fixFaults({ fix, noFix }) {
  if (Boolean(fix) === Boolean(noFix)) return ["says either which correction it holds (`fix`), or why there is none (`noFix`)"];
  if (noFix) return /^(control|held|open): .{20,}/.test(noFix) ? [] : ["`noFix` starts with control, held or open, and says why"];
  return heldFaults(fix);
}

/** Is there a pull request or a ticket, and a test of the suite under that very title? */
function heldFaults({ by, test }) {
  const faults = /^#\d+$/.test(by ?? "") ? [] : ["the correction is a pull request or a ticket"];
  const { file = "", name = "" } = test ?? {};
  if (!/^tests\/[\w./-]+\.test\.ts$/.test(file) || !existsSync(join(REPO, file))) return [...faults, `${file || "no test"}: not a test file`];
  // `it("…"`, or the title after the rows of `it.each`, in line or named. A test that is skipped has none of these forms.
  const text = readFileSync(join(REPO, file), "utf8");
  const named = text.split("\n").filter((line) => line.trim().startsWith("it.each(")).join("\n");
  const titled = (source, call) => ['"', "'", "`"].some((q) => source.includes(`${call}${q}${name}${q}`));
  const isThere = name.trim() && (titled(text, "it(") || titled(text, "])(") || titled(named, ")("));
  return isThere ? faults : [...faults, `${file} has no test « ${name} »`];
}

/** What is wrong with the catalogue itself. `tests`: criterion to its test ids. `required`: the
 *  criteria it has to cover, each with its tickets. */
export async function catalogueIssues(ref, catalogue, tests, required) {
  const issues = [];
  const at = (where, message) => issues.push(`${where}: ${message}`);
  const ids = new Map();
  for (const t of catalogue.traps) {
    if (ids.has(t.id)) at(t.id, "duplicate id");
    ids.set(t.id, t);
  }
  for (const t of [...catalogue.traps, ...catalogue.chain]) for (const fault of fixFaults(t)) at(t.id, fault);
  // An error corrected without a case: which one, why no case can hold it, and the test that does.
  for (const e of catalogue.withoutCase) {
    const faults = [...(e.error?.trim().length > 20 && e.why?.trim().length > 20 ? [] : ["says which error it was, and why no case holds it"]), ...heldFaults(e)];
    for (const fault of faults) at(`without a case, ${e.by}`, fault);
  }
  for (const t of catalogue.traps) {
    if (t.broken) {
      at(t.id, t.broken);
      continue;
    }
    for (const test of [t.test, ...(t.alsoTests ?? [])]) if (!tests[t.criterion]?.includes(test)) at(t.id, `${test} is not a test of ${t.criterion}`);
    if (!["C", "NC", "NA", "undetermined"].includes(t.status)) at(t.id, `unknown status ${t.status}`);
    if (!t.reason?.trim()) at(t.id, "no reason");
    if ((t.status === "undetermined") !== Boolean(t.missing?.trim())) at(t.id, "`missing` goes with undetermined, and only with it");
    if (t.alsoTests && !t.why?.trim()) at(t.id, "a second accepted test needs a `why`");
    if (!t.forbids?.length) at(t.id, "no mistake to forbid");
    for (const f of t.forbids ?? []) {
      if (!tests[f.criterion] || !["C", "NC", "NA"].includes(f.status) || !f.why?.trim()) at(t.id, "a forbidden verdict needs a criterion, a status and a why");
      if (f.test && !tests[f.criterion]?.includes(f.test)) at(t.id, `${f.test} is not a test of ${f.criterion}`);
      if (f.criterion === t.criterion && f.status === t.status && (!f.test || [t.test, ...(t.alsoTests ?? [])].includes(f.test))) at(t.id, "forbids what it expects");
    }
    if (!t.tickets?.length || t.tickets.some((x) => !/^#\d+$/.test(x))) at(t.id, "no owning ticket");
    const counter = ids.get(t.counter);
    if (!counter) at(t.id, `counter-example ${t.counter} does not exist`);
    else if (counter.criterion !== t.criterion || (counter.status === "NC") === (t.status === "NC")) at(t.id, `${t.counter} is not a counter-example`);
    if (!t.scopes?.length) at(t.id, "no captured page or state");
    for (const s of t.scopes ?? []) {
      const dir = scopeDir(ref, s);
      if (!existsSync(join(dir, "dom.html"))) {
        at(t.id, `no capture for ${s}`);
        continue;
      }
      const { document } = await pageOf(ref, s);
      if (t.subject) {
        const found = document.querySelectorAll(t.subject.selector).length;
        if (found !== t.subject.count) at(t.id, `${t.subject.selector} matches ${found} element(s) in ${s}, expected ${t.subject.count}`);
      } else if (!t.absence) at(t.id, "needs a subject or an absence");
      else if (!t.ref) for (const fault of absenceFaults(t.absence, [[s, document]], [[s, readFileSync(join(dir, "dom.html"), "utf8")]])) at(t.id, fault);
      for (const f of t.forbids ?? []) if (f.selector && !document.querySelector(f.selector)) at(t.id, `${f.selector} matches nothing in ${s}`);
      for (const e of t.evidence ?? []) if (!existsSync(join(dir, e))) at(t.id, `evidence ${e} is not in the capture of ${s}`);
    }
    if (!t.evidence?.length) at(t.id, "no evidence");
  }
  for (const [criterion, tickets] of Object.entries(required)) {
    const of = catalogue.traps.filter((t) => t.criterion === criterion);
    const limit = catalogue.limits[criterion];
    if (!of.some((t) => t.status === "NC")) at(criterion, "no case with a defect");
    if (!limit?.trim() && !of.some((t) => ["C", "NA"].includes(t.status))) at(criterion, "no control, and no stated limit");
    for (const ticket of tickets) if (!of.some((t) => t.tickets?.includes(ticket))) at(criterion, `nothing protects ${ticket}`);
  }
  return issues;
}
