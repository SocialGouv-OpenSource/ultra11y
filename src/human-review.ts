// THE HUMAN REVIEW (#271): a named auditor reads the grid, and says of each status and each finding
// whether it holds. What they decide is recorded over the proposals, never in their place
// (src/human-overlay.ts says what it does to the grid).
//
//   `buildHumanReview`   what is left to review, each criterion with what is proposed, by whom, on
//                        which evidence, and a hash over all of it;
//   `applyHumanReview`   the auditor's answers, checked against the same list rebuilt from the audit;
//   `refreshHumanReview` the decisions held against the evidence that is on the disk now.
//
// TWO DIFFERENT THINGS, THAT MUST NOT BE TAKEN FOR ONE ANOTHER. A `validation` offers the whole grid,
// and only it can lead to a rate (src/conformity.ts). A `sampling` is a quality review: every
// non-conformity, then a reproducible draw among the rest. It measures how far the proposals can be
// trusted, it says nothing of what was not drawn, and it never leads to a rate.
//
// NOTHING IS ANSWERED FOR THE AUDITOR. Every answer is written blank, a blank one is nobody's, the
// name is asked for and never guessed, and a session that a coding agent runs is refused. That is as
// far as a tool can see: it authenticates nobody (see `agentSession`).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalize } from "node:path/posix";
import {
  type AdjudicationFile,
  type AdjudicationItem,
  type AdjudicationScope,
  type AgentFinding,
  type Evidence,
  type PageVerdict,
  applyAdjudication,
  auditorOf,
  citableFile,
  evidenceForCriteria,
  hydrateAdjudication,
  limitedPages,
  normalizeVerdict,
  pageVerdictsOf,
  readAdjudicationScope,
  readCitation,
  scopedPageFilter,
  verdictOf,
} from "./adjudicate.js";
import { findingId } from "./baseline.js";
import { agentSession } from "./agent-session.js";
import { collectionIdentity } from "./collection.js";
import { groundFinding } from "./grounding.js";
import { SOURCES_PLACE, capturePage, isReadWhole, recordedPlaces, reviewFindingId, reviewedPlaces } from "./human-overlay.js";
import { evidenceFingerprint, portableFile, sameEvidence } from "./ledger.js";
import { attributePages, derivePages, fileOnPage, pageView, pagesOf, samplePages, shownStatus } from "./pages.js";
import { type BuiltReading, type ReadingEntry, type ReadingPlace, buildSecondReading, readingFindingId } from "./second-reading.js";
import { type FinalVerdict, type StandardId, finalVerdicts, loadPack } from "./standards/index.js";
import { INITIAL_STATE } from "./collection.js";
import { SOURCES_STATE, type TestCell, testRecord } from "./test-record.js";
import type {
  AuditResult,
  Auditor,
  CriterionCitation,
  Finding,
  HumanDecision,
  HumanMark,
  HumanReview,
  HumanReviewContest,
  HumanReviewMode,
  HumanReviewPlace,
  HumanReviewRecord,
  HumanReviewSelection,
  HumanReviewSession,
  Status,
} from "./types.js";
import { VERSION } from "./types.js";
import { unsupportedVerdicts } from "./verdict-support.js";

export const HUMAN_REVIEW_FILE = "REVIEW.todo.json";
export const HUMAN_REVIEW_INDEX = "REVIEW.md";
/** The shape of a verdict, for the auditor who rules one themselves. */
export const HUMAN_REVIEW_CONTRACT = "REVIEW.contract.md";
export const HUMAN_REVIEW_BRIEFS = "review";
/** The answers the last list could not take over, as their author left them. */
export const HUMAN_REVIEW_PREVIOUS = "REVIEW.previous.json";

// ---- whose words these are --------------------------------------------------------------------------

const plain = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
/** Under this length, two people can have written the same words. */
const COPIED = 20;

/** What models wrote about each criterion: none of it can come back as a person's own reason. */
function modelWords(audit: AuditResult, standard: StandardId): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (id: string, text: string | undefined): void => {
    const said = plain(text ?? "");
    if (said.length >= COPIED) out.set(id, (out.get(id) ?? new Set()).add(said));
  };
  if (audit.packAdjudication?.standard === standard)
    for (const c of audit.packAdjudication.criteria) {
      if (c.decidedBy === "agent") {
        add(c.id, c.justification);
        for (const p of Object.values(c.pages ?? {})) add(c.id, p.justification);
        for (const f of c.findings) add(c.id, f.message);
      }
      for (const e of c.earlier ?? []) if (e.decidedBy === "agent") add(c.id, e.justification);
    }
  if (audit.secondReading?.standard === standard)
    for (const e of audit.secondReading.entries) {
      if (e.first.by === "agent") add(e.criterion, e.first.justification);
      for (const d of e.decisions) add(e.criterion, d.reason);
    }
  return out;
}

// ---- what is offered ------------------------------------------------------------------------------

export interface HumanReviewEntry {
  /** `rgaa:11.1`. */
  id: string;
  criterion: string;
  title?: string;
  /** The places this entry is about: its decision answers for these and no other. */
  places: string[];
  proposal: ReadingEntry["proposal"] & { /** An absence the engine proposes and nobody confirmed. */ provisional?: true };
  evidence: ReadingEntry["evidence"];
  /** The last decision on it, which a change, another mode or another verdict has left unsettled. */
  previous?: Pick<HumanMark, "state" | "decision" | "mode" | "auditor" | "date" | "reason" | "why" | "places">;
  // THE AUDITOR'S, always written blank.
  decision: string;
  reason: string;
  /** Findings that do not hold while the status does, or the words for each when none does. */
  contested: (string | { finding: string; reason?: string })[];
  examined: (Evidence | string)[];
  complementaryEvidence: string;
  /** With `revised`: the verdict, in the shape of an adjudication (`verdict`, `justification`,
   *  `citations`, `findings`, `pages`…). */
  revision: Partial<Omit<AdjudicationItem, "criteriaId" | "evidence">> | null;
  /** With a confirmed non-conformity: the verdict of the pages it leaves open. */
  pages: Record<string, PageVerdict>;
}

