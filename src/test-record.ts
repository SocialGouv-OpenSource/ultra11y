// THE TEST RECORD — which tests were really carried out, where, and on what evidence. (#276)
//
// `src/coverage-matrix.ts` says through what a criterion CAN be reached. This says what happened:
// one row per test of the standard, per page and per state the scope declares, the ones nobody
// captured included. It is a projection, derived on demand from what the audit already holds:
//
//   the collection diagnostic  what each test needs on that page and state, what is missing, why
//                              (`evidenceGaps`, the reading the gate of #242 refuses on);
//   the page coverage          which rules and probes ran there (src/coverage.ts);
//   the recorded rulings       held against the same gate (`verdictRefusals`);
//   `finalVerdicts`            the status every document states.
//
// Nothing here is stored in the audit, decides a criterion, or is a rate. FOUR DIMENSIONS STAY
// APART, in the data and in every document:
//
//   execution       was the test carried out, whole, here?
//   firstVerdict    what was proposed before any refusal or withdrawal;
//   secondReading   what an independent judge made of it (#278), « not done » without one;
//   verdict         the criterion's status on that page and state, as the grids publish it.
//
// WHAT COUNTS AS EXECUTED. The evidence the test needs is there, whole, AND something settled the
// test on it: the engine where its silence or its search is conclusive, or a ruling that accounts
// for this very test. A probe cut short, a criterion handed to a model, a citation that resolves are
// none of these. A test with no subject, searched for on whole evidence, IS executed: an NA with its
// reason is not a test left out.
import { subjectsAbsent } from "./adjudicate-subjects.js";
import { findingId } from "./baseline.js";
import { INITIAL_STATE, INTERACTION, fileOf, journeyState } from "./collection.js";
import { ruleRanOn } from "./coverage.js";
import { type EvidenceSource, coverageMatrix } from "./coverage-matrix.js";
import { attributePages, derivePages, pageView, pagesOf, shownStatus } from "./pages.js";
import { PAGES_DIR, snapshotPageId } from "./snapshot.js";
import { ruleTier } from "./standards/coverage.js";
import { testsFailedBy, testsInDoubt } from "./standards/derive.js";
import { type FinalVerdict, type StandardId, finalVerdicts, getCriterion, isCore, loadPack } from "./standards/index.js";
import { docSignalRuleIds } from "./standards/registry.js";
import type {
  AuditResult,
  CollectionEntry,
  CollectionStatus,
  CriterionCitation,
  DecidedBy,
  EarlierVerdict,
  Finding,
  JudgeDecision,
  PageCoverage,
  PageResult,
  SecondReading,
  SecondReadingEntry,
  Status,
  VerdictRefusal,
  VerdictRefusalCause,
  VerdictSupport,
} from "./types.js";
import { isValidated } from "./human-overlay.js";
import { VERSION, isAdjudicated } from "./types.js";
import { blank, evidenceGaps, humanlySupported, recordedPages, recordedSupport, subjectsOf, testsOf, verdictRefusals } from "./verdict-support.js";
import { getSC } from "./wcag.js";

export const EXECUTION_STATUSES = ["executed", "partial", "not-executed", "error"] as const;
/** `executed`: carried out on whole evidence, and settled. `partial`: something was done and the
 *  test is not settled, or part of its evidence is missing. `not-executed`: nothing was done.
 *  `error`: an instrument or a capture failed, and the test has to be run again. */
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

/** Who acted on a test: the rules on the markup and the captures, a live browser (axe-core, the
 *  probes), a model, a named auditor. */
export type TestMethod = "engine" | "browser" | "ai" | "human";

export type CellReasonCode =
  | VerdictRefusalCause
  | "undiagnosed" // the audit carries no collection diagnostic for this page
  | "not-judged" // nothing settled the test: the evidence is there, or only mechanical checks ran
  | "nc-open" // a non-conformity is established, and the other elements were not judged
  | "nc-unplaced" // a failure of the criterion is under this test or a sibling: nothing says which
  | "abstained"; // whoever examined the criterion declined to rule; `detail` says why

export interface CellReason {
  code: CellReasonCode;
  /** The evidence concerned, and the file it is read from when there is one. */
  artefact?: string;
  file?: string;
  detail?: string;
  /** Where it is missing from, when that is another page or state than the cell's own. */
  page?: string;
  state?: string;
}

export interface CellVerdict {
  status: Status;
  /** Absent on a verdict nobody is on record for. */
  by?: DecidedBy;
}

/** The verdict every document prints. `by` still says who proposed it. */
export interface PublishedVerdict extends CellVerdict {
  /** A named auditor answers for it (src/human-overlay.ts). */
  validated?: true;
  justification?: string;
}

/** What the second reading (src/second-reading.ts) made of it. `not-done`: nobody read it again, or
 *  the status changed since. `not-judged`: it was expected, and no usable answer came. `undecided`:
 *  it was examined and not settled, or what the judge proposed could not stand. */
export interface CellReading {
  status: "not-done" | "not-judged" | JudgeDecision["decision"];
  reason?: string;
}

