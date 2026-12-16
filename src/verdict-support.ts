// IS THIS C — OR THIS NA — SUPPORTED BY WHAT WAS COLLECTED? (#242)
//
// A citation that resolves proves that an element exists. It does not prove that the criterion's
// tests were run on it: a model that only read the DOM of a page at rest could clear a chart's
// keyboard operation, or a status message nobody ever triggered, with a perfectly valid anchor.
//
// `verdictRefusals` is the one place that question is answered, in code, from the collection
// diagnostic (src/collection.ts). Every entry point asks it: the fold and the ledger replay
// (`applyAdjudication`), the trial (`verify --apply`, whoever supported the claim) and `check`.
//
//   • a C accounts for EVERY test of the criterion: a citation that names it, or the reason it
//     has nothing to bite on;
//   • each of those tests needs its evidence collected, whole, on every page and state in scope
//     that carries the criterion's subject;
//   • an NA needs the same where something was harvested; where nothing was, it needs the harvest
//     to have run on evidence that is there. An empty harvest over a missing file proves nothing;
//   • a test about an interaction is never settled by a page at rest;
//   • what it judges has to have HAPPENED in a capture it cites: a live region nothing was written in
//     does not show that a status message is exposed (RGAA 7.5, #257);
//   • one about what a field does when it is used (RGAA 7.4) is never settled while a field a script
//     may listen to was not exercised: pressing another button says nothing of it (#256).
//
// WITH NO CAPTURED PAGE (a source-only audit) the sources stand for the DOM and for nothing else:
// a test that only needs the markup can be ruled, one that needs a browser cannot.
//
// A named human auditor may rule beyond the collection by saying what they observed
// (`complementaryEvidence`). That supports their verdict; the collection stays as incomplete as it is.
//
// An NC is never asked for here: one demonstrated failure is enough, whatever was not collected.
//
// THE ENGINE'S OWN C GOES THROUGH THE SAME GATE, checked or « nothing of this kind in scope », for
// the run and per page. What it answers for differs, because it read the files itself and runs no
// test it did not finish (src/coverage.ts):
//
//   • the DOM has to be there, whole and this page's own, on every captured page and state, and on
//     every declared one nobody captured: an absence is never read off a page nobody saw;
//   • a digest its search reads beside the DOM must not be damaged. One that was never written
//     takes nothing away, the DOM alone is what the engine concludes from;
//   • a snapshot with no manifest (an older capture, another producer's) keeps its closures on that
//     same DOM. Whoever JUDGES from it still needs the manifest.
import { subjectsAbsent, subjectsForPackCriterion, subjectsForSc } from "./adjudicate-subjects.js";
import { recomputeTallies } from "./adjudicate.js";
import {
  ACTED,
  type CollectionAnswer,
  INITIAL_STATE,
  INTERACTION,
  asksEachField,
  buildCollection,
  collectionFor,
  collectionReasonLabel,
  eventOf,
  fileOf,
  harvestEvidence,
  recheckCollection,
  requiredEvidence,
  unattributed,
  unexercised,
  withCapturesOfPages,
} from "./collection.js";
import { snapshotPageId } from "./snapshot.js";
import { CORE, type StandardId, getCriterion, isCore, loadPack } from "./standards/index.js";
import type { AuditResult, CollectionEntry, CriterionResult, Lang, VerdictRefusal, VerdictRefusalCause, VerdictSupport } from "./types.js";
import { isAdjudicated } from "./types.js";
import { automatability } from "./wcag.js";

/** A C or an NA, from wherever it comes: an adjudication item, a page outcome, a recorded verdict.
 *  Read from untrusted JSON, so nothing about its shape is assumed. */
export interface ClearingClaim extends VerdictSupport {
  criterion: string;
  verdict: "C" | "NA";
  /** The one page it is about; absent for the whole run. */
  page?: string;
  citations?: readonly unknown[];
  decidedBy?: string;
  /** The pages this criterion's evidence was harvested from, beside those it cites. Unknown once
   *  the verdict is recorded. */
  harvested?: ReadonlySet<string>;
  /** Where its evidence holds a control the stylesheet shows on hover only, as `file:line`. */
  hoverOnly?: readonly string[];
  /** The findings of the non-conformities ruled in the same pass, by criterion. What the audit
   *  already records is read from it. */
  failing?: ReadonlyMap<string, readonly Anchored[]>;
  /** Derived by the engine, not ruled by anyone. */
  engine?: boolean;
  /** The absence a non-conformity of the whole site rests on. */
  siteWide?: boolean;
}

