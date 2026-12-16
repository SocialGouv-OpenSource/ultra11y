// APPLYING WHAT THE REFUTATION TRIAL DECIDED.
//
// `verify --apply` has always been a GATE: it counts the refuted claims and exits non-zero.
// That is the right shape for a human-adjudicated run — someone reads the failure and fixes
// the report. It is the wrong shape for the run this exists to make safe.
//
// A cheap adjudicator over-accuses as a matter of course. Measured on a full RGAA pass with
// Haiku: 74 non-conformities where a stronger model, gated identically, found 57 — and 19 of
// them on criteria the reference ledger had cleared. With that model the refutation pass is
// not a formality that occasionally trips; it fires every run. A pipeline whose only outcome
// is red is a pipeline nobody runs twice, and the safety it was supposed to add is gone.
//
// So `--prune` applies the outcome. The two axes are NOT symmetric, and the asymmetry is the
// whole doctrine:
//
//   A refuted NON-CONFORMITY is deleted — from the verdicts and every count; `audit.withdrawn`
//   keeps it, with what the trial said, for the record. If it was the criterion's last one, the criterion
//   goes back to « to assess » — never to conforming. Deleting a failure does not establish a
//   pass; it establishes that nobody has shown one.
//
//   A refuted CONFORMITY sends its criterion back to « to assess » too, and never to NC.
//   Refuting a conformity proves nothing against the criterion — only that the evidence
//   offered observed a presence rather than a relevance.
//
// Both land on « to assess » from opposite directions, which is the only honest place for a
// claim that was withdrawn with nothing put in its stead.
//
// A CONFORMITY THAT STOOD NO TRIAL DOES NOT STAND EITHER. A claimed conformity the verdicts
// file never ruled on — absent because the worklist was capped, left blank, or carrying an
// unknown token — goes back to « to assess » as well, with a reason saying it was never tried.
// Leaving it `C` while the step reported it as « going back » is how a capped trial used to
// let 34 untried claims through every later gate. A non-conformity that stood no trial is
// left as it is: keeping an unexamined failure on the record is the conservative direction.
//
// AND IT NEVER REWRITES AN ENGINE VERDICT. A criterion the deterministic engine decided is
// recomputed from source on every run: pruning it here would be undone by the next audit, and
// a rule that produces a false positive is a bug in the rule, fixed in the rule. Only recorded
// JUDGEMENTS are pruned, which is the same line `conformityClaimsFromAudit` draws.
import { humanlyDecided, namedIn, reviewFindingId } from "./human-overlay.js";
import type { AuditResult, CriterionResult, Finding, Lang, PackCriterionAdjudication, PageScope, VerdictRefusal, Withdrawal } from "./types.js";
import { type Evidence, adjudicationLimits, earlierOf, evidenceForCriteria, occurrenceFiles, recomputeTallies } from "./adjudicate.js";
import { fileOnPage, pagesOf } from "./pages.js";
import { PAGES_DIR, snapshotPageId } from "./snapshot.js";
import { type StandardId, isCore } from "./standards/index.js";
import { refusalsText, unsupportedClaims } from "./verdict-support.js";
import type { VerifyItem } from "./verify.js";

/** Verdicts that WITHDRAW a claim. `partial` is deliberately absent: it means the claim holds
 *  and its wording is imprecise, which is a report edit, not a retraction. The pair here is
 *  exactly the pair `applyVerdicts` fails the gate on. */
const WITHDRAWN: ReadonlySet<string> = new Set(["refuted", "unsupported"]);

/**
 * A CONFORMITY THE COLLECTION DOES NOT SUPPORT IS NOT SAVED BY A REVIEWER (#242). Two models agreeing
 * that a criterion is met does not add the measure neither of them had: a claim the gate refuses
 * (src/verdict-support.ts) is `unsupported` here, whatever the trial answered, carrying why.
 *
 * Returns new items; a claim already withdrawn, or never ruled on, keeps its own outcome.
 */
