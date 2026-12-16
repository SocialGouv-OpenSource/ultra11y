import type { ConformityStatus } from "./conformity.js";
import type { ConsentState } from "./consent.js";

// Single source of truth for shared types + the embedded version. sync-version.mjs
// rewrites VERSION at release time (kept in lockstep with package.json + SKILL.md).
export const VERSION = "10.0.0";
export const SCHEMA_VERSION = 2;

// Lang = the UI FRAME's language — the `L` localization tables each module (report,
// check, verify, criteria…) renders in. NOT a country pack's own locale set, which may
// carry any BCP-47-ish tag ("de", "pt-BR"…) — see `LocaleString` in
// src/standards/types.ts for that decoupled, per-pack concept.
export type Lang = "fr" | "en";
export type Severity = "bloquant" | "majeur" | "mineur";
// C = conforme, NC = non conforme, NA = non applicable, manual = à évaluer
// (needs-rendering / judgment criteria the engine cannot decide on its own).
export type Status = "C" | "NC" | "NA" | "manual";

/** WHAT THE ENGINE REPORTS WHEN THERE IS NOTHING OF THAT KIND TO EVALUATE.
 *
 *  A criterion whose subject does not exist anywhere in scope — the table criteria on a site
 *  with no table, the media criteria on a site with no media — used to come back `NA`, its own
 *  third column. It no longer does: the owner's rule for this tool is that a criterion nothing
 *  contradicts is CONFORMING, and a reader working through a grid should meet two answers, not
 *  four.
 *
 *  What is NOT lost is why. Every criterion closed this way still carries the justification
 *  that names the subject looked for and the size of the scope it was looked for in, so the
 *  claim stays falsifiable — which is the only thing that separates "conforming" from
 *  "nobody checked". The three guardrails that governed the NA verdict govern this one
 *  unchanged (src/audit.ts): only subjects whose emptiness PROVES absence qualify, absence is
 *  folded across the whole scope, and an empty scope proves nothing.
 *
 *  `NA` stays in the type because the outside world still speaks it — a verdict ledger written
 *  before this change, an Ara export, a model's adjudication — and every one of those is folded
 *  to this value on the way in rather than rejected. */
/** Who decided a criterion's status. Absent/"engine" = the deterministic engine; "scan" = the
 *  dynamic tier's measurement; "agent" = an AI adjudication; "human" = a NAMED human auditor's
 *  adjudication (`auditor` says who). The last two are both rulings on evidence rather than
 *  measurements — see `isAdjudicated`. */
export type DecidedBy = "engine" | "agent" | "scan" | "human";

/** The human who ruled a `decidedBy: "human"` verdict. A legally meaningful audit (the RGAA
 *  « déclaration d'accessibilité ») names its auditor, so the name is required. */
export interface Auditor {
  name: string;
  organisation?: string;
}

/** Ruled by an adjudication — an AI agent or a named human auditor — rather than decided by the
 *  engine or measured by the scan. Both count as decided in the conformity rate and neither
 *  enters the AUTOMATIC rate, which measures what the engine settled alone. */
export function isAdjudicated(by: DecidedBy | undefined): boolean {
  return by === "agent" || by === "human";
}

export const INAPPLICABLE_STATUS = "C" as const satisfies Status;
export type Automatability = "static" | "needs-rendering" | "judgment";
export type ParserKind = "html" | "css" | "jsx" | "cross";

export interface GlossaryEntry {
  title: string;
  body: string;
}
export type Glossary = Record<string, GlossaryEntry>;

// ---- normative page sample (échantillon) — Task 5. STANDARD-AGNOSTIC mechanics: a real
// audit runs over a representative set of served pages (+ transverse elements audited on
// every page), NOT the whole file tree. The REQUIRED page KINDS a given standard mandates
// live in the pack (`sampleMethodology`, src/standards/types.ts), never here.
// SECURITY: `storageState` is a FILE PATH (a Playwright session file) — its CONTENT is
// never read into any output/report/finding; only the path is ever cited. The one reader is
// the document download (src/documents.ts), which puts the cookies matching a linked
// document's URL on the request for it, to the audited origin only, and writes them nowhere.
export interface SamplePage {
  id: string; // stable slug used for per-page provenance, e.g. "accueil"
  name: string; // human page name shown in the report, e.g. "Page d'accueil"
  url: string; // served URL (http(s)://) or a local HTML file path
  auth?: boolean; // the page sits behind authentication (renders an auth badge)
  storageState?: string; // Playwright storageState FILE PATH (content never reported) — per-page auth
  notes?: string; // reproduction steps / required state, surfaced in the ticket repro block
  // Source files that RENDER this page. A finding raised on the page's DOM is then reported
  // against your component instead of against `dom.html`, which is the difference between a
  // report a developer can act on and one that points at a serialized blob. Declared here so
  // the sample is the single place a page is described — a repo that drives its own sweep no
  // longer needs a parallel route table to carry them.
  sources?: string[];
}
export interface SampleConfig {
  pages: SamplePage[];
  // Element descriptions audited on EVERY page (header, nav, footer, modals…).
  transverse?: string[];
  // Globs (relative to the project root) whose change reaches EVERY page: the root layout,
  // global styles, the design-system setup, the config. Validated and preserved by `sample` /
  // `pages discover`; no command selects pages from it any more (the `affected` diff selector
  // was removed), but a config carrying it stays valid.
  global?: string[];
  // Routes deliberately LEFT OUT of the sample (a page expected to answer 404, a step behind MFA),
  // each with the reason — a reason is required, so an exemption says why it was granted.
  // Validated and preserved, like `global`.
  exempt?: SampleExempt[];
  // Required page KINDS (a standard's sampleMethodology ids) the sample deliberately does not
  // hold, each with the reason: the site has no search, the login sits behind MFA. Written by
  // `pages discover --propose` for a kind it found no page for, and by hand when a page is
  // dropped from the proposal. `sample check` reports a kind listed here as waived, not missing.
  absent?: SampleAbsent[];
}
export interface SampleExempt {
  path: string; // glob, relative to the project root
  reason: string;
}
export interface SampleAbsent {
  kind: string; // a required kind id, e.g. "recherche"
  reason: string;
}
// The sample as recorded in an AuditResult / DynamicResult. The `storageState` PATH is
// deliberately dropped (never persisted): the report needs name/url/auth/notes only.
export interface SampleScope {
  pages: Array<{ id: string; name: string; url: string; auth?: boolean; notes?: string }>;
  transverse?: string[];
}

// A sample page the scan REFUSED to record, because the browser ended up somewhere else —
// a session that had expired, a wizard step the application state does not open. Recording
// it would have filed another screen under this page's name, which reads as a complete
// report and is a false conformance claim. Reported so the sample or the seeded state can
// be fixed; never silently dropped.
export interface ScanRedirect {
  id: string;
  name: string;
  requested: string;
  landed: string;
  // WHY it was refused. `redirect`: the browser ended up at another address. `http-status`:
  // it stayed at the requested one but the server answered an error — a framework's own
  // not-found page is a full, valid document at the right URL, which no address comparison
  // can tell from the real thing. `error`: the browser threw while measuring it, and `detail`
  // carries what it said.
  reason?: "redirect" | "http-status" | "error";
  status?: number;
  /** What the browser said, when `reason` is `error`. Truncated — it is a signpost to the
   *  page, not a stack trace. */
  detail?: string;
}

// ---- WCAG 2.2 canonical core (src/data/wcag.json, produced by scripts/build-standards.mjs)
// The engine's canonical key. Success-criterion ids/titles/levels are derived from the
// official W3C source (https://github.com/w3c/wcag); rule coverage + automatability are
// engine-specific. RGAA and other country standards are derived packs (see src/standards/).
export type WcagLevel = "A" | "AA";

export interface Sc {
  sc: string; // dotted SC id, "<principle>.<guideline>.<n>", e.g. "1.4.3"
  principle: number; // 1..4
  guideline: string; // "1.4"
  title: string; // authoritative W3C English title
  // Authoritative French title from the W3C AUTHORIZED translation
  // (https://www.w3.org/Translations/WCAG22-fr/), vendored at scripts/vendor/wcag-2.2-fr.json.
  // Present on every core-AA SC (the build fails otherwise) — optional only so older
  // wcag.json snapshots still parse. See src/wcag.ts `scTitle`.
  titleFr?: string;
  level: WcagLevel;
  addedIn: string; // "2.0" | "2.1" | "2.2"
  automatability: Automatability;
  ruleIds: string[]; // engine rules contributing to this SC
  understanding: string; // W3C Understanding doc URL (manual-check grounding)
  techniques?: string[]; // language-neutral W3C technique codes
  // The criterion's NORMATIVE wording, verbatim from the W3C source, with its exceptions
  // and notes as labelled lines. Optional only so an older wcag.json snapshot still
  // parses — a freshly built dataset carries it for every criterion or the build fails.
  text?: string;
  // The same wording from the W3C AUTHORIZED French translation. Held to the same
  // completeness rule as `titleFr`: the build fails rather than let `--lang fr` render a
  // French heading over English requirement prose.
  textFr?: string;
  // The glossary slugs this criterion's wording LINKS to in the W3C source — the defined
  // terms it actually cites, not words that happen to appear in it.
  terms?: string[];
  // The same, for the French translation. The two pages do NOT share slugs — the FR page
  // names several definitions in the plural ("user-agents" where the English source file is
  // "user-agent") and a few differently outright ("purpose-of-each-link" for "link-purpose").
  // Mapping one onto the other would be a guess, so each language keeps its own list and
  // resolves against its own glossary.
  termsFr?: string[];
  tests?: string[]; // optional manual-check lines
  notes?: string;
}

export interface WcagPrinciple {
  number: number;
  title: string;
  titleFr?: string; // W3C authorized French translation — see Sc.titleFr
}
export interface WcagGuideline {
  number: string; // "1.4"
  title: string;
  titleFr?: string; // W3C authorized French translation — see Sc.titleFr
}

export interface WcagData {
  wcagVersion: string; // "2.2"
  level: string; // "AA"
  source: string;
  license: string;
  criteriaSource: string;
  principles: WcagPrinciple[];
  guidelines: WcagGuideline[];
  criteria: Sc[];
  // The terms WCAG itself normatively defines ("text alternative", "programmatically
  // determined"…), keyed by the W3C's own dfn slug. Optional so an older wcag.json
  // snapshot still parses; see src/wcag.ts `coreGlossary`.
  glossary?: Glossary;
  // The same terms from the W3C authorized French translation, under the SAME slugs.
  glossaryFr?: Glossary;
}

// ---- WCAG SC universe (src/data/wcag-universe.json, produced by
// scripts/build-standards.mjs --refresh-universe + build()): EVERY real WCAG 2.x
// success criterion — every level (A/AA/AAA), plus the obsolete/removed 4.1.1 Parsing —
// derived from the same vendored W3C source as the AA core, never invented. This is the
// guardrail a pack's out-of-core SC mapping (e.g. an AAA criterion, or the removed 4.1.1)
// is checked against, so validation never has to hardcode a single tolerated exception —
// see src/wcag.ts `knownScStatus` and src/standards/validate.ts `classifySc`.
export type ScStatus = "core-AA" | "out-of-core" | "removed";

export interface WcagUniverseEntry {
  id: string; // dotted SC id, e.g. "1.4.6"
  title: string;
  level: string; // "A" | "AA" | "AAA" | "" (no level ⇒ removed/obsolete)
  status: ScStatus;
}

export interface WcagUniverseData {
  wcagVersion: string;
  source: string;
  criteriaSource: string;
  provenance: string;
  criteria: WcagUniverseEntry[];
}

// ---- engine findings + audit result
/** Why the background (or the foreground) of a contrast could not be settled. */
export type ContrastUnresolved =
  | "background-image"
  | "gradient"
  | "overlap" // another element is painted behind it
  | "pseudo-element" // a ::before/::after is painted behind it
  | "opacity" // a translucent group over something that is not resolved
  | "no-opaque-background" // nothing in the capture paints the page's own background
  | "colour-syntax" // a computed colour this engine does not read (oklch(), color()…)
  | "effect" // filter, mix-blend-mode
  | "transparent-text"
  | "shadow" // a blurred box-shadow may draw the boundary
  | "glyph" // an icon may identify the control, and its colour was not captured
  | "native-rendering"; // drawn by the browser, or not: the capture does not say

/** A special case of RGAA 3.2/3.3. On an `exempt` measure it applies; on a `fail` it MAY apply,
 *  which is a question the engine cannot answer: the finding is then left to the judge. */
export type ContrastException =
  | "inactive"
  | "text-identified"
  | "browser-default"
  | "decorative"
  | "logo"
  | "mechanism" // the page offers a contrast control
  | "large-bold" // 18.5 to 18.66px bold: large for RGAA 3.2.4, not for WCAG
  | "same-colour" // text of the very colour of its background
  | "text-shadow"
  | "glyph"
  | "frame"; // another element may draw the field's boundary

/** ONE CONTRAST MEASURE (#264), the record every surface reads: the finding, the judge's brief and
 *  the report. Produced by src/rules/rendered.ts alone, from the capture alone: the same capture
 *  gives the same records whoever judges afterwards. Colours are the composited ones, channels and
 *  ratio unrounded, so that the comparison with the threshold can be redone. */
export interface ContrastMeasure {
  v: 1;
  /** `text`: RGAA 3.2. `component`: RGAA 3.3. Measured independently of each other. */
  subject: "text" | "component";
  selector: string;
  line: number;
  /** The captured state the measure belongs to: the page id of its capture. */
  state?: string;
  /** What the element's own state is, in its own attributes: `aria-current="true"`, `checked`. */
  elementState?: string;
  outcome: "pass" | "fail" | "exempt" | "unmeasured";
  /** A component: the drawn part that contrasts best, the one the ratio is about. */
  part?: "fill" | "border" | "outline" | "shadow" | "glyph" | "frame";
  foreground?: { r: number; g: number; b: number };
  background?: { r: number; g: number; b: number };
  fontSize?: number;
  fontWeight?: number;
  ratio?: number;
  threshold: number;
  exception?: ContrastException;
  /** How the background was resolved: one opaque colour, several layers composited, or the
   *  dominant colour of the element's box on the screenshot. */
  resolved?: "opaque" | "composited" | "screenshot";
  unresolved?: ContrastUnresolved;
  /** What axe-core's `color-contrast` said of the same element, when it ran here. */
  axe?: {
    verdict: "fail" | "pass" | "undecided";
    ratio?: number;
    /** Why the two differ; absent when they agree. axe computed other colours, does not know the
     *  special case, settled a background this engine does not, or reported nothing. */
    why?: "other-colours" | "special-case" | "background-settled" | "not-reported";
    /** axe's own reason for not deciding: `bgImage`, `bgOverlap`, `pseudoContent`… */
    reason?: string;
  };
}