/** Anything that points at a line. */
type Anchored = { file?: unknown; line?: unknown };

/** A measure of the page (`probe:1.4.13`, `scripts:keyboard`) or a rule of its stylesheets: it says
 *  what was looked for, not that the page holds the criterion's subject. */
export const isMeasure = (selector: unknown): boolean => typeof selector === "string" && /^(?:(?:probe|axe|rendered|scripts|sr|css):|css$)/.test(selector);

/** ONE FACT, ONE READING (#285). What additional content holds cannot be out of the keyboard's reach
 *  for one criterion and within it for the other. One way only: content the stylesheet alone
 *  reveals fails 12.11 and leaves 7.3, which is about scripts, untouched. */
const FAILS_WITH: Record<string, Record<string, string>> = { rgaa: { "12.11": "7.3" } };

/** A fault of the file itself, where `not-collected` and `probe-skipped` say nothing was measured. */
const DAMAGED: ReadonlySet<string> = new Set(["absent", "empty", "truncated", "corrupt", "mismatch", "stale"]);

/** The audit a claim is judged on, and the captures a run-wide one has to hold for. */
export interface EvidenceBase {
  audit: AuditResult;
  /** Empty when the audit read no page: only the sources speak. */
  pages: CollectionEntry[];
}

interface Cited {
  page?: string;
  /** A measure, not an element of the page. */
  measure?: boolean;
  tests: string[];
  viewport?: number;
}

const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function readCited(citations: readonly unknown[] | undefined): Cited[] {
  return (Array.isArray(citations) ? citations : []).flatMap((c): Cited[] => {
    if (typeof c === "string") return [{ page: snapshotPageId(c.replace(/:\d+$/, "")), tests: [] }];
    if (!c || typeof c !== "object") return [];
    const { file, tests, viewport, selector } = c as { file?: unknown; tests?: unknown; viewport?: unknown; selector?: unknown };
    return [
      {
        page: typeof file === "string" ? snapshotPageId(file) : undefined,
        tests: strings(tests).map((t) => t.trim()),
        ...(typeof viewport === "number" ? { viewport } : {}),
        ...(isMeasure(selector) ? { measure: true } : {}),
      },
    ];
  });
}

/** One place, however the path to its capture is written. */
const placeOf = (file: string, line: unknown): string => `${snapshotPageId(file) ?? file}:${line}`;

/** Where the criterion that shares this one's fact fails on what this claim clears. */
function contradictions(audit: AuditResult, standard: StandardId, claim: ClearingClaim): { file: string; line: unknown; rival: string }[] {
  const rival = FAILS_WITH[standard]?.[claim.criterion];
  if (!rival) return [];
  const recorded = audit.packAdjudication?.standard === standard ? audit.packAdjudication.criteria.find((c) => c.id === rival && c.status === "NC") : undefined;
  const cleared = new Set([
    ...(claim.hoverOnly ?? []).map((at) => placeOf(at.slice(0, at.lastIndexOf(":")), at.slice(at.lastIndexOf(":") + 1))),
    ...(claim.citations ?? []).flatMap((c) => {
      if (typeof c === "string") return [placeOf(c.replace(/:\d+$/, ""), /:(\d+)$/.exec(c)?.[1])];
      const { file, line, selector } = (c ?? {}) as Anchored & { selector?: unknown };
      return typeof file === "string" && !isMeasure(selector) ? [placeOf(file, line)] : [];
    }),
  ]);
  return [...(recorded?.findings ?? []), ...(claim.failing?.get(rival) ?? [])].flatMap(({ file, line }: Anchored) =>
    typeof file === "string" && cleared.has(placeOf(file, line)) && (claim.page === undefined || snapshotPageId(file) === claim.page)
      ? [{ file, line, rival }]
      : [],
  );
}