export function withholdUnsupported(audit: AuditResult, standard: StandardId, items: VerifyItem[], root = "."): VerifyItem[] {
  if (!items.some((it) => it.kind === "c")) return items;
  // Each claim on its own evidence: the run's, or the page's it names.
  const claimOf = (criterion: string, page?: string): string => JSON.stringify([criterion, page]);
  const unsupported = new Map(unsupportedClaims(audit, standard, root).map((x) => [claimOf(x.criterion, x.page), x.refusals]));
  return items.map((it) => {
    const refusals = it.kind === "c" ? unsupported.get(claimOf(it.criteriaId, it.page)) : undefined;
    return refusals && ["supported", "partial"].includes((it.verdict ?? "").trim().toLowerCase()) ? { ...it, verdict: "unsupported" as const, refusals } : it;
  });
}

const REASON = {
  fr: {
    evidence: (why: string) =>
      `Conformité revendiquée que les preuves collectées n'étayent pas : ${why}. Le critère retourne « à évaluer » — il ne devient PAS une non-conformité.`,
    nc: "Non-conformité réfutée à la contre-expertise : le constat ne tient pas sur l'élément cité. Le critère retourne « à évaluer » — réfuter une non-conformité n'établit pas la conformité.",
    site: "Non-conformité de tout le site réfutée à la contre-expertise : les pages citées ne l'établissent pas. Le critère retourne « à évaluer » — réfuter une non-conformité n'établit pas la conformité.",
    c: "Conformité revendiquée non étayée à la contre-expertise : l'évidence citée constate une présence, pas une conformité. Le critère retourne « à évaluer » — il ne devient PAS une non-conformité.",
    na: "« Non applicable » non étayé à la contre-expertise : rien n'avait été collecté, et l'absence de collecte ne prouve pas que le périmètre ne contient rien de concerné. Le critère retourne « à évaluer » — il ne devient PAS une non-conformité.",
    untried:
      "Conformité revendiquée jamais mise à l'épreuve : la contre-expertise n'a rendu aucun verdict sur elle (absente de la worklist, ou laissée sans verdict). Le critère retourne « à évaluer » — il ne devient PAS une non-conformité.",
  },
  en: {
    evidence: (why: string) =>
      `Claimed conformity the collected evidence does not support: ${why}. The criterion goes back to “to assess” — it does NOT become a non-conformity.`,
    nc: "Non-conformity refuted on review: the observation does not hold on the cited element. The criterion goes back to “to assess” — refuting a non-conformity does not establish conformity.",
    site: "Non-conformity of the whole site refuted on review: the cited pages do not establish it. The criterion goes back to “to assess” — refuting a non-conformity does not establish conformity.",
    c: "Claimed conformity unsupported on review: the cited evidence observes a presence, not a conformity. The criterion goes back to “to assess” — it does NOT become a non-conformity.",
    na: "“Not applicable” unsupported on review: nothing had been harvested, and an empty harvest does not prove the scope holds nothing concerned. The criterion goes back to “to assess” — it does NOT become a non-conformity.",
    untried:
      "Claimed conformity never tried: the review returned no verdict on it (absent from the worklist, or left without a verdict). The criterion goes back to “to assess” — it does NOT become a non-conformity.",
  },
} as const;

export interface PruneResult {
  audit: AuditResult;
  /** What the trial took back, by criterion: the same data repairs the ledger (`pruneLedger`). */
  withdrawn: Record<string, Withdrawal>;
  /** The page outcomes removed with a withdrawn conformity, each with its reason (#287). */
  withdrawnPages: VerdictRefusal[];
  /** Agent non-conformities deleted because the trial withdrew them. */
  removedFindings: number;
  /** Criteria whose last non-conformity was deleted, so they are open again. */
  reopenedCriteria: string[];
  /** Criteria whose claimed conformity was withdrawn, so they are open again. */
  clearedConformities: string[];
  /** Criteria whose claimed conformity was never tried, so they are open again. A subset of
   *  `clearedConformities`, named apart so the caller can say why. */
  untriedConformities: string[];
  /** Withdrawn claims left untouched because they name an ENGINE verdict. Reported rather
   *  than silently dropped: a refuted engine finding is a real signal about a RULE, and the
   *  caller should be able to say how many it is sitting on. */
  skippedEngine: number;
  /** The claims behind `skippedEngine`, so a caller can name each contested engine decision
   *  rather than only count them (`verify --summary`, src/trial-summary.ts). */
  skippedEngineClaims: VerifyItem[];
  /** Withdrawn claims left untouched because a NAMED HUMAN auditor ruled them
   *  (`decidedBy: "human"`). The auditor is the second reader: a refuter does not overturn
   *  them, and the caller says so rather than counting them as engine verdicts. */
  skippedHuman: number;
  /** The claims behind `skippedHuman`. */
  skippedHumanClaims: VerifyItem[];
  /** Withdrawn claims left untouched because they fit several findings of one line and carry no id that says
   *  which (a list written before findings had one, or before it told the elements of a line apart). Applied
   *  to none: the claim is to be tried again. */
  ambiguousClaims: VerifyItem[];
}