export interface HumanReviewFile {
  tool: "ultra11y";
  kind: "human-review";
  schemaVersion: 1;
  standard: StandardId;
  standardVersion: string;
  auditDate: string;
  mode: HumanReviewMode;
  /** Over everything the auditor is shown, and nothing they write. */
  manifest: string;
  scope?: { criteria?: string[]; pages?: string[] };
  selection?: HumanReviewSelection;
  /** Who answers. Asked for, never guessed. */
  auditor: { name: string; organisation: string };
  places: ReadingPlace[];
  entries: HumanReviewEntry[];
}

export const isHumanReviewFile = (v: unknown): v is HumanReviewFile =>
  !!v && typeof v === "object" && (v as { kind?: unknown }).kind === "human-review" && Array.isArray((v as { entries?: unknown }).entries);

export interface HumanReviewOptions {
  standard: StandardId;
  cwd?: string;
  scope?: Pick<AdjudicationScope, "criteria" | "pages">;
  /** A quality review of this many places, instead of the whole grid. */
  sampling?: { size: number; seed?: string };
}

export interface BuiltHumanReview {
  file: HumanReviewFile;
  /** The proposals as the second reading would hand them: harvest, findings, tests. */
  built: BuiltReading;
  /** Places already reviewed, or whose status is validated, so not offered again. */
  standing: number;
  /** The lists whose answers this audit has already recorded, by their manifest. */
  recorded: ReadonlySet<string>;
}

/** The audit as it was proposed: everything but what humans decided of it. */
function proposed(audit: AuditResult): AuditResult {
  const { humanReview: _human, ...rest } = audit;
  return rest;
}

const pageOfCell = (c: Pick<TestCell, "page">): string => c.page ?? SOURCES_PLACE;
const placeOfCell = (c: Pick<TestCell, "id">): string => c.id.slice(c.id.indexOf("@") + 1);

const STRATA = ["interactive", "sensitive", "ordinary"] as const;

/** Every NC is read. Among the rest, places of criteria are drawn in an order only the seed decides,
 *  one stratum after the other, so that a larger draw holds every smaller one. */
function draw(record: ReturnType<typeof testRecord>, nc: ReadonlySet<string>, inScope: (c: TestCell) => boolean, seed: string, size: number) {
  const units = new Map<string, { criterion: string; page: string; stratum: (typeof STRATA)[number] }>();
  const doubtful = new Set(
    record.criteria
      .filter((c) => c.firstVerdict.status !== c.verdict.status || ["undecided", "revised", "not-judged"].includes(c.secondReading.status))
      .map((c) => c.id),
  );
  for (const c of record.cells) {
    if (nc.has(c.criterion) || !inScope(c)) continue;
    const id = `${c.criterion}@${placeOfCell(c)}`;
    const state = c.state !== INITIAL_STATE && c.state !== SOURCES_STATE;
    // Sensitive: the evidence failed or is partial, or a refusal or the judge left a doubt.
    const sensitive = c.execution === "error" || c.evidence.missing.length > 0 || doubtful.has(c.criterion);
    const known = units.get(id)?.stratum;
    units.set(id, {
      criterion: c.criterion,
      page: pageOfCell(c),
      stratum: state ? "interactive" : sensitive || known === "sensitive" ? "sensitive" : "ordinary",
    });
  }
  const rank = (id: string): string => createHash("sha256").update(`${seed}|${id}`).digest("hex");
  const ordered = STRATA.map((s) =>
    [...units]
      .filter(([, u]) => u.stratum === s)
      .map(([id]) => ({ id, rank: rank(id) }))
      .sort((a, b) => (a.rank < b.rank ? -1 : 1))
      .map((x) => x.id),
  );
  const drawn: string[] = [];
  for (let i = 0; drawn.length < size && ordered.some((l) => i < l.length); i++)
    for (const list of ordered) if (i < list.length && drawn.length < size) drawn.push(list[i]!);
  const population = Object.fromEntries(STRATA.map((s, i) => [s, ordered[i]!.length])) as Record<(typeof STRATA)[number], number>;
  return { units, drawn, population };
}

/** What each page and the run hold, before any human decision is laid over it. */
interface Underlying {
  run: Map<string, FinalVerdict>;
  /** Page id → criterion → its statuses there, with the states of the page and without. */
  at: Map<string, Map<string, Status[]>>;
}

function underlying(audit: AuditResult, standard: StandardId): Underlying {
  const bare = proposed(audit);
  const scopes = pagesOf(bare);
  attributePages(bare, scopes);
  const at: Underlying["at"] = new Map();
  const folded = derivePages(bare, scopes);
  for (const page of folded) {
    const scope = scopes.find((s) => s.id === page.id)!;
    const { parent: _parent, kind: _kind, ...alone } = scope;
    const views = [page, derivePages(bare, [alone])[0]!].map((p) => finalVerdicts(pageView(bare, p), standard, page.id));
    at.set(page.id, new Map(views[0]!.map((v, i) => [v.id, [...new Set([v, views[1]![i]!].map(shownStatus))]])));
  }
  return { run: new Map(finalVerdicts(bare, standard).map((v) => [v.id, v])), at };
}