/** The tests a verdict declares out of scope, keeping only those that say why. */
export function testsNotApplicable(v: unknown): Record<string, string> {
  const raw = (v as VerdictSupport | null)?.testsNotApplicable;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).flatMap(([test, why]) => (typeof why === "string" && why.trim() ? [[test.trim(), why.trim()] as const] : [])));
}

/** The support fields of a verdict, as a record keeps them: nothing written when there is none. */
export function recordedSupport(v: unknown): VerdictSupport {
  const na = testsNotApplicable(v);
  const complement = (v as VerdictSupport | null)?.complementaryEvidence;
  return {
    ...(Object.keys(na).length ? { testsNotApplicable: na } : {}),
    ...(typeof complement === "string" && complement.trim() ? { complementaryEvidence: complement.trim() } : {}),
  };
}

/** Did a named human say what they observed beyond what was collected? Only they may. */
export function humanlySupported(v: { decidedBy?: unknown; complementaryEvidence?: unknown }): boolean {
  return v.decidedBy === "human" && typeof v.complementaryEvidence === "string" && !!v.complementaryEvidence.trim();
}

export const testsOf = (standard: StandardId, criterion: string): string[] => {
  if (isCore(standard)) return [criterion];
  return Object.keys(getCriterion(loadPack(standard), criterion)?.tests ?? {}).map((n) => `${criterion}.${n}`);
};
export const subjectsOf = (standard: StandardId, criterion: string): string[] =>
  isCore(standard) ? subjectsForSc(criterion) : subjectsForPackCriterion(standard, criterion, getCriterion(loadPack(standard), criterion)?.wcag ?? []);

const needsInteraction = (need: string): boolean => need.split("|").includes(INTERACTION);

/**
 * The evidence as it stands NOW: the audit's own diagnostic held against the disk again.
 *
 * An audit that carries none — one scoped to a diff, or written before it existed — read its
 * captures without qualifying them: those it names, and those a verdict rests on (`touched`), are
 * diagnosed here. `pageInScope` narrows to the pages an adjudication was scoped to.
 */
export function evidenceBase(
  audit: AuditResult,
  root = ".",
  touched: Iterable<string> = [],
  pageInScope: (page: string) => boolean = () => true,
): EvidenceBase {
  const recorded = recheckCollection(audit, root);
  if (recorded) {
    const now = withCapturesOfPages({ ...audit, scope: { ...audit.scope, collection: recorded } });
    return { audit: now, pages: recordedPages(now).filter((e) => pageInScope(e.page) || (e.parent !== undefined && pageInScope(e.parent))) };
  }
  const ids = new Set([...(audit.scope.pagesAudited ?? []), ...touched].filter(pageInScope));
  if (!ids.size) return { audit, pages: [] };
  const built = buildCollection({ ...audit, scope: { ...audit.scope, pagesAudited: undefined } }, root);
  const found = (built?.entries ?? []).filter((e) => ids.has(e.page));
  const known = new Set(found.map((e) => e.page));
  const gone = [...ids]
    .filter((page) => !known.has(page))
    .map((page): CollectionEntry => ({ page, state: INITIAL_STATE, status: "missing", expected: [], present: [], reasons: [{ code: "absent" }] }));
  const pages = [...found, ...gone];
  const now = withCapturesOfPages({ ...audit, scope: { ...audit.scope, collection: { v: 1, status: built?.status ?? "missing", entries: pages } } });
  return { audit: now, pages: now.scope.collection!.entries };
}

/** The captures the recorded diagnostic holds for this audit. A directory it did not read and
 *  nothing declares is a leftover, not its scope; one whose DOM it folded is in scope whatever
 *  page that DOM claims to be. */
export function recordedPages(audit: AuditResult): CollectionEntry[] {
  const declared = new Set((audit.scope.sample?.pages ?? []).map((p) => p.id));
  const folded = audit.scope.pageCoverage ?? {};
  return (audit.scope.collection?.entries ?? []).filter(
    (e) => declared.has(e.page) || folded[e.page] !== undefined || !e.reasons.some((r) => r.code === "not-read"),
  );
}