/** One test, on one page, in one state. */
export interface TestCell {
  /** `rgaa:10.11.1@contact:initial`, `rgaa:10.11.1@form#2` for the second step of the journey
   *  `form`, `rgaa:10.11.1@sources` when no page was captured. It names the test and the state
   *  and nothing that was found: the same cell keeps it from one run to the next. */
  id: string;
  criterion: string;
  test: string;
  /** The capture's page id. Absent for the sources. */
  page?: string;
  /** `initial`, `<journey>#<step>` or `sources`. */
  state: string;
  execution: ExecutionStatus;
  methods: TestMethod[];
  /** Was the criterion's subject found there? `unknown` when its absence cannot be read. */
  subject: "present" | "absent" | "unknown";
  evidence: {
    required: string[];
    available: string[];
    missing: string[];
    /** The files behind `available`. */
    files: string[];
    /** The identity of the captures the cell rests on (`scope.collection`'s `evidence`). */
    captures: string[];
  };
  /** Why it is not executed whole. Empty when it is, but for two: an auditor who ruled beyond what
   *  was collected (what is missing stays said), and a test settled here whose page stays open for
   *  want of another of its states. */
  reasons: CellReason[];
  /** The occurrences that fail THIS test here, by finding id. */
  occurrences: string[];
  firstVerdict: CellVerdict;
  secondReading: CellReading;
  /** The status of the CRITERION on this page and state: a non-conformity may come from a sibling
   *  test, which `occurrences` tells apart. */
  verdict: PublishedVerdict;
}

/** Counts over the four statuses. `total` is the denominator: everything expected. */
export interface ExecutionCounts {
  executed: number;
  partial: number;
  notExecuted: number;
  error: number;
  total: number;
}

export interface CriterionRecord {
  id: string;
  execution: ExecutionStatus;
  /** Its cells: tests × pages and states. */
  cells: ExecutionCounts;
  methods: TestMethod[];
  /** What the engine's tables say can reach it (src/coverage-matrix.ts): a capability, not a fact. */
  reachableBy: EvidenceSource[];
  firstVerdict: CellVerdict;
  secondReading: CellReading;
  /** The run-wide status, the one the criteria grid states. */
  verdict: PublishedVerdict;
  occurrences: number;
  /** A non-conformity is established and some of its tests are not executed whole. */
  ncOpen?: true;
}

export interface StateRecord {
  page?: string;
  state: string;
  /** For a journey state: the page it is a state of. */
  parent?: string;
  url?: string;
  /** The status of its capture; absent for the sources and where the audit did not diagnose it. */
  collection?: CollectionStatus;
  evidence?: string;
  /** Where its evidence is. */
  dir?: string;
  cells: ExecutionCounts;
}

export interface TestRecordSummary {
  criteria: ExecutionCounts;
  tests: ExecutionCounts;
  /** Tests × pages and states: what every other count here is made of. */
  cells: ExecutionCounts;
  /** Executed cells whose criterion has no subject there. */
  withoutSubject: number;
  states: { expected: number; captured: number };
  /** Over the criteria of the standard. `decided` + `open` = the total. */
  firstVerdicts: Record<Status, number>;
  /** `done`: the criteria a judge answered for, whatever the answer. It says nothing of conformity. */
  secondReading: { done: number; total: number; confirmed: number; revised: number; undecided: number; notJudged: number; added: number };
  verdicts: Record<Status, number>;
}

/** What the second reading changed, left open or never answered: the first draft beside the result. */
export interface ReadingChange {
  criterion: string;
  outcome: Exclude<SecondReadingEntry["outcome"], "confirmed">;
  first: CellVerdict;
  /** The status the reading left. */
  result: Status;
  /** Findings of the first draft the judge withdrew or corrected. */
  contested: number;
  added: number;
  kept?: SecondReadingEntry["kept"];
  reason?: string;
}

/** The second reading of the whole run. */
export interface ReadingRecord extends Pick<SecondReading, "manifest" | "status" | "judge" | "scope" | "criteria" | "cells" | "findings" | "issues"> {
  changes: ReadingChange[];
  /** The criteria ruled again since: what was read is not what is published. */
  outdated: string[];
}

export interface TestRecord {
  v: 1;
  kind: "test-record";
  standard: StandardId;
  version: string;
  date: string;
  summary: TestRecordSummary;
  /** Absent when nobody read the first draft again, and from a page's own record. */
  reading?: ReadingRecord;
  criteria: CriterionRecord[];
  states: StateRecord[];
  cells: TestCell[];
}

/** Executed, and there was nothing to judge: searched for on whole evidence, and not found. */
export const isWithoutSubject = (c: TestCell): boolean =>
  c.execution === "executed" && (c.verdict.status === "NA" || (c.verdict.status === "manual" && c.firstVerdict.status === "NA"));

export const SOURCES_STATE = "sources";
const NOT_READ: CellReading = { status: "not-done" };

/** The part of a cell id after `@`: its page and state. */
export const placeIdOf = (cell: string): string => cell.slice(cell.indexOf("@") + 1);