/** The list a person is handed: a pure function of the audit, its evidence and what is asked. */
export function buildHumanReview(audit: AuditResult, opts: HumanReviewOptions): BuiltHumanReview {
  const { standard, cwd, sampling } = opts;
  const scope = opts.scope && (opts.scope.criteria?.length || opts.scope.pages?.length) ? opts.scope : undefined;
  const bare = proposed(audit);
  const built = buildSecondReading(bare, { standard, ...(cwd ? { cwd } : {}), ...(scope ? { scope } : {}) });
  const offered = new Map(built.file.entries.map((e) => [e.criterion, e]));
  const rows = new Map(finalVerdicts(bare, standard).map((v) => [v.id, v]));
  const now = new Map(finalVerdicts(audit, standard).map((v) => [v.id, v]));
  const places = built.file.places;
  const inScope = scopedPageFilter(scope);
  const reviewed = reviewedPlaces(audit, standard);
  const isRead = (criterion: string, page: string): boolean => reviewed.get(criterion)?.has(page) === true;

  let wanted: Map<string, string[]>;
  let selection: HumanReviewSelection | undefined;
  let standing = 0;
  if (sampling) {
    const nc = new Set([...offered.keys()].filter((id) => rows.get(id)!.status === "NC"));
    const seed = sampling.seed?.trim() || audit.date;
    const { units, drawn, population } = draw(
      testRecord(bare, standard),
      nc,
      (c) => offered.has(c.criterion) && (!inScope || (c.page !== undefined && inScope(c.page))),
      seed,
      sampling.size,
    );
    const pages = [...new Set(places.map((p) => p.page ?? SOURCES_PLACE))];
    const left = drawn.filter((id) => !isRead(units.get(id)!.criterion, units.get(id)!.page));
    wanted = new Map([...nc].filter((id) => !pages.every((p) => isRead(id, p))).map((id) => [id, places.map((p) => p.id)]));
    standing = nc.size - wanted.size + drawn.length - left.length;
    for (const id of left) {
      const { criterion } = units.get(id)!;
      wanted.set(criterion, [...(wanted.get(criterion) ?? []), id.slice(criterion.length + 1)]);
    }
    selection = { method: "all-nc-then-seeded-strata", seed, size: sampling.size, population, drawn, unread: left };
  } else {
    // Nothing to ask again where a validation stands, on the run and on every page of what is asked.
    const validated = (v: { human?: HumanMark } | undefined): boolean =>
      v?.human?.mode === "validation" && (v.human.state === "confirmed" || isReadWhole(audit, v.human));
    const asked = samplePages(pagesOf(audit)).filter((p) => !inScope || inScope(p.id));
    const grids = audit.humanReview
      ? derivePages(audit, pagesOf(audit))
          .filter((p) => asked.some((a) => a.id === p.id))
          .map((p) => new Map(finalVerdicts(pageView(audit, p), standard, p.id).map((v) => [v.id, v])))
      : [];
    const settled = (id: string): boolean => !!audit.humanReview && (inScope || validated(now.get(id))) === true && grids.every((g) => validated(g.get(id)));
    const left = [...offered.keys()].filter((id) => !(inScope ? grids.length > 0 && grids.every((g) => validated(g.get(id))) : settled(id)));
    standing = offered.size - left.length;
    wanted = new Map(left.map((id) => [id, places.map((p) => p.id)]));
  }

  const entries = [...offered.values()].flatMap((e): HumanReviewEntry[] => {
    const at = wanted.get(e.criterion);
    if (!at) return [];
    const mark = now.get(e.criterion)?.human;
    const { auditors: _all, ...previous } = mark ?? {};
    return [
      {
        id: e.id,
        criterion: e.criterion,
        ...(e.title ? { title: e.title } : {}),
        places: at,
        proposal: { ...e.proposal, ...(rows.get(e.criterion)?.provisional ? { provisional: true as const } : {}) },
        evidence: e.evidence,
        ...(mark ? { previous: previous as HumanReviewEntry["previous"] } : {}),
        decision: "",
        reason: "",
        contested: [],
        examined: [],
        complementaryEvidence: "",
        revision: null,
        pages: {},
      },
    ];
  });
  const standardVersion = loadPack(standard).baseVersion;
  const mode: HumanReviewMode = sampling ? "sampling" : "validation";
  const limited = scope ? { scope: { ...(scope.criteria ? { criteria: scope.criteria } : {}), ...(scope.pages ? { pages: scope.pages } : {}) } } : {};
  const shown = entries.map(({ id, places: at, proposal, evidence }) => ({ id, at, proposal, evidence }));
  const manifest = `sha256:${createHash("sha256")
    .update(JSON.stringify({ v: 1, version: VERSION, standard, standardVersion, mode, ...limited, selection, places, shown }))
    .digest("hex")}`;
  return {
    built,
    standing,
    recorded: new Set((audit.humanReview?.sessions ?? []).map((s) => s.manifest)),
    file: {
      tool: "ultra11y",
      kind: "human-review",
      schemaVersion: 1,
      standard,
      standardVersion,
      auditDate: audit.date,
      mode,
      manifest,
      ...limited,
      ...(selection ? { selection } : {}),
      auditor: { name: "", organisation: "" },
      places,
      entries,
    },
  };
}

/** Has anybody written anything on this entry? Whether it can be taken is `applyHumanReview`'s business. */
export const isDecidedEntry = (e: Pick<HumanReviewEntry, "decision">): boolean => typeof e.decision === "string" && e.decision.trim() !== "";

export interface WrittenHumanReview {
  todoPath: string;
  indexPath: string;
  contractPath: string;
  briefsDir: string;
  pending: number;
  /** Where the answers that do not hold for this list were put aside, when there were any. */
  previousPath?: string;
}

/** Write the list, its index and one brief per criterion. Answers already written on the very same
 *  proposals are kept: an interrupted review goes on where it stopped.
 *
 *  The same proposal, on the same evidence, AT PLACES THAT ARE STILL THE SAME CAPTURES, and in the same
 *  kind of review: an answer given on a capture since replaced is about what nobody has read yet, and
 *  one given for a sample never validates anything. What is not taken over is put aside, not lost. */
export function writeHumanReview(
  review: BuiltHumanReview,
  outDir: string,
  render: { index: (file: HumanReviewFile) => string; contract: string; brief: (e: HumanReviewEntry, item: AdjudicationItem) => string },
): WrittenHumanReview {
  const todoPath = join(outDir, HUMAN_REVIEW_FILE);
  const indexPath = join(outDir, HUMAN_REVIEW_INDEX);
  const contractPath = join(outDir, HUMAN_REVIEW_CONTRACT);
  const briefsDir = join(outDir, HUMAN_REVIEW_BRIEFS);
  mkdirSync(briefsDir, { recursive: true });
  let before: HumanReviewFile | undefined;
  if (existsSync(todoPath)) {
    try {
      const old = JSON.parse(readFileSync(todoPath, "utf8")) as unknown;
      if (isHumanReviewFile(old)) before = old;
    } catch {
      // Unreadable: it carries nothing.
    }
  }
  const resumed = before?.standard === review.file.standard && before.mode === review.file.mode ? before : undefined;
  /** What an answer is about: each place with the identity of its capture, the proposal, the evidence. */
  const about = (file: HumanReviewFile) => {
    const places = new Map((Array.isArray(file.places) ? file.places : []).map((p) => [p.id, p]));
    return (e: HumanReviewEntry): string =>
      JSON.stringify([(Array.isArray(e.places) ? e.places : []).map((id) => places.get(id) ?? id), e.proposal, e.evidence]);
  };
  const was = resumed && about(resumed);
  const is = about(review.file);
  const written = new Map((before?.entries ?? []).filter(isDecidedEntry).map((e) => [e.id, e]));
  let kept = 0;
  const entries = review.file.entries.map((e) => {
    const old = written.get(e.id);
    if (!old || !was || was(old) !== is(e)) return e;
    kept++;
    const { decision, reason, contested, examined, complementaryEvidence, revision, pages } = old;
    return { ...e, decision, reason, contested, examined, complementaryEvidence, revision, pages };
  });
  const file: HumanReviewFile = { ...review.file, ...(resumed?.auditor ? { auditor: resumed.auditor } : {}), entries };
  const previousPath = kept < written.size && !review.recorded.has(before!.manifest) ? join(outDir, HUMAN_REVIEW_PREVIOUS) : undefined;
  if (previousPath) writeFileSync(previousPath, readFileSync(todoPath));
  writeFileSync(todoPath, `${JSON.stringify(file, null, 2)}\n`);
  writeFileSync(indexPath, render.index(file));
  writeFileSync(contractPath, render.contract);
  const items = new Map(review.built.items.map((it) => [it.criteriaId, it]));
  for (const e of entries) writeFileSync(join(briefsDir, `${e.criterion}.md`), render.brief(e, items.get(e.criterion)!));
  return { todoPath, indexPath, contractPath, briefsDir, pending: entries.filter((e) => !isDecidedEntry(e)).length, ...(previousPath ? { previousPath } : {}) };
}