const sameCause = (a: VerdictRefusal, b: VerdictRefusal): boolean =>
  a.page === b.page && a.state === b.state && a.cause === b.cause && a.artefact === b.artefact && a.detail === b.detail;

/** Nothing on this page can be acted on: no script, no control, no player, and no journey on it. */
function isInert(audit: AuditResult, e: CollectionEntry): boolean {
  const seen = audit.scope.pageSubjects?.[e.page];
  return (
    !!seen &&
    !["contextChange", "controls", "buttons", "temporalMedia", "frames"].some((s) => seen.includes(s)) &&
    !audit.scope.collection?.entries.some((x) => x.parent === e.page && x.state !== INITIAL_STATE)
  );
}

/** A state no step acted on yet: what its journey goes on to do is judged where it does it. */
function isJudgedElsewhere(audit: AuditResult, e: CollectionEntry): boolean {
  const entries = audit.scope.collection?.entries ?? [];
  return (
    e.state !== INITIAL_STATE &&
    !e.interacted &&
    ((e.parent !== undefined && entries.some((x) => x.page === e.parent)) ||
      entries.some((x) => x.interacted && x.state.split("#")[0] === e.state.split("#")[0]))
  );
}

/** What one test needs on one page and state, what of it is missing, and why. The gate below refuses
 *  on it and the test record (src/test-record.ts) states it: one reading of the collection.
 *  `harvested`: the criterion has something to judge there. Where it has nothing, only the search
 *  itself has to hold. */
export function evidenceGaps(
  audit: AuditResult,
  standard: StandardId,
  test: string,
  e: CollectionEntry,
  opts: { harvested: boolean; viewport?: number },
): { required: string[]; missing: string[]; reasons: CollectionAnswer["reasons"]; evidence: string[] } {
  const answer = collectionFor(audit, { standard, test, page: e.page, ...(e.state === INITIAL_STATE ? {} : { state: e.state }), viewport: opts.viewport });
  const criterion = isCore(standard) ? test : test.slice(0, test.lastIndexOf("."));
  const searched = opts.harvested ? undefined : harvestEvidence(standard, criterion);
  // A field its journey never used, here or later, is judged nowhere else.
  const unused = unexercised(standard, criterion, e).length > 0;
  const atRest = !unused && (isInert(audit, e) || isJudgedElsewhere(audit, e));
  const needed = (need: string): boolean => (!searched || searched.includes(need)) && !(atRest && needsInteraction(need));
  const required = answer.required.filter(needed);
  const missing = answer.missing.filter(needed);
  if (answer.sufficient || !missing.length) return { required, missing: [], reasons: [], evidence: answer.evidence };
  const names = new Set(missing.flatMap((m) => m.split("|")));
  const files = new Set([...names].map(fileOf));
  const reasons = answer.reasons.filter((r) => !r.artefact || names.has(r.artefact) || files.has(r.artefact) || r.state !== e.state);
  return {
    required,
    missing,
    reasons: reasons.length ? reasons : missing.map((artefact) => ({ code: "not-collected" as const, artefact, page: e.page, state: e.state })),
    evidence: answer.evidence,
  };
}