/** The references that name one cell, its own id first: `rgaa:11.1.1@contact:initial`, `rgaa:11.1.1@*`,
 *  `rgaa:11.1.*@contact:initial`, `rgaa:11.1.*@*`. */
export function refsOf(cell: string): string[] {
  const place = placeIdOf(cell);
  const test = cell.slice(0, cell.indexOf("@"));
  const all = `${test.slice(0, test.lastIndexOf("."))}.*`;
  return [cell, `${test}@*`, `${all}@${place}`, `${all}@*`];
}

/** Which of these name a cell, read off an index: a judge may spell out every cell of a large run. */
export function namingCell<T extends { cells: readonly string[] }>(decisions: readonly T[]): (cell: string) => T[] {
  const by = new Map<string, Set<T>>();
  for (const d of decisions) for (const ref of d.cells) by.set(ref, (by.get(ref) ?? new Set()).add(d));
  return (cell) => [...new Set(refsOf(cell).flatMap((ref) => [...(by.get(ref) ?? [])]))];
}

/** The second reading of one criterion, ready to be asked cell by cell. */
interface Reading {
  entry: SecondReadingEntry;
  places: ReadonlySet<string>;
  /** It still speaks of the published status. */
  current: boolean;
  naming: (cell: string) => JudgeDecision[];
}

function readingsOf(audit: AuditResult, standard: StandardId, published: ReadonlyMap<string, Status>): Map<string, Reading> {
  const r = audit.secondReading?.standard === standard ? audit.secondReading : undefined;
  const places = new Set(r?.places);
  return new Map(
    (r?.entries ?? []).map((entry) => [
      entry.criterion,
      { entry, places, current: entry.result === published.get(entry.criterion), naming: namingCell(entry.decisions) },
    ]),
  );
}

const because = (status: CellReading["status"], reason: string | undefined): CellReading => ({ status, ...(reason ? { reason } : {}) });

/** A criterion's answer as one status, and why. */
function readingStatus(entry: SecondReadingEntry): CellReading {
  if (entry.outcome === "not-judged") return because("not-judged", entry.issues?.join(" ; "));
  return because(entry.outcome, [...new Set(entry.decisions.map((d) => d.reason))].join(" "));
}

/** The same for one cell. */
function cellReading(read: Reading | undefined, place: string, cell: string): CellReading {
  if (!read?.current || !read.places.has(place)) return NOT_READ;
  const { entry } = read;
  if (entry.outcome === "not-judged") return readingStatus(entry);
  const d = read.naming(cell)[0];
  if (!d) return NOT_READ;
  // What the judge proposed and the evidence, the engine or a human kept from standing is not settled.
  const held = entry.outcome === "undecided" && (entry.kept !== undefined || entry.refusals !== undefined);
  return because(d.decision === "revised" && held ? "undecided" : d.decision, d.reason);
}

/** What the first draft stated of a criterion, or of it in one place, when the audit kept it. */
function draftVerdict(
  audit: AuditResult,
  standard: StandardId,
  criterion: string,
  at: { place: string; page?: string } | undefined,
  read: Reading | undefined,
): CellVerdict | undefined {
  const first = read?.entry.first;
  if (first && (!at || read!.places.has(at.place)))
    return (
      (at && (first.placesProposed?.[at.place] ?? first.places?.[at.place])) ??
      (at ? undefined : first.proposed) ?? { status: first.status, ...(first.by ? { by: first.by } : {}) }
    );
  const draft = recordedRuling(audit, standard, criterion)?.earlier?.[0];
  if (!draft) return undefined;
  const here = at?.page !== undefined ? draft.pages?.[at.page] : undefined;
  const by = here?.decidedBy ?? draft.decidedBy;
  return { status: here?.status ?? draft.status, ...(by ? { by } : {}) };
}

/** The evidence is there and cannot be used, or the instrument stopped: to be run again. Every
 *  other reason says nobody produced it. */
const FAILURES: ReadonlySet<CellReasonCode> = new Set(["absent", "empty", "corrupt", "mismatch", "stale", "changed", "timeout"]);
/** What a ruling counts as. What the engine and the browser did is read off their own coverage. */
const METHOD_OF: Partial<Record<DecidedBy, TestMethod>> = { agent: "ai", human: "human" };
const METHOD_ORDER: TestMethod[] = ["engine", "browser", "ai", "human"];
const ordered = (m: Iterable<TestMethod>): TestMethod[] => METHOD_ORDER.filter((x) => new Set(m).has(x));

export function countExecutions(statuses: readonly ExecutionStatus[]): ExecutionCounts {
  const n = (s: ExecutionStatus): number => statuses.filter((x) => x === s).length;
  return { executed: n("executed"), partial: n("partial"), notExecuted: n("not-executed"), error: n("error"), total: statuses.length };
}

/** Several cells as one status. Whole only when every one is; the counts beside it say the rest. */
export function aggregateExecution(c: ExecutionCounts): ExecutionStatus {
  if (c.total > 0 && c.executed === c.total) return "executed";
  return c.executed + c.partial > 0 ? "partial" : c.error > 0 ? "error" : "not-executed";
}