// ---- what the auditor answered ---------------------------------------------------------------------

interface Answer {
  decision: HumanDecision;
  reason: string;
  contested: { finding: Finding; id: string; reason: string }[];
  examined: CriterionCitation[];
  complementaryEvidence?: string;
  verdict?: Status;
  item?: AdjudicationItem;
}

const DECISIONS: readonly string[] = ["confirmed", "contested", "revised", "open"];
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const isEngines = (f: Pick<Finding, "ruleId">): boolean => !f.ruleId.startsWith("agent:");

const asAgentFinding = (f: Finding, fallback: string): AgentFinding => ({
  file: f.file,
  line: f.line,
  selector: f.selectorHint,
  snippet: f.snippet,
  message: f.message,
  severity: f.severity,
  normativeRef: f.normativeRef ?? fallback,
  ...(f.correction ? { correction: f.correction } : {}),
});

interface ReadContext {
  audit: AuditResult;
  standard: StandardId;
  cwd?: string;
  auditor: Auditor;
  built: BuiltReading;
  rows: ReadonlyMap<string, FinalVerdict>;
  citable: (file: string) => boolean;
  words: ReadonlyMap<string, ReadonlySet<string>>;
  unsupported: ReadonlySet<string>;
  /** The pages an entry answers for, and the sources when it answers for everything. */
  answersFor: (e: HumanReviewEntry) => string[];
}

/** Where a finding in this file would fail: its page, or every page that declares it as a source. One that
 *  no page declares is named by itself. */
function placesShowing(file: string, audit: AuditResult): string[] {
  const at = normalize(file.replace(/\\/g, "/"));
  const page = capturePage(at);
  if (page !== undefined) return [page];
  const on = pagesOf(audit).filter((p) => fileOnPage(at, p));
  return on.length ? on.map((p) => p.id) : [at];
}