/** What a run measured of one captured state, and what it could not. */
export interface ContrastScope {
  v: 1;
  states: Record<string, { text: ContrastTally; component: ContrastTally; unmeasured: ContrastMeasure[] }>;
}
export type ContrastTally = Record<ContrastMeasure["outcome"], number>;

/** One element axe's `color-contrast` failed or could not decide, with the values axe used. */
export interface AxeContrast {
  result: "fail" | "undecided";
  target: string[];
  html: string;
  ratio?: number;
  /** axe's own reason when it could not decide: `bgImage`, `bgOverlap`, `pseudoContent`… */
  reason?: string;
}

/** What an adjudicator proposes against one defect (#269). Kept only when each part says something of
 *  this defect (src/correction.ts `readCorrection`). */
export interface Correction {
  /** What the user perceives or can do once it is corrected. */
  expected: string;
  /** What to change, on the element of the evidence. */
  action: string;
  /** How to see that it is done. */
  check: string;
}

export interface Finding {
  ruleId: string;
  criteriaId: string;
  file: string;
  line: number;
  col: number;
  selectorHint: string;
  severity: Severity;
  message: string;
  remediation: string;
  // The adjudicator's correction of THIS defect, whole, in the words and the language of its
  // `message`. The second reading examines it here. Optional/additive: absent on an `agent:`
  // finding ⇒ none was given, or it would have fitted any defect, and the documents ask a person.
  correction?: Correction;
  // Language-neutral resolution key (src/messages.ts MSG_CATALOG), additive/optional so
  // older AuditResult JSON (no `msg`) still renders via the baked message/remediation
  // above. `message`/`remediation` are the canonical ENGLISH bake (AI-facing); a renderer
  // resolves `msg` through resolveMessage/resolveRemediation for `--lang fr` (or any other
  // supported lang), falling back to the baked strings when absent or the id is unknown.
  msg?: { id: string; params?: Record<string, string | number> };
  snippet: string;
  // Source byte range of the anchoring element (htmlparser2 [start, end), open+close
  // tag). Optional so older AuditResult JSON still parses. Used by `fix` (codemods
  // edit by range) and by the stable finding identity (src/baseline.ts `findingId`) that
  // survives line drift. Absent for stdin/JSX findings where it would be unusable.
  sourceStart?: number;
  sourceEnd?: number;
  // Cross-file context: the OTHER site that explains this finding — e.g. the
  // component definition for a finding raised at a usage site. Optional/additive
  // (cross-file rules only), so existing AuditResult JSON still parses.
  // `note` is the canonical baked ENGLISH prose (mirrors message/remediation above);
  // `noteId` is an optional key into src/messages.ts's note catalog, resolved at
  // render time by `resolveNote` for `--lang fr` (or any other supported lang),
  // falling back to the baked `note` when absent or the id is unknown.
  related?: { file: string; line: number; col: number; selectorHint: string; note: string; noteId?: string };
  // AI signal: this finding was raised on a .vue/.svelte/.astro SOURCE template, whose
  // slot/dynamic-injected content is invisible to static analysis — so it is a
  // PRELIMINARY verdict to confirm against the rendered output, not a certainty.
  // Optional/additive (no schemaVersion bump); absent = full-confidence static finding.
  preliminary?: boolean;
  // Set when this finding was raised on a RENDERED capture file (real serialized DOM)
  // and re-attributed to the source component that produced it. `file`/`sourceStart`
  // still index the capture bytes (so `fix` and finding identity stay stable); origin
  // points back to the source. Optional/additive (no schemaVersion bump).
  origin?: { capture: string; sourceFile?: string; component?: string; sourceLine?: number };
  // PAGE IDENTITY — the stable id of the page snapshot this finding was raised on
  // (src/snapshot.ts). Set from the capture provenance for a snapshot-borne finding, and by
  // the per-page attribution pass (src/pages.ts) for a source finding it can attribute. It
  // is the join key of the per-page criterion grid; `sample.page` remains the human page
  // NAME carried by a merged dynamic finding. Optional/additive (no SCHEMA_VERSION bump) —
  // absent ⇒ the finding is not attributed to any one page.
  page?: string;
  // THE CONTRAST MEASURE behind a contrast finding. With an `exception`, the engine measured the
  // failure and cannot exclude a special case: a pack projects the finding as a candidate, not as
  // a proven non-conformity. Optional/additive (no SCHEMA_VERSION bump).
  contrast?: ContrastMeasure;
  // ANOTHER CONTROL OF THE PAGE, named and exposed, declares the very action of this one, which has no
  // name (src/links.ts `equivalentControl`). The defect is proven; RGAA 7.1.1 accepts such a control
  // when it is accessible, so a pack projects the finding as a candidate. Optional/additive.
  equivalent?: { selector: string; line: number; name: string };
  // WHAT THE DEFECT MAY BE EXCUSED BY, read from the markup and not settled by it: a pack projects the
  // finding as a candidate. `own-names`: the fields of an ungrouped or unlabelled set each say more than
  // their own value, which may be enough (RGAA glossary « Champs de même nature », 11.6.1 step 3).
  // `iso-639-2`: a three-letter code BCP 47 refuses and RGAA 8.4.1 accepts.
  // `whose-data`: an autocomplete value outside the list, on a field nothing proves to ask for data of the
  // user, or a value that holds a word of the list (RGAA 11.13.1 applies to the user's own data only).
  // `document-type`: a tag or an attribute HTML no longer has, in a source that does not say whether its
  // page is HTML: HTML 4 and XHTML Transitional accept it (RGAA 8.2.1 goes by the declared type).
  doubt?: "own-names" | "iso-639-2" | "whose-data" | "document-type";
  // NON-NORMATIVE recommendation: a good-practice signal NOT backed by a testable
  // criterion of the active standard (e.g. "one h1 per page", a best-practice-only axe
  // violation, an agent-noted UX improvement). An advisory finding can NEVER flip a
  // criterion to NC nor enter `automaticPassRatePct`; it is rendered as « Recommandation (non
  // normative) », never as a non-conformity, but stays attached to its criterion and in
  // the flat findings list so grounding + `check` still resolve it. Optional/additive
  // (no SCHEMA_VERSION bump) — absent ⇒ normative, following the `preliminary`/`origin`/
  // `decidedBy` pattern.
  advisory?: boolean;
  // Per-sample provenance (`scan --sample`): the crawled page NAME, whether it sits behind
  // authentication, and optional reproduction notes. Attached by `mergeDynamic` from the
  // dynamic finding's originating sample page, so the auditor ticket (src/auditor.ts) can
  // render the human page name + auth flag under « Pages / URLs impactées » and the notes
  // under « Contexte de reproduction ». Optional/additive (no SCHEMA_VERSION bump).
  sample?: { page?: string; authRequired?: boolean; notes?: string };
  // Localized message/remediation PAIR carried on the finding itself — the runtime channel
  // `resolveMessage`/`resolveRemediation` read BEFORE the static MSG_CATALOG. Declarative
  // pack rules (src/standards/pack-rules.ts) are loaded at runtime and cannot register into
  // the compiled MSG_CATALOG, so a `pack:<key>:<id>` finding attaches its rule's `{en,fr}`
  // strings here; a renderer at `--lang fr` then picks the French text instead of falling
  // back to the English `message` bake. Keyed by the UI frame's `Lang` (fr|en). Optional/
  // additive (no SCHEMA_VERSION bump) — absent ⇒ resolve via `msg`/baked strings as before.
  i18n?: { message: Partial<Record<Lang, string>>; remediation: Partial<Record<Lang, string>> };
  // THE PRECISE NORMATIVE TEST THIS FINDING FAILS — a pack test id under a pack standard
  // (RGAA "11.1.2"), a WCAG SC id for the core. Set on an agent-declared non-conformity,
  // where `applyAdjudication` has already REFUSED the verdict unless it resolves to a test
  // of the adjudicated criterion (`normativeRefResolves`). Deliverables print this test
  // instead of enumerating every test of the criterion: an RGAA non-conformity is a claim
  // about one numbered test, and « 11.1.1 · 11.1.2 · 11.1.3 » under a finding that failed
  // only 11.1.2 overstates what was observed. The projection also sets it on its copy of a measured
  // contrast, whose size says which of the four tests of 3.2 it fails (src/standards/derive.ts).
  // Optional/additive (no SCHEMA_VERSION bump) —
  // absent ⇒ renderers fall back to the criterion's full test list, so a ledger recorded
  // before this field existed still renders exactly as it did.
  normativeRef?: string;
  // Set when this finding was projected onto a pack criterion via an opt-in SECONDARY
  // crosswalk mapping (src/standards/types.ts SecondaryMapping) — an additional criterion
  // whose official WCAG mapping does NOT contain the finding's SC, an explicit,
  // config-enabled deviation. Carried ONLY on the copy attached to the secondary criterion
  // in a pack projection (`derivePackResults`); the core finding is never mutated. `note`
  // is the resolved localized explanation of the deviation, appended by the auditor block
  // (src/auditor.ts). Optional/additive (no SCHEMA_VERSION bump) — absent ⇒ ordinary
  // SC-faithful projection, following the `advisory`/`preliminary`/`origin` pattern.
  secondary?: { note?: string };
  // THE ELEMENT A BROWSER MEASURE IS ABOUT (#268), when exactly one element of the capture answers
  // the selector axe or the probe gave. `line` stays the page's, as for every measure of a page.
  // It is what tells that two instruments report one element. Optional/additive.
  element?: { line: number; start: number };
  // The OTHER instruments that found this defect on this element (#268, src/proofs.ts). Set by the
  // projection only, on the finding that stands for them all: one defect, every proof named.
  proofs?: DefectProof[];
}

/** One more proof of a defect another finding states. */
export interface DefectProof {
  ruleId: string;
  selector: string;
  message: string;
}

/** A component or a functional container a page or a source holds, as `audit` recognised it
 *  (src/components.ts, #268): what a group of defects is about. */
export interface ComponentRegion {
  kind: "carousel" | "dialog" | "form";
  /** The same in every page and state that shows the component. */
  key: string;
  /** `section#une`, for a reader. */
  locator: string;
  label?: string;
  /** What says so: the author (a role, a tag), a class name, or the shape of the markup. */
  basis: "declared" | "class" | "structure";
  start: number;
  end: number;
  line: number;
  endLine: number;
  /** Items, position buttons, and items holding several links to one address. */
  facts?: { items: number; pagers: number; repeatedLinks: number };
}

/** What a person decided of one group of defects: `.ultra11yrc.json` `grouping` (#268). */
export interface GroupingDecision {
  group: string;
  decision: "confirm" | "split" | "merge";
  /** `merge`: the group that takes the defects. */
  into?: string;
  by: string;
  reason: string;
}

/** ONE ANCHOR A VERDICT WAS SETTLED ON — the evidence an agent cleared a criterion on for a
 *  `C`, or ruled out of scope for an `NA`.
 *
 *  Structurally a prefix of the adjudication engine's `Evidence` (src/adjudicate.ts), and
 *  deliberately not that type: this lives on the audit DOCUMENT, which is read by renderers
 *  and by `verify`, and none of them should have to import the adjudication engine to read a
 *  file and a line. The harvester's own bookkeeping (`occurrences`, `alsoAt`, `pages`) is not
 *  copied — it describes the evidence class the citation was drawn from, not the claim.
 *
 *  It is what a second reader needs and the whole reason it is persisted: refuting a
 *  conformity means opening these anchors and asking whether they ESTABLISH the criterion or
 *  merely show that its subject exists. */
export interface CriterionCitation {
  file: string;
  line: number;
  selector: string;
  snippet: string;
  note?: string;
  /** The numbered tests of the criterion this anchor settles (`["7.5.1"]`) — see
   *  src/verdict-support.ts. A criterion with a single test needs none. */
  tests?: string[];
  /** The viewport width the claim is about, when it is not the one the capture was taken at. */
  viewport?: number;
}

/** What a clearing verdict (C, or NA) carries beyond its citations (#242). */
export interface VerdictSupport {
  /** The tests of the criterion a C declares out of scope, each with the reason: an anchor can
   *  settle a test, but only a sentence can say that nothing here is what it is about. */
  testsNotApplicable?: Record<string, string>;
  /** What a NAMED HUMAN auditor observed beyond what was collected (a screen reader run, a manual
   *  keyboard pass). It supports that auditor's verdict and leaves the collection as it is. */
  complementaryEvidence?: string;
}

/** Why a C or an NA is not supported: the collection's own reason, or what the verdict lacks. */
export type VerdictRefusalCause =
  | CollectionReasonCode
  | "test-unaccounted" // the verdict neither cites evidence for the test nor says why it has no subject
  | "unknown-test" // it names a test the criterion does not have
  | "state-at-rest" // the test is about an interaction, and only the page at rest is cited
  | "unobserved" // what the test judges never happened in the captures it cites; `detail` names it
  | "far-error" // an error shown as a field was left names no field, and nothing ties it to one
  | "contradicted" // another criterion fails on the very element this one clears
  | "source-only" // the test needs a rendered page, and the audit read none
  | "refuted" // the counter-review withdrew it (src/refute.ts); `detail` is the reviewer's note
  | "untried" // the counter-review never ruled on it
  | "evidence-changed"; // recorded on evidence its page no longer shows (src/ledger.ts)

/** One reason a C or an NA was refused, as data: criterion, tests, page, state and cause (#242). */
export interface VerdictRefusal {
  criterion: string;
  verdict: "C" | "NA";
  /** The tests it keeps open (`4.12.1`); a success criterion under the WCAG core. */
  tests: string[];
  page?: string;
  /** `initial`, or `<journey>#<step>`. */
  state?: string;
  cause: VerdictRefusalCause;
  /** The evidence concerned, as the collection names it: a snapshot file, `probe:<SC>`,
   *  `interaction`. */
  artefact?: string;
  detail?: string;
}

