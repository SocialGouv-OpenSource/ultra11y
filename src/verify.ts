// `verify` — the high-assurance gate above `check`. Turns a report's
// non-conformities into a claim↔criterion↔element worklist for adversarial
// support-checking, then (--apply) reduces a filled worklist to pass/fail:
// any refuted/unsupported (or unadjudicated) claim fails the gate. Guards against
// fabricated non-conformities surviving into the final report.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { humanlyDecided, namedIn } from "./human-overlay.js";
import { mdCode, reportText } from "./md.js";
import type { AuditResult, CriterionCitation, Lang, VerdictRefusal } from "./types.js";
import { getSC, scTitle } from "./wcag.js";
import { type StandardId, isCore, loadPack, getCriterion as getPackCriterion, idCaptureSource, normativeTreatmentText } from "./standards/index.js";
import { subjectsAbsent, subjectsForPackCriterion, subjectsForSc } from "./adjudicate-subjects.js";

export const VERIFY_MAX = 40;

export type Verdict = "supported" | "partial" | "refuted" | "unsupported" | null;

/** WHAT A WORKLIST ITEM PUTS ON TRIAL.
 *
 *  `nc` — a claimed non-conformity. The original and, for a long time, the only one:
 *  the gate existed to stop a fabricated failure reaching a deliverable.
 *
 *  `c` — a claimed CONFORMITY, and the asymmetry it closes. `verify` attacked only
 *  non-conformities, so a cheap adjudicator's `C` was never challenged by anything: a
 *  criterion could be cleared on a citation that merely showed the element EXISTED —
 *  an `<img>` with some alt text, a page with some `<title>` — and nothing downstream
 *  ever asked whether that established the criterion. Wrong in the expensive direction,
 *  too: an invented non-conformity costs a reviewer an argument, an invented conformity
 *  ships as an accessibility claim about a site nobody checked.
 *
 *  The verdict vocabulary is deliberately the same on both, because the QUESTION is the
 *  same — does the cited evidence support the claim? — and only the claim differs. */
export type VerifyKind = "nc" | "c";

export interface VerifyItem {
  n: number;
  /** The finding on trial, by the id the report gives it (`reviewFindingId`). Two findings on one element
   *  share every other field but the words. Absent on a conformity, and on a list written before it. */
  id?: string;
  criteriaId: string;
  file: string;
  line: number;
  selector: string;
  claim: string;
  verdict: Verdict;
  note: string;
  /** Absent ⇒ `nc`, so every worklist written before conformities were verified reads
   *  unchanged and every stored verdicts file still applies. */
  kind?: VerifyKind;
  /** A claimed conformity is established by its evidence SET, especially for cross-page
   * criteria. The primary file/line fields remain for compatibility and display. */
  citations?: CriterionCitation[];
  /** A claim that cites NOTHING — in practice an agent's « non applicable » on a criterion
   *  whose harvest came back empty. There is no anchor to re-open, so the trial asks the
   *  scope-level question instead (is there really nothing here the criterion is about?) and
   *  the grounding gate has nothing to check. `file` is empty and `line` 0 on such an item. */
  uncited?: boolean;
  /** A NON-CONFORMITY OF THE WHOLE SITE: the test it fails, no element carrying it. Its `citations`
   *  are where what is missing was looked for, and each one is opened like a located claim's. */
  siteWide?: string;
  /** The one page this claimed conformity is about: the outcome of a page under a criterion that is
   *  not cleared as a whole. Absent, the claim is the run's. */
  page?: string;
  /** The pages a reader who judges cell by cell could not decide. Nothing is cited, and nothing is said of
   *  what those pages share with others: the claim is about them alone. Set by the second reading. */
  doubted?: string[];
  /** The standard's settled treatment of this criterion (pack data), when it has one. It sits on
   *  the entry because a refuter reads this file, not the criterion's brief. */
  normativeTreatment?: string;
  /** Why the collected evidence does not support this claimed conformity, whatever the reviewer
   *  answered (`withholdUnsupported`, src/refute.ts). Set when the verdicts are applied, never by them. */
  refusals?: VerdictRefusal[];
}