/** One entry's answer, or why it cannot be taken. Nothing of a faulty answer is applied. */
function readDecision(e: HumanReviewEntry, given: Record<string, unknown>, ctx: ReadContext): { answer?: Answer; issues: string[] } {
  const issues: string[] = [];
  const say = (m: string): void => void issues.push(m);
  const decision = text(given.decision).toLowerCase() as HumanDecision;
  if (!DECISIONS.includes(decision)) return { issues: [`unknown decision ${JSON.stringify(given.decision)} (confirmed, contested, revised or open)`] };
  const reason = text(given.reason);
  if (!reason) say("a reason is required");
  const own = (said: string): void => {
    if (ctx.words.get(e.criterion)?.has(plain(said))) say("the reason is a model's, word for word: say in your own words what you checked");
  };
  own(reason);
  const row = ctx.rows.get(e.criterion)!;
  const status = row.status;
  const findings = new Map(e.proposal.findings.map((f) => [f.id, ctx.built.findings.get(f.id)!.finding]));

  const listed = given.contested === undefined || given.contested === null ? [] : given.contested;
  if (!Array.isArray(listed)) return { issues: [...issues, "`contested` is a list of finding ids, or of { finding, reason }"] };
  const contested = new Map<string, string>();
  for (const c of listed as unknown[]) {
    const id = typeof c === "string" ? c.trim() : text((c as { finding?: unknown } | null)?.finding);
    if (!findings.has(id)) say(`unknown finding ${JSON.stringify(id)}`);
    else contested.set(id, text((c as { reason?: unknown } | null)?.reason) || reason);
  }
  const examined = (Array.isArray(given.examined) ? (given.examined as unknown[]) : []).flatMap((c): CriterionCitation[] => {
    const at = typeof c === "string" || (c && typeof c === "object") ? readCitation(c as Evidence | string) : null;
    if (!at || typeof at.file !== "string" || typeof at.line !== "number") return say("`examined` is a list of { file, line, selector?, snippet? }") as never;
    if (!ctx.citable(at.file)) return say(`examined ${at.file}:${at.line} is not a file this audit read`) as never;
    const g = groundFinding({ file: at.file, line: at.line, selector: at.selector, snippet: at.snippet }, { cwd: ctx.cwd });
    if (!g.ok) return say(g.issue ?? `examined ${at.file}:${at.line} does not resolve`) as never;
    const { file, line, selector = "", snippet = "", tests } = at;
    return [{ file, line, selector, snippet, ...(tests?.length ? { tests } : {}) }];
  });
  const beyond = text(given.complementaryEvidence);
  const pages = given.pages && typeof given.pages === "object" && !Array.isArray(given.pages) ? pageVerdictsOf(given.pages as Record<string, PageVerdict>) : {};
  const revision = given.revision && typeof given.revision === "object" ? (given.revision as NonNullable<HumanReviewEntry["revision"]>) : undefined;
  if (revision && decision !== "revised") say("a `revision` comes with the decision `revised`");
  if (Object.keys(pages).length && !(decision === "confirmed" && status === "NC"))
    say("`pages` settles the pages a confirmed non-conformity leaves open; with `revised`, use `revision.pages`");
  const elsewhere = [...Object.keys(pages), ...Object.keys(Object(revision?.pages) as object)].filter(
    (id) => !ctx.answersFor(e).includes(id) && pagesOf(ctx.audit).some((p) => p.id === id),
  );
  if (elsewhere.length) say(`this review is not about ${elsewhere.join(", ")}: what stands there is left as it is`);
  if (contested.size && status !== "NC") say("only a non-conformity has findings to contest");
  const base = {
    criteriaId: e.criterion,
    automatability: "judgment",
    evidence: [],
    reason: null,
    justification: reason,
    decidedBy: "human",
    auditor: ctx.auditor,
  } as unknown as AdjudicationItem;
  // What stands, wherever it is: a review limited to some pages shows only theirs, and the verdict it
  // gives takes the place of the whole criterion's.
  const occurrences = new Map(row.occurrences.map((f) => [readingFindingId(f, ctx.cwd ?? "."), f]));
  const standing = (): AgentFinding[] =>
    [...occurrences].filter(([id, f]) => !isEngines(f) && !contested.has(id)).map(([, f]) => asAgentFinding(f, e.criterion));
  const was = ctx.audit.packAdjudication?.standard === ctx.standard ? ctx.audit.packAdjudication.criteria.find((c) => c.id === e.criterion) : undefined;
  /** The outcomes already recorded page by page, for the pages this answer does not speak of. */
  const before = (pageIds?: (id: string) => boolean): Record<string, PageVerdict> =>
    Object.fromEntries(
      Object.entries(was?.pages ?? {})
        .filter(([id]) => !pageIds || pageIds(id))
        .map(([id, p]) => {
          const { status: v, findings: fs, ...rest } = p;
          return [id, { justification: "", ...rest, verdict: v, ...(fs ? { findings: fs.map((f) => asAgentFinding(f, e.criterion)) } : {}) } as PageVerdict];
        }),
    );
  const limited = !pagesOf(ctx.audit).every((p) => ctx.answersFor(e).includes(p.id));
  if (status === "NC" && was?.siteWide && (Object.keys(pages).length || (decision === "revised" && limited)))
    say("this non-conformity is the whole site's: no page is settled apart from it, and a review of the criterion whole may revise it");
  let verdict: Status | undefined;
  let item: AdjudicationItem | undefined;

  if (decision === "confirmed") {
    if (status === "manual" && !row.provisional) say("nothing is proposed here to confirm: give your verdict with `revised`, or leave it `open`");
    if (row.provisional) verdict = "NA";
    if (status === "C" && ctx.unsupported.has(e.criterion))
      say("the evidence collected does not support this conformity: rule it with `revised`, and say in `complementaryEvidence` what you observed yourself");
    if (findings.size && contested.size === findings.size) say("every finding is contested: the decision is then `contested`, or `revised`");
    if (Object.keys(pages).length) {
      // The status is confirmed as it stands, and the pages it says nothing of get their own.
      const kept = standing();
      item = {
        ...base,
        ...(kept.length ? { verdict: "NC" } : { verdict: "manual", reason: "undecidable" }),
        findings: kept,
        pages: { ...before(), ...pages },
        ...(beyond ? { complementaryEvidence: beyond } : {}),
      } as AdjudicationItem;
    }
  } else if (decision === "contested") {
    if (status === "manual") say("there is no verdict here to contest: use `revised` or `open`");
    if (contested.size && contested.size < findings.size)
      say("some findings are contested and not all: confirm the criterion, and list those that do not hold");
    for (const id of findings.keys()) if (!contested.has(id)) contested.set(id, reason);
  } else if (decision === "revised") {
    const to = revision && normalizeVerdict(revision.verdict);
    if (!to || to === "manual") say("`revised` carries `revision.verdict`: C, NC or NA");
    else {
      verdict = to;
      const own = verdictOf(revision);
      const words = text(own.justification) || reason;
      if (ctx.words.get(e.criterion)?.has(plain(words))) say("the justification is a model's, word for word: give your own");
      const added = Array.isArray(own.findings) ? own.findings : [];
      // A failure added here is held to the pages of the review, like everything else it says: one seen
      // elsewhere belongs to a review of that page. What stood there already is in `standing`.
      if (limited) {
        if (own.siteWide) say("`siteWide` speaks of the whole site, and this review is limited to some pages: review the criterion whole");
        const beyond = new Set(
          added.flatMap((f) => (typeof f?.file === "string" ? placesShowing(f.file, ctx.audit) : [])).filter((p) => !ctx.answersFor(e).includes(p)),
        );
        if (beyond.size) say(`this review is not about ${[...beyond].join(", ")}: a new finding is located on the pages it covers, by their own captures`);
      }
      if (to === "NC") {
        const kept = standing();
        if (!added.length && !kept.length && !own.siteWide)
          say("a non-conformity names at least one finding; to agree with the engine's, the decision is `confirmed`");
        const untouched = before((id) => !ctx.answersFor(e).includes(id));
        item = {
          ...base,
          ...own,
          verdict: to,
          justification: words,
          findings: [...kept, ...added],
          ...(Object.keys(untouched).length ? { pages: { ...untouched, ...own.pages } } : {}),
        } as AdjudicationItem;
      } else {
        if (limited) say(`a ${to} answers for every page of the audit, and this review is limited to some: review the criterion whole`);
        for (const id of findings.keys()) if (!contested.has(id)) contested.set(id, reason);
        item = {
          ...base,
          ...own,
          verdict: to,
          justification: words,
          findings: [],
          // What was examined is what is cited, unless the verdict cites for itself.
          ...(Array.isArray(own.citations) && own.citations.length ? {} : { citations: (given.examined as Evidence[] | undefined) ?? [] }),
          ...(beyond && !text(own.complementaryEvidence) ? { complementaryEvidence: beyond } : {}),
        } as AdjudicationItem;
      }
    }
  }
  if (issues.length) return { issues };
  return {
    issues,
    answer: {
      decision,
      reason,
      contested: [...contested].map(([id, why]) => ({ id, finding: findings.get(id)!, reason: why })),
      examined,
      ...(beyond ? { complementaryEvidence: beyond } : {}),
      ...(verdict ? { verdict } : {}),
      ...(item ? { item } : {}),
    },
  };
}

// ---- what a record rests on ---------------------------------------------------------------------------

/** What each criterion's harvest holds, place by place. What was said of an anchor goes with it, and not
 *  with the others of its class, which the harvest only names. */