/** Is this record still a clearing claim (C, or an NA folded to C)? An untried conformity on a
 *  criterion that is no longer clearing — re-ruled since the worklist was cut — is left alone. */
const clearing = (rec: { status?: string }): boolean => rec.status === "C" || rec.status === "NA";

/** One element, keyed as the worklist keys it: file, line and selector. It says where a finding is, never
 *  which one it is: several may sit on it (`reviewFindingId` names each). */
const key = (file: string, line: number, selector: string): string => `${file.trim()}|${line}|${(selector ?? "").trim()}`;

const unique = <T>(xs: readonly T[]): T[] => [...new Map(xs.map((x) => [JSON.stringify(x), x])).values()];

/** The test a record fails over the whole site, when it is non-conforming with no element to point at:
 *  what the report names its claim by (`siteClaimLines`, src/auditor.ts). */
export function siteWideTest(rec: { id: string; status?: string; siteWide?: string; findings?: Finding[] } | undefined): string | undefined {
  if (rec?.status !== "NC") return undefined;
  return rec.siteWide ?? (rec.findings?.some((f) => !f.advisory) ? undefined : rec.id);
}

/** Is this page one of those the refusals are about? */
export const isWithdrawnOn = (about: readonly VerdictRefusal[], page: string): boolean => about.some((r) => r.page === undefined || r.page === page);

/** The findings (`file:line`) a criterion no longer carries, as `notShownHere` names them. */
export function releasedRefs(lost: readonly { file: string; line: number }[], kept: readonly { file: string; line: number }[]): Set<string> {
  const still = new Set(kept.map(refOf));
  return new Set(lost.map(refOf).filter((x) => !still.has(x)));
}

/** The failures established page by page, each finding once. */
export function pageFailures<F>(pages: Record<string, { status: string; findings?: F[] }> | undefined, keyOf: (f: F) => string): F[] {
  const found = Object.values(pages ?? {}).flatMap((p) => (p.status === "NC" ? (p.findings ?? []) : []));
  return [...new Map(found.map((f) => [keyOf(f), f])).values()];
}

const refOf = (f: { file: string; line: number }): string => `${f.file}:${f.line}`;

/** The first of a criterion's failures that sits on this page and that the page's C or NA does not name
 *  among those not shown there (`notShownHere`, #231). The two cannot both be said. */
export function contradiction<F extends { file: string; line: number }>(
  failures: readonly F[],
  page: PageScope,
  notShown: readonly string[] = [],
): F | undefined {
  return failures.find((f) => fileOnPage(f.file, page) && !notShown.includes(refOf(f)));
}

/**
 * A RUN AND ITS PAGES TELL ONE STORY. The one rule that puts a criterion's failures beside its page
 * outcomes, whoever brings them together: a ruling, a second reading, a trial, the ledger.
 *
 * What fails on one page is one of the criterion's failures, listed once. And a page is not cleared of a
 * failure that sits on it: the outcome goes, and the page reads as non-conforming. What a named auditor
 * ruled of a page is theirs: it stays, and says which failures it does not hold for.
 */
export function reconciled<
  F extends { file: string; line: number; advisory?: boolean },
  P extends { status: string; findings?: F[]; notShownHere?: string[]; decidedBy?: string },