const plain = (s: string) => s.replace(/\[([^\]]+)\]\(#[^)]*\)/g, "$1");

// ---- CURRENT shape (Phase 4): report.ts §2 renders one auditor block per NC
// criterion (src/auditor.ts `renderAuditorUnit`) — a "#### <icon> <label>" heading,
// a "**<criterion term>** : <id>[ — <title>]" line, then a checklist of
// "- [ ] `file:line` (`sel`) — message" occurrences (one per finding). The id is
// stated ONCE per criterion (not per occurrence, unlike the legacy shape below), so
// parsing tracks the "current criterion" as it walks the lines. ----

/** The auditor block's criterion line. Deliberately does NOT anchor on the label
 *  TEXT ("Critère"/"Success criterion"/"Critère de succès"/…) — that's the active
 *  standard's vocabulary (src/standards/vocabulary.ts) and varies per pack/lang.
 *  Matches ANY bold label, keying only on the id + the em-dash grammar, end-of-line
 *  anchored so a pack's (possibly shorter) id pattern can never partial-match inside
 *  a longer line, e.g. "**WCAG** : 2.4.7 (A)" (no trailing em-dash there).
 *
 *  Any label but a finding's: its value is the words of whoever described the defect, and of the
 *  page. */
export const CRITERION_LABEL = "(?!\\*\\*(?:Constat|Finding|Observation|Problème constaté|Problem found)[ *])\\*\\*[^*:\\n]+\\*\\*\\s*:";

function auditorCriterionLine(standard: StandardId): RegExp {
  const id = isCore(standard) ? "\\d{1,2}(?:\\.\\d{1,2}){2}" : idCaptureSource(loadPack(standard));
  return new RegExp(`^${CRITERION_LABEL}\\s*(${id})(?:\\s*—.*)?\\s*$`);
}

// One checklist occurrence line under a criterion block. Exported so tests can pin the
// shared renderer (src/auditor.ts `occurrenceLine`) to this parser directly, rather than
// re-deriving the grammar — the two must never drift apart.
// Leading whitespace is allowed so an occurrence may sit INDENTED under a group header (the
// per-page sheet folds repeated occurrences of one rule+selector — src/auditor.ts `collapse`).
// The fold is visual only: every occurrence keeps a parseable line, so the worklist this builds
// holds exactly as many items grouped as ungrouped, and no claimed non-conformity escapes
// adjudication by being tucked under a heading.
export const AUDITOR_OCCURRENCE = /^\s*-\s\[ \]\s+`([^`]+):(\d+)`\s+\(`([^`]*)`\)\s+—\s+(.*?)(?:\s+<!-- (f-[0-9a-f]{12}(?:-[0-9a-f]{8})?) -->)?$/;
// A non-conformity of the whole site (src/auditor.ts `siteClaimLines`), and under it the places it was
// looked for. It has no `file:line` of its own, so it is never counted as an occurrence.
const SITE_CLAIM = /^\s*-\s\[ \]\s+`site`\s+\(`([^`]+)`\)\s+—\s+(.*)$/;
const SITE_EVIDENCE = /^\s+-\s+`([^`]+):(\d+)`\s+\(`([^`]*)`\)\s*$/;
// Any markdown heading (##/###/####) — leaving one resets the "current criterion" so
// an occurrence-shaped line elsewhere in the document can never be mis-attributed.
const HEADING_LINE = /^#{2,4}\s/;

function buildWorklistFromAuditorBlocks(reportMd: string, standard: StandardId, max: number): VerifyItem[] {
  const items: VerifyItem[] = [];
  const critLine = auditorCriterionLine(standard);
  const lines = reportText(reportMd).split("\n");
  let currentId: string | null = null;
  for (let i = 0; i < lines.length && items.length < max; i++) {
    const line = lines[i]!;
    const c = critLine.exec(line);
    if (c) {
      currentId = c[1]!;
      continue;
    }
    if (HEADING_LINE.test(line)) {
      currentId = null;
      continue;
    }
    if (!currentId) continue;
    const site = SITE_CLAIM.exec(line);
    if (site) {
      const citations: CriterionCitation[] = [];
      for (let m = SITE_EVIDENCE.exec(lines[i + 1] ?? ""); m; m = SITE_EVIDENCE.exec(lines[i + 1] ?? "")) {
        citations.push({ file: m[1]!, line: Number(m[2]), selector: m[3]!, snippet: "" });
        i++;
      }
      const { file, line: at, selector } = citations[0] ?? { file: "", line: 0, selector: "" };
      const item: VerifyItem = { n: items.length + 1, criteriaId: currentId, file, line: at, selector, claim: site[2]!, verdict: null, note: "" };
      const claim = { ...item, siteWide: site[1]!, ...(citations.length ? { citations } : {}) };
      // Every page sheet states it: it is one claim of the report.
      if (!items.some((it) => it.siteWide && itemKey(it) === itemKey(claim))) items.push(claim);
      continue;
    }
    const occ = AUDITOR_OCCURRENCE.exec(line);
    if (!occ) continue;
    items.push({
      n: items.length + 1,
      ...(occ[5] ? { id: occ[5] } : {}),
      criteriaId: currentId,
      file: occ[1]!,
      line: Number(occ[2]),
      selector: occ[3]!,
      claim: occ[4]!,
      verdict: null,
      note: "",
    });
  }
  return items;
}

/** Turn a report's non-conformities into a claim↔criterion↔element worklist for
 *  adversarial support-checking. Parses the auditor-block NC shape
 *  (see `buildWorklistFromAuditorBlocks`). */
export function buildWorklist(reportMd: string, standard: StandardId = "wcag", max = VERIFY_MAX): VerifyItem[] {
  return buildWorklistFromAuditorBlocks(reportMd, standard, max);
}

/** One adjudicated conformity, as the ledger and the adjudication file both store it. Kept
 *  structural rather than importing either type: this reads the two fields it needs from
 *  whichever artefact the caller resolved, and neither owns the other. */
export interface ConformityClaim {
  criteriaId: string;
  verdict?: string;
  justification?: string;
  citations?: { file: string; line?: number; selector?: string; snippet?: string; tests?: string[]; viewport?: number }[];
  /** The page it is claimed for, when it is not claimed for the run (`clearingClaims`). */
  page?: string;
}

/** A recorded verdict with its page outcomes, as the audit, the ledger and the adjudication file hold it. */
interface RecordedClaim extends Omit<ConformityClaim, "page"> {
  decidedBy?: string;
  pages?: Record<string, Omit<ConformityClaim, "criteriaId" | "page"> & { status?: string; decidedBy?: string }>;
}

// An agent's « non applicable » clears the criterion as a C does, and counts as conforming in the rate:
// both stand trial. The pack keeps it as `NA`, the core folds it to `C`.
const clears = (status: string | null | undefined): boolean => status === "C" || status === "NA";

/** WHAT A RECORDED VERDICT CLEARS, AND THEREFORE WHAT STANDS TRIAL: the criterion, or, when it is not
 *  cleared as a whole, each page that is. Those page outcomes are published in the page grids like any
 *  other, and under an open or a failing criterion no claim of the run carried them to a second reader.
 *  Under a cleared criterion they go with it (`withdrawFromPages`). A page a named auditor ruled had its
 *  second reader. */
export function clearingClaims(c: RecordedClaim): ConformityClaim[] {
  if (clears(c.verdict)) return [c];
  if (c.decidedBy === "human") return [];
  return Object.entries(c.pages ?? {}).flatMap(([page, p]) => {
    const verdict = p.status ?? p.verdict;
    return clears(verdict) && p.decidedBy !== "human"
      ? [{ criteriaId: c.criteriaId, verdict, justification: p.justification, citations: p.citations, page }]
      : [];
  });
}

/**
 * The adversarial worklist over CLAIMED CONFORMITIES — one item per claim, carrying the full
 * citation set the agent cleared it on.
 *
 * The source is the ledger (or an adjudication file), not the report, and that is not an
 * implementation convenience: a report's conforming section is a LIST of criteria, with no
 * anchors to attack. A `C` verdict, on the other hand, is required to name the evidence it
 * cleared — `file`, `line`, `selector`, `snippet` — which is exactly the shape an item needs.
 * Refuting a conformity means opening those anchors and asking whether they establish the
 * criterion or merely show that its subject exists.
 *
 * Engine conformities are NOT included, and the distinction matters. A criterion the
 * deterministic engine decided is recomputed from source on every run; a criterion an AGENT
 * decided is a judgement recorded once, and the judgement is what needs a second reader.
 */
/**
 * The claimed conformities an AUDIT DOCUMENT carries — the third source, and the one that
 * needs no opt-in.
 *
 * The ledger and the adjudication file both hold these, and both are optional artefacts: a
 * fold without `--ledger`, run in a directory nobody kept, left an audit whose every
 * `C` was beyond reach of a second reader. Since the fold now persists `citations[]` on the
 * criterion itself, the audit under `--in` answers the question directly.
 *
 * ONLY AGENT VERDICTS, for the reason `buildConformityWorklist` gives: a criterion the
 * deterministic engine decided is recomputed from source on every run, so putting it on trial
 * would be attacking this run's own arithmetic. A judgement recorded once is what needs a
 * second reader. A pack adjudication recorded under a DIFFERENT standard is likewise ignored —
 * RGAA "11.2" and a WCAG SC id share a shape, and reading one as the other is the exact
 * confusion the anti-fabrication gate exists to prevent.
 */
export function conformityClaimsFromAudit(audit: AuditResult, standard: StandardId): ConformityClaim[] {
  const claims = (c: {
    id: string;
    status: string;
    justification?: string;
    citations?: CriterionCitation[];
    pages?: RecordedClaim["pages"];
  }): ConformityClaim[] =>
    clearingClaims({ criteriaId: c.id, verdict: clears(c.status) ? "C" : c.status, justification: c.justification, citations: c.citations, pages: c.pages });
  // An UNCITED clearing claim is, in practice, an NA (applyAdjudication refuses an uncited C).
  // It goes on trial — unless the engine's own absence fold already proves the agent right:
  // every subject of the criterion is one whose emptiness proves absence, and none was seen
  // anywhere in the scope. That is the test the engine closes a criterion on by itself
  // (src/audit.ts), so trying it again would bill a refuter for the engine's arithmetic.
  const seen = audit.scope?.subjectsSeen ? new Set(audit.scope.subjectsSeen) : undefined;
  const needsTrial = (c: ConformityClaim, subjects: () => string[]): boolean =>
    (c.citations?.length ?? 0) > 0 || seen === undefined || !subjectsAbsent(subjects(), seen);
  if (!isCore(standard)) {
    const pa = audit.packAdjudication;
    if (!pa || pa.standard !== standard) return [];
    const pack = loadPack(standard);
    // A named auditor who settled it was its second reader (#271).
    const settled = humanlyDecided(audit, standard);
    return pa.criteria
      .filter((c) => c.decidedBy === "agent" && !settled.has(c.id))
      .flatMap(claims)
      .filter((c) => needsTrial(c, () => subjectsForPackCriterion(standard, c.criteriaId, getPackCriterion(pack, c.criteriaId)?.wcag ?? [])));
  }
  return audit.criteria
    .filter((c) => c.decidedBy === "agent")
    .flatMap(claims)
    .filter((c) => needsTrial(c, () => subjectsForSc(c.criteriaId)));
}

export function buildConformityWorklist(claims: ConformityClaim[], startAt = 0, max = VERIFY_MAX): VerifyItem[] {
  const items: VerifyItem[] = [];
  for (const c of claims) {
    // A ledger records an agent's « non applicable » as `NA` (the audit folds it to `C`): both
    // are clearing claims, and both stand trial.
    if (!clears(c.verdict)) continue;
    const page = c.page === undefined ? {} : { page: c.page };
    const citations: CriterionCitation[] = (c.citations ?? []).map((cite) => ({
      file: cite.file,
      line: cite.line ?? 1,
      selector: cite.selector ?? "",
      snippet: cite.snippet ?? "",
      // Which tests the anchor is claimed for is part of the claim: that is what gets refuted.
      ...(cite.tests?.length ? { tests: cite.tests } : {}),
      ...(cite.viewport !== undefined ? { viewport: cite.viewport } : {}),
    }));
    const primary = citations[0];
    if (items.length >= max) return items;
    if (!primary) {
      // Nothing cited, so nothing to open: the claim is put on trial at the scope level. It
      // used to be dropped here, which is how an agent's « non applicable » on a criterion
      // whose harvest was empty (reading order, focus order, text spacing…) escaped every
      // second reader while counting as conforming in the rate.
      items.push({
        n: startAt + items.length + 1,
        criteriaId: c.criteriaId,
        file: "",
        line: 0,
        selector: "",
        claim: (c.justification ?? "").replace(/\s+/g, " ").trim(),
        verdict: null,
        note: "",
        kind: "c",
        uncited: true,
        ...page,
      });
      continue;
    }
    items.push({
      n: startAt + items.length + 1,
      criteriaId: c.criteriaId,
      file: primary.file,
      line: primary.line ?? 1,
      selector: primary.selector ?? "",
      // The claim under trial is the justification the agent wrote. Attacking a paraphrase
      // of it would let a bad justification survive by never being read.
      claim: (c.justification ?? "").replace(/\s+/g, " ").trim(),
      verdict: null,
      note: "",
      kind: "c",
      citations,
      ...page,
    });
  }
  return items;
}

/** EVERY CLAIM THE VERDICTS HAVE TO COVER, uncapped: the non-conformities of the report, then the
 *  conformities claimed beside it. The one list `verify --apply`, `check --semantic` and the trial
 *  summary hold a file of verdicts to: built in three places, one of them had dropped the conformities. */
export function expectedWorklist(reportMd: string, standard: StandardId, claims: ConformityClaim[]): VerifyItem[] {
  const nc = buildWorklist(reportMd, standard, Number.POSITIVE_INFINITY);
  return [...nc, ...buildConformityWorklist(claims, nc.length, Number.POSITIVE_INFINITY)];
}

const T = {
  fr: {
    title: "# Vérification des non-conformités (ultra11y)",
    intro: "Pour CHAQUE entrée, ouvrez le fichier à la ligne citée et attribuez un verdict dans\n`VERIFY.todo.json` (champ `verdict`), avec une `note` :",
    supported: "- `supported` — la non-conformité est réelle et correctement rattachée au critère ;",
    partial: "- `partial` — réelle mais le critère/la formulation est imprécis ;",
    refuted: "- `refuted` — fausse (l'élément cité est en réalité conforme) ;",
    unsupported: "- `unsupported` — l'élément cité ne permet pas de trancher.",
    semantic: "> Mode --semantic : vérifiez que l'extrait cité **étaye** réellement la non-conformité.",
    conformityTitle: "## Conformités revendiquées (adjugées par un agent)",
    conformityIntro:
      "La question est INVERSÉE. Pour chaque entrée, ouvrez le fichier à la ligne citée et demandez-vous : cette évidence **établit-elle** le critère, ou montre-t-elle seulement que son sujet EXISTE ? Un `alt` présent n'est pas un `alt` pertinent ; un `<title>` présent n'est pas un titre qui décrit la page.",
    conformitySupported: "- `supported` — l'évidence citée établit bien la conformité ;",
    conformityPartial: "- `partial` — elle l'établit pour l'élément cité, mais la justification déborde sur des cas qu'elle ne couvre pas ;",
    conformityRefuted: "- `refuted` — l'évidence n'établit pas la conformité (elle constate une présence, pas une pertinence) ;",
    conformityUnsupported: "- `unsupported` — l'évidence citée ne permet pas de trancher.",
    claimedFor: "cité pour",
    uncitedScope: "_périmètre audité (aucune évidence citée)_",
    uncitedQuestion:
      "Rien n'a été collecté pour ce critère et l'agent l'a déclaré non applicable. Ouvrez les pages auditées : n'y a-t-il VRAIMENT rien de ce dont parle le critère ? L'absence de collecte n'est pas une preuve — une page avec du contenu a toujours un ordre de lecture, un ordre de tabulation, du texte à espacer, une mise en page à redistribuer ou à pivoter. `supported` seulement si l'absence est vérifiable sur les pages.",
    siteScope: (test: string) => `_ensemble du site_ (test ${mdCode(test)})`,
    siteQuestion:
      "Ce constat porte sur tout le périmètre : rien à pointer, mais des pages citées où l'élément attendu a été cherché. Ouvrez chacune d'elles : y manque-t-il vraiment, et le test exige-t-il sa présence ? `refuted` si une page le porte ou si le test ne l'exige pas ; `unsupported` si les pages citées ne suffisent pas à parler de tout le site.",
    conformityCheck:
      "- [ ] Aucune conformité inventée : un `C` réfuté ou non étayé retourne « à évaluer » — il ne devient PAS une non-conformité, car réfuter une conformité ne prouve rien contre le critère.",
    then: "Puis : `ultra11y verify --apply VERIFY.todo.json` (échoue si un verdict est refuted/unsupported).",
    understand: "Comprendre",
    treatment: "Traitement normatif, déjà tranché",
    moreTests: (n: number, id: string) => `… +${n} autre(s) test(s) — voir \`criteria ${id}\``,
    checklistTitle: "## Liste de contrôle avant clôture",
    checklist: [
      "- [ ] Chaque entrée porte un verdict (aucun `null`).",
      "- [ ] Aucune non-conformité inventée : chaque verdict `supported` cite un élément réel à la ligne indiquée.",
      "- [ ] Non-conformité UNIQUEMENT si un test précis du référentiel actif échoue — citez-le. Une bonne pratique sans test normatif est une recommandation ; une simple préoccupation UX n'est ni l'un ni l'autre.",
      "- [ ] Les critères « à évaluer » (rendu / jugement) ont été adjugés par l'agent (`verify --manual` → `--apply`), ou laissés en risque résiduel explicite (rendu → `scan`).",
      "- [ ] Pour un code rendu par une bibliothèque (DSFR…), le verdict s'appuie sur le HTML **produit** (build / `scan`), pas sur la source JSX.",
      "- [ ] `ultra11y verify --apply VERIFY.todo.json` repasse au vert.",
    ],
  },
  en: {
    title: "# Non-conformity verification (ultra11y)",
    intro: "For EACH entry, open the file at the cited line and assign a verdict in\n`VERIFY.todo.json` (field `verdict`), with a `note`:",
    supported: "- `supported` — the non-conformity is real and correctly tied to the criterion;",
    partial: "- `partial` — real but the criterion/wording is imprecise;",
    refuted: "- `refuted` — false (the cited element is actually conforming);",
    unsupported: "- `unsupported` — the cited element is not enough to decide.",
    semantic: "> --semantic mode: confirm the cited snippet actually **supports** the non-conformity.",
    conformityTitle: "## Claimed conformities (agent-adjudicated)",
    conformityIntro:
      "The question is INVERTED. For each entry, open the file at the cited line and ask: does this evidence **establish** the criterion, or does it only show that its subject EXISTS? A present `alt` is not a relevant `alt`; a present `<title>` is not a title that describes the page.",
    conformitySupported: "- `supported` — the cited evidence does establish conformity;",
    conformityPartial: "- `partial` — it establishes it for the cited element, but the justification reaches beyond what it covers;",
    conformityRefuted: "- `refuted` — the evidence does not establish conformity (it observes a presence, not a relevance);",
    conformityUnsupported: "- `unsupported` — the cited evidence is not enough to decide.",
    claimedFor: "cited for",
    uncitedScope: "_audited scope (no evidence cited)_",
    uncitedQuestion:
      "Nothing was harvested for this criterion and the agent declared it not applicable. Open the audited pages: is there REALLY nothing here the criterion is about? An empty harvest is not proof — a page with content always has a reading order, a focus order, text to space and a layout to reflow or rotate. `supported` only if the absence can be checked on the pages.",
    siteScope: (test: string) => `_the whole site_ (test ${mdCode(test)})`,
    siteQuestion:
      "This finding speaks of the whole scope: nothing to point at, but cited pages where the expected element was looked for. Open each of them: is it really missing there, and does the test require it? `refuted` if a page has it or the test does not require it; `unsupported` if the cited pages are not enough to speak of the whole site.",
    conformityCheck:
      "- [ ] No invented conformity: a refuted or unsupported `C` goes back to “to assess” — it does NOT become a non-conformity, because refuting a conformity proves nothing against the criterion.",
    then: "Then: `ultra11y verify --apply VERIFY.todo.json` (fails if any verdict is refuted/unsupported).",
    understand: "Understanding",
    treatment: "Normative treatment, already settled",
    moreTests: (n: number, id: string) => `… +${n} more test(s) — see \`criteria ${id}\``,
    checklistTitle: "## Pre-completion checklist",
    checklist: [
      "- [ ] Every entry has a verdict (no `null`).",
      "- [ ] No invented non-conformity: every `supported` verdict cites a real element at the given line.",
      "- [ ] Report NC ONLY if a precise test of the active standard fails — cite it. A good practice without a normative test is a recommendation; a purely UX concern is neither.",
      "- [ ] The “to assess” criteria (rendering / judgment) have been adjudicated by the agent (`verify --manual` → `--apply`), or left as an explicit residual risk (rendering → `scan`).",
      "- [ ] For component-library-rendered code (DSFR…), the verdict relies on the **produced** HTML (build / `scan`), not the JSX source.",
      "- [ ] `ultra11y verify --apply VERIFY.todo.json` is green again.",
    ],
  },
} as const;