function harvestByPlace(audit: AuditResult, standard: StandardId, ids: readonly string[], cwd?: string): Map<string, Map<string, Evidence[]>> {
  const out = new Map<string, Map<string, Evidence[]>>();
  for (const [id, evidence] of evidenceForCriteria(proposed(audit), ids, { standard, ...(cwd ? { cwd } : {}) })) {
    const by = new Map<string, Evidence[]>();
    for (const e of evidence)
      for (const file of new Set([e.file, ...(e.alsoAt ?? []).map((a) => a.slice(0, a.lastIndexOf(":")))])) {
        const place = capturePage(file) ?? SOURCES_PLACE;
        const note = file === e.file && e.note ? { note: e.note } : {};
        by.set(place, [...(by.get(place) ?? []), { file, line: 0, selector: e.selector, snippet: e.snippet, ...note }]);
      }
    out.set(id, by);
  }
  return out;
}

/** The places a decision answers for, each with the identity of what was there. */
function placesOf(
  audit: AuditResult,
  criterion: string,
  pages: readonly string[],
  now: Underlying,
  harvest: ReadonlyMap<string, ReadonlyMap<string, Evidence[]>>,
  cwd?: string,
): Record<string, HumanReviewPlace> {
  return Object.fromEntries(
    pages.map((page): [string, HumanReviewPlace] => {
      const evidence = page === SOURCES_PLACE ? undefined : collectionIdentity(audit, page);
      const statuses = page === SOURCES_PLACE ? [shownStatus(now.run.get(criterion)!)] : (now.at.get(page)?.get(criterion) ?? []);
      const held = { harvest: evidenceFingerprint(harvest.get(criterion)?.get(page) ?? [], cwd ?? ".") };
      return [page, { ...(evidence ? { evidence } : { ...held, ...(page === SOURCES_PLACE ? {} : { page: true as const }) }), statuses }];
    }),
  );
}

/** Hold what was harvested then against the disk now. The captures answer by their own identity
 *  (src/collection.ts); this is for the sources, and for a capture that has none. */
export function refreshHumanReview(audit: AuditResult, cwd?: string): void {
  const review = audit.humanReview;
  if (!review?.records.length) return;
  const pages = new Set(pagesOf(audit).map((p) => p.id));
  const latest = new Map<string, { criterion: string; place: string; harvest: string }>();
  for (const r of review.records)
    for (const { place, then: at, unsure } of recordedPlaces(r, pages)) {
      const key = `${r.criterion}\0${place}`;
      if (at.harvest && !unsure) latest.set(key, { criterion: r.criterion, place, harvest: at.harvest });
      else latest.delete(key);
    }
  // Nothing to compare with: what the audit read is not on this machine.
  const root = cwd ?? ".";
  if (!latest.size || !audit.scope.inputs.some((f) => existsSync(f) || existsSync(join(root, f)))) return;
  const ids = [...new Set([...latest.values()].map((l) => l.criterion))];
  const harvest = harvestByPlace(audit, review.standard as StandardId, ids, cwd);
  const changed = [...latest.values()]
    .filter((l) => !sameEvidence(l.harvest, harvest.get(l.criterion)?.get(l.place) ?? [], root))
    .map(({ criterion, place }) => ({ criterion, place }));
  const { changed: _before, ...rest } = review;
  audit.humanReview = { ...rest, ...(changed.length ? { changed } : {}) };
}

// ---- recording --------------------------------------------------------------------------------------------

/** The day it is, where the auditor is. */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** One application of one set of answers. The answers are part of it: the same person correcting the same
 *  list on the same day has said something else, and the ledger keeps both (`mergeHumanReviews`). */
const sessionId = (manifest: string, date: string, auditor: Auditor, rank: number, answers = ""): string =>
  `r-${createHash("sha256")
    .update([manifest, date, auditor.name, auditor.organisation ?? "", rank, answers].join("\0"))
    .digest("hex")
    .slice(0, 10)}`;

function append(audit: AuditResult, standard: StandardId, session: HumanReviewSession, records: HumanReviewRecord[]): void {
  const before: HumanReview = audit.humanReview?.standard === standard ? audit.humanReview : { v: 1, standard, sessions: [], records: [] };
  audit.humanReview = { ...before, sessions: [...before.sessions, session], records: [...before.records, ...records] };
}

export interface ApplyHumanReviewOptions {
  cwd?: string;
  /** The day to record. Today, unless a test says otherwise. */
  date?: string;
  env?: Record<string, string | undefined>;
}

export interface ApplyHumanReviewResult {
  /** Nothing was recorded, and why. */
  refused?: { code: "agent" | "auditor" | "manifest" | "empty"; detail: string };
  audit: AuditResult;
  session?: HumanReviewSession;
  /** Entries whose answer could not be taken: they stay not reviewed. */
  issues: { criterion: string; why: string[] }[];
  /** Sampled proposals the auditor did not uphold: what makes a wider sample worth drawing. */
  discrepancies: string[];
  /** For the ledger: the auditor's own verdicts. */
  folded?: { adj: AdjudicationFile; accepted: ReadonlySet<string> };
}

