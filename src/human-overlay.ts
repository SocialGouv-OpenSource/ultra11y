// WHAT NAMED HUMANS DECIDED, LAID OVER THE GRID (#271).
//
// The engine proves, a model proposes, a named auditor decides. The first two write the grid; the
// third used to be able to write only where the grid was open, so nobody could confirm a criterion
// the engine had settled and no grid could ever be human through and through. Human decisions are
// therefore a layer of their own: what was proposed stays under it, whole, with who proposed it.
//
// This module reads the layer. `finalVerdicts` (src/standards/derive.ts) calls it last, so every
// document, count and rate sees the same result. src/human-review.ts writes it.
//
// WHAT A DECISION DOES TO THE GRID:
//  - `confirmed`: nothing moves. The row says who confirmed it. An absence the engine only proposed
//    becomes the « not applicable » that was confirmed.
//  - `contested` or `open` on a C or an NA: the row goes back to « to assess ». A conformity somebody
//    competent disputes is not one that can be published.
//  - `contested` on a non-conformity: the contested occurrences are charged no more. The criterion
//    stays non-conforming while another stands; otherwise it is « to assess », NEVER conforming: to
//    say that a proof is wrong is not to say that the page is right.
//  - `revised`: the auditor's own verdict, which went through the evidence gate like any other. It is
//    the only way from a contested non-conformity to a conformity.
//  - `open` on a non-conformity: it stays, proposed and confirmed by nobody. So does one the engine
//    proved under an auditor's abstention, or under a conformity they gave for the other pages.
//
// WHEN THE EVIDENCE MOVES, A DECISION LOSES WHAT IT GRANTED AND KEEPS WHAT IT WITHHELD. The proof it
// had contested is back, and the conformity it had questioned stays to assess. Page by page: a new
// capture of one page says nothing of the others.
import { createHash } from "node:crypto";
import type { AgentFinding } from "./adjudicate.js";
import { elementOf, placeId } from "./baseline.js";
import { collectionIdentity, uncollectedPages } from "./collection.js";
import { pagesOf, shownStatus } from "./pages.js";
import { isPersonName } from "./util.js";
import { PAGES_DIR } from "./snapshot.js";
import { type FinalVerdict, finalVerdicts } from "./standards/derive.js";
import { CORE_KEY, loadPack } from "./standards/registry.js";
import type {
  AuditResult,
  Auditor,
  CollectionDiagnostic,
  DecidedBy,
  Finding,
  HumanMark,
  HumanOutdatedCause,
  HumanReview,
  HumanReviewPlace,
  HumanReviewRecord,
  HumanReviewSession,
  Status,
} from "./types.js";
import { INAPPLICABLE_STATUS } from "./types.js";

/** The place of what belongs to no capture. No page can take it: an id holds no slash. */
export const SOURCES_PLACE = "/sources";
/** What it was called before, which a page could be called too. */
const SHARED_PLACE = "sources";

/** The places a record answers for, under the names used now. One written when the sources and a page
 *  called `sources` had a single place said nothing of which of the two it was about: where there is such
 *  a page, it holds for neither (`unsure`). */
export function recordedPlaces(record: HumanReviewRecord, pages: ReadonlySet<string>): { place: string; then: HumanReviewPlace; unsure?: true }[] {
  return Object.entries(record.on).flatMap(([place, then]) => {
    if (place !== SHARED_PLACE || then.evidence || then.page) return [{ place, then }];
    return pages.has(place) ? [place, SOURCES_PLACE].map((p) => ({ place: p, then, unsure: true as const })) : [{ place: SOURCES_PLACE, then }];
  });
}

const posix = (file: string): string => file.replace(/\\/g, "/");

/** The page a file was captured for, whichever of its files it is. */
export function capturePage(file: string): string | undefined {
  const path = `/${posix(file)}`;
  const at = path.lastIndexOf(`/${PAGES_DIR}/`);
  const rest = at < 0 ? [] : path.slice(at + PAGES_DIR.length + 2).split("/");
  return rest.length > 1 ? rest[0] : undefined;
}

/** THE ID A FINDING IS WRITTEN DOWN UNDER: in a report and its trial, a reading, a review, the ledger. A
 *  capture is named by its published path, never by this machine's. `f-<where, and the test>`, then
 *  `-<the element>` for a judgement that quotes it (`elementOf`). Ids written before that second part
 *  existed stop at the first: `namedIn` reads both. */