>(
  said: { findings?: readonly F[]; pages?: Record<string, P> },
  scopes: readonly PageScope[],
  keyOf: (f: F) => string,
): { findings: F[]; pages?: Record<string, P> } {
  const own = said.findings ?? [];
  const had = new Set(own.map(keyOf));
  const findings = [...own, ...pageFailures(said.pages, keyOf).filter((f) => !had.has(keyOf(f)))];
  const failures = findings.filter((f) => !f.advisory);
  const pages = Object.entries(said.pages ?? {}).flatMap(([id, p]): [string, P][] => {
    const page = p.status === "NC" ? undefined : scopes.find((x) => x.id === id);
    if (!page || !contradiction(failures, page, p.notShownHere)) return [[id, p]];
    if (p.decidedBy !== "human") return [];
    const beside = failures.filter((f) => fileOnPage(f.file, page)).map(refOf);
    return [[id, { ...p, notShownHere: [...new Set([...(p.notShownHere ?? []), ...beside])] }]];
  });
  return { findings, ...(pages.length ? { pages: Object.fromEntries(pages) } : {}) };
}

/**
 * WHAT IS LEFT OF A VERDICT'S PAGE OUTCOMES once the trial has spoken (#287). The audit and the
 * ledger store the same outcomes under two finding types, and both are repaired here.
 *
 * A C or an NA goes when the refutation is about its page. An NC goes only when its own findings
 * were refuted. Everything else stands, and names no finding that is no longer there: the fold
 * refuses a `notShownHere` pointing at nothing, and the whole verdict with it.
 */
export function withdrawFromPages<F, P extends { status: string; findings?: F[]; notShownHere?: string[]; decidedBy?: string }>(
  pages: Record<string, P> | undefined,
  about: readonly VerdictRefusal[],
  refuted: (f: F) => boolean,
  released: ReadonlySet<string>,
): { pages?: Record<string, P>; refusals: VerdictRefusal[] } {
  const kept: Record<string, P> = {};
  const refusals: VerdictRefusal[] = [];
  for (const [page, outcome] of Object.entries(pages ?? {})) {
    // A page a named auditor ruled inside a model's entry is theirs: the trial does not overturn it.
    if (outcome.decidedBy === "human") {
      kept[page] = outcome;
      continue;
    }
    if (outcome.status !== "NC" && isWithdrawnOn(about, page)) {
      const verdict = outcome.status === "NA" ? "NA" : "C";
      refusals.push(...about.filter((r) => isWithdrawnOn([r], page)).map((r) => ({ ...r, verdict: verdict as "C" | "NA", page })));
      continue;
    }
    const { findings, notShownHere, ...rest } = outcome;
    const left = findings?.filter((f) => !refuted(f));
    if (outcome.status === "NC" && !left?.length) continue;
    const notShown = notShownHere?.filter((ref) => !released.has(ref));
    kept[page] = { ...rest, ...(left ? { findings: left } : {}), ...(notShown?.length ? { notShownHere: notShown } : {}) } as P;
  }
  return { ...(Object.keys(kept).length ? { pages: kept } : {}), refusals: unique(refusals) };
}

/**
 * WHICH PAGES A REFUTED CONFORMITY IS ABOUT, by criterion: those its evidence sits on.
 *
 * The worklist shows a content once, at one anchor, whatever the number of pages rendering it, so
 * the refutation of that anchor is about all of them. A journey state is its page in another state,
 * and takes the page with it. A doubt on the cells of a page names no element: it is about that page
 * (`doubted`), whatever the page shares with others. Evidence no page can be named for (an uncited claim, a source no page
 * declares) is about the whole run. What the collection refused (`refusals`) names its own pages.
 */