/** Record an auditor's answers over the grid they were about. The audit given is never mutated. */
export function applyHumanReview(audit: AuditResult, file: HumanReviewFile, opts: ApplyHumanReviewOptions = {}): ApplyHumanReviewResult {
  const { cwd } = opts;
  const no = (code: NonNullable<ApplyHumanReviewResult["refused"]>["code"], detail: string): ApplyHumanReviewResult => ({
    audit,
    refused: { code, detail },
    issues: [],
    discrepancies: [],
  });
  const agent = agentSession(opts.env);
  if (agent) return no("agent", agent);
  const auditor = auditorOf({ auditor: file.auditor });
  if (!auditor) return no("auditor", "");
  const { standard } = file;
  const scope = readAdjudicationScope(file.scope);
  const sampling = file.mode === "sampling" && file.selection ? { size: file.selection.size, seed: file.selection.seed } : undefined;
  const { file: expected, built } = buildHumanReview(audit, {
    standard,
    ...(cwd ? { cwd } : {}),
    ...(scope ? { scope } : {}),
    ...(sampling ? { sampling } : {}),
  });
  if (expected.manifest !== file.manifest || expected.mode !== file.mode) return no("manifest", expected.manifest.slice(0, 19));

  const bare = proposed(audit);
  const everywhere = [...pagesOf(bare).map((p) => p.id), SOURCES_PLACE];
  const inScope = scopedPageFilter(scope);
  const pageAt = new Map(expected.places.map((p) => [p.id, p.page ?? SOURCES_PLACE]));
  const rows = new Map(finalVerdicts(bare, standard).map((v) => [v.id, v]));
  // An NC, and the whole of a validation, answer for every page; a drawn place for itself.
  const drawn = (e: HumanReviewEntry): boolean => !!sampling && rows.get(e.criterion)!.status !== "NC";
  const answersFor = (e: HumanReviewEntry): string[] =>
    drawn(e) ? [...new Set(e.places.map((p) => pageAt.get(p)!))] : inScope ? everywhere.filter((p) => p !== SOURCES_PLACE && inScope(p)) : everywhere;
  const ctx: ReadContext = {
    audit: bare,
    standard,
    ...(cwd ? { cwd } : {}),
    auditor,
    built,
    rows,
    citable: citableFile(bare, cwd),
    words: modelWords(bare, standard),
    unsupported: new Set(unsupportedVerdicts(bare, standard, cwd).keys()),
    answersFor,
  };

  const given = new Map<string, Record<string, unknown>[]>();
  const issues: ApplyHumanReviewResult["issues"] = [];
  const known = new Set(expected.entries.map((e) => e.id));
  for (const e of file.entries as unknown[]) {
    const id = (e as { id?: unknown } | null)?.id;
    if (typeof id !== "string" || !known.has(id)) issues.push({ criterion: String(id), why: ["not part of this review"] });
    else given.set(id, [...(given.get(id) ?? []), e as Record<string, unknown>]);
  }
  const answers = new Map<string, Answer>();
  for (const e of expected.entries) {
    const got = given.get(e.id) ?? [];
    if (got.length > 1) issues.push({ criterion: e.criterion, why: [`answered ${got.length} times`] });
    if (got.length !== 1 || !text(got[0]!.decision)) {
      // A reason with no decision is an answer somebody believes they gave.
      if (got.length === 1 && text(got[0]!.reason)) issues.push({ criterion: e.criterion, why: ["a reason, and no decision"] });
      continue;
    }
    const { answer, issues: wrong } = readDecision(e, got[0]!, ctx);
    if (answer) answers.set(e.criterion, answer);
    else issues.push({ criterion: e.criterion, why: wrong });
  }

  // THE AUDITOR'S OWN VERDICTS, through the very fold an adjudication goes through. One the gate turns
  // down is put aside whole, and the others are folded without it.
  let next = structuredClone(bare);
  let folded: ApplyHumanReviewResult["folded"];
  for (;;) {
    const items = [...answers.values()].flatMap((a) => (a.item ? [structuredClone(a.item)] : []));
    if (!items.length) break;
    const ids = items.map((i) => i.criteriaId);
    const adj: AdjudicationFile = {
      tool: "ultra11y",
      kind: "adjudication",
      schemaVersion: 1,
      standard,
      auditDate: audit.date,
      scope: { criteria: ids },
      items,
    };
    hydrateAdjudication(adj, bare, { ...(cwd ? { cwd } : {}), reopen: ids });
    const fold = applyAdjudication(bare, adj, { cwd, reopen: ids });
    const wrong = new Set([...fold.rejectedCriteria, ...fold.refusals.map((r) => r.criterion)]);
    if (wrong.size) {
      // Whatever the fold refused, an answer goes with it: the next pass always has fewer.
      const refused = [...wrong].filter((id) => answers.get(id)?.item);
      for (const id of refused.length ? refused : ids) {
        const why = fold.issues.filter((x) => x.startsWith(`criterion ${id}:`) || x.startsWith(`criterion ${id},`));
        issues.push({
          criterion: id,
          why: why.length ? why : ["the evidence gate refused the verdict: say in `complementaryEvidence` what you observed yourself"],
        });
        answers.delete(id);
      }
      continue;
    }
    next = fold.audit;
    // What stood already is not found twice.
    const had = new Set(bare.findings.map(findingId));
    next.findings = [...next.findings.slice(0, bare.findings.length), ...next.findings.slice(bare.findings.length).filter((f) => !had.has(findingId(f)))];
    if (bare.adjudicated) next.adjudicated = bare.adjudicated;
    else delete next.adjudicated;
    folded = { adj, accepted: new Set(ids) };
    break;
  }
  if (!answers.size) return { ...no("empty", ""), issues };

  if (audit.humanReview) next.humanReview = audit.humanReview;
  const now = underlying(next, standard);
  const harvest = harvestByPlace(next, standard, [...answers.keys()], cwd);
  const date = opts.date ?? localDay();
  const answered = [...answers.keys()].map((criterion) => {
    const { decision, reason, contested, examined, complementaryEvidence, revision, pages } = given.get(`${standard}:${criterion}`)![0]!;
    return [criterion, decision, reason, contested, examined, complementaryEvidence, revision, pages];
  });
  const session = sessionId(file.manifest, date, auditor, audit.humanReview?.sessions.length ?? 0, JSON.stringify(answered));
  const offered = new Map(expected.entries.map((e) => [e.criterion, e]));
  const records = [...answers].map(([criterion, a]): HumanReviewRecord => {
    const e = offered.get(criterion)!;
    const was = rows.get(criterion)!;
    const row = now.run.get(criterion)!;
    return {
      session,
      criterion,
      decision: a.decision,
      reason: a.reason,
      proposal: proposalOf(was),
      ...(a.verdict ? { verdict: a.verdict } : {}),
      ...(a.contested.length ? { contested: a.contested.map((c) => contestOf(c.finding, c.reason, cwd)) } : {}),
      status: shownStatus(row),
      seen: row.occurrences.map(reviewFindingId),
      on: placesOf(next, criterion, answersFor(e), now, harvest, cwd),
      ...(a.examined.length ? { examined: a.examined.map((c) => ({ ...c, file: portableFile(c.file, cwd ?? ".") })) } : {}),
      ...(a.complementaryEvidence ? { complementaryEvidence: a.complementaryEvidence } : {}),
    };
  });
  const count = (d: HumanDecision): number => records.filter((r) => r.decision === d).length;
  const read = new Set(records.flatMap((r) => offered.get(r.criterion)!.places.map((p) => `${r.criterion}@${p}`)));
  const { selection } = expected;
  const entry: HumanReviewSession = {
    id: session,
    mode: file.mode,
    date,
    auditor,
    standardVersion: expected.standardVersion,
    manifest: file.manifest,
    ...(expected.scope ? { scope: expected.scope } : {}),
    ...(selection ? { selection: { ...selection, unread: selection.unread.filter((u) => !read.has(u)) } } : {}),
    counts: { offered: expected.entries.length, confirmed: count("confirmed"), contested: count("contested"), revised: count("revised"), open: count("open") },
    notReviewed: expected.entries.filter((e) => !answers.has(e.criterion)).map((e) => e.criterion),
  };
  append(next, standard, entry, records);
  refreshHumanReview(next, cwd);
  return {
    audit: next,
    session: entry,
    issues,
    discrepancies: records.filter((r) => r.decision === "contested" || r.decision === "revised" || r.contested?.length).map((r) => r.criterion),
    ...(folded ? { folded } : {}),
  };
}

