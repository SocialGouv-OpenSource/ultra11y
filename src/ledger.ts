// The VERDICT LEDGER — how a judgment criterion stays decided without paying a model again.
//
// The engine can decide only a handful of criteria outright; the rest are judgment calls that
// an agent adjudicates from harvested evidence (src/adjudicate.ts). That worked in a session
// and nowhere else: every other run — a CI job, a nightly report, a colleague's checkout —
// started from zero and published « to assess », because a verdict lived only in the
// `audit-latest.json` that one run produced.
//
// The ledger is that verdict, written down where it can be reviewed: a small file committed to
// the audited repository, holding one entry per adjudicated criterion with its justification,
// its citations and — the part that makes it trustworthy — a FINGERPRINT of the evidence it was
// ruled against. Replaying it is not a cache lookup: each entry is rebuilt into an ordinary
// adjudication and folded through `applyAdjudication`, so the same coverage checks, the same
// citation matching and the same content-level re-grounding decide whether it still stands.
// A verdict nobody can prove is refused in CI exactly as it would be in a session.
//
// Staleness is the reason the fingerprint exists. When the code under a criterion changes, the
// evidence the agent read changes with it, the fingerprint stops matching, and the verdict is
// dropped as STALE — the criterion returns to « to assess » saying so. The alternative, a
// verdict that silently outlives the code it described, is the one failure mode a conformance
// deliverable cannot afford.
//
// The fingerprint deliberately ignores LINE NUMBERS. Grounding already tolerates ±10 lines of
// drift (a citation that moved is still the same citation), so hashing line numbers would
// invalidate every verdict in a file the moment someone added a comment at the top — punishing
// a formatting change like a semantic one. It hashes what the agent actually read: the file, the
// selector, the normalised snippet, and what the harvester said beside them, its measurements
// and what is volatile aside (`contextOf`). An entry recorded before that last part was counted is read by `verdictStillHolds`.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

import {
  type AdjudicationFile,
  type AdjudicationItem,
  type AgentFinding,
  adjudicationLimits,
  auditorOf,
  buildAdjudicationWorklist,
  evidenceOf,
  failuresOf,
  foundElsewhere,
  gatedPageFindings,
  type Evidence,
  jointRuler,
  normalizeVerdict,
  pageJustification,
  pageNotShown,
  type PageVerdict,
  readCitation,
  resolveAdjudicationScope,
} from "./adjudicate.js";
import { fileOnPage, pagesOf } from "./pages.js";
import { PAGES_DIR, snapshotPageId } from "./snapshot.js";
import { CORE, type StandardId } from "./standards/index.js";
import { pageFailures, reconciled, releasedRefs, withdrawFromPages } from "./refute.js";
import { groundFinding } from "./grounding.js";
import { judgedFindingId, namedIn } from "./human-overlay.js";
import { mergeHumanReviews } from "./human-review.js";
import type { AuditResult, Auditor, HumanReview, PageScope, VerdictRefusal, VerdictSupport, Withdrawal } from "./types.js";
import { SCHEMA_VERSION } from "./types.js";
import { repoRelative } from "./util.js";
import { recordedSupport } from "./verdict-support.js";
import type { VerifyItem } from "./verify.js";

/** Where a ledger lives by default, relative to the audited repository root. Committed on
 *  purpose: a verdict is a claim about this codebase, so it belongs in review alongside it. */
export const LEDGER_DIR = ".ultra11y/verdicts";

/** The default path for a standard's ledger. */
export function ledgerPath(standard: StandardId, root = "."): string {
  return join(root, LEDGER_DIR, `${standard}.json`);
}

/** A failure as the ledger holds it: the judge's words, and the piece of evidence they were about. */
export interface LedgerFinding extends AgentFinding {
  /** That piece's hash, as in `evidenceAnchors`; empty when the finding cites something else the audit read.
   *  A judge who copied the element wrong still named this one: while it is unchanged the failure stands, and
   *  no other element answers for it. Absent on an entry recorded before this field existed. */
  anchor?: string;
}

/** One page's recorded outcome inside a ledger entry (#197) — the raw verdict shape, like the
 *  entry's own `citations`/`findings`, so a replay hands the fold exactly what it gates. */
export interface LedgerPageEntry extends VerdictSupport {
  status: "C" | "NC" | "NA";
  justification?: string;
  citations?: Evidence[];
  findings?: LedgerFinding[];
  /** #231 — the run-wide findings (`file:line`, portable spelling) ruled not shown on this page. */
  notShownHere?: string[];
  /** On a C or an NA, what the criterion's evidence held on this page: the entry's own anchor set, for
   *  one page. The entry's cannot say it, since a content met on several pages is listed once, at one
   *  of them. Absent on an entry recorded before this field existed. */
  evidenceAnchors?: string;
  /** The pages the worklist that settled this one was limited to: its evidence is compared with what the
   *  same worklist shows today. Absent: it was settled from the whole audit's. */
  scope?: string[];
  /** Who ruled this page and when, where it is not what the entry says: an entry gathers the rulings
   *  given one page after another (`besideLedgered`). */
  decidedBy?: "agent" | "human";
  auditor?: Auditor;
  date?: string;
}

/** A `file:line` reference split at its LAST colon (a Windows drive letter keeps its own). */
function splitRef(ref: string): { file: string; line: number } {
  const i = ref.lastIndexOf(":");
  const line = i > 0 ? Number(ref.slice(i + 1)) : Number.NaN;
  return i > 0 && Number.isInteger(line) ? { file: ref.slice(0, i), line } : { file: ref, line: 0 };
}

export interface LedgerEntry extends VerdictSupport {
  criteriaId: string;
  /** The verdict as folded — same vocabulary as an adjudication item. */
  verdict: "C" | "NC" | "NA" | "manual";
  justification?: string;
  reason?: string | null;
  citations?: Evidence[];
  findings?: LedgerFinding[];
  recommendations?: AgentFinding[];
  /** Fingerprint of the evidence this verdict was ruled against (see module header). */
  evidenceFingerprint: string;
  /** THE ANCHOR SET behind that fingerprint — one short hash per piece of evidence, sorted,
   *  comma-joined.
   *
   *  A fingerprint answers one question — « is this the same evidence? » — and on a living
   *  application the answer is always no. It cannot answer the question that decides whether a
   *  verdict still covers today's code: « is anything here NEW? ». That needs the set, not its
   *  digest.
   *
   *  HASHES, not the anchors themselves, because this file is committed and reviewed: one
   *  criterion in egapro's grid carries 634 anchors, and spelling them out would bury its
   *  justification under half a megabyte of snippets. Sixteen hex characters of SHA-256 each —
   *  a collision here keeps a verdict that should have expired, which is why they are not
   *  shortened further.
   *
   *  ONE STRING, not an array, for the same reason the entries are id-sorted: `JSON.stringify`
   *  puts each array item on its own line, so the real ledger would gain some nine thousand
   *  lines and every re-adjudication would produce a diff nobody reads. A ledger nobody reads
   *  is a ledger that stops being reviewed, which is the whole reason it is committed.
   *
   *  Absent on an entry recorded before this field existed. Absent means « no set to compare »,
   *  which keeps the old strict rule — never « nothing was there ». */
  evidenceAnchors?: string;
  /** How many evidence items were harvested — carried for the reader, never trusted. */
  evidenceCount: number;
  /** THE FILES THAT EVIDENCE CAME FROM, canonical and sorted.
   *
   *  The anchor set answers « is anything NEW? ». It cannot answer the other half — « is
   *  anything MISSING because nobody read it? » — and those two failures point opposite ways.
   *  A file deleted from the repository legitimately stops contributing; a file still sitting
   *  on disk that this run did not read is a coverage hole, and reading its silence as a
   *  shrunken codebase replays a verdict over code nobody looked at.
   *
   *  Absent on an entry recorded before this field existed, which keeps the strict rule. */
  evidenceFiles?: string[];
  /** ISO date the verdict was recorded. */
  date: string;
  /** Who ruled: "agent", or "human" — a named auditor (`auditor`). Never the engine: its own
   *  verdicts are recomputed every run and have no business in a ledger. */
  decidedBy: "agent" | "human";
  auditor?: Auditor;
  /** Per-page outcomes carried by the verdict (#197), keyed by audited page id. A verdict
   *  without them writes no key, so the recorded shape of every pre-existing entry is
   *  unchanged; a replay puts them back on the rebuilt item and the fold re-gates each one —
   *  including against the CURRENT audit's page ids, so a page that vanished from the sample
   *  refuses there, fail-closed. */
  pages?: Record<string, LedgerPageEntry>;
  /** The pages the rulings gathered here were limited to. Each page then answers for itself, on its own
   *  evidence, and once all of them are settled the criterion closes as it did live. */
  scope?: string[];
  /** The page outcomes a counter-review withdrew from this verdict (#287). Set by `pruneLedger`. */
  refusals?: VerdictRefusal[];
  /** The test a non-conformity of the whole site fails, when no element carries it. */
  siteWide?: string;
}