function refutedOn(audit: AuditResult, standard: StandardId, withdrawn: readonly VerifyItem[], root: string): Map<string, VerdictRefusal[]> {
  const out = new Map<string, VerdictRefusal[]>();
  const claims = withdrawn.filter((it) => it.kind === "c");
  if (!claims.length) return out;
  const scopes = pagesOf(audit);
  const cited = claims.filter((it) => !it.refusals?.length && !it.uncited && !it.doubted).map((it) => it.criteriaId);
  const evidence =
    scopes.length && cited.length
      ? evidenceForCriteria(audit, cited, { cwd: root, standard, ...(audit.scope.diff ? { scope: { diff: audit.scope.diff } } : {}) })
      : new Map<string, Evidence[]>();
  const { citationDrift } = adjudicationLimits(root);
  const pagesWith = (file: string): string[] => {
    const on = scopes.filter((p) => fileOnPage(file, p)).flatMap((p) => [p.id, ...(p.parent ? [p.parent] : [])]);
    const own = snapshotPageId(file);
    return on.length || !own ? on : [own];
  };
  for (const it of claims) {
    const note = it.note?.trim();
    const about = (page?: string): VerdictRefusal => ({
      criterion: it.criteriaId,
      verdict: it.uncited ? "NA" : "C",
      tests: [],
      ...(page ? { page } : {}),
      cause: "refuted",
      ...(note ? { detail: note } : {}),
    });
    const cites = it.uncited || it.doubted ? [] : it.citations?.length ? it.citations : [it];
    const pages = cites.map((c) => [c.file, ...occurrenceFiles(evidence.get(it.criteriaId) ?? [], c, citationDrift)].flatMap(pagesWith));
    pages.push(...(it.doubted ?? []).map((p) => pagesWith(`${PAGES_DIR}/${p}/dom.html`)));
    // A claim made for one page is withdrawn on it, whatever its evidence says, or does not say, of the rest.
    if (it.page !== undefined) pages.push([it.page]);
    const refused = it.page === undefined ? it.refusals : it.refusals?.map((r) => ({ ...r, page: it.page }));
    const found = refused?.length ? refused : pages.length && pages.every((p) => p.length) ? [...new Set(pages.flat())].map(about) : [about()];
    out.set(it.criteriaId, unique([...(out.get(it.criteriaId) ?? []), ...found]));
  }
  return out;
}

/**
 * Apply a filled refutation worklist to an audit, returning a NEW audit.
 *
 * The input is never mutated: a caller that decides not to write the result — because the gate
 * failed for another reason, because it is only reporting — must still hold the audit it had.
 */