const proposalOf = (v: FinalVerdict): HumanReviewRecord["proposal"] => {
  const status = v.provisional ? "NA" : shownStatus(v);
  // An abstention on the other pages signs the row of a proof it did not make: the findings say whose
  // it is.
  const proven = status === "NC" && v.occurrences.length > 0 && v.occurrences.every(isEngines);
  const by = proven ? "engine" : (v.decidedBy ?? (status === "manual" ? undefined : "engine"));
  return {
    status,
    ...(by ? { by } : {}),
    ...(v.justification ? { justification: v.justification } : {}),
    findings: v.occurrences.map(reviewFindingId),
  };
};

const contestOf = (f: Finding, reason: string, cwd?: string): HumanReviewContest => ({
  id: reviewFindingId(f),
  ruleId: f.ruleId,
  file: portableFile(f.file, cwd ?? "."),
  line: f.line,
  selector: f.selectorHint,
  message: f.message,
  reason,
});

/** The verdicts a named human gave through an ordinary adjudication (`decidedBy: "human"`), recorded
 *  like the others: what they rest on can then be seen to change. `before` is the audit they were
 *  folded on, `after` the one the fold returned. */
export function recordHumanVerdicts(
  before: AuditResult,
  after: AuditResult,
  adj: AdjudicationFile,
  accepted: ReadonlySet<string>,
  opts: { cwd?: string; date?: string } = {},
): void {
  const items = adj.items.filter((it) => accepted.has(it.criteriaId) && it.verdict !== null && it.decidedBy === "human" && auditorOf(it));
  if (!items.length) return;
  const { standard } = adj;
  const was = new Map(finalVerdicts(proposed(before), standard).map((v) => [v.id, v]));
  const now = underlying(after, standard);
  const harvest = harvestByPlace(
    after,
    standard,
    items.map((it) => it.criteriaId),
    opts.cwd,
  );
  // Limited to some pages, a ruling answers for those, and for the sources where it found something.
  const limited = limitedPages(before, readAdjudicationScope(adj.scope), opts.cwd);
  const placesFor = (it: AdjudicationItem): string[] => {
    const pages = pagesOf(after).map((p) => p.id);
    if (!limited) return [...pages, SOURCES_PLACE];
    const inSources = (it.findings ?? []).some((f) => typeof f?.file === "string" && !capturePage(f.file));
    return [...pages.filter((p) => limited.has(p)), ...(inSources ? [SOURCES_PLACE] : [])];
  };
  // Shared out between its pages, the verdict says so first: the auditor's words are the page's.
  const ownWords = (it: AdjudicationItem): string => {
    const said = text(it.justification);
    const page = limited ? Object.values(it.pages ?? {}).map((p) => text(p.justification)) : [];
    return page.find((p) => p && said.endsWith(p)) ?? said;
  };
  const date = opts.date ?? localDay();
  const manifest = `sha256:${createHash("sha256").update(JSON.stringify(items)).digest("hex")}`;
  if (before.humanReview) after.humanReview ??= before.humanReview;
  const byAuditor = new Map<string, { auditor: Auditor; items: AdjudicationItem[] }>();
  for (const it of items) {
    const auditor = auditorOf(it)!;
    const key = `${auditor.name}\0${auditor.organisation ?? ""}`;
    byAuditor.set(key, { auditor, items: [...(byAuditor.get(key)?.items ?? []), it] });
  }
  for (const { auditor, items: own } of byAuditor.values()) {
    const id = sessionId(manifest, date, auditor, after.humanReview?.sessions.length ?? 0);
    // An abstention rules nothing. With the outcome of some pages it is their verdict, and the rest is
    // as open as before (src/human-overlay.ts).
    const abstains = (it: AdjudicationItem): boolean => normalizeVerdict(it.verdict) === "manual" && !Object.keys(it.pages ?? {}).length;
    const records = own.map((it): HumanReviewRecord => {
      const row = now.run.get(it.criteriaId)!;
      const proposal = was.get(it.criteriaId);
      return {
        session: id,
        criterion: it.criteriaId,
        decision: abstains(it) ? "open" : "revised",
        reason: ownWords(it) || it.findings?.[0]?.message || "",
        proposal: proposal ? proposalOf(proposal) : { status: "manual", findings: [] },
        verdict: normalizeVerdict(it.verdict) ?? "manual",
        status: shownStatus(row),
        seen: row.occurrences.map(reviewFindingId),
        on: placesOf(after, it.criteriaId, placesFor(it), now, harvest, opts.cwd),
        ...(text(it.complementaryEvidence) ? { complementaryEvidence: text(it.complementaryEvidence) } : {}),
      };
    });
    append(
      after,
      standard,
      {
        id,
        mode: "validation",
        date,
        auditor,
        standardVersion: loadPack(standard).baseVersion,
        manifest,
        counts: {
          offered: own.length,
          confirmed: 0,
          contested: 0,
          revised: own.filter((it) => !abstains(it)).length,
          open: own.filter(abstains).length,
        },
        notReviewed: [],
      },
      records,
    );
  }
}

/** Two histories as one: the sessions of both, each once, the older file's first. */
export function mergeHumanReviews(a: HumanReview | undefined, b: HumanReview | undefined): HumanReview | undefined {
  if (!a || !b || a.standard !== b.standard) return b ?? a;
  const had = new Set(a.sessions.map((s) => s.id));
  const fresh = b.sessions.filter((s) => !had.has(s.id));
  const ids = new Set(fresh.map((s) => s.id));
  return { v: 1, standard: a.standard, sessions: [...a.sessions, ...fresh], records: [...a.records, ...b.records.filter((r) => ids.has(r.session))] };
}