// ---- one state --------------------------------------------------------------------------------

/** A ruling as it was recorded, with what it carries to be held against the evidence. */
type Ruling = VerdictSupport & {
  status: Status;
  refusals?: VerdictRefusal[];
  findings?: Finding[];
  citations?: CriterionCitation[];
  decidedBy?: DecidedBy;
  justification?: string;
};

/** One page and state to answer for. */
interface Locus {
  entry: CollectionEntry;
  diagnosed: boolean;
  /** A capture was read there. */
  captured: boolean;
  sources: boolean;
  key: string;
  verdicts: Map<string, FinalVerdict>;
  /** Who ruled on this page, by criterion: an NC ruled elsewhere is not one. */
  ruled: Set<string>;
  coverage?: PageCoverage;
  /** The harvest subjects found there; undefined when nothing recorded them. */
  seen?: ReadonlySet<string>;
}

const recordedRuling = (
  audit: AuditResult,
  standard: StandardId,
  id: string,
): (Ruling & { pages?: Record<string, Ruling>; earlier?: EarlierVerdict[] }) | undefined =>
  isCore(standard)
    ? audit.criteria.find((c) => c.id === id && isAdjudicated(c.decidedBy))
    : audit.packAdjudication?.standard === standard
      ? audit.packAdjudication.criteria.find((c) => c.id === id)
      : undefined;

/** The pages and states of the record. `only`: one page, with the states that are its own. */
function lociOf(audit: AuditResult, standard: StandardId, only?: Pick<PageResult, "id" | "states">): Locus[] {
  const scopes = new Map(pagesOf(audit).map((p) => [p.id, p]));
  const diagnosed = audit.scope.collection ? recordedPages(audit) : [];
  const known = new Set(diagnosed.map((e) => e.page));
  // Every page of the grid has its rows, diagnosed or not.
  const undiagnosed = [...scopes.values()]
    .filter((p) => !known.has(p.id))
    .map(
      (p): CollectionEntry => ({
        ...blank(p.id),
        state: p.journey ? journeyState(p.journey.name, p.journey.step) : INITIAL_STATE,
        url: p.url,
        ...(p.parent ? { parent: p.parent } : {}),
      }),
    );
  const mine = only && new Set([only.id, ...(only.states ?? [])]);
  const entries = [...diagnosed, ...undiagnosed].filter((e) => !mine || mine.has(e.page) || e.parent === only!.id);

  // A journey state is named by its step: its capture id changes with the action that reached it.
  // A second directory claiming the same step (an earlier replay's) keeps its own id beside it.
  const claims = new Map<string, CollectionEntry[]>();
  for (const e of entries) if (e.state !== INITIAL_STATE) claims.set(e.state, [...(claims.get(e.state) ?? []), e]);
  const keyOf = (e: CollectionEntry): string => {
    if (e.state === INITIAL_STATE) return `${e.page}:${INITIAL_STATE}`;
    const same = claims.get(e.state)!;
    const owner = same.find((x) => !x.reasons.some((r) => r.code === "stale" && !r.artefact)) ?? same[0];
    return e === owner ? e.state : `${e.state}:${e.page}`;
  };

  const loci = entries.map((entry): Locus => {
    const scope = scopes.get(entry.page);
    const basis = scope?.basis;
    // EACH STATE ANSWERS FOR ITSELF: a page's sheet folds its states into its own row, which is
    // exactly what this record must not lose.
    const { parent: _parent, kind: _kind, ...alone } = scope ?? { parent: undefined, kind: undefined };
    const page = scope ? derivePages(audit, [alone as typeof scope])[0]! : undefined;
    const view = page && pageView(audit, page);
    const seen = audit.scope.pageSubjects?.[entry.page];
    return {
      entry,
      diagnosed: known.has(entry.page),
      captured: basis === undefined ? entry.status !== "missing" : basis === "snapshot" || basis === "loading",
      sources: false,
      key: keyOf(entry),
      verdicts: new Map(view ? finalVerdicts(view, standard, entry.page, { alone: true }).map((v) => [v.id, v]) : []),
      ruled: new Set(
        isCore(standard)
          ? (page?.criteria ?? []).filter((c) => isAdjudicated(c.decidedBy)).map((c) => c.id)
          : view?.packAdjudication?.standard === standard
            ? view.packAdjudication.criteria.map((c) => c.id)
            : [],
      ),
      ...(scope?.coverage ? { coverage: scope.coverage } : {}),
      ...(seen ? { seen: new Set(seen) } : {}),
    };
  });
  // NO PAGE WAS CAPTURED: what was audited is the sources, and they get their row beside the pages
  // the scope declares and nobody saw.
  if (only || loci.some((l) => l.captured)) return loci;
  const verdicts = finalVerdicts(audit, standard);
  return [
    {
      entry: { ...blank(""), state: SOURCES_STATE },
      diagnosed: true,
      captured: false,
      sources: true,
      key: SOURCES_STATE,
      verdicts: new Map(verdicts.map((v) => [v.id, v])),
      ruled: new Set(verdicts.filter((v) => recordedRuling(audit, standard, v.id)).map((v) => v.id)),
      ...(audit.scope.files > 0 ? { coverage: { dom: true } } : {}),
      ...(audit.scope.subjectsSeen ? { seen: new Set(audit.scope.subjectsSeen) } : {}),
    },
    ...loci,
  ];
}