export function reviewFindingId(f: Finding): string {
  const file = posix(f.file);
  const at = file.lastIndexOf(`${PAGES_DIR}/`);
  const place = createHash("sha256")
    .update(`${placeId({ ...f, file: at >= 0 ? file.slice(at) : file })}|${f.normativeRef ?? ""}`)
    .digest("hex")
    .slice(0, 12);
  const element = elementOf(f);
  return `f-${place}${element ? `-${element}` : ""}`;
}

/** The same id, for a finding as its judge wrote it. `file`: its path, where it is to be spelled otherwise. */
export function judgedFindingId(criteriaId: string, f: AgentFinding, file = f.file): string {
  const ref = typeof f.normativeRef === "string" ? f.normativeRef.trim() : "";
  const place = { ruleId: `agent:${criteriaId}`, criteriaId, file, line: f.line, col: 1, selectorHint: f.selector ?? "" };
  return reviewFindingId({ ...place, snippet: f.snippet ?? "", ...(ref ? { normativeRef: ref } : {}) } as Finding);
}

/** WHICH OF THESE FINDINGS A RECORDED ID NAMES. One: that is the finding. None: it is about another. Several:
 *  the id was written before ids told the elements of one line apart, nothing says which was meant, and
 *  whatever was recorded under it is applied to none of them. */
export function namedIn(id: string, ids: Iterable<string>): string[] {
  const all = new Set(ids);
  return all.has(id) ? [id] : [...all].filter((x) => x.startsWith(`${id}-`));
}

/** The id as it was written before it said which element of its line it is about. */
const withoutElement = (id: string): string => id.slice(0, 14);

/** Is this finding one of those recorded? Under an older id it is when it is the only one that id can name,
 *  or when that id was recorded once for each of those it can: they were all meant. */
function isRecorded(recorded: readonly string[], id: string, ids: readonly string[]): boolean {
  if (recorded.includes(id)) return true;
  const times = recorded.filter((r) => r === withoutElement(id)).length;
  if (!times) return false;
  const named = namedIn(withoutElement(id), ids);
  return named.includes(id) && times >= named.length;
}

/** The statuses a decision was about, as the grid showed them. One recorded before « not applicable » had a
 *  status of its own there says `C` for both: what was confirmed or ruled tells which it was on the run,
 *  and so does an absence of the whole run on each of its pages. */
function shownThen(record: HumanReviewRecord, recorded: readonly Status[]): readonly Status[] {
  const said = record.decision === "confirmed" ? record.proposal.status : record.decision === "revised" ? record.verdict : undefined;
  return said === "NA" ? recorded.map((s) => (s === "C" ? "NA" : s)) : recorded;
}

/** One record that governs one place, and whether what it rests on is still there. */
interface Governing {
  record: HumanReviewRecord;
  /** What the place held then. */
  then: HumanReviewPlace;
  session: HumanReviewSession;
  /** Its rank: records are only ever appended. */
  order: number;
  stale: HumanOutdatedCause[];
}

interface Layer {
  pages: string[];
  /** The pages of the required sample nobody captured: no decision answers for them. */
  absent: string[];
  /** Page id → the states that are its own. */
  states: Map<string, string[]>;
  /** Criterion → place → the record that governs it. */
  by: Map<string, Map<string, Governing>>;
}

const layers = new WeakMap<HumanReview, { collection: CollectionDiagnostic | undefined; pages: unknown; layer: Layer }>();

/** The layer of an audit. Every view of it shares the review and the collection, so one is built for
 *  all the pages of a report. */