/** Why this C or NA cannot stand; empty when it can. THE gate of #242: every entry point calls it. */
export function verdictRefusals(base: EvidenceBase, standard: StandardId, claim: ClearingClaim): VerdictRefusal[] {
  if (humanlySupported(claim)) return [];
  const { audit } = base;
  const { criterion, verdict } = claim;
  const tests = testsOf(standard, criterion);
  const out: VerdictRefusal[] = [];
  const refuse = (of: string[], cause: VerdictRefusalCause, at: Partial<VerdictRefusal> = {}): void => {
    const r: VerdictRefusal = { criterion, verdict, tests: of, ...at, cause };
    const seen = out.find((x) => sameCause(x, r));
    if (seen) seen.tests = [...new Set([...seen.tests, ...of])];
    else out.push(r);
  };
  const cited = readCited(claim.citations);
  const exempt = testsNotApplicable(claim);
  const entries = audit.scope.collection?.entries ?? [];
  const at = (page: string | undefined): CollectionEntry | undefined => (page === undefined ? undefined : entries.find((e) => e.page === page));

  // AN ERROR THAT NAMES NO FIELD, shown as one was left, is for whoever judges: neither passed nor without
  // subject in the meantime, and no non-conformity either.
  for (const e of claim.page === undefined ? base.pages : base.pages.filter((x) => x.page === claim.page || x.parent === claim.page))
    for (const { left, text } of unattributed(standard, criterion, verdict, e))
      refuse(tests, "far-error", { page: e.page, state: e.state, detail: `${left} : « ${text} »` });

  if (claim.engine) {
    // No capture at all: the engine read the sources, and answers for them as it always did. What is said
    // to be missing from the whole site was not looked for on a page it declares and nobody captured.
    if (!claim.siteWide && !base.pages.some((e) => e.status !== "missing")) return out;
    const read = verdict === "NA" ? harvestEvidence(standard, criterion) : (requiredEvidence(standard, criterion) ?? ["dom.html"]);
    const files = new Set(read.flatMap((need) => need.split("|")).filter((x) => x !== INTERACTION));
    // A page answers for its states and its other captures too: their findings are on its row (src/pages.ts).
    const scope =
      claim.page === undefined
        ? base.pages
        : [at(claim.page) ?? blank(claim.page), ...base.pages.filter((e) => e.parent === claim.page && e.page !== claim.page)];
    for (const e of scope) {
      const whole = e.reasons.filter((r) => !r.artefact && r.code !== "no-manifest" && !(r.code === "not-read" && audit.scope.pageCoverage?.[e.page]));
      const dom = e.reasons.filter((r) => r.artefact === "dom.html");
      const beside = e.reasons.filter((r) => r.artefact && DAMAGED.has(r.code) && [...files].some((x) => r.artefact === x || r.artefact === fileOf(x)));
      const told = dom.length
        ? dom
        : whole.length
          ? whole
          : !e.present.includes("dom.html")
            ? [{ code: "not-collected" as const, artefact: "dom.html" }]
            : beside;
      for (const { code, artefact, detail } of told)
        refuse(tests, code, { page: e.page, state: e.state, ...(artefact ? { artefact } : {}), ...(detail ? { detail } : {}) });
    }
    return out;
  }

  for (const { file, line, rival } of contradictions(audit, standard, claim)) {
    const page = snapshotPageId(file);
    refuse(tests, "contradicted", { ...(page ? { page, state: at(page)?.state ?? INITIAL_STATE } : {}), detail: `${rival}, ${file}:${line}` });
  }

  // EVERY TEST IS ACCOUNTED FOR. With a single test, a citation can only be about that one.
  const citedFor = (test: string): Cited[] => cited.filter((c) => (c.tests.length ? c.tests.includes(test) : tests.length === 1));
  if (verdict === "C") {
    const unknown = [...new Set([...cited.flatMap((c) => c.tests), ...Object.keys(exempt)])].filter((t) => !tests.includes(t));
    if (unknown.length) refuse(unknown, "unknown-test");
    const open = tests.filter((t) => !exempt[t] && !citedFor(t).length);
    // A C whose every test has no subject is an NA under another name.
    if (open.length) refuse(open, "test-unaccounted");
    else if (tests.every((t) => exempt[t])) refuse(tests, "test-unaccounted", { detail: "every test is declared not applicable" });
  }

  const harvested = new Set([...(claim.harvested ?? []), ...cited.flatMap((c) => (c.measure ? [] : (c.page ?? [])))]);
  const searched = harvestEvidence(standard, criterion);

  // NO PAGE WAS CAPTURED: the sources are the DOM, and nothing of what a browser would add.
  if (!base.pages.length && (claim.page === undefined || !entries.length)) {
    const seen = audit.scope.subjectsSeen;
    if (verdict === "NA" && seen && subjectsAbsent(subjectsOf(standard, criterion), new Set(seen))) return out;
    for (const test of tests) {
      const needs = verdict === "NA" && !cited.length ? searched : (requiredEvidence(standard, test) ?? []);
      for (const artefact of needs) if (artefact !== "dom.html") refuse([test], "source-only", { artefact });
    }
    return out;
  }

  const inert = (e: CollectionEntry): boolean => isInert(audit, e);
  const judgedElsewhere = (e: CollectionEntry): boolean => isJudgedElsewhere(audit, e);
  const ask = (test: string, e: CollectionEntry, viewport?: number): void => {
    for (const { code, artefact, detail, page, state } of evidenceGaps(audit, standard, test, e, { harvested: harvested.has(e.page), viewport }).reasons)
      refuse([test], code, { page: page ?? e.page, state: state ?? e.state, ...(artefact ? { artefact } : {}), ...(detail ? { detail } : {}) });
  };

  // EVERY PAGE AND STATE IN SCOPE. A declared state nobody reached is asked of the page it belongs
  // to, where it holds back the tests that need it and no other. An NA is asked for it too: what
  // such a state holds is precisely what nobody knows.
  const scope = claim.page === undefined ? base.pages : [at(claim.page) ?? blank(claim.page)];
  // …and the document of every one of them is asked for whatever the test needs: a C says something
  // of a declared state too, and nobody has seen that one (the engine's own C is refused there).
  // Said of ONE page, a verdict still answers for the states of that page, captured or not: the
  // evidence missing from one of them is missing whether the page is asked alone or with the run.
  const asked = new Set(scope.filter((e) => claim.page !== undefined || verdict === "NA" || e.status !== "missing" || !at(e.parent)));
  for (const e of base.pages)
    if (e.parent !== undefined && at(e.parent) && (claim.page === undefined ? e.status === "missing" : e.parent === claim.page)) asked.add(e);
  for (const c of cited) {
    const e = at(c.page);
    if (e && claim.page === undefined) asked.add(e);
  }
  for (const test of tests) for (const e of asked) ask(test, e);

  for (const test of tests) {
    const own = citedFor(test);
    // THE VIEWPORT A CITATION CLAIMS is the one its evidence was taken at.
    for (const c of own) {
      const e = at(c.page);
      if (e && c.viewport !== undefined) ask(test, e, c.viewport);
    }
    // A TEST ABOUT AN INTERACTION CITES WHAT THE INTERACTION SHOWED, not the page before it.
    const need = requiredEvidence(standard, test)?.find(needsInteraction);
    if (verdict !== "C" || exempt[test] || !own.length || !need) continue;
    const captures = own.flatMap((c) => at(c.page) ?? []);
    // A probe that acts on the page itself is such a capture too, where the test accepts one.
    // So is a state an action left for another page: what it did is recorded there, with its control.
    const acted = (e: CollectionEntry): boolean =>
      !!e.interacted ||
      (asksEachField(standard, criterion) && e.present.includes(ACTED)) ||
      need.split("|").some((x) => x !== INTERACTION && e.present.includes(x));
    // A PLACE WHERE NOTHING CAN BE ACTED ON IS EXEMPT FOR ITSELF. Cited alone, it answers for the
    // criterion only where no other place holds the subject; cited beside others, it says nothing.
    const active = captures.filter((e) => !inert(e));
    const places = active.length || !captures.length ? active : [...asked].filter((e) => harvested.has(e.page) && !inert(e));
    if ((captures.length && !places.length) || (claim.page !== undefined && judgedElsewhere([...asked][0]!))) continue;
    const at0 = places[0] ? { page: places[0].page, state: places[0].state } : {};
    const event = eventOf(standard, test);
    if (!places.some(acted)) refuse([test], "state-at-rest", { artefact: INTERACTION, ...at0 });
    else if (event && !places.some((e) => e.present.some((x) => x.startsWith(event)))) refuse([test], "unobserved", { artefact: event, ...at0 });
  }
  return out;
}