/** What was proposed before a refusal, a withdrawal or a missing confirmation left it open. */
function firstVerdict(audit: AuditResult, standard: StandardId, v: FinalVerdict | undefined, id: string, page?: string): CellVerdict {
  const withdrawn = (audit.withdrawn ?? []).some(
    ({ finding: f, siteWide }) =>
      f.criteriaId === id && !f.advisory && (page === undefined || siteWide !== undefined || (f.page ?? snapshotPageId(f.file)) === page),
  );
  if (withdrawn) return { status: "NC", by: "agent" };
  if (!v) return { status: "manual" };
  const final = published(v);
  if (final.status !== "manual") return final;
  if (v.provisional) return { status: "NA", by: "engine" };
  const refusals = v.refusals ?? [];
  const refused = refusals.find((r) => r.page === undefined || r.page === page) ?? refusals[0];
  if (!refused) return final;
  const by = recordedRuling(audit, standard, id)?.refusals?.length ? v.decidedBy : "engine";
  return { status: refused.verdict, ...(by ? { by } : {}) };
}

/** A verdict as the grids show it. One nobody signed is the engine's, unless it is open. */
function published(v: FinalVerdict): CellVerdict {
  const status = shownStatus(v);
  const by = v.decidedBy ?? (status === "manual" ? undefined : "engine");
  return { status, ...(by ? { by } : {}) };
}

const withReason = (v: FinalVerdict | undefined): TestCell["verdict"] =>
  v
    ? { ...published(v), ...(isValidated(v.human) ? { validated: true as const } : {}), ...(v.justification ? { justification: v.justification } : {}) }
    : { status: "manual" };

/** The rules the standard ties to one test, and the tests one finding fails. */
interface Contract {
  scs: string[];
  rulesOf: (test: string) => string[];
  testsFailedBy: (f: Finding) => string[];
  /** One of these fails, and the finding does not say which. */
  testsInDoubt: (f: Finding) => string[];
  /** The pack says the engine's silence settles it. Under the core, `finalize` already decided. */
  conclusive: boolean;
  /** The engine's « no subject » is a proposal until somebody confirms it
   *  (`isProvisionalJudgmentInapplicable`). */
  confirmsAbsence: boolean;
}

function contractOf(standard: StandardId, criterion: string): Contract {
  if (isCore(standard))
    return {
      scs: [criterion],
      rulesOf: () => [...(getSC(criterion)?.ruleIds ?? [])],
      testsFailedBy: () => [criterion],
      testsInDoubt: () => [],
      conclusive: false,
      confirmsAbsence: false,
    };
  const pc = getCriterion(loadPack(standard), criterion);
  const rules = pc?.automation?.rules ?? [];
  return {
    scs: pc?.wcag ?? [],
    rulesOf: (test) => rules.filter((r) => r.tests.some((n) => `${criterion}.${n}` === test)).map((r) => r.id),
    testsFailedBy: (f) => (pc ? testsFailedBy(pc, f) : []),
    testsInDoubt: (f) => (pc ? testsInDoubt(pc, f) : []),
    conclusive: pc?.automation?.completeBySilence === true,
    confirmsAbsence: Object.values(pc?.automation?.tests ?? {}).includes("judgment"),
  };
}

const dirOf = (page: string): string => `${PAGES_DIR}/${page}`;