export function formatWorklist(items: VerifyItem[], semantic: boolean, standard: StandardId = "wcag", lang: Lang = "en"): string {
  const s = T[lang];
  const core = isCore(standard);
  const pack = core ? null : loadPack(standard);
  const out: string[] = [];
  out.push(s.title, "");
  out.push(s.intro, "");
  out.push(s.supported, s.partial, s.refuted, s.unsupported, "");
  if (semantic) out.push(s.semantic, "");
  out.push(s.then, "");
  // THE CONFORMITIES GET THEIR OWN SECTION AND THEIR OWN QUESTION. Same verdict vocabulary
  // — the question is always « does the cited evidence support the claim? » — but the claim
  // is inverted, and an adjudicator handed both in one undifferentiated list would read the
  // second half through the first half's framing and clear it.
  const ncItems = items.filter((it) => it.kind !== "c");
  const cItems = items.filter((it) => it.kind === "c");
  const render = (list: VerifyItem[]) => {
    for (const it of list) renderItem(it);
  };
  const claimedFor = (cite: CriterionCitation) => (cite.tests?.length ? ` — ${s.claimedFor} ${cite.tests.join(", ")}` : "");
  const renderItem = (it: VerifyItem) => {
    // A claim made for one page is tried on that page: the criterion stays open or failing elsewhere.
    const id = `**${it.criteriaId}**${it.page === undefined ? "" : ` (page ${mdCode(it.page)})`}`;
    if (it.siteWide) out.push(`- [ ] #${it.n} ${id} @ ${s.siteScope(it.siteWide)} — ${it.claim}`, `      ${s.siteQuestion}`);
    else if (it.uncited) out.push(`- [ ] #${it.n} ${id} @ ${s.uncitedScope} — ${it.claim}`, `      ${s.uncitedQuestion}`);
    else out.push(`- [ ] #${it.n} ${id} @ \`${it.file}:${it.line}\` (\`${it.selector}\`) — ${it.claim}`);
    if (it.siteWide ? it.citations?.length : it.kind === "c" && (it.citations?.length ?? 0) > 1) {
      out.push(lang === "fr" ? "  - Faisceau complet à vérifier ensemble :" : "  - Complete evidence set to verify together:");
      for (const cite of it.citations ?? []) {
        out.push(`    - \`${cite.file}:${cite.line}\` (\`${cite.selector}\`)${cite.snippet ? ` — \`${cite.snippet.slice(0, 160)}\`` : ""}${claimedFor(cite)}`);
      }
    } else if (it.kind === "c" && it.citations?.[0]?.tests?.length) out.push(`  - ${s.claimedFor} ${it.citations[0].tests.join(", ")}`);
    // Ground the judgment in the active standard's reference so the verdict is checked
    // against real conditions, not a guess.
    if (core) {
      const sc = getSC(it.criteriaId);
      if (sc) {
        out.push(`      WCAG ${sc.sc} — ${scTitle(sc.sc, lang)} [${sc.level}] · ${s.understand}: ${sc.understanding}`);
        if (sc.techniques?.length) out.push(`      Techniques: ${sc.techniques.join(", ")}`);
      }
    } else if (pack) {
      const c = getPackCriterion(pack, it.criteriaId);
      const tests = Object.values(c?.tests ?? {}).flat();
      if (tests.length) {
        out.push(`      ${pack.name} ${it.criteriaId} :`);
        for (const test of tests.slice(0, 6)) out.push(`      - ${plain(test)}`);
        // Honest overflow count instead of a silent drop — point at the full list.
        if (tests.length > 6) out.push(`      - ${s.moreTests(tests.length - 6, it.criteriaId)}`);
      }
      const treatment = normativeTreatmentText(pack, it.criteriaId, lang);
      if (treatment) out.push(`      ${s.treatment} : ${treatment}`);
    }
  };
  render(ncItems);
  if (cItems.length) {
    out.push("", s.conformityTitle, "");
    out.push(s.conformityIntro, "");
    out.push(s.conformitySupported, s.conformityPartial, s.conformityRefuted, s.conformityUnsupported, "");
    render(cItems);
  }
  out.push("");
  out.push(s.checklistTitle, "");
  for (const line of s.checklist) out.push(line);
  if (cItems.length) out.push(s.conformityCheck);
  out.push("");
  return out.join("\n");
}

export interface ApplyResult {
  ok: boolean;
  total: number;
  refuted: number;
  unsupported: number;
  unadjudicated: number;
  invalid: number;
  missing: number; // report NCs with no verdict at all (coverage gap) — only when `expected` is given
  failures: VerifyItem[];
  /** The failures that were CLAIMED CONFORMITIES. Reported separately because the remedy is
   *  different in kind: a refuted non-conformity is deleted from the report, a refuted
   *  conformity sends its criterion back to « to assess » — nobody has established it, and
   *  that is not the same as having established it fails. */
  conformitiesRefused: VerifyItem[];
  /** The claimed conformities that were NEVER TRIED: absent from the verdicts file (a capped
   *  worklist, a dropped item), left blank, or carrying an unknown token. Kept apart from
   *  `conformitiesRefused` because nobody ruled on them — and `--prune` must not let a claim
   *  that stood no trial keep standing (src/refute.ts). */
  conformitiesUntried: VerifyItem[];
}

// `kind` is part of the key: one criterion can be BOTH claimed non-conformant on one element
// and claimed conformant on another (RGAA 1.3 clearing four images and failing a fifth), and
// with the same anchor the two claims would collide — the coverage gate would then read a
// conformity verdict as covering the non-conformity, and let it through unadjudicated.
// Absent `kind` means `nc`, so every verdicts file written before this still keys identically.
export const canonicalFile = (file: string): string => {
  const posix = file.replace(/\\/g, "/");
  const marker = ".ultra11y/pages/";
  const at = posix.lastIndexOf(marker);
  return at >= 0 ? posix.slice(at) : posix;
};
const citationKey = (cite: CriterionCitation): string => {
  const file = canonicalFile(cite.file);
  let snippet = cite.snippet;
  if (file.startsWith(".ultra11y/pages/") && snippet.startsWith("<!-- ultra11y:capture ")) snippet = snippet.replace(/\surl="[^"]*"/, "");
  return `${file}:${cite.line}:${cite.selector}:${snippet}`;
};
const citationSetKey = (it: VerifyItem): string =>
  `${it.siteWide ? `site:${it.siteWide}` : ""}${it.kind === "c" || it.siteWide ? (it.citations ?? []).map(citationKey).sort().join("||") : ""}`;
// Two pages may be cleared on one shared source, or for want of a subject: no anchor tells them apart.
const pageKey = (it: VerifyItem): string => (it.page === undefined ? "" : `|${it.page}`);
const itemKey = (it: VerifyItem): string => `${it.kind ?? "nc"}|${it.criteriaId}|${it.file}|${it.line}|${it.selector}|${citationSetKey(it)}${pageKey(it)}`;

const byItem = (list: readonly VerifyItem[]): Map<string, VerifyItem[]> => {
  const out = new Map<string, VerifyItem[]>();
  for (const it of list) (out.get(itemKey(it)) ?? out.set(itemKey(it), []).get(itemKey(it))!).push(it);
  return out;
};

/** THE CLAIM AN ANSWER IS ABOUT, among those made of its element. Two findings on one element share a
 *  key: their ids tell them apart, or their words when neither side has an id. An answer that says
 *  nothing of which one it is about is the claim of an element that has one, and none of an element
 *  that has several. */
function claimOf(it: VerifyItem, here: readonly VerifyItem[]): VerifyItem | undefined {
  const ids = here.flatMap((e) => e.id ?? []);
  const named = here.filter((e) => it.id && e.id && namedIn(it.id, ids).includes(e.id));
  // An id written before it told the elements of a line apart may be that of several: their words do.
  const meant = new Set(named.map((e) => e.id)).size > 1 ? named.filter((e) => e.claim === it.claim) : named;
  if (named.length) return new Set(meant.map((e) => e.id)).size === 1 ? meant[0] : undefined;
  const alone = new Set(here.map((e) => (e.kind === "c" ? "" : (e.id ?? e.claim)))).size === 1;
  return here.find((e) => !(it.id && e.id) && (alone || (!it.id && !e.id && it.claim === e.claim)));
}

/** WHICH EXPECTED CLAIMS THE ANSWERS COVER, and which answers are about none of them. */
export function matchClaims(items: readonly VerifyItem[], expected: readonly VerifyItem[]): { missing: VerifyItem[]; foreign: VerifyItem[] } {
  const answers = byItem(items);
  const claims = byItem(expected);
  const missing = expected.filter((e) => {
    const here = claims.get(itemKey(e))!;
    return !answers.get(itemKey(e))?.some((it) => {
      const about = claimOf(it, here);
      return about !== undefined && (about === e || (about.id ?? about.claim) === (e.id ?? e.claim) || e.kind === "c");
    });
  });
  const foreign = items.filter((it) => !claims.get(itemKey(it))?.some((e) => !it.id || !e.id || namedIn(it.id, [e.id]).length));
  return { missing, foreign };
}

/** Exact claim identity used only to resume an interrupted/re-generated trial. Unlike the
 * coverage key above, this includes the claim text: a changed assertion must be reviewed
 * again even when it still points at the same element. Snapshot paths are checkout-neutral,
 * so a worklist produced in another runner can still resume safely. */
const resumableItemKey = (it: VerifyItem): string => {
  return `${it.kind ?? "nc"}|${it.criteriaId}|${canonicalFile(it.file)}|${it.line}|${it.selector}|${it.claim}|${citationSetKey(it)}${pageKey(it)}`;
};
/** The claim cites nothing at all: the only case with no anchor to re-open. */
const citesNothing = (it: VerifyItem): boolean => it.kind === "c" && !it.file && !it.citations?.length;

/** THE VERDICTS OF A FILE, EACH ON THE CLAIM AS IT IS MADE. The file holds an answer; what it answers,
 *  and how that is checked, is read on the claim the report and the audit carry. An entry used to say of
 *  itself that it cites nothing, that another snippet stands for its element, or which pages it is about,
 *  and the gate took its word. An entry no claim matches covers none (`applyVerdicts`), and has its own
 *  anchors opened. */
export function heldToClaims(items: VerifyItem[], claims: VerifyItem[]): VerifyItem[] {
  const made = byItem(claims);
  return items.map((it) => {
    const note = typeof it.note === "string" ? it.note : "";
    const claim = claimOf(it, made.get(itemKey(it)) ?? []);
    if (claim) return { ...claim, n: it.n, verdict: it.verdict, note };
    const { uncited: _said, refusals: _why, ...own } = it;
    return { ...own, note, ...(citesNothing(it) ? { uncited: true } : {}) };
  });
}

/** Every source anchor a passing claim asks the grounding gate to re-open. `fallbackFor`
 *  optionally attaches, per cited conformity, the harvested anchor that may stand in when the
 *  literal check fails — the fold's evidence-anchor fallback (src/adjudicate.ts), so a claim
 *  the fold accepted is grounded the same way here. */
export function verifyGroundingInputs(
  items: VerifyItem[],
  fallbackFor?: (it: VerifyItem, cite: CriterionCitation) => { file: string; line: number; selector?: string; snippet?: string } | undefined,
): Array<{
  file: string;
  line: number;
  selector?: string;
  snippet?: string;
  subject: string;
  fallback?: { file: string; line: number; selector?: string; snippet?: string };
}> {
  return items.flatMap((it) => {
    // Named on every grounding refusal, like the other refusal lines (#223).
    const subject = `criterion ${it.criteriaId}`;
    return it.uncited && citesNothing(it)
      ? [] // nothing was cited, so there is no anchor to re-open
      : (it.kind === "c" || it.siteWide) && it.citations?.length
        ? it.citations.map((cite) => {
            const fallback = fallbackFor?.(it, cite);
            return { file: cite.file, line: cite.line, selector: cite.selector, snippet: cite.snippet, subject, ...(fallback ? { fallback } : {}) };
          })
        : [{ file: it.file, line: it.line, selector: it.selector, snippet: (it as { snippet?: string }).snippet, subject }];
  });
}

// Only these two verdicts clear the gate. Everything else — refuted, unsupported,
// null/unadjudicated, AND any unknown/typo/mis-cased token — must FAIL, so a
// fat-fingered verdict can never produce a false-green gate.
const PASSING: ReadonlySet<string> = new Set(["supported", "partial"]);

/** Canonicalise a stored verdict for gating: trim + lowercase, null if not a
 *  non-empty string. Does not coerce unknown tokens to a valid verdict. */
function normalizeVerdict(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  return s ? s : null;
}

/** Adjudicate a verdicts file. When `expected` (the worklist derived from the report via
 *  buildWorklist) is provided, ALSO fail on any report NC the verdicts file does not cover
 *  — so a truncated/empty verdicts set can't slip a to-be-refuted finding past the gate. */
export function applyVerdicts(items: VerifyItem[], expected?: VerifyItem[]): ApplyResult {
  let refuted = 0;
  let unsupported = 0;
  let unadjudicated = 0;
  let invalid = 0;
  let missing = 0;
  const failures: VerifyItem[] = [];
  const withdrawn: VerifyItem[] = [];
  const untried: VerifyItem[] = [];
  for (const it of items) {
    const v = normalizeVerdict(it.verdict);
    if (v !== null && PASSING.has(v)) continue;
    failures.push(it);
    if (v === "refuted" || v === "unsupported") withdrawn.push(it);
    else untried.push(it);
    if (v === "refuted") refuted++;
    else if (v === "unsupported") unsupported++;
    else if (v === null) unadjudicated++;
    else invalid++; // unknown/typo token — counted as a failure, not silently passed
  }
  if (expected) {
    for (const e of matchClaims(items, expected).missing) {
      failures.push(e);
      untried.push(e);
      missing++;
    }
  }
  const total = expected ? expected.length : items.length;
  return {
    ok: failures.length === 0,
    total,
    refuted,
    unsupported,
    unadjudicated,
    invalid,
    missing,
    failures,
    conformitiesRefused: withdrawn.filter((f) => f.kind === "c"),
    conformitiesUntried: untried.filter((f) => f.kind === "c"),
  };
}

/** WHERE THE CLAIMED CONFORMITIES ON TRIAL CAME FROM — the half of a worklist's identity the
 *  array itself cannot carry. `in` = the audit under `--in`; `file` = `--conformities <file>`;
 *  `ledger` = the standard's ledger in the working directory; `none` = no source was found;
 *  `disabled` = `--no-conformities`. */
export type ConformitySource = { source: "in" | "file" | "ledger"; path: string } | { source: "none" | "disabled" };

/** The context a `VERIFY.todo.json` was generated from, written beside it as
 *  `VERIFY.context.json` (#59). The worklist stays a bare array — every list and verdicts file
 *  written before this still reads unchanged — and the sidecar is read for two things only:
 *  `orchestrate` builds the apply from the SAME context the list was generated from, and
 *  `verify --apply` tells a coverage gap caused by a different claim source apart from one a cap
 *  caused. It never gates anything. Paths are absolute. */
export interface VerifyContext {
  kind: "verify-context";
  standard: string;
  report: string;
  in?: string;
  conformities: ConformitySource;
  /** Claims the cap left out of the list, per half — 0/0 means the list was exhaustive. */
  capped: { nc: number; c: number };
}

export const VERIFY_CONTEXT_FILE = "VERIFY.context.json";

export function writeVerifyContext(outDir: string, ctx: VerifyContext): string {
  mkdirSync(outDir, { recursive: true });
  const p = join(outDir, VERIFY_CONTEXT_FILE);
  writeFileSync(p, JSON.stringify(ctx, null, 2) + "\n");
  return p;
}

/** Best-effort: an absent or malformed sidecar answers undefined (a list written before #59). */
export function readVerifyContext(dir: string): VerifyContext | undefined {
  try {
    const c = JSON.parse(readFileSync(join(dir, VERIFY_CONTEXT_FILE), "utf8")) as VerifyContext;
    return c && c.kind === "verify-context" && c.conformities && c.capped ? c : undefined;
  } catch {
    return undefined;
  }
}

export interface WriteWorklistResult {
  todoPath: string;
  mdPath: string;
  count: number;
}

export function writeWorklist(items: VerifyItem[], outDir: string, semantic: boolean, standard: StandardId = "wcag", lang: Lang = "en"): WriteWorklistResult {
  mkdirSync(outDir, { recursive: true });
  const todoPath = join(outDir, "VERIFY.todo.json");
  const mdPath = join(outDir, "VERIFY.md");
  // Preserve completed decisions when a repaired audit regenerates the same claims. This is
  // both a resume mechanism and a token bound: only new or materially changed claims go back
  // to the refuter. Malformed/foreign files are ignored; generation itself never fails because
  // an old cache cannot be read.
  let carried = items;
  if (existsSync(todoPath)) {
    try {
      const previous = JSON.parse(readFileSync(todoPath, "utf8")) as VerifyItem[];
      const byClaim = new Map<string, VerifyItem[]>();
      for (const it of previous) (byClaim.get(resumableItemKey(it)) ?? byClaim.set(resumableItemKey(it), []).get(resumableItemKey(it))!).push(it);
      const asked = items.map(resumableItemKey);
      const ids = items.flatMap((it) => it.id ?? []);
      carried = items.map((it) => {
        const key = resumableItemKey(it);
        const same = byClaim.get(key) ?? [];
        const alone = same.length === 1 && !(same[0]!.id && it.id) && asked.filter((k) => k === key).length === 1;
        const old = same.find((x) => x.id === it.id || (x.id && it.id && String(namedIn(x.id, ids)) === it.id)) ?? (alone ? same[0] : undefined);
        const verdict = normalizeVerdict(old?.verdict);
        if (old && verdict && ["supported", "partial", "refuted", "unsupported"].includes(verdict)) {
          return { ...it, verdict: verdict as Exclude<Verdict, null>, note: typeof old.note === "string" ? old.note : "" };
        }
        return it;
      });
    } catch {
      // A stale worklist is expendable; the new one remains the source of truth.
    }
  }
  if (!isCore(standard)) {
    const pack = loadPack(standard);
    carried = carried.map((it) => {
      const normativeTreatment = normativeTreatmentText(pack, it.criteriaId, lang);
      return normativeTreatment ? { ...it, normativeTreatment } : it;
    });
  }
  writeFileSync(todoPath, JSON.stringify(carried, null, 2) + "\n");
  writeFileSync(mdPath, formatWorklist(carried, semantic, standard, lang));
  return { todoPath, mdPath, count: items.length };
}