export const blank = (page: string): CollectionEntry => ({ page, state: INITIAL_STATE, status: "missing", expected: [], present: [], reasons: [] });

/** Why the engine's own C on this criterion cannot stand, from the diagnostic the audit carries.
 *  None without one: an audit that never qualified its captures is read as it always was. */
export function engineRefusals(audit: AuditResult, standard: StandardId): (criterion: string, inapplicable: boolean, page?: string) => VerdictRefusal[] {
  if (!audit.scope.collection) return () => [];
  const now = withCapturesOfPages(audit);
  const base: EvidenceBase = { audit: now, pages: recordedPages(now) };
  return (criterion, inapplicable, page) => verdictRefusals(base, standard, { criterion, verdict: inapplicable ? "NA" : "C", page, engine: true });
}

/** A core criterion as the engine derived it, before its evidence was asked for. */
export function engineVerdict(c: CriterionResult): CriterionResult {
  if (!c.withheld || c.status !== "manual" || isAdjudicated(c.decidedBy)) return c;
  const { withheld, refusals: _refusals, justification: _justification, ...rest } = c;
  return { ...rest, ...withheld, status: "C" };
}

/** The same criterion, its C set aside when the evidence does not support it. */
export function withheldVerdict(c: CriterionResult, refusals: VerdictRefusal[]): CriterionResult {
  if (!refusals.length) return c;
  const { inapplicable, justification, decidedBy, ...rest } = c;
  return {
    ...rest,
    status: "manual",
    justification: `The engine found nothing against it, but the collected evidence does not support a conformity: ${refusalsText(refusals, "en")}`,
    refusals,
    withheld: { ...(inapplicable ? { inapplicable } : {}), ...(justification ? { justification } : {}), ...(decidedBy ? { decidedBy } : {}) },
  };
}