/** What a counter-review took back from one criterion (src/refute.ts). A refusal with a `page` is
 *  about that page; one without is about every page. `justification` is why the criterion went back
 *  to « to assess », absent when its run-wide verdict stands. */
/** A verdict this criterion carried, or was proposed, before the one it has now: refused by the
 *  gate, withdrawn by the trial, or replaced by a later ruling (#278). The oldest comes first. */
export interface EarlierVerdict {
  status: Status;
  outcome: "refused" | "withdrawn" | "superseded";
  decidedBy?: DecidedBy;
  auditor?: Auditor;
  reason?: string;
  justification?: string;
  citations?: CriterionCitation[];
  findings?: Finding[];
  pages?: Record<string, PackPageAdjudication>;
}

export interface Withdrawal {
  justification?: string;
  refusals: VerdictRefusal[];
}

export interface CriterionResult extends VerdictSupport {
  id: string; // WCAG success-criterion id, e.g. "1.4.3"
  guideline: string; // WCAG guideline this SC belongs to, e.g. "1.4"
  status: Status;
  findings: Finding[];
  justification?: string;
  /** The evidence an AGENT verdict was settled on — required by the fold for `C` and `NA`,
   *  and persisted here so `verify --report` can put the claim on trial without a ledger.
   *  Absent on an engine-decided criterion, which is recomputed from source on every run and
   *  is not a judgement anyone recorded. Optional/additive (no SCHEMA_VERSION bump). */
  citations?: CriterionCitation[];
  // Who decided this criterion's status. Absent = the deterministic engine (the default
  // for every audit). "agent" = an AI adjudication of a formerly-`manual` judgment/
  // rendering criterion, recorded via `verify --manual` → `verify --apply` (each carries a
  // justification; an NC carries groundable findings). "scan" = the dynamic tier upgraded
  // a needs-rendering residual to C/NC (src/scan.ts mergeDynamic). Optional/additive — no
  // SCHEMA_VERSION bump; older AuditResult JSON (no `decidedBy`) reads as engine-decided.
  // "human" = the same adjudication, ruled by the named `auditor` instead of an AI.
  decidedBy?: DecidedBy;
  /** Who ruled, when `decidedBy` is "human". */
  auditor?: Auditor;
  /** Why the last C or NA proposed for this criterion was refused. */
  refusals?: VerdictRefusal[];
  /** The conformity the ENGINE derived and the collected evidence does not support (#242). Kept
   *  aside so a page whose own evidence is whole still has it, and so a later collection that
   *  fills the gap gives it back. The criterion itself reads `manual`. */
  withheld?: Pick<CriterionResult, "inapplicable" | "justification" | "decidedBy">;
  /** This criterion is conforming because NOTHING OF ITS KIND IS IN SCOPE, not because
   *  anything was verified — see INAPPLICABLE_STATUS.
   *
   *  It exists so the distinction stays machine-readable now that the two share a status. The
   *  snapshot merge needs it: a criterion closed for absence must be REOPENED the moment a
   *  rendered page puts its subject back in scope, and its "nothing of that kind here"
   *  justification must go with it — a stale one would have the report explaining that a site
   *  has no images directly above the images it found. */
  inapplicable?: boolean;
  earlier?: EarlierVerdict[];
  /** The test a non-conformity of the whole site fails, when no element carries it. */
  siteWide?: string;
}

// ---- rendered signals (page snapshots) ---------------------------------------------------
// What a browser knows and source does not: the COMPUTED styles, the laid-out boxes and the
// accessibility tree. Collected by src/snapshot.ts, consumed by the rendered rules
// (src/rules/rendered.ts). Indexed by DOCUMENT-ORDER ORDINAL — a selector would have to
// survive serialization and re-parsing, an ordinal does not — and each entry repeats its
// `tag` so the join can be VERIFIED rather than trusted.

/** One element's computed style. `css` keys are CSS camelCase; values are exactly as the
 *  browser serialized them (`rgb(0, 0, 0)`, `16px`) and are never re-parsed at collection. */
export interface StyleEntry {
  i: number;
  tag: string;
  css: Record<string, string>;
}

export interface StyleDigest {
  v: number;
  entries: StyleEntry[];
  // Set when the collector hit its element cap. A truncated digest must never read as
  // "nothing more to see": the rendered rules leave the tail undecided.
  truncated?: boolean;
}