function layerOf(audit: AuditResult, review: HumanReview): Layer {
  const { collection, pages: declared } = audit.scope;
  const built = layers.get(review);
  if (built && built.collection === collection && built.pages === declared) return built.layer;
  const scopes = pagesOf(audit);
  const pages = scopes.map((p) => p.id);
  const known = new Set(pages);
  const states = new Map(scopes.map((p) => [p.id, scopes.filter((x) => x.parent === p.id).map((x) => x.id)]));
  const sessions = new Map(review.sessions.map((s) => [s.id, s]));
  const version = loadPack(review.standard).baseVersion;
  const changed = new Set((review.changed ?? []).map((c) => `${c.criterion}\0${c.place}`));
  const by: Layer["by"] = new Map();
  for (const [order, record] of review.records.entries()) {
    const session = sessions.get(record.session);
    // An unnamed decision is nobody's, whatever the file says.
    if (!session || !isPersonName(session.auditor?.name)) continue;
    const places = by.get(record.criterion) ?? new Map<string, Governing>();
    by.set(record.criterion, places);
    for (const { place, then, unsure } of recordedPlaces(record, known)) {
      const stale: HumanOutdatedCause[] = [];
      if (session.standardVersion !== version) stale.push("standard");
      const moved = place !== SOURCES_PLACE && collectionIdentity(audit, place) !== then.evidence;
      if (unsure || moved || changed.has(`${record.criterion}\0${place}`)) stale.push("evidence");
      const before = places.get(place);
      // A sample that agrees adds nothing to a validation that still holds, and takes nothing from it.
      const redundant =
        session.mode === "sampling" &&
        record.decision === "confirmed" &&
        before?.session.mode === "validation" &&
        !before.stale.length &&
        String(before.then.statuses) === String(then.statuses);
      if (!redundant) places.set(place, { record, then, session, order, stale });
    }
  }
  const layer = { pages, absent: uncollectedPages(audit).filter((p) => !pages.includes(p)), states, by };
  layers.set(review, { collection, pages: declared, layer });
  return layer;
}

/** The review of an audit under a standard. The core publishes no rate and has none. */
export const reviewOf = (audit: AuditResult, standard: string): HumanReview | undefined =>
  standard !== CORE_KEY && audit.humanReview?.standard === standard && audit.humanReview.records.length ? audit.humanReview : undefined;

/** The places of each criterion somebody reviewed on evidence that has not moved since. */
export function reviewedPlaces(audit: AuditResult, standard: string): Map<string, Set<string>> {
  const review = reviewOf(audit, standard);
  if (!review) return new Map();
  return new Map([...layerOf(audit, review).by].map(([id, places]) => [id, new Set([...places].filter(([, g]) => !g.stale.length).map(([p]) => p))]));
}

const sameAuditor = (a: Auditor, b: Auditor): boolean => a.name === b.name && a.organisation === b.organisation;

/** Confirmed for good: in a complete validation, on evidence that has not moved. */
export const isValidated = (mark: HumanMark | undefined): boolean => mark?.state === "confirmed" && mark.mode === "validation";

/** Is this decision partial for want of pages nobody captured, and of nothing else? There is then
 *  nothing more to ask of whoever made it. */
export const isReadWhole = (audit: AuditResult, mark: HumanMark | undefined): boolean =>
  mark?.state === "partial" && !!mark.places?.length && mark.places.every((p) => uncollectedPages(audit).includes(p));

/** Does a named human answer for this status, as a rate requires: by a validation that stands, or by a
 *  verdict recorded before reviews were. */
export const humanAnswers = (row: { decidedBy?: DecidedBy; human?: HumanMark }): boolean => (row.human ? isValidated(row.human) : row.decidedBy === "human");

/** Who answers for a status: the auditor once they have validated it, whoever proposed it before. */
export const answeredBy = (row: { decidedBy?: DecidedBy; human?: HumanMark }): DecidedBy | undefined => (isValidated(row.human) ? "human" : row.decidedBy);

/** The human decisions over one row, as the derivation left it. `alone`: the page without its states. */
export function withHumanDecisions(audit: AuditResult, standard: string, rows: FinalVerdict[], pageId?: string, alone = false): FinalVerdict[] {
  const review = reviewOf(audit, standard);
  if (!review) return rows;
  const layer = layerOf(audit, review);
  const known = new Set(layer.pages);
  const placeOf = (f: Finding): string => {
    const page = f.page ?? capturePage(f.file);
    return page !== undefined && known.has(page) ? page : SOURCES_PLACE;
  };
  const here = pageId === undefined ? layer.pages : [pageId, ...(alone ? [] : (layer.states.get(pageId) ?? []))];
  return rows.map((row) => {
    const places = layer.by.get(row.id);
    return places ? unread(decided(row, places, here, placeOf, pageId, pageId === undefined ? layer.absent : []), review) : row;
  });
}

/** A verdict recorded by a review limited to other pages holds here as it was proposed, by whoever had
 *  proposed it: the auditor did not read this page, and nothing is signed for them. */
function unread(row: FinalVerdict, review: HumanReview): FinalVerdict {
  if (row.human || row.decidedBy !== "human") return row;
  const { auditor: _who, decidedBy: _by, ...rest } = row;
  const by = review.records.find((r) => r.criterion === row.id)!.proposal.by;
  return by === "human" ? row : { ...rest, ...(by ? { decidedBy: by } : {}) };
}