/** Put every engine verdict of the core grid back as it was derived. */
export function restoreClosures(audit: AuditResult): void {
  const back = new Set<string>();
  audit.criteria = audit.criteria.map((c) => {
    const raw = engineVerdict(c);
    if (raw !== c) back.add(c.id);
    return raw;
  });
  if (!back.size) return;
  audit.residualRisks = audit.residualRisks.filter((r) => !back.has(r.criteriaId));
  recomputeTallies(audit);
}

/** Hold the engine's C in the core grid to the diagnostic the audit carries NOW. A standard's own
 *  grid is derived on demand and asks for itself (src/standards/derive.ts). */
export function withholdClosures(audit: AuditResult): void {
  restoreClosures(audit);
  const refused = engineRefusals(audit, CORE);
  let moved = false;
  audit.criteria = audit.criteria.map((c) => {
    if (c.status !== "C" || isAdjudicated(c.decidedBy)) return c;
    const held = withheldVerdict(c, refused(c.id, c.inapplicable === true));
    if (held === c) return c;
    moved = true;
    audit.residualRisks.push({ criteriaId: c.id, reason: held.justification!, automatability: automatability(c.id) ?? "judgment" });
    return held;
  });
  if (moved) recomputeTallies(audit);
}

/** Every verdict an audit RECORDS as clearing that its evidence does not support, by criterion:
 *  what the trial and `check` refuse. The engine's own verdicts are recomputed, not recorded. */
export function unsupportedVerdicts(audit: AuditResult, standard: StandardId, root = "."): Map<string, VerdictRefusal[]> {
  const out = new Map<string, VerdictRefusal[]>();
  for (const { criterion, refusals } of unsupportedClaims(audit, standard, root)) out.set(criterion, [...(out.get(criterion) ?? []), ...refusals]);
  return out;
}

/** The same, claim by claim: the run's own, and each page's. */
export function unsupportedClaims(audit: AuditResult, standard: StandardId, root = "."): { criterion: string; page?: string; refusals: VerdictRefusal[] }[] {
  type Recorded = VerdictSupport & {
    id: string;
    status?: string;
    citations?: unknown[];
    decidedBy?: string;
    pages?: Record<string, VerdictSupport & { status?: string; citations?: unknown[]; decidedBy?: string }>;
  };
  const records: Recorded[] = isCore(standard) ? audit.criteria : audit.packAdjudication?.standard === standard ? audit.packAdjudication.criteria : [];
  const ruled = records.filter((c) => c.decidedBy === "agent" || c.decidedBy === "human");
  const touched = ruled.flatMap((c) => [c, ...Object.values(c.pages ?? {})]).flatMap((c) => readCited(c.citations).flatMap((x) => x.page ?? []));
  const base = evidenceBase(audit, root, touched);
  return ruled.flatMap((c) => {
    const claim = (r: VerdictSupport & { status?: string; citations?: unknown[]; decidedBy?: string }, page?: string): VerdictRefusal[] => {
      if (r.status !== "C" && r.status !== "NA") return [];
      // The WCAG core folds an NA to C, and only an NA lands there with nothing cited.
      const verdict = isCore(standard) && !r.citations?.length ? "NA" : r.status;
      return verdictRefusals(base, standard, {
        ...recordedSupport(r),
        criterion: c.id,
        verdict,
        page,
        citations: r.citations,
        decidedBy: r.decidedBy ?? c.decidedBy,
      });
    };
    return [
      { criterion: c.id, refusals: claim(c) },
      ...Object.entries(c.pages ?? {}).map(([page, p]) => ({ criterion: c.id, page, refusals: claim(p, page) })),
    ].filter((x) => x.refusals.length > 0);
  });
}