export function pruneRefuted(
  audit: AuditResult,
  standard: StandardId,
  items: VerifyItem[],
  lang: Lang = "en",
  untried: VerifyItem[] = [],
  root = ".",
): PruneResult {
  const next: AuditResult = structuredClone(audit);
  const reason = REASON[lang] ?? REASON.en;
  const withdrawn = items.filter((it) => WITHDRAWN.has((it.verdict ?? "").trim().toLowerCase()));
  // A criterion withdrawn on one item is withdrawn, whatever another item left blank.
  const withdrawnIds = new Set(withdrawn.filter((it) => it.kind === "c").map((it) => it.criteriaId));
  const untriedC = new Set(untried.filter((it) => it.kind === "c" && it.page === undefined && !withdrawnIds.has(it.criteriaId)).map((it) => it.criteriaId));
  const untriedPages = untried.filter((it) => it.kind === "c" && it.page !== undefined);
  // Withdrawn for the run, or only on pages of a criterion that was not cleared as a whole.
  const runWideC = new Set(withdrawn.filter((it) => it.kind === "c" && it.page === undefined).map((it) => it.criteriaId));
  const removedNc = new Map<string, VerifyItem[]>(); // criterion → the failures withdrawn from it
  const removedSite = new Map<string, VerifyItem>(); // criterion → its failure of the whole site
  const withdrawnC = new Set<string>();
  // Criteria whose withdrawn clearing claim cited NOTHING — an NA — so the recorded reason
  // speaks of an empty harvest, not of « cited evidence » that never existed.
  const withdrawnUncited = new Set<string>();
  const gated = new Map<string, VerdictRefusal[]>();
  const notes = new Map<string, string[]>();
  for (const it of withdrawn) {
    if (it.kind === "c") {
      withdrawnC.add(it.criteriaId);
      if (it.uncited) withdrawnUncited.add(it.criteriaId);
      if (it.refusals?.length) gated.set(it.criteriaId, it.refusals);
    } else if (it.siteWide) removedSite.set(it.criteriaId, it);
    else (removedNc.get(it.criteriaId) ?? removedNc.set(it.criteriaId, []).get(it.criteriaId)!).push(it);
    if (it.note?.trim()) {
      const criterionNotes = notes.get(it.criteriaId) ?? [];
      if (!criterionNotes.includes(it.note.trim())) criterionNotes.push(it.note.trim());
      notes.set(it.criteriaId, criterionNotes);
    }
  }

  const withReview = (criterionId: string, base: string) => {
    const review = notes.get(criterionId);
    return review?.length ? `${base} Contre-expertise : ${review.join(" ")}` : base;
  };

  const reopenedCriteria: string[] = [];
  const clearedConformities: string[] = [];
  const untriedConformities: string[] = [];
  let removedFindings = 0;
  const ambiguousClaims: VerifyItem[] = [];
  // Every finding actually deleted from a criterion, so the flat findings list is filtered by
  // what the criteria agreed to lose — never by the worklist, which may name an engine finding
  // this pass refuses to touch.
  const deleted = new Set<string>();
  // …and what the criteria it touched still rest on, which that list carries like any other finding.
  const stood: Finding[] = [];
  const scopes = pagesOf(audit);

  // The criteria this pass actually acted on. Everything a withdrawn claim named and that is
  // NOT in here was an engine verdict — either recorded as one, or (under a pack) never
  // recorded AT ALL, because a criterion the engine decides has no adjudication entry to find.
  // That second case used to fall through both loops and be reported as nothing whatsoever: a
  // refutation silently ignored, on a run whose whole point is not to ignore things. Measured
  // on the fixture: `--standard rgaa` with no adjudication, one engine non-conformity refuted,
  // and the step printed « 0 deleted, 0 back to to assess » and no warning at all.
  const acted = new Set<string>();
  // Criteria a named human auditor ruled: never pruned by the automatic trial.
  const human = new Set<string>();
  // …or reviewed over the grid, whoever had proposed the status (#271).
  const settled = humanlyDecided(audit, standard);

  // The run-wide conformities each withdrawal is about, as page-scoped refusals.
  const covered = refutedOn(audit, standard, withdrawn, root);
  const taken: Record<string, Withdrawal> = {};
  const withdrawnPages: VerdictRefusal[] = [];
  const whyC = (id: string): string => {
    const refusals = gated.get(id);
    return withReview(id, refusals ? reason.evidence(refusalsText(refusals, lang)) : withdrawnUncited.has(id) ? reason.na : reason.c);
  };

  /** Shared between the pack layer and the core layer: they carry different record types but
   *  the decision is identical, and writing it twice is how the two drift. */
  const prune = (
    rec: Pick<PackCriterionAdjudication, "id" | "status" | "findings" | "refusals" | "pages" | "earlier" | "siteWide" | "justification" | "citations"> &
      Pick<CriterionResult, "decidedBy">,
    setOpen: (why: string) => void,
  ) => {
    if (rec.decidedBy === "human" || settled.has(rec.id)) human.add(rec.id);
    if (rec.decidedBy !== "agent" || human.has(rec.id)) return;
    const before = earlierOf(rec, "withdrawn");
    const drop = new Map<string, VerifyItem>(); // finding → the claim that withdraws it
    const site = removedSite.get(rec.id);
    const siteGone = site !== undefined && siteWideTest(rec) === site.siteWide ? site : undefined;
    // An advisory rides alongside the verdict and is not the claim under trial, so a
    // refuted non-conformity never takes a recommendation down with it.
    const failures = [...(rec.findings ?? []), ...pageFailures(rec.pages, reviewFindingId)].filter((f) => !f.advisory);
    for (const it of removedNc.get(rec.id) ?? []) {
      const here = key(it.file, it.line, it.selector);
      const about = new Set(
        it.id ? namedIn(it.id, failures.map(reviewFindingId)) : failures.filter((f) => key(f.file, f.line, f.selectorHint) === here).map(reviewFindingId),
      );
      if (about.size > 1) ambiguousClaims.push(it);
      else for (const id of about) drop.set(id, it);
    }
    const refuted = (f: Finding): boolean => !f.advisory && drop.has(reviewFindingId(f));
    const tried = withdrawnC.has(rec.id);
    const untriedHere = !tried && untriedC.has(rec.id) && clearing(rec);
    const about: VerdictRefusal[] = tried
      ? (covered.get(rec.id) ?? [])
      : untriedHere
        ? [{ criterion: rec.id, verdict: rec.status === "NA" ? "NA" : "C", tests: [], cause: "untried" }]
        : [];
    for (const it of untriedPages)
      if (it.criteriaId === rec.id && !isWithdrawnOn(about, it.page!))
        about.push({ criterion: rec.id, verdict: "C", tests: [], page: it.page!, cause: "untried" });

    const keep = (rec.findings ?? []).filter((f) => !refuted(f));
    const lost = (rec.findings ?? []).filter(refuted);
    // THE PAGE OUTCOMES GO WITH WHAT THEY RESTED ON (#287). The page grids read them before the
    // run-wide verdict, so one left behind kept publishing the claim the trial had withdrawn.
    const rulings = rec.pages;
    const left = withdrawFromPages(rulings, about, refuted, releasedRefs(lost, keep));
    const whole = rec.status === "NC" ? reconciled({ findings: keep, pages: left.pages }, scopes, reviewFindingId) : { findings: keep, pages: left.pages };
    if (whole.pages) rec.pages = whole.pages;
    else delete rec.pages;
    withdrawnPages.push(...left.refusals);

    let why: string | undefined;
    // They leave every list, not the record: each finding once, with what the trial said of it (#244).
    const gone = new Map([...lost, ...pageFailures(rulings, reviewFindingId).filter(refuted)].map((f) => [reviewFindingId(f), f]));
    for (const [id, finding] of gone) {
      const { verdict, note } = drop.get(id)!;
      (next.withdrawn ??= []).push({
        finding,
        outcome: verdict!.trim().toLowerCase() as "refuted" | "unsupported",
        ...(note?.trim() ? { note: note.trim() } : {}),
      });
    }

    if (siteGone) {
      const { file, line, selector, claim, siteWide } = siteGone;
      const finding: Finding = {
        ruleId: `agent:${rec.id}`,
        criteriaId: rec.id,
        file,
        line,
        col: 1,
        selectorHint: selector,
        severity: "majeur",
        message: rec.justification ?? claim,
        remediation: "",
        snippet: "",
      };
      const note = siteGone.note?.trim();
      (next.withdrawn ??= []).push({
        finding,
        outcome: siteGone.verdict!.trim().toLowerCase() as "refuted" | "unsupported",
        ...(note ? { note } : {}),
        siteWide: siteWide!,
      });
      removedFindings++;
      delete rec.siteWide;
      delete rec.justification;
      delete rec.citations;
    }
    if ((removedNc.has(rec.id) || siteGone) && rec.status === "NC") {
      acted.add(rec.id);
      for (const f of lost) deleted.add(reviewFindingId(f));
      removedFindings += lost.length;
      rec.findings = whole.findings;
      stood.push(...whole.findings);
      // What is missing from the whole site still is, whatever became of an occurrence beside it.
      if (!whole.findings.some((f) => !f.advisory) && !rec.siteWide) {
        reopenedCriteria.push(rec.id);
        why = withReview(rec.id, siteGone ? reason.site : reason.nc);
      }
    }
    if (tried) {
      acted.add(rec.id);
      // A refuted conformity proves nothing against a non-conformity recorded since, and a criterion left
      // open loses the page, not the reason it was left open for.
      if (rec.status !== "NC" && (rec.status !== "manual" || runWideC.has(rec.id))) {
        clearedConformities.push(rec.id);
        why = whyC(rec.id);
      }
    } else if (untriedHere) {
      clearedConformities.push(rec.id);
      untriedConformities.push(rec.id);
      why = reason.untried;
    }
    // What the trial takes back stays on the record as it was first written (#278).
    if (why !== undefined || lost.length || siteGone || left.refusals.length) rec.earlier = [...(rec.earlier ?? []), before];
    if (why !== undefined) setOpen(why);
    const refusals = unique([...(rec.refusals ?? []), ...(why !== undefined && tried ? (gated.get(rec.id) ?? []) : []), ...left.refusals]);
    if (refusals.length) rec.refusals = refusals;
    if (why !== undefined || about.length) taken[rec.id] = { ...(why !== undefined ? { justification: why } : {}), refusals: about };
  };

  if (!isCore(standard) && next.packAdjudication?.standard === standard) {
    for (const rec of next.packAdjudication.criteria as PackCriterionAdjudication[]) {
      prune(rec, (why) => {
        // EXACTLY the shape the gate's own refusal records (`applyAdjudication`, pack branch):
        // still-`manual`, an explicit reason, the explanation in the justification, and NO
        // `decidedBy` — because nobody decided it. `derivePackResults` prefers any recorded
        // entry over its derivation, so this is what the report, the grid and the conformance
        // rate will all read.
        rec.status = "manual";
        rec.reason = "undecidable";
        rec.justification = why;
        rec.findings = (rec.findings ?? []).filter((f) => f.advisory); // a recommendation was not on trial
        // …unless page outcomes stand: they are still this agent's, and are read as such (the
        // shape of a still-`manual` verdict that settles some of its pages, #231).
        if (!rec.pages) delete rec.decidedBy;
        delete rec.citations;
      });
    }
  } else if (isCore(standard)) {
    for (const rec of next.criteria as CriterionResult[]) {
      prune(rec, (why) => {
        rec.status = "manual";
        rec.justification = why;
        rec.findings = (rec.findings ?? []).filter((f) => f.advisory); // a recommendation was not on trial
        delete rec.decidedBy;
        delete rec.citations;
        delete rec.inapplicable;
      });
    }
  }

  // Everything the trial withdrew that this pass did not act on — counted here rather than
  // inside the loops, so the case where there is no record to iterate at all is counted too.
  const skippedHumanClaims = withdrawn.filter((it) => human.has(it.criteriaId));
  const skippedHuman = skippedHumanClaims.length;
  // …and a claim that names an engine's own finding beside what an agent reported of the criterion.
  const engines = new Set([...next.findings, ...(next.packFindings ?? [])].filter((f) => !f.ruleId.startsWith("agent:")).map(reviewFindingId));
  const skippedEngineClaims = withdrawn.filter(
    (it) => !human.has(it.criteriaId) && !ambiguousClaims.includes(it) && (!acted.has(it.criteriaId) || (!!it.id && engines.has(it.id) && !deleted.has(it.id))),
  );
  const skippedEngine = skippedEngineClaims.length;

  // The flat list mirrors the criteria, and only them: a finding the criteria refused to drop
  // stays here too, or `check`'s grounding would resolve a finding no criterion carries.
  if (deleted.size) next.findings = next.findings.filter((f) => f.advisory || !deleted.has(reviewFindingId(f)));
  // A pack prune leaves the WCAG-keyed core untouched, so the core tallies are still right;
  // recomputing is only needed — and only correct — when the core itself changed.
  if (isCore(standard)) recomputeTallies(next);
  const flat = new Set(next.findings.map(reviewFindingId));
  next.findings.push(...stood.filter((f) => !flat.has(reviewFindingId(f))));

  // A refuted conformity no agent record carries here may still sit in a ledger, which would bring
  // it back on the next replay: what was withdrawn is said for it too. Never for a human's verdict.
  for (const id of withdrawnC) if (!taken[id] && !human.has(id)) taken[id] = { justification: whyC(id), refusals: covered.get(id) ?? [] };

  return {
    audit: next,
    withdrawn: taken,
    withdrawnPages,
    removedFindings,
    reopenedCriteria,
    clearedConformities,
    untriedConformities,
    skippedEngine,
    skippedEngineClaims,
    skippedHuman,
    skippedHumanClaims,
    ambiguousClaims,
  };
}