/** Every test of one criterion, in one state. */
function cellsOf(
  audit: AuditResult,
  standard: StandardId,
  criterion: string,
  at: Locus,
  ran: ReadonlySet<string>,
  docRules: Set<string>,
  read: Reading | undefined,
): TestCell[] {
  const { entry, sources } = at;
  const page = sources ? undefined : entry.page;
  const tests = testsOf(standard, criterion);
  const contract = contractOf(standard, criterion);
  const v = at.verdicts.get(criterion);
  const whole = at.ruled.has(criterion) ? recordedRuling(audit, standard, criterion) : undefined;
  const ruling: Ruling | undefined = whole && ((page !== undefined ? whole.pages?.[page] : undefined) ?? whole);
  // Who signed it: a page outcome names its ruler when it is not whoever ruled the rest.
  const by = ruling?.decidedBy ?? whole?.decidedBy;
  const method = by && METHOD_OF[by];
  const absent = at.seen !== undefined && subjectsAbsent(subjectsOf(standard, criterion), at.seen);
  const occurrences = v?.occurrences ?? [];
  const subject = absent ? "absent" : occurrences.length || (at.seen && subjectsOf(standard, criterion).some((s) => at.seen!.has(s))) ? "present" : "unknown";
  const verdict = withReason(v);
  const first = firstVerdict(audit, standard, v, criterion, page);

  // A CLEARING RULING IS HELD TO THE GATE AGAIN, for this page alone and with the subjects the audit
  // recorded: run-wide it may stand on other pages' evidence.
  const support = ruling ? recordedSupport(ruling) : {};
  const clears = method !== undefined && v?.status === "C" && isAdjudicated(v.decidedBy);
  const claim = {
    ...support,
    criterion,
    verdict: verdict.status === "NA" ? ("NA" as const) : ("C" as const),
    ...(page !== undefined ? { page } : {}),
    citations: ruling?.citations,
    decidedBy: by,
    ...(page !== undefined && !absent ? { harvested: new Set([page]) } : {}),
  };
  const draft = draftVerdict(audit, standard, criterion, { place: at.key, ...(page !== undefined ? { page } : {}) }, read) ?? first;
  const beyond = clears && humanlySupported(claim);
  const refused = clears && (sources || at.diagnosed) ? verdictRefusals({ audit, pages: sources ? [] : [entry] }, standard, claim) : [];
  // …and the engine's own: conclusive by construction, or for want of a subject.
  // ANOTHER STATE'S MISSING CAPTURE KEEPS THE PAGE OPEN, NOT THIS STATE'S TEST UNDONE: the engine
  // settled it here, the status stays to assess, and the reason names the state that holds it.
  // A refusal hides that the engine's NA was only a proposal: that one settled nothing.
  const proposal = first.status === "NA" && contract.confirmsAbsence;
  const heldElsewhere = !!v?.refusals?.length && first.by === "engine" && !proposal && v.refusals.every((r) => r.page !== undefined && r.page !== page);
  const engineSettles = (v?.status === "C" && !isAdjudicated(v.decidedBy)) || (v?.status === "manual" && heldElsewhere);
  // Nothing to judge there: only the search has to hold, as for the gate.
  const searchOnly = absent || (engineSettles && first.status === "NA");

  return tests.map((test): TestCell => {
    const gaps = evidenceOn(audit, standard, test, at, !searchOnly);
    const failing = occurrences.filter((f) => contract.testsFailedBy(f).includes(test));
    const methods = new Set<TestMethod>();
    if (at.coverage) {
      for (const id of contract.rulesOf(test))
        if (ran.has(id) && ruleRanOn(id, at.coverage, contract.scs, docRules)) methods.add(ruleTier(id) === "browser" ? "browser" : "engine");
      // The subjects were looked for in this very document.
      if (absent) methods.add("engine");
    }
    for (const f of failing) methods.add(f.ruleId.startsWith("agent:") ? (method ?? "ai") : ruleTier(f.ruleId) === "browser" ? "browser" : "engine");
    if (engineSettles && !methods.size && (at.coverage || !sources)) methods.add(v!.decidedBy === "scan" ? "browser" : "engine");

    const reasons: CellReason[] = gaps.reasons.map((r) => locate(r, page, entry.state));
    const say = (r: CellReason): void => {
      if (!reasons.some((x) => x.code === r.code && x.artefact === r.artefact && x.page === r.page)) reasons.push(r);
    };
    let settled = engineSettles;
    if (heldElsewhere && settled) for (const { cause, ...r } of v.refusals!) if (r.tests.includes(test)) say(locate({ ...r, code: cause }, page, entry.state));
    if (clears) {
      const against = refused.filter((r) => r.tests.includes(test));
      // Ruled, and this test left out of the account: it was not carried out.
      if (!against.some((r) => r.cause === "test-unaccounted")) methods.add(method);
      settled = against.length === 0;
      for (const { cause, artefact, detail, page: where, state } of against)
        say(locate({ code: cause, artefact, detail, page: where, state }, page, entry.state));
    } else if (v?.status === "NC" && failing.length) {
      // ONE PROVEN FAILURE IS A NON-CONFORMITY, NOT A TEST DONE. Whoever ruled answered for the
      // test; a rule only answers for the elements it can read.
      const charged = new Set(method && ruling?.status === "NC" ? [...(ruling.findings ?? []), ...(whole?.findings ?? [])].map(findingId) : []);
      const ruledHere = failing.some((f) => charged.has(findingId(f)));
      if (ruledHere) methods.add(method!);
      settled = contract.conclusive || ruledHere;
      if (!settled) say({ code: "nc-open" });
    } else if (v?.status === "NC" && !occurrences.length && method) {
      // Ruled for the whole scope, with no element to point at: a lone test is the one that failed.
      methods.add(method);
      settled = tests.length === 1;
      if (!settled) say({ code: "nc-open" });
    } else if (!settled) {
      const abstained = method !== undefined && ruling?.status === "manual";
      // A ruling refused for what another page lacks: examined here, and held by that page.
      const against = (v?.refusals ?? []).filter((r) => r.tests.includes(test));
      const refusal = against.find((r) => r.page === undefined || r.page === page) ?? against[0];
      if (refusal) {
        const judge = METHOD_OF[first.by ?? "engine"];
        if (judge && refusal.cause !== "test-unaccounted") methods.add(judge);
        say(locate({ ...refusal, code: refusal.cause }, page, entry.state));
      }
      // A person examined it and did not let it through: their words are the reason.
      if (v?.human && v.human.state !== "outdated") say({ code: "abstained", detail: v.human.reason });
      else if (abstained) say({ code: "abstained", ...(ruling.justification ? { detail: ruling.justification } : {}) });
      else if (!refusal) say({ code: occurrences.some((f) => contract.testsInDoubt(f).includes(test)) ? "nc-unplaced" : "not-judged" });
    }

    if (v?.human && v.human.state !== "outdated" && v.human.state !== "partial") methods.add("human");

    const execution: ExecutionStatus =
      settled && (beyond || !gaps.missing.length)
        ? "executed"
        : !beyond && gaps.reasons.some((r) => FAILURES.has(r.code))
          ? "error"
          : methods.size
            ? "partial"
            : "not-executed";
    return {
      id: `${standard}:${test}@${at.key}`,
      criterion,
      test,
      ...(page !== undefined ? { page } : {}),
      state: entry.state,
      execution,
      methods: ordered(methods),
      subject,
      evidence: { ...gaps.held, missing: gaps.missing },
      reasons,
      occurrences: failing.map(findingId),
      firstVerdict: draft,
      secondReading: cellReading(read, at.key, `${standard}:${test}@${at.key}`),
      verdict,
    };
  });
}