// ---- in words ---------------------------------------------------------------------------------

const L = {
  fr: {
    tests: (ids: string[]) => `test${ids.length > 1 ? "s" : ""} ${ids.join(", ")}`,
    page: "page",
    state: "état",
    sep: " : ",
    more: (n: number) => `+${n} autre(s) motif(s)`,
    cause: {
      "test-unaccounted": "non couvert : aucune citation ne le nomme et aucun motif de non-applicabilité n'est donné",
      "unknown-test": "n'est pas un test de ce critère",
      "state-at-rest": "seule la page au repos est citée, or ce test porte sur une interaction",
      "far-error":
        "une erreur affichée quand on quitte un champ n'en nomme aucun et n'est liée à aucun : seul un auditeur qui dit ce qu'il a constaté peut lever ce doute",
      unobserved: "ce que ce test juge n'a jamais été observé dans les captures citées",
      contradicted: "un autre critère est non conforme sur ce même élément",
      "source-only": "exige une page rendue, et cet audit n'en a lu aucune",
      refuted: "retirée à la contre-expertise",
      untried: "jamais mise à l'épreuve par la contre-expertise",
      "evidence-changed": "rendue sur des preuves que cette page ne montre plus",
    },
  },
  en: {
    tests: (ids: string[]) => `test${ids.length > 1 ? "s" : ""} ${ids.join(", ")}`,
    page: "page",
    state: "state",
    sep: ": ",
    more: (n: number) => `+${n} more reason(s)`,
    cause: {
      "test-unaccounted": "not accounted for: no citation names it, and no reason says it does not apply",
      "unknown-test": "not a test of this criterion",
      "state-at-rest": "only the page at rest is cited, and this test is about an interaction",
      "far-error": "an error shown as a field was left names no field and is tied to none: only an auditor who says what they observed can clear it",
      unobserved: "what this test judges was never observed in the captures cited",
      contradicted: "another criterion is non-conforming on this very element",
      "source-only": "needs a rendered page, and this audit read none",
      refuted: "withdrawn on review",
      untried: "never tried on review",
      "evidence-changed": "ruled on evidence this page no longer shows",
    },
  },
} as const;

/** A cause in words. */
export function causeLabel(cause: VerdictRefusalCause, lang: Lang): string {
  const own: Partial<Record<VerdictRefusalCause, string>> = L[lang].cause;
  return own[cause] ?? collectionReasonLabel(cause as Parameters<typeof collectionReasonLabel>[0], lang);
}

/** One refusal in words: `test 4.12.1, page ventes, state modale#1: timed out — interaction (…)`. */
export function refusalText(r: VerdictRefusal, lang: Lang): string {
  const s = L[lang];
  const why = causeLabel(r.cause, lang);
  const where = [
    r.tests.length ? s.tests(r.tests) : "",
    r.page ? `${s.page} ${r.page}` : "",
    r.state && r.state !== INITIAL_STATE ? `${s.state} ${r.state}` : "",
  ].filter(Boolean);
  return `${where.join(", ")}${s.sep}${why}${r.artefact ? ` — ${r.artefact}` : ""}${r.detail ? ` (${r.detail})` : ""}`;
}

/** Several, bounded: the data carries them all. */
export function refusalsText(list: readonly VerdictRefusal[], lang: Lang, max = 4): string {
  const shown = list.slice(0, max).map((r) => refusalText(r, lang));
  return [...shown, ...(list.length > max ? [L[lang].more(list.length - max)] : [])].join(" ; ");
}