function decided(
  row: FinalVerdict,
  places: ReadonlyMap<string, Governing>,
  here: readonly string[],
  placeOf: (f: Finding) => string,
  pageId: string | undefined,
  absent: readonly string[],
): FinalVerdict {
  const at = [...new Set([...here, ...row.occurrences.map(placeOf), ...(pageId === undefined && places.has(SOURCES_PLACE) ? [SOURCES_PLACE] : [])])];
  const governing = at.flatMap((place) => {
    const g = places.get(place);
    return g ? [{ place, ...g }] : [];
  });
  if (!governing.length) return row;
  const latest = governing.reduce((a, b) => (b.order > a.order ? b : a));
  const missing = at.filter((p) => !places.has(p));
  const stale = new Map<string, Set<HumanOutdatedCause>>();
  const lapse = (place: string, why: HumanOutdatedCause): void => void stale.set(place, (stale.get(place) ?? new Set()).add(why));
  for (const g of governing) for (const why of g.stale) lapse(g.place, why);
  // The grid under the decision is no longer the one it was about.
  const now = shownStatus(row);
  // A page's status was recorded on the page; its states' records say theirs.
  const about = governing.find((g) => g.place === pageId) ?? latest;
  const was = shownThen(about.record, pageId === undefined ? [about.record.status] : about.then.statuses);
  // Other evidence explains another status: the cause is said once.
  if (!was.includes(now) && !stale.size) lapse(about.place, "status");
  // Not applicable to the run, it is on none of its pages: one that was found conforming, or failing,
  // was another answer, whoever confirmed the other pages since.
  if (pageId === undefined && now === "NA")
    for (const g of governing) {
      const then = shownThen(g.record, g.then.statuses);
      if (!g.stale.length && !then.includes("NA") && then.some((s) => s === "C" || s === "NC")) lapse(g.place, "status");
    }
  const ids = new Map(row.occurrences.map((f) => [f, reviewFindingId(f)]));
  const all = [...ids.values()];
  const contests = (f: Finding): boolean => isRecorded(places.get(placeOf(f))?.record.contested?.map((c) => c.id) ?? [], ids.get(f)!, all);
  for (const [f, id] of ids) {
    const g = places.get(placeOf(f));
    // One they contested, and nothing says it is this one rather than its neighbour, is to be asked again.
    const unsure = !!g?.record.contested?.some((c) => c.id !== id && c.id === withoutElement(id)) && !contests(f);
    if (g && (unsure || !isRecorded(g.record.seen, id, all))) lapse(placeOf(f), "findings");
  }
  const holds = (g: { place: string }): boolean => !stale.has(g.place);
  const whole = !stale.size && !missing.length;

  const mark = (state: HumanMark["state"]): HumanMark => {
    const { record, session } = latest;
    const auditors = governing.map((g) => g.session.auditor).filter((a, i, all) => all.findIndex((b) => sameAuditor(a, b)) === i);
    const concerned = state === "outdated" ? [...stale.keys()] : state === "partial" ? [...missing, ...absent] : [];
    return {
      state,
      decision: record.decision,
      mode: session.mode,
      ...(record.proposal.by ? { proposedBy: record.proposal.by } : {}),
      auditor: session.auditor,
      ...(auditors.length > 1 ? { auditors } : {}),
      date: session.date,
      reason: record.reason,
      ...(state === "outdated" ? { why: [...new Set([...stale.values()].flatMap((w) => [...w]))] } : {}),
      ...(concerned.length ? { places: concerned } : {}),
    };
  };
  /** The mark of a row whose status stands. `proof`: it is a non-conformity, and one that stands under a
   *  verdict that was none (an abstention, a conformity given for the other pages) is the engine's:
   *  nobody confirmed it. */
  const standing = (proof = false): HumanMark["state"] =>
    stale.size
      ? "outdated"
      : missing.length || absent.length
        ? "partial"
        : governing.some((g) => g.record.decision === "open" || (proof && g.record.decision === "revised" && g.record.verdict !== "NC"))
          ? "open"
          : governing.some((g) => g.session.mode === "sampling")
            ? "sampled"
            : "confirmed";
  const toAssess = (over: Partial<FinalVerdict> = {}): FinalVerdict => {
    const { inapplicable: _absence, decidedBy: _by, auditor: _who, provisional: _proposed, ...open } = row;
    const withheld = governing.find((g) => g.record.decision === "contested") ?? latest;
    const state = stale.size ? "outdated" : withheld.record.decision === "open" ? "open" : "contested";
    return {
      ...open,
      status: "manual",
      occurrences: [],
      recommendations: row.recommendations,
      justification: withheld.record.reason,
      ...over,
      human: mark(state),
    };
  };

  if (row.status === "NC") {
    // Contested, and still so where it was found: elsewhere, the proof is back.
    const isContested = (f: Finding): boolean => holds({ place: placeOf(f) }) && contests(f);
    const left = row.occurrences.filter((f) => !isContested(f));
    // A non-conformity of the whole site has no occurrence to contest: its status is.
    const disputes = latest.record.decision === "contested" || (latest.record.decision === "revised" && latest.record.verdict !== "NC");
    const global = !row.occurrences.length && whole && disputes;
    if (left.length || (!row.occurrences.length && !global)) {
      const gone = new Set(row.occurrences.filter((f) => !left.includes(f)));
      return { ...row, occurrences: left, findings: row.findings.filter((f) => !gone.has(f)), human: mark(standing(true)) };
    }
    const { verdict } = latest.record;
    if (latest.record.decision === "revised" && (verdict === "C" || verdict === "NA") && whole)
      return {
        ...row,
        status: INAPPLICABLE_STATUS,
        ...(verdict === "NA" ? { inapplicable: true } : {}),
        justification: latest.record.reason,
        findings: row.recommendations,
        occurrences: [],
        decidedBy: "human",
        auditor: latest.session.auditor,
        human: mark(standing()),
      };
    return toAssess({ findings: row.recommendations });
  }
  if (row.status === "C") {
    if (governing.some((g) => g.record.decision === "contested" || g.record.decision === "open")) return toAssess();
    // Granted by a person on evidence that is no longer there: nobody grants it now.
    if (stale.size && row.decidedBy === "human") return toAssess();
    return { ...row, human: mark(standing()) };
  }
  // AN ABSENCE THE ENGINE PROPOSED, AND SOMEBODY CONFIRMED.
  if (row.provisional && latest.record.decision === "confirmed" && latest.record.verdict === "NA") {
    if (!whole) return { ...row, human: mark(standing()) };
    const { provisional: _proposed, ...rest } = row;
    return { ...rest, status: INAPPLICABLE_STATUS, inapplicable: true, human: mark(standing()) };
  }
  // Still open: the decision says who looked, and settles nothing there.
  if (latest.record.decision === "confirmed" && !stale.size) return row;
  // A verdict on some of the pages leaves the others to whoever comes next.
  const partial = latest.record.decision === "revised" && missing.length > 0;
  return { ...row, human: mark(stale.size ? "outdated" : partial ? "partial" : latest.record.decision === "contested" ? "contested" : "open") };
}