export interface VerdictLedger {
  tool: "ultra11y";
  kind: "verdict-ledger";
  schemaVersion: number;
  standard: StandardId;
  entries: LedgerEntry[];
  /** What named humans decided over the grid, the engine's verdicts included (src/human-review.ts,
   *  #271). A replay lays it back over the new audit, where each decision is held against the
   *  evidence of that day: what changed has to be validated again. Absent: nobody reviewed it. */
  reviews?: HumanReview;
}

/** The ledger with a review recorded in it: the decisions of both, each once. `before` is the review the
 *  answers were applied over: what they added is the last thing said, even when the ledger had already
 *  heard it before something else. */
export function withReviews(ledger: VerdictLedger, review: HumanReview | undefined, before?: HumanReview): VerdictLedger {
  const had = new Set(before?.sessions.map((s) => s.id));
  const said = new Set(review?.sessions.map((s) => s.id).filter((id) => !had.has(id)));
  const earlier = ledger.reviews && {
    ...ledger.reviews,
    sessions: ledger.reviews.sessions.filter((s) => !said.has(s.id)),
    records: ledger.reviews.records.filter((r) => !said.has(r.session)),
  };
  const merged = mergeHumanReviews(earlier, review);
  if (!merged) return ledger;
  // What has changed since is read off the disk at each replay, never off the file.
  const { changed: _changed, ...reviews } = merged;
  return { ...ledger, reviews };
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** A snapshot is a committed, repo-relative artefact even when the browser happened to write
 * it through an absolute `--cwd`. Hashing the runner's checkout prefix made the same page
 * evidence stale on another machine. Keep ordinary source paths strict, but key snapshots on
 * their published `.ultra11y/pages/<id>/dom.html` identity. */
const canonicalFile = (file: string): string => {
  const posix = file.replace(/\\/g, "/");
  const marker = `${PAGES_DIR}/`;
  const at = posix.lastIndexOf(marker);
  return at >= 0 ? posix.slice(at) : posix;
};

/** THE LEDGER'S FILE IDENTITY, root-aware: a capture by its published `.ultra11y/pages/…`
 *  identity, a file under `root` relative to it, anything else as given.
 *
 *  The SAME function on both sides — the store and every reader (`anchorKey`,
 *  `evidenceFilesOf`, `reanchor`, `pruneLedger`'s finding key, the replay's current-file map).
 *  Applied to one side only, a root-relative store met an absolute harvest of the same file and
 *  the lexical comparisons all missed: a valid verdict was staled by its silent-file guard, a
 *  stored line never moved onto today's, and a withdrawn finding was never pruned.
 *
 *  No `root`, no relativising: the as-harvested spelling every ledger was fingerprinted under
 *  before this existed, which a replay still accepts (see `verdictStillHolds`). A RELATIVE path
 *  is left alone — the harvest and the fold already resolve it against the root. */
export function identityFile(file: string, root?: string): string {
  const canonical = canonicalFile(file);
  if (root === undefined || canonical.startsWith(`${PAGES_DIR}/`) || !isAbsolute(canonical)) return canonical;
  return repoRelative(canonical, resolve(root));
}

/** The path a COMMITTED ledger carries: `identityFile` against the audited root.
 *
 *  A ledger travels — reviewed in a pull request, replayed on another machine — and the
 *  harvester hands out the paths it was given. Recorded as such, one ledger carried 196
 *  `/home/runner/work/<repo>/<repo>/.ultra11y/pages/…/dom.html` citations: readable by
 *  nobody. Captures take their published identity, and ordinary source files under the root
 *  are written relative to it; the readers key on the same identity, so this is a change of
 *  spelling, not of identity. */
export function portableFile(file: string, root?: string): string {
  return identityFile(file, root);
}

/** The line-independent identity of one piece of evidence: what the agent actually read. */
const anchorKey = (e: { file: string; selector?: string; snippet?: string }, root?: string) => {
  const file = identityFile(e.file, root);
  let snippet = norm(e.snippet ?? "");
  // The capture header records transport provenance, not page evidence. A local port or CI
  // hostname changing must not stale a verdict about the same DOM/doctype.
  if (file.startsWith(`${PAGES_DIR}/`) && snippet.startsWith("<!-- ultra11y:capture ")) snippet = snippet.replace(/\surl="[^"]*"/, "");
  return `${file}|${e.selector ?? ""}|${snippet}`;
};

/** WHAT THE HARVESTER SAID OF AN ANCHOR, and the anchor alone does not show: the heading a page opens
 *  on beside its title, the sentence around a link, the order Tab took. A verdict rests on it as much as
 *  on the markup, so it is part of what must not have changed.
 *
 *  What the harvester measured is left out: sizes, positions and durations move from one capture to the
 *  next without anything to judge again, and what they decide is said in words beside them
 *  (« sufficient », « NOT visible »). Three things stay: a colour, a property of the markup (`th=2`), and
 *  zero, since « nothing » and « something » are two answers. The file's own path goes too: it is the
 *  checkout's.
 *
 *  THE PAGE'S OWN WORDS KEEP THEIR NUMBERS. « Invoice 123 » and « Invoice 456 » are two pages, and a title
 *  ruled relevant beside one says nothing of the other. Only what is recognisably volatile goes: a time,
 *  the figures of a date, a count, a weight, a duration, the position of a carousel, a generated
 *  identifier. A number nobody can place stays: the verdict is then asked again, never kept by mistake. */
const FIGURE = /#[0-9a-f]{3,8}\b|\brgba?\([^)]*\)|(?:\b|(?<=\dT))\d{1,2}(?::| ?h ?)\d{2}\b(?::\d{2})?(?:[.,]\d+)?|(?<![\w#=])\d+(?:[.,]\d+)*/gi;
const measured = (s: string): string => s.replace(FIGURE, (f) => (/^(?:#|rgb|0+$)/i.test(f) ? f : "<n>"));

/** Where a note quotes the page: between quotes, in its title, a field by its name, the order of a menu. */
const QUOTED = /"[^"]*"|«[^»]*»|<title>.*?<\/title>|\b(?:field|error on) .+? \(| order: [^[]*/gis;
/** A reference between elements, which a framework numbers as it likes. */
const REFERENCE = /(?:aria-(?:labelledby|describedby|controls|errormessage)|describedby|\bid)=$/;
const MONTH =
  "(?:janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[ûu]t|septembre|octobre|novembre|d[ée]cembre|january|february|march|april|may|june|july|august|september|october|december|(?:janv|f[ée]vr|avr|juil|sept|oct|nov|d[ée]c|jan|feb|mar|apr|jun|jul|aug|sep)\\b\\.?)(?!\\p{L})";
const NUMBER = "\\d{1,3}(?:[\\s.,\u2019]\\d{3})+(?!\\d)|\\d+(?:[.,]\\d+)?";
/** What is listed, and counted as it comes. */
const LISTED =
  "(?:r[ée]sultat|result|document|article|annonce|offre|offer|produit|product|item|message|notification|commentaire|comment|avis|view|vue|like|visite(?:ur)?|visit(?:or)?|lecture|abonn[ée]|follower)(?:s|\\(s\\))?(?!\\p{L})";
const VOLATILE_TEXT = new RegExp(
  [
    "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}",
    ":r[0-9a-z]+:|«r[0-9a-z]+»",
    "\\d{4}-\\d{2}-\\d{2}(?:[T ]\\d{2}:\\d{2}(?::\\d{2})?(?:[.,]\\d+)?Z?)?(?!\\d)",
    "(?<!\\d)\\d{1,2}([/.-])\\d{1,2}\\1\\d{4}(?!\\d)|(?<![\\d/])\\d{1,2}/\\d{1,2}/\\d{2}(?![\\d/])",
    "(?<![\\p{L}\\d:])\\d{1,2}(?::| ?h ?)\\d{2}(?::\\d{2})?(?![\\p{L}\\d:])",
    `(?<![\\p{L}\\d])\\d{1,2}(?:er|st|nd|rd|th)?\\s+${MONTH}(?:,?\\s+\\d{4}(?!\\d))?`,
    `(?<!\\p{L})${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?(?![\\p{L}\\d])(?:,?\\s+\\d{4}(?!\\d))?`,
    `(?<![\\p{L}\\d.,-])(?:${NUMBER})\\s+(?=${LISTED})`,
    `(?<!\\p{Lu}[\\p{L}’'-]*\\s)(?<![\\p{L}\\d.,°-]|n°\\s|#)(?:${NUMBER})\\s+(?=[\\p{Ll}’']{2,}[sx](?!\\p{L}))`,
    "(?<![\\p{L}\\d.,-])\\d+(?:[.,]\\d+)?(?:\\s?(?=(?:ms|sec|min|mn|ko|mo|go|kb|mb|gb)(?![\\p{L}\\d]))|\\s(?=[sho](?![\\p{L}\\d])))",
    '\\((?!0)\\d{1,3}\\+?\\)(?=\\s*(?:$|"|»|<))',
    "(?<!\\p{L})(?:slide|diapositive|diapo)\\s+\\d+",
  ].join("|"),
  "giu",
);
/** The figures of what is volatile in the page's words, taken out; the words themselves stay. */
const quoted = (s: string): string =>
  s.replace(VOLATILE_TEXT, (f) =>
    /^0+\s*$/.test(f)
      ? f
      : /^[0-9a-f]{8}-/i.test(f) || /^[:«]r/.test(f) || /^\d{4}-/.test(f) || /^\d{1,2}(?::| ?h ?)\d{2}/i.test(f)
        ? "<n>"
        : f.replace(/\d+(?:[\s.,\u2019]\d{3})*(?:[.,]\d+)?/g, "<n>"),
  );

const contextOf = (e: { file: string; note?: string }): string => {
  const note = norm((e.note ?? "").split(e.file).join(""));
  let out = "";
  let at = 0;
  for (const m of note.matchAll(QUOTED)) {
    const before = note.slice(at, m.index);
    out += measured(before) + (REFERENCE.test(before) ? measured(m[0]) : quoted(m[0]));
    at = m.index + m[0].length;
  }
  return out + measured(note.slice(at));
};

/** One piece of evidence as a verdict read it. An entry recorded before the context was counted is held
 *  to the anchor alone, the rule it was written under. */
const evidenceKey = (e: Evidence, root?: string, anchorOnly = false, file = e.file): string => {
  const context = anchorOnly ? "" : contextOf(e);
  return `${anchorKey({ ...e, file }, root)}${context ? `|${context}` : ""}`;
};

const WITH_CONTEXT = "v2:";
/** Was this fingerprint taken over the anchors alone? Over no evidence at all, both rules say the same. */
const isAnchorOnly = (fingerprint: string): boolean => !fingerprint.startsWith(WITH_CONTEXT);

/** Fingerprint the evidence a criterion was ruled against. Order-independent (the harvester's
 *  traversal order is not a property of the code) and line-independent (see module header). */
export function evidenceFingerprint(evidence: Evidence[], root?: string, anchorOnly = !evidence.length): string {
  const keys = evidence.map((e) => evidenceKey(e, root, anchorOnly)).sort();
  return `${anchorOnly ? "" : WITH_CONTEXT}sha256:${createHash("sha256")
    .update(`${keys.length}\n${keys.join("\n")}`)
    .digest("hex")
    .slice(0, 32)}`;
}

/** Is today's evidence the one this fingerprint was taken over, by the rule of its day? In both
 *  spellings: one recorded before paths were relative to the root hashed them as harvested. */
export function sameEvidence(recorded: string, today: Evidence[], root?: string): boolean {
  const anchorOnly = isAnchorOnly(recorded);
  return evidenceFingerprint(today, undefined, anchorOnly) === recorded || (root !== undefined && evidenceFingerprint(today, root, anchorOnly) === recorded);
}

/** One short hash per anchor — the same identity `evidenceFingerprint` digests, kept as a SET
 *  so a replay can ask which pieces are new rather than only whether anything moved. Sorted and
 *  de-duplicated so the committed file has a stable diff. */
/** The canonical files one criterion's evidence was read from, deduplicated and sorted. */
export function evidenceFilesOf(evidence: Evidence[], root?: string): string[] {
  return [...new Set(evidence.map((e) => identityFile(e.file, root)))].sort();
}

export function evidenceAnchorsOf(evidence: Evidence[], root?: string): string {
  const out = new Set<string>();
  for (const e of evidence) out.add(anchorHash(e, root));
  return [...out].sort().join(",");
}

/** The pieces of evidence a page or one of its states shows, by content: the file a content is listed
 *  at is the first page that has it, and says nothing of this one. */
function pageAnchorsOf(evidence: Evidence[], page: string, scopes: readonly PageScope[]): string {
  const on = scopes.filter((p) => p.id === page || p.parent === page);
  const isHere = (file: string): boolean => snapshotPageId(file) === page || on.some((p) => fileOnPage(file, p));
  const here = evidence.filter((e) => [e.file, ...(e.alsoAt ?? []).map((ref) => splitRef(ref).file)].some(isHere));
  return evidenceAnchorsOf(here.map((e) => ({ ...e, file: snapshotPageId(e.file) ? `${PAGES_DIR}/` : "", note: contextOf(e) })));
}

const anchorHash = (e: Evidence, root?: string, anchorOnly = false, file?: string): string =>
  createHash("sha256")
    .update(evidenceKey(e, root, anchorOnly, file))
    .digest("hex")
    .slice(0, 16);

/** Every hash one piece of evidence may have been recorded under: a content is listed at the first page that
 *  has it, which another capture changes, and older ledgers spelled files as they were harvested. */
const anchorHashes = (e: Evidence, root: string, anchorOnly: boolean): string[] =>
  [e.file, ...(e.alsoAt ?? []).map((ref) => splitRef(ref).file)].flatMap((file) => [
    anchorHash(e, root, anchorOnly, file),
    anchorHash(e, undefined, anchorOnly, file),
  ]);

/** Does a stored verdict still cover today's harvest?
 *
 *  THE RULE, and it is a deliberate weakening of the one it replaces. A `C` says « everything I
 *  saw is conforming », so evidence that is a SUBSET of what was whitened is still covered —
 *  whitening a set covers its parts. What must expire it is evidence that is NEW: code the
 *  adjudicator never read. An `NC` is not expired by new code at all; more code cannot un-fail
 *  a criterion, and whether its cited constat survives is decided downstream by the citation
 *  gate and the re-grounding, which are unchanged.
 *
 *  Except for an NC of the whole site (`siteWide`), which rests on an ABSENCE and has no constat to
 *  re-read: new code is exactly what can end it. It holds on the same evidence only.
 *
 *  Before this, `evidenceFingerprint` had to match exactly. On a living application that meant
 *  the ledger amortised nothing: measured on egapro, replaying the committed 48-entry ledger
 *  against the run of 31/08 expired 27 entries — every one carrying twenty anchors or more.
 *
 *  TWO GUARDS, and both exist because the failure they prevent is a false « conforme » rather
 *  than a wasted dollar:
 *
 *  • `harvestComplete`. An incomplete harvest is not a shrunken codebase. A checkout whose page
 *    captures are missing harvests strictly less of everything, and reading that as « the code
 *    shrank » would replay every page verdict as though those pages had been audited this run.
 *    `unreadableCaptures` already names exactly that trap; this is where it becomes a refusal.
 *  • An EMPTY harvest, which is not a subset worth honouring even though zero is a subset of
 *    everything. This guard was written, removed on the argument that the citation gate would
 *    catch it, and put back when the test proved otherwise: replaying a `C` onto a criterion
 *    whose evidence had gone to nothing published it as an agent conformity, citation gate and
 *    all. Evidence that has gone to nothing is a criterion nobody looked at — not a criterion
 *    with nothing left to fail — and the two must not be published as the same claim. */
export function verdictStillHolds(
  entry: LedgerEntry,
  today: Evidence[],
  opts: { harvestComplete: boolean; fileExists?: (file: string) => boolean; root?: string },
): { holds: true } | { holds: false; why: string } {
  const stale = (why: string) => ({ holds: false as const, why });
  const was = entry.evidenceCount;
  // BEFORE THE FAST PATH, NOT AFTER IT. This guard sat below the byte-identical check, which
  // let the one case it exists for walk straight past it: a declared capture goes missing, it
  // happened to contribute no anchor to THIS criterion when the verdict was recorded, the
  // remaining source anchors hash the same — and a `C` is replayed out of a harvest the run
  // itself reports as incomplete. « Identical to what we could read » is not « identical », and
  // only one of the two licenses a conformity.
  if (!opts.harvestComplete) {
    return stale(
      `Ledger verdict is STALE — this run's harvest is INCOMPLETE (page captures the audit says it read are missing from disk), so neither what it found nor what it did not says anything about the code. Re-run with the captures present.`,
    );
  }
  // BOTH SPELLINGS, because the fingerprint and the anchors hash it. An entry recorded before
  // the identity was root-aware was hashed over the as-harvested spelling; one recorded since,
  // over the root-relative one. Either is the same evidence, and a ledger committed under the
  // first must not expire wholesale the day its readers learn the second.
  const root = opts.root;
  // A CONFORMITY RECORDED BEFORE ITS CONTEXT WAS. Nothing says whether the heading beside the title, or
  // the sentence around the link, is still the one it was granted on, so it is put back to review, once.
  // An NC is not undone by what was not recorded. A named auditor opened the page itself, and their
  // review is held to the capture: their verdict keeps the rule it was written under.
  const anchorOnly = isAnchorOnly(entry.evidenceFingerprint);
  if (anchorOnly && today.length && entry.verdict !== "NC" && entry.decidedBy !== "human") {
    return stale(
      `Ledger verdict is STALE — it was recorded on ${entry.date}, before the context of the evidence was recorded with it, so whether that context changed cannot be established. Re-adjudicate this criterion once.`,
    );
  }
  // The fast path, and the only path an entry without an anchor set has: the same evidence.
  if (sameEvidence(entry.evidenceFingerprint, today, root)) return { holds: true };
  // Nothing was pointed at, so nothing can be read again: the element cited is only where it was looked for.
  if (entry.siteWide) {
    return stale(
      `Ledger verdict is STALE — it says something is missing from the whole site, and the evidence changed since it was recorded on ${entry.date} (${was} item(s) then, ${today.length} now): what was missing may be there. Re-adjudicate this criterion.`,
    );
  }
  if (typeof entry.evidenceAnchors !== "string" || !entry.evidenceAnchors) {
    return stale(
      `Ledger verdict is STALE — the evidence changed since it was recorded on ${entry.date} (${was} item(s) then, ${today.length} now), and the entry records no anchor set, so what changed cannot be established. Re-adjudicate this criterion.`,
    );
  }
  // A located NC survives new code by construction. Whether its constat is still there is the
  // citation gate's question, and it is asked on every replay whatever this returns.
  if (entry.verdict === "NC") return { holds: true };
  if (today.length === 0) {
    return stale(
      `Ledger verdict is STALE — the harvest for this criterion is now EMPTY where it held ${was} item(s) on ${entry.date}. Nothing was examined, which is not the same claim as nothing being wrong.`,
    );
  }
  const recorded = new Set(entry.evidenceAnchors.split(","));
  const added = new Set<string>();
  for (const e of today) {
    const rooted = anchorHash(e, root, anchorOnly);
    if (!recorded.has(rooted) && !recorded.has(anchorHash(e, undefined, anchorOnly))) added.add(rooted);
  }
  if (added.size > 0) {
    return stale(
      `Ledger verdict is STALE — ${added.size} piece(s) of evidence are NEW since the verdict was recorded on ${entry.date} (${was} item(s) then, ${today.length} now). A conformity covers what was read, and this was not. Re-adjudicate this criterion.`,
    );
  }
  // AND THE OTHER HALF OF THE SUBSET RULE: is the shrinkage EXPLAINED?
  //
  // « Nothing new appeared » is only half a licence. Evidence also gets smaller when this run
  // failed to READ a file the verdict was ruled against — a path that fell out of the scope, a
  // glob that stopped matching, a checkout missing a directory — and that is a coverage hole
  // wearing the costume of a deletion. `unreadableCaptures` above catches the page-capture
  // shape of it and nothing else; this catches the ordinary-source shape. A file DELETED from
  // the repository legitimately stops contributing. A file still sitting on disk that produced
  // nothing today is a question, not an answer.
  // RESOLVED AGAINST THIS CHECKOUT AND NOWHERE ELSE. A ledger travels: an entry recorded on a
  // macOS laptop carries paths that do not exist on a Linux runner, and probing them as
  // absolute would either find somebody else's file or — worse, on the machine that recorded
  // them — find the ORIGINAL checkout still on disk and declare every verdict stale. Joining
  // to the current root turns a foreign absolute path into one that simply is not there, which
  // skips the check rather than failing it. Skipping is the safe direction: this guard exists
  // to catch a file the run should have read, not to accuse one it never claimed.
  const exists = opts.fileExists ?? ((f: string) => existsSync(f));
  const contributing = new Set([...evidenceFilesOf(today), ...evidenceFilesOf(today, root)]);
  const silent = (entry.evidenceFiles ?? []).filter((f) => !contributing.has(f) && !contributing.has(identityFile(f, root)) && exists(f));
  if (silent.length > 0) {
    const shown = silent.slice(0, 4);
    return stale(
      `Ledger verdict is STALE — ${silent.length} file(s) the verdict was ruled against are still on disk but produced no evidence in this run (${shown.join(", ")}${silent.length > shown.length ? ", and more" : ""}). Evidence that shrank because nobody read it is not evidence that shrank because the code did.`,
    );
  }
  return { holds: true };
}

/** DOES THE OUTCOME OF ONE PAGE STILL HOLD? A non-conformity survives new code (`verdictStillHolds`), and
 *  so does its whole entry: the pages cleared beside it do not, since a conformity covers what was read.
 *  The same rule as for the run, asked of that page alone: nothing new on it, and not everything gone. */
function pageStillHolds(entry: LedgerEntry, page: string, today: Evidence[], scopes: readonly PageScope[], root?: string): boolean {
  const { status, evidenceAnchors } = entry.pages![page]!;
  if (status === "NC") return true;
  if (typeof evidenceAnchors !== "string") {
    // Recorded before the page kept its own set: only the criterion's evidence, unchanged, speaks for it,
    // and only when its context was counted too, or a named auditor opened the page.
    const counted = !isAnchorOnly(entry.evidenceFingerprint) || !today.length || entry.decidedBy === "human";
    return counted && sameEvidence(entry.evidenceFingerprint, today, root);
  }
  const now = pageAnchorsOf(today, page, scopes);
  const recorded = new Set(evidenceAnchors.split(","));
  return now === evidenceAnchors || (now !== "" && now.split(",").every((a) => recorded.has(a)));
}

/** Move a stored anchor onto TODAY's line for the same piece of evidence.
 *
 *  Necessary, not cosmetic. The fingerprint is deliberately line-independent, but the fold's
 *  citation check is exact: a citation must match one of the criterion's harvested anchors by
 *  `file:line`. Without re-anchoring, adding a comment at the top of a file shifted every line
 *  and the gate refused every stored verdict in it as fabricated — punishing a reformatting
 *  exactly like a rewrite, and making the ledger useless in practice.
 *
 *  This launders nothing: the fingerprint has already proved the evidence set is the same
 *  content, so all that moves is the line number — the very drift `groundFinding` was written to
 *  tolerate. An anchor with no counterpart in today's evidence is left untouched, and the fold
 *  refuses it, which is the correct outcome. */
function reanchor<T extends { file: string; line: number; selector?: string; snippet?: string }>(
  stored: T[] | undefined,
  today: Evidence[],
  currentFiles: ReadonlyMap<string, string>,
  root?: string,
): T[] | undefined {
  if (!stored?.length) return stored;
  const byKey = new Map(today.map((e) => [anchorKey(e, root), e]));
  const byLocation = new Map<string, Evidence[]>();
  for (const evidence of today) {
    const key = `${identityFile(evidence.file, root)}:${evidence.line}`;
    const matches = byLocation.get(key);
    if (matches) matches.push(evidence);
    else byLocation.set(key, [evidence]);
  }
  return stored.map((s) => {
    const exact = byKey.get(anchorKey(s, root));
    const atLine = byLocation.get(`${identityFile(s.file, root)}:${s.line}`) ?? [];
    // Models often omit the optional selector, while candidate browser measurements carry a
    // note rather than a DOM snippet. A unique anchor at the same canonical file+line is still
    // enough to move the path; applyAdjudication re-grounds the claim afterwards.
    const now = exact ?? (atLine.length === 1 ? atLine[0] : atLine.find((evidence) => norm(evidence.snippet) === norm(s.snippet ?? "")));
    if (now && (now.line !== s.line || now.file !== s.file)) return { ...s, file: now.file, line: now.line };

    // An adjudicator may legitimately cite a neighbour or supporting source that was inside
    // the audited snapshot but was not itself one of THIS criterion's harvested anchors. The
    // fold accepts that only after grounding it in a file the audit read. Such an off-harvest
    // citation has no `today` counterpart for the exact/snippet lookup above, yet its checkout
    // prefix still has to move: a macOS path committed to the ledger does not exist on Linux.
    // `scope.inputs` is the authoritative current checkout mapping. Move the FILE only and
    // keep the claimed line/snippet strict; applyAdjudication will re-ground both afterwards.
    const currentFile = currentFiles.get(identityFile(s.file, root));
    return currentFile && currentFile !== s.file ? { ...s, file: currentFile } : s;
  });
}

/** WHAT IS LEFT OF A LOCATED NON-CONFORMITY TODAY: the failures whose element is still there, each at its line
 *  of today, with the pages and the releases (`notShownHere`) that name them.
 *
 *  The fold accepts an element copied wrong when the harvest vouches for it. That is for a judge who retyped
 *  what they read: on a replay, what the harvest shows at that place may be the correction itself, and it
 *  vouched for the old title under the new one. So a failure stands here on its own words, found in the file,
 *  or on the piece of evidence it was about, unchanged wherever it moved (`LedgerFinding.anchor`). An older
 *  entry says only which pieces it was shown: one of those has to be what it is recognised in. */
function stillFailing(
  entry: LedgerEntry,
  today: Evidence[],
  currentFiles: ReadonlyMap<string, string>,
  opts: { cwd?: string; root: string },
): { entry: LedgerEntry; gone: LedgerFinding[] } {
  if (entry.verdict !== "NC" || entry.siteWide) return { entry, gone: [] };
  const { root } = opts;
  const unchanged = sameEvidence(entry.evidenceFingerprint, today, root);
  const anchorOnly = isAnchorOnly(entry.evidenceFingerprint);
  const { citationDrift } = adjudicationLimits(opts.cwd);
  const shown = new Set(entry.evidenceAnchors?.split(","));
  let byHash: Map<string, Evidence> | undefined;
  const pieceOf = (hash: string): Evidence | undefined =>
    (byHash ??= new Map(today.flatMap((e) => anchorHashes(e, root, anchorOnly).map((h) => [h, e] as const)))).get(hash);
  /** Beside that piece on its own page: the fold looks for a finding around its line. */
  const beside = (f: LedgerFinding, e: Evidence): LedgerFinding => {
    const places = [e, ...(e.alsoAt ?? []).map(splitRef)].filter((p) => identityFile(p.file, root) === identityFile(f.file, root));
    const near = places.sort((a, b) => Math.abs(a.line - f.line) - Math.abs(b.line - f.line))[0];
    return near && !evidenceOf(today, f, citationDrift) ? { ...f, line: near.line } : f;
  };
  const standing = (f: LedgerFinding): LedgerFinding | undefined => {
    const isThere = groundFinding({ file: f.file, line: f.line, selector: f.selector, snippet: f.snippet }, { cwd: opts.cwd }).ok;
    if (isThere && (f.snippet?.trim() || !f.anchor)) return f;
    if (f.anchor !== undefined) {
      const piece = pieceOf(f.anchor);
      return piece && beside(f, piece);
    }
    const piece = unchanged || evidenceOf(today, f, citationDrift);
    return piece === true || (piece && anchorHashes(piece, root, anchorOnly).some((h) => shown.has(h))) ? f : undefined;
  };
  const key = (f: LedgerFinding): string => judgedFindingId(entry.criteriaId, f, identityFile(f.file, root));
  const all = [...(entry.findings ?? []), ...Object.values(entry.pages ?? {}).flatMap((p) => p.findings ?? [])];
  const now = new Map((reanchor(all, today, currentFiles, root) ?? []).map((f, i) => [key(all[i]!), standing(f)]));
  const isGone = (f: LedgerFinding): boolean => !now.get(key(f));
  const here = (fs: readonly LedgerFinding[]): LedgerFinding[] => fs.flatMap((f) => now.get(key(f)) ?? []);
  const refOf = (f: LedgerFinding): string => `${f.file}:${f.line}`;
  const places = new Map<string, Set<string>>();
  for (const f of all) for (const at of here([f])) places.set(refOf(f), (places.get(refOf(f)) ?? new Set()).add(refOf(at)));
  const gone = [...new Map(all.filter(isGone).map((f) => [key(f), f])).values()];
  // The very rule a refuted failure leaves its pages by (#287).
  const released = releasedRefs(
    gone,
    all.filter((f) => !isGone(f)),
  );
  const pages = Object.entries(withdrawFromPages(entry.pages, [], isGone, released).pages ?? {}).map(([id, p]): [string, LedgerPageEntry] => [
    id,
    {
      ...p,
      ...(p.findings ? { findings: here(p.findings) } : {}),
      ...(p.notShownHere ? { notShownHere: p.notShownHere.flatMap((ref) => [...(places.get(ref) ?? [ref])]) } : {}),
    },
  ]);
  const left = pages.filter(([, p]) => p.status !== "NC" || p.findings?.length);
  const { pages: _pages, ...rest } = entry;
  return { entry: { ...rest, findings: here(entry.findings ?? []), ...(left.length ? { pages: Object.fromEntries(left) } : {}) }, gone };
}

/** Put a stored verdict's PER-PAGE outcomes (#197) back on the rebuilt item, re-anchored like
 *  the run-level ones: each page's citations and findings go through the same `reanchor`, against
 *  today's evidence for the criterion. What comes back is an ordinary `PageVerdict` map, so the
 *  fold that follows re-validates every page — its ids against the CURRENT audit's page list (a
 *  page that vanished from the sample refuses there, fail-closed), its citations against the
 *  criterion's own anchors, its findings against the source. Nothing about a stored page outcome
 *  is trusted except that it was written. */
function reanchorPages(
  stored: Record<string, LedgerPageEntry>,
  today: Evidence[],
  currentFiles: ReadonlyMap<string, string>,
  root?: string,
): Record<string, PageVerdict> {
  const out: Record<string, PageVerdict> = {};
  for (const [pageId, p] of Object.entries(stored)) {
    out[pageId] = {
      verdict: p.status,
      justification: p.justification ?? "",
      ...(p.citations ? { citations: reanchor(p.citations, today, currentFiles, root) ?? [] } : {}),
      ...recordedSupport(p),
      ...(p.decidedBy ? { decidedBy: p.decidedBy, ...(p.auditor ? { auditor: p.auditor } : {}) } : {}),
      // The stored page findings are the raw agent findings (see `entriesFrom`), so they are
      // re-anchored as such and land back on the verdict item as what it carries.
      ...(p.findings ? { findings: reanchor(p.findings, today, currentFiles, root) ?? [] } : {}),
      // Moved exactly like the run-level findings they name, so the fold can match them again;
      // one that no longer matches is refused there, fail-closed.
      ...(p.notShownHere?.length
        ? { notShownHere: (reanchor(p.notShownHere.map(splitRef), today, currentFiles, root) ?? []).map((r) => `${r.file}:${r.line}`) }
        : {}),
    };
  }
  return out;
}

export function emptyLedger(standard: StandardId = CORE): VerdictLedger {
  return { tool: "ultra11y", kind: "verdict-ledger", schemaVersion: SCHEMA_VERSION, standard, entries: [] };
}

export function isLedger(v: unknown): v is VerdictLedger {
  const o = v as VerdictLedger | null;
  return !!o && typeof o === "object" && o.tool === "ultra11y" && o.kind === "verdict-ledger" && Array.isArray(o.entries);
}

export function readLedger(path: string): VerdictLedger | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return isLedger(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Would a ledger written from THIS harvest be replayable? Names what is missing when not.
 *
 *  A ledger entry is keyed on a fingerprint of the evidence the verdict was ruled against, and
 *  the harvest RE-READS the audited files from disk. So a verdict recorded where the audit's
 *  page captures are absent is fingerprinted over a strictly smaller evidence set than the one
 *  CI will rebuild — and it is stale on arrival, every time, silently.
 *
 *  Measured while adjudicating a real repository from a checkout with no `.ultra11y/pages/`:
 *  RGAA 12.3 was recorded over 13 evidence items where the run harvests 22. The entry looked
 *  perfectly well-formed, the fold accepted it, the file was committed and reviewed — and the
 *  replay dropped it as stale on every subsequent run, with nothing anywhere saying why.
 *
 *  Returns the page ids the audit says it read and whose capture is not on disk. Empty when
 *  there is nothing to warn about — including on a source-only audit, which legitimately has
 *  no captures to miss. */
export function unreadableCaptures(audit: AuditResult, cwd = "."): string[] {
  return (audit.scope.pagesAudited ?? []).filter((id) => !existsSync(join(cwd, PAGES_DIR, id, "dom.html")));
}

export function writeLedger(path: string, ledger: VerdictLedger): void {
  mkdirSync(dirname(path), { recursive: true });
  // Entries id-sorted so the committed file has a stable diff — a ledger that reshuffles on
  // every write is a ledger nobody reviews.
  const sorted: VerdictLedger = { ...ledger, entries: [...ledger.entries].sort((a, b) => a.criteriaId.localeCompare(b.criteriaId, "en", { numeric: true })) };
  writeFileSync(path, `${JSON.stringify(sorted, null, 2)}\n`);
}

/** Record the verdicts an adjudication just landed, as ledger entries.
 *
 *  `applied` names the criteria whose verdict the fold ACCEPTED — a refused one must never
 *  reach the ledger, or the next replay would launder it back in. */
export function entriesFrom(
  adj: AdjudicationFile,
  accepted: ReadonlySet<string>,
  date: string,
  root?: string,
  /** The audit's pages: what each page cleared rested on, its sources and its states included. Without
   *  them an outcome is recorded without its own evidence, and held to the criterion's. */
  scopes?: readonly PageScope[],
): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  // Every path the entry persists goes through `portableFile` against the audited `root`: the
  // ledger is a committed, reviewed artefact, and the machine that recorded it is not the one
  // that replays it. The fingerprint, anchors and files are hashed in that same spelling.
  // Only a string file is respelled. The fold validates a finding's `file` for an NC alone;
  // findings an LLM attached to a C/NA/manual item reach here unvalidated, and the ledger
  // recorded them as they came — a write must not crash on what it never checked.
  const portable = <T extends { file?: unknown }>(xs: T[]): T[] => xs.map((x) => (typeof x.file === "string" ? { ...x, file: portableFile(x.file, root) } : x));
  // Each failure with the piece of evidence it is about, which a replay looks for again.
  const { citationDrift } = adjudicationLimits(root);
  const located = (it: AdjudicationItem, findings: AgentFinding[]): LedgerFinding[] =>
    portable(findings).map((f, i) => {
      const about = it.verdict === "NC" ? evidenceOf(it.evidence, findings[i]!, citationDrift) : undefined;
      return it.verdict === "NC" ? { ...f, anchor: about ? anchorHash(about, root) : "" } : f;
    });
  // A verdict's per-page outcomes (#197), recorded the same way the run-level citations and
  // findings are: each page's citations normalised through `readCitation` (a bare "file:line"
  // string is accepted there too) and respelled with `portableFile`, each page's findings
  // respelled likewise — so the committed ledger names paths a reviewer can open and another
  // checkout can replay. A page entry that carries no decided verdict is skipped: the fold
  // refuses the item outright for one, so none of them ever reaches here accepted, but this
  // reads the raw JSON and must not mint a page from junk.
  const recordedPages = (it: AdjudicationItem): Record<string, LedgerPageEntry> | undefined => {
    const raw = (it as { pages?: unknown }).pages;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
    const out: Record<string, LedgerPageEntry> = {};
    for (const [pageId, rawPv] of Object.entries(raw as Record<string, unknown>)) {
      const pv = rawPv as { verdict?: unknown; justification?: unknown; citations?: unknown; findings?: unknown; decidedBy?: string; auditor?: unknown };
      const v = normalizeVerdict(pv?.verdict);
      if (v !== "C" && v !== "NC" && v !== "NA") continue;
      const cites = (Array.isArray(pv.citations) ? pv.citations : []).map(readCitation).filter((c): c is Evidence => c !== null);
      const justification = pageJustification(pv.justification);
      const findings = gatedPageFindings(pv.findings);
      const notShownHere = v === "NC" ? [] : pageNotShown(pv).map(splitRef);
      out[pageId] = {
        status: v,
        ...(justification ? { justification } : {}),
        ...(cites.length ? { citations: portable(cites) } : {}),
        ...recordedSupport(pv),
        ...(findings.length
          ? // The RAW agent findings, exactly like the entry's own `findings`: the
            // `agentFinding` conversion re-runs through the fold on replay, and converting
            // here would lose the selector on the round-trip. Respelled with `portableFile`
            // like every other path in this entry.
            { findings: located(it, findings) }
          : {}),
        ...(notShownHere.length ? { notShownHere: portable(notShownHere).map((r) => `${r.file}:${r.line}`) } : {}),
        ...(v === "NC" || !scopes ? {} : { evidenceAnchors: pageAnchorsOf(it.evidence, pageId, scopes) }),
        ...(it.scope?.length ? { scope: it.scope } : {}),
        ...(pv.decidedBy && !isSameRuler(whoRuled(pv), whoRuled(it)) ? whoRuled(pv) : {}),
      };
    }
    return Object.keys(out).length ? out : undefined;
  };
  for (const it of adj.items) {
    if (!accepted.has(it.criteriaId) || it.verdict === null) continue;
    const citations = (it.citations ?? []).map(readCitation).filter((c): c is Evidence => c !== null);
    const pages = recordedPages(it);
    // What is missing from the whole site is located nowhere: its pages keep what fails on them.
    const findings = it.verdict === "NC" && !it.siteWide ? failuresOf(it) : (it.findings ?? []);
    out.push({
      criteriaId: it.criteriaId,
      verdict: it.verdict,
      ...(it.justification?.trim() ? { justification: it.justification.trim() } : {}),
      ...(it.reason ? { reason: it.reason } : {}),
      ...(it.siteWide ? { siteWide: it.siteWide } : {}),
      // Normalised here too: a citation may have arrived as a bare "file:line" string, and a
      // ledger entry has to hold the object form so a replay can re-anchor and re-ground it.
      ...(citations.length ? { citations: portable(citations) } : {}),
      ...recordedSupport(it),
      ...(findings.length ? { findings: located(it, findings) } : {}),
      ...(it.recommendations?.length ? { recommendations: portable(it.recommendations) } : {}),
      ...(pages ? { pages } : {}),
      ...(it.scope?.length ? { scope: it.scope } : {}),
      evidenceFingerprint: evidenceFingerprint(it.evidence, root),
      evidenceAnchors: evidenceAnchorsOf(it.evidence, root),
      evidenceFiles: evidenceFilesOf(it.evidence, root),
      evidenceCount: it.evidence.length,
      date,
      ...whoRuled(it),
    });
  }
  return out;
}

/** A human verdict keeps its named auditor through the ledger; anything else is the agent's. */
function whoRuled(x: { decidedBy?: string; auditor?: unknown }): { decidedBy: "agent" | "human"; auditor?: Auditor } {
  const auditor = x.decidedBy === "human" ? auditorOf(x) : undefined;
  return auditor ? { decidedBy: "human", auditor } : { decidedBy: "agent" };
}

type Ruler = { decidedBy?: string; auditor?: Auditor };
const isSameRuler = (a: Ruler, b: Ruler): boolean =>
  a.decidedBy === b.decidedBy && a.auditor?.name === b.auditor?.name && a.auditor?.organisation === b.auditor?.organisation;

/** What two rulings rest on together, for the one entry that holds the failures of both. */
function jointEvidence(a: LedgerEntry, b: LedgerEntry): Partial<LedgerEntry> {
  const anchors = [...new Set([a.evidenceAnchors, b.evidenceAnchors].flatMap((x) => (x ? x.split(",") : [])))].sort();
  return {
    evidenceAnchors: anchors.join(","),
    evidenceFiles: [...new Set([...(a.evidenceFiles ?? []), ...(b.evidenceFiles ?? [])])].sort(),
    evidenceCount: anchors.length,
  };
}

/** A ruling limited to some pages, beside what the ledger already holds of the criterion: the same rule as
 *  the live fold (`besideOthers`, src/adjudicate.ts). It answers for its pages, the latest word on each,
 *  and takes nothing from the others; each page keeps who ruled it, when, and on what evidence. */
function besideLedgered(fresh: LedgerEntry, was: LedgerEntry | undefined, scopes: readonly PageScope[]): LedgerEntry {
  if (!fresh.scope || !was) return fresh;
  const here = new Set(fresh.scope);
  const key = (f: AgentFinding): string => judgedFindingId(fresh.criteriaId, f);
  const ownedBy = (pages: [string, LedgerPageEntry][], from: LedgerEntry, to: LedgerEntry): [string, LedgerPageEntry][] =>
    pages.map(([id, { decidedBy, auditor, date, ...said }]) => {
      const who: Ruler = decidedBy ? { decidedBy, auditor } : { decidedBy: from.decidedBy, auditor: from.auditor };
      const when = date ?? from.date;
      return [
        id,
        { ...said, ...(isSameRuler(who, to) ? {} : (who as Pick<LedgerPageEntry, "decidedBy" | "auditor">)), ...(when === to.date ? {} : { date: when }) },
      ];
    });
  const scope = [...new Set([...(was.scope ?? []), ...fresh.scope])].sort();
  const under = (entry: LedgerEntry, over: Partial<LedgerEntry> = {}): LedgerEntry => {
    const elsewhere = Object.entries(was.pages ?? {}).filter(([id]) => !here.has(id));
    const pages = Object.fromEntries([...ownedBy(elsewhere, was, entry), ...ownedBy(Object.entries(fresh.pages ?? {}), fresh, entry)]);
    const refusals = [...(was.refusals ?? []).filter((r) => r.page && !here.has(r.page)), ...(fresh.refusals ?? [])];
    const { pages: _pages, refusals: _refusals, ...own } = { ...entry, ...over };
    const both =
      own.verdict === "NC" && !own.siteWide ? reconciled({ findings: own.findings, pages }, scopes, key) : Object.keys(pages).length ? { pages } : {};
    return { ...own, ...both, ...(refusals.length ? { refusals } : {}), scope };
  };
  if (was.verdict === "NC") {
    const elsewhere = Object.fromEntries(Object.entries(was.pages ?? {}).filter(([id]) => !here.has(id)));
    const located = foundElsewhere(was.findings, here);
    const found = was.siteWide ? located : reconciled({ findings: located, pages: elsewhere }, scopes, key).findings;
    // What is missing from the whole site is missing from these pages too, whatever else fails there.
    if (was.siteWide || (found.length && fresh.verdict !== "NC")) return under(was, { findings: found });
    if (found.length) {
      const findings = [...new Map([...found, ...(fresh.findings ?? [])].map((f) => [key(f), f])).values()];
      const { auditor: _who, ...ruled } = fresh;
      return under({ ...ruled, ...whoRuled(jointRuler(was, fresh)), findings, ...jointEvidence(was, fresh) });
    }
  }
  if (fresh.verdict === "manual" && fresh.pages && (was.verdict === "C" || was.verdict === "NA")) return under(was);
  return under(fresh);
}

/** Merge fresh entries over an existing ledger — same criterion, newest wins, page by page when it was
 *  limited to some of them. A refresh pass that only re-adjudicated part of the grid must not delete the
 *  rest. `scopes`: the audit's pages, which say where a failure sits. */
export function mergeLedger(existing: VerdictLedger | undefined, standard: StandardId, fresh: LedgerEntry[], scopes: readonly PageScope[] = []): VerdictLedger {
  const base = existing && existing.standard === standard ? existing : emptyLedger(standard);
  const byId = new Map(base.entries.map((e) => [e.criteriaId, e]));
  for (const e of fresh) byId.set(e.criteriaId, besideLedgered(e, byId.get(e.criteriaId), scopes));
  return { ...base, schemaVersion: SCHEMA_VERSION, standard, entries: [...byId.values()] };
}

export interface PrunedLedgerResult {
  ledger: VerdictLedger;
  removedEntries: number;
  removedFindings: number;
}

/** Remove claims withdrawn by `verify --prune` from the reusable verdict ledger too.
 * Otherwise the repaired audit is honest for one run, then the next replay resurrects the
 * exact claim the independent reviewer rejected. A reopened criterion is deleted, unless pages the
 * trial did not concern keep their outcome (#287): the entry then replays as « to assess » with
 * those pages and the reason. A criterion that remains NC keeps only its still-supported findings.
 * A named human's entry is never touched: the trial does not overturn it. A claim takes the finding it
 * names, as in the audit; one that names none takes what sits on its element, when that is one finding.
 *
 * Both sides are keyed on `identityFile` against the audited `root`: the todo comes from a fresh
 * harvest, the ledger from whatever machine recorded it. `taken` is what `pruneRefuted` withdrew. */
export function pruneLedger(
  ledger: VerdictLedger,
  items: VerifyItem[],
  reopenedCriteria: readonly string[],
  clearedConformities: readonly string[],
  root?: string,
  taken: Record<string, Withdrawal> = {},
): PrunedLedgerResult {
  const reopened = new Set(reopenedCriteria);
  const cleared = new Set(clearedConformities);
  const withdrawn = new Map<string, VerifyItem[]>();
  const siteWide = new Set<string>();
  const placeOf = (f: { file: string; line: number; selector?: string }) => `${identityFile(f.file, root)}|${f.line}|${(f.selector ?? "").trim()}`;
  for (const item of items) {
    if ((item.verdict ?? "").trim().toLowerCase() !== "refuted" && (item.verdict ?? "").trim().toLowerCase() !== "unsupported") continue;
    if (item.kind === "c") continue;
    if (item.siteWide) {
      siteWide.add(item.criteriaId);
      continue;
    }
    withdrawn.set(item.criteriaId, [...(withdrawn.get(item.criteriaId) ?? []), item]);
  }

  let removedEntries = 0;
  let removedFindings = 0;
  const entries: LedgerEntry[] = [];
  for (const entry of ledger.entries) {
    const id = entry.criteriaId;
    const claims = withdrawn.get(id) ?? [];
    const back = reopened.has(id);
    const said = taken[id];
    const about: VerdictRefusal[] = said?.refusals.length
      ? said.refusals
      : cleared.has(id)
        ? [{ criterion: id, verdict: "C", tests: [], cause: "refuted" }]
        : [];
    const siteGone = !!entry.siteWide && siteWide.has(id);
    if (entry.decidedBy === "human" || (!back && !about.length && !claims.length && !siteGone)) {
      entries.push(entry);
      continue;
    }
    const nameOf = (f: AgentFinding): string => judgedFindingId(id, f, identityFile(f.file, root));
    const recorded = [...(entry.findings ?? []), ...pageFailures(entry.pages, nameOf)];
    const gone = new Set<string>();
    for (const item of claims) {
      const here = recorded.filter((f) => placeOf(f) === placeOf(item));
      // The file spelled as the report spelled it.
      const idOf = (f: AgentFinding): string => judgedFindingId(id, f, item.file);
      const names = item.id ? namedIn(item.id, here.map(idOf)) : [];
      const named = item.id ? here.filter((f) => names.includes(idOf(f))) : here;
      const about = new Set(named.map(nameOf));
      if (about.size === 1) gone.add([...about][0]!);
    }
    const refuted = (f: AgentFinding): boolean => back || gone.has(nameOf(f));
    const lost = (entry.findings ?? []).filter(refuted);
    let findings = entry.findings?.filter((f) => !refuted(f));
    // The PER-PAGE outcomes (#197), by the very rule the audit's own are repaired with.
    const left = withdrawFromPages(entry.pages, about, refuted, releasedRefs(lost, findings ?? []));
    removedFindings += new Set(recorded.filter(refuted).map(nameOf)).size;
    // An NC with no finding left must not replay, unless a page's own failure still stands: the
    // run-wide verdict then rests on it, as the audit's does. What is missing from the whole site still is.
    const emptied = (lost.length > 0 || siteGone) && (!entry.siteWide || siteGone);
    if (entry.verdict === "NC" && (!entry.siteWide || siteGone)) findings = reconciled({ findings, pages: left.pages }, [], nameOf).findings;
    const open = entry.verdict === "NC" ? back || (emptied && !findings?.length) : back || about.length > 0;
    const refusals = [...(entry.refusals ?? []), ...left.refusals];
    const kept = { ...(left.pages ? { pages: left.pages } : {}), ...(refusals.length ? { refusals } : {}) };
    const { pages: _pages, refusals: _refusals, ...own } = entry;
    if (!open) {
      if (siteGone) for (const said of ["siteWide", "justification", "citations"] as const) delete own[said];
      entries.push({ ...own, ...(findings ? { findings } : {}), ...kept });
      continue;
    }
    if (entry.verdict !== "manual" || !left.pages) removedEntries++;
    if (!left.pages) continue;
    const { evidenceFingerprint, evidenceAnchors, evidenceFiles, evidenceCount, date, decidedBy } = entry;
    const justification = said?.justification ?? entry.justification;
    entries.push({
      criteriaId: id,
      verdict: "manual",
      ...(justification ? { justification } : {}),
      reason: "undecidable",
      ...kept,
      ...(entry.scope ? { scope: entry.scope } : {}),
      evidenceFingerprint,
      ...(evidenceAnchors !== undefined ? { evidenceAnchors } : {}),
      ...(evidenceFiles ? { evidenceFiles } : {}),
      evidenceCount,
      date,
      decidedBy,
    });
  }
  return { ledger: { ...ledger, entries }, removedEntries, removedFindings };
}

export interface ReplayResult {
  /** The ledger's still-valid verdicts, as an ordinary adjudication for `applyAdjudication`. */
  adj: AdjudicationFile;
  /** Criteria whose verdict still matches the evidence and will be folded. */
  fresh: string[];
  /** Criteria whose evidence changed since the verdict — dropped, with the reason to report. */
  stale: string[];
  /** The page outcomes dropped from a verdict that otherwise holds: their page shows something new. */
  stalePages: { criterion: string; page: string }[];
  /** The failures dropped from a non-conformity that stands on others: their element is no longer there. */
  staleFindings: { criterion: string; file: string; line: number }[];
  /** Ledger entries for criteria the engine no longer leaves open (it decided them itself, or
   *  they are not part of this standard). Dropped: the engine outranks a stored verdict. */
  obsolete: string[];
  /** Open criteria the ledger says nothing about — they stay to assess, and are what a refresh
   *  pass has to adjudicate. */
  missing: string[];
  /** Per-criterion residual reasons for everything that did NOT fold, ready to hand to
   *  `applyAdjudication`. */
  residualReasons: Record<string, string>;
  /** What a counter-review withdrew from the replayed verdicts, for `applyAdjudication` to say. */
  withdrawn: Record<string, Withdrawal>;
  /** The criteria the engine decides and a named auditor ruled on all the same (#271), for
   *  `applyAdjudication` to take although they are not open. */
  reopen: string[];
}

/** Rebuild a ledger into an adjudication for THIS audit, dropping what no longer holds.
 *
 *  The worklist is a pure function of the audit, so re-deriving it here reconstructs the very
 *  evidence anchors the citation gate checks against — the fold that follows is the same fold,
 *  with the same refusals. Nothing about a ledger entry is trusted except that it was written:
 *  its fingerprint is recomputed, its criterion must still be open, and its citations are
 *  re-grounded downstream. */
export function replayLedger(audit: AuditResult, ledger: VerdictLedger, opts: { cwd?: string; standard?: StandardId } = {}): ReplayResult {
  const standard = opts.standard ?? ledger.standard ?? CORE;
  // An auditor may rule what the engine decided, and only an auditor: theirs is not obsolete.
  const reviewed = new Set(ledger.reviews?.standard === standard ? ledger.reviews.records.map((r) => r.criterion) : []);
  const reopen = ledger.entries.filter((e) => e.decidedBy === "human" && reviewed.has(e.criteriaId)).map((e) => e.criteriaId);
  const worklist = buildAdjudicationWorklist(audit, { cwd: opts.cwd, standard, reopen });
  const open = new Map(worklist.map((it) => [it.criteriaId, it]));
  const byId = new Map(ledger.entries.map((e) => [e.criteriaId, e]));

  const items: AdjudicationItem[] = [];
  const fresh: string[] = [];
  const stale: string[] = [];
  const stalePages: ReplayResult["stalePages"] = [];
  const staleFindings: ReplayResult["staleFindings"] = [];
  const obsolete: string[] = [];
  const missing: string[] = [];
  const residualReasons: Record<string, string> = {};
  const withdrawn: Record<string, Withdrawal> = {};
  // Whether this run read everything it says it read. The subset rule below is only sound over
  // a complete harvest — see `verdictStillHolds`.
  // Today's spelling of every audited input, keyed on its ledger identity: a capture by its
  // published path, a source file by its path under the root.
  const root = opts.cwd ?? ".";
  const currentFiles = new Map<string, string>();
  for (const input of audit.scope.inputs) currentFiles.set(identityFile(input, root), input);
  // DID THIS RUN READ EVERY PAGE IT SAYS IT READ?
  //
  // `unreadableCaptures` answers that against ONE root, and a replay does not always run from
  // the root the audit did — a temp checkout, a monorepo package, a `--cwd` elsewhere. Asked
  // that way it reported every capture missing and staled the whole ledger on a run where
  // nothing was wrong. So a capture counts as read when it is where the AUDIT'S OWN INPUTS say
  // it is, or where this checkout would put it; only a page neither answer can find is a hole.
  const unreadable = (audit.scope.pagesAudited ?? []).filter((id) => {
    const canonical = `${PAGES_DIR}/${id}/dom.html`;
    const fromInputs = currentFiles.get(canonical);
    return !(fromInputs && existsSync(fromInputs)) && !existsSync(join(root, canonical));
  });
  const harvestComplete = unreadable.length === 0;
  const scopes = pagesOf(audit);

  // What a worklist limited to these pages shows today of one criterion: with their states of today, as it
  // would be limited now. One captured since was seen by nobody.
  const limitedHarvest = new Map<string, Evidence[]>();
  const shownFor = (it: AdjudicationItem, recorded: string[] | undefined): Evidence[] => {
    const pages = resolveAdjudicationScope(audit, { pages: recorded ?? [] }).pages;
    if (!pages) return it.evidence;
    const key = `${it.criteriaId}|${pages.join("|")}`;
    const known = limitedHarvest.get(key);
    if (known) return known;
    const shown = buildAdjudicationWorklist(audit, { cwd: opts.cwd, standard, reopen, pages, criteria: [it.criteriaId] })[0]?.evidence ?? [];
    limitedHarvest.set(key, shown);
    return shown;
  };

  for (const e of ledger.entries) if (!open.has(e.criteriaId)) obsolete.push(e.criteriaId);

  for (const it of worklist) {
    const recorded = byId.get(it.criteriaId);
    if (!recorded) {
      missing.push(it.criteriaId);
      residualReasons[it.criteriaId] = "No verdict in the ledger — this criterion has never been adjudicated. Run an adjudication pass to record one.";
      continue;
    }
    const { entry: e, gone } = harvestComplete
      ? stillFailing(recorded, it.evidence, currentFiles, { ...(opts.cwd ? { cwd: opts.cwd } : {}), root })
      : { entry: recorded, gone: [] };
    const held = verdictStillHolds(e, it.evidence, {
      harvestComplete,
      fileExists: (f) => existsSync(join(root, f)),
      root,
    });
    if (held.holds && gone.length) {
      if (!reconciled({ findings: e.findings, pages: e.pages }, [], (f) => judgedFindingId(it.criteriaId, f)).findings.length) {
        stale.push(it.criteriaId);
        residualReasons[it.criteriaId] =
          `Ledger verdict is STALE — what it failed is no longer there as it was on ${e.date} (${gone.map((f) => `${f.file}:${f.line}`).join(", ")}). Re-adjudicate this criterion: a correction is not yet a conformity.`;
        continue;
      }
      staleFindings.push(...gone.map((f) => ({ criterion: it.criteriaId, file: f.file, line: f.line })));
    }
    const standing = (page: string): boolean => pageStillHolds(e, page, shownFor(it, e.pages![page]!.scope), scopes, root);
    // RULED ONE PAGE AFTER ANOTHER, the criterion was never ruled on the evidence of the whole run: each
    // page answers for itself, and what no longer holds elsewhere takes nothing from it.
    const apart = !held.holds && harvestComplete && !!e.scope && e.verdict !== "NC" && Object.keys(e.pages ?? {}).some(standing);
    if (!held.holds && !apart) {
      stale.push(it.criteriaId);
      residualReasons[it.criteriaId] = held.why;
      continue;
    }
    const verdict = apart ? "manual" : e.verdict;
    const said = held.holds || e.verdict === "manual" ? (e.justification ?? "") : held.why;
    // A page ruled apart answers for itself. Under a conformity of the whole run, that the run still holds
    // does not settle it: what reached the page may be a content the run had read elsewhere. Recorded
    // without its own evidence, nothing says it moved, and it goes with the run.
    const whole = verdict === "C" || verdict === "NA";
    const own = Object.keys(e.pages ?? {}).filter((page) => !whole || typeof e.pages![page]!.evidenceAnchors === "string");
    const outdated = new Set(own.filter((page) => !standing(page)));
    // The conformity of the run then answers for the other pages, one by one, and the criterion is open.
    const others = scopes.filter((p) => p.basis !== "not-audited" && !outdated.has(p.id) && !outdated.has(p.parent ?? "")).map((p) => p.id);
    if (whole && outdated.size && !others.length) {
      stale.push(it.criteriaId);
      residualReasons[it.criteriaId] =
        `Ledger verdict is STALE — every page it was recorded for shows something new since ${e.date}. Re-adjudicate this criterion.`;
      continue;
    }
    fresh.push(it.criteriaId);
    stalePages.push(...[...outdated].map((page) => ({ criterion: it.criteriaId, page })));
    const pages = Object.fromEntries(Object.entries(e.pages ?? {}).filter(([page]) => !outdated.has(page)));
    const refusals: VerdictRefusal[] = [
      ...(e.refusals ?? []),
      ...[...outdated].map((page) => ({
        criterion: it.criteriaId,
        verdict: e.pages![page]!.status as "C" | "NA",
        tests: [],
        page,
        cause: "evidence-changed" as const,
      })),
    ];
    if (refusals.length) withdrawn[it.criteriaId] = { ...(e.verdict === "manual" && e.justification ? { justification: e.justification } : {}), refusals };
    const scope = whole && outdated.size ? others : verdict === "manual" ? e.scope : undefined;
    // Rebuild the item on TODAY's harvested evidence, carrying only the decision from the
    // ledger. The stored citations still have to be found among that evidence, which is what
    // makes the replay a re-verification rather than a restore.
    items.push({
      ...it,
      verdict,
      justification: said,
      reason: e.reason ?? (apart ? "undecidable" : null),
      ...(scope ? { scope } : {}),
      ...(e.siteWide ? { siteWide: e.siteWide } : {}),
      findings: reanchor(e.findings, it.evidence, currentFiles, root) ?? [],
      ...(e.citations && verdict === e.verdict ? { citations: reanchor(e.citations, it.evidence, currentFiles, root) ?? [] } : {}),
      ...recordedSupport(e),
      ...(e.recommendations ? { recommendations: reanchor(e.recommendations, it.evidence, currentFiles, root) ?? [] } : {}),
      // The per-page outcomes (#197) travel with the decision, re-anchored against today's
      // evidence exactly like the run-level citations; the fold re-gates each page.
      ...(Object.keys(pages).length ? { pages: reanchorPages(pages, it.evidence, currentFiles, root) } : {}),
      // Who ruled travels with the decision; the fold re-checks the auditor's name. A person's verdict
      // that names nobody is refused there, never handed to the agent.
      ...(e.decidedBy === "human" && !auditorOf(e) ? { decidedBy: "human" as const } : whoRuled(e)),
    });
  }

  return {
    adj: { tool: "ultra11y", kind: "adjudication", schemaVersion: SCHEMA_VERSION, standard, auditDate: audit.date, items },
    fresh,
    stale,
    stalePages,
    staleFindings,
    obsolete,
    missing,
    residualReasons,
    withdrawn,
    reopen,
  };
}