export interface BoxEntry {
  i: number;
  tag: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoxDigest {
  v: number;
  entries: BoxEntry[];
  truncated?: boolean;
}

/** One CSS rule as the browser parsed it. Some criteria are properties of the STYLESHEET, not
 *  of any element's computed style: whether focus styling is removed, whether a media query
 *  locks the orientation. Those are only answerable here. */
export interface CssRuleEntry {
  selector: string;
  /** Enclosing @media condition, when the rule sits inside one. */
  media?: string;
  /** Declarations, keys in CSS camelCase to match `StyleEntry.css`. */
  decls: Record<string, string>;
}

export interface CssDigest {
  v: number;
  rules: CssRuleEntry[];
  // Stylesheets whose rules the browser refused to expose (cross-origin, no CORS). A rule's
  // ABSENCE is then not evidence of anything, so the rules that read this digest decline to
  // conclude when it is non-zero. Silence here means "I could not look", not "nothing there".
  unreadable: number;
  /** Some ORDINARY rule was dropped past the pool cap. Deliberately a weaker statement than it
   *  used to be: the rules a rendered criterion reads (:focus/:target/:active styling, and
   *  anything declaring outline/position/animation/transition/transform) are kept whatever the
   *  pool is doing, so a rule that needs only those need not decline on this flag. */
  truncated?: boolean;
  /** How many ordinary rules were dropped, for the reader. */
  dropped?: number;
}

/** The accessibility tree as the browser computed it. Deliberately loose: producers differ.
 *  `scan` and `journey run` record it from Chromium (src/screen-reader.ts). It rides along as
 *  evidence for the agent's adjudication, through the screen-reader digest derived from it
 *  (`sr.json`), and no verdict is drawn from it alone. One rule reads it: the name of a field is
 *  shown beside a missing label, and one that no label explains withholds the finding
 *  (src/name.ts `browserNameOf`). */
export interface AxNode {
  role?: string;
  name?: string;
  value?: string;
  description?: string;
  level?: number;
  disabled?: boolean;
  focusable?: boolean;
  /** The other states the browser exposes (`required`, `invalid`, `expanded`, `checked`,
   *  `pressed`, `selected`, `readonly`, `live=polite`…), as `name` or `name=value` tokens. */
  states?: string[];
  /** The DOM element this node is for, as its document-order ordinal (the join key styles.json
   *  and boxes.json share) and its tag, which the reader verifies before using the ordinal. */
  i?: number;
  tag?: string;
  children?: AxNode[];
}

/** One thing a screen reader would announce, in reading order (`sr.json`, src/screen-reader.ts). */
export interface SrEntry {
  role: string;
  name: string;
  value?: string;
  description?: string;
  states: string[];
  /** The whole announcement, as one line: `textbox "Courriel", required, invalid`. */
  text: string;
  /** The DOM element, when the node joins one (see AxNode.i). */
  i?: number;
  tag?: string;
}

/** What a screen reader would announce on one page state, derived from its `axtree.json` alone.
 *  A SIMULATION: it reads the tree the browser computed, never a real assistive technology, so it
 *  says what is exposed — never how a given reader voices it. */
export interface SrDigest {
  v: 1;
  entries: SrEntry[];
  /** The tree held more announceable nodes than SR_MAX_ENTRIES: the list is a prefix. */
  truncated?: boolean;
}

/** One `<track>` of a media element, as the browser loaded it. */
export interface MediaTrack {
  kind: string;
  srclang?: string;
  label?: string;
  src?: string;
  /** HTMLTrackElement.readyState: 0 none, 1 loading, 2 loaded, 3 error. */
  readyState?: number;
  default?: boolean;
}

/** A caption, transcript or description found in the DOM for a media element, and how. */
export interface MediaCompanion {
  via: "aria-describedby" | "aria-labelledby" | "figcaption" | "adjacent-link" | "adjacent-text" | "details";
  text: string;
  href?: string;
}

/** One media element of a page, as the browser measured it (`media.json`). */
export interface MediaItem {
  tag: string;
  /** Document-order ordinal and tag, verified on read (see AxNode.i). */
  i?: number;
  selector: string;
  src?: string;
  /** `temporal` (video, audio, a player iframe or embed) or `animated` (canvas, animated image,
   *  SVG animation): the things a luminance flash or a time-based medium can live in. */
  kind: "temporal" | "animated";
  controls?: boolean;
  autoplay?: boolean;
  muted?: boolean;
  loop?: boolean;
  /** Seconds; absent when the browser did not know it (not loaded, a stream, an iframe). */
  duration?: number;
  paused?: boolean;
  tracks: MediaTrack[];
  companions: MediaCompanion[];
}

/** The flash measurement: a short frame sequence of the viewport, read for general flashes
 *  (WCAG 2.3.1 / RGAA 13.7 — pairs of opposing relative-luminance changes of at least 10 %, the
 *  darker state under 0.80). */
export interface FlashMeasure {
  /** Frames actually captured, and over how long. */
  frames: number;
  durationMs: number;
  fps: number;
  /** The highest count of flashes in any one-second window, over any grid cell. */
  maxFlashesPerSecond: number;
  /** The largest area, in CSS pixels, that flashed more than 3 times in one second. */
  flashingArea: number;
  /** The threshold area used, in CSS pixels (a quarter of a 10° visual field at 1024×768). */
  areaThreshold: number;
  /** `none` no flash seen; `below-threshold` flashes, but at most 3/s or on a small area;
   *  `over-threshold` more than 3/s on a large area; `undersampled` too few frames per second
   *  for a 3-per-second count to mean anything — measured nothing. */
  outcome: "none" | "below-threshold" | "over-threshold" | "undersampled";
}

/** `media.json`: the media of a page state and, when it ran, the flash measure. */
export interface MediaDigest {
  v: 1;
  items: MediaItem[];
  /** Absent when the measure did not run on this state (a journey state, a failure). */
  flash?: FlashMeasure;
  /** Why the flash measure did not run or did not finish. */
  flashSkipped?: string;
}

/** One element the Tab key really stopped on, in the order of the walk (#253). What no capture can
 *  say afterwards: a skip link leaves its hiding place when it takes the focus, and the link of an
 *  inactive slide does not. `hiddenStops` (src/probes.ts) says which stops are a defect. */
export interface TabStop {
  selector: string;
  /** What names it, for a reader: not a computed accessible name. */
  name: string;
  /** Was any part of it drawn WHILE it had the focus? "unknown" when its way of being hidden is one
   *  a sound component uses too (see FOCUS_STOP_PROBE, src/probes.ts). */
  shown: "yes" | "no" | "unknown";
  html?: string;
  /** The slide, panel or row that holds it and is out of sight, and the one of the same kind next
   *  to it that is drawn: the state of the component, when it can be read. */
  item?: string;
  beside?: string;
  /** A frame that does not offer scrolling, yet was scrolled when the element took the focus: the
   *  browser brought it into view, not the component. */
  scrolled?: string;
  /** The nearest aria-hidden="true" around it, itself included. */
  ariaHidden?: string;
}

/** One thing that happened to a dialog while a journey was replayed (#255): what was done, and what
 *  the page was like right after. A record, never a verdict: no RGAA test asks for Escape, and a
 *  modal dialog that holds the focus is doing its job. */
export interface DialogObservation {
  /** The journey it was seen in, and the step. */
  journey: string;
  step: number;
  selector: string;
  /** Role and name, as the replay reads them: `dialog "Rechercher"`. */
  name: string;
  /** `native`: opened with showModal(); `aria`: says aria-modal="true"; `no`: neither. */
  modal: "native" | "aria" | "no";
  /** `open`: still there after a key or a button that closes some dialogs and not this one. */
  event: "opened" | "open" | "closed";
  /** The step, in words: `press Escape`, `click button "Fermer"`. */
  by: string;
  /** The pointer had to be used: the control was out of the keyboard's reach. */
  pointer?: true;
  /** Where the focus was before the action, and after it. */
  from: string;
  focus: string;
  /** The focus is in the dialog (`opened`, `open`), or back on what opened it (`closed`). Absent
   *  when that cannot be said: what opened it is unknown, or is not shown any more. */
  kept?: boolean;
  /** `opened` only: what Tab, then Shift+Tab, went through from there. */
  tab?: DialogWalk;
}

export interface DialogWalk {
  forward: string[];
  backward: string[];
  /** The focus had stayed outside, and the first Tab went into the dialog. */
  enters?: boolean;
  /** The first element behind the dialog that Tab or Shift+Tab reached from inside it. */
  left?: { key: "Tab" | "Shift+Tab"; to: string };
  /** Why the walk stopped before it had gone round: nothing may be concluded from it. */
  why?: string;
}

/** One action of a replayed journey on one control, and where it left the page (#256). A record, never
 *  a verdict: what RGAA 7.4.1 accepts (a text that warns, an explicit button, an explicit link) is
 *  for `imposedChange` (src/context-change.ts) and then for whoever judges. */
export interface ContextObservation {
  journey: string;
  step: number;
  action: ContextAction;
  /** The step, in words: `select label "Type" = "Film"`. */
  by: string;
  /** The control acted on. */
  selector: string;
  name: string;
  /** What is written about it around it, when that says the page will change. */
  warning?: string;
  before: ContextState;
  after: ContextState;
  /** Another document replaced the page. */
  loaded?: true;
  /** The address of the window that opened. */
  opened?: string;
  /** A script put the focus on another component. */
  moved?: true;
  /** The dialog that opened. */
  dialog?: string;
  /** Where the text of the page changed in place. */
  content?: string;
  /** What the page said after it, in order (#257). */
  messages?: ActionMessage[];
  /** The lines of text that showed when it took the focus or the pointer went over it (#254). */
  reveals?: string[];
  /** What the action was performed with. */
  with?: "keyboard" | "pointer";
  /** The form the control belongs to, and what it says of its fields (#262). */
  form?: FormObservation;
}

/** A form after an action on one of its controls: what each field said before anything was refused, what
 *  it says now, and what became of what the form sent. What RGAA 11.10 and 11.11 make of it is in
 *  src/form-errors.ts. No value typed is ever recorded. */
export interface FormObservation {
  selector: string;
  fields: FormField[];
  /** Visible fields left out of the record, for its size. */
  more?: number;
  /** The action gave a field its value, or moved the focus: nothing was sent, so a field still empty was not refused. */
  typed?: true;
  /** Texts that appeared away from the fields, with the fields whose label they hold. `error`: it looks like
   *  one by its class or its role. `before`: it was there when the field was left, and no step had recorded
   *  it: the probes go through every field between two steps. */
  errors?: { selector: string; text: string; names?: string[]; error?: true; before?: true; region?: ActionMessage["region"] }[];
  /** A request that writes was held back, answered by the journey instead of the server, or let through. */
  sent?: "held" | "simulated" | "real";
  /** The status of that answer. */
  status?: number;
  /** No answer came. */
  unanswered?: true;
}

export interface FormField {
  selector: string;
  /** Its accessible name, as at rest. */
  name: string;
  /** `email`, `textarea`, `select`, `checkbox`, or its role. */
  kind: string;
  /** `attribute`: `required` or `aria-required="true"`. `text`: a star or a word in its label alone. */
  required?: "attribute" | "text";
  /** The type or the limits its markup asks for: `type="email" pattern="…"`. */
  format?: string;
  /** The visible texts about it before any error, its label left out. */
  told?: FormText[];
  empty?: true;
  /** The page drew its form again, and nothing says which of the fields sent this one was: neither
   *  `empty` nor its absence tells what was sent. */
  unmatched?: true;
  invalid?: true;
  /** The HTML constraint its value breaks: `valueMissing`, `typeMismatch`. */
  breaks?: string;
  /** The message the browser itself shows on it. */
  native?: string;
  /** The texts about it that were not there at rest. */
  said?: FormText[];
  /** What changed of its look when it was refused. */
  marked?: string;
  /** Its refusal was there before an entry that changed nothing of it: the one of an earlier action. */
  kept?: true;
  focused?: true;
  /** The focus left it during this step. */
  left?: true;
}

export interface FormText {
  text: string;
  in: "label" | "legend" | "labelledby" | "description" | "errormessage" | "beside";
  hidden?: true;
  /** An action that submitted nothing showed it: it was there before, hidden, or it came with the focus, or
   *  it was shown before the field was left. A hint as well as an error, which only its words or the state
   *  of the field tell. */
  revealed?: true;
}

/** A text an action made appear or change, and what exposes it (#257). What RGAA 7.5 makes of it is
 *  in src/status-messages.ts. Nothing here says that a screen reader spoke it. */
export interface ActionMessage {
  selector: string;
  /** As it was rendered, bounded. */
  text: string;
  /** Milliseconds from the action to the first time it was there. */
  at: number;
  /** The nearest live region around it. */
  region?: {
    selector: string;
    tag: string;
    role?: string;
    live?: string;
    atomic?: string;
    /** It was on the page, and exposed, before the action. */
    before: boolean;
    /** Hidden from assistive technology. */
    hidden?: true;
  };
  /** A progress bar whose value moved. */
  progress?: true;
  /** It looks like an error by its class or id. */
  error?: true;
  /** The field it is tied to (`aria-describedby`, `aria-errormessage`, `<label>`). */
  field?: string;
  /** The field the focus had just left, when this is an error that nothing ties to it and that names none. */
  left?: string;
  /** A script put the focus on it. */
  focused?: true;
  /** It was replaced or removed before the state was captured. */
  gone?: true;
  /** Part of a larger insertion, or of what the control says it shows: maybe no message at all. */
  unsure?: true;
  /** Its text is in the accessibility tree of the captured state. Absent when that is not known. */
  exposed?: boolean;
}

/** Taking the focus, having the pointer over it, changing a value, choosing one, or asking for something (a button, a link, Enter). */
export type ContextAction = "focus" | "hover" | "input" | "selection" | "activation";

export interface ContextState {
  url: string;
  title: string;
  focus: string;
}

/** What the 320px reflow probe found laid out BEYOND the viewport, per element (#184): text
 *  (the text node's own line boxes) and controls or replaced elements. A page whose boxes
 *  overflow while both lists are empty scrolls sideways without putting any content out of
 *  reach — the measure an adjudicator needs to tell a stray 8px logo from lost text. The
 *  lists are capped; the counts are not. Absent on a capture older than the measure. */
export interface ReflowClipped {
  text: { selector: string; html: string; detail: string }[];
  textCount: number;
  controls: { selector: string; html: string; detail: string }[];
  controlCount: number;
  /** The text walk stopped at its cap (REFLOW_TEXT_CAP): `textCount` is a lower bound and a
   *  zero there proves nothing. `textNodesWalked` is how many text nodes it measured. */
  capped?: boolean;
  textNodesWalked?: number;
  /** How many of them take nothing away: in a data table, a picture, a control that still shows most
   *  of itself with its words in view (#258). Absent on a capture older than the measure. */
  harmless?: number;
}

/** The page in a window 320 pixels wide, as the reflow probe measured it. */
export interface ReflowMeasure {
  horizontalScroll: boolean;
  width?: number;
  widening?: { selector: string; html: string; detail: string }[];
  clipped?: ReflowClipped;
  /** How many texts are written from top to bottom: those a window 256 pixels high is asked about. */
  vertical?: number;
}

/** The picture of a page under each stress, as the snapshot names it. */
export type StressShot = "screen-320.png" | "screen-spacing.png" | "screen-zoom.png";

/** The text at 200 %, by each of the two ways a browser enlarges it. RGAA 10.4 asks that ONE of them
 *  loses nothing, so they are measured apart and both are said. */
export interface ZoomMeasure {
  /** The text alone: the size the page's own units start from is doubled. `fixed` texts are sized in
   *  pixels, so this way of doing it left them as they were. */
  text: { factor: 2; lost: number; fixed: number };
  /** The whole page, as the zoom of the browser does it: a window half as wide and half as high, in
   *  CSS pixels. Absent when the window could not be resized. */
  page?: { factor: 2; lost: number; width: number; height: number };
}

/** What a probe saw a stress do and cannot call a loss or rule out: somebody has to look. Never a
 *  finding, and never a conformity either. */
export interface UnsureMeasure {
  sc: string;
  selector: string;
  html: string;
  detail: string;
  msg?: { id: string; params: Record<string, string | number> };
}

/** An element a behaviour digest reports on. `i` is the same document-order ordinal
 *  styles.json and boxes.json use (src/collector.ts ELEMENT_WALK), taken when the capture window
 *  OPENED — right after the DOM was serialized — so it joins to `dom.html`; `-1` for an element
 *  the page created during the window, which the serialized DOM does not hold. `tag` repeats the
 *  element so the join is verified per entry, and `selector` is what a reader is shown when it
 *  does not verify. */
export interface BehaviourElement {
  i: number;
  tag: string;
  selector: string;
  /** The opening tag, attributes included, bounded. */
  html?: string;
}

/** One element carrying click, key, pointer, hover or focus listeners. */
export interface BehaviourListener extends BehaviourElement {
  /** The event types listened for on the element ITSELF, sorted. */
  events: string[];
  /** Natively interactive: a link with href, a button, a form control, summary… */
  native: boolean;
  role?: string;
  tabindex?: string;
  /** An activation listener (click, pointer, mouse or touch) on an element that is not natively
   *  interactive and has neither a role nor a tabindex: out of the tab order and unknown to
   *  assistive technology. */
  flagged: boolean;
  /** Pointer or hover behaviour with no keyboard counterpart on the element. */
  mouseOnly: boolean;
}

/** WHAT THE PAGE'S SCRIPTS DO — `scripts.json`, the behaviour digest of a page snapshot (#190).
 *
 *  Collected in the browser over a short capture window, through the Chrome DevTools Protocol
 *  when the producer has a CDP session (`DOMDebugger.getEventListeners` sees every listener,
 *  however it was attached) and from the DOM alone otherwise (inline `on*` handlers and `on*`
 *  properties only). `collected` says which, and `none` says the collector could not run at
 *  all: the ABSENCE of a listener, a mutation or a timer is evidence only as far as the
 *  collector could look, and never a conformity by silence.
 *
 *  Every list is capped; `caps` records the bounds and `truncated` how many were seen when a
 *  list was cut. */
export interface ScriptsDigest {
  v: number;
  collected: "cdp" | "dom" | "none";
  /** Why the collector fell back to the DOM, or could not run. */
  why?: string;
  /** The capture window, and how much of it the page was left alone (no probe, no click). */
  windowMs?: number;
  idleMs?: number;
  listeners?: BehaviourListener[];
  /** Listeners on `window`, `document`, `<html>` or `<body>`: delegation roots, where a
   *  framework (React) attaches the handlers its components declare — which are then invisible
   *  on the elements themselves. */
  delegated?: { target: string; events: string[] }[];
  /** Elements carrying inline `on*` handler attributes. */
  inline?: (BehaviourElement & { attrs: string[] })[];
  /** ARIA attributes (and `role`) the page's scripts changed during the window. `phase` says
   *  whether it happened while the page was left alone or while the producer interacted with it
   *  (a probe pressing Tab, hovering, clicking a button). */
  ariaMutations?: (BehaviourElement & {
    attr: string;
    from: string | null;
    values: (string | null)[];
    count: number;
    phase: "idle" | "interaction" | "both";
  })[];
  /** Live regions on the page, and whether their content changed during the window. `said`: what they
   *  came to expose then, in order, the last one always kept; `progress` when the value of a progress
   *  moved. Absent from the digests that did not read it, whose `changed` may be an attribute's. */
  liveRegions?: (BehaviourElement & {
    live?: string;
    role?: string;
    atomic?: string;
    changed: boolean;
    said?: { text: string; progress?: true; phase: "idle" | "interaction" }[];
  })[];
  /** Content the page updated on interaction OUTSIDE any live region — candidate status messages. */
  updates?: (BehaviourElement & { kinds: string[] })[];
  /** Elements that changed at least twice while nobody interacted: auto-updating or rotating content. */
  motion?: (BehaviourElement & { changes: number; kinds: string[] })[];
  /** CSS animations running forever or for longer than five seconds. */
  animations?: (BehaviourElement & { name: string; iterations: number | "infinite"; durationMs: number })[];
  /** Timers. `source: "init"` when the hook was installed before the page's own scripts ran (the
   *  whole life of the page is counted), `"window"` when only the capture window was. */
  timers?: {
    source: "init" | "window" | "none";
    /** Delays (ms) of the intervals still running at the end of the window. */
    intervals: number[];
    timeouts: number;
    /** Timeouts of 20 s or more — the shape of a session limit. */
    longTimeouts: number[];
    inlineSetInterval: number;
    inlineSetTimeout: number;
    metaRefresh?: string;
  };
  /** The scripts and stylesheets the page loaded, with their origin and size when the browser
   *  exposes it (a cross-origin resource without Timing-Allow-Origin does not). */
  resources?: { kind: "script" | "stylesheet"; origin: "inline" | "same-origin" | "cross-origin"; url?: string; size?: number }[];
  caps: Record<string, number>;
  truncated?: Record<string, number>;
  /** What the reader DROPPED because it was malformed, by field: the number of entries cut out
   *  of a list, or 1 for a whole field (a list that is not one, a timers object with a missing or
   *  wrong-typed member). Set by `asScriptsDigest`, never by a collector. A dropped entry is
   *  evidence nobody can read, so a field named here proves nothing by its absence. */
  invalid?: Record<string, number>;
}

/** The signals attached to a Doc parsed from a page snapshot's `dom.html`. Absent for every
 *  ordinary source file — a rendered rule simply does not fire, which is why adding this tier
 *  cannot change any existing verdict. */
export interface RenderSignals {
  /** The loading markers the page still carried when it was captured (SnapshotMeta.loading).
   *  Its findings stand; its silence proves nothing — the content was not there yet. */
  capturedLoading?: string[];
  /** The address the page was captured at: its query is part of the state it shows. */
  url?: string;
  /** The open `<dialog>`s that are modal, by document-order index. Absent when the capture does
   *  not say (src/snapshot.ts SnapshotMeta.modals). */
  modals?: number[];
  /** What was answered to the consent manager when the page was captured. */
  consent?: ConsentState;
  /** The step of a journey that left the page so. */
  journey?: { name: string; step: number; action?: string };
  /** Captured signed in, or signed out. Absent when nobody said. */
  auth?: boolean;
  /** Computed style by document-order index. Absent when the digest failed verification. */
  styles?: Map<number, StyleEntry>;
  boxes?: Map<number, BoxEntry>;
  axtree?: AxNode;
  /** The page's own stylesheets. Not element-indexed — it needs no alignment. */
  css?: CssDigest;
  /** Absolute path to the page screenshot, when one was captured. */
  screenshot?: string;
  /** Its hash when it was collected: a page collected again has another picture at the same path. */
  screenshotSha256?: string;
  /** What the live probes measured on this page, when the producer ran them (zoom, reflow,
   *  text spacing, focus visibility, hover). Carries `probed` — the criteria actually looked
   *  at — because an empty hit list is only evidence for those. */
  probes?: {
    /** The coverage contract this capture was written against (src/snapshot.ts PROBES_VERSION). */
    v?: number;
    focusVisible?: { selector: string; html: string; detail: string }[];
    /** 2.4.11 — the focused component entirely hidden behind author-created content. */
    focusObscured?: { selector: string; html: string; detail: string }[];
    /** 12.8 — where Tab stopped in this state, in order, and what was drawn then. */
    tabStops?: TabStop[];
    hover?: { selector: string; html: string; detail: string }[];
    reflowZoom?: { selector: string; html: string; detail: string }[];
    textSpacing?: { selector: string; html: string; detail: string }[];
    /** 2.1.2 — focus that Tab cannot move off. */
    keyboardTrap?: { selector: string; html: string; detail: string }[];
    /** 4.1.3 — content updated by an interaction, outside any live region. */
    liveRegion?: { selector: string; html: string; detail: string }[];
    /** Journey observations (`journey run`): 2.1.1 a control Tab never reached, 2.4.3 focus
     *  not moved into an opened dialog or not returned to its trigger, 3.3.1 an error shown
     *  after a submit and tied to no field. */
    keyboardUnreachable?: { selector: string; html: string; detail: string }[];
    dialogFocus?: { selector: string; html: string; detail: string }[];
    /** What happened to a dialog at this step of a journey, defect or not. */
    dialogs?: DialogObservation[];
    /** What each action of a journey did to the page it was performed on. */
    contexts?: ContextObservation[];
    contextOnFocus?: { selector: string; html: string; detail: string }[];
    contextOnInput?: { selector: string; html: string; detail: string }[];
    errorUnassociated?: { selector: string; html: string; detail: string }[];
    /** A FILLED input clipped under each stress — 320px (1.4.10), 200% zoom (1.4.4), the
     *  text-spacing override (1.4.12). */
    inputOverflowReflow?: { selector: string; html: string; detail: string }[];
    inputOverflowZoom?: { selector: string; html: string; detail: string }[];
    inputOverflowSpacing?: { selector: string; html: string; detail: string }[];
    zoom?: ZoomMeasure;
    reflow?: ReflowMeasure;
    /** 1.4.10 — content cut at 320px that nothing scrolls to, in the page or in an open dialog. */
    reflowLost?: { selector: string; html: string; detail: string }[];
    unsure?: UnsureMeasure[];
    probed?: string[];
    /** Why a probe did not run, or did not finish. Never a verdict — the complement of
     *  `probed`, which is the only field allowed to license a conformity. */
    skipped?: { sc: string; why: string }[];
  };
  /** What AXE-CORE found on this page, when the producer ran it.
   *
   *  The same rule engine `scan` drives, run instead inside the caller's own test — which is
   *  the only tier that ever reaches a page behind a login and a state machine. Folded through
   *  the same mapping (src/axe-map.ts), so an axe hit means the same thing whichever tier
   *  produced it.
   *
   *  `ran` is what makes the silence usable: a criterion with no violation is conforming only
   *  where axe actually ran, exactly as `probed` works for the live probes. */
  axe?: {
    violations?: { id: string; impact?: string | null; help?: string; tags?: string[]; nodes?: { target?: string[]; html?: string }[] }[];
    ran?: boolean;
    /** The axe-core build that ran (src/axe-engine.ts). Absent on a capture that predates it. */
    engine?: AxeEngineInfo;
    /** The elements `color-contrast` failed or could not decide, with axe's values. Absent on a
     *  capture that predates it: the violations then say what failed, and nothing else. */
    contrast?: AxeContrast[];
  };
  /** The page's doctype declaration, from the snapshot's meta. Absent when the capture
   *  predates the field — a different statement from an empty string ("the page had none"),
   *  and the adjudication harvest keeps the two apart. */
  doctype?: string;
  /** The collector truncated: elements past the cap have NO signals and stay undecided. */
  truncated?: boolean;
  /** What the page's scripts did during the capture (`scripts.json`). Element-indexed like the
   *  styles, but verified PER ENTRY by its reader rather than wholesale: an element the page
   *  created during the window has no ordinal, and that must not refuse the rest. */
  scripts?: ScriptsDigest;
  /** What a screen reader would announce on this page state (`sr.json`). */
  sr?: SrDigest;
  /** The page's media and the flash measure (`media.json`). */
  media?: MediaDigest;
}

// ---- the page dimension -----------------------------------------------------------------
// RGAA (and every other country standard) is a PER-PAGE norm: an audit runs over a declared
// sample of pages, and each criterion gets a status ON EACH PAGE. The engine's own verdict is
// scope-wide, so the page dimension is derived (src/pages.ts) rather than measured a second
// time. `scope.pages` records which pages were in play; the grid is computed on demand.

/** A page in scope, recorded on the AuditResult so the grid can be rebuilt from the JSON
 *  alone — no snapshots on disk, no browser. */
/** What a run actually MEASURED on ONE page — the evidence behind a per-page verdict.
 *
 *  The scope-wide fold (`renderedProves`, src/audit.ts) asks "was this measured on EVERY page?"
 *  and answers one status for the whole run. That is the right question for the run and the
 *  wrong one for a page: a criterion whose rules all ran on THIS page and raised nothing here
 *  is conforming HERE, whatever fired three routes away. Recording the coverage per page is
 *  what lets a page-by-page grid be complete without asking a model to re-judge every cell.
 *
 *  ABSENT MEANS UNKNOWN, never "nothing was measured" — same contract as `scope.pagesAudited`.
 *  An audit written before this field existed must conclude nothing from it, so every reader
 *  below treats `undefined` as "keep the criterion open". */
export interface PageCoverage {
  /** This page's DOM was parsed and folded, so the WHOLE static rule set ran against it. */
  dom?: boolean;
  /** An axe pass ran here, so every `axe:*` rule ran here. */
  axe?: boolean;
  /** Rendered rules (src/rules/rendered.ts) whose required signals were present on this page. */
  rules?: string[];
  /** Success criteria a LIVE PROBE measured here (zoom, 320px reflow, text spacing, Tab,
   *  hover). A probe that did not run measured nothing — its silence is never a verdict. */
  scs?: string[];
  /** Rules that found a defect on content this capture does not expose (a closed dialog, a
   *  folded panel) and that no other captured state of the page exposes either. The defect is not
   *  this state's, and nothing these rules feed may be concluded until that content is shown. */
  unexplored?: string[];
  /** Rendered rules that met an element they could not measure here (a text over an image, a
   *  boundary drawn by a blurred shadow): stated in `scope.contrast`, and never a conformity. */
  unmeasured?: string[];
  /** The capture files this page's evidence was read from (`dom.html` aside): `axtree.json`,
   *  `sr.json`, `media.json`, `probes.json`, `axe.json`, `scripts.json`, `screen.png`… What was
   *  seen and how, for the application map annex — never a verdict. */
  captures?: string[];
}

/** `complete`: everything a capture is expected to hold is there and reads; `partial`: some of
 *  it is missing, truncated, stale or was not measured; `missing`: the page or state was
 *  expected and never captured; `error`: the capture exists and cannot be trusted at all. */
export type CollectionStatus = "complete" | "partial" | "missing" | "error";

export type CollectionReasonCode =
  | "absent" // collected, listed in the manifest, gone from the disk since
  | "not-collected" // the producer never recorded it
  | "empty"
  | "truncated"
  | "corrupt"
  | "mismatch" // belongs to another page, state or DOM than the one it sits beside
  | "stale" // left by another collection than the one on record
  | "changed" // collected again (or edited) since the audit read it
  | "loading" // collected while the page still declared itself loading
  | "consent" // third-party content replaced by its consent placeholder
  | "timeout"
  | "probe-skipped"
  | "not-reached" // a state a declared journey or sample expected, never reached
  | "not-read" // on disk, not read by this audit
  | "no-manifest" // older format, or a collection interrupted before its end
  | "legacy-format";

export interface CollectionReason {
  code: CollectionReasonCode;
  /** The evidence concerned: a snapshot file (`sr.json`), `probe:<SC>`, `media:flash` or
   *  `doctype`. Absent when the reason concerns the whole capture. */
  artefact?: string;
  /** What the instrument said, verbatim. */
  detail?: string;
}

/** What was collected for one page in one state, at one viewport (src/collection.ts). */
export interface CollectionEntry {
  /** The page id: the snapshot directory, or the id it would have had. */
  page: string;
  /** `initial`, or `<journey>#<step>` for a state a journey builds. */
  state: string;
  /** For a journey state: the page it is a state of, when that is known. */
  parent?: string;
  /** A journey state reached by acting on the page (click, fill, press, select, check). */
  interacted?: true;
  /** The fields nobody exercised, in this state or elsewhere on its page, that a script may react to:
   *  what happens when their value changes is unknown (RGAA 7.4). */
  untried?: string[];
  /** The interactive graphics whose alternative (4.8), and whose functions (4.12, 4.13), no journey
   *  tried (#254). */
  untriedGraphics?: { alternative?: string[]; functions?: string[] };
  /** The forms that can refuse an entry, and that no journey made fail (#262). */
  untriedForms?: string[];
  /** The errors shown as a field was left, away from it, that name no field. `exposed`: the way 7.5.2 asks. */
  farErrors?: { left: string; text: string; exposed?: true }[];
  url?: string;
  viewport?: { width: number; height: number };
  capturedAt?: string;
  /** The identity of this exact collection (`sha256:…`, from the snapshot's manifest.json):
   *  another collection of the same page has another one. */
  evidence?: string;
  status: CollectionStatus;
  expected: string[];
  present: string[];
  reasons: CollectionReason[];
}

/** `scope.collection`: whether the evidence the declared scope calls for was really collected.
 *  It qualifies the evidence and decides no criterion. */
export interface CollectionDiagnostic {
  v: 1;
  status: CollectionStatus;
  entries: CollectionEntry[];
}

/** The diff an audit or an adjudication was scoped to (see `AuditResult.scope.diff`). */
export interface DiffScope {
  /** The git ref the change was compared against; absent for `--changed` (HEAD) and `--staged`. */
  since?: string;
  /** The changed files in scope, posix, relative to the directory the run started from. */
  changed: string[];
}

export interface PageScope {
  id: string; // stable page id (a snapshot directory name)
  name: string;
  url: string;
  auth?: boolean;
  route?: string;
  /** Stamped by `pagesOf()` from `scope.pageCoverage` — never persisted here, so the JSON
   *  carries one coverage map instead of repeating it inside every page entry. */
  coverage?: PageCoverage;
  // Source files that rendered this page. Used to attribute SOURCE findings to it.
  sources?: string[];
  notes?: string;
  // How much this page's verdict can be trusted:
  //  • "snapshot"    — its real rendered DOM was audited, so absence of a finding for an
  //                    engine-decidable criterion genuinely means conforming ON THIS PAGE;
  //  • "attributed"  — only source findings were mapped onto it, so absence of a finding
  //                    proves nothing and every undecided criterion stays `manual`;
  //  • "not-audited" — a snapshot for it EXISTS on disk, but this audit never read it. Same
  //                    verdict strength as "attributed" (nothing may be concluded from
  //                    silence) and deliberately NOT the same word: telling the reader a page
  //                    has no snapshot when it has one is a different false statement, not a
  //                    smaller one. See pagesOf().
  //  • "loading"     — a snapshot was audited, but it was captured while the page still
  //                    declared itself loading (SnapshotMeta.loading). Its findings are real;
  //                    its silence is about content that was not on the page, so nothing may
  //                    be concluded from it either.
  basis: "snapshot" | "attributed" | "not-audited" | "loading";
  /** The sample declares this entry beside another at the same URL (#286). Set only then. */
  declared?: true;
  /** What the entry is to the declared sample — stamped by `pagesOf()`, never persisted.
   *  Absent: a page of the sample (or of a run that declared none). `journey-state`: a state a
   *  replayed journey recorded (`journey run`), which is a state of a page, not another page.
   *  `out-of-sample`: a route a snapshot exists for while a declared sample does not list it.
   *  `page-state`: another capture (a state, a viewport) of a page already counted at that URL.
   *  All keep their own findings and sheet; none is counted as an audited page nor enters
   *  the RGAA mean rate. */
  kind?: "journey-state" | "page-state" | "out-of-sample";
  /** For a journey state: the journey and the step that recorded it (step 0 is the start). */
  journey?: { name: string; step: number };
  /** For a state: the sample page it is a state of (same URL), when the sample has one.
   *  Its non-conformities count against that page's sheet and rate (#232). */
  parent?: string;
}

/** One page's projection of the audit. Derived, never stored on the AuditResult: the full
 *  grid is criteria × pages and would bloat the JSON for no gain. */
export interface PageResult {
  id: string;
  name: string;
  url: string;
  auth?: boolean;
  basis: PageScope["basis"];
  kind?: PageScope["kind"];
  journey?: PageScope["journey"];
  parent?: PageScope["parent"];
  /** For a sample page: the journey states folded into it — a state is the page in another
   *  state, so what fails there fails on the page (#232). */
  states?: string[];
  criteria: CriterionResult[];
  findings: Finding[];
  // NULL WHEN NOTHING WAS DECIDED. A rate over zero decided criteria is not a rate, and printing
  // it as 100 is how 38 pages of an app with 16 known non-conformities each reported "100 %" —
  // the denominator was empty, not the defect list. Readers must render `—`, never a number, and
  // must show `decided/total` beside it so the figure can never be quoted without its basis.
  //
  // AUTOMATIC: C ÷ (C + NC), the ruled conformities and the criteria with no subject left out. JSON only, never printed in a
  // document a person reads, and never a conformity rate.
  automaticPassRatePct: number | null;
  /** Under a country standard only (`pagesForStandard`): the page's own conformity rate, null
   *  until the whole audit is validated by named humans (src/conformity.ts). */
  conformanceRatePct?: number | null;
  /** Under a country standard only: the operands of `conformanceRatePct`, `validated ÷ applicable`
   *  (src/rates.ts). Present whether or not the rate is: they are counts. */
  validated?: number;
  applicable?: number;
  decided: number; // criteria this page actually decided (C + NC, NA included) — coverage, never the rate's denominator
  total: number; // criteria in scope for this page under the active standard
}

// ---- adjudication under a COUNTRY STANDARD ------------------------------------------------
// An AuditResult is WCAG-keyed by construction and a pack is a derived projection. But 97 of
// RGAA's 106 criteria carry judgment tests and may still need adjudication to earn C, so much of the
// standard — and, on a run with no captures, nearly all of it — is settled
// by the agent — at the PACK's granularity, which is finer than WCAG's (1.1.1 alone fans out
// to 19 RGAA criteria). Folding those verdicts onto the WCAG criteria would make several RGAA
// criteria overwrite one another on a shared success criterion, so they are recorded here
// instead, and `derivePackResults` prefers them over its own derivation.
export interface PackCriterionAdjudication extends VerdictSupport {
  id: string; // pack criterion id, e.g. RGAA "11.2"
  status: Status;
  justification?: string; // REQUIRED for C and NA
  reason?: "needs-rendered-dom" | "undecidable"; // REQUIRED for a still-manual verdict
  findings: Finding[]; // REQUIRED (≥1, groundable, each citing a test OF THIS CRITERION) for NC
  /** The evidence this verdict was settled on — the fold requires it for `C` and `NA`. See
   *  CriterionCitation: it is what lets `verify --report` attack the claim with no ledger. */
  citations?: CriterionCitation[];
  // Absent when the partial fold REFUSED this criterion's verdict: the entry then exists only
  // to carry the refusal as the criterion's `justification`, and claiming the agent decided it
  // would be the exact laundering the gate just prevented. Present ("agent") on every verdict
  // that actually landed, including a deliberate still-`manual` one. "human" when a named
  // auditor ruled it (`auditor` says who).
  decidedBy?: "agent" | "human";
  auditor?: Auditor;
  earlier?: EarlierVerdict[];
  /** The test a non-conformity of the whole site fails, when no element carries it: what is missing
   *  is missing everywhere. Its `justification` and `citations` say where it was looked for. */
  siteWide?: string;
  /** Why a C or an NA proposed here was refused: the whole verdict's on a `manual` entry, one
   *  page's on an entry that stands (an NC whose other pages stay open). */
  refusals?: VerdictRefusal[];
  // PER-PAGE OUTCOMES (#197), keyed by audited page id. The verdict above is scope-wide: one
  // NC for RGAA 11.13 whose finding sits on the contact page left the criterion « à évaluer »
  // on every other page that carries the same kind of subject, and the strict per-page gate
  // then needed an `--allow-undecided` exemption for those criteria. A `pages` map lets one
  // verdict carry its per-page outcomes instead, so each page is settled on its own evidence —
  // a page whose subject is clean gets its own C with its own citation, a page whose subject
  // fails gets its own NC. Absent (or a page missing from the map) ⇒ every page keeps the
  // run-wide verdict, exactly as before.
  pages?: Record<string, PackPageAdjudication>;
  /** The pages and states this entry answers for, when the adjudications it comes from were limited
   *  to some of them (`verify --manual --pages`). It says nothing of the others, which keep what the
   *  engine makes of them. Absent: it answers for the whole audit. */
  scope?: string[];
}

/** One page's outcome inside a recorded verdict (#197) — the fold re-gated it per page with
 *  the same fail-closed checks the run-level verdict passed (justification and citations for
 *  a C/NA, groundable findings each citing a test of the criterion for an NC). No `manual`
 *  here by construction: a page the agent could not decide is left OUT of the map and keeps
 *  the run-wide verdict, so a recorded page outcome is always decided. */
export interface PackPageAdjudication extends VerdictSupport {
  status: "C" | "NC" | "NA";
  /** Who ruled this page, when it is not whoever ruled the entry: two adjudications limited to
   *  different pages are kept in one entry. */
  decidedBy?: "agent" | "human";
  auditor?: Auditor;
  justification?: string;
  citations?: CriterionCitation[];
  findings?: Finding[];
  /** #231 — the run-wide NC findings (`file:line`) anchored on this page whose defect the
   *  adjudicator ruled NOT shown here (a journey state where the error is not displayed). The
   *  run-wide NC stands; this page's C/NA rests on its own citations. */
  notShownHere?: string[];
}

export interface GuidelineTally {
  key: string; // WCAG guideline number, e.g. "1.4"
  title: string;
  c: number;
  nc: number;
  na: number;
  manual: number;
}

export interface ResidualRisk {
  criteriaId: string;
  reason: string;
  automatability: Automatability;
}

/** Where a downloadable document came from — set by `scan` (src/documents.ts) in the sidecar
 *  beside each downloaded file, absent for a PDF named directly as an input. */
export interface DocumentOrigin {
  /** The URL it was downloaded from. */
  url?: string;
  /** Ids of the page snapshots that link to it — its findings are attributed to each. */
  pages?: string[];
}

/** The outcome of one document check. `not-detected` is NOT a pass: it says the reader looked
 *  and did not observe that failure, which is all an automated document check can say — PDF/UA
 *  conformance is a validator's verdict (veraPDF, PAC), never this engine's. `not-checked`: the
 *  check could not run (unreadable file, undecodable content, no structure tree to walk). */
export type DocumentCheckOutcome = "fail" | "not-detected" | "not-checked";

export interface DocumentAudit extends DocumentOrigin {
  /** The audited file, exactly as its findings cite it. */
  file: string;
  /** SHA-256 of the file's bytes — the document's identity: copies of it are one entry. Absent
   *  when the bytes were not read (a file too large) and in audits that predate it. */
  sha256?: string;
  /** Other paths the same bytes were read from (a PDF named as an input AND downloaded by `scan`
   *  into `.ultra11y/documents/<sha256>.pdf`). Its findings cite `file` only. */
  copies?: string[];
  /** Every URL it was downloaded from, when more than one (`url` is the first). */
  urls?: string[];
  format: "pdf";
  readable: boolean;
  /** Why the file could not be read — encrypted, malformed, truncated, too large, not a PDF. */
  unreadable?: string;
  detail?: string;
  version?: string;
  pageCount: number;
  tagged: boolean;
  lang?: string;
  title?: string;
  displayDocTitle: boolean;
  /** Text-showing operators found: yes / no / unknown (content could not be decoded). */
  text: "yes" | "no" | "unknown";
  headings?: number;
  tables?: number;
  tablesWithoutTh?: number;
  /** Rule id → outcome, one entry per document rule. */
  checks: Record<string, DocumentCheckOutcome>;
}

/** One page given twice (#286): what was left out, and what could not be told apart. */
export interface DuplicateScope {
  /** Not read: `kept` is the same page in the same state. */
  setAside: {
    file: string;
    kept: string;
    /** What proves it: the address, the sample entry, the capture it is a copy of, the bytes. */
    by: "url" | "sample" | "page" | "content";
    /** Why this one and not the other. */
    why: "less-complete" | "older" | "undeclared" | "path-order" | "saved-file" | "identical";
    address?: string;
  }[];
  /** All read, so one defect may be counted in each. */
  unproven: UnprovenInputs[];
}

export interface UnprovenInputs {
  files: string[];
  /** `state`: one address, nothing proves one state. `address`: a same title or canonical URL, and
   *  an input that declares no address. `merged`: proven, but read by two runs merged afterwards. */
  cause: "state" | "address" | "merged";
  address?: string;
}

export interface AuditResult {
  tool: "ultra11y";
  standard: "wcag"; // self-describing: the engine keys on WCAG 2.2 SCs (packs are derived views)
  version: string;
  schemaVersion: number;
  date: string; // YYYY-MM-DD
  scope: {
    inputs: string[];
    files: number;
    // Set when `--max-files` capped discovery (highest-priority files audited first).
    truncated?: { limit: number; total: number; skipped: number };
    // Set when content de-duplication collapsed identical files to one canonical audit.
    dedup?: { canonicalFiles: number; duplicateFiles: number };
    // Inputs that are, or may be, another capture of a page already read (src/duplicates.ts).
    // Absent when there is none. Optional/additive.
    duplicates?: DuplicateScope;
    // Set when source files render component-LIBRARY components whose real HTML
    // output is invisible to static source analysis (e.g. DSFR). The source verdict
    // is preliminary for them — audit the build output (`render`) or `scan`.
    rendered?: { opaqueLibraries: string[]; files: number };
    // Set when .vue/.svelte/.astro SOURCE templates were audited. Their slots,
    // snippets and dynamic bindings are invisible to static analysis, so findings on
    // them are PRELIMINARY — audit the rendered output (`render`/`scan`) to confirm.
    sourceTemplate?: { files: number; extensions: string[] };
    // Set when RENDERED capture files (real serialized DOM) were audited at full
    // fidelity — the true markup a component library / SFC emits, not its source call.
    captures?: { files: number; components: string[] };
    // Set by the coverage pass (`--require-captures` / `render --coverage`): which
    // components have a rendered capture vs which are still opaque-source-only blind
    // spots. Keys are "posix/path#Component". `unattributed` = capture files with no
    // resolvable source (no provenance) — audited, but not credited to a component.
    captureCoverage?: { total: number; covered: string[]; blindSpots: string[]; unattributed: number };
    // Set when at least one `<html lang>`/`xml:lang` was seen: the repo's declared
    // language(s) (primary BCP-47 subtag, e.g. "fr-FR" → "fr"), sorted by descending
    // frequency. Used as the CLI's `--lang auto` repo-detection signal (see
    // `resolveLang` in src/cli.ts) — never invented when no document declares one.
    langs?: string[];
    // THE CONTRASTS of the captured states: how many were measured, and each one that could not be,
    // with its cause. Set only when a capture carried computed styles. Optional/additive.
    contrast?: ContrastScope;
    // Set when a `scan --sample` run was merged in: the normative page sample the dynamic
    // tier was run over (name/url/auth/notes per page, storageState paths dropped). Drives
    // the report's « Constats par page » section. Optional/additive.
    sample?: SampleScope;
    // Set when PAGE SNAPSHOTS (.ultra11y/pages) were ingested: the pages in scope, with the
    // source files that rendered each. Recorded so the per-page grid can be rebuilt from this
    // JSON alone — offline, with no snapshots and no browser. Optional/additive.
    pages?: PageScope[];
    // The page ids whose DOM this audit ACTUALLY read, always written alongside `pages` — as
    // `[]` when none, never omitted. It is the evidence behind a page's `basis`, and evidence
    // that is absent whenever there is none to report is a guard that switches itself off in
    // exactly the run that needs it: a source-only `audit` records every snapshot directory on
    // disk as a page in scope while auditing none of them, and that is the run whose sheets all
    // read 100 %. An audit written before this field existed leaves it undefined, which is read
    // as "unknown" and changes nothing — the distinction is undefined vs [], not empty vs unset.
    pagesAudited?: string[];
    // What this run MEASURED on each page, keyed by page id — the evidence a per-page verdict
    // stands on. Written by `finalize` from the same accounting `renderedProves` folds
    // scope-wide, and stamped onto each `PageScope` by `pagesOf()`. A map rather than a field
    // per page so a 37-page audit carries one object instead of repeating the rule lists.
    // Optional/additive: absent means UNKNOWN and closes nothing (see PageCoverage).
    pageCoverage?: Record<string, PageCoverage>;
    // The components each file holds, by the file its findings cite (src/components.ts, #268).
    components?: Record<string, ComponentRegion[]>;
    // What a person decided of the groups of defects, read from `.ultra11yrc.json` when a document
    // is rendered (src/causes.ts). Never written by an audit.
    grouping?: GroupingDecision[];
    // Set when dynamic scan results were merged in: which needs-rendering SCs the scan's
    // engines/probes actually MEASURED (verdict coverage — independent of whether anything
    // was found). The local runtime: the 320px reflow, plus zoom / text
    // spacing / focus / hover (+ live regions when interactions are on). Union across
    // merges. Drives the partial-audit advisory (src/report.ts untestedNeedsRendering) so
    // the banner never claims a probe ran when it did not. Optional/additive.
    scan?: { testedScs: string[] };
    /** Subject ids that harvested at least one anchor anywhere in scope, sorted. The audit
     *  reads files in a stream and never holds them all, so absence is folded here once and
     *  then READ by every projection — the pack derivation above all, since a country
     *  standard is where a reader actually counts rows. See EXISTENCE_SUBJECTS. */
    subjectsSeen?: string[];
    /** The same fold per page id — what `pageView` narrows `subjectsSeen` onto, so a criterion
     *  can be closed for absence ON A PAGE and not only across the run. Absent on an audit
     *  written before the fold existed; that is "unknown", never "nothing". */
    pageSubjects?: Record<string, string[]>;
    // Sample pages a `scan --sample` REFUSED to record, and why. They are deliberately absent
    // from `sample` above — a page kept there would be re-added to the per-page grid with the
    // same basis as one really visited, so the deliverable would claim a page nobody looked
    // at. Carried here instead so the report can say what is missing rather than hide it.
    // Optional/additive — absent when every page was reached.
    redirected?: ScanRedirect[];
    // The axe-core builds that produced this audit's axe verdicts, one per (version, origin),
    // with the tiers that ran each — from the scan results merged in and from the captures read.
    // More than one entry means two tiers measured with different engines, and the report says
    // so. Optional/additive — absent when no axe pass is on record.
    axe?: AxeEngineInfo[];
    // THE DIFF this audit was scoped to (`audit --since/--changed/--staged`): the ref it was
    // compared against (absent for --changed against HEAD and for --staged) and the files of the
    // diff that were actually in scope, as discovery spelled them (relative to the directory the
    // audit ran from, like `Finding.file`). `verify --manual` reads it to scope the adjudication
    // to what the change can affect. Optional/additive — absent on a full audit.
    diff?: DiffScope;
    // EVERY ROUTE the run knows of — the discovered inventory (`.ultra11y/routes.json`, written
    // by `pages discover --write`), the declared sample and the captured pages — each with how
    // it was observed. Set only when an inventory exists, so the annex lists every route and
    // never silently omits one. Optional/additive.
    routes?: RouteCoverage[];
    // WHAT ULTRA11Y'S OWN RENDER ENGINE DID (`render`, src/render-engine.ts), read from its
    // manifest (`.ultra11y/render.json`) when the captures it wrote are in this audit: every
    // unit it found — component, page, story — rendered, skipped with the reason, or not
    // attempted. Set only when a manifest exists, so the annex lists every unit and never
    // silently drops one that threw. Optional/additive.
    renders?: RenderScope;
    // THE JOURNEYS the agent wrote (`.ultra11y/journeys/*.json`) and what their last replay did
    // (`.ultra11y/journey-runs.json`): every journey and every step, done, failed with the
    // reason, or not run. Set only when journeys exist, so the annex never omits one.
    // Optional/additive.
    journeys?: JourneyScope;
    // WHETHER THE EVIDENCE WAS REALLY COLLECTED, per page, state and viewport: the snapshots this
    // run read, plus the declared sample pages and journey steps that have none. Absent on an
    // audit that declares no page, or written before the field: `collectionFor`
    // (src/collection.ts) then answers « insufficient ». Optional/additive.
    collection?: CollectionDiagnostic;
  };
  guidelines: GuidelineTally[];
  criteria: CriterionResult[];
  findings: Finding[];
  // Findings raised by DECLARATIVE PACK RULES (src/standards/pack-rules.ts), namespaced
  // `pack:<key>:<id>`. Kept SEPARATE from the core `findings`/`criteria` so the WCAG core
  // verdict is never touched by pack-only detection: they surface only when a pack
  // projection is derived (`derivePackResults` routes them through the SAME
  // appliesTo/ruleMatches machinery as engine findings). Optional/additive (no
  // SCHEMA_VERSION bump) — absent/empty ⇒ no pack ran a rule.
  packFindings?: Finding[];
  // DOWNLOADABLE DOCUMENTS read in this run (PDF files named as inputs, or downloaded by `scan`
  // into .ultra11y/documents), each with the outcome of every document check. Optional/additive.
  documents?: DocumentAudit[];
  // Findings raised by the document rules (src/rules/pdf.ts). Kept SEPARATE from `findings` and
  // `criteria`, like `packFindings`: a document is not the page that links it, and an accessible
  // alternative version may exist (WCAG's « conforming alternate version », RGAA 13.3's « si
  // nécessaire »), so these never decide a WCAG verdict on their own. A pack projection routes
  // them by rule id onto the criterion that asks about documents (RGAA 13.3), as CANDIDATE
  // evidence for the adjudicator. Optional/additive — absent when no document was read.
  documentFindings?: Finding[];
  residualRisks: ResidualRisk[];
  // Automatic static-check pass rate over the machine-DECIDABLE SCs only (the small
  // static set + any judgment SC that fired a definite NC), the ones with no subject left out;
  // null when it decided nothing applicable (src/rates.ts). NOT a full conformance
  // rate — most SCs are needs-rendering/judgment and stay manual (residual risk).
  automaticPassRatePct: number | null;
  // Set once `verify --apply <adjudication>` has folded an AI adjudication of the manual
  // criteria back into the audit (src/adjudicate.ts). `stillManual` = criteria the agent
  // left as an explicit residual (needs a rendered DOM → `scan`, or genuinely undecidable).
  // `rejected` = criteria whose verdict the gate REFUSED, which the partial fold leaves to
  // assess with the refusal as their reason (absent when nothing was refused; always absent
  // under `--strict`, where one refusal discards the whole fold).
  // Optional/additive — absent on a plain engine audit.
  adjudicated?: { date: string; applied: number; stillManual: number; rejected?: number };
  // Set when the agent adjudicated at a COUNTRY STANDARD's granularity (`verify --manual
  // --standard <pack>`). Kept SEPARATE from `criteria` so the WCAG core verdict is never
  // touched by a pack decision — and so several pack criteria sharing one success criterion
  // cannot overwrite each other. `derivePackResults` prefers these over its own derivation.
  // Optional/additive (no SCHEMA_VERSION bump).
  packAdjudication?: { standard: string; criteria: PackCriterionAdjudication[] };
  // The findings the refutation trial WITHDREW (src/refute.ts), kept apart from every list a
  // verdict or a count reads: they left the report, not the record of the audit (#244).
  // Optional/additive (no SCHEMA_VERSION bump).
  withdrawn?: WithdrawnFinding[];
  /** The second reading of the first draft (src/second-reading.ts, #278). Optional/additive. */
  secondReading?: SecondReading;
  /** What named humans decided of the grid (src/human-review.ts, #271). Optional/additive. */
  humanReview?: HumanReview;
}

/** What an auditor makes of one status: `confirmed` as it is proposed; `contested`, and nothing takes
 *  its place; `revised`, their own verdict replacing it; `open`, examined and left to assess. */
export type HumanDecision = "confirmed" | "contested" | "revised" | "open";

/** `validation`: the auditor answers for every place of what they decide. `sampling`: a quality
 *  review of a reproducible sample, which never entitles anybody to a rate. */
export type HumanReviewMode = "validation" | "sampling";

/** How the items of a quality review were chosen, so that anybody can draw the same ones again. */
export interface HumanReviewSelection {
  method: "all-nc-then-seeded-strata";
  seed: string;
  size: number;
  /** How many places of a criterion could be drawn, by stratum. */
  population: { interactive: number; sensitive: number; ordinary: number };
  /** What was drawn, `<criterion>@<place>`. The non-conformities are not part of the draw. */
  drawn: string[];
  /** Drawn, and not decided by anybody yet. */
  unread: string[];
}

export interface HumanReviewSession {
  id: string;
  mode: HumanReviewMode;
  /** The day it was recorded, which is not the day of the audit. */
  date: string;
  auditor: Auditor;
  standardVersion: string;
  /** The identity of the proposals that were reviewed (`sha256:…`). */
  manifest: string;
  /** What it was limited to. Absent when it offered everything left to review. */
  scope?: { criteria?: string[]; pages?: string[] };
  selection?: HumanReviewSelection;
  counts: { offered: number } & Record<HumanDecision, number>;
  /** Offered, and left without a usable decision: nobody's. */
  notReviewed: string[];
}

export interface HumanReviewContest {
  id: string;
  ruleId: string;
  file: string;
  line: number;
  selector: string;
  message: string;
  reason: string;
}

/** What one place held when it was reviewed. */
export interface HumanReviewPlace {
  /** The captures it rests on, by the identity the collection gave them. */
  evidence?: string;
  /** A fingerprint of what was harvested there, when no capture identity covers it. */
  harvest?: string;
  /** A page with no capture identity, said so that it is never taken for the sources (see `on`). */
  page?: true;
  /** The status there, the page alone and with its states. */
  statuses: Status[];
}

/** One decision. Append-only: a later one governs, and never erases an earlier one. */
export interface HumanReviewRecord {
  session: string;
  criterion: string;
  decision: HumanDecision;
  reason: string;
  /** What was proposed to the auditor, and by whom. */
  proposal: { status: Status; by?: DecidedBy; justification?: string; findings: string[] };
  /** With `revised`, or when an absence nobody had confirmed is confirmed. */
  verdict?: Status;
  contested?: HumanReviewContest[];
  /** The status the grid held once the decision was recorded, before this layer reads it. */
  status: Status;
  /** The occurrences the auditor had before them. */
  seen: string[];
  /** The places it answers for, by page id; `/sources` for what belongs to no capture. A record written
   *  before it had that name says `sources`, as a page of that id also did (`recordedPlaces`). */
  on: Record<string, HumanReviewPlace>;
  examined?: CriterionCitation[];
  complementaryEvidence?: string;
}

export interface HumanReview {
  v: 1;
  standard: string;
  sessions: HumanReviewSession[];
  records: HumanReviewRecord[];
  /** What was harvested differently from what a record rests on, when last compared with the disk. */
  changed?: { criterion: string; place: string }[];
}

/** Why a decision no longer holds: another edition of the standard, other evidence, another status,
 *  an occurrence nobody had seen. */
export type HumanOutdatedCause = "standard" | "evidence" | "status" | "findings";

/** What the human decisions make of one criterion, on the run or on one page. */
export interface HumanMark {
  /** `confirmed` alone is a validation. `sampled`: reviewed by a quality review. `partial`: some of
   *  the places were never reviewed. `outdated`: what the decision rested on has changed. */
  state: "confirmed" | "contested" | "open" | "sampled" | "partial" | "outdated";
  decision: HumanDecision;
  mode: HumanReviewMode;
  /** Who had proposed the status the auditor was shown. */
  proposedBy?: DecidedBy;
  auditor: Auditor;
  /** Every auditor whose decision governs here, when there is more than one. */
  auditors?: Auditor[];
  date: string;
  reason: string;
  why?: HumanOutdatedCause[];
  /** The places concerned by `outdated` or `partial`. */
  places?: string[];
}

/** One answer of the judge: the cells and findings it covers, as they were named. */
export interface JudgeDecision {
  /** `rgaa:11.1.1@contact:initial`; `*` stands for every state, `rgaa:11.1.*` for every test. */
  cells: string[];
  findings: string[];
  decision: "confirmed" | "revised" | "undecided";
  reason: string;
  evidence: CriterionCitation[];
  /** The status a revision proposes. The gate may have refused it: see `refusals`, `kept`. */
  proposed?: Status;
  /** The test a finding was filed again under. */
  normativeRef?: string;
  /** The findings named stand under their test, with another severity, wording or correction: they were
   *  not contested. */
  corrected?: true;
}

export interface SecondReadingEntry {
  criterion: string;
  /** What the first draft stated, kept whole whatever was decided since. */
  first: {
    /** As the first draft published it, and the proposal behind it when the gate had refused one. */
    status: Status;
    by?: DecidedBy;
    proposed?: { status: Status; by?: DecidedBy };
    justification?: string;
    reason?: string;
    citations?: CriterionCitation[];
    /** The places whose status is not the run-wide one, and those whose proposal is not either. */
    places?: Record<string, { status: Status; by?: DecidedBy }>;
    placesProposed?: Record<string, { status: Status; by?: DecidedBy }>;
    findings: {
      id: string;
      ruleId: string;
      file: string;
      line: number;
      selector: string;
      message: string;
      severity: Severity;
      normativeRef?: string;
      correction?: Correction;
    }[];
  };
  outcome: "confirmed" | "revised" | "undecided" | "not-judged";
  decisions: JudgeDecision[];
  /** The status once the decisions were applied. */
  result: Status;
  /** The findings the judge added, by id. */
  added?: string[];
  /** The contested verdict stands: proven by the engine, or ruled by a named human. */
  kept?: "engine" | "human";
  /** What the collected evidence does not support, whoever proposed it. */
  refusals?: VerdictRefusal[];
  /** Why the answer was not taken. Such an entry is not judged. */
  issues?: string[];
}

export interface SecondReading {
  v: 1;
  standard: string;
  /** The identity of the first draft that was read (`sha256:…`). */
  manifest: string;
  date: string;
  /** Who judged, as declared: session, model, parameters. Nothing verifies it. */
  judge?: Record<string, unknown>;
  /** What the reading was limited to. Absent when it covers everything the audit holds. */
  scope?: { since?: string; changed?: number; criteria?: string[]; pages?: string[] };
  /** `complete`: every entry expected has a decision. It says nothing of conformity. */
  status: "complete" | "partial";
  /** The pages and states read, as the part of a cell id after `@`. */
  places: string[];
  criteria: { expected: number; standard: number; confirmed: number; revised: number; undecided: number; notJudged: number };
  cells: { expected: number; judged: number };
  findings: { expected: number; judged: number; confirmed: number; revised: number; undecided: number; added: number };
  entries: SecondReadingEntry[];
  /** Answers naming something the first draft does not hold. */
  issues?: string[];
  /** The readings of earlier drafts of this same audit. */
  earlier?: SecondReading[];
}

/** A finding deleted by the refutation trial, and what the trial said of it. */
export interface WithdrawnFinding {
  finding: Finding;
  outcome: "refuted" | "unsupported";
  note?: string;
  /** It spoke of the whole site, and `finding` only says where it was looked for first: its test. */
  siteWide?: string;
}

// ---- optional dynamic tier (axe-core in a headless browser): a host/target
// Playwright resolved at runtime (src/scan-local.ts). `engine` widens from
// the axe + 320px-reflow pair to the bespoke residual-criteria probes the local
// runtime adds (focus visibility, 200% zoom reflow, text spacing, content-on-hover)
// — the criteria axe alone cannot decide. (Target size 2.5.8 is left to axe's own rule.)
//
// The `input-overflow-*` and `live-region` engines are STATEFUL: they only ever
// populate when the local runtime runs with interactions ON (the default; `scan
// --no-interact` disables them). Each measures the page AFTER a real user action —
// long values typed into inputs, or a safe interaction (fill / toggle / click a
// type=button) — the class of non-conformity a pristine page never reveals. The
// three input-overflow engines share the "filled input clipped/unreadable" check but
// map to a different SC per stress (320px reflow 1.4.10, 200% zoom 1.4.4, text
// spacing 1.4.12); live-region maps to 4.1.3 Status Messages.
export type DynamicEngine =
  | "axe"
  | "reflow"
  | "focus-visible"
  | "focus-obscured"
  | "focus-hidden"
  | "reflow-lost"
  | "reflow-zoom"
  | "text-spacing"
  | "hover"
  | "keyboard-trap"
  | "input-overflow-reflow"
  | "input-overflow-zoom"
  | "input-overflow-spacing"
  | "live-region"
  // Journey observations (`journey run`, src/journey-run.ts): measured while a journey the
  // agent wrote is replayed, on the state each step leaves the page in.
  | "keyboard-unreachable"
  | "dialog-focus"
  | "context-on-focus"
  | "context-on-input"
  | "error-unassociated";

/** The axe-core build a result was measured with (src/axe-engine.ts). */
export interface AxeEngineInfo {
  version: string;
  /** "ultra11y": its own copy, at the pinned version (src/axe-engine.ts AXE_CORE_PIN);
   *  "unpinned": resolved from ultra11y's own package but at another version; "project": the
   *  audited project's, used as a fallback. */
  origin: "ultra11y" | "unpinned" | "project";
  /** The tier(s) that ran it, comma-separated: "scan", "playwright". */
  runner?: string;
}

/** How one route of the application was observed. */
export type RouteObservation =
  // Recorded by the project's own E2E run (`ultra11y/playwright`, `ultra11y/cypress`).
  | "captured"
  // Visited by ultra11y's browser (`scan`).
  | "scanned"
  // Never rendered, but the sample names the source files that render it: only the static
  // rules saw it.
  | "source"
  // Known, and observed by nothing.
  | "not-reached";

/** How a unit fared in ultra11y's render engine (src/render-engine.ts). */
export type RenderStatus = "rendered" | "skipped" | "not-attempted";

/** Why a unit was skipped (it was tried and failed) or not attempted (it could not be tried). */
export type RenderReason =
  // tried, and failed
  | "provider" // needs a context provider the app mounts (router, store, theme, i18n…)
  | "props" // needs props: declares them and has no story, or threw reading one it was not given
  | "browser-api" // touches window/document/localStorage… at render time
  | "data" // fetches data, suspends, or is an async server component
  | "transpile" // its source (or one it imports) could not be transpiled
  | "module" // an import could not be resolved
  | "timeout" // the render did not finish in time
  | "empty" // rendered nothing without props
  | "error" // threw for another reason (the detail says which)
  // not tried
  | "via-story" // declares props: rendered through the stories that give it some instead
  | "unsupported-renderer" // .vue/.svelte/.astro: the engine renders React only
  | "no-renderer" // react / react-dom are not resolvable from the project
  | "no-transpiler"; // no esbuild, typescript or sucrase in the project to load TSX/JSX

/** One renderable unit and what the engine did with it. */
export interface RenderUnit {
  /** The capture's file stem under `.ultra11y/captures/`, also the unit's stable key. */
  id: string;
  /** Project-relative posix source file. */
  file: string;
  /** The export rendered — `default`, a named export, a story — or `*` for a file-level outcome. */
  export: string;
  component: string;
  kind: "component" | "page" | "story";
  /** The framework route a page file serves (Next.js app/pages routers). */
  route?: string;
  status: RenderStatus;
  reason?: RenderReason;
  /** The first line of the error, when there was one. */
  detail?: string;
  /** Project-relative path of the capture written, for a rendered unit. */
  capture?: string;
}

/** `.ultra11y/render.json`, written by `render`. */
export interface RenderManifest {
  v: 1;
  /** e.g. "react-dom/server 19.1.0". Absent when none resolved. */
  renderer?: string;
  /** e.g. "typescript 5.9.3". Absent when none resolved. */
  transpiler?: string;
  /** Test, spec, mock and snapshot files the discovery left out unread. */
  testFilesIgnored: number;
  units: RenderUnit[];
}

/** `scope.renders`: the manifest, with its counts. */
export interface RenderScope {
  manifest: string;
  renderer?: string;
  transpiler?: string;
  rendered: number;
  skipped: number;
  notAttempted: number;
  units: RenderUnit[];
  /** The visual snapshot pass over the captures (src/render-snapshot.ts), when its index is
   *  there. Paths are relative to the directory the audit ran from. Evidence for the reader,
   *  never a verdict: see RenderSnapshotIndex. */
  snapshots?: RenderSnapshotIndex;
}

/** Where the stylesheets a snapshot was rendered with came from, and how complete they are.
 *  `project`: every global stylesheet found was loaded; `partial`: some were found, others
 *  could not be used (uncompiled Tailwind or Sass source, an unresolvable import); `none`:
 *  no stylesheet was found and the capture was shown with the browser's default styles. */
export type RenderSnapshotStylesStatus = "project" | "partial" | "none";

export interface RenderSnapshotStyles {
  status: RenderSnapshotStylesStatus;
  /** Stylesheets loaded, project-relative posix paths (or absolute when outside the project). */
  files: { file: string; via: "import" | "link" | "build" }[];
  /** Stylesheets found and NOT loaded, with the reason. */
  skipped: { file: string; reason: "tailwind-source" | "preprocessor" | "unresolved" | "unreadable" }[];
}

/** Why an axe violation seen on an isolated component render is set aside (not counted):
 *  `page-context` — the rule judges a whole page (landmarks, heading order, title, lang…),
 *  which a component rendered alone cannot satisfy; `styles` — the rule depends on the
 *  computed styles (contrast, target size…) and the project's CSS was not fully loaded. */
export type RenderSnapshotSetAside = "page-context" | "styles";

/** One axe violation on one isolated component render. */
export interface RenderSnapshotViolation {
  rule: string;
  /** The WCAG success criterion it maps to (src/axe-map.ts `scForAxe`). */
  criteriaId: string;
  impact?: string;
  help: string;
  nodes: number;
  /** The first node: selector and outerHTML (truncated). */
  target?: string;
  html?: string;
  /** A best-practice rule (src/axe-map.ts `isAxeAdvisory`). */
  advisory?: boolean;
  /** Shown as an observation to confirm on the real page. False when set aside. */
  counted: boolean;
  setAside?: RenderSnapshotSetAside;
}

/** One capture opened in the browser. */
export interface RenderSnapshotUnit {
  /** The render unit's id (RenderUnit.id), also the PNG's file stem. */
  id: string;
  file: string;
  export: string;
  component: string;
  kind: RenderUnit["kind"];
  capture: string;
  status: "snapshotted" | "failed";
  /** Path of the PNG (project-relative in the index, audit-cwd-relative in `scope.renders`). */
  screenshot?: string;
  width?: number;
  height?: number;
  error?: string;
  violations: RenderSnapshotViolation[];
}

/** `.ultra11y/render-snapshots/index.json`, written by `render` after the captures.
 *
 *  Every observation in it comes from an ISOLATED COMPONENT RENDER — the server markup of one
 *  component, with no props, no provider, no page around it — never from the real page. It is
 *  evidence a reader looks at, and a signal to confirm; it never decides a criterion, never
 *  credits one as conforming, and is not counted in the audit's axe coverage. */
export interface RenderSnapshotIndex {
  v: 1;
  context: "isolated-component";
  date: string;
  /** Set when no snapshot could be taken at all (no Playwright, no browser): the reason. */
  unavailable?: string;
  /** The browser version that took the snapshots. */
  browser?: string;
  axe?: AxeEngineInfo;
  styles: RenderSnapshotStyles;
  units: RenderSnapshotUnit[];
}

/** How one journey step ended. `not-run`: a step after a failed one, or a journey never replayed. */
export type JourneyStepStatus = "done" | "failed" | "not-run";

/** One step of a replayed journey (`scope.journeys`, `.ultra11y/journey-runs.json`). */
export interface JourneyStepRecord {
  /** Position in the journey: 0 is the navigation to `startUrl`, 1 the first written step. */
  n: number;
  action: string;
  /** What the step did, in words: `click button "Envoyer"`. */
  label: string;
  status: JourneyStepStatus;
  /** Why the step failed: the locator found nothing, the navigation threw, a timeout. */
  reason?: string;
  /** The page-state snapshot recorded after the step (`.ultra11y/pages/<id>/`). */
  page?: string;
  /** Keyboard mode only: how the target was reached. `focus`: Tab moved focus onto it;
   *  `unreachable`: Tab never reached it; `trap`: focus was trapped on the way. The last two
   *  are performed with the pointer so the journey can go on, and say so. */
  keyboard?: "focus" | "unreachable" | "trap";
  /** The focus order Tab walked through on this step, as role + name labels (bounded). */
  focus?: string[];
  /** The journey observations raised at this step, as finding engine ids. */
  observed?: string[];
  /** What happened to a dialog at this step. */
  dialogs?: DialogObservation[];
  /** What this step changed: the page, a window, the focus, a dialog, the text in place. */
  contexts?: ContextObservation[];
  /** What else the replay has to say about the step: the Tab bound reached, focus confined to
   *  an open modal dialog, the journey file's own note. */
  note?: string;
}

/** One journey and its last replay. */
export interface JourneyRecord {
  name: string;
  /** The journey file, relative to the root. */
  file: string;
  keyboard: boolean;
  status: JourneyStepStatus;
  reason?: string;
  steps: JourneyStepRecord[];
}

/** `scope.journeys`: every journey known to the run. */
export interface JourneyScope {
  manifest: string;
  journeys: JourneyRecord[];
}

/** One route of the application and how it was observed (`scope.routes`). */
export interface RouteCoverage {
  /** The route's path (pathname + query) — the key routes are matched on across hosts. */
  path: string;
  url: string;
  /** In the declared RGAA sample (`.ultra11yrc.json` `sample.pages`), or one of the rest. */
  sample: boolean;
  observed: RouteObservation;
  /** The page id it was recorded under, when it was. */
  page?: string;
  /** Why a route was not reached, when that is known: a refusal by the scan (the
   *  ScanRedirect reasons), or the `scan --all-routes` bound. */
  why?: { reason: "redirect" | "http-status" | "error" | "max-routes"; detail?: string };
}

export interface DynamicFinding {
  criteriaId: string;
  axeRule: string;
  impact: string;
  severity: Severity;
  message: string;
  selector: string;
  snippet: string;
  engine: DynamicEngine;
  page?: string; // the scanned URL/page this finding came from (multi-page crawl)
  /** The id that page is recorded under, when another page holds the one its address gives
   *  (src/page-ids.ts). */
  pageId?: string;
  // Best-practice-only dynamic finding (no `wcag*` tag on the axe violation): folds into
  // the audit as an advisory recommendation, never a criterion NC. See Finding.advisory
  // and src/axe-map.ts `axeAdvisory`. Optional/additive — absent ⇒ normative.
  advisory?: boolean;
  // Per-sample provenance (`scan --sample`): the originating sample page. Carried through
  // `mergeDynamic` onto the merged Finding's `sample` for ticket rendering. Optional.
  sample?: { id: string; name: string; auth?: boolean; notes?: string };
  /** 1.4.10 only — the selectors of the boxes widening the page at 320px, when the probe named
   *  them. Carried so a later `--lang` re-render keeps the cause in the sentence. */
  widening?: string;
  /** 1.4.10 only — how many text blocks and how many controls or replaced elements the probe
   *  found laid out beyond the 320px viewport (ReflowClipped), as message parameters. Absent on
   *  a capture older than the measure. */
  clippedText?: string;
  clippedControls?: string;
  /** Set when the text walk hit its cap: the text nodes it measured. The counts are then a
   *  lower bound, and the sentence says the measure is incomplete. */
  clippedCapped?: string;
  /** The catalog message behind `message`, when the probe's finding has one of its own: a later
   *  `--lang` re-render then translates it instead of quoting it. */
  msg?: Finding["msg"];
}

export interface DynamicResult {
  tool: "ultra11y";
  engine: string; // e.g. "axe-core@playwright (local)"
  target: string;
  date: string;
  findings: DynamicFinding[];
  // Set by a `scan --sample` run: the normative page sample scanned (recorded onto the
  // merged AuditResult's scope.sample). Optional/additive — absent for a plain scan.
  sample?: SampleScope;
  // Which needs-rendering SCs this run's engines/probes actually MEASURED (verdict
  // coverage — independent of whether anything was found): the 320px reflow,
  // plus zoom / text spacing / focus / hover (+ live regions when interactions are
  // on). Merged into AuditResult.scope.scan by mergeDynamic. Optional/additive.
  testedScs?: string[];
  // Page ids of the SNAPSHOTS this run persisted under `.ultra11y/pages/<id>/`. A scan
  // already has the browser on the page, so it collects the document as well as the
  // findings — otherwise a URL-scanned page could never earn a conforming verdict (the
  // static rules never ran against its DOM, so src/pages.ts keeps it `manual` forever).
  // Empty/absent when snapshotting was off or every collection failed. Optional/additive.
  snapshots?: string[];
  // The URLs this run actually scanned (requested, reached, not refused), whether or not a
  // snapshot was persisted for them. What the route coverage (src/routes.ts) labels « scanned »
  // for this run: under `--no-snapshot` there is no snapshot to read it back from.
  // Optional/additive — absent when nothing was scanned.
  scanned?: string[];
  // Sample pages dropped because the browser landed on a different path than the one asked
  // for. Absent when every page was reached. Optional/additive — see ScanRedirect.
  redirected?: ScanRedirect[];
  // Sample pages whose server only canonicalised the address (a trailing slash added or
  // removed, a scheme, a port, a `www.`): followed, audited and recorded at `landed`, the
  // address the browser measured and the base the page's links resolve against.
  // Optional/additive — absent when no address moved.
  followed?: { id: string; requested: string; landed: string }[];
  // The axe-core build this run injected (src/axe-engine.ts): its version, and whether it was
  // ultra11y's pinned copy or the audited project's fallback. Optional/additive.
  axe?: AxeEngineInfo;
}

// ---- the pack-keyed audit DOCUMENT -------------------------------------------------------
//
// What `audit --standard <pack>` emits, and what every `--in <audit.json>` consumer accepts
// beside the core `AuditResult`.
//
// The engine keys on WCAG success criteria because that is what its rules are tied to, and a
// pack criterion is DEFINED as a projection of them (rgaa.json maps each of its 106 criteria
// onto SCs). The derivation is therefore not a rendering choice that could be moved earlier —
// without the core results there is nothing to project FROM, and report/prd/check/verify
// and the ledger all read them.
//
// So selecting a standard re-keys the DOCUMENT rather than the engine: the criteria, the
// findings, the tallies and the pass rate are the pack's own, and the canonical core travels
// beside them under `core`, where no rendering ever reads it. Nothing WCAG-keyed reaches a
// reader; nothing downstream loses the input it needs.
export interface PackAuditResult {
  tool: "ultra11y";
  /** Discriminates a pack document from a core `AuditResult` at a glance — and in
   *  `isPackAudit`, which must never mistake one for the other. */
  kind: "pack-audit";
  /** The pack key, e.g. "rgaa". Never "wcag": the core keeps its own shape. */
  standard: string;
  /** Display label, e.g. "RGAA 4.1.2" — so a reader of the JSON alone knows what it claims. */
  standardLabel: string;
  version: string;
  schemaVersion: number;
  date: string;
  scope: AuditResult["scope"];
  /** One entry per pack THEME (the RGAA « thématique »), a guideline's counterpart. */
  themes: PackThemeTally[];
  criteria: PackCriterionEntry[];
  /** Pack-keyed: `criteriaId` is the pack criterion, and `criteriaIds` carries every one the
   *  finding fires on when a rule maps to several (RGAA 9.2 AND 12.6 for one landmark miss). */
  findings: PackFinding[];
  residualRisks: ResidualRisk[];
  /** Engine-only pass rate over the pack's criteria. Not a conformity rate. */
  automaticPassRatePct: number | null;
  /** Whether a conformity rate may be published, and the rate when it may. Derived when the
   *  document is written; readers derive it again rather than trust it. */
  conformity: ConformityStatus;
  /** The canonical WCAG-keyed engine result. Internal plumbing, never rendered. */
  core: AuditResult;
}

export interface PackThemeTally {
  number: number;
  title: string;
  c: number;
  nc: number;
  na: number;
  manual: number;
}

export interface PackCriterionEntry {
  id: string;
  theme: number;
  title: string;
  status: Status;
  findings: PackFinding[];
  justification?: string;
  decidedBy?: DecidedBy;
  auditor?: Auditor;
  /** What a named human decided of it, over the proposal (#271). */
  human?: HumanMark;
  inapplicable?: boolean;
  /** Why a C or an NA proposed for it was refused, as typed data (#242). */
  refusals?: VerdictRefusal[];
  /** The exact test-level contract used to route deterministic checks and adjudication.
   *  Persisted in the pack audit so the JSON artifact is independently exhaustive. */
  automation?: {
    tests: Record<string, "static" | "rendered" | "judgment">;
    rules: Array<{
      id: string;
      tests: string[];
      effect: "decisive-nc" | "candidate" | "advisory";
      rationale?: string;
    }>;
    completeBySilence?: boolean;
  };
}

export type PackFinding = Omit<Finding, "criteriaId"> & {
  criteriaId: string;
  /** Every pack criterion this finding fires on; `criteriaId` is the first of them. */
  criteriaIds: string[];
  /** The WCAG success criterion the engine keyed the finding on — the mapping the pack
   *  criterion cites, only ever shown beside it (« RGAA 1.1 (WCAG 1.1.1) »). Absent when the
   *  finding was already keyed on a pack criterion. */
  wcag?: string;
};