/** The occurrences a standing decision took out of the grid, each with the words of whoever contested it. */
export function contestedFindings(
  audit: AuditResult,
  standard: string,
  before: readonly FinalVerdict[],
  after: readonly FinalVerdict[],
): { finding: Finding; note: string }[] {
  const review = reviewOf(audit, standard);
  if (!review) return [];
  const sessions = new Map(review.sessions.map((s) => [s.id, s]));
  const now = new Map(after.map((v) => [v.id, new Set(v.occurrences)]));
  return before.flatMap((v) => {
    const ids = v.occurrences.map(reviewFindingId);
    return v.occurrences
      .filter((f) => ![...(now.get(v.id) ?? [])].some((x) => reviewFindingId(x) === reviewFindingId(f)))
      .map((f) => {
        const id = reviewFindingId(f);
        const said = review.records.flatMap((r) =>
          r.criterion === v.id ? (r.contested ?? []).filter((c) => namedIn(c.id, ids).includes(id)).map((c) => ({ c, s: sessions.get(r.session) })) : [],
        );
        const last = said.at(-1);
        return { finding: { ...f, criteriaId: v.id }, note: last ? `${last.s?.auditor.name ?? ""}, ${last.s?.date ?? ""} — ${last.c.reason}` : "" };
      });
  });
}

/** The criteria a named human has settled, one way or the other, on evidence that has not moved: no
 *  model's reading may change them. A sample, or a review of some of the pages, settles nothing. */
export function humanlyDecided(audit: AuditResult, standard: string): Set<string> {
  if (!reviewOf(audit, standard)) return new Set();
  return new Set(
    finalVerdicts(audit, standard).flatMap((v) =>
      v.human && (["confirmed", "contested", "open"].includes(v.human.state) || isReadWhole(audit, v.human)) ? [v.id] : [],
    ),
  );
}