/** A reason as a cell states it: its own page and state left unsaid, its file named. */
function locate(r: CellReason, page: string | undefined, state: string): CellReason {
  const where = r.page ?? page;
  const file = r.artefact && r.artefact !== INTERACTION && where !== undefined ? `${dirOf(where)}/${fileOf(r.artefact)}` : undefined;
  return {
    code: r.code,
    ...(r.artefact ? { artefact: r.artefact } : {}),
    ...(file ? { file } : {}),
    ...(r.detail ? { detail: r.detail } : {}),
    ...(r.page !== undefined && r.page !== page ? { page: r.page } : {}),
    ...(r.state !== undefined && (r.state !== state || (r.page !== undefined && r.page !== page)) ? { state: r.state } : {}),
  };
}

function evidenceOn(
  audit: AuditResult,
  standard: StandardId,
  test: string,
  at: Locus,
  harvested: boolean,
): { held: Omit<TestCell["evidence"], "missing">; missing: string[]; reasons: CellReason[] } {
  const { entry } = at;
  // The sources stand for the DOM and for nothing else (src/verdict-support.ts).
  const asked = evidenceGaps(audit, standard, test, at.sources ? blank("") : entry, { harvested });
  const missing = at.sources ? asked.required.filter((x) => x !== "dom.html" || !at.coverage) : at.diagnosed ? asked.missing : asked.required;
  const available = asked.required.filter((x) => !missing.includes(x));
  const files = at.sources
    ? []
    : [
        ...new Set(
          available.flatMap((x) =>
            x
              .split("|")
              .filter((o) => entry.present.includes(o))
              .map((o) => `${dirOf(entry.page)}/${fileOf(o)}`),
          ),
        ),
      ];
  return {
    held: { required: asked.required, available, files, captures: asked.evidence },
    missing,
    reasons: at.sources
      ? missing.map((artefact) => ({ code: "source-only" as const, artefact }))
      : !at.diagnosed
        ? [{ code: "undiagnosed" as const }]
        : // A capture that is not there lacks everything: its one reason, not one per file.
          asked.reasons.filter((r) => entry.status !== "missing" || !r.artefact || r.page !== entry.page),
  };
}

function readingRecord(audit: AuditResult, standard: StandardId, now: ReadonlyMap<string, Status>): ReadingRecord | undefined {
  const r = audit.secondReading;
  if (r?.standard !== standard) return undefined;
  const { manifest, status, judge, scope, criteria, cells, findings, issues } = r;
  return {
    manifest,
    status,
    ...(judge ? { judge } : {}),
    ...(scope ? { scope } : {}),
    criteria,
    cells,
    findings,
    ...(issues ? { issues } : {}),
    changes: r.entries.flatMap(({ outcome, ...e }) => {
      if (outcome === "confirmed") return [];
      const { reason } = readingStatus({ outcome, ...e });
      return [
        {
          criterion: e.criterion,
          outcome,
          first: { status: e.first.status, ...(e.first.by ? { by: e.first.by } : {}) },
          result: e.result,
          contested: e.decisions.reduce((n, d) => n + (d.decision === "revised" ? d.findings.length : 0), 0),
          added: e.added?.length ?? 0,
          ...(e.kept ? { kept: e.kept } : {}),
          ...(reason ? { reason } : {}),
        },
      ];
    }),
    outdated: r.entries.filter((e) => now.get(e.criterion) !== e.result).map((e) => e.criterion),
  };
}

// ---- the record -------------------------------------------------------------------------------

/** The whole record, or one page's (`page`, with the states that are its own). */
export function testRecord(audit: AuditResult, standard: StandardId, page?: PageResult): TestRecord {
  // A finding counts on the page it is attributed to: the same idempotent pass every renderer runs.
  attributePages(audit, pagesOf(audit));
  const loci = lociOf(audit, standard, page);
  const verdicts = new Map((page ? finalVerdicts(pageView(audit, page), standard, page.id) : finalVerdicts(audit, standard)).map((v) => [v.id, v]));
  // A second reading speaks of the run-wide status, whichever page is looked at.
  const runWide = new Map((page ? finalVerdicts(audit, standard) : [...verdicts.values()]).map((v) => [v.id, shownStatus(v)]));
  const readings = readingsOf(audit, standard, runWide);
  const matrix = coverageMatrix(standard);
  const docRules = docSignalRuleIds();
  const perCriterion = matrix.map(({ id, sources }) => {
    const contract = contractOf(standard, id);
    const rules = testsOf(standard, id).flatMap(contract.rulesOf);
    // A rule no page ran is an instrument this run does not own: it did not act anywhere.
    const ran = new Set(rules.filter((r) => loci.some((l) => l.coverage && ruleRanOn(r, l.coverage, contract.scs, docRules))));
    return { id, sources, cells: loci.flatMap((l) => cellsOf(audit, standard, id, l, ran, docRules, readings.get(id))) };
  });
  const cells = perCriterion.flatMap((c) => c.cells);

  const criteria = perCriterion.map(({ id, sources, cells: own }): CriterionRecord => {
    const counts = countExecutions(own.map((c) => c.execution));
    const v = verdicts.get(id);
    const verdict = withReason(v);
    const read = readings.get(id);
    const first = firstVerdict(audit, standard, v, id, page?.id);
    return {
      id,
      execution: aggregateExecution(counts),
      cells: counts,
      methods: ordered(own.flatMap((c) => c.methods)),
      reachableBy: sources,
      firstVerdict: draftVerdict(audit, standard, id, page ? { place: placeIdOf(own[0]?.id ?? "@"), page: page.id } : undefined, read) ?? first,
      secondReading: read?.current && (!page || own.some((c) => c.secondReading.status !== "not-done")) ? readingStatus(read.entry) : NOT_READ,
      verdict,
      occurrences: v?.occurrences.length ?? 0,
      ...(verdict.status === "NC" && counts.executed < counts.total ? { ncOpen: true as const } : {}),
    };
  });

  const byTest = new Map<string, ExecutionStatus[]>();
  const byState = new Map<string, ExecutionStatus[]>();
  const keyOf = (c: { page?: string; state: string }): string => `${c.page ?? ""}\0${c.state}`;
  for (const c of cells) {
    byTest.set(c.test, [...(byTest.get(c.test) ?? []), c.execution]);
    const list = byState.get(keyOf(c));
    if (list) list.push(c.execution);
    else byState.set(keyOf(c), [c.execution]);
  }
  const states = loci.map(({ entry, diagnosed, sources }): StateRecord => {
    const id = { ...(sources ? {} : { page: entry.page }), state: entry.state };
    return {
      ...id,
      ...(entry.parent ? { parent: entry.parent } : {}),
      ...(entry.url ? { url: entry.url } : {}),
      ...(diagnosed && !sources ? { collection: entry.status } : {}),
      ...(entry.evidence ? { evidence: entry.evidence } : {}),
      ...(sources ? {} : { dir: dirOf(entry.page) }),
      cells: countExecutions(byState.get(keyOf(id)) ?? []),
    };
  });

  const reading = page ? undefined : readingRecord(audit, standard, runWide);
  const reads = (s: CellReading["status"]): number => criteria.filter((c) => c.secondReading.status === s).length;
  const tally = (pick: (c: CriterionRecord) => Status): Record<Status, number> => {
    const n = (s: Status): number => criteria.filter((c) => pick(c) === s).length;
    return { C: n("C"), NC: n("NC"), NA: n("NA"), manual: n("manual") };
  };
  return {
    v: 1,
    kind: "test-record",
    standard,
    version: audit.version ?? VERSION,
    date: audit.date,
    summary: {
      criteria: countExecutions(criteria.map((c) => c.execution)),
      tests: countExecutions([...byTest.values()].map((s) => aggregateExecution(countExecutions(s)))),
      cells: countExecutions(cells.map((c) => c.execution)),
      withoutSubject: cells.filter(isWithoutSubject).length,
      states: {
        expected: states.filter((s) => s.page !== undefined).length,
        captured: loci.filter((l) => l.captured).length,
      },
      firstVerdicts: tally((c) => c.firstVerdict.status),
      secondReading: {
        done: reads("confirmed") + reads("revised") + reads("undecided"),
        total: criteria.length,
        confirmed: reads("confirmed"),
        revised: reads("revised"),
        undecided: reads("undecided"),
        notJudged: reads("not-judged"),
        added: audit.secondReading?.standard === standard ? audit.secondReading.findings.added : 0,
      },
      verdicts: tally((c) => c.verdict.status),
    },
    ...(reading ? { reading } : {}),
    criteria,
    states,
    cells,
  };
}
