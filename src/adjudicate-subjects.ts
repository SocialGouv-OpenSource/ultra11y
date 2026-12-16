// WHAT THE ADJUDICATOR IS SHOWN — the subjects, and the content classes they collapse to.
//
// A criterion the engine cannot decide is handed to an agent with the evidence it must rule
// against. Two properties decide whether that verdict is worth anything, and this module owns
// both.
//
// 1. AIM. Evidence used to be the union of the harvesters of a criterion's mapped success
//    criteria, taken in `pc.wcag` order and then cut to a fixed cap. Measured on a real audit:
//    RGAA 11.1 (are form fields labelled?) maps [1.3.1, 2.4.6, 3.3.2, 4.1.2], the 1.3.1
//    harvest filled every slot with headings and lists, and the control harvest — the actual
//    SUBJECT of 11.1 — never appeared. 9.2 (landmarks) and 5.8 (layout tables) received the
//    very same thirty headings. Those three are exactly the criteria a real run had refused
//    for a "fabricated" citation: the agent had opened the right file and cited the right
//    element, and the evidence set simply did not contain the subject. So a criterion names
//    its SUBJECTS, and a pack criterion may name its own (`PACK_SUBJECTS`) rather than
//    inherit a union that is aimed elsewhere.
//
// 2. COMPLETENESS. A cap over raw anchors is a sample, and a `C` over a sample is a claim
//    about a population nobody looked at — measured, 30 of 2652 anchors for 11.1, and not one
//    of them from a rendered page. But a population is only large when counted as
//    occurrences: 887 links across 38 captured pages are 97 distinct (text, href) pairs, and
//    47 images are 8 distinct (alt, src) pairs. So every subject declares the CONTENT CLASS
//    an anchor belongs to, the harvest collapses to one representative per class, and the
//    occurrence count travels with it. What the agent reads is then the whole population,
//    expressed once per distinct thing.
import { createHash } from "node:crypto";
import {
  type Doc,
  type El,
  ancestors,
  attr,
  boundAttr,
  descendants,
  elementsByTag,
  hasBoundAttr,
  hasDynamicSpread,
  snippet as elSnippet,
  textContent,
} from "./parse/html.js";
import { chartMeasure, colourGroups, drawnText, stateMeasure } from "./colour-alone.js";
import { exposureOf, isCapture, isDisplayHidden, isTabStop, ordinalsOf, setApart, wordsOf } from "./exposure.js";
import { type TextType, isHeading, outlineOf } from "./headings.js";
import {
  type LabelFailure,
  browserNameOf,
  isFormField as isLabelledField,
  labelDisagreement,
  labelElementText,
  labelFailure,
  labelsOf,
  speakingLabelsOf,
} from "./name.js";
import { formatRatio, parseInlineStyle } from "./color.js";
import type { Evidence } from "./adjudicate.js";
import { AXE_WCAG } from "./axe-map.js";
import { accessibleName, isPresentational, labelledbyResolvesEmpty, nameInRole, visibleLabelText } from "./name.js";
import { groupsFields } from "./rules/forms.js";
import { enclosingControl, namesItself } from "./rules/images.js";
import { isUnnamedLink } from "./rules/links.js";
import { type ContentZone, type Shown, contentZones, landmarkRole, landmarkZones, shownIn, shownMainTags } from "./landmarks.js";
import { defaultLanguage, doctypeOf, documentTitles, inTemplate, isOpen } from "./document-identity.js";
import { contrastLine, resolveMessage } from "./messages.js";
import { renderedRulesFor, renderedRulesRan, shownContrastMeasures } from "./rules/rendered.js";
import { rendersNativeLink } from "./rules/rule.js";
import { type PlacedCell, placedCells } from "./rules/tables.js";
import { LINK_KIND_TEST, type LinkContext, type StateCue, controlOwner, isLink, leansOnHeading, linkContext, linkKind, linkTarget, textLink } from "./links.js";
import { type ButtonFunction, buttonFunction, isButton, isFormButton } from "./buttons.js";
import { type Graphic, describeAlternatives, describeExposure, describePoint, examine, isEmbeddedGraphic, observed, triedOn, unexplored } from "./graphics.js";
import { changedSomething, imposedChange, isAnotherPage, isOperated, reactiveFields } from "./context-change.js";
import { consentContainerOf, consentNote } from "./consent.js";
import { FLASH_MIN_FPS } from "./media.js";
import {
  describeFar,
  describeField,
  describeHelp,
  describeScenarios,
  errorEvents,
  farErrors,
  formsToFail,
  isServiceFailure,
  scenariosOf,
  troubled,
  unnamed,
} from "./form-errors.js";
import { actedOn, byPage } from "./acted-pages.js";
import { describeMessage } from "./status-messages.js";
import { SR_FIELD_ROLES, SR_LIVE_ROLES, SR_SCRIPTED_STATES, SR_WIDGET_ROLES } from "./screen-reader.js";
import type { BoxEntry, ContextObservation, DialogObservation, MediaItem, ReflowMeasure, SrEntry, ZoomMeasure } from "./types.js";

/** Mask the parts of a text that change between runs without the code changing.
 *
 *  Only the class IDENTITY is masked — the note and the snippet keep the real text, so the
 *  adjudicator still reads what the page says. What this decides is whether two anchors are
 *  "the same thing": a row rendered at 13:04 and the same row rendered at 14:12 are one
 *  decision about accessibility, not two.
 *
 *  It matters beyond tidiness. The verdict ledger fingerprints the evidence a criterion was
 *  ruled against, and a fingerprint that moves every run makes a stored verdict stale on
 *  arrival — the criterion returns to « to assess » and the ledger stops paying for itself.
 *  Measured on a real capture set: four criteria carried a run timestamp in their evidence.
 *
 *  Deliberately narrow. Generated ids that are stable for a given tree (React `useId`) and
 *  content hashes that are stable for given source are NOT masked: when those move, the code
 *  moved, and a verdict about it SHOULD be re-examined. */
const VOLATILE: [RegExp, string][] = [
  [/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, "<date>"],
  [/\b\d{4}-\d{2}-\d{2}\b/g, "<date>"],
  [/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, "<time>"],
  [/\b\d{6,}\b/g, "<num>"],
];
const stable = (s: string): string => VOLATILE.reduce((acc, [re, to]) => acc.replace(re, to), s);

/** A text as a class holds it when it may be a page long: whole, where a note shows an excerpt. Two
 *  texts that begin alike are two questions. The letter keeps the digits out of `stable`'s reach. */
const digest = (text: string): string =>
  `t${createHash("sha256")
    .update(stable(text.replace(/\s+/g, " ").trim()))
    .digest("hex")
    .slice(0, 16)}`;

/** What else decides the test, added to a class where the element has it: an element that has none keeps
 *  the class it had, and the rulings given on it. */
const told = (facts: Record<string, string | boolean | undefined>): string =>
  Object.entries(facts)
    .filter(([, v]) => v !== undefined && v !== false && v !== "")
    .map(([k, v]) => (v === true ? `|${k}` : `|${k}=${v}`))
    .join("");
/** The whole of a text that the class holds cut at `shown` characters, when it is longer. */
const rest = (text: string, shown: number): string | undefined => (text.length > shown ? digest(text) : undefined);

/** One harvested anchor, plus the content class it belongs to. Two anchors sharing a class
 *  are the same thing rendered twice — a header link on 38 pages, not 38 link problems. */
export interface Harvested {
  ev: Evidence;
  cls: string;
  /** THE MARKUP THIS ANCHOR ACTUALLY CARRIES — its tag, the attributes it sets to a non-empty
   *  value, and the value itself for the two attributes a standard writes tests about by
   *  value (`role`, `type`). Derived from the parsed element, never from the note's prose.
   *
   *  It exists so a brief can say WHICH of a criterion's numbered tests the harvest actually
   *  touches. RGAA 11.2 asks the same question six times over six different labelling
   *  mechanisms — `<label>`, `title`, `aria-label`, `aria-labelledby`, a visible label, an
   *  adjacent button — and every one of them harvests under the same subject (`controls`),
   *  so subject granularity separates none of them. What separates them is the markup on the
   *  element, and that is a fact about the source rather than a judgement about the test. */
  markup?: string[];
  /** Source offset of the anchor. Identity, not output: `file:line:selector` is NOT unique —
   *  forty links minified onto one line share all three — so de-duplicating on it silently
   *  collapsed distinct elements into one and undercounted every population that came from a
   *  single-line document. */
  at: number;
}

export type Subject = (docs: Doc[]) => Harvested[];

/** One anchor per distinct measure of a page: the same two colours on the same kind of element, in
 *  the same state, are one question. The ones without a ratio come first. */
function contrastEvidence(docs: Doc[], subject: "text" | "component"): Harvested[] {
  return docs.flatMap((d) => {
    const seen = new Set<string>();
    return shownContrastMeasures(d)
      .filter((x) => x.m.subject === subject)
      .sort((a, b) => Number(b.m.outcome === "unmeasured") - Number(a.m.outcome === "unmeasured"))
      .flatMap(({ el, m }) => {
        const note = contrastLine(m, "en");
        const cls = `computed|${m.outcome === "unmeasured" ? `${m.selector}|` : ""}${note}`;
        if (seen.has(cls)) return [];
        seen.add(cls);
        return [h(d, el, note, cls)];
      });
  });
}

export const selectorFor = (el: El): string => {
  const id = el.attribs.id ? `#${el.attribs.id}` : "";
  const cls = el.attribs.class ? `.${el.attribs.class.trim().split(/\s+/)[0]}` : "";
  return `${el.tag}${id}${cls}`;
};

/** Whether this element is the one a selector recorded in the browser names. Reads what `__sel`
 *  (src/probes.ts) writes and nothing more: `tag#id` or `tag.class`, its place among the siblings of
 *  its tag, and the parents before it. */
export const isNamed = (el: El, selector: string): boolean => {
  let n: El | null | undefined = el;
  for (const part of selector.split(" > ").reverse()) {
    const plain = part.replace(/\\([0-9a-f]{1,6}) /gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16))).replace(/\\(.)/g, "$1");
    const m = /^([\w-]+)(?:([#.])(.+?))?(?::nth-of-type\((\d+)\))?$/.exec(plain);
    if (!m || !n || n.tag !== m[1]) return false;
    if (m[3] && (m[2] === "#" ? n.attribs.id : n.attribs.class?.trim().split(/\s+/)[0]) !== m[3]) return false;
    const { tag } = n;
    const parent: El | null | undefined = n.parent;
    if (m[4] && parent?.children.filter((c) => c.type === "element" && (c as El).tag === tag).indexOf(n) !== Number(m[4]) - 1) return false;
    n = parent;
  }
  return true;
};

/** An anchor on an element. `cls` is the content identity; when omitted the note is used,
 *  which is right for every subject whose note already spells out what makes it distinct. */
/** Attributes whose VALUE is normative vocabulary a standard writes tests against — RGAA 1.1
 *  distinguishes `role="img"` from any other role, and `<input type="image">` from any other
 *  input. Every other attribute contributes its NAME only: `aria-label` is the mechanism, its
 *  text is what the agent judges. */
const VALUE_BEARING_ATTRS = new Set(["role", "type"]);

/** The markup an element carries, as flat tokens — see `Harvested.markup`.
 *
 *  Generic on purpose: computed from the parsed element for EVERY subject, so no harvester
 *  has to be taught about it and no per-test table has to be curated. An attribute set to the
 *  empty string contributes nothing, which is the whole point — `aria-label=""` is the
 *  absence of that mechanism, not its presence. */
function markupOf(el: El, extra?: string[]): string[] {
  const out = new Set<string>([el.tag.toLowerCase(), ...(extra ?? [])]);
  for (const [name, value] of Object.entries(el.attribs)) {
    if (typeof value !== "string" || value.trim() === "") continue;
    const key = name.toLowerCase();
    out.add(key);
    if (VALUE_BEARING_ATTRS.has(key)) out.add(`${key}=${value.trim().toLowerCase()}`);
  }
  return [...out];
}

/** Elements that show nothing by nature: their absence from the screen is no state. */
const NEVER_SHOWN = new Set(["html", "head", "title", "meta", "link", "script", "style", "template", "noscript", "area", "source", "track", "param"]);

/** WHAT THE CAPTURED STATE DOES NOT EXPOSE of an anchor (#252), stated on the anchor and part of
 *  its class: a hidden copy of a field never stands for the visible one, nor its label. Nothing is
 *  withheld from the judge, who needs the hidden content for the criteria that are about it. */
function stateNote(doc: Doc, el: El): string | undefined {
  if (!isCapture(doc) || NEVER_SHOWN.has(el.tag)) return undefined;
  const is = exposureOf(el, doc);
  if (is.visual !== "no" && is.at !== "no") return undefined;
  const lost = [is.visual === "no" ? "not visible" : "", is.at === "no" ? "not exposed to assistive technology" : ""].filter(Boolean);
  const still = [is.visual === "yes" ? "visible" : "", is.at === "yes" ? "exposed to assistive technology" : "", is.tab === "yes" ? "reachable by Tab" : ""];
  const kept = still.filter(Boolean);
  const away = is.visual === "no" && is.at === "no";
  return `in this state: ${lost.join(", ")}${isTabStop(el) && is.tab === "no" ? ", not reachable by Tab" : ""}${kept.length ? `; still ${kept.join(", ")}` : ""}${away ? " — outside this state's visible content: judge it in a state that shows it" : ""}`;
}

function h(doc: Doc, el: El, note: string, cls?: string, markupExtra?: string[]): Harvested {
  // EVIDENCE FROM INSIDE A CONSENT PLACEHOLDER OR BANNER IS THE CAPTURE'S STATE, NOT THE PAGE'S
  // CONTENT (#184). Tagged on every anchor, whatever subject harvested it, so the DSFR
  // « Youtube est désactivé » `p.fr-h6` reaches the 9.1 adjudicator saying what it is.
  const consent = consentContainerOf(el);
  const state = stateNote(doc, el);
  const given = isCapture(doc) ? doc.signals?.consent : undefined;
  const tagged = `${consent ? `${consentNote(consent.kind, consent.vendor, given)} ` : ""}${note}${state ? ` [${state}]` : ""}`;
  return {
    ev: { file: doc.file, line: el.line, selector: selectorFor(el), snippet: elSnippet(doc, el, 160), note: tagged },
    cls: stable(`${cls ?? `${el.tag}|${note}`}${consent ? `|consent-${given ?? "none"}:${consent.kind}` : ""}${state ? `|${state}` : ""}`),
    at: el.start,
    markup: markupOf(el, markupExtra),
  };
}

/** How an element stands in the state that was read, for the structure and zone inventories. */
const SHOWN: Record<Shown, string> = {
  yes: "visible in this state",
  no: "hidden in this state",
  unknown: "not hidden by the markup (a stylesheet may hide it: the source does not say)",
};

/** What 12.6.1 accepts, as found around one zone. The CLASS keeps which mechanisms there are,
 *  with their text except for the main zone, whose heading differs on every page. */
function zoneMechanisms(doc: Doc, z: ContentZone): { note: string; cls: string } {
  const role = landmarkRole(doc, z.el);
  const found: string[] = [];
  const kinds: string[] = [];
  const add = (kind: string, text: string): void => {
    found.push(`${kind}${text}`);
    kinds.push(z.kind === "main" ? kind : `${kind}${text}`);
  };
  if (z.landmark) add(`landmark "${role}"`, "");
  if (z.heading) add("heading", ` "${t(doc, z.heading, 40)}"`);
  if (z.button)
    add(
      "button just before it",
      ` "${t(doc, z.button.el, 30) || (attr(z.button.el, "aria-label") ?? "")}"${z.button.controls ? " (aria-controls points to the zone)" : " (does it hide the zone?)"}`,
    );
  if (z.skipLink) add("skip link just before it", ` "${t(doc, z.skipLink, 40)}"`);
  if (z.accessLinks[0]) add("in-page link to it", ` "${t(doc, z.accessLinks[0], 40)}" (visible, or visible on focus?)`);
  return { note: found.length ? found.join(", ") : "NONE of the five found in the markup", cls: kinds.join(",") || "none" };
}

/** In-page links: the skip links and quick access links of 12.6, 12.7 and WCAG 2.4.1. */
const inPageLinks = (d: Doc): Harvested[] =>
  elementsByTag(d, "a")
    .filter((e) => (attr(e, "href") ?? "").startsWith("#"))
    .map((e) => h(d, e, `in-page link (skip link?) text="${t(d, e, 40)}" href="${attr(e, "href")}"`, `skiplink|${t(d, e, 40)}|${attr(e, "href")}`));

/** A document-level anchor, for signals that have no element to hang on (a source import, a
 *  stylesheet rule, a doctype). Anchored at a real line so grounding can still resolve it. */
function hAt(doc: Doc, line: number, selector: string, note: string, cls: string): Harvested {
  return {
    ev: { file: doc.file, line, selector, snippet: (doc.source.split("\n")[line - 1] ?? "").trim().slice(0, 160), note },
    cls: stable(cls),
    at: line,
  };
}

/** One downloadable PDF as an anchor: line 1 of the file (its `%PDF-x.y` header, which grounding
 *  finds), and a note stating every check — observed, not observed, or not checkable. */
function pdfDocumentAnchor(doc: Doc): Harvested {
  const f = doc.pdf;
  const where = doc.document?.url ?? doc.file;
  let note: string;
  if (!f?.readable) {
    note = `downloadable PDF document ${where} — UNREADABLE (${f?.unreadable ?? "unknown"}${f?.detail ? `: ${f.detail}` : ""}); nothing about it could be established, so it must be opened and judged by hand — is it accessible, or is an accessible alternative offered?`;
  } else {
    const s = f.structure;
    const text = !f.contentScanned ? "unknown" : f.textOps > 0 ? "yes" : f.fonts > 0 ? "unknown" : "no (image-only?)";
    const facts = [
      `PDF ${f.version ?? "?"}, ${f.pages} page(s)`,
      `tagged: ${f.tagged ? "yes" : `no (MarkInfo ${f.marked ? "yes" : "no"}, StructTreeRoot ${f.structTree ? "yes" : "no"})`}`,
      `language: ${f.lang ?? "none"}`,
      `title: ${f.title ? `"${f.title.slice(0, 60)}"${f.displayDocTitle ? "" : " (not displayed: DisplayDocTitle false)"}` : "none"}`,
      `extractable text: ${text}`,
      ...(s
        ? [
            `structure: ${s.elements} element(s), ${s.headings} heading(s), ${s.tables} table(s)${s.tablesWithoutTh ? ` (${s.tablesWithoutTh} without TH)` : ""}`,
          ]
        : []),
    ];
    note = `downloadable PDF document ${where} — ${facts.join(" · ")} — these checks find gross failures only, never PDF/UA conformance: is the document accessible, or is an accessible alternative (tagged document or HTML) offered?`;
  }
  return {
    ev: { file: doc.file, line: 1, selector: "", snippet: doc.source.slice(0, 160), note },
    cls: stable(`pdf|${doc.document?.url ?? doc.file}`),
    at: 0,
  };
}

/** A stylesheet rule's declarations as one readable line — the agent judges the rule, so it
 *  must see what the rule actually says. */
const declsText = (decls: Record<string, string>): string =>
  Object.entries(decls)
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ")
    .slice(0, 100);

const t = (doc: Doc, el: El, n = 60): string => wordsOf(el, doc).slice(0, n);

// ---- RENDERED TEXT — what a reader of the page actually sees (#129) ---------------------
//
// The text subjects (foreign passages, sensory instructions, quotations, cryptic content) used
// to read `textContent`, and on a component that is not the page's text. The JSX parser keeps
// every `{…}` expression container as a raw text node — `{/* RGAA 9.2: … */}` and
// `{isError && ( <Settings… /> )}` alike — so the « candidate foreign passages » of RGAA
// 8.7/8.8 were, measured on a real run, 35 of 38 JSX comments and code fragments, and the
// sensory instructions of 10.9/10.10 mostly code comments. On a capture, the `<script>`
// payload of a framework (`self.__next_f.push(…)`) was read as a passage in English. Meanwhile
// the page's one real English phrase (« Do Not Track », on its cookie page) was never shown.
//
// So these subjects read RENDERED text: never a comment, never the inside of an element the
// browser does not render as text, and never a dynamic expression — whose value is unknown and
// so proves nothing. A string LITERAL inside braces (`{" "}`, `{"Envoyer"}`) does render, and is
// kept.

/** Elements whose content is never rendered as page text. */
const NON_RENDERED_TAGS = new Set(["script", "style", "template", "noscript"]);

/** The element, or one of its ancestors, is a non-rendered container — and on a capture, `head`
 *  holds no page text either. */
const inNonRendered = (e: El): boolean =>
  NON_RENDERED_TAGS.has(e.tag) || e.tag === "head" || ancestors(e).some((a) => NON_RENDERED_TAGS.has(a.tag) || a.tag === "head");

/** The string a `{…}` container renders when it wraps a literal, else undefined (a comment, an
 *  identifier, a call, a conditional: nothing the page is known to show). */
function literalOfContainer(raw: string): string | undefined {
  const m = /^\{\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|`((?:[^`\\$]|\\.|\$(?!\{))*)`)\s*\}$/s.exec(raw);
  if (!m) return undefined;
  return (m[1] ?? m[2] ?? m[3] ?? "").replace(/\\(.)/g, "$1");
}

/** Remove every balanced `{…}` group (a lossy-JSX or single-file-component template's
 *  expressions and mustaches), keeping the literal ones' value. */
function stripExpressions(s: string): string {
  let out = "";
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (c === "}" && depth > 0) {
      depth--;
      if (depth === 0) out += literalOfContainer(s.slice(start, i + 1)) ?? " ";
    } else if (depth === 0) out += c;
  }
  return out;
}

/** What one text node renders, in the document it belongs to. */
function renderedData(doc: Doc, data: string): string {
  // In a JSX AST a text node that opens on `{` IS an expression container: JSXText cannot hold
  // a brace.
  if (doc.kind === "jsx-ast") return data.trimStart().startsWith("{") ? (literalOfContainer(data.trim()) ?? "") : data;
  if (doc.kind === "jsx-lossy" || doc.kind === "sfc") return stripExpressions(data);
  return data;
}

/** The element's OWN rendered text (its direct text children), whitespace-collapsed. */
function ownRenderedText(doc: Doc, el: El): string {
  if (inNonRendered(el)) return "";
  return el.children
    .filter((c) => c.type === "text")
    .map((c) => renderedData(doc, (c as { data: string }).data))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** The element's whole rendered text, descendants included. */
function renderedText(doc: Doc, el: El): string {
  const walk = (e: El): string => {
    let out = "";
    for (const c of e.children) {
      if (c.type === "text") out += renderedData(doc, c.data);
      else if (!NON_RENDERED_TAGS.has(c.tag)) out += setApart(c, doc, walk(c));
    }
    return out;
  };
  return inNonRendered(el) ? "" : walk(el);
}

/** `t`, over rendered text. */
const rt = (doc: Doc, el: El, n = 60): string => renderedText(doc, el).replace(/\s+/g, " ").trim().slice(0, n);

/** The rendered text a sighted user reads on the element: its sr-only or hidden parts left out. */
function shownText(doc: Doc, el: El): string {
  const walk = (e: El): string => {
    const drawn = exposureOf(e, doc).visual !== "no";
    let out = "";
    for (const c of e.children) {
      if (c.type === "text") out += drawn ? renderedData(doc, c.data) : "";
      else if (!NON_RENDERED_TAGS.has(c.tag)) out += setApart(c, doc, walk(c));
    }
    return out;
  };
  return walk(el).replace(/\s+/g, " ").trim();
}

/** Text-carrying props of a COMPONENT. On a component file the text a page shows is often a
 *  prop (`<Alert description="…">`, `instructionText="…"`), and it is rendered text exactly as
 *  much as a child is — only literal values: a dynamic one proves nothing. */
const TEXT_PROP =
  /^(?:label|title|subtitle|description|desc|hint|hinttext|text|legend|message|caption|heading|helper|helpertext|instructiontext|content|placeholder|tooltip|summary|detail|details|explanation|notice)$/i;

/** Every run of rendered text in a document, with the element it belongs to. */
function textRuns(doc: Doc): { el: El; text: string }[] {
  const out: { el: El; text: string }[] = [];
  const component = doc.kind === "jsx-ast" || doc.kind === "jsx-lossy" || doc.kind === "sfc";
  for (const e of doc.elements) {
    if (["title", "head", "html"].includes(e.tag) || inNonRendered(e)) continue;
    const own = ownRenderedText(doc, e);
    if (own) out.push({ el: e, text: own });
    if (component && /^[A-Z]/.test(e.tag)) {
      for (const [name, value] of Object.entries(e.attribs)) {
        if (!TEXT_PROP.test(name) || typeof value !== "string" || value.trim() === "" || value.trim().startsWith("{")) continue;
        out.push({ el: e, text: value.replace(/\s+/g, " ").trim() });
      }
    }
  }
  return out;
}

/** Nearest preceding heading text — the context a link/control is read in. On a capture, the
 *  heading of a closed dialog is no context for what the state does expose. */
function nearestHeading(doc: Doc, el: El): string | undefined {
  const last = headingAbove(doc, el);
  return last ? t(doc, last, 80) : undefined;
}
function headingAbove(doc: Doc, el: El): El | undefined {
  const { all, shown } = headingsOf(doc);
  const headings = isCapture(doc) && !isDisplayHidden(el, doc) ? shown : all;
  let [lo, hi] = [0, headings.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (headings[mid]!.start < el.start) lo = mid + 1;
    else hi = mid;
  }
  return headings[lo - 1];
}

/** The heading that tells one link from the same one elsewhere: the one above a link whose own text does
 *  not say where it leads. A heading outside the menu, the header or the footer that holds the link is
 *  above it by chance: the same footer stands under the last heading of each page. */
function headingThatTells(doc: Doc, el: El, name: string, href: string): string | undefined {
  const above = headingAbove(doc, el);
  if (!above || !leansOnHeading(name, href, t(doc, above, Infinity))) return undefined;
  const zone = ancestors(el).find((a) => ["banner", "navigation", "contentinfo", "complementary"].includes(landmarkRole(doc, a) ?? ""));
  return zone && !ancestors(above).includes(zone) ? undefined : digest(t(doc, above, Infinity));
}

/** The headings of a page in document order, read once: a page of results has as many as it has links.
 *  Which are shown is said by one reading of the capture, and kept with it. */
const headingIndex = new WeakMap<Doc, { signals: Doc["signals"]; all: El[]; shown: El[] }>();
function headingsOf(doc: Doc): { all: El[]; shown: El[] } {
  const known = headingIndex.get(doc);
  if (known && known.signals === doc.signals) return known;
  const all = elementsByTag(doc, "h1", "h2", "h3", "h4", "h5", "h6").sort((a, b) => a.start - b.start);
  const read = { signals: doc.signals, all, shown: all.filter((x) => !isDisplayHidden(x, doc)) };
  headingIndex.set(doc, read);
  return read;
}

/** First source line matching `re`, or undefined. Used by the source-signal subjects, whose
 *  subject matter is an API call rather than an element. */
function lineOf(doc: Doc, re: RegExp): number | undefined {
  const m = re.exec(doc.source);
  return m ? doc.source.slice(0, m.index).split("\n").length : undefined;
}

/** Every source line matching `re` (global), capped so one minified bundle cannot flood a
 *  worklist. The cap is on ANCHORS, never on classes — see the module header. */
function linesOf(doc: Doc, re: RegExp, cap = 200): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  let m: RegExpExecArray | null;
  while ((m = g.exec(doc.source)) && out.length < cap) {
    const line = doc.source.slice(0, m.index).split("\n").length;
    out.push({ line, text: (doc.source.split("\n")[line - 1] ?? "").trim().slice(0, 120) });
    if (m.index === g.lastIndex) g.lastIndex++;
  }
  return out;
}

/** `linesOf`, restricted to CODE: in an HTML document, a match counts only inside a tag (an
 *  attribute) or inside a <script>/<style> element — never in the page's prose. Measured on the
 *  documentation site: a table cell quoting RGAA 4.10 (« chaque son déclenché
 *  automatiquement… ») was handed to 4.1–4.10 and 13.8 as « moving/auto-updating content », and
 *  13.7's own title as « a possible scripted flash mechanism ». A component file is code
 *  throughout, so it is searched whole. */
function codeLinesOf(doc: Doc, re: RegExp, cap = 200): { line: number; text: string }[] {
  if (doc.kind !== "html") return linesOf(doc, re, cap);
  const blocks = doc.elements.filter((e) => e.tag === "script" || e.tag === "style").map((e) => [e.start, e.end] as const);
  const out: { line: number; text: string }[] = [];
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  const lines = doc.source.split("\n");
  let m: RegExpExecArray | null;
  while ((m = g.exec(doc.source)) && out.length < cap) {
    const at = m.index;
    const inBlock = blocks.some(([s, e]) => at >= s && at <= e);
    const inTag = doc.source.lastIndexOf("<", at) > doc.source.lastIndexOf(">", at - 1);
    if (inBlock || inTag) {
      const line = doc.source.slice(0, at).split("\n").length;
      out.push({ line, text: (lines[line - 1] ?? "").trim().slice(0, 120) });
    }
    if (m.index === g.lastIndex) g.lastIndex++;
  }
  return out;
}

// Key/value display patterns (RGAA 8.9 div-presented fields / 9.3 <dl> semantics).
const LABEL_LIKE = /(^|[-_ ])(field-label|field-key|label|key|term)([-_ ]|$)/i;
const VALUE_LIKE = /(^|[-_ ])(field-value|field-data|value|data)([-_ ]|$)/i;
function keyValuePairs(doc: Doc): { key: El; label: string; value: string }[] {
  const out: { key: El; label: string; value: string }[] = [];
  for (const el of doc.elements) {
    const isDt = el.tag === "dt";
    const isLabelDiv = el.tag !== "label" && el.tag !== "dt" && LABEL_LIKE.test(attr(el, "class") ?? "");
    if (!isDt && !isLabelDiv) continue;
    const parent = el.parent;
    if (!parent) continue;
    const sibs = parent.children.filter((c): c is El => c.type === "element");
    const next = sibs[sibs.indexOf(el) + 1];
    if (!next) continue;
    const paired = isDt ? next.tag === "dd" : VALUE_LIKE.test(attr(next, "class") ?? "");
    if (!paired) continue;
    out.push({ key: el, label: t(doc, el, 40), value: t(doc, next, 40) });
  }
  return out;
}

// The RGAA's own closed lists (glossary « Présentation de l'information »), kept here only to
// SURFACE candidates for a reader; the verdict comes from src/rules/presentation.ts, which
// applies the conditional parts (width/height, size, the <u> caveat) that this does not.
const PRESENTATIONAL_MARKUP_TAGS = new Set(["basefont", "big", "blink", "center", "font", "marquee", "s", "strike", "tt"]);
const PRESENTATIONAL_MARKUP_ATTRS = new Set([
  "align",
  "alink",
  "background",
  "bgcolor",
  "border",
  "cellpadding",
  "cellspacing",
  "char",
  "charoff",
  "clear",
  "compact",
  "color",
  "frameborder",
  "hspace",
  "link",
  "marginheight",
  "marginwidth",
  "text",
  "valign",
  "vlink",
  "vspace",
]);

// « Document bureautique en téléchargement » — every office and publication format, not just the
// three the first version knew. An .odt programme or a .pptx deck is exactly the document 13.3
// asks about, and missing its extension published « nothing to download » over it. Kept in step
// with the formats the pack's own download-link rule recognises (scripts/build-pack-rgaa.mjs),
// minus archives and media, which are not office documents.
const DOWNLOAD_HREF = /\.(pdf|docx?|dotx?|xlsx?|xlsm|pptx?|ppsx?|odt|ods|odp|odg|rtf|csv|epub)(?:[?#]|$)/i;
const STATUS_CLASS = /(error|status|message|alert|notif|toast|feedback|live)/i;
// Emoji, emoticons and the classic kaomoji — the « émoticône » of RGAA 13.5.
const CRYPTIC = /\p{Extended_Pictographic}|(?:^|\s)[:;=][-']?[)(DPp/\\|]|¯\\_\(ツ\)_\/¯|\(╯°□°\)╯/u;
const TEMPORAL_MEDIA_HOST =
  /(youtube|youtu\.be|vimeo|dailymotion|soundcloud|spotify|twitch|wistia|brightcove|jwplayer|videopress|podcast|player|vid[eé]o|audio|baladodiffusion|\.(?:mp4|webm|ogv|ogg|mov|m4v|mp3|wav|m4a|m3u8))/i;
const TEMPORAL_MEDIA_VALUE = /(?:^|[/.?=&_-])(?:audio|video|player|podcast|mp[34]|webm|ogg|ogv|wav|m4a|mov|avi|mpeg)(?:$|[/.?=&_-])/i;
const ROUTER_IMPORT =
  /['"](?:react-router(?:-dom)?|next\/(?:router|navigation)|vue-router|@remix-run\/[\w-]+|@tanstack\/[\w-]*router|@sveltejs\/kit|\$app\/(?:navigation|stores))['"]/;

// Words that MIGHT signal a passage in another language on a French-language interface. A
// lead for the agent, never a finding: the decision protocol exempts proper nouns, technical
// terms and borrowings in common use, and half of these are all three.
//
// The English function words are the ones French never spells the same way, so they are what a
// passage in English is made of — « Do Not Track » carries none of the interface words below and
// was never shown (#129). `do`, `not`, `of`, `to`… cannot be French words, and the subjects
// that read this now read rendered text only, so code no longer feeds them.
//
// Letter-aware boundaries, not `\b`: JavaScript's `\b` knows only ASCII, so « Isère » read as
// the English word « is » followed by something else.
const FOREIGN_LEXICON =
  /(?<![\p{L}\p{N}_'’-])(?:the|and|with|your|you|our|we|this|that|these|those|from|for|of|to|is|are|was|were|will|would|should|can't|don't|do|does|not|here|there|what|which|who|how|why|when|about|please|download|settings|welcome|dashboard|overview|read more|learn more|sign in|sign up|log in|get started|coming soon|powered by)(?![\p{L}\p{N}_'’-])/iu;

// ENGLISH TERMS WITH NO FUNCTION WORD IN THEM — the recall gap of `FOREIGN_LEXICON` (#183).
//
// A field run had nothing to show RGAA 8.7 on a French page whose copy said « deep linking »:
// two English words, neither of them a function word or an interface label, so the lexicon
// above never matched and the criterion was ruled on an empty set. Two leads close that gap,
// both deliberately narrow:
//
//   • a short list of English product and web phrases that French copy borrows verbatim and
//     that are not French words (« feedback », « workflow », « call to action »…);
//   • a two-word English compound ending in -ing (« deep linking », « load balancing »), with
//     the -ing borrowings the French dictionary has adopted (« parking », « marketing »…) and the
//     French determiners in front of them (« le », « du »…) ruled out.
//
// Still a LEAD, never a finding: RGAA 8.7 exempts a borrowing « d'usage courant dont la
// prononciation ne provoque pas d'incompréhension », and only a reader can tell. The note says so.
const ENGLISH_TERMS =
  /(?<![\p{L}\p{N}_'’-])(?:feedbacks?|workflows?|roadmaps?|use cases?|user experience|user interface|best practices?|dark mode|light mode|design system|call to action|landing pages?|onboarding|offboarding|self-service|back[- ]office|release notes|pull requests?|merge requests?|privacy policy|cookie policy|terms of (?:use|service)|home ?page|site ?map|skip to (?:main )?content|back to top|contact us|about us|follow us|sign out|log out|checkout|look and feel|user-friendly|wishlist|early access|show more|see more|view all|load more)(?![\p{L}\p{N}_'’-])/iu;
const ING_COMPOUND = /(?<![\p{L}\p{N}_'’-])([a-z]{3,})[ -]([a-z]{3,}ing)(?![\p{L}\p{N}_'’-])/giu;
/** -ing words the French dictionary has adopted, and so no lead on their own. */
const FRENCH_ING = new Set(
  "parking camping marketing shopping meeting planning briefing debriefing casting coaching jogging lifting piercing pressing smoking sponsoring standing timing training zapping brushing footing building dancing karting leasing lobbying mailing listing holding branding ranking rafting surfing bowling catering consulting crowdfunding dumping forcing merchandising monitoring networking outsourcing phishing pudding living doping dressing feeling happening jumping peeling reporting scouting shampooing sitting skating sterling string swing thing travelling trekking yachting streaming coworking cocooning packaging benchmarking recycling ring king".split(
    " ",
  ),
);
/** French words that can stand right before a borrowed -ing word (« le parking », « du coaching »). */
const FRENCH_LEAD = new Set(
  "le la les l du de des un une en et ou au aux son sa ses ce cet cette ces mon ma mes ton ta tes notre nos votre vos leur leurs pour par sur sous dans avec sans vers chez entre bon grand petit gros nouveau faire fait".split(
    " ",
  ),
);
/** The English terms a text run carries that `FOREIGN_LEXICON` cannot see, deduplicated. */
export function englishTermsIn(text: string): string[] {
  const out = new Set<string>();
  const listed = text.match(new RegExp(ENGLISH_TERMS.source, "giu"));
  for (const m of listed ?? []) out.add(m.toLowerCase());
  for (const m of text.matchAll(ING_COMPOUND)) {
    const lead = (m[1] ?? "").toLowerCase();
    const ing = (m[2] ?? "").toLowerCase();
    if (FRENCH_LEAD.has(lead) || FRENCH_ING.has(ing) || FRENCH_ING.has(lead)) continue;
    out.add(`${lead} ${ing}`);
  }
  return [...out];
}

/** The language an element declares itself, `undefined` when it carries no indication at all. */
const ownLang = (e: El): string | undefined => attr(e, "lang") ?? attr(e, "xml:lang");
const primaryLang = (code: string | undefined): string => (code ?? "").trim().toLowerCase().split("-")[0] ?? "";
/** The element that decides the language `e` is read in: itself or its nearest parent that declares one. */
const langSource = (e: El): El | undefined => [e, ...ancestors(e)].find((a) => ownLang(a) !== undefined);
function effectiveLang(e: El): string {
  const from = langSource(e);
  return from ? `effective language "${ownLang(from)}" (from <${from.tag}>)` : "no effective language in this file";
}
/** Would English here be a change of language that nothing indicates? Not in a page or a passage
 *  already declared English, nor in one marked as another language than the page's: that one is
 *  listed with its own code. A `lang` that only repeats the page's, or an empty one, marks nothing. */
function englishUnmarked(e: El): boolean {
  const from = langSource(e);
  const lang = primaryLang(from && ownLang(from));
  if (lang === "en") return false;
  const root = ancestors(e).find((a) => a.tag === "html");
  return !from || from.tag === "html" || lang === "" || lang === primaryLang(root && ownLang(root));
}
/** Code is in no human language. */
const inCode = (e: El): boolean => [e, ...ancestors(e)].some((a) => a.tag === "code" || a.tag === "kbd");

const CONTROL_TAGS = ["input", "select", "textarea"] as const;
// The rest of the glossary's « champ de saisie de formulaire »: the native output elements it
// names, and the ARIA roles that stand in for a field. A form built of ARIA widgets is still a
// form, and a criterion about its labels is not « non applicable » because none is an <input>.
const FIELD_TAGS = new Set(["datalist", "output", "progress", "meter"]);
const FIELD_ROLES = new Set(["textbox", "searchbox", "combobox", "listbox", "checkbox", "radio", "switch", "slider", "spinbutton", "progressbar", "option"]);
const roleOf = (e: El): string => (attr(e, "role") ?? "").trim().toLowerCase().split(/\s+/)[0] ?? "";
/** A form field in the RGAA glossary's sense, native or not. */
function isFormField(e: El): boolean {
  if ((CONTROL_TAGS as readonly string[]).includes(e.tag) || FIELD_TAGS.has(e.tag) || FIELD_ROLES.has(roleOf(e))) return true;
  const editable = attr(e, "contenteditable");
  return editable !== undefined && editable.trim().toLowerCase() !== "false";
}
const COMMAND_ROLES = new Set(["menuitem", "menuitemcheckbox", "menuitemradio", "tab"]);
/** What the user operates and reads by its name: a button, a disclosure, a menu item, a tab. */
const isCommand = (e: El): boolean => isButton(e) || e.tag === "summary" || COMMAND_ROLES.has(roleOf(e));
const inCommand = (e: El): boolean => [e, ...ancestors(e)].some(isCommand);
// A text run that READS as a list: two or more lines opening on a bullet or a numeral. RGAA
// 9.3.1 asks about « les informations regroupées visuellement sous forme de liste », and the
// list that fails it is precisely the one with no <ul> — drawn with « • » and <br>, or with one
// paragraph per item.
const BULLET_LINE = /^\s*(?:[•·▪◦‣●○■□➢➤►–—*-]|\d{1,2}[.)])\s+\S/;
function looksLikeList(e: El): boolean {
  if (["ul", "ol", "dl", "li", "script", "style", "pre", "code"].includes(e.tag)) return false;
  if (ancestors(e).some((a) => a.tag === "li" || a.tag === "pre")) return false;
  // Items split by <br> inside one element.
  let lines = 0;
  let run = "";
  const flush = () => {
    if (BULLET_LINE.test(run)) lines++;
    run = "";
  };
  for (const c of e.children) {
    if (c.type === "text") run += c.data;
    else if (c.type === "element" && c.tag === "br") flush();
    else if (c.type === "element") run += textContent(c);
  }
  flush();
  return lines >= 2;
}
/** Consecutive sibling paragraphs/divs that each open on a bullet — one anchor per run. */
function bulletParagraphRuns(doc: Doc): El[] {
  const out: El[] = [];
  for (const parent of doc.elements) {
    if (["ul", "ol", "dl"].includes(parent.tag)) continue;
    let start: El | undefined;
    let count = 0;
    const kids = parent.children.filter((c): c is El => c.type === "element");
    for (const k of [...kids, undefined]) {
      const bullet = k !== undefined && (k.tag === "p" || k.tag === "div") && BULLET_LINE.test(textContent(k));
      if (bullet) {
        if (!count) start = k;
        count++;
      } else {
        if (count >= 2 && start) out.push(start);
        count = 0;
      }
    }
  }
  return out;
}
/** Links that follow one another with the same shape and nothing between them, in no list: « une série
 *  d'éléments se suivant visuellement les uns les autres […] par exemple un menu de navigation »
 *  (glossary, « Listes », note 3). Separated by words or commas, they belong to a sentence. */
function linkRuns(doc: Doc): El[][] {
  const out: El[][] = [];
  // How many links each element is or holds.
  const held = new Map<El, number>();
  for (const l of doc.elements) if (isLink(l) || rendersNativeLink(doc, l)) for (const a of [l, ...ancestors(l)]) held.set(a, (held.get(a) ?? 0) + 1);
  for (const parent of held.keys()) {
    if (["ul", "ol", "dl", "tr"].includes(parent.tag) || ["list", "menu", "menubar", "tablist", "row"].includes(roleOf(parent))) continue;
    const least = [parent, ...ancestors(parent)].some((a) => a.tag === "nav" || roleOf(a) === "navigation") ? 2 : 3;
    let run: El[] = [];
    const end = (): void => {
      if (run.length >= least) out.push(run);
      run = [];
    };
    for (const c of parent.children) {
      if (c.type === "text") {
        if (/[^\s|·•/>–—-]/u.test(c.data)) end();
        continue;
      }
      if (c.tag === "br") continue;
      const alike = run[0] === undefined || (run[0].tag === c.tag && roleOf(run[0]) === roleOf(c));
      if (!alike) end();
      if (held.get(c) !== 1 || SHOWS_MORE_THAN_A_LINK.has(c.tag)) end();
      else run.push(c);
    }
    end();
  }
  return out;
}
const SHOWS_MORE_THAN_A_LINK = new Set(["ul", "ol", "dl", "table", "form"]);
// A site map, by its address or its name (`navMechanisms` reads links to it with the same words).
const SITEMAP_ADDRESS = /plan[-_]du[-_]site|sitemap|site[-_]map/i;
const SITEMAP_TEXT = /\bplan du site\b|\bsite ?map\b/i;
const INTERACTIVE_TAGS = ["a", "button", "input", "select", "textarea", "summary", "details", "label"];

/** An object/embed is ambiguous until its declared type or resource says what it carries.
 * Unknown plug-in content stays in BOTH multimedia populations: narrowing uncertainty to one
 * side can hide the exact temporal/non-temporal player the criterion was meant to inspect. */
function embeddedMediaKind(el: El): "temporal" | "non-temporal" | "unknown" {
  const type = (attr(el, "type") ?? "").toLowerCase();
  const resource = `${attr(el, "src") ?? ""} ${attr(el, "data") ?? ""}`.toLowerCase();
  if (/^(?:audio|video)\//.test(type) || TEMPORAL_MEDIA_VALUE.test(`${type} ${resource}`)) return "temporal";
  if (/^image\//.test(type) || /\.(?:svg|png|jpe?g|webp|avif)(?:[?#]|$)/i.test(resource)) return "non-temporal";
  return "unknown";
}

/** The text of the <label> that reaches this very field (src/name.ts), never the one of another
 *  element that shares its id. In a component, the raw text of the label is shown. */
function labelFor(doc: Doc, el: El, max = 40): string {
  if (doc.kind === "html") return labelElementText(el, doc).slice(0, max);
  const [label] = labelsOf(el, doc);
  return label ? t(doc, label, max) : "";
}

/** What a field is called, whatever calls it so. */
const fieldName = (d: Doc, e: El): string => labelFor(d, e, Infinity) || collapsed(accessibleName(e, d)) || (attr(e, "placeholder") ?? "").trim();

function fieldGroupsOf(d: Doc): Harvested[] {
  // Each field and each group goes to the nearest group around it.
  const held = new Map<El, El[]>();
  const put = (e: El): void => {
    const group = ancestors(e).find(groupsFields);
    if (!group) return;
    const known = held.get(group);
    if (known) known.push(e);
    else {
      held.set(group, [e]);
      put(group);
    }
  };
  const isChoice = (e: El): boolean => e.tag === "datalist" || roleOf(e) === "option"; // of a field, and no field of its own
  for (const e of d.elements) if (isFormField(e) && !isChoice(e) && (attr(e, "type") ?? "").trim().toLowerCase() !== "hidden") put(e);
  const legendOf = (g: El): El | undefined => (g.tag === "fieldset" ? g.children.find((c): c is El => c.type === "element" && c.tag === "legend") : undefined);
  const nameOf = (g: El): string => collapsed(nameInRole(g, d, "group"));
  const textOf = (legend: El | undefined): string => (legend ? collapsed(accessibleName(legend, d)) : "");
  return [...held].map(([g, members]) => {
    const legend = legendOf(g);
    const [text, name] = [textOf(legend), nameOf(g)];
    const by = ["aria-labelledby", "aria-label", "title"].find((a) => (attr(g, a) ?? "").trim() !== "");
    const labels = members
      .sort((a, b) => a.start - b.start)
      .map((m) =>
        groupsFields(m)
          ? `the group "${textOf(legendOf(m)) || nameOf(m)}"`
          : `${m.tag === "input" ? (attr(m, "type") ?? "text").toLowerCase() : roleOf(m) || m.tag} "${fieldName(d, m)}"`,
      );
    return h(
      d,
      g,
      `<${g.tag}${roleOf(g) ? ` role="${roleOf(g)}"` : ""}>${legend ? ` legend=${quoted(text, 200)}` : g.tag === "fieldset" ? " NO legend" : ""}${by ? ` name=${quoted(name, 200)} (from ${by})` : legend ? "" : " NO name"} groups: ${firstOf(
        labels.map((l) => (l.length > 80 ? `${l.slice(0, 80)}…` : l)),
        12,
      )} — does it say what these fields have in common?`,
      `group|${g.tag}|${roleOf(g)}|${legend ? "legend" : ""}|${text}|${by ?? ""}|${name}|${digest(labels.join("|"))}`,
      [...(legend ? ["legend"] : [])],
    );
  });
}

/** What the judge must know of a field's label beyond its attributes: the name the browser gave
 *  it, which association fails, and where the tree contradicts the markup. "" when there is
 *  nothing of the kind to say. `finding` is what makes the field a case of its own. */
function labelEvidence(doc: Doc, el: El): { note: string; finding: string } {
  const name = browserNameOf(el, doc);
  // Widgets take their name from their content as well: only the fields a <label> can name are compared.
  const failure = isLabelledField(el) ? labelFailure(el, doc) : undefined;
  const said: Record<LabelFailure["kind"], (f: LabelFailure & { id?: string; owner?: string }) => string> = {
    "duplicate-id": (f) => `the <label for="${f.id}"> "${f.label}" goes to the first holder of that id (<${f.owner}>), not to this field`,
    "silent-label": (f) => `the associated <label> is ${f.label ? `hidden from assistive technology ("${f.label}")` : "empty"}`,
    "label-elsewhere": (f) =>
      `the <label> around this field ("${f.label}") is not its label: ${f.id ? `it has for="${f.id}"` : `it goes to ${f.owner ? `the first field it contains (<${f.owner}>)` : "no field"}`}`,
    "dangling-for": (f) => `the <label> beside it ("${f.label}") has for="${f.id}", the id of no element`,
  };
  const contradiction = isLabelledField(el) ? labelDisagreement(el, doc) : undefined;
  const finding = [
    failure ? said[failure.kind](failure) : "",
    contradiction === "absent" ? "MARKUP AND TREE DISAGREE: the markup labels this field and the browser exposes no name" : "",
    contradiction === "unexpected" ? "MARKUP AND TREE DISAGREE: the browser exposes a name that no label explains" : "",
  ]
    .filter(Boolean)
    .join("; ");
  return { note: `${name === undefined ? "" : ` browser-name="${name.slice(0, 80)}"`}${finding ? ` — ${finding}` : ""}`, finding };
}

const BUTTON_OWNER: Record<ButtonFunction, string> = {
  submit: "submits its form: RGAA 11.9",
  reset: "resets its form: RGAA 11.9",
  "form-script": "in a form, but it neither submits nor resets it, a script drives it: RGAA 7.1 rather than 11.9",
  script: "outside any form: RGAA 7.1 rather than 11.9",
};
/** A button, what activates it (src/buttons.ts), and the name assistive technology computes. */
function buttonAnchor(d: Doc, e: El): Harvested {
  const label = e.tag === "input" ? (attr(e, "value") ?? attr(e, "alt") ?? "") : t(d, e, 60);
  const name = accessibleName(e, d).slice(0, 80);
  const fn = buttonFunction(e, d);
  const states = ["aria-expanded", "aria-haspopup", "aria-pressed", "aria-controls"]
    .filter((a) => attr(e, a) !== undefined)
    .map((a) => ` ${a}="${attr(e, a)}"`);
  return h(
    d,
    e,
    `<${e.tag}${attr(e, "type") ? ` type="${attr(e, "type")}"` : ""}${e.tag === "button" || e.tag === "input" ? "" : ' role="button"'}> label="${label}" aria-label="${attr(e, "aria-label") ?? ""}" aria-labelledby="${attr(e, "aria-labelledby") ?? ""}" title="${attr(e, "title") ?? ""}" accessible-name="${name}"${states.join("")} (${BUTTON_OWNER[fn]})`,
    // The owner and the computed name are part of the identity: « OK » in a form and « OK » on a
    // menu are two questions, and so are two buttons named by two different aria-labelledby.
    // Whole, not as the note shows them, and the title with them: 11.9.1 and 11.9.2 read it too.
    `button|${e.tag}|${fn}|${e.tag === "input" ? label : t(d, e, Infinity)}|${attr(e, "aria-label") ?? ""}|${attr(e, "title") ?? ""}|${accessibleName(e, d)}${states.join("")}`,
  );
}

/** The text `aria-labelledby` points at, when every id it names is in this document — else
 *  undefined (a dynamic reference, or one resolved in another file: nothing is claimed). */
function labelledByText(doc: Doc, el: El): string | undefined {
  return referredText(doc, el, "aria-labelledby", 60)?.slice(0, 80);
}
function referredText(doc: Doc, el: El, relation: string, max = Infinity): string | undefined {
  const ids = (attr(el, relation) ?? "").trim();
  if (ids === "" || ids.startsWith("{")) return undefined;
  const parts = ids.split(/\s+/).map((id) => doc.byId.get(id));
  if (parts.some((p) => p === undefined)) return undefined;
  return parts.map((p) => rt(doc, p!, max)).join(" ");
}

/** The options of a list, each group with its own: what 11.8 asks about. */
function optionsOf(doc: Doc, select: El): string {
  const runs: { group?: string; options: string[] }[] = [];
  const walk = (el: El, group?: string): void => {
    for (const c of el.children) {
      if (c.type !== "element") continue;
      if (c.tag === "optgroup") {
        runs.push({ group: attr(c, "label") ?? "no label", options: [] });
        walk(c, attr(c, "label") ?? "no label");
      } else if (c.tag === "option") {
        if (!runs.length || runs.at(-1)!.group !== group) runs.push({ ...(group !== undefined ? { group } : {}), options: [] });
        runs.at(-1)!.options.push(attr(c, "label") ?? t(doc, c, Infinity));
      } else walk(c, group);
    }
  };
  walk(select);
  return runs.map((r) => `${r.group !== undefined ? `[${r.group}] ` : ""}${r.options.join(", ")}`).join("; ");
}

/** What a player plays: its own address, or the one of the first source it is given. */
const mediaSource = (el: El): string | undefined =>
  attr(el, "src") ??
  attr(el, "data") ??
  descendants(el).reduce<El | undefined>((first, c) => (c.tag === "source" && !(first && first.start < c.start) ? c : first), undefined)?.attribs.src;

/** `<label>` as a MARKUP TOKEN on the labelled control.
 *
 *  A `<label for=…>` is a different element from the field it names, so the field's own
 *  attributes never mention it — and RGAA 11.2.1 is written about exactly that element. This
 *  is the one place a token has to be attributed across a relationship rather than read off
 *  the element, so it is stated here rather than smuggled into the generic `markupOf`. */
function labelElementTokens(doc: Doc, el: El): string[] {
  return speakingLabelsOf(el, doc).length ? ["label"] : [];
}

/** The page a snapshot document belongs to (`.ultra11y/pages/<id>/dom.html`), else undefined
 *  for a source file. Carried on the evidence so a class can say WHERE it appears. */
export function pageOfDoc(file: string): string | undefined {
  const m = /(?:^|\/)\.ultra11y\/pages\/([^/]+)\//.exec(file.replace(/\\/g, "/"));
  return m ? m[1] : undefined;
}

export const isSnapshotFile = (file: string): boolean => pageOfDoc(file) !== undefined;

/** The `<meta name="viewport">` of a document, with what it says about zoom. */
function viewportMeta(d: Doc): Harvested[] {
  return elementsByTag(d, "meta")
    .filter((m) => (attr(m, "name") ?? "").toLowerCase() === "viewport")
    .map((m) => {
      const content = attr(m, "content") ?? "";
      const blocks = /user-scalable\s*=\s*(?:no|0)\b|maximum-scale\s*=\s*(?:1(?:\.0+)?|0?\.\d+)\b/i.test(content);
      return h(d, m, `<meta name="viewport" content="${content}">${blocks ? " — RESTRICTS zoom" : ""}`, `viewport|${content}`);
    });
}

/** Stylesheet evidence for a layout criterion: matching declarations in the source (inline
 *  `<style>`, a component's CSS, inline `style` attributes) and in the captured rules. */
function cssEvidence(
  docs: Doc[],
  d: Doc,
  re: RegExp,
  captured: (r: { selector: string; decls: Record<string, string> }) => boolean,
  kind: string,
): Harvested[] {
  return [
    ...linesOf(d, re, 60).map((l) => hAt(d, l.line, "css", `${kind}-relevant declaration: ${l.text}`, `${kind}decl|${l.text}`)),
    ...pageRules(docs, d)
      .filter(captured)
      .slice(0, 40)
      .map((r) => hAt(d, 1, `css:${r.selector}`, `captured rule: ${r.selector.slice(0, 60)} { ${declsText(r.decls)} }${r.where}`, `${kind}css|${r.selector}`)),
  ];
}

const SENSORY =
  /(?<![\p{L}-])(?:ci-dessus|ci-dessous|à droite|a droite|à gauche|a gauche|bouton (?:vert|rouge|bleu)|en rouge|en vert|le carré|la case de droite|above|below|to the right|to the left|green button|red button|round button)(?![\p{L}-])/iu;

const INSTRUCTION =
  /\b(?:cliquez|cliquer|sélectionnez|selectionnez|utilisez|appuyez|touchez|consultez|reportez-vous|remplissez|choisissez|ci-après|ci-contre|ci-dessus|ci-dessous|à droite|à gauche|en haut|en bas|click|select|press|tap|use the|see the|fill in|choose)\b/i;

/** What the RENDERED tier measured for one success criterion on a captured page: the live
 *  probe (ran, how many issues, or why it was skipped), the offline rendered rules that ran,
 *  and axe-core's verdict for that criterion. A measurement that found nothing is exactly what
 *  a conformity is ruled on — and it used to be the one thing never shown. */
/** One reflow component the 320px probe named on a page: a widening box, a text block or a
 *  control laid out beyond the viewport. Keyed by selector AND markup, so the same footer logo
 *  on twelve pages is one component and two different `div.col` are two. */
type ReflowItem = { kind: "box" | "text" | "control"; selector: string; html: string; detail: string };
const reflowItems = (r: NonNullable<NonNullable<Doc["signals"]>["probes"]>["reflow"]): ReflowItem[] =>
  r?.horizontalScroll
    ? [
        ...(r.widening ?? []).map((w) => ({ kind: "box" as const, ...w })),
        ...(r.clipped?.text ?? []).map((w) => ({ kind: "text" as const, ...w })),
        ...(r.clipped?.controls ?? []).map((w) => ({ kind: "control" as const, ...w })),
      ].filter((w) => w.selector)
    : [];
const reflowKey = (w: ReflowItem): string => `${w.kind}|${w.selector}|${w.html}`;

/** THE SAME COMPONENT ON EVERY PAGE IS ONE FINDING, NOT TWELVE (#184). A shared footer whose
 *  logo overhangs the 320px viewport by 8px was handed to the adjudicator once per page, and
 *  read as twelve losses of content. Each component met on two pages or more is stated ONCE,
 *  with the pages it was measured on; the page lines then point at it instead of repeating it. */
function reflowShared(docs: Doc[]): { shared: Map<string, { item: ReflowItem; pages: string[]; doc: Doc }> } {
  const seen = new Map<string, { item: ReflowItem; pages: string[]; doc: Doc }>();
  for (const d of docs) {
    const page = pageOfDoc(d.file);
    const probes = d.signals?.probes;
    if (page === undefined || !probes?.probed?.includes("1.4.10")) continue;
    for (const w of reflowItems(probes.reflow)) {
      const k = reflowKey(w);
      const at = seen.get(k) ?? seen.set(k, { item: w, pages: [], doc: d }).get(k)!;
      if (!at.pages.includes(page)) at.pages.push(page);
    }
  }
  return { shared: new Map([...seen].filter(([, v]) => v.pages.length > 1)) };
}

/** The 1.4.10 measure of one page, as the brief states it: the scroll, the boxes that cause it,
 *  and — the half that decides whether content is lost — the text and controls beyond the
 *  viewport. A component shared with other pages is named by reference, not restated. */
function reflowNote(reflow: ReflowMeasure | undefined, shared: Map<string, unknown>): string {
  if (!reflow) return "";
  const upright = reflow.vertical === 0 ? " vertical text: none;" : "";
  if (!reflow.horizontalScroll) return ` horizontal scroll at 320px: no;${upright}`;
  const name = (w: ReflowItem) => (shared.has(reflowKey(w)) ? `${w.selector} [shared component]` : w.selector);
  const items = reflowItems(reflow);
  const wide = items.filter((w) => w.kind === "box").map(name);
  let note = ` horizontal scroll at 320px: YES${wide.length ? ` (widened by ${wide.join(", ")})` : ""};`;
  const c = reflow.clipped;
  if (c && typeof c.textCount === "number") {
    // A capped walk never concludes « nothing clipped »: it measured part of the page only.
    const incomplete = c.capped
      ? ` (INCOMPLETE measure: the text walk stopped after ${c.textNodesWalked ?? "its cap of"} text nodes, so these counts are a lower bound and the rest of the page was not measured)`
      : "";
    if (!c.textCount && !c.controlCount && !c.capped)
      note += " content beyond the viewport: NONE — no text and no control lies past the right edge, only boxes overflow;";
    else if (!c.textCount && !c.controlCount)
      note += ` content beyond the viewport: none found in the part measured${incomplete} — not established that only boxes overflow;`;
    else {
      const list = (kind: ReflowItem["kind"]) =>
        items
          .filter((w) => w.kind === kind)
          .map((w) => `${name(w)} (${w.detail.slice(0, 90)})`)
          .join("; ");
      note += ` content beyond the viewport: ${c.textCount} text block(s)${c.textCount ? ` — ${list("text")}` : ""}, ${c.controlCount} control(s)/replaced element(s)${c.controlCount ? ` — ${list("control")}` : ""}${incomplete};`;
    }
  }
  return note + upright;
}

/** How the text was enlarged, and what each way took away: one that takes nothing is enough. */
function zoomNote(zoom: ZoomMeasure | undefined): string {
  if (!zoom) return "";
  const { text, page } = zoom;
  const kept = text.fixed ? `, ${text.fixed} text(s) in px not enlarged` : "";
  return ` text zoom 200% (root font size): ${text.lost} loss(es)${kept};${page ? ` page zoom 200% (${page.width}×${page.height}px window): ${page.lost} loss(es);` : ""}`;
}

function measured(sc: string): Subject {
  return (docs) => {
    const { shared } = sc === "1.4.10" ? reflowShared(docs) : { shared: new Map() };
    const sharedLines: Harvested[] = [...shared.values()].map(({ item, pages, doc }) =>
      hAt(
        doc,
        1,
        `probe:${sc}`,
        `shared component measured by the 320px reflow probe on ${pages.length} pages (${pages.join(", ")}): ${item.kind === "box" ? "widening box" : item.kind === "text" ? "text beyond the viewport" : "control/replaced element beyond the viewport"} ${item.selector} — ${item.detail.slice(0, 120)} — ONE component, to be judged once, not once per page`,
        `reflowshared|${reflowKey(item)}`,
      ),
    );
    return [...sharedLines, ...measuredPerPage(sc, docs, shared)];
  };
}

function measuredPerPage(sc: string, docs: Doc[], shared: Map<string, unknown>): Harvested[] {
  return docs.flatMap((d) => {
    const page = pageOfDoc(d.file);
    const s = d.signals;
    if (page === undefined || !s) return [];
    const out: Harvested[] = [];
    const probes = s.probes;
    const issues = PROBE_KEYS[sc]?.flatMap((k) => ((probes as Record<string, unknown> | undefined)?.[k] as { detail: string }[] | undefined) ?? []) ?? [];
    // What it found stands even where a newer kind of hit kept it from claiming the criterion.
    if (probes && (probes.probed?.includes(sc) || issues.length)) {
      // The cause, when the probe named one: « YES » alone sent the reader bisecting the DOM.
      const scroll = sc === "1.4.10" && probes.reflow ? reflowNote(probes.reflow, shared) : sc === "1.4.4" ? zoomNote(probes.zoom) : "";
      out.push(
        hAt(
          d,
          1,
          `probe:${sc}`,
          `page="${page}" live probe for WCAG ${sc} RAN:${scroll} ${issues.length} issue(s)${issues.length ? ` — ${issues[0]!.detail.slice(0, 120)}` : ""}`,
          `probe|${sc}|${issues.length}|${scroll}`,
        ),
      );
    }
    for (const u of probes?.unsure ?? [])
      if (u.sc === sc)
        out.push(
          hAt(
            d,
            1,
            `probe:${sc}`,
            `page="${page}" TO BE JUDGED, the probe cannot: ${(u.msg ? resolveMessage({ message: u.detail, msg: u.msg }, "en") : u.detail).slice(0, 220)}`,
            `probeunsure|${sc}|${u.selector}`,
          ),
        );
    for (const sk of probes?.skipped ?? [])
      if (sk.sc === sc)
        out.push(
          hAt(
            d,
            1,
            `probe:${sc}`,
            `page="${page}" live probe for WCAG ${sc} did NOT finish: ${sk.why.slice(0, 160)}`,
            `probeskip|${sc}|${sk.why.slice(0, 60)}`,
          ),
        );
    const ran = renderedRulesRan(s).filter((id) => renderedRulesFor(sc).includes(id));
    if (ran.length)
      out.push(
        hAt(d, 1, `rendered:${sc}`, `page="${page}" rendered rule(s) ${ran.join(", ")} ran on the captured styles`, `renderedran|${sc}|${ran.join(",")}`),
      );
    if (s.axe?.ran) {
      const hits = (s.axe.violations ?? []).filter((v) => AXE_WCAG[v.id] === sc);
      out.push(
        hAt(
          d,
          1,
          `axe:${sc}`,
          `page="${page}" axe-core ran: ${hits.length ? hits.map((v) => `${v.id} (${v.nodes?.length ?? 0} node(s))`).join(", ") : `no violation for WCAG ${sc}`}`,
          `axe|${sc}|${hits.map((v) => v.id).join(",")}`,
        ),
      );
    }
    return out;
  });
}

/** Which probe lists report on which success criterion (src/probes.ts). */
export const PROBE_KEYS: Record<string, string[]> = {
  "1.4.4": ["reflowZoom", "inputOverflowZoom"],
  "1.4.10": ["inputOverflowReflow", "reflowLost"],
  "1.4.12": ["textSpacing", "inputOverflowSpacing"],
  "1.4.13": ["hover"],
  "2.1.2": ["keyboardTrap"],
  "2.4.7": ["focusVisible"],
  "2.4.11": ["focusObscured"],
  "4.1.3": ["liveRegion"],
};
const MEASURED_SCS = ["1.3.4", "1.4.1", "1.4.3", "1.4.4", "1.4.10", "1.4.11", "1.4.12", "1.4.13", "2.1.2", "2.4.7", "2.4.11", "4.1.3"];

/** Where Tab goes although nothing shows the element, or assistive technology is not given it
 *  (#253): as the walk measured it in this state, or, on a capture without that measure, as the
 *  styles and the markup suggest it. The second is a question, never a proof of focus. */
function contradictoryStops(docs: Doc[], lacks: "visual" | "at"): Harvested[] {
  return docs.flatMap((d) => {
    const page = pageOfDoc(d.file);
    if (page === undefined) return [];
    const stops = d.signals?.probes?.tabStops;
    if (!stops)
      return d.elements
        .filter((e) => isTabStop(e) && exposureOf(e, d).tab === "yes" && exposureOf(e, d)[lacks] === "no")
        .map((e) =>
          h(
            d,
            e,
            `page="${page}" <${e.tag}> "${t(d, e, 40)}": the markup puts it in the tab order; the focus itself was NOT measured — does Tab reach it, and does it appear then?`,
            `stop|${lacks}|${selectorFor(e)}|${t(d, e, 40)}`,
          ),
        );
    return stops.flatMap((s, i) => {
      const seen =
        s.shown === "no"
          ? "nothing showed it while it had the focus"
          : s.shown === "unknown"
            ? "could not tell whether anything showed it while it had the focus"
            : s.scrolled
              ? `shown only because the browser scrolled ${s.scrolled}, a frame that offers no scrolling`
              : "";
      const muted = s.ariaHidden ? `assistive technology is not given it (aria-hidden="true" on ${s.ariaHidden})` : "";
      if (lacks === "visual" ? !seen : !muted) return [];
      const state = s.item && s.beside ? ` — it sits in ${s.item}, out of sight, while ${s.beside} is shown` : "";
      const note = `page="${page}" Tab stopped here (stop ${i + 1} of ${stops.length}) "${s.name}": ${[seen, muted].filter(Boolean).join("; ")}${state}`;
      return [hAt(d, 1, s.selector, note, `stop|${lacks}|${s.selector}|${s.shown}|${s.scrolled ?? ""}`)];
    });
  });
}

/** What the keyboard did with each dialog a journey opened (#255), told step by step in one line:
 *  the states are captured one by one, and no single one of them holds the answer. What was not
 *  tried is said too: nothing may be read into it. */
function replayedDialogs(docs: Doc[]): Harvested[] {
  const runs = new Map<string, { doc: Doc; seen: DialogObservation[] }>();
  for (const d of docs)
    for (const o of d.signals?.probes?.dialogs ?? []) {
      const k = `${o.journey}|${o.selector}`;
      (runs.get(k) ?? runs.set(k, { doc: d, seen: [] }).get(k)!).seen.push(o);
    }
  return [...runs.values()].map(({ doc, seen }) => {
    const steps = [...seen].sort((a, b) => a.step - b.step);
    const told = steps.map((o) => {
      const by = `${o.step}. "${o.by}"${o.pointer ? " (with the POINTER: the keyboard never reached it)" : ""}`;
      if (o.event === "open") return `${by}: still open, focus on ${o.focus}`;
      if (o.event === "closed")
        return `${by}: closed, focus ${o.kept === undefined ? `on ${o.focus} (what opened it is unknown or not shown any more)` : o.kept ? "back on what opened it" : `NOT back on what opened it: it was on ${o.from}, it is on ${o.focus}`}`;
      const walk = o.tab
        ? `; Tab: ${o.tab.forward.join(" → ")}; Shift+Tab: ${o.tab.backward.join(" → ")}; ${
            o.tab.why ? `walk NOT finished: ${o.tab.why}` : o.tab.left ? `${o.tab.left.key} leaves it for ${o.tab.left.to}` : "Tab goes round inside it"
          }`
        : "";
      return `${by}: opened, focus on ${o.focus} (${o.kept ? "inside" : "outside"})${walk}`;
    });
    const last = steps.at(-1)!;
    const kind = { native: "modal, showModal()", aria: 'modal, aria-modal="true"', no: "not declared modal" }[last.modal];
    const missing = steps.some((o) => o.event === "closed")
      ? ""
      : " | no captured step closes it: closing with the keyboard and the return of the focus are NOT measured";
    const note = `page="${pageOfDoc(doc.file) ?? ""}" ${last.name} (${kind}), journey "${last.journey}" | ${told.join(" | ")}${missing} | no RGAA test asks for Escape: another close control the keyboard reaches is enough, and focus held in an open modal dialog is not a trap`;
    const el = doc.elements.find((e) => isNamed(e, last.selector));
    const cls = `dialogrun|${last.journey}|${last.selector}|${steps.map((o) => `${o.event}${o.kept ?? ""}${o.tab?.left?.to ?? ""}`).join(",")}`;
    return el ? h(doc, el, note, cls) : hAt(doc, 1, last.selector, note, cls);
  });
}

/** What each action of a journey did to the page (#256), one line per control: a focus, a value and a
 *  button are the three things 7.4.1 tells apart, and no single state shows them together. */
function replayedContexts(docs: Doc[]): Harvested[] {
  const runs = new Map<string, { doc: Doc; seen: ContextObservation[] }>();
  for (const d of docs)
    for (const o of d.signals?.probes?.contexts ?? []) {
      // A control that only took the focus, and nothing came of it, is not worth a line of its own.
      const k = `${o.journey}|${o.selector}`;
      (runs.get(k) ?? runs.set(k, { doc: d, seen: [] }).get(k)!).seen.push(o);
    }
  return [...runs.values()].flatMap(({ doc, seen }) => {
    if (!seen.some((o) => isOperated(o) || changedSomething(o))) return [];
    const steps = [...seen].sort((a, b) => a.step - b.step);
    const last = steps.at(-1)!;
    const told = steps.map((o) => `${o.step}. ${o.action === "activation" || o.action === "focus" ? o.action : `${o.action}, "${o.by}"`}: ${outcome(o)}`);
    const warning = steps.find((o) => o.warning)?.warning;
    const asked = steps.every((o) => o.action === "activation") ? "" : warning ? ` | text near it: "${warning}"` : " | no text near it announces a change";
    const note = `page="${pageOfDoc(doc.file) ?? ""}" ${last.name}, journey "${last.journey}" | ${told.join(" | ")}${asked}`;
    const cls = `contextrun|${last.journey}|${last.selector}|${steps.map((o) => `${o.action}${imposedChange(o) ?? changedSomething(o)}`).join(",")}`;
    const el = doc.elements.find((e) => isNamed(e, last.selector));
    return [el ? h(doc, el, note, cls) : hAt(doc, 1, last.selector, note, cls)];
  });
}

/** What each action of a journey made the page say (#257), one line per message: the text, the region
 *  that holds it, the test it looks like. */
function replayedMessages(docs: Doc[]): Harvested[] {
  return docs.flatMap((d) =>
    (d.signals?.probes?.contexts ?? []).flatMap((o) =>
      (o.messages ?? []).map((m) => {
        const note = `page="${pageOfDoc(d.file) ?? ""}" journey "${o.journey}", ${o.step}. "${o.by}" → ${describeMessage(m)}${m.focused ? "" : `; focus on ${o.after.focus}`}`;
        const cls = `message|${o.journey}|${o.name}|${describeMessage(m)}`;
        const el = m.gone ? undefined : d.elements.find((e) => isNamed(e, m.selector));
        return el ? h(d, el, note, cls) : hAt(d, 1, m.selector, note, cls);
      }),
    ),
  );
}

/** What each form said once a journey made it refuse an entry (#262): one line per field refused, or
 *  mandatory and left empty; with `scenarios`, one per form of a page for what was run and what was not,
 *  and one per form nobody made fail there. The page is no part of the class: the form of two pages that
 *  answered the same is one question. */
function replayedErrors(docs: Doc[], describe: typeof describeField, scenarios: boolean): Harvested[] {
  const seen = docs.flatMap((d) => (d.signals?.probes?.contexts ?? []).flatMap((o) => (o.form ? [{ d, o, form: o.form }] : [])));
  const on = (d: Doc, selector: string, note: string, cls: string): Harvested => {
    const el = d.elements.find((e) => isNamed(e, selector));
    return el ? h(d, el, note, cls) : hAt(d, 1, selector, note, cls);
  };
  const out = seen.flatMap(({ d, o, form }) =>
    troubled(form).map((f) => {
      const said = describe(form, f);
      return on(d, f.selector, `page="${pageOfDoc(d.file) ?? ""}" journey "${o.journey}", ${o.step}. "${o.by}" → ${said}`, `formerror|${f.selector}|${said}`);
    }),
  );
  if (describe === describeField)
    for (const { d, o, form } of seen)
      for (const e of farErrors(form)) {
        const said = describeFar(form, e);
        out.push(on(d, e.selector, `page="${pageOfDoc(d.file) ?? ""}" journey "${o.journey}", ${o.step}. "${o.by}" → ${said}`, `farerror|${said}`));
      }
  if (!scenarios) return out;
  const { pages, of } = actedOn(docs);
  const onPage = byPage(
    pages,
    seen.map((x) => ({ ...x, auth: x.d.signals?.auth })),
  );
  for (const [here, s] of onPage.flatMap((p) => scenariosOf(p.seen.map((x) => x.form)).map((f) => [p, f] as const))) {
    const own = here.seen.filter((x) => x.form.selector === s.selector);
    const shown = [...own.map((x) => x.d).reverse(), ...docs].find((d) => pages.isAt(here.at, of(d))) ?? own.at(-1)!.d;
    const loose = [...new Set(own.flatMap((x) => unnamed(x.form)))];
    const failure = own.some((x) => isServiceFailure(x.form)) ? "; a failure of the service is no error of entry" : "";
    const note = `form ${s.selector}, error scenarios ${describeScenarios(s, "en")}${loose.length ? `; text that names NO field: ${loose.map((t) => `"${t}"`).join(", ")}` : ""}${failure}`;
    out.push(on(shown, s.selector, note, `formscenarios|${note}`));
  }
  for (const d of docs) {
    if (pageOfDoc(d.file) === undefined) continue;
    const at = of(d);
    // A capture that does not give its address speaks for itself at least.
    const here = at.url ? onPage.filter((p) => pages.isAt(p.at, at)).flatMap((p) => p.seen) : seen.filter((x) => x.d === d);
    for (const form of formsToFail(d.elements))
      if (!here.some((x) => errorEvents(x.form).length && isNamed(form, x.form.selector)))
        out.push(
          h(
            d,
            form,
            here.some((x) => farErrors(x.form).length && isNamed(form, x.form.selector))
              ? "NO error was provoked in this form but those shown as a field was left, which name none: what it says after the validation is unknown"
              : "NO error was ever provoked in this form: what it says after the validation is unknown",
            `formuntried|${selectorFor(form)}`,
          ),
        );
  }
  return out;
}

/** Where an action left the user. */
function outcome(o: ContextObservation): string {
  const path = (url: string): string => (/^[a-z]+:\/\/[^/]+(\/.*)?$/i.exec(url)?.[1] ?? url).slice(0, 80);
  const another = isAnotherPage(o);
  const parts = [
    ...(another ? [`ANOTHER PAGE, "${o.before.title}" (${path(o.before.url)}) → "${o.after.title}" (${path(o.after.url)})`] : []),
    ...(o.opened !== undefined ? [`a WINDOW opens (${path(o.opened)})`] : []),
    ...(o.moved ? [`a script moves the FOCUS to ${o.after.focus}`] : []),
    ...(o.dialog ? [`${o.dialog} opens`] : []),
    ...(o.content && !another ? [`text updated in place in ${o.content}`] : []),
    ...(!another && o.before.url !== o.after.url ? [`same page, address now ${path(o.after.url)}`] : []),
  ];
  return parts.join(", ") || "nothing changes";
}

/** The fields no journey of these captures exercised, where a script may listen to them: what a
 *  change of their value does is unknown, and silence about it is not a conformity. */
function untriedFields(docs: Doc[]): Harvested[] {
  const tried = docs.flatMap((d) => (d.signals?.probes?.contexts ?? []).filter(isOperated).map((o) => o.selector));
  return docs.flatMap((d) => {
    const page = pageOfDoc(d.file);
    if (page === undefined) return [];
    return reactiveFields(d.elements, d.signals?.scripts)
      .filter((e) => !tried.some((s) => isNamed(e, s)))
      .map((e) => h(d, e, "NOT exercised: does changing its value alone change the context?", `untried|${selectorFor(e)}`));
  });
}

/** What is drawn BEFORE something Tab reaches first: a sibling a stylesheet moved up (`order`, a
 *  reversed flex row, an inserted item), which Tab still takes in the order of the source. Two
 *  boxes are compared only when one is wholly above the other, or wholly to its left on the same
 *  line. A question: 12.8.1 accepts an order that is not the reading order. */
function displacedStops(docs: Doc[]): Harvested[] {
  return docs.flatMap((d) => {
    const boxes = d.signals?.boxes;
    const page = pageOfDoc(d.file);
    if (!boxes || page === undefined) return [];
    const index = new Map(d.elements.map((e, i) => [e, i] as const));
    const rtl = elementsByTag(d, "html").some((e) => attr(e, "dir") === "rtl");
    // The elements that hold a stop in this state, with what holds them.
    const holders = new Set<El>();
    for (const e of d.elements) if (isTabStop(e) && exposureOf(e, d).tab === "yes") for (const n of [e, ...ancestors(e)]) holders.add(n);
    const first = (b: BoxEntry, a: BoxEntry): boolean => b.y + b.h <= a.y || (!rtl && b.x + b.w <= a.x && b.y < a.y + a.h && a.y < b.y + b.h);
    const placed = (e: El): BoxEntry | undefined => {
      const i = index.get(e)!;
      const position = d.signals?.styles?.get(i)?.css.position ?? "static";
      const box = boxes.get(i);
      // What is taken out of the flow (a banner, a menu) has no place of its own in the source.
      return box && box.w > 0 && box.h > 0 && (position === "static" || position === "relative") && exposureOf(e, d).visual === "yes" ? box : undefined;
    };
    return [...new Set([...holders].flatMap((e) => (e.parent ? [e.parent] : [])))].flatMap((parent) => {
      const row = parent.children.flatMap((c) => {
        const box = c.type === "element" && holders.has(c) ? placed(c) : undefined;
        return box ? [{ el: c as El, box }] : [];
      });
      return row.flatMap(({ el, box }, i) => {
        const passed = row.slice(0, i).filter((s) => first(box, s.box));
        if (!passed.length) return [];
        const note = `page="${page}" <${el.tag}> "${t(d, el, 60)}" is drawn before ${passed.length} sibling(s) that Tab reaches first ("${t(d, passed[0]!.el, 40)}"…): it is ${i + 1} of ${row.length} in the source — is the order still coherent (12.8.1; 12.8.2 when a script inserted it)?`;
        return [h(d, el, note, `displaced|${selectorFor(el)}|${passed.length}`)];
      });
    });
  });
}

// ---- the subjects -------------------------------------------------------------------------

/** Inside a `role="img"` container: the children of `img` are presentational (WAI-ARIA), so
 *  nothing below it — no alt, no aria-label, no text — is in the accessibility tree. The
 *  container IS the image. Only `img`: the children of a `button` or a `tab` still give their
 *  text, and an image's alt, to the accessible name (#108). */
const insideRoleImg = (e: El): boolean => ancestors(e).some((a) => roleOf(a) === "img");

// ---- IMAGES — 1.1, 1.2 and 1.3 (#248) ----------------------------------------------------
//
// « Image de décoration » and « image porteuse d'information » are defined by what the image adds
// to the content beside it, so markup alone settles neither. These helpers give the judge that
// content, and a LEAD where an occurrence deserves a look: a reason to open it, never a verdict.

const collapsed = (s: string): string => s.replace(/\s+/g, " ").trim();
const quoted = (s: string, n: number): string => `"${s.length > n ? `${s.slice(0, n)}…` : s}"`;
/** Text compared as words: no case, no punctuation. */
const words = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** Does an alternative say what a neighbouring text already says: the same words, or one of the
 *  two, long enough to mean something, whole inside the other? */
const REPEAT_MIN = 12;
function repeats(alternative: string, text: string): boolean {
  const a = words(alternative);
  const b = words(text);
  if (!a || !b) return false;
  return a === b || (a.length >= REPEAT_MIN && ` ${b} `.includes(` ${a} `)) || (b.length >= REPEAT_MIN && ` ${a} `.includes(` ${b} `));
}

const FILE_NAME_ALT = /\.(?:avif|bmp|gif|jpe?g|png|svg|tiff?|webp)$|^(?:img|image|photo|picture|dsc[nf]?|screenshot|capture)[-_ ]?\d[\d_-]*$/i;
const GENERIC_ALT = new Set(
  "image images img photo photos picture pic icon icone icône pictogramme picto logo illustration visuel visual graphic graphique dessin schéma schema spacer placeholder untitled undefined null alt".split(
    " ",
  ),
);
/** A file or class name that announces data rather than an ornament. */
const DATA_PICTURE =
  /(?:^|[-_./ ])(?:charts?|graphiques?|graphs?|courbes?|histogrammes?|diagrams?|diagrammes?|sch[eé]mas?|infographi(?:e|es|c|cs)|organigrammes?)(?=$|[-_./ \d])/i;
const PICTOGRAM = /ico(?:n|ne|nes|ns)?(?=$|[-_./ ])|picto/i;
const CONSENT_BOX = /consent|cookie|rgpd|gdpr/i;
const ICON_MAX = 64;

/** The blocks past which a text is not « beside » the image any more. */
const IMAGE_BLOCKS = new Set(["article", "aside", "body", "dialog", "footer", "form", "header", "li", "main", "nav", "section", "table", "td", "th"]);

/** What the image says of itself, per the RGAA glossary's order: aria-labelledby, aria-label, alt,
 *  title. Inside SVG the `<title>` element takes the place of alt. */
function imageAlternative(d: Doc, e: El): string {
  const aria = (boundAttr(e, "aria-label") ?? "").trim() !== "" || (hasBoundAttr(e, "aria-labelledby") && !labelledbyResolvesEmpty(e, d));
  if (!aria && (e.tag === "svg" || ancestors(e).some((a) => a.tag === "svg"))) return collapsed(svgTitle(e) ?? "");
  return accessibleName(e, d).trim() || (attr(e, "title") ?? "").trim();
}
const svgTitle = (e: El): string | undefined => {
  const title = e.children.find((c): c is El => c.type === "element" && c.tag === "title");
  return title && textContent(title);
};

/** The alt of an element that takes one, with its state: an absent attribute and an empty one are
 *  opposite facts (1.1.1 fails on the first, 1.2.1 asks for the second). */
function altState(e: El): string {
  const alt = attr(e, "alt");
  if (alt === undefined) {
    if (!["img", "area"].includes(e.tag) && e.tag !== "input") return "";
    if (hasBoundAttr(e, "alt")) return ` alt={${boundAttr(e, "alt")}} (dynamic)`;
    return hasDynamicSpread(e) ? " alt=UNKNOWN (the {...spread} may carry one)" : " alt=ABSENT";
  }
  if (alt.trim().startsWith("{")) return ` alt=${alt} (dynamic)`;
  if (alt === "") return ' alt="" (empty)';
  return alt.trim() === "" ? ` alt="${alt}" (blank, not empty)` : ` alt="${alt}"`;
}

/** The picture itself: its file, its sprite, or the CSS background of a role="img". */
function imageSource(d: Doc, e: El, index: ReadonlyMap<El, number>): string {
  const short = (u: string): string => (/^data:/i.test(u) ? `${u.slice(0, 24)}…` : u.length > 80 ? `…${u.slice(-78)}` : u);
  const src = attr(e, "src") ?? attr(e, "data") ?? attr(e, "href");
  if (src !== undefined) return ` ${attr(e, "src") !== undefined ? "src" : attr(e, "data") !== undefined ? "data" : "href"}="${short(src)}"`;
  const use = e.tag === "svg" ? descendants(e).find((x) => x.tag === "use") : undefined;
  const sprite = use && (attr(use, "href") ?? attr(use, "xlink:href"));
  if (sprite) return ` use="${short(sprite)}"`;
  const inline = parseInlineStyle(attr(e, "style") ?? "");
  const painted = `${inline.get("background-image") ?? ""} ${inline.get("background") ?? ""} ${d.signals?.styles?.get(index.get(e) ?? -1)?.css.backgroundImage ?? ""}`;
  const url = /url\(\s*["']?([^"')]+)/i.exec(painted)?.[1];
  return url ? ` background="${short(url)}"` : "";
}

/** Every image-like element of a document, with the context its verdict turns on. */
function imagesOf(d: Doc): Harvested[] {
  const elements = elementsByTag(d, "img", "svg", "area", "object", "embed", "canvas")
    // RGAA 1.1.3 is about nothing else: an image button is an image.
    .concat(elementsByTag(d, "input").filter((e) => (attr(e, "type") ?? "").trim().toLowerCase() === "image"))
    .concat(d.elements.filter((e) => roleOf(e) === "img"))
    .filter((e, i, a) => a.indexOf(e) === i && !insideRoleImg(e));
  if (!elements.length) return [];

  const index = new Map(d.elements.map((e, i) => [e, i] as const));
  const headings = d.elements.filter((e) => isHeading(e) && !isDisplayHidden(e, d));
  // One image grid reads the same neighbours over and over.
  const texts = new Map<El, string>();
  const textOf = (e: El): string => {
    let text = texts.get(e);
    if (text === undefined) {
      text = isDisplayHidden(e, d) ? "" : collapsed(renderedText(d, e));
      texts.set(e, text);
    }
    return text;
  };
  /** The nearest text on one side of the image, inside its own block, a few siblings away at
   *  most: the text after a gallery is beside its last pictures only. */
  const beside = (e: El, step: 1 | -1): { text: string; heading: boolean } | undefined => {
    for (let n: El = e; n.parent && !IMAGE_BLOCKS.has(n.tag); n = n.parent) {
      const siblings = n.parent.children;
      let hops = 0;
      for (let i = siblings.indexOf(n) + step; siblings[i] && hops < 3; i += step) {
        const s = siblings[i]!;
        if (s.type === "element") hops++;
        if (s.type === "element" && s.tag === "figcaption") continue; // shown as the caption
        const text = s.type === "text" ? collapsed(renderedData(d, s.data)) : textOf(s);
        if (text) return { text, heading: s.type === "element" && isHeading(s) };
      }
    }
    return undefined;
  };

  return elements.map((e) => {
    const block = ancestors(e).find((a) => IMAGE_BLOCKS.has(a.tag));
    const figure = ancestors(e).find((a) => a.tag === "figure");
    const figcaption = figure && descendants(figure).find((x) => x.tag === "figcaption" && !ancestors(e).includes(x));
    const caption = figcaption ? textOf(figcaption) : "";
    const control = enclosingControl(e);
    const ownName = !!control && namesItself(control, d);
    const under = headings.filter((x) => x.start < e.start).at(-1);
    const before = beside(e, -1);
    const after = beside(e, 1);
    const alternative = imageAlternative(d, e);
    const dynamic = alternative.startsWith("{") || (attr(e, "alt") === undefined && hasBoundAttr(e, "alt"));
    const ariaHidden = [e, ...ancestors(e)].some((a) => (attr(a, "aria-hidden") ?? "").trim().toLowerCase() === "true");
    const ignored = ariaHidden || isPresentational(e);
    const emptyAlt = attr(e, "alt") === "" && alternative === "";

    const box = d.signals?.boxes?.get(index.get(e)!);
    const width = box?.w ?? Number(attr(e, "width"));
    const height = box?.h ?? Number(attr(e, "height"));

    // FUNCTIONAL is provable: the image is all that can name its control, or is one itself. What
    // an image INFORMS of is not, so the rest is « to judge » unless the author declared it.
    const functional = (e.tag === "area" && attr(e, "href") !== undefined) || e.tag === "input" || (!!control && !ownName);
    const role = functional
      ? control
        ? `functional: only its images can name the <${control.tag}>, which has ${accessibleName(control, d).trim() ? `the name ${quoted(collapsed(accessibleName(control, d)), 60)}` : "NO name"} — judge that name with the ${control.tag === "button" || roleOf(control) === "button" ? "button" : "link"}`
        : "functional: it is the control"
      : ignored || emptyAlt
        ? "declared decorative"
        : "to judge";
    const inside = control && ownName ? `; inside a <${control.tag}> already named ${quoted(collapsed(accessibleName(control, d)), 60)}` : "";

    const leads: string[] = [];
    if (alternative && !dynamic && !ignored) {
      const forks = caption
        ? "the image has a caption, so 1.2 is not applicable: judge the relevance, 1.3"
        : "if the image only decorates, 1.2; if it informs, its relevance, 1.3";
      if (!functional) {
        const cardHeadings = block && block.tag !== "main" && block.tag !== "body" ? headings.filter((x) => ancestors(x).includes(block)) : [];
        const near: [string, string][] = [
          ["the caption", caption],
          [`the text of its own <${control?.tag}>`, control ? visibleLabelText(control, d) : ""],
          ...(under ? [["the heading", textOf(under)] as [string, string]] : []),
          ...cardHeadings.map((x): [string, string] => ["the heading", textOf(x)]),
          ...[before, after].flatMap((x): [string, string][] => (x ? [[x.heading ? "the heading" : "the text beside it", x.text]] : [])),
        ];
        const twin = near.find(([, text]) => repeats(alternative, text));
        if (twin) leads.push(`its alternative repeats ${twin[0]} ${quoted(twin[1], 80)} (${forks})`);
      }
      const bare = words(alternative);
      if (FILE_NAME_ALT.test(alternative)) leads.push(`its alternative is a file name (${forks})`);
      else if (GENERIC_ALT.has(bare)) leads.push(`its alternative is a generic word (${forks})`);
      const consentBox =
        !control &&
        (consentContainerOf(e) ||
          ancestors(e).some((a) => !["body", "html"].includes(a.tag) && CONSENT_BOX.test(`${attr(a, "id") ?? ""} ${attr(a, "class") ?? ""}`)));
      if (consentBox && !(width > ICON_MAX || height > ICON_MAX)) leads.push(`an icon with an alternative in a consent box (${forks})`);
    }
    if (!functional && (ignored || emptyAlt)) {
      const file = `${attr(e, "src") ?? ""} ${attr(e, "class") ?? ""}`;
      const why =
        ignored && alternative && !dynamic
          ? `it carries the alternative ${quoted(alternative, 60)} and is hidden from assistive technologies`
          : e.tag !== "svg" && caption
            ? "it has a caption, which makes 1.2 not applicable"
            : e.tag === "img" && DATA_PICTURE.test(file) && !PICTOGRAM.test(file)
              ? "its file name announces data"
              : "";
      if (why)
        leads.push(
          `declared decorative, but ${why} (if the image informs, 1.1${ignored && e.tag === "svg" ? "; if it decorates, 1.2.4 wants neither <title> nor name" : ""})`,
        );
    }

    const attributes = ["aria-label", "title", "aria-labelledby", "aria-hidden", "role", "aria-describedby", "longdesc"]
      .filter((a) => attr(e, a) !== undefined)
      .map((a) => ` ${a}="${(attr(e, a) ?? "").slice(0, 60)}"`)
      .join("");
    const title = e.tag === "svg" ? svgTitle(e) : undefined;
    const svgFacts = e.tag === "svg" ? `${ariaHidden ? "" : " no aria-hidden"}${title === undefined ? "" : ` <title>="${collapsed(title).slice(0, 60)}"`}` : "";
    const source = imageSource(d, e, index);
    // An exposed drawing is its own decision, and only its sprite or its path tells it apart; the
    // hidden pictograms of a page stay one.
    const drawing =
      e.tag !== "img" && !ignored
        ? `${source}${
            descendants(e)
              .map((x) => (x.tag === "path" ? attr(x, "d") : undefined))
              .find(Boolean)
              ?.slice(0, 60) ?? ""
          }`
        : "";
    const displayed =
      // An <area> never has a box of its own.
      (box && e.tag !== "area" && (box.w === 0 || box.h === 0)) || isDisplayHidden(e, d)
        ? "; not displayed in this state"
        : box && box.w > 0
          ? `; ${box.w}x${box.h} px${d.signals?.screenshot ? ` at ${box.x},${box.y} of screen.png` : ""}`
          : width > 0 && height > 0
            ? `; ${width}x${height} (declared)`
            : "";
    const context = [
      under ? `; under=${quoted(textOf(under), 80)}` : "",
      before && before.text !== (under && textOf(under)) ? `; before=${quoted(before.text, 80)}` : "",
      after ? `; after=${quoted(after.text, 80)}` : "",
      caption ? `; caption=${quoted(caption, 80)}` : "",
    ].join("");
    return h(
      d,
      e,
      `<${e.tag}${e.tag === "input" ? ' type="image"' : ""}>${altState(e)}${attributes}${svgFacts}${source} — role=${role}${inside}${context}${displayed}${leads.length ? ` — LEAD: ${leads.join("; ")}` : ""}`,
      // The same logo on 38 pages is one decision. What makes the same file another decision is
      // its alternative and how it is exposed, a caption, the control it names, or a lead.
      `image|${e.tag}|${attr(e, "alt") ?? "∅"}|${attributes}|${alternative}|${attr(e, "src") ?? drawing}|${functional ? "functional" : control ? "named" : ""}|${caption}|${leads.join("|")}${
        // The name it gives is the question of the criterion its control belongs to.
        told({ by: functional && control && controlOwner(control, d) !== "link" ? controlOwner(control, d) : undefined })
      }`,
    );
  });
}

// ---- NON-TEMPORAL MEDIA — RGAA 4.8/4.9 and 4.12/4.13 (#130) ------------------------------
//
// 4.8/4.9 had no subject of their own and inherited `images` from WCAG 1.1.1, so they were
// handed a copy of 1.6's image list — and not the ECharts `<canvas>` charts that ARE the
// non-temporal media of the site, because those sit inside a `role="img"` container that the
// image harvest stops at. 4.12/4.13 got every `<svg>` instead, the 67 hidden DSFR pictograms
// (`<svg aria-hidden="true">`) first: decoration, not media anyone consults.

/** Hidden from assistive technology AND carrying no information of its own: `aria-hidden`,
 *  `hidden`, or a presentational role, on the element or an ancestor. */
const hiddenDecoration = (e: El): boolean =>
  [e, ...ancestors(e)].some((a) => (attr(a, "aria-hidden") ?? "").trim().toLowerCase() === "true" || attr(a, "hidden") !== undefined) ||
  ["presentation", "none"].includes(roleOf(e));

/** Parts of one graphic shown to whoever judges, beside the graphic itself. */
const MAX_POINTS = 12;

/** A JSX component that renders a chart — a canvas or SVG the source never shows. */
const CHART_COMPONENT =
  /^(?:ReactECharts|EChartsReact|ECharts|ReactApexChart|ApexChart|Chart|ChartJs|Line|Bar|Doughnut|Pie|Radar|Scatter|Bubble|PolarArea|Plot|(?:Bar|Line|Area|Pie|Radar|RadialBar|Scatter|Composed|Funnel|Treemap|Sankey)Chart|Map|MapContainer|Stage)$/;

/** The non-temporal media of a document, one per chart: a `<canvas>`, an outermost `<svg>` that
 *  is not hidden decoration, a non-temporal `<object>`/`<embed>`, a chart component. Several
 *  layers of one chart (ECharts draws more than one canvas, Recharts nests SVGs) are ONE medium,
 *  the container that names it. */
function nonTemporalMediaOf(d: Doc): { el: El; container?: El; name: string }[] {
  const out: { el: El; container?: El; name: string }[] = [];
  const seen = new Set<El>();
  for (const e of d.elements) {
    const isMedia =
      e.tag === "canvas" ||
      (e.tag === "svg" && !ancestors(e).some((a) => a.tag === "svg")) ||
      (["object", "embed"].includes(e.tag) && embeddedMediaKind(e) !== "temporal") ||
      // A chart or a map another page draws; a player is theme 4's other half.
      (isEmbeddedGraphic(e) && !TEMPORAL_MEDIA_HOST.test(`${attr(e, "src") ?? ""} ${attr(e, "title") ?? ""}`)) ||
      CHART_COMPONENT.test(e.tag);
    if (!isMedia || hiddenDecoration(e) || inNonRendered(e)) continue;
    const container = ancestors(e).find((a) => roleOf(a) === "img" || a.tag === "figure");
    const key = container ?? e;
    if (seen.has(key) || ancestors(e).some((a) => seen.has(a))) continue;
    seen.add(key);
    const figure = [e, ...ancestors(e)].find((a) => a.tag === "figure");
    const caption = figure?.children.find((c): c is El => c.type === "element" && c.tag === "figcaption");
    const candidates = [
      container && roleOf(container) === "img" ? attr(container, "aria-label") : undefined,
      attr(e, "aria-label"),
      attr(e, "title"),
      labelledByText(d, e),
      e.tag === "svg" ? ((x) => (x ? t(d, x, 100) : undefined))(e.children.find((c): c is El => c.type === "element" && c.tag === "title")) : undefined,
      caption ? rt(d, caption, 80) : undefined,
    ].filter((x): x is string => x !== undefined && x.trim() !== "");
    // A literal name first; a dynamic one (`aria-label={caption}`) is shown as the expression it
    // is, never as an empty name.
    const name = candidates.find((x) => !x.trim().startsWith("{")) ?? candidates[0];
    out.push({ el: e, ...(container ? { container } : {}), name: (name ?? "").replace(/\s+/g, " ").trim().slice(0, 100) });
  }
  return out;
}

const graphicsIn = new WeakMap<Doc, Graphic[]>();
/** Those media, each with its use, its parts, and what stands beside it (src/graphics.ts, #254). */
export function graphicsOf(d: Doc): Graphic[] {
  if (!graphicsIn.has(d))
    graphicsIn.set(
      d,
      nonTemporalMediaOf(d).map((m) => examine(d, m)),
    );
  return graphicsIn.get(d)!;
}

/** The graphics of a document, with what the journeys of these captures did to each. */
const explored = (docs: Doc[], d: Doc): { g: Graphic; tried: ReturnType<typeof triedOn> }[] => {
  const contexts = docs.flatMap((x) => x.signals?.probes?.contexts ?? []);
  return graphicsOf(d).map((g) => ({ g, tried: triedOn(d, g, contexts, isNamed) }));
};

/** What it is used for, said first: an image that does nothing is another theme's. */
const usage = (g: Graphic): string =>
  g.use === "static"
    ? "STATIC IMAGE as far as was read (no listener, no link, no tooltip): theme 1 judges it; not applicable here unless you find a function"
    : g.use === "unknown"
      ? "no sign of a function on it, but unread scripts or a listener higher up may serve it: image or interactive graphic, establish it first"
      : `INTERACTIVE: ${g.signs.join("; ")}`;
const mediumClass = (m: { el: El; name: string }): string => `${m.el.tag}|${m.name}|${attr(m.el, "src") ?? attr(m.el, "data") ?? ""}`;

const describeMedium = (d: Doc, m: { el: El; container?: El; name: string }): string => {
  const kind = /^[A-Z]/.test(m.el.tag) ? `chart component <${m.el.tag}>` : `<${m.el.tag}>`;
  const where = m.container ? ` in <${m.container.tag}${roleOf(m.container) ? ` role="${roleOf(m.container)}"` : ""}>` : "";
  const fallback = ["canvas", "object", "embed"].includes(m.el.tag) ? rt(d, m.el, 60) : "";
  return `${kind}${where} name="${m.name}"${fallback ? ` fallback="${fallback}"` : ""}`;
};

// ---- INFORMATION BY COLOUR — RGAA 3.1 (#130) ---------------------------------------------
//
// 3.1 asks whether information is given by colour ALONE. It inherited `colourPairs` and
// `links`, and on a real run 180 of its 184 entries were links. What it is about — an element
// whose STATE is drawn in colour: a stepper's current step, a bar coloured above a threshold,
// a status badge, a field in error — was never surfaced. These are the markup traces such a
// state leaves: a state attribute, a state modifier class, a class chosen by a condition.

/** A data attribute naming a state, a level or a current position (`data-fr-current-step`). */
const STATE_DATA_ATTR = /^data-(?:[\w-]*-)?(?:current|active|selected|state|status|level|severity|tone|step)(?:-[\w-]*)?$/i;
const STATE_WORDS =
  "active|current|selected|error|success|warning|valid|invalid|danger|done|complete|completed|pending|positive|negative|above|below|over|under|high|low|highlight|highlighted|alert|ok|ko";
const STATE_SEGMENT = new RegExp(`(?:^|[-_])(?:is-|has-)?(?:${STATE_WORDS})$`, "i");
const STATE_WHOLE = new RegExp(`^(?:is-|has-)?(?:${STATE_WORDS})$`, "i");
const STATE_CAMEL = new RegExp(`[a-z](?:${STATE_WORDS.replace(/(^|\|)(\w)/g, (_m, sep: string, c: string) => `${sep}${c.toUpperCase()}`)})$`);

/** The class tokens of an element that name a state (`fr-badge--success`, `is-active`, a CSS
 *  module's `__dropHigh`). Utility spacing/size tokens never match: the state word must END a
 *  BEM element or modifier, or the whole token. */
function stateClasses(e: El): string[] {
  const raw = attr(e, "class") ?? "";
  if (raw.trim().startsWith("{")) return [];
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .filter((c) => {
      // BEM element or modifier (`fr-badge--success`, `Module__hash__dropHigh`): its last part.
      if (/__|--/.test(c)) {
        const seg = c.split(/__|--/).pop() ?? "";
        return STATE_SEGMENT.test(seg) || STATE_CAMEL.test(seg);
      }
      // Otherwise only `is-active`/`has-error`, or the bare state word itself.
      return STATE_WHOLE.test(c);
    });
}

const stateMarksOf = new WeakMap<El, string[]>();

/** Everything in the markup of an element that gives it a state. */
function stateMarks(e: El): string[] {
  const known = stateMarksOf.get(e);
  if (known) return known;
  const marks: string[] = [];
  const current = (attr(e, "aria-current") ?? "").trim().toLowerCase();
  if (current !== "" && current !== "false" && !current.startsWith("{")) marks.push(`aria-current="${current}"`);
  for (const a of ["aria-selected", "aria-pressed", "aria-checked"]) if ((attr(e, a) ?? "").trim().toLowerCase() === "true") marks.push(`${a}="true"`);
  for (const [name, value] of Object.entries(e.attribs)) if (STATE_DATA_ATTR.test(name)) marks.push(`${name}="${String(value).slice(0, 30)}"`);
  for (const c of stateClasses(e)) marks.push(`class "${c}"`);
  // A class or a style chosen by a condition — the shape a « coloured above a threshold » bar
  // takes in a component.
  for (const a of ["class", "style"]) {
    const v = (attr(e, a) ?? "").trim();
    if (v.startsWith("{") && /\?[^?:]*:|&&/.test(v)) marks.push(`${a} chosen by a condition ${v.replace(/\s+/g, " ").slice(0, 80)}`);
  }
  stateMarksOf.set(e, marks);
  return marks;
}

// ---- STYLESHEET RULES, ATTRIBUTED TO THE PAGE THAT RENDERS THEM — RGAA 3.3 (#130) ---------
//
// A captured page's css.json is the site's whole bundle: Next ships every component's CSS module
// to every page. Each rule used to be anchored on every page, and the class collapse kept the
// first — so the rules of FileUpload and DeclarationProcessPanel, which the home page never
// renders, were all cited at `accueil/dom.html:1`. A rule now goes to the pages whose DOM has
// an element it can apply to; failing that, to the pages that render its COMPONENT (a CSS
// module's prefix, a BEM block — the state class `dropzoneDragging` exists only mid-drag, its
// component is on the page); failing both, it is kept on the first page that carries it and
// says so. Never dropped: a rule no captured page renders is still a rule of the site.

interface SubjectCompound {
  tag?: string;
  ids: string[];
  classes: string[];
  attrs: string[];
}

const compoundCache = new Map<string, SubjectCompound[] | null>();

/** The SUBJECT compound of each selector in a list — the part that names the element the
 *  declarations land on. Ancestor parts and pseudo-classes are dropped, which can only make it
 *  match MORE elements, never fewer: an over-approximation is the safe direction here. Null
 *  when nothing in it can be checked against a DOM (`*`, `:root`, a malformed selector). */
function subjectCompounds(selector: string): SubjectCompound[] | null {
  const hit = compoundCache.get(selector);
  if (hit !== undefined) return hit;
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i]!;
    if (c === "\\") {
      cur += c + (selector[i + 1] ?? "");
      i++;
      continue;
    }
    if (c === "(" || c === "[") depth++;
    if (c === ")" || c === "]") depth--;
    if (c === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  parts.push(cur);
  const out: SubjectCompound[] = [];
  for (const part of parts) {
    // The last compound: split on top-level combinators.
    let last = "";
    depth = 0;
    for (let i = 0; i < part.length; i++) {
      const c = part[i]!;
      if (c === "\\") {
        last += c + (part[i + 1] ?? "");
        i++;
        continue;
      }
      if (c === "(" || c === "[") depth++;
      if (c === ")" || c === "]") depth--;
      if (depth === 0 && /[\s>+~]/.test(c)) last = "";
      else last += c;
    }
    // Pseudo-elements and pseudo-classes, with their arguments — but not a colon inside an
    // attribute selector (`[href^="https:"]`).
    let bare = "";
    depth = 0;
    let inPseudo = false;
    let inBracket = false;
    for (let i = 0; i < last.length; i++) {
      const c = last[i]!;
      if (c === "\\") {
        if (!inPseudo) bare += c + (last[i + 1] ?? "");
        i++;
        continue;
      }
      if (inPseudo) {
        if (c === "(") depth++;
        else if (c === ")") depth--;
        else if (depth === 0 && /[.#[]/.test(c)) {
          inPseudo = false;
          inBracket = c === "[";
          bare += c;
        }
        continue;
      }
      if (c === "[") inBracket = true;
      else if (c === "]") inBracket = false;
      if (c === ":" && !inBracket) {
        inPseudo = true;
        depth = 0;
      } else bare += c;
    }
    const unesc = (x: string) => x.replace(/\\(.)/g, "$1");
    const tag = /^[a-zA-Z][\w-]*/.exec(bare)?.[0]?.toLowerCase();
    const ids = [...bare.matchAll(/#((?:\\.|[\w-])+)/g)].map((m) => unesc(m[1]!));
    const classes = [...bare.matchAll(/\.((?:\\.|[\w-])+)/g)].map((m) => unesc(m[1]!));
    const attrs = [...bare.matchAll(/\[\s*([\w:-]+)/g)].map((m) => m[1]!.toLowerCase());
    if (!tag && !ids.length && !classes.length && !attrs.length) {
      compoundCache.set(selector, null);
      return null;
    }
    out.push({ ...(tag ? { tag } : {}), ids, classes, attrs });
  }
  compoundCache.set(selector, out);
  return out;
}

/** The component a class belongs to: a CSS module's file prefix, else a BEM block. */
const componentKey = (cls: string): string | undefined => {
  const m = /^(.+?)__|^(.+?)--/.exec(cls);
  return m ? (m[1] ?? m[2]) : undefined;
};
/** A readable component name, for the note (`FileUpload-module-scss-module__x__y` → FileUpload). */
const componentName = (cls: string): string | undefined => /^([A-Z][\w]*?)(?:[-_]module\b|_[a-z])/.exec(cls)?.[1];

interface DomIndex {
  tags: Set<string>;
  ids: Set<string>;
  classes: Set<string>;
  keys: Set<string>;
  elements: { tag: string; id?: string; classes: Set<string>; attrs: Set<string> }[];
}
const domIndexCache = new WeakMap<Doc, DomIndex>();
function domIndex(d: Doc): DomIndex {
  const hit = domIndexCache.get(d);
  if (hit) return hit;
  const idx: DomIndex = { tags: new Set(), ids: new Set(), classes: new Set(), keys: new Set(), elements: [] };
  for (const e of d.elements) {
    const classes = new Set((attr(e, "class") ?? "").split(/\s+/).filter(Boolean));
    const id = attr(e, "id");
    idx.tags.add(e.tag);
    if (id) idx.ids.add(id);
    for (const c of classes) {
      idx.classes.add(c);
      const k = componentKey(c);
      if (k) idx.keys.add(k);
    }
    idx.elements.push({ tag: e.tag, ...(id ? { id } : {}), classes, attrs: new Set(Object.keys(e.attribs).map((a) => a.toLowerCase())) });
  }
  domIndexCache.set(d, idx);
  return idx;
}

/** Can this rule apply to an element of this page — or, failing that, is its component here? */
function ruleReach(d: Doc, selector: string): "rendered" | "component" | "absent" {
  const compounds = subjectCompounds(selector);
  if (!compounds) return "rendered";
  const idx = domIndex(d);
  const matches = (c: SubjectCompound) =>
    (!c.tag || idx.tags.has(c.tag)) &&
    c.ids.every((i) => idx.ids.has(i)) &&
    c.classes.every((k) => idx.classes.has(k)) &&
    idx.elements.some(
      (e) => (!c.tag || e.tag === c.tag) && c.ids.every((i) => e.id === i) && c.classes.every((k) => e.classes.has(k)) && c.attrs.every((a) => e.attrs.has(a)),
    );
  if (compounds.some(matches)) return "rendered";
  const component = compounds.some((c) => c.classes.some((k) => idx.classes.has(k) || (componentKey(k) !== undefined && idx.keys.has(componentKey(k)!))));
  return component ? "component" : "absent";
}

type CssRule = NonNullable<NonNullable<Doc["signals"]>["css"]>["rules"][number];
const attributionCache = new WeakMap<Doc[], Map<Doc, { rule: CssRule; reach: "rendered" | "component" | "absent" }[]>>();

/** Every captured rule of every page, kept on the pages it reaches (see above). */
function attributedRules(docs: Doc[]): Map<Doc, { rule: CssRule; reach: "rendered" | "component" | "absent" }[]> {
  const hit = attributionCache.get(docs);
  if (hit) return hit;
  const out = new Map<Doc, { rule: CssRule; reach: "rendered" | "component" | "absent" }[]>();
  const placed = new Set<string>();
  const unplaced = new Map<string, { d: Doc; rule: CssRule }>();
  for (const d of docs) {
    const rules = d.signals?.css?.rules;
    if (!rules) continue;
    const mine: { rule: CssRule; reach: "rendered" | "component" | "absent" }[] = [];
    for (const rule of rules) {
      const key = `${rule.media ?? ""}|${rule.selector}|${JSON.stringify(rule.decls)}`;
      const reach = ruleReach(d, rule.selector);
      if (reach === "absent") {
        if (!unplaced.has(key)) unplaced.set(key, { d, rule });
        continue;
      }
      placed.add(key);
      mine.push({ rule, reach });
    }
    out.set(d, mine);
  }
  for (const [key, { d, rule }] of unplaced) if (!placed.has(key)) out.get(d)!.push({ rule, reach: "absent" });
  attributionCache.set(docs, out);
  return out;
}

/** The captured rules attributed to this page, each with what the note should say about it. */
function pageRules(docs: Doc[], d: Doc): (CssRule & { where: string })[] {
  return (attributedRules(docs).get(d) ?? []).map(({ rule, reach }) => {
    const comp = subjectCompounds(rule.selector)
      ?.flatMap((c) => c.classes)
      .map(componentName)
      .find((x) => x !== undefined);
    const where =
      reach === "rendered"
        ? comp
          ? ` [component ${comp}]`
          : ""
        : reach === "component"
          ? ` [component ${comp ?? "present"} is on this page; the state this rule targets was not captured]`
          : ` [no captured page renders an element this rule targets — a state class, or a component on a page that was not captured]`;
    return { ...rule, where };
  });
}

const ordinalCache = new WeakMap<Doc, Map<El, number>>();
/** The browser's computed style of an element of a capture, when the digest was recorded. */
function computed(d: Doc, e: El): Record<string, string> | undefined {
  if (!d.signals?.styles) return undefined;
  let ordinals = ordinalCache.get(d);
  if (!ordinals) ordinalCache.set(d, (ordinals = new Map(d.elements.map((x, i) => [x, i]))));
  return d.signals.styles.get(ordinals.get(e) ?? -1)?.css;
}

/** Nothing of this element is displayed here, as far as the markup and the computed styles say.
 *  Opacity is left out: what is transparent still takes the focus. */
const notDisplayed = (d: Doc, e: El): boolean =>
  computed(d, e)?.visibility === "hidden" ||
  [e, ...ancestors(e)].some(
    (a) => attr(a, "hidden") !== undefined || parseInlineStyle(attr(a, "style") ?? "").get("display") === "none" || computed(d, a)?.display === "none",
  );

// ---- CONTENT A STYLESHEET REVEALS (#285) -------------------------------------------------
//
// Filter checkboxes in `display: none`, shown by `.filter:hover .choices`, carry `tabindex="0"`
// and no ARIA relation at all. Nothing in the markup says they are additional content, so RGAA
// 12.11 was cleared without them. The captured rule says it, and names the elements.

/** A selector list, each selector as its compounds from the last one back, with the combinator
 *  that ties each compound to the one before it. */
function selectorChains(selector: string): { compound: string; combinator: string }[][] {
  const out: { compound: string; combinator: string }[][] = [];
  let chain: { compound: string; combinator: string }[] = [];
  let cur = "";
  let combinator = "";
  let depth = 0;
  const close = (): void => {
    if (cur) chain.unshift({ compound: cur, combinator });
    if (cur) combinator = "";
    cur = "";
  };
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i]!;
    if (c === "\\") cur += c + (selector[++i] ?? "");
    else if (depth === 0 && c === ",") {
      close();
      out.push(chain);
      chain = [];
      combinator = "";
    } else if (depth === 0 && /[\s>+~]/.test(c)) {
      close();
      if (/\S/.test(c) || !combinator) combinator = c.trim() || " ";
    } else {
      if (c === "(" || c === "[") depth++;
      if (c === ")" || c === "]") depth--;
      cur += c;
    }
  }
  close();
  out.push(chain);
  return out;
}

/** Does this element match the chain, its pseudo-classes aside? */
function matchesChain(e: El, chain: { compound: string; combinator: string }[]): boolean {
  const [own, ...rest] = chain;
  if (!own) return false;
  const classes = (attr(e, "class") ?? "").split(/\s+/);
  const compound = subjectCompounds(own.compound)?.[0];
  if (
    compound &&
    !(
      (!compound.tag || compound.tag === e.tag) &&
      compound.ids.every((i) => attr(e, "id") === i) &&
      compound.classes.every((k) => classes.includes(k)) &&
      compound.attrs.every((a) => attr(e, a) !== undefined)
    )
  )
    return false;
  if (!rest.length) return true;
  const before = (e.parent?.children ?? []).filter((c): c is El => c.type === "element" && c.start < e.start);
  const next = own.combinator === ">" ? ancestors(e).slice(0, 1) : own.combinator === "+" ? before.slice(-1) : own.combinator === "~" ? before : ancestors(e);
  return next.some((x) => matchesChain(x, rest));
}

const REVEALS = (decls: Record<string, string>): boolean => (!!decls.display && decls.display !== "none") || decls.visibility === "visible";
const KEYBOARD_STATE = /:(?:focus|checked|target)|\[(?:open|aria-expanded)/;

/** What a captured `:hover` rule shows of content this capture does not display, and the rule that
 *  shows the same content on a state the keyboard can reach, when there is one. */
function hoverReveals(d: Doc): { el: El; rule: string; keyboard?: string }[] {
  const rules = (d.signals?.css?.rules ?? []).filter((r) => REVEALS(r.decls) && /:hover|:focus|:checked|:target|\[/.test(r.selector));
  const parts = rules.flatMap((r) => selectorChains(r.selector).map((chain) => ({ chain, text: r.selector })));
  // The state has to be another element's: `a:hover` restyles the link it is on.
  const hover = parts.filter((p) => p.chain.slice(1).some((c) => /:hover/.test(c.compound)));
  if (!hover.length) return [];
  const out: { el: El; rule: string; keyboard?: string }[] = [];
  for (const el of d.elements) {
    if (!notDisplayed(d, el)) continue;
    const rule = hover.find((p) => matchesChain(el, p.chain));
    if (!rule) continue;
    const keyboard = parts.find((p) => p.chain.slice(1).some((c) => KEYBOARD_STATE.test(c.compound)) && matchesChain(el, p.chain));
    out.push({ el, rule: rule.text, ...(keyboard ? { keyboard: keyboard.text } : {}) });
  }
  return out;
}

const HOVER_ONLY = "shown by a :hover rule ONLY";
/** A control the stylesheet shows on hover and on nothing else: the fact that RGAA 7.3 and 12.11
 *  must not read in two ways (src/verdict-support.ts). */
export const isHoverOnlyControl = (e: Pick<Evidence, "note">): boolean => e.note?.includes(HOVER_ONLY) ?? false;

// ---- THE STATE A TITLE IS READ AGAINST — RGAA 8.6 (#285) ---------------------------------

const COUNT_OR_STEP =
  /(?<![\p{L}\d])(?:(?:\d[\d\s.,]*|aucune?|no)\s+(?:résultat|result|document|article|annonce|offre|produit|product|item)s?|(?:page|étape|step|question)\s+\d+\s*(?:\/|sur|of|de)\s*\d+)(?!\p{L})/iu;

/** What the page says of its own state: its main heading, the query it answers, how many results,
 *  which page or step. The title is judged against it, never alone. */
function pageState(d: Doc): string {
  const shown = (e: El): boolean => !notDisplayed(d, e);
  const h1 = elementsByTag(d, "h1").find((e) => shown(e) && rt(d, e));
  const query = [
    ...[...new URLSearchParams(/\?([^#]*)/.exec(d.signals?.url ?? "")?.[1] ?? "")].map(([k, v]) => `${k}=${v}`),
    ...elementsByTag(d, "input")
      .filter((e) => (attr(e, "type") === "search" || ancestors(e).some((a) => roleOf(a) === "search" || a.tag === "search")) && attr(e, "value")?.trim())
      .map((e) => `${attr(e, "name") ?? "search"}=${attr(e, "value")}`),
  ];
  const step = d.elements.find((e) => attr(e, "aria-current") === "step" && shown(e));
  const counts = textRuns(d)
    .filter((r) => r.text.length <= 120 && COUNT_OR_STEP.test(r.text) && shown(r.el))
    .map((r) => r.text);
  return [
    `h1="${h1 ? rt(d, h1, 80) : ""}"`,
    ...(query.length ? [`query="${[...new Set(query)].join("&").slice(0, 80)}"`] : []),
    ...(counts.length ? [`results/step="${[...new Set(counts)].slice(0, 2).join(" · ").slice(0, 120)}"`] : []),
    ...(step ? [`current step="${rt(d, step, 60)}"`] : []),
  ].join(" ");
}

// ---- BLOCKS THAT HOLD NOTHING — RGAA 8.9 (#285) ------------------------------------------

/** An attribute that puts content in at run time, whatever the framework (`v-html`, `[innerText]`,
 *  `x-text`, `dangerouslySetInnerHTML`, `set:html`, `data-bind`). */
const CONTENT_BINDING = /html|text|bind|children|content/i;
const REFERS_TO_ID = ["aria-describedby", "aria-labelledby", "aria-errormessage", "aria-controls", "aria-owns", "aria-details"];

/** The paragraphs that hold only white space and are displayed, those known to wait for their
 *  content left out: a live region, the target of an ARIA relation, one the capture saw a script
 *  write into, a binding, the inside of a <template>. */
function emptyParagraphs(d: Doc): El[] {
  const awaited = new Set(d.elements.flatMap((e) => REFERS_TO_ID.flatMap((a) => (attr(e, a) ?? "").split(/\s+/))));
  const written = new Set([...(d.signals?.scripts?.updates ?? []), ...(d.signals?.scripts?.liveRegions ?? [])].map((u) => u.i));
  return elementsByTag(d, "p").filter(
    (e) =>
      e.children.every((c) => (c.type === "text" ? c.data.replace(/&nbsp;|&#160;|&#xa0;|[\s\u200b\ufeff]/gi, "") === "" : c.tag === "br")) &&
      !inNonRendered(e) &&
      !notDisplayed(d, e) &&
      ![e, ...ancestors(e)].some((a) => attr(a, "aria-live") !== undefined || ["status", "alert", "log", "timer"].includes(roleOf(a))) &&
      !hasDynamicSpread(e) &&
      !Object.keys(e.attribs).some((a) => CONTENT_BINDING.test(a)) &&
      !awaited.has(attr(e, "id") ?? "\0") &&
      !written.has(d.elements.indexOf(e)),
  );
}

/** Headings by tag, plus `role="heading"` (RGAA 9.1's tests name it beside <hx>). */
function headingAnchors(docs: Doc[], tags: string[]): Harvested[] {
  return docs.flatMap((d) =>
    elementsByTag(d, ...tags)
      .concat(d.elements.filter((e) => roleOf(e) === "heading"))
      .map((e) =>
        h(
          d,
          e,
          `<${e.tag}${roleOf(e) === "heading" ? ` role="heading" aria-level="${attr(e, "aria-level") ?? ""}"` : ""}> text="${t(d, e)}"`,
          `heading|${e.tag}|${attr(e, "aria-level") ?? ""}|${t(d, e, Infinity)}`,
        ),
      ),
  );
}

/** Headings named in the outline line: past it each still has an anchor of its own. */
const OUTLINE_SHOWN = 30;
const OUTLINE_TEXT = 28;

/** The level the accessibility tree gives each heading, by ordinal. Undefined when it cannot be
 *  compared: no tree, a capped one, or headings it could not join to their elements. */
function exposedLevels(d: Doc): Map<number, string> | undefined {
  const sr = d.signals?.sr;
  const found = sr?.entries.filter((e) => e.role === "heading");
  if (!sr || !found || sr.truncated || found.some((e) => e.i === undefined)) return undefined;
  return new Map(found.map((e) => [e.i!, /^heading level (\d+)/.exec(e.text)?.[1] ?? "none"]));
}

/** RGAA 9.1, one state at a time: the headings in order with what each opens (9.1.1, 9.1.2), and
 *  the passages measured as titles that are not marked up (9.1.3). Leads and facts, no verdict. */
function headingOutlineOf(d: Doc): Harvested[] {
  const { headings, visualTitles } = outlineOf(d, (data) => renderedData(d, data));
  const ordinals = ordinalsOf(d);
  const exposed = exposedLevels(d);
  const out: Harvested[] = [];
  const line: { at: number; text: string }[] = [];
  let mismatches = 0;
  for (const x of headings) {
    const role = roleOf(x.el);
    const level = x.level === undefined ? "no aria-level (9.1.3 asks for one)" : `level ${x.level}`;
    const said = x.text ? "" : x.name ? ` name="${x.name.slice(0, 60)}"` : " EMPTY: no text and no accessible name";
    const is = isCapture(d) ? exposureOf(x.el, d) : undefined;
    const inTree = exposed?.get(ordinals.get(x.el)!);
    // Only a heading the state exposes is expected in the tree.
    const differs = exposed !== undefined && is?.at === "yes" && inTree !== String(x.level ?? "none");
    if (differs) mismatches++;
    const tree = differs ? ` — accessibility tree of this state: ${inTree ? `heading level ${inTree}` : "NOT a heading"}` : "";
    const opens = x.opens ? ` opens="${x.opens}"` : " opens nothing";
    const note = `<${x.el.tag}${role ? ` role="${role}"` : ""}> ${level} text="${x.text.slice(0, 60)}"${said}${opens}${tree}`;
    out.push(h(d, x.el, note, `heading|${note}|${x.text}`));
    const away =
      is?.visual === "no" && is.at === "no"
        ? " (hidden in this state)"
        : is?.visual === "no"
          ? " (visually hidden)"
          : is?.at === "no"
            ? " (hidden from assistive technology)"
            : "";
    line.push({ at: x.el.start, text: `h${x.level ?? "?"} "${(x.text || x.name || "EMPTY").slice(0, OUTLINE_TEXT)}"${away}` });
  }
  for (const v of visualTitles ?? []) {
    const type = (is: TextType): string => `${is.size}px, weight ${is.weight}`;
    const note = `visual title, no heading markup: text="${v.text}": ${type(v.type)}, alone on its line, before "${v.before.text}"${v.before.type ? ` (${type(v.before.type)})` : ""}; text of the page: ${type(v.page)}${v.sameAsHeading ? "; an exposed heading of this state has the same text" : ""}`;
    out.push(h(d, v.el, `${note}${v.box ? `; box ${v.box.w}×${v.box.h}px` : ""} — a lead: does it title what follows (9.1.3)?`, note));
    line.push({ at: v.el.start, text: `[no level] "${v.text.slice(0, OUTLINE_TEXT)}"` });
  }
  // A lone heading has no hierarchy to show: the line would repeat it, unless it has more to say.
  const body = elementsByTag(d, "body")[0];
  if (body && (line.length !== 1 || mismatches || d.signals?.truncated)) {
    line.sort((a, b) => a.at - b.at);
    const rest = line.length - OUTLINE_SHOWN;
    const order = line.length
      ? `: ${line
          .slice(0, OUTLINE_SHOWN)
          .map((x) => x.text)
          .join(" > ")}${rest > 0 ? ` > … ${rest} more, listed on their own` : ""}`
      : "";
    const tree = exposed
      ? mismatches
        ? `; accessibility tree: differs on ${plural(mismatches, "exposed heading")}`
        : "; accessibility tree: same levels"
      : "";
    const looked = !visualTitles
      ? "; visual titles: NOT looked for (no computed styles)"
      : `; visual titles: ${visualTitles.length}${d.signals?.truncated ? " (styles CAPPED: the end of the page was not measured)" : ""}`;
    const note = `outline, ${plural(headings.length, "heading")}${order}${tree}${looked}`;
    // The same outline on the source and on its capture is one: the capture says more of it.
    out.push(
      h(
        d,
        body,
        note,
        `outline|${line.map((x) => x.text).join(" > ")}|${mismatches}|${d.signals?.truncated || (isCapture(d) && !visualTitles) ? "partly measured" : ""}`,
      ),
    );
  }
  return out;
}

/** The first of these texts, and how many more there are: nothing is left out without a word. */
const firstOf = (all: string[], n: number, sep = ", "): string => all.slice(0, n).join(sep) + (all.length > n ? `${sep}… ${all.length - n} more` : "");

/** WHAT THE HEADERS OF A TABLE ARE TIED TO (RGAA 5.6, 5.7): where each stands, its scope, its role, its
 *  spans, and the header cells the `headers` attributes reach. Two tables whose headers read the same and
 *  announce another axis are two questions; one more row of data is the same. `note` is what the judge is
 *  shown of it, `cls` what the class holds. */
function tableHeaders(d: Doc, table: El): { note: string; cls: string } {
  const cells = placedCells(table);
  const heads = cells.filter((c) => c.header);
  const holds = (el: El): boolean => el.children.some((c) => c.type === "element" || c.data.trim() !== "");
  // The empty corner of a row of headers is no data.
  const withData = new Set(cells.filter((c) => !c.header && holds(c.el)).map((c) => c.row));
  const [firstData = Infinity] = withData;
  // Counted among the rows that hold a header: what is between them is data.
  const ranks = new Map([...new Set(heads.map((c) => c.row))].map((row, i) => [row, i]));
  const facts = (c: PlacedCell): string => {
    const scope = attr(c.el, "scope")?.trim().toLowerCase();
    return [
      c.el.tag === "th" && roleOf(c.el) === "" ? "" : `role="${roleOf(c.el) || c.el.tag}"`,
      scope === undefined ? "" : `scope="${scope}"`,
      c.colspan > 1 ? `colspan=${c.colspan}` : "",
      c.rowspan > 1 ? `rowspan=${c.rowspan}` : "",
      attr(c.el, "id") === undefined ? "" : "id",
    ]
      .filter(Boolean)
      .join(" ");
  };
  const groups = new Map<string, string[]>();
  for (const c of heads) {
    const at = `${withData.has(c.row) ? `column ${c.col + 1}` : `row ${c.row + 1}`}${facts(c) ? ` [${facts(c)}]` : ""}`;
    const texts = groups.get(at);
    const text = quoted(t(d, c.el, Infinity), 40);
    if (texts) texts.push(text);
    else groups.set(at, [text]);
  }
  const byId = new Map(heads.flatMap((c) => ((id) => (id ? [[id, c] as const] : []))(attr(c.el, "id"))).reverse());
  const reached = new Map<string, string>();
  for (const c of cells) {
    const refs = attr(c.el, "headers");
    if (refs === undefined) continue;
    if (isOpen(d, refs)) {
      reached.set(`${c.col}:{`, `column ${c.col + 1} to what an expression says`);
      continue;
    }
    const to = refs
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => byId.get(id));
    const key = to.map((x) => (!x ? "?" : x.row === c.row ? `=${x.col}` : `${ranks.get(x.row)}.${x.col}`)).join("+");
    const reads = to.map((x) =>
      !x ? "NO header cell of this table" : x.row === c.row && withData.has(x.row) ? "the header of its row" : quoted(t(d, x.el, Infinity), 40),
    );
    reached.set(`${c.col}:${key}`, `column ${c.col + 1} to ${reads.join(" + ") || "nothing"}`);
  }
  return {
    note:
      (groups.size
        ? ` headers: ${firstOf(
            [...groups].map(([at, texts]) => `${at} ${firstOf(texts, 8)}`),
            12,
            "; ",
          )}`
        : "") + (reached.size ? ` — \`headers\` ties the cells of ${firstOf([...reached.values()], 12, "; ")}` : ""),
    cls: [
      ...heads.map((c) => `${ranks.get(c.row)}${c.row > firstData ? "+" : ""}.${c.col} ${withData.has(c.row) ? "r" : ""} ${facts(c)} ${t(d, c.el, Infinity)}`),
      ...[...reached.keys()].sort(),
    ].join("|"),
  };
}

/** The contexts of a link (RGAA glossary, « Contexte du lien »), each named as the glossary names it. */
function contextNote(c: LinkContext): string {
  const say = (label: string, text: string | undefined): string => (text ? ` ${label}=${quoted(text, 160)}` : "");
  return [
    say("sentence", c.sentence),
    say("paragraph", c.paragraph),
    ...c.items.map((text) => say("list-item", text)),
    say("cell", c.cell),
    ...c.headers.map((text) => say("header-cell", text)),
  ].join("");
}

/** The name of a link close by that leads to the same address: the text link of a card whose image
 *  link says nothing. */
function neighbourTo(d: Doc, el: El, href: string): string | undefined {
  if (!href || href === "#") return undefined;
  const named = linksTo(d, href).filter((o) => o !== el && accessibleName(o, d).trim());
  for (const around of ancestors(el).slice(0, 3)) {
    const twin = named.find((o) => ancestors(o).includes(around));
    if (twin) return collapsed(accessibleName(twin, d));
  }
  return undefined;
}
const linksByTarget = new WeakMap<Doc, Map<string, El[]>>();
/** The links of a page that lead to one address, listed once for the page. */
function linksTo(d: Doc, href: string): El[] {
  let known = linksByTarget.get(d);
  if (!known) {
    known = new Map();
    for (const el of d.elements.filter(isLink)) {
      const to = linkTarget(el);
      const same = known.get(to);
      if (same) same.push(el);
      else known.set(to, [el]);
    }
    linksByTarget.set(d, known);
  }
  return known.get(href) ?? [];
}

const VISUALLY_HIDDEN = /(?:^|[-_ ])(sr-only|visually-hidden|screen-reader|fr-sr-only)(?:[-_ ]|$)/i;
/** The ARIA attributes whose value is a word that says what the element is or the state it is in. */
const ARIA_TOKENS = new Set(
  "hidden expanded pressed selected checked current disabled haspopup invalid live atomic modal multiselectable orientation readonly required sort roledescription"
    .split(" ")
    .map((a) => `aria-${a}`),
);

export const SUBJECTS: Record<string, Subject> = {
  // Every image-like element, the alternative it carries and the context it is judged in (#248).
  images: (docs) => docs.flatMap(imagesOf),

  // Links (src/links.ts), and the <area href> test 6.1.2 counts among the image links: text, name,
  // destination, and each context the glossary allows a link to be read with. Class = (text, name,
  // href, context), the preceding heading left out: the links of a footer have another one on each page.
  links: (docs) =>
    docs.flatMap((d) =>
      d.elements
        .filter((e) => isLink(e) || (e.tag === "area" && attr(e, "href") !== undefined))
        .map((e) => {
          const href = linkTarget(e);
          const kind = linkKind(e, d);
          const name = collapsed(accessibleName(e, d));
          // Said only when the text does not say it: an image, an aria-label, or nothing at all.
          // A name the source cannot show (a component, a binding) is neither.
          const unnamed = e.tag === "area" ? name === "" : isUnnamedLink(e, d);
          const twin = unnamed ? neighbourTo(d, e, href) : undefined;
          const calls =
            name === t(d, e, Infinity) && !unnamed
              ? ""
              : name
                ? ` name=${quoted(name, 80)}`
                : !unnamed
                  ? ""
                  : ` NO NAME${twin ? ` (a neighbouring link to the same address is named ${quoted(twin, 60)}: one link holding both would do)` : ""}`;
          const context = contextNote(linkContext(e, d));
          const dl = DOWNLOAD_HREF.exec(href);
          const note = dl ? ` download-format=${dl[1]!.toLowerCase()} (naming the format, e.g. "(PDF)", is a recommendation — not an NC)` : "";
          const named = ["aria-label", "aria-labelledby", "title"]
            .filter((a) => attr(e, a) !== undefined)
            .map((a) => ` ${a}="${(attr(e, a) ?? "").slice(0, 60)}"`)
            .join("");
          const owner = e.tag === "area" ? "link" : controlOwner(e, d);
          const role =
            owner !== "link"
              ? ` role="${roleOf(e)}": exposed as a component, its name is RGAA 7.1's rather than 6.1's or 6.2's`
              : e.tag === "a"
                ? ""
                : e.tag === "area"
                  ? " image-map zone"
                  : ` role="link" on <${e.tag}>`;
          const test = kind === "text" ? "" : ` ${kind} link (${LINK_KIND_TEST[kind]})`;
          return h(
            d,
            e,
            `text="${t(d, e)}"${calls}${named}${role}${test} href="${href}" under="${nearestHeading(d, e) ?? ""}"${context}${note}`,
            // Every attribute test 6.1.5 compares with the visible text is in it, whole: two links that
            // differ by their title alone are two questions. An aria-labelledby is there by its text
            // (the name), since its ids change from a page to the next.
            `link|${t(d, e, Infinity)}|${name === t(d, e, Infinity) ? "" : name}|${["aria-label", "title", "xlink:title"].map((a) => attr(e, a) ?? "").join("|")}|${href}|${context}${told(
              {
                // The kind of link is the test that judges it (6.1.1 to 6.1.4), and the role its criterion.
                kind: kind === "text" ? undefined : kind,
                role: owner === "link" ? undefined : `${owner} ${roleOf(e)}`,
                under: owner === "link" ? headingThatTells(d, e, name, href) : undefined,
              },
            )}`,
          );
        }),
    ),

  // RGAA 10.6: the links that sit in a text, what marks them at rest, and what the states add. A
  // menu, a skip link or a link alone on its line has no surrounding text and is not here.
  textLinks: (docs) =>
    docs.flatMap((d) =>
      d.elements.flatMap((e) => {
        const link = textLink(e, d);
        if (!link) return [];
        const { marks, ratio } = link;
        const state = (name: string, s: StateCue): string =>
          `; on ${name}: ${s.cue === "yes" ? "something other than colour changes" : s.cue === "no" ? "NOTHING but colour" : "not known"}${s.rules.length ? ` (${s.rules.join(" | ")})` : ""}`;
        const measured =
          marks === undefined
            ? "styles not captured: whether something other than colour marks it is not known"
            : marks.length
              ? `marked at rest by ${marks.join(", ")}`
              : `NO mark other than colour at rest; ${ratio === undefined ? "contrast with the surrounding text not measured" : `${formatRatio(ratio)}:1 against the surrounding text${ratio <= 1.02 ? " (the SAME colour: 10.6 covers it)" : ""}`}${state("hover", link.hover)}${state("focus", link.focus)}`;
        return [h(d, e, `link in a text: ${quoted(link.line, 200)} — ${measured}`, `textlink|${t(d, e)}|${linkTarget(e)}|${measured}`)];
      }),
    ),

  // Literal inline colour pairs — the statically visible subset of contrast.
  colourPairs: (docs) =>
    docs.flatMap((d) =>
      d.elements
        .filter((e) => {
          const st = parseInlineStyle(attr(e, "style") ?? "");
          return st.has("color") || st.has("background-color") || st.has("background");
        })
        .map((e) => {
          const st = parseInlineStyle(attr(e, "style") ?? "");
          const fg = st.get("color") ?? "?";
          const bg = st.get("background-color") ?? st.get("background") ?? "?";
          // The size and the weight of the text say which ratio it needs (3.2.1 to 3.2.4).
          const type = ["font-size", "font-weight", "font"].flatMap((p) => (st.get(p) ? [` ${p}=${st.get(p)}`] : [])).join("");
          return h(d, e, `color=${fg} background=${bg}${type}`, `colour|${fg}|${bg}${type}`);
        }),
    ),

  // Headings, labels, legends and captions — the text judged for descriptiveness.
  // WCAG 2.4.6 is « Headings AND Labels », so its subject carries both.
  headings: (docs) => headingAnchors(docs, ["h1", "h2", "h3", "h4", "h5", "h6", "label", "legend", "caption"]),

  // The heading outline and nothing else — <h1>–<h6> and `role="heading"`, every element RGAA
  // 9.1's tests name. 9.1 used `headings` and its brief listed every <label> in scope (#222).
  // Each with what 9.1.2 judges it on, and beside them what 9.1.3 asks for: the passages shown as
  // titles that no heading marks up (#263).
  headingOutline: (docs) => docs.flatMap(headingOutlineOf),

  // The groups of fields, each with the legend or the name a browser gives it and the labels of what it
  // groups: what 11.5, 11.6 and 11.7 are about. Two questions with the same answers, « Oui » and « Non »,
  // are told apart by their legend alone.
  fieldGroups: (docs) => docs.flatMap(fieldGroupsOf),

  // Form controls and the label/placeholder/instruction attached to them.
  controls: (docs) =>
    docs.flatMap((d) =>
      d.elements.filter(isFormField).map((e) => {
        const native = (CONTROL_TAGS as readonly string[]).includes(e.tag) || FIELD_TAGS.has(e.tag);
        const labelledBy = labelledByText(d, e);
        const { note, finding } = labelEvidence(d, e);
        const required = attr(e, "required") !== undefined || attr(e, "aria-required") === "true";
        const help = referredText(d, e, "aria-describedby");
        const options = e.tag === "select" ? optionsOf(d, e) : "";
        return h(
          d,
          e,
          `<${e.tag}${attr(e, "type") ? ` type="${attr(e, "type")}"` : ""}${native ? "" : ` role="${roleOf(e)}"`}> label="${labelFor(d, e)}" placeholder="${attr(e, "placeholder") ?? ""}" aria-label="${attr(e, "aria-label") ?? ""}" aria-labelledby="${attr(e, "aria-labelledby") ?? ""}"${labelledBy !== undefined ? ` labelledby-text="${labelledBy}"` : ""} title="${attr(e, "title") ?? ""}" required=${required} describedby="${attr(e, "aria-describedby") ?? ""}"${help ? ` describedby-text="${help.slice(0, 80)}"` : ""}${options ? ` options: ${options.slice(0, 160)}${options.length > 160 ? "…" : ""}` : ""}${note}`,
          // EVERY naming mechanism is part of the identity (#130). The class used to be the
          // `<label>` text and the `name` only, so on a step whose fields are named by
          // `aria-labelledby` — no <label>, no name — every field collapsed into one class with
          // a step-1 `aria-label` field and travelled as its `alsoAt`: the labels 11.2/11.4/11.5
          // are ruled on were never shown.
          `control|${e.tag}|${attr(e, "type") ?? roleOf(e)}|${labelFor(d, e)}|${attr(e, "name") ?? ""}|${attr(e, "aria-label") ?? ""}|${labelledBy ?? attr(e, "aria-labelledby") ?? ""}|${attr(e, "title") ?? ""}|${attr(e, "placeholder") ?? ""}${finding ? `|${finding}` : ""}${told(
            {
              required,
              label: rest(labelFor(d, e, Infinity), 40),
              help: help && digest(help),
              options: options && digest(options),
            },
          )}`,
          labelElementTokens(d, e),
        );
      }),
    ),

  // Buttons — the subject of RGAA 11.9 (« l'intitulé de chaque bouton est-il pertinent ? »),
  // which used to read `controls` and so was never shown a single button. Every button is listed,
  // each saying what activates it, so the judge sees which ones are another criterion's.
  buttons: (docs) => docs.flatMap((d) => d.elements.filter(isButton).map((e) => buttonAnchor(d, e))),

  // RGAA 7.1.3 (« le composant possède un nom pertinent ») — the buttons a script drives, with the
  // state they expose. A button with no ARIA and no inline handler reached no subject of 7.1.
  scriptButtons: (docs) => docs.flatMap((d) => d.elements.filter((e) => isButton(e) && !isFormButton(e, d)).map((e) => buttonAnchor(d, e))),

  // The `autocomplete` token a field carries — the subject of "identify input purpose".
  autocomplete: (docs) =>
    docs.flatMap((d) =>
      elementsByTag(d, ...CONTROL_TAGS).map((e) => {
        // What the field asks for is in its label; its `name` is a convenience of the code.
        const label = fieldName(d, e);
        return h(
          d,
          e,
          `<${e.tag} type="${attr(e, "type") ?? ""}" name="${attr(e, "name") ?? ""}"> label="${label.slice(0, 60)}" autocomplete="${attr(e, "autocomplete") ?? ""}" — does this field collect data ABOUT THE USER?`,
          `autocomplete|${attr(e, "type") ?? ""}|${attr(e, "name") ?? ""}|${attr(e, "autocomplete") ?? ""}${told({ label })}`,
        );
      }),
    ),

  // What the forms said once they refused an entry, and how the help is worded.
  formErrors: (docs) => replayedErrors(docs, describeField, true),
  errorHelp: (docs) => replayedErrors(docs, describeHelp, true),

  // Error messaging and its association with the offending field.
  errors: (docs) =>
    docs.flatMap((d) => [
      ...d.elements
        .filter((e) => attr(e, "aria-invalid") !== undefined || attr(e, "aria-errormessage") !== undefined)
        .map((e) => {
          const name = fieldName(d, e);
          const text = ["aria-errormessage", "aria-describedby"].flatMap((a) => referredText(d, e, a) || []).join(" ");
          return h(
            d,
            e,
            `<${e.tag}> name="${name.slice(0, 60)}" aria-invalid="${attr(e, "aria-invalid") ?? ""}" aria-errormessage="${attr(e, "aria-errormessage") ?? ""}" aria-describedby="${attr(e, "aria-describedby") ?? ""}"${text ? ` text="${text.slice(0, 120)}"` : ""}`,
            `errorstate|${attr(e, "aria-invalid") ?? ""}|${attr(e, "aria-errormessage") ?? ""}|${attr(e, "aria-describedby") ?? ""}${told({ name, text: text && digest(text) })}`,
          );
        }),
      ...d.elements
        .filter((e) => STATUS_CLASS.test(attr(e, "class") ?? "") && ancestors(e).some((a) => a.tag === "form"))
        .map((e) => h(d, e, `error/status text in a form: "${t(d, e, 60)}"`, `errortext|${t(d, e, Infinity)}`)),
    ]),

  // Structure conveyed by markup: the outline, tables, lists, and div-presented pairs.
  structure: (docs) =>
    docs.flatMap((d) => [
      ...elementsByTag(d, "h1", "h2", "h3", "h4", "h5", "h6", "table", "ul", "ol", "dl").map((e) =>
        h(d, e, `<${e.tag}> "${t(d, e, 50)}"`, `structure|${e.tag}|${t(d, e, 50)}`),
      ),
      ...keyValuePairs(d).map((p) =>
        h(
          d,
          p.key,
          `key/value pair — label="${p.label}" value="${p.value}" (div-presented field? verify the relationship isn't only visual — RGAA 8.9/9.3)`,
          `kv|${p.label}|${p.value}`,
        ),
      ),
    ]),

  // RGAA 8.9.1 — a paragraph with nothing in it, which its methodology names when it makes a
  // margin. What it is FOR is not in the markup, so it is shown, never charged.
  emptyBlocks: (docs) =>
    docs.flatMap((d) =>
      emptyParagraphs(d).map((e) => {
        const around = (e.parent?.children ?? []).filter((c): c is El => c.type === "element");
        const at = around.indexOf(e);
        const [before, after] = [around[at - 1], around[at + 1]].map((x) => (x ? `<${selectorFor(x)}>` : "nothing"));
        const hooks = Object.keys(e.attribs).filter((a) => a === "id" || a.startsWith("data-"));
        return h(
          d,
          e,
          `empty <p> (white space only) between ${before} and ${after}, role="${attr(e, "role") ?? ""}" — is it a spacer?${hooks.length ? ` It carries ${hooks.join(", ")}: check that no script fills it.` : ""}`,
          `emptyblock|${attr(e, "class") ?? ""}|${attr(e, "role") ?? ""}|${hooks.length > 0}`,
        );
      }),
    ),

  // Tables, with the parts that decide whether they are data or layout.
  tables: (docs) =>
    docs.flatMap((d) =>
      // <table>, and the ARIA tables 5.6/5.7 name outright (role="columnheader"/"rowheader").
      d.elements
        .filter((e) => e.tag === "table" || ["table", "grid", "treegrid"].includes(roleOf(e)))
        .map((e) => {
          const caption = e.children.find((c): c is El => c.type === "element" && c.tag === "caption");
          const inside = (x: El) => ancestors(x).includes(e);
          const ths = d.elements.filter((x) => inside(x) && (x.tag === "th" || ["columnheader", "rowheader"].includes(roleOf(x))));
          const scoped = ths.filter((x) => attr(x, "scope") !== undefined).length;
          const ids = ths.filter((x) => attr(x, "id") !== undefined).length;
          const headers = d.elements.filter((x) => inside(x) && attr(x, "headers") !== undefined).length;
          const named = attr(e, "aria-label") ?? attr(e, "aria-labelledby") ?? attr(e, "title") ?? "";
          const help = referredText(d, e, "aria-describedby");
          const heads = tableHeaders(d, e);
          // With no header cell, what it holds is all that says what it is.
          const text = ths.length ? "" : rt(d, e, Infinity);
          return h(
            d,
            e,
            `<${e.tag}${e.tag === "table" ? "" : ` role="${roleOf(e)}"`}> caption="${caption ? t(d, caption, 40) : ""}" name="${named.slice(0, 40)}" role="${attr(e, "role") ?? ""}" th=${ths.length} (scope=${scoped}, id=${ids}) cells-with-headers=${headers} summary="${attr(e, "summary") ?? ""}" describedby="${attr(e, "aria-describedby") ?? ""}"${help ? ` describedby-text="${help.slice(0, 80)}"` : ""}${text ? ` text="${text.slice(0, 80)}"` : ""}${heads.note} — data table or layout?`,
            `table|${caption ? t(d, caption, Infinity) : ""}|${named}|${attr(e, "summary") ?? ""}|${attr(e, "role") ?? ""}|${heads.cls}${told({ tag: e.tag === "table" ? undefined : e.tag, help: help && digest(help), text: text && digest(text) })}`,
          );
        }),
    ),

  // Lists and definition lists, for the technique-consistency question.
  lists: (docs) =>
    docs.flatMap((d) => [
      ...d.elements
        .filter((e) => ["ul", "ol", "dl"].includes(e.tag) || roleOf(e) === "list")
        .map((e) => {
          const items = e.children.filter((c): c is El => c.type === "element").length;
          const role = (attr(e, "role") ?? "").trim();
          const kind = role ? `<${e.tag} role="${role}">` : `<${e.tag}>`;
          return h(
            d,
            e,
            `${kind} items=${items} first="${t(d, e, 40)}"`,
            `list|${e.tag}|${items}|${t(d, e, 40)}${told({ role: role === "list" ? undefined : role })}`,
          );
        }),
      // …and the list drawn without list markup, which is the one 9.3.1 fails on.
      ...d.elements
        .filter(looksLikeList)
        .concat(bulletParagraphRuns(d))
        .map((e) =>
          h(
            d,
            e,
            `<${e.tag}> reads as a list (lines opening on a bullet or a numeral) but is not marked up as one: "${t(d, e, 60)}" — RGAA 9.3.1/9.3.2`,
            `fakelist|${t(d, e, 60)}`,
          ),
        ),
      ...linkRuns(d).map((run) =>
        h(
          d,
          run[0]!,
          `${run.length} links follow one another with no list markup${ancestors(run[0]!).some((a) => a.tag === "nav") ? ", in a <nav>" : ""}: ${run
            .slice(0, 8)
            .map((e) => `"${t(d, e, 30)}"`)
            .join(", ")} — do they read as a list (a menu is one, RGAA 9.3.1), or as separate links?`,
          `linkrun|${run.map((e) => t(d, e, 30)).join("|")}`,
        ),
      ),
    ]),

  // Landmarks and the navigation structure that lets a user bypass repeated blocks.
  landmarks: (docs) =>
    docs.flatMap((d) => [
      ...elementsByTag(d, "header", "nav", "main", "footer", "aside", "form", "section", "search")
        .concat(d.elements.filter((e) => ["banner", "navigation", "main", "contentinfo", "complementary", "search", "region"].includes(attr(e, "role") ?? "")))
        .filter((e, i, a) => a.indexOf(e) === i)
        .map((e) => {
          const by = referredText(d, e, "aria-labelledby");
          return h(
            d,
            e,
            `<${e.tag}> role="${attr(e, "role") ?? ""}" aria-label="${attr(e, "aria-label") ?? ""}" aria-labelledby="${attr(e, "aria-labelledby") ?? ""}"${by ? ` labelledby-text="${by.slice(0, 80)}"` : ""}`,
            `landmark|${e.tag}|${attr(e, "role") ?? ""}|${attr(e, "aria-label") ?? ""}${told({ by })}`,
          );
        }),
      ...inPageLinks(d),
    ]),

  // RGAA 9.2 — the document's structure TAGS, and only the tags: an ARIA wrapper is listed as what
  // it is, so that nobody counts role="main" as a second <main>.
  structureTags: (docs) =>
    docs.flatMap((d) => {
      const shown = shownIn(d);
      const tags = ["header", "nav", "main", "footer"];
      const els = elementsByTag(d, ...tags);
      const out = els.map((e) => {
        const inside = ancestors(e).find((a) => [...tags, "article", "aside", "section"].includes(a.tag));
        const links = e.tag === "nav" ? `, ${elementsByTag(d, "a").filter((a) => ancestors(a).includes(e)).length} link(s)` : "";
        const name = attr(e, "aria-label") ? ` aria-label="${attr(e, "aria-label")}"` : "";
        const place = inside ? `inside <${inside.tag}>` : "at page level";
        return h(d, e, `<${e.tag}> tag${name}, ${place}${links} — ${SHOWN[shown(e)]}`, `structure|${e.tag}|${name}|${place}|${shown(e)}`);
      });
      const native: Record<string, string> = { banner: "header", navigation: "nav", main: "main", contentinfo: "footer" };
      for (const e of d.elements) {
        const tag = native[(attr(e, "role") ?? "").trim().toLowerCase()];
        if (!tag || e.tag === tag) continue;
        out.push(
          h(
            d,
            e,
            `<${e.tag} role="${attr(e, "role")}"> — an ARIA role, not a <${tag}> tag: it neither replaces nor doubles one — ${SHOWN[shown(e)]}`,
            `structure-role|${e.tag}|${attr(e, "role")}|${shown(e)}`,
          ),
        );
      }
      const body = elementsByTag(d, "body")[0];
      if (body) {
        const mains = shownMainTags(d, shown);
        const count = tags.map((tag) => `<${tag}> ${els.filter((e) => e.tag === tag).length}`).join(", ");
        const which = mains.length > 1 ? ` (${mains.map((m) => selectorFor(m.el)).join(", ")})` : "";
        const note = `structure tags of the page: ${count}; <main> tags not hidden: ${mains.length}${which}; doctype: ${doctypeOf(d) || "none found"}`;
        out.push(h(d, body, note, `structure-count|${note}`));
      }
      return out;
    }),

  // RGAA 12.6 — the zones it names, each with what 12.6.1 accepts for it: any ONE of a landmark, a
  // heading, a hide button, a skip link, a quick access link. Including the search with no
  // landmark at all, which no list of landmarks could show, and the zones this state hides.
  contentZones: (docs) =>
    docs.flatMap((d) => {
      const zones = contentZones(d);
      const shown = shownIn(d);
      const out = zones.map((z) => {
        const { note, cls } = zoneMechanisms(d, z);
        const what = z.landmark ? `${z.kind} zone` : `${z.kind} zone with no landmark`;
        const name = z.name === undefined ? "no name" : `name "${z.name.slice(0, 60)}"`;
        const twins = z.twins.length ? `; the same zone is also exposed by ${z.twins.map(selectorFor).join(", ")} (redundant, not a failure)` : "";
        return h(
          d,
          z.el,
          `${what}: <${z.el.tag}>, ${name}, ${SHOWN[z.shown]}; 12.6.1: ${note}${twins}`,
          `zone|${what}|${z.el.tag}|${z.name ?? ""}|${z.shown}|${cls}|${z.twins.length}`,
        );
      });
      const body = elementsByTag(d, "body")[0];
      if (body) {
        const kinds = ["banner", "navigation", "main", "contentinfo", "search"] as const;
        const count = kinds.map((kind) => {
          const distinct = landmarkZones(d, kind, shown).length + zones.filter((z) => z.kind === kind && !z.landmark && z.shown !== "no").length;
          const hidden = zones.filter((z) => z.kind === kind && z.shown === "no").length;
          return `${kind} ${distinct}${hidden ? ` (+${hidden} hidden)` : ""}`;
        });
        const note = `zones of the page: ${count.join(", ")} — a kind at 0 may still be there with neither tag nor role: look for it on the page`;
        out.push(h(d, body, note, `zone-count|${note}`));
      }
      return [...out, ...inPageLinks(d)];
    }),

  // Every mechanism that leads to a page — the subject of "multiple ways".
  navMechanisms: (docs) =>
    docs.flatMap((d) => [
      ...elementsByTag(d, "nav").map((e) =>
        h(
          d,
          e,
          `<nav> aria-label="${attr(e, "aria-label") ?? ""}" links=${elementsByTag(d, "a").filter((a) => ancestors(a).includes(e)).length}`,
          `nav|${attr(e, "aria-label") ?? ""}`,
        ),
      ),
      ...elementsByTag(d, ...CONTROL_TAGS)
        .filter(
          (e) => (attr(e, "type") ?? "") === "search" || /search|recherch/i.test(`${attr(e, "name") ?? ""} ${attr(e, "id") ?? ""} ${attr(e, "class") ?? ""}`),
        )
        .map((e) => h(d, e, `search field — one of the "multiple ways" mechanisms`, `search|${attr(e, "name") ?? ""}`)),
      // A site map by its address or its name. `index` used to be in the address pattern, and
      // every brand link to `index.html` was presented as the site map.
      ...elementsByTag(d, "a")
        .filter((e) => /plan[-_]du[-_]site|sitemap|site[-_]map/i.test(attr(e, "href") ?? "") || /\bplan du site\b|\bsite ?map\b/i.test(t(d, e, 60)))
        .map((e) => h(d, e, `site map / index link text="${t(d, e, 40)}" href="${attr(e, "href")}"`, `sitemap|${attr(e, "href")}`)),
    ]),

  // The repeated blocks whose ORDER must not change from page to page.
  //
  // The class is the block's CONTENT — its tag, its place among the page's repeated blocks and
  // the order of its links — never the page it was read on (#222). It used to be one class per
  // page, so every page was its own class: 12.2 listed 66 classes for three blocks on the
  // full-audit fixture. Keyed on content, the same header on twenty pages is one class whose
  // `alsoAt` names each page's capture, and a page whose block differs — another order, another
  // place — is a class of its own: « same relative order everywhere » reads as one class per
  // block, and every departure from it shows up as an extra class.
  repeatedBlocks: (docs) =>
    docs.flatMap((d) => {
      const blocks = elementsByTag(d, "header", "nav", "footer");
      return blocks.map((e, i) => {
        const order = elementsByTag(d, "a")
          .filter((a) => ancestors(a).includes(e))
          .map((a) => t(d, a, 24))
          .slice(0, 20)
          .join(" › ");
        const place = `${i + 1}/${blocks.length}`;
        return h(d, e, `<${e.tag}> block ${place} order: ${order}`, `repeated|${e.tag}|${place}|${order}`);
      });
    }),

  // Elements whose ARIA name, role or state is authored rather than native. The class holds the name and
  // the states, which are the question; the ids and the figures move from a page to the next.
  aria: (docs) =>
    docs.flatMap((d) =>
      d.elements
        .filter((e) => attr(e, "role") !== undefined || Object.keys(e.attribs).some((k) => k.startsWith("aria-")))
        .map((e) => {
          const keys = Object.keys(e.attribs)
            .filter((k) => k.startsWith("aria-"))
            .sort();
          const role = attr(e, "role") ?? "";
          const named = role || keys.some((k) => k.startsWith("aria-label"));
          const name = named ? collapsed(nameInRole(e, d, roleOf(e))) : "";
          return h(
            d,
            e,
            `<${e.tag}> role="${role}" ${keys.map((k) => `${k}="${attr(e, k)!.slice(0, 60)}"`).join(" ")}${name ? ` accessible-name="${name.slice(0, 80)}"` : ""}`,
            `aria|${e.tag}|${role}|${keys.join(",")}${told({ name, ...Object.fromEntries(keys.filter((k) => ARIA_TOKENS.has(k)).map((k) => [k, attr(e, k)])) })}`,
          );
        }),
    ),

  // Live regions and the async feedback that must reach them.
  liveRegions: (docs) =>
    docs.flatMap((d) => {
      const isRegion = (e: El) => attr(e, "aria-live") !== undefined || ["status", "alert", "log"].includes((attr(e, "role") ?? "").trim().toLowerCase());
      return [
        ...d.elements.filter(isRegion).map((e) => {
          const text = rt(d, e, Infinity);
          return h(
            d,
            e,
            `aria-live="${attr(e, "aria-live") ?? ""}" role="${attr(e, "role") ?? ""}"${text ? ` text="${text.slice(0, 80)}"` : ""}`,
            `live|${attr(e, "aria-live") ?? ""}|${attr(e, "role") ?? ""}${told({ text: text && digest(text) })}`,
          );
        }),
        ...d.elements
          .filter((e) => !isRegion(e) && STATUS_CLASS.test(`${attr(e, "class") ?? ""} ${attr(e, "id") ?? ""}`) && e.tag !== "form")
          .map((e) =>
            h(
              d,
              e,
              `status-like <${e.tag}> id="${attr(e, "id") ?? ""}" class="${(attr(e, "class") ?? "").slice(0, 40)}" — verify async feedback is announced (role=status/alert or aria-live)`,
              `statusclass|${(attr(e, "class") ?? "").slice(0, 40)}|${attr(e, "id") ?? ""}`,
            ),
          ),
        // A script writing text into the page is where a status message comes from, marked up
        // or not — and the unmarked one is precisely what 7.5 fails.
        ...linesOf(d, /\.(?:textContent|innerText|innerHTML)\s*=|\.(?:append|prepend|insertAdjacentHTML|replaceChildren)\s*\(/).map((l) =>
          hAt(
            d,
            l.line,
            "script",
            `script writes into the page — is this a status message, and is its container a live region? ${l.text}`,
            `statuswrite|${l.text}`,
          ),
        ),
      ];
    }),

  statusMessages: replayedMessages,

  // Explicit tab order, dialogs, and the SPA signals that decide focus restitution.
  focusOrder: (docs) => {
    const replayed = docs.flatMap((d) => (d.signals?.probes?.dialogs ?? []).map((o) => o.selector));
    return docs.flatMap((d) => {
      const out: Harvested[] = [
        ...d.elements
          .filter((e) => attr(e, "tabindex") !== undefined)
          .map((e) => h(d, e, `tabindex="${attr(e, "tabindex")}"`, `tabindex|${attr(e, "tabindex")}`)),
        ...elementsByTag(d, "dialog")
          .concat(d.elements.filter((e) => attr(e, "role") === "dialog"))
          .filter((e, i, a) => a.indexOf(e) === i)
          .map((e) =>
            h(
              d,
              e,
              `<${e.tag} role="${attr(e, "role") ?? ""}"> — verify focus moves in on open and is restored to the trigger on close${isCapture(d) && !replayed.some((s) => isNamed(e, s)) ? " (NOT measured: no journey in these captures opens it)" : ""}`,
              `dialog|${e.tag}|${accessibleName(e, d)}`,
            ),
          ),
      ];
      const rl = lineOf(d, ROUTER_IMPORT);
      if (rl !== undefined)
        out.push(hAt(d, rl, "import", "client-router import — verify page title + focus are restored on partial (SPA) navigation", "router"));
      return out;
    });
  },
  dialogs: replayedDialogs,
  displacedStops,

  // Focusable inventory plus the handlers that can hold focus — the keyboard-trap subject.
  focusables: (docs) =>
    docs.flatMap((d) => [
      ...elementsByTag(d, "iframe", "object", "embed").map((e) =>
        h(
          d,
          e,
          `<${e.tag}> title="${attr(e, "title") ?? ""}" src="${(attr(e, "src") ?? "").slice(0, 60)}" — can focus LEAVE this embedded content with the keyboard alone?`,
          `embed|${e.tag}|${attr(e, "src") ?? ""}`,
        ),
      ),
      ...elementsByTag(d, "dialog")
        .concat(d.elements.filter((e) => attr(e, "role") === "dialog" || attr(e, "aria-modal") === "true"))
        .filter((e, i, a) => a.indexOf(e) === i)
        .map((e) =>
          h(
            d,
            e,
            `modal container <${e.tag}> aria-modal="${attr(e, "aria-modal") ?? ""}" — can the keyboard leave it, by a close control Tab reaches or a key the user is told of?`,
            `modal|${e.tag}|${attr(e, "aria-modal") ?? ""}|${accessibleName(e, d)}`,
          ),
        ),
      ...linesOf(d, /preventDefault\(\)/).map((l) => hAt(d, l.line, "handler", `preventDefault in a handler: ${l.text}`, `preventDefault|${l.text}`)),
    ]),

  // Language changes inside a page.
  //
  // The absence of a `lang` attribute proves NOTHING here, which is why this criterion has no
  // applicability predicate: a page with no `lang` anywhere is either a page with no change of
  // language (conforming) or a page whose foreign passages are all unmarked (failing), and
  // those are opposite verdicts. So the harvest cannot just list `lang` attributes — it has to
  // hand over the CANDIDATES too, or the agent is asked to rule on an empty set.
  //
  // Three things go in: the language each page declares, every element-level override, and
  // every text run carrying a word from a foreign lexicon. The lexicon is a lead, never a
  // verdict — "email", "test" and "sprint" are French usage now, and the decision protocol
  // already exempts proper nouns, technical terms and words that entered the vernacular.
  langParts: (docs) =>
    docs.flatMap((d) => [
      ...elementsByTag(d, "html").map((e) =>
        h(
          d,
          e,
          `page="${pageOfDoc(d.file) ?? "source"}" declares lang="${attr(e, "lang") ?? ""}" — passages in another language must override it`,
          `declaredlang|${attr(e, "lang") ?? ""}`,
        ),
      ),
      ...d.elements
        .filter((e) => e.tag !== "html" && ownLang(e) !== undefined)
        .map((e) => h(d, e, `lang="${ownLang(e)}" text="${rt(d, e, 40)}"`, `lang|${ownLang(e)}|${digest(renderedText(d, e))}`)),
      // RENDERED text only (#129): a JSX comment, a code fragment or a framework's `<script>`
      // payload is not a passage of the page. The run is the element's OWN text, so the
      // candidate is the element that holds the phrase rather than each of its ancestors, and
      // a phrase already inside a `lang` override is marked. The text of a command is left to
      // `commandNames`: what it needs, when it was never translated, is not a `lang`.
      ...textRuns(d)
        .filter(
          ({ el: e, text }) => FOREIGN_LEXICON.test(text) && englishUnmarked(e) && !inCode(e) && !inCommand(e) && roleOf(e) !== "img" && !insideRoleImg(e),
        )
        .map(({ el: e, text }) =>
          h(
            d,
            e,
            `candidate foreign passage, NOT marked with lang: "${text.slice(0, 80)}" — a proper noun, a technical term or a word in common use is exempt; ${effectiveLang(e)}`,
            `foreign|${text}`,
          ),
        ),
    ]),

  // RGAA 8.7 — English TERMS on a page that is not in English (#183): the candidates
  // `langParts` cannot see because they carry no function word (« deep linking »). A run that
  // `langParts` already lists is left to it, so one text never becomes two candidates; a page
  // that declares English is skipped whole, since there English is the default language.
  foreignTerms: (docs) =>
    docs.flatMap((d) =>
      textRuns(d)
        .filter(
          ({ el: e, text }) => !FOREIGN_LEXICON.test(text) && englishUnmarked(e) && !inCode(e) && !inCommand(e) && roleOf(e) !== "img" && !insideRoleImg(e),
        )
        .flatMap(({ el: e, text }) => {
          const terms = englishTermsIn(text);
          if (!terms.length) return [];
          const shown = terms
            .slice(0, 3)
            .map((x) => `"${x}"`)
            .join(", ");
          return [
            h(
              d,
              e,
              `candidate English term(s) ${shown}, NOT marked with lang, in "${text.slice(0, 80)}" — a lead, not an NC: exempt when the word is in the French dictionary or in common use and its pronunciation causes no misunderstanding (RGAA 8.7, particular cases); ${effectiveLang(e)}`,
              `foreignterm|${terms.join("+")}|${text.slice(0, 40)}`,
            ),
          ];
        })
        .slice(0, 20),
    ),

  // RGAA 8.7 — THE COMMANDS, BY THE NAME THEY EXPOSE (#251). « Start animation » on a French page
  // sits in an aria-label a script wrote, where no text run goes, and no list of English words
  // would have it: so every command is handed over with its name, the text it shows and the
  // language it is read in, and the judge reads them. A lexicon only FLAGS the ones it knows.
  // A link is listed only when flagged by a name its text does not show: the links have their own
  // criterion, and a page has hundreds. A name the source cannot know, the browser's own default
  // one, and a name with no word in it (« › », « 1 ») say nothing about language.
  commandNames: (docs) =>
    docs.flatMap((d) =>
      d.elements.flatMap((e) => {
        const command = isCommand(e);
        if ((!command && !(e.tag === "a" && attr(e, "href") !== undefined)) || inNonRendered(e) || insideRoleImg(e)) return [];
        const written = (s: string): string => (d.kind === "html" ? s : stripExpressions(s)).replace(/\s+/g, " ").trim();
        const input = e.tag === "input";
        const value = input && attr(e, "type")?.trim().toLowerCase() !== "image" ? written(attr(e, "value") ?? "") : "";
        const shown = input ? value : shownText(d, e);
        const named = ["value", "alt", "title", "aria-label", "aria-labelledby"].some((a) => (attr(e, a) ?? "").trim() !== "");
        const name = input && !named ? "" : written(accessibleName(e, d));
        if (!/\p{L}{2}/u.test(`${name} ${shown}`)) return [];
        const text = `${name} ${shown}`;
        const english =
          englishUnmarked(e) &&
          !descendants(e).some((c) => primaryLang(ownLang(c)) === "en") &&
          (FOREIGN_LEXICON.test(text) || englishTermsIn(text).length > 0);
        if (!command && (!english || name === shown)) return [];
        const marked = [...new Set(descendants(e).flatMap((c) => ownLang(c) ?? []))].map((l) => `, contains lang="${l}"`).join("");
        const role = roleOf(e);
        return [
          h(
            d,
            e,
            `${command ? "command" : "link"} <${e.tag}>${role ? ` role="${role}"` : ""} accessible-name="${name.slice(0, 80)}" visible-text="${shown.slice(0, 80)}"; ${effectiveLang(e)}${marked}${english ? " — reads as English, a lead, not an NC: an interface label meant to be in the page's language has to be TRANSLATED, a lang would not fix it" : ""}`,
            `command|${e.tag}|${role}|${name}|${shown}|${primaryLang(ownLang(langSource(e) ?? e))}${marked}`,
          ),
        ];
      }),
    ),

  // The document's own language declaration.
  // THE LANGUAGE CODE THAT IS ACTUALLY THERE — RGAA 8.4's own subject, and NOT `docLang`.
  //
  // 8.3 and 8.4 read the same element and ask opposite questions. 8.3 (« la page a-t-elle une
  // langue par défaut ? ») is about the `<html>` element, and its subject must be present even
  // when the attribute is missing — that absence IS its non-conformity. 8.4 (« POUR CHAQUE PAGE
  // AYANT UNE LANGUE PAR DÉFAUT, le code est-il pertinent ? ») is about the code, and on a page
  // that declares none the criterion has, in the referential's own words, nothing to be about.
  //
  // Sharing `docLang` made 8.4 unclosable exactly there: the subject was seen (the `<html>`
  // element is always seen), so absence could never be concluded, and 8.4 is `judgment: true`
  // so silence never earned it a `C` either. Measured on tests/fixtures/realworld: one page
  // declares no language — that is its seeded 8.3 defect — and 8.4 stayed « à évaluer » on it
  // for ever, on every run, with nothing any adjudicator could read.
  //
  // Same correction as 13.2 and 7.4 further down: the refusal was right about the rule and
  // wrong about the SUBJECT.
  //
  // …and on a page whose root declares nothing, the codes are those its texts carry: « sur l'élément
  // racine html ou sur chaque élément de la page concerné » (glossary, « Langue par défaut »). Read
  // where 8.3 reads them (src/document-identity.ts), so that what satisfies one is judged by the other.
  declaredLang: (docs) =>
    docs.flatMap((d) => {
      const own = defaultLanguage(d)?.carriers ?? [];
      // An attribute its doctype does not support (xml:lang in HTML5, lang in XHTML 1.1) gives the page
      // no default language, which is 8.3's to say. It is a code.
      const root = elementsByTag(d, "html")[0];
      const other = root && !own.length ? ["lang", "xml:lang"].map((n) => (attr(root, n) ?? "").trim()).find(Boolean) : undefined;
      return [...own, ...(root && other ? [{ el: root, code: other }] : [])].map(({ el, code }) => {
        const shown = code || "(set when the page is rendered)";
        const body = el.tag === "html" ? (elementsByTag(d, "body")[0] ?? el) : el;
        const note = `<${el.tag} lang="${shown}"> "${rt(d, body, 60)}" — is this code the language the content is actually written in?`;
        return h(d, el, note, `declaredlang|${code}|${digest(renderedText(d, body))}`);
      });
    }),

  docLang: (docs) =>
    docs.flatMap((d) =>
      elementsByTag(d, "html").map((e) =>
        h(d, e, `<html lang="${attr(e, "lang") ?? ""}"> — is it present, valid, and the language of the content?`, `doclang|${attr(e, "lang") ?? ""}`),
      ),
    ),

  // Frames, and the title each one carries. RGAA theme 2 is about nothing else: 2.1 asks
  // whether every frame HAS a title, 2.2 whether that title is pertinent. Both used to inherit
  // `aria` from WCAG 4.1.2 and be handed every ARIA attribute in the application — measured on
  // a real run, the adjudicator answered `undecidable` on both, correctly, because nothing it
  // had been shown could settle a question about `<iframe title>`.
  frames: (docs) =>
    docs.flatMap((d) =>
      elementsByTag(d, "iframe", "frame").map((e) =>
        h(
          d,
          e,
          `<${e.tag}> title="${attr(e, "title") ?? ""}" name="${attr(e, "name") ?? ""}" src="${(attr(e, "src") ?? "").slice(0, 60)}" — un titre de cadre est-il présent, et décrit-il le contenu du cadre ?`,
          `frame|${attr(e, "title") ?? ""}|${attr(e, "src") ?? ""}`,
        ),
      ),
    ),

  // The document's title, with the page it belongs to and the state that page is in, so "is it
  // pertinent?" is answerable: a search page whose title does not move with the query reads well
  // alone (#285). The state is part of the class, or the results page would collapse into the empty
  // search page that shares its title; its figures are not, they move without the title being wrong.
  docTitle: (docs) => {
    const all = docs.flatMap((d) =>
      documentTitles(d).map((e) => ({ d, e, page: pageOfDoc(d.file) ?? "source", title: t(d, e, Infinity), state: pageState(d) })),
    );
    const byTitle = new Map<string, typeof all>();
    for (const x of all) byTitle.set(x.title, [...(byTitle.get(x.title) ?? []), x]);
    return all.map(({ d, e, page, title, state }) => {
      const others = byTitle.get(title)!.filter((o) => o.state !== state);
      const shared = others.length
        ? ` — SAME title on ${others.length} other page(s) in another state: ${others
            .slice(0, 2)
            .map((o) => `${o.page} (${o.state})`)
            .join(", ")}`
        : "";
      return h(
        d,
        e,
        `page="${page}" <title>${title.slice(0, 80)}</title> — state of the page: ${state}${shared}`,
        `doctitle|${title}|${state.replace(/\d+/g, "<n>")}`,
      );
    });
  },

  // The doctype — the subject of RGAA 8.1, which maps onto no WCAG 2.2 criterion, so the pack
  // is the only place it can be named.
  //
  // Three states, deliberately kept apart. A capture's `dom.html` is documentElement.outerHTML
  // and never contains a doctype, so reading the DOM for one would report "absent" on every
  // page in the world. The capture records it beside the DOM (SnapshotMeta.doctype): present
  // is the declaration, empty is a page that genuinely had none, and ABSENT is a capture taken
  // before the field existed — which is not evidence of anything and must not read as one.
  doctype: (docs) =>
    docs.flatMap((d) => {
      const page = pageOfDoc(d.file);
      if (page !== undefined) {
        const dt = d.signals?.doctype;
        if (dt === undefined) {
          return [
            hAt(
              d,
              1,
              "doctype",
              `page="${page}" — this capture predates doctype recording, so the declaration was NOT captured. That is not evidence the page lacks one: re-record the snapshots to decide this criterion.`,
              `doctype|unrecorded`,
            ),
          ];
        }
        return [hAt(d, 1, "doctype", `page="${page}" doctype=${dt === "" ? "(none on the page)" : dt}`, `doctype|${dt}`)];
      }
      const line = lineOf(d, /<!DOCTYPE/i);
      if (line === undefined) {
        // A full HTML document with no declaration IS the 8.1.1 failure, and it has to be
        // shown to be ruled on; a fragment or a component has no doctype to carry.
        const root = elementsByTag(d, "html")[0];
        return root && d.kind === "html" ? [h(d, root, `source file declares NO doctype before <html>`, `doctype|none`)] : [];
      }
      const decl = (d.source.split("\n")[line - 1] ?? "").trim().slice(0, 80);
      return [hAt(d, line, "doctype", `source file ${decl}`, `doctype|${decl}`)];
    }),

  // A visible text label alongside an accessible name that replaces it.
  nameVsAccName: (docs) =>
    docs.flatMap((d) =>
      d.elements
        .filter((e) => INTERACTIVE_TAGS.includes(e.tag) && attr(e, "aria-label") !== undefined && t(d, e, 40).length > 0)
        .map((e) =>
          h(
            d,
            e,
            `visible="${t(d, e, 40)}" aria-label="${attr(e, "aria-label")}" — is the visible text CONTAINED in the accessible name?`,
            `namevs|${t(d, e, Infinity)}|${attr(e, "aria-label")}`,
          ),
        ),
    ),

  // Pointer, touch, gesture and drag handlers — everything a keyboard may not reach.
  pointerHandlers: (docs) =>
    docs.flatMap((d) => [
      ...d.elements
        .filter(
          (e) =>
            !INTERACTIVE_TAGS.includes(e.tag) &&
            !rendersNativeLink(d, e) && // Next's <Link href> IS an <a href> (#133)
            Object.keys(e.attribs).some((k) => /^on(click|mousedown|mouseup|mouseenter|pointerdown|touchstart)$/i.test(k)),
        )
        .map((e) => {
          // What already makes it a component, and what a keyboard does with it.
          const has = [
            ...["role", "tabindex"].flatMap((a) => (attr(e, a) !== undefined ? [`${a}="${attr(e, a)}"`] : [])),
            ...Object.keys(e.attribs)
              .filter((k) => /^on-?key(?:down|up|press)$/i.test(k))
              .map((k) => k.toLowerCase()),
          ].join(" ");
          return h(
            d,
            e,
            `<${e.tag}${has ? ` ${has}` : ""}> carries a pointer handler but is not natively interactive — keyboard equivalent?`,
            `clickable|${e.tag}|${t(d, e, 40)}${told({ has })}`,
          );
        }),
      ...linesOf(d, /\bon(?:MouseDown|PointerDown|TouchStart)\s*=/).map((l) =>
        hAt(d, l.line, "handler", `down-event handler (action must not fire on DOWN, or must be abortable): ${l.text}`, `downevent|${l.text}`),
      ),
      ...linesOf(d, /\b(?:draggable|onDragStart|useDrag|DndContext|react-beautiful-dnd|@dnd-kit)\b/).map((l) =>
        hAt(d, l.line, "drag", `drag interaction: ${l.text}`, `drag|${l.text}`),
      ),
      ...codeLinesOf(
        d,
        /\bon(?:TouchMove|GestureStart)\s*=|\b(?:pinch|swipe|hammerjs)\b|addEventListener\(\s*["'](?:touchmove|gesture\w*|pointermove)["']/i,
      ).map((l) => hAt(d, l.line, "gesture", `gesture interaction: ${l.text}`, `gesture|${l.text}`)),
      ...linesOf(d, /\b(?:devicemotion|deviceorientation|DeviceMotionEvent|DeviceOrientationEvent|Accelerometer|Gyroscope)\b/).map((l) =>
        hAt(d, l.line, "motion", `device-motion input — is there an interface alternative, and can it be switched off? ${l.text}`, `devicemotion|${l.text}`),
      ),
    ]),

  // RGAA 13.11 — « les actions déclenchées au moyen d'un dispositif de pointage sur un point
  // unique de l'écran ». Its population is EVERY single-pointer action, and a page whose actions
  // all fire on click conforms rather than being « non applicable »: the WCAG 2.5.2 predicate it
  // maps onto only proves the absence of DOWN-event handlers. So it lists the scripted handlers
  // and the native controls an action hangs on, which is what the adjudicator rules C from.
  pointerActions: (docs) =>
    docs.flatMap((d) => [
      ...d.elements
        .filter((e) => Object.keys(e.attribs).some((k) => /^on(?:click|dblclick|mousedown|mouseup|pointerdown|pointerup|touchstart|touchend)$/i.test(k)))
        .map((e) => {
          const events = Object.keys(e.attribs)
            .filter((k) => /^on(?:click|dblclick|mousedown|mouseup|pointerdown|pointerup|touchstart|touchend)$/i.test(k))
            .map((k) => k.toLowerCase());
          const down = events.some((k) => /down|start/.test(k));
          return h(
            d,
            e,
            `<${e.tag}> ${events.join(",")} "${t(d, e, 40)}" — ${down ? "fires on the DOWN event: is it abortable or undoable?" : "fires on release"}`,
            `pointer|${e.tag}|${events.join(",")}|${t(d, e, 40)}`,
          );
        }),
      ...linesOf(d, /addEventListener\(\s*["'](?:click|dblclick|mousedown|mouseup|pointerdown|pointerup|touchstart|touchend)["']/).map((l) =>
        hAt(d, l.line, "listener", `pointer listener — does the action fire on release, or can it be aborted/undone? ${l.text}`, `pointerlistener|${l.text}`),
      ),
      ...d.elements
        .filter((e) => isButton(e) && !Object.keys(e.attribs).some((k) => /^on/i.test(k)))
        .slice(0, 1)
        .map((e) => h(d, e, `native <${e.tag}> activation fires on release (click)`, `pointer|native|${e.tag}`)),
    ]),

  // The scripts a page LOADS. The code-construct criteria (12.10 shortcuts, 13.1 time limits,
  // 13.8 motion, 13.10–13.12 gestures, pointer and device motion) are decided on code the page
  // pulls in from elsewhere as often as on its inline handlers, and the audit reads markup: so
  // the adjudicator is given the address to open.
  externalScripts: (docs) =>
    docs.flatMap((d) =>
      elementsByTag(d, "script")
        .filter((e) => (attr(e, "src") ?? "").trim() !== "")
        .map((e) =>
          h(
            d,
            e,
            `external script src="${attr(e, "src")}" — not part of this file: open it to look for the construct this criterion is about`,
            `extscript|${attr(e, "src")}`,
          ),
        ),
    ),

  // Single-character keyboard shortcuts.
  shortcuts: (docs) =>
    docs.flatMap((d) => [
      ...linesOf(d, /\b(?:key|code|charCode)\s*===?\s*["'][a-zA-Z0-9]["']/).map((l) =>
        hAt(d, l.line, "shortcut", `single-character key comparison: ${l.text}`, `shortcut|${l.text}`),
      ),
      // `accesskey` is a single-character shortcut the browser binds itself — and the thing this
      // subject's « not applicable » sentence already claimed to have looked for.
      ...d.elements
        .filter((e) => attr(e, "accesskey") !== undefined)
        .map((e) => h(d, e, `accesskey="${attr(e, "accesskey")}" on <${e.tag}> "${t(d, e, 40)}"`, `accesskey|${attr(e, "accesskey")}`)),
    ]),

  // Instructions that lean on a sensory characteristic alone.
  //
  // RENDERED text only (#129). This used to match the raw source line, so a component's code
  // comments (« the legend below it », « pinned to the left of the title ») were handed to
  // 10.9/10.10 as instructions the page gives. A component's literal text props are rendered
  // text and stay in.
  sensoryText: (docs) =>
    docs.flatMap((d) =>
      textRuns(d)
        .filter(({ text }) => SENSORY.test(text))
        .map(({ el, text }) => h(d, el, `sensory-sounding instruction: "${text.slice(0, 120)}"`, `sensory|${text}`)),
    ),

  // Time limits: session expiry, meta refresh, timed redirects.
  timers: (docs) =>
    docs.flatMap((d) => [
      ...d.elements
        .filter((e) => e.tag === "meta" && (attr(e, "http-equiv") ?? "").toLowerCase() === "refresh")
        .map((e) => h(d, e, `<meta http-equiv="refresh" content="${attr(e, "content") ?? ""}">`, `metarefresh|${attr(e, "content") ?? ""}`)),
      ...codeLinesOf(d, /\b(?:setTimeout|setInterval)\s*\(/).map((l) => hAt(d, l.line, "timer", `timer: ${l.text}`, `timer|${l.text}`)),
      ...codeLinesOf(d, /\b(?:sessionTimeout|maxAge|expiresIn|session_max|idleTimeout)\b/i).map((l) =>
        hAt(d, l.line, "session", `session/expiry config: ${l.text}`, `session|${l.text}`),
      ),
    ]),

  // Moving, blinking or auto-updating content, and how it can be stopped.
  motion: (docs) =>
    docs.flatMap((d) => [
      ...elementsByTag(d, "marquee", "blink").map((e) => h(d, e, `<${e.tag}> — moving content with no native control`, `marquee|${e.tag}`)),
      ...d.elements
        .filter((e) => /animation|transition/.test(attr(e, "style") ?? ""))
        .map((e) => h(d, e, `inline animation: ${(attr(e, "style") ?? "").slice(0, 80)}`, `inlineanim|${(attr(e, "style") ?? "").slice(0, 80)}`)),
      ...codeLinesOf(d, /\b(?:carousel|carrousel|slider|autoplay|animation-iteration-count\s*:\s*infinite|requestAnimationFrame)\b/i).map((l) =>
        hAt(d, l.line, "motion", `moving/auto-updating content: ${l.text}`, `motion|${l.text}`),
      ),
      // An animated image is moving content too — the glossary names « un gif animé ».
      ...elementsByTag(d, "img")
        .filter((e) => /\.gif(?:[?#]|$)/i.test(attr(e, "src") ?? ""))
        .map((e) =>
          h(d, e, `<img src="${attr(e, "src")}"> — a GIF may be animated: does it move for more than 5 s, and can it be stopped?`, `gif|${attr(e, "src")}`),
        ),
      ...elementsByTag(d, "video", "audio").map((e) =>
        h(
          d,
          e,
          `<${e.tag} src="${(mediaSource(e) ?? "").slice(0, 80)}" autoplay=${attr(e, "autoplay") !== undefined} controls=${attr(e, "controls") !== undefined} loop=${attr(e, "loop") !== undefined}>`,
          `media|${e.tag}|${mediaSource(e) ?? ""}|${attr(e, "autoplay") !== undefined}|${attr(e, "controls") !== undefined}${told({ loop: attr(e, "loop") !== undefined })}`,
        ),
      ),
    ]),

  // RGAA 4.8/4.9 — the non-temporal media themselves (#130): a chart drawn in a `<canvas>` or
  // an SVG, a non-temporal plug-in, a chart component. One per medium, named by the container
  // that carries its alternative — which is what 4.8 (« a-t-il une alternative ? ») and 4.9
  // (« est-elle pertinente ? ») are ruled on.
  nonTemporalMedia: (docs) =>
    docs.flatMap((d) =>
      explored(docs, d).map(({ g, tried }) => {
        const found = `${usage(g)}${g.use === "static" ? "" : `. ALTERNATIVE: ${describeAlternatives(d, g)}`}`;
        const opened = tried.beside.filter(isOperated);
        const seen =
          g.use !== "interactive" || !isCapture(d) ? "" : opened.length ? `. OBSERVED beside it: ${observed(opened)}` : ". Nothing beside it was activated";
        return h(d, g.el, `${describeMedium(d, g)} — non-temporal media, ${found}${seen}`, `ntmedia|${mediumClass(g)}|${found}${seen}`);
      }),
    ),

  // RGAA 3.1 — elements whose STATE the page draws, and so may draw in colour alone (#130). On a
  // capture the drawing is measured against its peers and its other states (#265).
  colourState: (docs) =>
    docs.flatMap((d) => [
      ...d.elements
        .filter((e) => !inNonRendered(e))
        .flatMap((e) => {
          const marks = stateMarks(e);
          if (!marks.length) return [];
          const measured = stateMeasure(docs, d, e, (x) => stateMarks(x).join(", "));
          const text = measured ? drawnText(d, e).slice(0, 50) : rt(d, e, 50);
          return [
            h(
              d,
              e,
              `<${e.tag}> state drawn by ${marks.join(", ")} ${measured ? "visible text" : "text"}="${text}" — ${measured ?? "is this state ALSO given by text, shape or position, not by colour alone? An aria-* state or a hidden text is not a visual cue"}`,
              `colourstate|${e.tag}|${marks.map((m) => m.replace(/="[^"]*"$/, "")).join(",")}|${text}${measured ? `|${measured}` : ""}`,
            ),
          ];
        }),
      ...colourGroups(d, (e) => stateMarks(e).length > 0).map((g) => h(d, g.el, g.note, `colourgroup|${g.key}`)),
    ]),

  // RGAA 3.1.6 — a chart is asked whether it tells its series apart by colour alone. Its text
  // alternative is 4.8's question, and answers nothing here (#265).
  colourMedia: (docs) =>
    docs.flatMap((d) =>
      nonTemporalMediaOf(d)
        .filter((m) => m.el.tag !== "iframe")
        .map((m) => {
          const drawn = chartMeasure(d, m.el);
          return h(
            d,
            m.el,
            `${describeMedium(d, m)}${drawn ? ` — ${drawn}` : ""} — if colours tell its data apart, is each ALSO told by a visible label, a pattern, a shape or a position? A legend that names the colours, or a text alternative, is not enough by itself`,
            `colourmedia|${m.el.tag}|${m.name}|${attr(m.el, "src") ?? attr(m.el, "data") ?? ""}|${drawn ?? ""}`,
          );
        }),
    ),

  // RGAA 12.3 — the site map page ITSELF (#130). `navMechanisms` finds the link that leads to
  // it; « la page plan du site est-elle pertinente ? » is ruled on what the page lists, and
  // where each entry leads.
  siteMapPage: (docs) =>
    docs.flatMap((d) => {
      const page = pageOfDoc(d.file);
      const titled = elementsByTag(d, "h1", "title").some((e) => SITEMAP_TEXT.test(rt(d, e, 80)));
      const isSiteMap = titled || SITEMAP_ADDRESS.test(page ?? d.file.replace(/\\/g, "/").split("/").slice(-3).join("/"));
      if (!isSiteMap) return [];
      const main = elementsByTag(d, "main")[0];
      const chrome = (e: El) => ancestors(e).some((a) => ["header", "footer"].includes(a.tag) || ["banner", "contentinfo"].includes(roleOf(a)));
      const entries = d.elements.filter(
        (e) =>
          attr(e, "href") !== undefined &&
          (main ? ancestors(e).includes(main) : !chrome(e)) &&
          !ancestors(e).some((a) => a.tag === "nav" && /fil d|breadcrumb/i.test(`${attr(a, "aria-label") ?? ""} ${attr(a, "class") ?? ""}`)),
      );
      const where = page !== undefined ? `page="${page}"` : `source ${d.file}`;
      const head = elementsByTag(d, "h1")[0] ?? main ?? elementsByTag(d, "html")[0] ?? entries[0];
      const out: Harvested[] = [];
      if (head)
        out.push(
          h(
            d,
            head,
            `${where} — THE SITE MAP PAGE: ${entries.length} entr${entries.length === 1 ? "y" : "ies"}${
              entries.length
                ? `: ${entries
                    .slice(0, 30)
                    .map((e) => `"${rt(d, e, 30)}" → ${attr(e, "href")}`)
                    .join(", ")}${entries.length > 30 ? " …" : ""}`
                : ""
            } — is it representative of the site's architecture?`,
            `sitemappage|${page ?? d.file}`,
          ),
        );
      for (const e of entries)
        out.push(
          h(
            d,
            e,
            `site-map entry text="${rt(d, e, 60)}" href="${attr(e, "href")}" section="${nearestHeading(d, e) ?? ""}" — does it work, and lead to the page it names?`,
            `sitemapentry|${rt(d, e, 60)}|${attr(e, "href")}`,
          ),
        );
      return out;
    }),

  // RGAA 4.11 — temporal players and the code that controls their consultation. This must
  // not inherit WCAG 2.1.1/2.1.2's page-wide union of pointer handlers and focusables: an
  // unrelated clickable card says nothing about whether an <audio> can be paused.
  temporalMediaControls: (docs) =>
    docs.flatMap((d) => [
      ...d.elements
        .filter((e) => e.tag === "audio" || e.tag === "video" || (["object", "embed"].includes(e.tag) && embeddedMediaKind(e) !== "non-temporal"))
        .map((e) =>
          h(
            d,
            e,
            `<${e.tag}> temporal media — controls=${attr(e, "controls") !== undefined}, autoplay=${attr(e, "autoplay") !== undefined}; can play/pause/stop and sound be operated by keyboard and pointer?`,
            `temporal-media|${e.tag}|${mediaSource(e) ?? ""}|controls=${attr(e, "controls") !== undefined}${told({ autoplay: attr(e, "autoplay") !== undefined })}`,
          ),
        ),
      ...linesOf(d, /\.(?:play|pause)\s*\(|\b(?:currentTime|muted|volume|playbackRate)\s*=|\bHTMLMediaElement\b/).map((l) =>
        hAt(d, l.line, "media-control", `custom temporal-media control: ${l.text}`, `temporal-control|${l.text}`),
      ),
    ]),

  // RGAA 4.12 — non-temporal plug-in/SVG/canvas media. Static instances are included too:
  // the adjudicator must first establish whether they expose consultation controls before it
  // can legitimately answer NA. Temporal players and generic event handlers stay out.
  // Hidden decoration (`<svg aria-hidden="true">`) is not media anyone consults (#130).
  nonTemporalMediaControls: (docs) =>
    docs.flatMap((d) => [
      ...explored(docs, d).flatMap(({ g, tried }) => {
        const about =
          g.use === "interactive"
            ? `${usage(g)}. ${unexplored(g, tried).functions && isCapture(d) ? "NO function of it was ever tried" : `Tried: ${observed([...tried.in, ...tried.beside].filter(isOperated)) || "nothing"}`}`
            : usage(g);
        const beside = g.commands.length ? `. Commands beside it: ${g.commands.map((c) => `"${accessibleName(c, d).slice(0, 40)}"`).join(", ")}` : "";
        const pixels = g.el.tag === "canvas" && !g.points.length ? ". Its points are drawn in pixels: no part of it can take the focus or a name" : "";
        return [
          h(d, g.el, `${describeMedium(d, g)} non-temporal media, ${about}${beside}${pixels}`, `non-temporal-media|${mediumClass(g)}|${about}${beside}`),
          ...g.points.slice(0, MAX_POINTS).map((p) => {
            const said = describePoint(d, p, tried.in, isNamed);
            return h(d, p, `part of ${describeMedium(d, g)}: ${said}`, `non-temporal-point|${g.name}|${said}`);
          }),
        ];
      }),
      ...linesOf(d, /\b(?:svgPanZoom|panzoom|zoomIn|zoomOut|getContext)\b/i).map((l) =>
        hAt(d, l.line, "media-control", `non-temporal media/control code: ${l.text}`, `non-temporal-control|${l.text}`),
      ),
    ]),

  // RGAA 4.13 — what the same media expose: the parts with their name, role and state, the
  // alternative that may stand in for them, and what nobody tested.
  nonTemporalMediaExposure: (docs) =>
    docs.flatMap((d) =>
      graphicsOf(d).flatMap((g) => {
        const about =
          g.use === "interactive"
            ? `${usage(g)}. 4.13.2, the alternative: ${describeAlternatives(d, g)}. NOT tested here: what a real screen reader says of it`
            : usage(g);
        return [
          h(d, g.el, `${describeMedium(d, g)} non-temporal media, ${about}`, `non-temporal-exposed|${mediumClass(g)}|${about}`),
          ...g.points.slice(0, MAX_POINTS).map((p) => {
            const said = describeExposure(d, p, browserNameOf(p, d) ?? accessibleName(p, d));
            return h(d, p, `part of ${describeMedium(d, g)}, exposed (4.13.1): ${said}`, `non-temporal-exposure|${g.name}|${said}`);
          }),
        ];
      }),
    ),

  // WCAG 2.3.1 / RGAA 13.7 — only things capable of a luminance flash. The old `motion`
  // subject mixed autoplay audio and <marquee> into this criterion while omitting ordinary
  // images, canvas, scripts and stylesheet animation rules. That gave the adjudicator lots of
  // evidence and none of the evidence the three-flash test actually asks for.
  flashes: (docs) =>
    docs.flatMap((d) => [
      // The measure first: on a captured page it is what the three-flash test is ruled on.
      ...((page) => {
        const a = page === undefined ? undefined : flashAnchor(d, page);
        return a ? [a] : [];
      })(pageOfDoc(d.file)),
      ...d.elements
        .filter((e) => ["video", "img", "svg", "canvas", "embed", "object", "blink"].includes(e.tag))
        .map((e) => {
          const moves = descendants(e)
            .filter((x) => /^(?:animate(?:transform|motion|color)?|set)$/i.test(x.tag))
            .map((x) =>
              `${x.tag} ${["attributename", "values", "from", "to", "dur", "repeatcount"]
                .flatMap((a) => Object.entries(x.attribs).filter(([k]) => k.toLowerCase() === a))
                .map(([k, v]) => `${k}="${v}"`)
                .join(" ")}`.trim(),
            )
            .sort()
            .join("; ");
          return h(
            d,
            e,
            `<${e.tag}> visual/animated content${moves ? ` (animated by its own markup: ${moves.slice(0, 160)})` : ""} — does it flash, and if so is it at most 3 flashes/s or below the area threshold?`,
            `flash-media|${e.tag}|${mediaSource(e) ?? attr(e, "id") ?? ""}${told({ moves: moves && digest(moves) })}`,
          );
        }),
      ...elementsByTag(d, "script").map((e) =>
        h(d, e, `<script> — inspect for luminance/colour states toggled rapidly`, `flash-script|${attr(e, "src") ?? t(d, e, 80)}`),
      ),
      ...d.elements
        .filter((e) => /animation|transition/i.test(attr(e, "style") ?? ""))
        .map((e) => h(d, e, `inline visual animation: ${(attr(e, "style") ?? "").slice(0, 100)}`, `flash-inline|${attr(e, "style") ?? ""}`)),
      ...pageRules(docs, d)
        .filter((r) => r.decls.animation !== undefined || r.decls.animationName !== undefined)
        .map((r) =>
          hAt(
            d,
            1,
            `css:${r.selector}`,
            `stylesheet animation: ${r.selector.slice(0, 60)} { ${declsText(r.decls)} }${r.where} — inspect keyframes for rapid opposing luminance changes`,
            `flash-css|${r.selector}|${declsText(r.decls)}`,
          ),
        ),
      ...codeLinesOf(d, /\b(?:flash|flashing|strobe|setInterval|requestAnimationFrame|classList\.(?:add|remove|replace|toggle))\b|animation(?:-name)?\s*:/i)
        .filter((l) => !/^\s*(?:<!--|\/\/|\/\*)/.test(l.text))
        .map((l) => hAt(d, l.line, "flash-code", `possible scripted/CSS flash mechanism: ${l.text}`, `flash-code|${l.text}`)),
    ]),

  // RGAA 7.2 — the script AND the alternative whose relevance must be judged. Inheriting
  // WCAG 4.1.2 used to hand this criterion every ARIA-bearing element in the repository while
  // omitting inline handlers entirely. On the realworld fixture that meant 33 unrelated
  // anchors and none of its three scripts; Haiku correctly refused to invent an association.
  // Keep the population narrow: scripts/handlers establish applicability, while noscript and
  // non-text fallbacks are the concrete alternatives covered by tests 7.2.1 and 7.2.2.
  scriptAlternatives: (docs) =>
    docs.flatMap((d) => [
      ...elementsByTag(d, "script").map((e) =>
        h(
          d,
          e,
          `<script${attr(e, "src") ? ` src="${attr(e, "src")}"` : ""}> — identify its alternative and compare the information or function`,
          `script|${attr(e, "src") ?? t(d, e, 100)}`,
        ),
      ),
      ...linesOf(d, /\bon[A-Z][A-Za-z]*\s*=|\son[a-z]+\s*=\s*["']/).map((l) =>
        hAt(d, l.line, "handler", `script handler — identify any alternative offering the same information or function: ${l.text}`, `handler|${l.text}`),
      ),
      ...elementsByTag(d, "noscript").map((e) =>
        h(d, e, `<noscript> alternative — does it provide content and functions similar to the associated script?`, `noscript|${t(d, e, 120)}`),
      ),
      ...d.elements
        .filter((e) => ["canvas", "object", "embed"].includes(e.tag) && (t(d, e, 120) !== "" || e.children.some((child) => child.type === "element")))
        .map((e) =>
          h(
            d,
            e,
            `<${e.tag}> fallback — if a script updates this non-text element, is its alternative updated and relevant?`,
            `script-fallback|${e.tag}|${t(d, e, 120)}`,
          ),
        ),
    ]),

  // A change of context initiated by a script. RGAA 7.4 / WCAG 3.2.1-3.2.2.
  //
  // THE SUBJECT IS THE SCRIPT, and getting that wrong cost a release. This used to be a list of
  // CONSEQUENCES — onFocus/onBlur/onChange, `.submit(`, `location`, `router.push`,
  // `window.open` — on the theory that a context change is one of them. It is, but the list can
  // only ever be the ways we have already seen a script change context, and a criterion whose
  // subject is « each script » cannot be answered from a catalogue of endings.
  //
  // Measured on tests/fixtures/realworld, which ships LoginForm.tsx whose form carries
  // `onSubmit={(e) => { e.preventDefault(); … }}`: 7.4 reached the adjudicator with population
  // ZERO. A script was right there, doing the thing the criterion asks about, and the harvest
  // walked past it because `onSubmit` was not on the list. The adjudicator was told « no
  // evidence » and billed to guess between NA and manual — on a page it should have been handed
  // twenty lines of React to read.
  //
  // So it collects the script FIRST: any `<script>`, any `on*` binding whatever the event, and
  // then the consequences it always looked for, which stay because they are what an adjudicator
  // most needs pointed out. Two things follow. A page with a script always arrives with it, so
  // the verdict is made on the code rather than on its absence. And a page with no script at all
  // harvests nothing — which is now a FACT about the code, not a gap in a pattern list, so 7.4
  // and 3.2.1/3.2.2 close as « not applicable » with no model in the loop (EXISTENCE_SUBJECTS).
  contextChange: (docs) => [
    ...replayedContexts(docs),
    ...untriedFields(docs),
    ...docs.flatMap((d) => [
      // The script itself — the subject, before anything it goes on to do.
      ...elementsByTag(d, "script").map((e) =>
        h(
          d,
          e,
          `<script${attr(e, "src") ? ` src="${attr(e, "src")}"` : ""}> — does anything it runs change context, and is the user warned or in control?`,
          `script|${attr(e, "src") ?? "inline"}`,
        ),
      ),
      // Any handler binding, whatever the event: `onSubmit` and `onClick` change context as
      // readily as `onChange`, and a criterion about scripts has no business enumerating events.
      ...linesOf(d, /\bon[A-Z][A-Za-z]*\s*=|\son[a-z]+\s*=\s*["']/).map((l) =>
        hAt(d, l.line, "handler", `handler — does it change context (navigate, submit, open a window, move focus)? ${l.text}`, `handler|${l.text}`),
      ),
      ...linesOf(d, /\bon(?:Focus|Blur)\s*=/).map((l) =>
        hAt(d, l.line, "handler", `focus handler — does it change context (navigate, submit, move focus)? ${l.text}`, `onfocus|${l.text}`),
      ),
      ...linesOf(d, /\bonChange\s*=/).map((l) =>
        hAt(d, l.line, "handler", `change handler — does changing the value itself change context? ${l.text}`, `onchange|${l.text}`),
      ),
      ...linesOf(d, /\.submit\s*\(|\brequestSubmit\s*\(/).map((l) =>
        hAt(d, l.line, "submit", `script submits a form — is the user warned, or is it a button they pressed? ${l.text}`, `submit|${l.text}`),
      ),
      ...linesOf(d, /\blocation\s*\.\s*(?:href|assign|replace)\b|\blocation\s*=|\brouter\s*\.\s*(?:push|replace|navigate)\s*\(/).map((l) =>
        hAt(d, l.line, "navigate", `script navigates — is the change announced before it happens? ${l.text}`, `navigate|${l.text}`),
      ),
      ...linesOf(d, /\bwindow\s*\.\s*open\s*\(/).map((l) =>
        hAt(d, l.line, "open", `script opens a window — is it the user's action? ${l.text}`, `open|${l.text}`),
      ),
    ]),
  ],

  // RGAA 10.1 — the markup the standard forbids outright. The ENGINE decides this criterion
  // (src/rules/presentation.ts), so the adjudicator normally never sees it; this exists so the
  // criterion is never handed over with nothing to read, and so a reader asking « what is this
  // criterion about here? » gets the elements rather than the page's layout order.
  presentationalMarkup: (docs) =>
    docs.flatMap((d) =>
      d.elements
        .filter((e) => PRESENTATIONAL_MARKUP_TAGS.has(e.tag) || Object.keys(e.attribs).some((a) => PRESENTATIONAL_MARKUP_ATTRS.has(a.toLowerCase())))
        .map((e) =>
          h(
            d,
            e,
            `presentational markup: <${e.tag}> — styling belongs in the stylesheet (RGAA tests 10.1.1 / 10.1.2)`,
            `presentational|${e.tag}|${Object.keys(e.attribs).sort().join(",")}`,
          ),
        ),
    ),

  // RGAA 13.2 — « l'ouverture d'une nouvelle fenêtre ne doit pas être déclenchée sans action de
  // l'utilisateur ». Its own subject, because inheriting `contextChange` through WCAG 3.2.1
  // handed it focus and change handlers: a real question, and a DIFFERENT one. Measured on run
  // 32508717451: 13.2 reached the adjudicator with nothing to read, the gate refused its `C`
  // twice for citing nothing, and it took a third pass to close.
  //
  // Three ways a window opens: a `target` that is not the current browsing context, a script
  // calling `window.open`, and a meta refresh. The first and third are markup; the second is a
  // literal API call that survives minification.
  newWindow: (docs) =>
    docs.flatMap((d) => [
      ...d.elements
        .filter((e) => {
          const t = (attr(e, "target") ?? "").toLowerCase();
          return t !== "" && t !== "_self" && t !== "_parent" && t !== "_top";
        })
        .map((e) =>
          h(
            d,
            e,
            `<${e.tag}> target="${attr(e, "target")}" — opens outside this context; is it the user's action, and is it announced?`,
            `target|${attr(e, "target")}${told({ tag: e.tag === "a" ? undefined : e.tag })}`,
          ),
        ),
      ...d.elements
        .filter((e) => e.tag === "meta" && (attr(e, "http-equiv") ?? "").toLowerCase() === "refresh")
        .map((e) => h(d, e, `meta refresh: content="${attr(e, "content")}" — a navigation nobody asked for`, `metarefresh|${attr(e, "content")}`)),
      ...linesOf(d, /\bwindow\s*\.\s*open\s*\(/).map((l) =>
        hAt(d, l.line, "open", `window.open — is it reached only from a user action? ${l.text}`, `open|${l.text}`),
      ),
    ]),

  // Reading order: anything that moves meaning-bearing content away from DOM order.
  readingOrder: (docs) =>
    docs.flatMap((d) => [
      ...d.elements
        .filter((e) => /(?:^|;)\s*order\s*:|flex-direction\s*:\s*\w+-reverse|position\s*:\s*absolute/.test(attr(e, "style") ?? ""))
        .map((e) =>
          h(
            d,
            e,
            `inline layout override: ${(attr(e, "style") ?? "").slice(0, 80)} — does it move meaning?`,
            `orderinline|${(attr(e, "style") ?? "").slice(0, 80)}`,
          ),
        ),
      ...pageRules(docs, d)
        .filter((r) => r.decls.order !== undefined || /-reverse/.test(r.decls.flexDirection ?? "") || /reverse/.test(r.decls.flexFlow ?? ""))
        .slice(0, 60)
        .map((r) =>
          hAt(
            d,
            1,
            `css:${r.selector}`,
            `stylesheet reorders layout: ${r.selector.slice(0, 60)} { ${declsText(r.decls)} }${r.where} — does it move meaning-bearing content?`,
            `ordercss|${r.selector}|${declsText(r.decls)}`,
          ),
        ),
    ]),

  // Office documents offered for download — the subject of "is there an accessible version?".
  // A PDF the run READ (named as an input, or downloaded by `scan`) is the subject itself: it is
  // listed with everything the reader established about it, so the adjudicator rules on 13.3
  // with the document's own checks in front of it rather than the link alone.
  downloadDocs: (docs) =>
    docs.flatMap((d) =>
      d.kind === "pdf"
        ? [pdfDocumentAnchor(d)]
        : elementsByTag(d, "a")
            // A `download` link is a download whatever its URL says: an extensionless
            // `/telecharger?id=3` is still a document handed to the user.
            .filter((e) => DOWNLOAD_HREF.test(attr(e, "href") ?? "") || (attr(e, "download") !== undefined && attr(e, "href") !== undefined))
            .map((e) =>
              h(
                d,
                e,
                `downloadable document: text="${t(d, e, 50)}" href="${attr(e, "href")}" — is an accessible version offered, and is it pertinent?`,
                `download|${t(d, e, 50)}|${attr(e, "href")}`,
              ),
            ),
    ),

  // Content deliberately hidden from one rendering or the other — the subject of "is what is
  // hidden from assistive technology genuinely meant to be ignored?".
  hiddenContent: (docs) =>
    docs.flatMap((d) =>
      d.elements
        .filter((e) => attr(e, "aria-hidden") !== undefined || attr(e, "hidden") !== undefined || VISUALLY_HIDDEN.test(attr(e, "class") ?? ""))
        .map((e) =>
          h(
            d,
            e,
            `<${e.tag}> aria-hidden="${attr(e, "aria-hidden") ?? ""}" hidden=${attr(e, "hidden") !== undefined} class="${(attr(e, "class") ?? "").slice(0, 40)}" text="${t(d, e, 40)}"`,
            // Hidden from everyone, or from sight alone: 10.8 asks it of the first, never of the second.
            `hidden|${e.tag}|${attr(e, "aria-hidden") ?? ""}|${t(d, e, 40)}${told({
              hidden: attr(e, "hidden") !== undefined,
              unseen: VISUALLY_HIDDEN.test(attr(e, "class") ?? ""),
              text: rest(t(d, e, Infinity), 40),
            })}`,
          ),
        ),
    ),

  // ADDITIONAL CONTENT — the thing that appears when a component is hovered, focused or
  // activated, and the subject RGAA 10.14 and 12.11 are entirely about.
  //
  // It had no harvester at all, and the two criteria were mapped onto `focusables` +
  // `pointerHandlers` instead. On a page whose tooltip is pure CSS that harvests exactly
  // nothing to do with the question: measured on tests/fixtures/realworld, both criteria
  // reached a paid adjudicator carrying one anchor between them — `e.preventDefault();` from a
  // React submit handler — and were asked whether the site's hover content is keyboard
  // reachable. No model can answer that, and the honest verdict (`undecidable`) leaves the
  // criterion « à évaluer » forever.
  //
  // So harvest the CANDIDATES, from the four shapes additional content actually takes, and let
  // the adjudicator read the rendered page for the rest:
  //   - an explicit `role="tooltip"`, and whatever describes a control (`aria-describedby`,
  //     `aria-details`) — the trigger/target pair `probeHover` also keys on;
  //   - a disclosure: `aria-expanded` on the trigger, `aria-controls` naming the panel;
  //   - the native pair, `<details>`/`<summary>`;
  //   - the popover API (`popover`, `popovertarget`).
  // The TRIGGER goes in beside its target, because 12.11 asks whether the component can be
  // reached at all and 10.14 asks whether activating it reveals the content — both questions
  // about the trigger, neither answerable from the panel alone.
  additionalContent: (docs) =>
    docs.flatMap((d) => {
      const out: Harvested[] = [];
      const seen = new Set<number>();
      const push = (e: El, note: string, cls: string): void => {
        if (seen.has(e.start)) return;
        seen.add(e.start);
        out.push(h(d, e, note, cls));
      };
      // The panels, named by what points at them.
      for (const e of d.elements) {
        if (attr(e, "role") === "tooltip")
          push(e, `<${e.tag}> role="tooltip" text="${t(d, e, 60)}" — revealed how, and reachable with the keyboard?`, `tooltip|${t(d, e, 40)}`);
        if (attr(e, "popover") !== undefined) push(e, `<${e.tag}> popover="${attr(e, "popover") ?? ""}" text="${t(d, e, 60)}"`, `popover|${t(d, e, 40)}`);
      }
      // The triggers, and the panel each one points at.
      for (const e of d.elements) {
        for (const rel of ["aria-describedby", "aria-details", "aria-controls", "popovertarget"]) {
          const ref = (attr(e, rel) ?? "").trim().split(/\s+/)[0];
          if (!ref) continue;
          const target = d.byId.get(ref);
          if (!target) continue;
          // `aria-expanded` goes on the SAME line rather than into a second anchor: the element
          // is reported once (dedup by offset), so a trigger that is both a disclosure and a
          // describedby owner would otherwise lose whichever relation came second.
          const expanded = attr(e, "aria-expanded");
          push(
            e,
            `<${e.tag}> ${rel}="${ref}"${expanded !== undefined ? ` aria-expanded="${expanded}"` : ""} text="${t(d, e, 40)}" — the component whose hover/focus/activation reveals #${ref}`,
            `trigger|${e.tag}|${rel}|${ref}`,
          );
          push(
            target,
            `<${target.tag}> #${ref} — additional content pointed at by a ${rel} on <${e.tag}>: visible on hover only, or on focus too?`,
            `revealed|${ref}`,
          );
        }
        if (attr(e, "aria-expanded") !== undefined) {
          push(
            e,
            `<${e.tag}> aria-expanded="${attr(e, "aria-expanded") ?? ""}" text="${t(d, e, 40)}" — disclosure trigger`,
            `disclosure|${e.tag}|${t(d, e, 40)}`,
          );
        }
      }
      for (const e of elementsByTag(d, "details", "summary")) {
        push(e, `<${e.tag}> text="${t(d, e, 60)}" — native disclosure`, `details|${e.tag}|${t(d, e, 40)}`);
      }
      // AND THE STYLESHEET RULE THAT DOES IT, which is what makes 10.14 « via les styles CSS
      // uniquement » a question about CSS rather than about markup. A `:hover` rule with no
      // `:focus`/`:focus-within` twin is the non-conformity itself; both together are the
      // conformity. Neither is visible in the DOM, and the adjudicator has to be shown the rule.
      out.push(
        ...linesOf(d, /:(?:hover|focus|focus-within|focus-visible)\b/).map((l) =>
          hAt(d, l.line, "css", `CSS rule keyed on a pointer/keyboard state — does the hover half have a focus twin? ${l.text}`, `cssstate|${l.text}`),
        ),
      );
      // …AND WHERE TO GO WHEN THE RULE IS NOT IN THIS FILE. An external stylesheet is not a
      // document this engine parses (`.css` is absent from glob.ts DEFAULT_EXT — engine scope is
      // markup), so a site whose tooltip lives in `styles.css` hands the adjudicator the trigger
      // and the panel and NOTHING about how either becomes visible. It has Read and Grep; what
      // it lacked was the address. Only emitted when this document really carries additional
      // content, so a page with a stylesheet and no tooltip stays silent.
      if (out.length) {
        for (const link of elementsByTag(d, "link")) {
          const rel = (attr(link, "rel") ?? "").toLowerCase();
          if (!rel.split(/\s+/).includes("stylesheet")) continue;
          const href = attr(link, "href") ?? "";
          out.push(
            h(
              d,
              link,
              `stylesheet "${href}" — this page reveals additional content and the rule that does it is NOT in this file. Open the stylesheet and check the \`:hover\` selectors for a \`:focus\`/\`:focus-within\` twin.`,
              `stylesheet|${href}`,
            ),
          );
        }
      }
      return out;
    }),

  // …and the content a captured stylesheet reveals without any relation in the markup (#285): each
  // control in it, or the content itself when it holds none.
  hoverRevealed: (docs) =>
    docs.flatMap((d) => {
      const revealed = hoverReveals(d);
      return revealed.flatMap(({ el, rule, keyboard }) => {
        const controls = d.elements.filter((e) => (e === el || ancestors(e).includes(el)) && isTabStop(e));
        const also = keyboard
          ? `shown by ${rule.slice(0, 80)} and on a keyboard state by ${keyboard.slice(0, 80)}: can that state be reached?`
          : `${HOVER_ONLY}: ${rule.slice(0, 80)}`;
        if (!controls.length)
          return [
            h(d, el, `<${el.tag}> "${t(d, el, 40)}", not displayed at rest, shown on hover by ${rule.slice(0, 80)} — it holds no control`, `hovertext|${rule}`),
          ];
        return controls.map((e) =>
          h(
            d,
            e,
            `<${e.tag}> in <${selectorFor(el)}>, not displayed at rest: no key reaches it there, whatever its tabindex ("${attr(e, "tabindex") ?? ""}") — ${also}. Is it reachable with the keyboard another way?`,
            `hovercontrol|${rule}|${e.tag}|${keyboard ?? ""}`,
          ),
        );
      });
    }),

  // ---- RENDERING CRITERIA: what an adjudicator can cite ----------------------------------
  //
  // Measured on the documentation site, scanned: 3.2, 3.3, 7.3, 10.1, 10.4, 10.5, 10.9, 10.10,
  // 10.11, 10.12, 10.14, 12.9, 12.11, 13.9 and 13.11 all reached the worklist with NOTHING to
  // cite, so the gate refused every `C` and the only answers left were « undecidable » or an
  // NA — the five wrong NAs of #61 (8.2, 10.11, 10.12, 12.8, 13.9) were written exactly there.
  // Each of these criteria applies to every page that has content; what it is decided ON is the
  // page's stylesheets, its declarations, and — once a browser has run — the measurements. The
  // subjects below hand those over. None of them is an existence subject: their silence proves
  // nothing, and they never close a criterion on their own.

  // RGAA 9.4 — quotations: the <q>/<blockquote> that mark them, and the text that quotes
  // without them (« … », “…”, "…" of a dozen characters or more). It inherited `structure` —
  // headings, tables and lists — which never held a quotation.
  quotes: (docs) =>
    docs.flatMap((d) => [
      ...elementsByTag(d, "q", "blockquote").map((e) =>
        h(d, e, `<${e.tag}> "${rt(d, e, 80)}" — is it a quotation?`, `quote|${e.tag}|${digest(renderedText(d, e))}`),
      ),
      // Rendered text only (#129): a string in a JSX expression is code, not a quotation.
      ...d.elements
        .filter((e) => !["q", "blockquote", "code", "pre"].includes(e.tag) && /«[^»]{12,}»|“[^”]{12,}”|"[^"<>]{12,}"/.test(ownRenderedText(d, e)))
        .slice(0, 40)
        .map((e) => h(d, e, `quoted text without <q>/<blockquote>: "${rt(d, e, 80)}" — a citation?`, `quotetext|${digest(renderedText(d, e))}`)),
    ]),

  // RGAA 13.5/13.6 — « contenu cryptique (art ASCII, émoticône, syntaxe cryptique) ». It used
  // to inherit `images` through WCAG 1.1.1, so a page with an emoticon and no image closed both
  // criteria « non applicable » over the very content they are about.
  cryptic: (docs) =>
    docs.flatMap((d) =>
      d.elements
        // Rendered text only (#129): an emoji in a code comment is not content of the page.
        .filter((e) => e.tag !== "title")
        .filter((e) => {
          const own = ownRenderedText(d, e);
          return CRYPTIC.test(own) || (e.tag === "pre" && /[^\w\s]{6,}/.test(own));
        })
        .slice(0, 40)
        .map((e) =>
          h(
            d,
            e,
            `cryptic content: "${rt(d, e, 60)}" title="${attr(e, "title") ?? ""}" aria-label="${attr(e, "aria-label") ?? ""}" — is an alternative given (title or adjacent definition)?`,
            `cryptic|${digest(renderedText(d, e))}|${attr(e, "title") ?? ""}|${attr(e, "aria-label") ?? ""}`,
          ),
        ),
    ),

  // Time-based media as the 1.2.x applicability predicate sees it (src/audit.ts hasMedia): the
  // media elements, and an embed or iframe that points at a player. RGAA 4.7 (« chaque média
  // temporel est-il clairement identifiable ? ») used to inherit `images` from WCAG 1.1.1 and
  // closed NA on a page with a video and no image; 4.1–4.6 were never shown a YouTube iframe.
  temporalMedia: (docs) =>
    docs.flatMap((d) =>
      d.elements
        .filter(
          (e) =>
            ["video", "audio"].includes(e.tag) ||
            (["object", "embed"].includes(e.tag) && embeddedMediaKind(e) !== "non-temporal") ||
            (e.tag === "iframe" && TEMPORAL_MEDIA_HOST.test(`${attr(e, "src") ?? ""} ${attr(e, "title") ?? ""} ${attr(e, "allow") ?? ""}`)),
        )
        .map((e) => {
          const tracks = descendants(e)
            .filter((x) => x.tag === "track")
            .sort((a, b) => a.start - b.start)
            .map((x) => `${attr(x, "kind") ?? "subtitles"}:${attr(x, "srclang") ?? ""}`);
          // On a capture the browser probe says what loaded and what sits beside the player.
          const probed = mediaItemFor(d, e);
          return h(
            d,
            e,
            `<${e.tag}> src="${(mediaSource(e) ?? "").slice(0, 80)}" controls=${attr(e, "controls") !== undefined} autoplay=${attr(e, "autoplay") !== undefined} tracks=[${tracks.join(", ")}] heading="${nearestHeading(d, e) ?? ""}"${probed ? ` — ${mediaFacts(probed)}` : ""} — is it identified by adjacent text, and does it have its transcript/captions/description?`,
            `tmedia|${e.tag}|${mediaSource(e) ?? ""}${told({ tracks: tracks.join(",") })}`,
          );
        }),
    ),

  // The page's styling, as a whole: every stylesheet, the inline style attributes, and the
  // captured rules. Anchored on the document root too, so a page with NO author CSS still has
  // its one citable fact (« default rendering, nothing overrides the user's settings »).
  stylesheets: (docs) =>
    docs.flatMap((d) => {
      const out: Harvested[] = [];
      const inline = d.elements.filter((e) => (attr(e, "style") ?? "").trim() !== "");
      const sheets = elementsByTag(d, "style");
      const links = elementsByTag(d, "link").filter((l) => (attr(l, "rel") ?? "").toLowerCase().split(/\s+/).includes("stylesheet"));
      const captured = d.signals?.css?.rules.length;
      const root = elementsByTag(d, "html")[0];
      if (root)
        out.push(
          h(
            d,
            root,
            `page="${pageOfDoc(d.file) ?? "source"}" styling: ${sheets.length} <style>, ${links.length} linked stylesheet(s), ${inline.length} inline style attribute(s)${captured !== undefined ? `, ${captured} captured rule(s)${d.signals?.css?.unreadable ? ` (${d.signals.css.unreadable} sheet(s) unreadable)` : ""}` : ""}`,
            `styling|${sheets.length}|${links.length}|${inline.length > 0}`,
          ),
        );
      for (const s of sheets)
        out.push(h(d, s, `<style> block: ${t(d, s, 100)}`, `stylesheet|inline|${t(d, s, 60)}${told({ text: rest(t(d, s, Infinity), 60) })}`));
      for (const l of links)
        out.push(h(d, l, `linked stylesheet href="${attr(l, "href") ?? ""}" — open it to read the rules`, `stylesheet|${attr(l, "href") ?? ""}`));
      return out;
    }),

  // Colour declarations in the page's stylesheets — 3.2/3.3 contrast and 10.5's « déclarations
  // CSS de couleurs de fond et de police ». Inline `style` colours are `colourPairs`.
  colourDecls: (docs) =>
    docs.flatMap((d) => [
      ...linesOf(d, /(?:^|[\s;{])(?:color|background(?:-color)?)\s*:\s*[^;}"'<]+/i, 60)
        .filter((l) => !/\bstyle\s*=/.test(l.text))
        .map((l) => hAt(d, l.line, "css", `colour declaration: ${l.text}`, `colourdecl|${l.text}`)),
      // A longhand the browser expanded from a shorthand it did not set comes back EMPTY
      // (`backgroundColor: ""`): that is no colour declaration, and it used to be shown as one.
      ...pageRules(docs, d)
        .map((r) => ({ r, fg: (r.decls.color ?? "").trim(), bg: (r.decls.backgroundColor || r.decls.background || "").trim() }))
        .filter(({ fg, bg }) => fg !== "" || bg !== "")
        .slice(0, 60)
        .map(({ r, fg, bg }) =>
          hAt(
            d,
            1,
            `css:${r.selector}`,
            `stylesheet colours: ${r.selector.slice(0, 60)} { color: ${fg || "—"}; background: ${bg || "—"} }${r.where}`,
            `colourcss|${r.selector}|${fg}|${bg}`,
          ),
        ),
    ]),

  // Every contrast the engine MEASURED (#264), passing or not, and every one it could not: the
  // records the findings and the report read, word for word. Texts for 3.2, components for 3.3.
  computedColours: (docs) => contrastEvidence(docs, "text"),
  computedComponents: (docs) => contrastEvidence(docs, "component"),

  // RGAA 10.4 — text resized to 200 %. What clips it: a fixed height with overflow hidden, a
  // font size frozen in px, and a viewport that forbids zoom.
  zoom: (docs) =>
    docs.flatMap((d) => [
      ...viewportMeta(d),
      ...cssEvidence(
        docs,
        d,
        /\b(?:max-)?height\s*:\s*\d+(?:\.\d+)?px|\boverflow(?:-y)?\s*:\s*(?:hidden|clip)|\bfont-size\s*:\s*\d+(?:\.\d+)?px/i,
        (r) => Boolean((r.decls.height ?? r.decls.maxHeight ?? "").endsWith("px") || /hidden|clip/.test(r.decls.overflow ?? r.decls.overflowY ?? "")),
        "zoom",
      ),
    ]),

  // RGAA 10.11 — 320 CSS px without horizontal scrolling. What forces it: a fixed or minimum
  // width over 320px, unbreakable lines, preformatted blocks and wide tables (the last two being
  // exactly what the criterion's « cas particuliers » exempt — they still have to be shown).
  reflow: (docs) =>
    docs.flatMap((d) => [
      ...viewportMeta(d),
      ...cssEvidence(
        docs,
        d,
        /\b(?:min-)?width\s*:\s*(?:3[2-9]\d|[4-9]\d\d|\d{4,})px|\bwhite-space\s*:\s*(?:nowrap|pre)\b|\boverflow-x\s*:/i,
        (r) =>
          Boolean(/^(?:3[2-9]\d|[4-9]\d\d|\d{4,})px$/.test((r.decls.width ?? r.decls.minWidth ?? "").trim()) || /nowrap|pre/.test(r.decls.whiteSpace ?? "")),
        "reflow",
      ),
      ...elementsByTag(d, "pre", "table").map((e) =>
        h(d, e, `<${e.tag}> — two-dimensional content (an exempted case of 10.11 only if its layout requires it)`, `reflowblock|${e.tag}|${t(d, e, 30)}`),
      ),
    ]),

  // RGAA 10.12 — the four text-spacing overrides. What resists them: a spacing declared
  // !important (the decisive rules), any spacing at all, and a box too small to grow.
  textSpacing: (docs) =>
    docs.flatMap((d) =>
      cssEvidence(
        docs,
        d,
        /\b(?:line-height|letter-spacing|word-spacing)\s*:|\b(?:max-)?height\s*:\s*\d+(?:\.\d+)?px/i,
        (r) =>
          r.decls.lineHeight !== undefined || r.decls.letterSpacing !== undefined || r.decls.wordSpacing !== undefined || (r.decls.height ?? "").endsWith("px"),
        "spacing",
      ),
    ),

  // RGAA 13.9 — the orientation of the screen. What locks it: an orientation media query that
  // hides or rotates content, a script calling `screen.orientation.lock`, a manifest pinning it.
  orientation: (docs) =>
    docs.flatMap((d) => [
      ...viewportMeta(d),
      ...linesOf(d, /@media[^{]*\borientation\b|\borientation\.lock\s*\(|\block(?:Orientation)?\s*\(\s*["'](?:portrait|landscape)|"orientation"\s*:/i).map(
        (l) => hAt(d, l.line, "orientation", `orientation-dependent code: ${l.text}`, `orientation|${l.text}`),
      ),
      ...pageRules(docs, d)
        .filter((r) => /orientation/i.test(r.media ?? ""))
        .slice(0, 30)
        .map((r) =>
          hAt(
            d,
            1,
            `css:${r.selector}`,
            `@media ${r.media} { ${r.selector.slice(0, 50)} { ${declsText(r.decls)} } }${r.where}`,
            `orientationcss|${r.media}|${r.selector}|${declsText(r.decls)}`,
          ),
        ),
    ]),

  // RGAA 10.7 — focus visibility: every rule keyed on a focus state, and what it does.
  focusStyles: (docs) =>
    docs.flatMap((d) => [
      ...linesOf(d, /:focus(?:-visible|-within)?\b[^{]*\{?[^}]*/).map((l) =>
        hAt(
          d,
          l.line,
          "css",
          `focus-state rule${/outline\s*:\s*(?:none|0)\b/.test(l.text) ? " REMOVING the outline — is another indicator put back?" : ""}: ${l.text}`,
          `focusrule|${l.text}`,
        ),
      ),
      ...pageRules(docs, d)
        .filter((r) => /:focus/.test(r.selector))
        .slice(0, 40)
        .map((r) =>
          hAt(
            d,
            1,
            `css:${r.selector}`,
            `captured focus rule: ${r.selector.slice(0, 60)} { ${declsText(r.decls)} }${r.where}`,
            `focuscss|${r.selector}|${declsText(r.decls)}`,
          ),
        ),
    ]),

  // RGAA 12.8 — the tab order, as the DOM gives it: what Tab reaches, in order. One anchor per
  // document, on the first focusable, so the population is one decision per page.
  tabOrder: (docs) =>
    docs.flatMap((d) => {
      const focusables = d.elements.filter((e) => isTabStop(e) && exposureOf(e, d).tab !== "no");
      if (!focusables.length) return [];
      // Where Tab really went, when it is not the order of the source. The walk starts where the focus
      // was, so the same ring entered halfway is the same order, unless a positive tabindex moved the start.
      const stops = d.signals?.probes?.tabStops ?? [];
      const ranks = stops.map((s) => focusables.findIndex((e) => isNamed(e, s.selector)));
      const backwards = ranks.filter((r, i) => r < 0 || r > ranks[(i + 1) % ranks.length]!).length;
      if (backwards > 1 || (stops.length && focusables.some((e) => Number(attr(e, "tabindex")) > 0))) {
        const walked = stops.slice(0, 15).map((s) => `${s.selector.split(" > ").at(-1)} "${s.name.slice(0, 20)}"`);
        return [
          h(
            d,
            focusables[0]!,
            `page="${pageOfDoc(d.file) ?? "source"}" tab order (MEASURED, from where the focus was): ${walked.join(" → ")}${stops.length > 15 ? ` … (${stops.length} stops)` : ""} — does it follow the reading order?`,
            `taborder|${pageOfDoc(d.file) ?? d.file}`,
          ),
        ];
      }
      const order = focusables
        .slice(0, 15)
        .map(
          (e) =>
            `${e.tag}${attr(e, "tabindex") !== undefined ? `[tabindex=${attr(e, "tabindex")}]` : ""} "${t(d, e, 20) || attr(e, "aria-label") || attr(e, "name") || ""}"`,
        )
        .join(" → ");
      return [
        h(
          d,
          focusables[0]!,
          `page="${pageOfDoc(d.file) ?? "source"}" tab order (DOM): ${order}${focusables.length > 15 ? ` … (${focusables.length} focusable)` : ""} — does it follow the reading order?`,
          `taborder|${pageOfDoc(d.file) ?? d.file}`,
        ),
      ];
    }),

  unseenStops: (docs) => contradictoryStops(docs, "visual"),
  mutedStops: (docs) => contradictoryStops(docs, "at"),

  // RGAA 8.2 — the generated source, judged against the W3C checker. The engine's own validity
  // rules report the failures; this is what the adjudicator rules a `C` on: the document, its
  // doctype, and what a validator would flag first.
  markupValidity: (docs) =>
    docs.flatMap((d) => {
      const out: Harvested[] = [];
      const root = elementsByTag(d, "html")[0];
      const page = pageOfDoc(d.file);
      const dt = page !== undefined ? d.signals?.doctype : /<!doctype[^>]*>/i.exec(d.source.slice(0, 2000))?.[0];
      if (root)
        out.push(
          h(
            d,
            root,
            `page="${page ?? "source"}" doctype=${dt === undefined ? "(not recorded)" : dt === "" ? "(none)" : dt} — validate the GENERATED source (W3C Nu checker): tags, nesting, attributes, unique ids`,
            `markup|${dt ?? ""}`,
          ),
        );
      const byId = new Map<string, El[]>();
      for (const e of d.elements) {
        const id = attr(e, "id");
        if (!id || id.includes("{") || inTemplate(d, e)) continue;
        const holders = byId.get(id);
        if (holders) holders.push(e);
        else byId.set(id, [e]);
      }
      for (const [id, els] of byId) if (els.length > 1) out.push(h(d, els[1]!, `id="${id}" used ${els.length} times`, `dupid|${id}`));
      for (const e of d.elements) {
        if ((e.tag === "a" || e.tag === "button") && ancestors(e).some((a) => a.tag === "a" || a.tag === "button"))
          out.push(h(d, e, `<${e.tag}> nested inside an interactive element — not permitted`, `nesting|${e.tag}`));
      }
      return out;
    }),

  // Instructions — what RGAA 10.9/10.10 actually read. `sensoryText` keeps the leads that
  // already lean on a sensory word; this adds every instruction, because a conformity is ruled
  // on the ones that name their target too, and a page with none of the leads had nothing to cite.
  instructions: (docs) =>
    docs.flatMap((d) =>
      // Rendered text only (#129) — see `textRuns`.
      textRuns(d)
        .filter(({ el, text }) => el.tag !== "body" && INSTRUCTION.test(text))
        .slice(0, 40)
        .map(({ el, text }) =>
          h(
            d,
            el,
            `instruction: "${text === ownRenderedText(d, el) ? rt(d, el, 100) : text.slice(0, 100)}" — does it rely on shape, size or position alone?`,
            `instruction|${text}`,
          ),
        ),
    ),

  // Content pinned over the page — what can obscure a focused element.
  stickies: (docs) =>
    docs.flatMap((d) => [
      ...d.elements
        .filter((e) => /position\s*:\s*(?:fixed|sticky)/.test(attr(e, "style") ?? ""))
        .map((e) => h(d, e, `pinned element (inline): ${(attr(e, "style") ?? "").slice(0, 60)} — can it cover a focused element?`, `sticky|${selectorFor(e)}`)),
      ...pageRules(docs, d)
        .filter((r) => /^(?:fixed|sticky)$/.test((r.decls.position ?? "").trim()))
        .slice(0, 60)
        .map((r) =>
          hAt(
            d,
            1,
            `css:${r.selector}`,
            `pinned by stylesheet: ${r.selector.slice(0, 60)} { position: ${r.decls.position} }${r.where} — can it cover a focused element?`,
            `stickycss|${r.selector}`,
          ),
        ),
    ]),
};

for (const sc of MEASURED_SCS) SUBJECTS[`rendered:${sc}`] = measured(sc);

// ---- the page's behaviour (scripts.json) ------------------------------------------------
//
// What the page's SCRIPTS did during its capture (src/behaviour.ts, #190): the evidence the
// script criteria are judged on and markup cannot show. A `<div>` with a click listener looks
// exactly like a `<div>`; an `aria-expanded` that no script ever toggles looks exactly like one
// that does; a carousel that turns on its own looks exactly like one that waits. Each subject
// below hands the adjudicator one of those facts, anchored on the element in the serialized
// DOM (the ordinal is the styles.json join key, verified here entry by entry), and opens with
// a COVERAGE line per page — how the digest was collected, over how long, and what it could not
// see — so that the absence of a flagged element is never read further than the collector looked.

type Scripts = NonNullable<NonNullable<Doc["signals"]>["scripts"]>;
type BehaviourEl = { i: number; tag: string; selector: string; html?: string };

/** An anchor on the element a behaviour entry names: the parsed element when the ordinal
 *  verifies (same tag), the collected selector otherwise — an element the page created during
 *  the window is not in the serialized DOM, and saying so beats anchoring on its neighbour. */
function behaviourAnchor(d: Doc, e: BehaviourEl, note: string, cls: string): Harvested {
  const el = e.i >= 0 ? d.elements[e.i] : undefined;
  if (el && el.tag === e.tag) return h(d, el, note, cls);
  return hAt(d, 1, e.selector, `${note} [${e.selector}${e.html ? ` ${e.html.slice(0, 100)}` : ""} — not in the serialized DOM]`, cls);
}

/** The coverage line: what this page's digest could and could not see, for this subject. */
function behaviourCoverage(d: Doc, page: string, s: Scripts, subject: string, found: string, listeners: boolean, lists: string[]): Harvested {
  const how =
    s.collected === "none"
      ? `could NOT be collected (${s.why ?? "no reason recorded"}) — nothing here was looked at, and the absence of ${found} proves nothing`
      : `collected via ${s.collected === "cdp" ? "CDP (every listener, however attached)" : "the DOM only"} over ${s.windowMs ?? "?"} ms (${s.idleMs ?? "?"} ms with nothing touching the page)`;
  const caveats: string[] = [];
  if (s.collected === "dom" && listeners)
    caveats.push(
      `DOM fallback (${s.why ?? "no CDP session"}): only inline on* handlers and on* properties are visible, so the absence of ${found} proves nothing`,
    );
  if (listeners && s.delegated?.length)
    caveats.push(
      `listeners delegated to ${s.delegated.map((g) => `${g.target} (${g.events.join(",")})`).join("; ")}: a framework that delegates events (React) declares its handlers there, invisible on the elements`,
    );
  const cut = lists.filter((l) => s.truncated?.[l] !== undefined).map((l) => `${l} capped at ${s.caps?.[l] ?? "?"} of ${s.truncated?.[l]}`);
  if (cut.length) caveats.push(cut.join(", "));
  // What the reader dropped as malformed (src/snapshot.ts asScriptsDigest): an entry that could
  // not be read is not an entry that was not there. `truncated` and `caps` are named for every
  // subject — a malformed one may hide that a list was cut.
  const bad = [...lists, ...(listeners ? ["delegated"] : []), "truncated", "caps"].filter((l) => (s.invalid?.[l] ?? 0) > 0);
  if (bad.length) {
    const n = bad.reduce((sum, l) => sum + (s.invalid?.[l] ?? 0), 0);
    caveats.push(
      `${plural(n, "malformed entry", "malformed entries")} dropped (${bad.map((l) => `${l} ×${s.invalid?.[l]}`).join(", ")}) — absence proves nothing`,
    );
  }
  return hAt(
    d,
    1,
    `scripts:${subject}`,
    `page="${page}" behaviour digest (scripts.json) ${how}${s.collected === "none" ? "" : `: ${found}`}${caveats.length ? ` — ${caveats.join("; ")}` : ""}`,
    `behaviourcov|${subject}|${s.collected}|${s.collected === "none" ? "" : found}`,
  );
}

/** One behaviour subject: per captured page carrying a digest, its coverage line then its anchors. */
function behaviourSubject(
  subject: string,
  listeners: boolean,
  lists: string[],
  anchors: (d: Doc, s: Scripts) => Harvested[],
  found: (n: number, s: Scripts) => string,
): Subject {
  return (docs) =>
    docs.flatMap((d) => {
      const page = pageOfDoc(d.file);
      const s = d.signals?.scripts;
      if (page === undefined || !s) return [];
      const items = s.collected === "none" ? [] : anchors(d, s);
      return [behaviourCoverage(d, page, s, subject, found(items.length, s), listeners, lists), ...items];
    });
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const listenerVia = (s: Scripts): string => (s.collected === "cdp" ? "CDP" : "DOM");
/** ARIA states a script is expected to keep in step with what the control shows. */
const STATE_ARIA = ["aria-expanded", "aria-pressed", "aria-selected", "aria-checked", "aria-current", "aria-hidden"];

const BEHAVIOUR_SUBJECTS: Record<string, Subject> = {
  // RGAA 7.1 / WCAG 4.1.2 — a scripted control the keyboard cannot reach and assistive
  // technology cannot name: an activation listener on an element that is not natively
  // interactive and carries neither a role nor a tabindex.
  "behaviour:clickable": behaviourSubject(
    "clickable",
    true,
    ["listeners"],
    (d, s) =>
      (s.listeners ?? [])
        .filter((l) => l.flagged)
        .map((l) =>
          behaviourAnchor(
            d,
            l,
            `<${l.tag}> listens for ${l.events.join(", ")} (${listenerVia(s)}) but is not natively interactive and has neither role nor tabindex — out of the tab order and unknown to assistive technology`,
            `bclickable|${l.tag}|${l.selector}|${l.events.join(",")}`,
          ),
        ),
    (n) => `${plural(n, "clickable element")} without role or tabindex`,
  ),

  // RGAA 7.3 / WCAG 2.1.1 — a behaviour reachable by pointer only.
  "behaviour:keyboard": behaviourSubject(
    "keyboard",
    true,
    ["listeners"],
    (d, s) =>
      (s.listeners ?? [])
        .filter((l) => l.mouseOnly)
        .map((l) =>
          behaviourAnchor(
            d,
            l,
            `<${l.tag}${l.role ? ` role="${l.role}"` : ""}${l.tabindex !== undefined ? ` tabindex="${l.tabindex}"` : ""}> listens for ${l.events.join(", ")} (${listenerVia(s)}) and for no keyboard event${l.native ? "" : " — and is not a native control, so Enter/Space do not fire its click"}: is the same action available from the keyboard?`,
            `bkeyboard|${l.tag}|${l.selector}|${l.events.join(",")}`,
          ),
        ),
    (n) => plural(n, "mouse-only listener target"),
  ),

  // RGAA 7.1 / WCAG 4.1.2 — an ARIA state the script keeps (or fails to keep) in step: what it
  // changed during the window, and the stateful controls carrying a listener it was not seen to
  // change.
  "behaviour:aria": behaviourSubject(
    "aria",
    true,
    ["ariaMutations", "listeners"],
    (d, s) => {
      const mutated = new Set((s.ariaMutations ?? []).map((m) => `${m.i}|${m.selector}|${m.attr}`));
      return [
        ...(s.ariaMutations ?? []).map((m) =>
          behaviourAnchor(
            d,
            m,
            `script changed ${m.attr} on <${m.tag}> ${m.phase === "idle" ? "with nothing touching the page" : m.phase === "interaction" ? "on interaction" : "on its own and on interaction"}: ${JSON.stringify(m.from)} → ${m.values.map((v) => JSON.stringify(v)).join(" → ")} (${plural(m.count, "change")}) — does the state announced match the state shown?`,
            `baria|${m.tag}|${m.selector}|${m.attr}`,
          ),
        ),
        ...(s.listeners ?? []).flatMap((l) => {
          const el = l.i >= 0 ? d.elements[l.i] : undefined;
          if (!el || el.tag !== l.tag) return [];
          const states = STATE_ARIA.filter((a) => attr(el, a) !== undefined && !mutated.has(`${l.i}|${l.selector}|${a}`));
          if (!states.length || !l.events.some((e) => /click|pointer|mouse|key|touch/.test(e))) return [];
          return [
            h(
              d,
              el,
              `<${l.tag}> carries ${states.map((a) => `${a}="${attr(el, a)}"`).join(" ")} and listens for ${l.events.join(", ")} (${listenerVia(s)}) — the state is the script's to toggle; it was not seen changing during the capture`,
              `bariastate|${l.tag}|${l.selector}|${states.join(",")}`,
            ),
          ];
        }),
      ];
    },
    (n) => plural(n, "scripted ARIA state"),
  ),

  // RGAA 7.5 / WCAG 4.1.3 — status messages: the live regions and whether they spoke, and the
  // content a script updated on interaction where no live region would announce it.
  "behaviour:live": behaviourSubject(
    "live",
    false,
    ["liveRegions", "updates"],
    (d, s) => [
      ...(s.liveRegions ?? []).map((r) =>
        behaviourAnchor(
          d,
          r,
          `live region <${r.tag}>${r.role ? ` role="${r.role}"` : ""}${r.live !== undefined ? ` aria-live="${r.live}"` : ""}${r.atomic !== undefined ? ` aria-atomic="${r.atomic}"` : ""} — its content ${r.changed ? `CHANGED during the capture${r.said?.length ? `: ${r.said.map((m) => `"${m.text}"`).join(", then ")}` : ""}` : "did not change during the capture: an unused region proves nothing"}`,
          `blive|${r.tag}|${r.selector}|${r.changed}`,
        ),
      ),
      ...(s.updates ?? []).map((u) =>
        behaviourAnchor(
          d,
          u,
          `<${u.tag}> content updated by script on interaction (${u.kinds.join(", ")}) OUTSIDE any live region — a status message nobody is told about?`,
          `bupdate|${u.tag}|${u.selector}`,
        ),
      ),
    ],
    (n) => plural(n, "live region or unannounced update", "live regions and unannounced updates"),
  ),

  // RGAA 13.8 / WCAG 2.2.2 — content that moves or updates on its own.
  "behaviour:motion": behaviourSubject(
    "motion",
    false,
    ["motion", "animations"],
    (d, s) => [
      ...(s.motion ?? []).map((m) =>
        behaviourAnchor(
          d,
          m,
          `<${m.tag}> changed ${plural(m.changes, "time")} in ${s.idleMs ?? "?"} ms with nothing touching the page (${m.kinds.join(", ")}) — moving or auto-updating content: can it be paused, stopped or hidden?`,
          `bmotion|${m.tag}|${m.selector}`,
        ),
      ),
      ...(s.animations ?? []).map((a) =>
        behaviourAnchor(
          d,
          a,
          `CSS animation "${a.name}" on <${a.tag}> runs ${a.iterations === "infinite" ? "forever" : `${a.iterations} × ${a.durationMs} ms`} — moving for more than 5 s: can it be stopped?`,
          `banim|${a.tag}|${a.selector}|${a.name}`,
        ),
      ),
    ],
    (n) => plural(n, "moving element"),
  ),

  // RGAA 13.1 / WCAG 2.2.1 — time limits: the timers running, and the long ones.
  "behaviour:timers": behaviourSubject(
    "timers",
    false,
    ["intervals", "timers"],
    (d, s) => {
      const t = s.timers;
      if (!t) return [];
      const any = t.intervals.length || t.timeouts || t.longTimeouts.length || t.inlineSetInterval || t.inlineSetTimeout || t.metaRefresh !== undefined;
      if (!any) return [];
      const seen = t.source === "init" ? "since the page started" : t.source === "window" ? "scheduled during the capture window only" : "not hooked";
      const parts = [
        `${plural(t.intervals.length, "interval")} running${t.intervals.length ? ` (every ${[...new Set(t.intervals)].slice(0, 8).join(", ")} ms)` : ""}`,
        `${plural(t.timeouts, "timeout")} scheduled`,
        ...(t.longTimeouts.length ? [`long timeouts of ${t.longTimeouts.join(", ")} ms — a session or time limit?`] : []),
        `inline scripts call setInterval ×${t.inlineSetInterval}, setTimeout ×${t.inlineSetTimeout}`,
        ...(t.metaRefresh !== undefined ? [`<meta http-equiv="refresh" content="${t.metaRefresh}">`] : []),
      ];
      return [
        hAt(
          d,
          1,
          "scripts:timers",
          `timers (${seen}): ${parts.join("; ")}`,
          `btimers|${t.intervals.length > 0}|${t.longTimeouts.join(",")}|${t.metaRefresh ?? ""}`,
        ),
      ];
    },
    // Only a timers record that was READ and is empty says « no timer »: a malformed one dropped by
    // the reader is unreadable, an absent one unrecorded, an unhooked one unwatched.
    (n, s) =>
      n
        ? "timers recorded"
        : !s.timers
          ? (s.invalid?.timers ?? 0) > 0
            ? "timers unreadable (malformed in scripts.json)"
            : "timers not recorded"
          : s.timers.source === "none"
            ? "timers not hooked (only inline scripts were read)"
            : "no timer recorded",
  ),
};

Object.assign(SUBJECTS, BEHAVIOUR_SUBJECTS);

// ---- WHAT A SCREEN READER IS HANDED (#208) ---------------------------------------------------
//
// `sr.json` is the accessibility tree a Chromium capture recorded, read out in reading order
// (src/screen-reader.ts). It is a SIMULATION from the tree, never a run of a real reader, and the
// notes say so: what it establishes is what the browser EXPOSES — the role, the accessible name,
// the value, the description, the states — on that page state. A journey step is a page state of
// its own, so the announcement after the menu opened or after the form refused the address is the
// one its own capture carries.

/** An announcement as an anchor: on its element when the ordinal joins (tag verified), else on
 *  the capture's first line, saying it could not be placed. */
function srAnchor(d: Doc, e: SrEntry, note: string, cls: string): Harvested {
  const el = e.i !== undefined ? d.elements[e.i] : undefined;
  if (el && e.tag && el.tag.toLowerCase() === e.tag.toLowerCase()) return h(d, el, note, cls);
  return hAt(d, 1, `sr:${e.role}`, `${note} [not joined to an element of dom.html]`, cls);
}

const srSays = (page: string, e: SrEntry): string =>
  `page="${page}" a screen reader would announce (simulated from the captured accessibility tree): ${e.text}${e.name ? "" : " — NO accessible name"}`;
const srClass = (kind: string, e: SrEntry): string => `sr|${kind}|${e.role}|${e.name}|${e.states.join(",")}|${e.description ?? ""}`;

/** One sr subject: the captured pages carrying `sr.json`, the entries `pick` keeps, and — when
 *  `coverage` — a per-page line saying how many there were, so a page with none still has its
 *  one citable fact. Never on an EXISTENCE subject: that line would make every page « carry » it. */
function srSubject(kind: string, pick: (e: SrEntry) => boolean, coverage?: (n: number) => string): Subject {
  return (docs) =>
    docs.flatMap((d) => {
      const page = pageOfDoc(d.file);
      const sr = d.signals?.sr;
      if (page === undefined || !sr) return [];
      const hits = sr.entries.filter(pick);
      const out = hits.map((e) => srAnchor(d, e, srSays(page, e), srClass(kind, e)));
      if (coverage)
        out.unshift(
          hAt(
            d,
            1,
            `sr:${kind}`,
            `page="${page}" screen-reader simulation (sr.json, ${plural(sr.entries.length, "announcement")} in reading order${sr.truncated ? ", CAPPED — absence proves nothing" : ""}): ${coverage(hits.length)}`,
            `srcov|${kind}|${hits.length}|${sr.truncated ? "capped" : ""}`,
          ),
        );
      return out;
    });
}

const SR_SUBJECTS: Record<string, Subject> = {
  // RGAA 11.x — every form field as announced: its role, the name a reader says, and the states
  // (required, invalid, expanded…) the page exposes on that state. An EXISTENCE subject: a page
  // whose tree announces no form field has none for theme 11 to be about.
  "sr:fields": srSubject("fields", (e) => SR_FIELD_ROLES.has(e.role)),
  // RGAA 7.1 / 7.3 — the widgets a script drives, and any node whose state a script keeps in
  // step (expanded, pressed, selected, checked): what a reader is told about them.
  "sr:widgets": srSubject(
    "widgets",
    (e) => !SR_FIELD_ROLES.has(e.role) && (SR_WIDGET_ROLES.has(e.role) || e.states.some((st) => SR_SCRIPTED_STATES.test(st))),
    (n) => `${plural(n, "scripted widget or stateful control", "scripted widgets or stateful controls")} announced`,
  ),
  // RGAA 7.5 — what a reader hears without moving to it: status, alert, log, timer, progress,
  // and any region exposing `live`.
  "sr:live": srSubject(
    "live",
    (e) => SR_LIVE_ROLES.has(e.role) || e.states.some((st) => st.startsWith("live=")),
    (n) => `${plural(n, "live region or status", "live regions or statuses")} exposed`,
  ),
};

Object.assign(SUBJECTS, SR_SUBJECTS);

// ---- WHAT THE BROWSER MEASURED OF THE MEDIA (#208) --------------------------------------------

/** The media.json entry for an element, when its ordinal joins (tag verified). */
function mediaItemFor(d: Doc, el: El): MediaItem | undefined {
  const items = d.signals?.media?.items;
  if (!items?.length) return undefined;
  const at = d.elements.indexOf(el);
  return items.find((m) => m.i === at && m.tag.toLowerCase() === el.tag.toLowerCase());
}

/** What the media probe saw of one element, as a clause of a note. */
function mediaFacts(m: MediaItem): string {
  const tracks = m.tracks.length
    ? m.tracks
        .map(
          (t) =>
            `${t.kind}${t.srclang ? `:${t.srclang}` : ""}${t.label ? ` "${t.label}"` : ""} (${t.readyState === 2 ? "loaded" : t.readyState === 3 ? "FAILED to load" : t.readyState === 1 ? "loading" : "not loaded"})`,
        )
        .join(", ")
    : "none";
  const comps = m.companions.length
    ? m.companions.map((c) => `${c.via} "${c.text.slice(0, 80)}"${c.href ? ` -> ${c.href.slice(0, 80)}` : ""}`).join("; ")
    : "none found beside it";
  const play = [
    m.duration !== undefined ? `${m.duration}s` : "",
    m.autoplay ? "autoplay" : "",
    m.muted ? "muted" : "",
    m.loop ? "loop" : "",
    m.controls === false ? "no native controls" : m.controls ? "native controls" : "",
  ]
    .filter(Boolean)
    .join(", ");
  return `browser media probe: tracks [${tracks}]; captions/transcripts/descriptions in the DOM: ${comps}${play ? `; ${play}` : ""}`;
}

/** The flash measure of one capture, as one anchor — what ran, what it saw, and what it cannot see. */
function flashAnchor(d: Doc, page: string): Harvested | undefined {
  const media = d.signals?.media;
  if (!media) return undefined;
  const animated = media.items.length;
  const f = media.flash;
  const limits = "only the viewport, after load, with nobody touching the page; saturated-red flashes are not measured";
  if (!f)
    return hAt(
      d,
      1,
      "probe:flash",
      `page="${page}" flash measure did NOT run: ${media.flashSkipped ?? "no reason recorded"} — ${plural(animated, "media or animated element", "media or animated elements")} inventoried`,
      `flashskip|${media.flashSkipped ?? ""}|${animated}`,
    );
  const said =
    f.outcome === "undersampled"
      ? `UNDERSAMPLED (${f.fps} frames/s, under the ${FLASH_MIN_FPS} frames/s a negative result needs: a faster flash would alias to a slower one or to a still page) — measured nothing`
      : f.outcome === "none"
        ? "no luminance flash in any cell"
        : f.outcome === "below-threshold"
          ? `luminance changes seen, at most ${f.maxFlashesPerSecond} flash(es)/s, flashing area ${f.flashingArea} px² (threshold ${f.areaThreshold} px²) — under the general flash threshold`
          : `OVER the general flash threshold: ${f.maxFlashesPerSecond} flashes/s over ${f.flashingArea} px² (threshold ${f.areaThreshold} px²)`;
  return hAt(
    d,
    1,
    "probe:flash",
    `page="${page}" flash measure RAN on a ${f.durationMs} ms viewport recording (${f.frames} frames, ${f.fps} frames/s — flashing observable up to ${Math.floor(f.fps / 2)} Hz): ${said}; ${plural(animated, "media or animated element", "media or animated elements")} on the page — ${limits}`,
    `flash|${f.outcome}|${f.maxFlashesPerSecond}|${animated}`,
  );
}

// ---- which subjects serve which criterion ------------------------------------------------
//
// EVERY success criterion the static engine cannot decide names its subjects. The integrity
// test (tests/harvest-coverage.test.ts) fails if one is missing, for the same reason the
// adjudication protocol has one: a criterion handed to the agent with nothing to look at is
// where an audit quietly becomes an opinion.

export const SC_SUBJECTS: Record<string, string[]> = {
  "1.1.1": ["images"],
  "1.2.1": ["motion"],
  "1.2.2": ["motion"],
  "1.2.3": ["motion"],
  "1.2.4": ["motion"],
  "1.2.5": ["motion"],
  "1.3.1": ["structure", "tables", "lists", "headings"],
  "1.3.2": ["readingOrder", "structure"],
  "1.3.3": ["sensoryText"],
  "1.3.4": ["readingOrder"],
  "1.3.5": ["autocomplete"],
  "1.4.1": ["colourPairs", "links"],
  "1.4.3": ["colourPairs"],
  "1.4.4": ["readingOrder"],
  "1.4.5": ["images"],
  "1.4.10": ["readingOrder"],
  "1.4.11": ["colourPairs"],
  "1.4.12": ["readingOrder"],
  // Content on Hover or Focus. Its subject IS the additional content — `aria` and `stickies`
  // were standing in for a harvester that did not exist yet.
  "1.4.13": ["additionalContent", "aria", "stickies"],
  "2.1.1": ["pointerHandlers", "focusables", "behaviour:keyboard", "behaviour:clickable"],
  "2.1.2": ["focusables", "pointerHandlers"],
  "2.1.4": ["shortcuts"],
  "2.2.1": ["timers", "behaviour:timers"],
  "2.2.2": ["motion", "timers", "behaviour:motion", "behaviour:timers"],
  "2.3.1": ["flashes"],
  "2.4.1": ["landmarks"],
  "2.4.3": ["dialogs", "focusOrder"],
  "2.4.4": ["links"],
  "2.4.5": ["navMechanisms", "links"],
  "2.4.6": ["headings"],
  "2.4.7": ["colourPairs"],
  "2.4.11": ["stickies"],
  "2.5.1": ["pointerHandlers"],
  "2.5.2": ["pointerHandlers"],
  "2.5.3": ["nameVsAccName"],
  "2.5.4": ["pointerHandlers"],
  "2.5.7": ["pointerHandlers"],
  "2.5.8": ["stickies", "links"],
  "3.1.2": ["langParts", "commandNames"],
  "3.2.1": ["contextChange"],
  "3.2.2": ["contextChange"],
  "3.2.3": ["repeatedBlocks"],
  "3.2.4": ["repeatedBlocks", "nameVsAccName"],
  "3.2.6": ["repeatedBlocks", "links"],
  "3.3.1": ["formErrors", "errors", "controls"],
  "3.3.2": ["controls"],
  "3.3.3": ["errorHelp", "errors", "controls"],
  "3.3.4": ["controls", "errors"],
  "3.3.7": ["controls"],
  "3.3.8": ["controls"],
  "4.1.2": ["aria", "behaviour:clickable", "behaviour:aria"],
  "4.1.3": ["statusMessages", "liveRegions", "behaviour:live"],
};

/** Pack criteria whose subject is NARROWER than the union of their mapped success criteria.
 *
 *  This table is why it exists: RGAA 11.1 asks whether each form field is labelled, and maps
 *  onto [1.3.1, 2.4.6, 3.3.2, 4.1.2]. Inheriting that union hands it the whole heading
 *  outline before it ever reaches a control. A pack criterion that names its own subjects
 *  gets exactly them. Absent from this table ⇒ the union, which is right for the majority. */
export const PACK_SUBJECTS: Record<string, Record<string, string[]>> = {
  rgaa: {
    // Theme 5 — tables. The question is about the table, never about the page outline.
    "5.1": ["tables"],
    "5.2": ["tables"],
    "5.3": ["tables"],
    "5.4": ["tables"],
    "5.5": ["tables"],
    "5.6": ["tables"],
    "5.7": ["tables"],
    "5.8": ["tables"],
    // Theme 6 — links.
    "6.1": ["links"],
    "6.2": ["links"],
    // Theme 1 — the images themselves: 1.2 and 1.9 inherited `aria` from WCAG 4.1.2 too, and were
    // handed every <nav> and aria-pressed button of the page beside the images they are about.
    "1.2": ["images"],
    "1.9": ["images"],
    // 1.3 (is the text alternative RELEVANT?) inherited the same `aria` and behaviour subjects
    // from WCAG 4.1.2, and its brief listed the landmarks, the « Rubriques » disclosure, the
    // search form and the scripts.json digest beside the images (#222).
    "1.3": ["images"],
    // Theme 2 — frames. Both criteria are about the frame and its title, and nothing else.
    "2.1": ["frames"],
    "2.2": ["frames"],
    // Theme 8 — the document itself. 8.1 maps onto no WCAG 2.2 criterion at all, so the pack
    // is the ONLY place its subject can be named.
    "8.1": ["doctype"],
    "8.3": ["docLang"],
    // 8.4 asks about the CODE, 8.3 about the element — see `declaredLang`.
    "8.4": ["declaredLang"],
    "8.5": ["docTitle"],
    // 8.2 inherited `aria` from WCAG 4.1.2: the ARIA attributes, and on a page without any, NOTHING
    // — which is how « non applicable » got written for a criterion every page is subject to.
    "8.2": ["markupValidity", "aria"],
    "8.6": ["docTitle"],
    "8.7": ["langParts", "foreignTerms", "commandNames"],
    "8.8": ["langParts"],
    "8.9": ["emptyBlocks", "structure"],
    "8.10": ["readingOrder", "langParts"],
    // Theme 9 — structure.
    // The outline only: `headings` also carries labels, legends and captions for WCAG 2.4.6.
    "9.1": ["headingOutline"],
    // 9.2 counts structure TAGS, 12.6 asks what reaches or skips a ZONE: one list for both was how
    // a redundant landmark came to be charged on 9.2 (#250).
    "9.2": ["structureTags"],
    "9.3": ["lists"],
    "9.4": ["quotes"],
    // Theme 11 — forms.
    "11.1": ["controls", "sr:fields"],
    "11.2": ["controls", "sr:fields"],
    "11.3": ["controls", "nameVsAccName", "sr:fields"],
    "11.4": ["controls"],
    "11.5": ["fieldGroups", "controls"],
    "11.6": ["fieldGroups", "controls", "landmarks"],
    "11.7": ["fieldGroups", "controls", "landmarks"],
    "11.8": ["controls"],
    // « Bouton (formulaire) » — the buttons, which `controls` never held.
    // Fields stay listed beside the buttons so an audit recorded before `buttons` existed (whose
    // subjectsSeen cannot contain it) is never read as « no button anywhere ».
    "11.9": ["buttons", "controls"],
    "11.10": ["formErrors", "controls", "errors", "sr:fields"],
    "11.11": ["errorHelp", "errors", "controls", "sr:fields"],
    "11.12": ["controls", "errors"],
    "11.13": ["autocomplete"],
    // Theme 12 — navigation.
    "12.1": ["navMechanisms"],
    "12.2": ["repeatedBlocks"],
    // The site map page's own content first — 12.3 asks whether IT is pertinent (#130).
    "12.3": ["siteMapPage", "navMechanisms"],
    "12.4": ["repeatedBlocks", "navMechanisms"],
    // The search engine is the criterion's subject, and `navMechanisms` is what finds it.
    "12.5": ["repeatedBlocks", "navMechanisms"],
    "12.6": ["contentZones"],
    "12.7": ["landmarks"],
    "12.8": ["unseenStops", "dialogs", "displacedStops", "focusOrder", "tabOrder"],
    "12.9": ["dialogs", "focusables", "rendered:2.1.2", "pointerHandlers", "tabOrder"],
    "12.10": ["shortcuts", "externalScripts"],
    // The pointer-only listeners too: they are the fact 7.3 is judged on, and the content such a
    // listener shows is this criterion's.
    "12.11": ["additionalContent", "hoverRevealed", "rendered:1.4.13", "behaviour:keyboard", "pointerHandlers", "focusables"],
    // Theme 4 — multimedia. 4.10 (is automatically-triggered sound controllable?) maps onto
    // WCAG 1.4.2, which is `static` and therefore has no subject of its own — but the pack
    // flags 4.10 `judgment`, so judgmentGuard reopens it and it would arrive with nothing.
    "4.10": ["motion"],
    // Theme 4's own population, so a YouTube iframe is shown and 4.7 is not closed by the
    // absence of IMAGES (its WCAG mapping, 1.1.1).
    "4.1": ["temporalMedia", "motion"],
    "4.2": ["temporalMedia", "motion"],
    "4.3": ["temporalMedia", "motion"],
    "4.4": ["temporalMedia", "motion"],
    "4.5": ["temporalMedia", "motion"],
    "4.6": ["temporalMedia", "motion"],
    "4.7": ["temporalMedia"],
    "4.13": ["temporalMedia", "nonTemporalMediaExposure"],
    // 4.8/4.9 inherited `images` from WCAG 1.1.1 and were handed a copy of 1.6's image list,
    // without the canvas charts that are the site's non-temporal media (#130).
    "4.8": ["nonTemporalMedia"],
    "4.9": ["nonTemporalMedia"],
    // 4.11/4.12 map to the same keyboard SCs but ask about disjoint media populations.
    // Inheriting the union handed both criteria every pointer handler and focusable in scope.
    "4.11": ["temporalMediaControls"],
    "4.12": ["nonTemporalMediaControls"],
    // Theme 3 — colour. The question is about what colour alone conveys, not the outline.
    // What 3.1 is about is a STATE drawn in colour — a current step, a threshold bar, a status
    // badge — and a chart, which encodes its series in colour (#130). Links follow.
    "3.1": ["colourState", "colourMedia", "colourPairs", "links"],
    "3.2": ["colourPairs", "computedColours", "colourDecls", "rendered:1.4.3", "stylesheets"],
    "3.3": ["colourPairs", "computedComponents", "colourDecls", "rendered:1.4.11", "controls", "buttons", "stylesheets"],
    // Theme 7 — scripts. "Is each script operable by keyboard AND pointer?" is about the
    // handlers and the focusable surface, never about the page's headings and lists.
    // The behaviour digest (scripts.json, #190) is what these are judged on in a capture: a
    // listener on a `<div>`, an `aria-expanded` the script toggles, a status that is announced.
    "7.1": ["aria", "mutedStops", "scriptButtons", "pointerHandlers", "behaviour:clickable", "behaviour:aria", "sr:widgets"],
    "7.2": ["scriptAlternatives"],
    "7.3": ["pointerHandlers", "pointerActions", "dialogs", "focusables", "behaviour:keyboard", "behaviour:clickable", "sr:widgets"],
    "7.4": ["contextChange"],
    "7.5": ["statusMessages", "liveRegions", "rendered:4.1.3", "behaviour:live", "sr:live"],
    // Theme 10 — presentation. These ask what survives when CSS is off, what the stylesheet
    // reorders, and what is hidden on purpose.
    //
    // 10.1 is the exception, and it was mis-pointed: its three tests are the closed list of
    // forbidden presentational ELEMENTS and ATTRIBUTES plus spaces used as layout, which is
    // markup — not reading order. `readingOrder` harvested nothing for it, so the criterion
    // reached the adjudicator with an empty brief and could not be ruled on at all. The engine
    // decides it now (src/rules/presentation.ts); this names what a reader would look at.
    "10.1": ["presentationalMarkup", "stylesheets"],
    "10.2": ["hiddenContent", "structure"],
    "10.3": ["readingOrder", "structure"],
    // 10.4/10.11/10.12/13.9 used to inherit `readingOrder` from their WCAG mapping — `order`,
    // flex-reverse and absolute positioning — which says nothing about zoom, reflow, spacing or
    // orientation, harvested nothing on an ordinary page, and left an NA as the only answer.
    "10.4": ["zoom", "rendered:1.4.4", "stylesheets"],
    "10.5": ["colourDecls", "colourPairs", "stylesheets"],
    "10.6": ["textLinks", "rendered:1.4.1", "colourDecls"],
    "10.7": ["focusStyles", "rendered:2.4.7", "stylesheets"],
    "10.8": ["hiddenContent", "aria"],
    "10.9": ["sensoryText", "instructions"],
    "10.10": ["sensoryText", "instructions"],
    "10.11": ["reflow", "rendered:1.4.10", "stylesheets"],
    "10.12": ["textSpacing", "rendered:1.4.12", "stylesheets"],
    // 1.4.13's own subject was lost here: `additionalContent` is what 10.13 is about.
    "10.13": ["additionalContent", "rendered:1.4.13", "aria", "stickies"],
    "10.14": ["additionalContent", "rendered:1.4.13", "focusables", "pointerHandlers"],
    // Theme 13 — consultation.
    "13.1": ["timers", "externalScripts", "behaviour:timers"],
    // 13.2 asks about a window OPENING, which is not the context-change question it inherited
    // from WCAG 3.2.1. See `newWindow`.
    "13.2": ["newWindow"],
    "13.3": ["downloadDocs"],
    "13.4": ["downloadDocs"],
    "13.5": ["cryptic"],
    "13.6": ["cryptic"],
    "13.7": ["flashes"],
    "13.8": ["motion", "timers", "externalScripts", "behaviour:motion"],
    "13.9": ["orientation", "rendered:1.3.4", "stylesheets"],
    "13.10": ["pointerHandlers", "externalScripts"],
    "13.12": ["pointerHandlers", "externalScripts"],
    "13.11": ["pointerActions", "pointerHandlers", "externalScripts"],
  },
};

// ---- WHOSE EMPTINESS PROVES ABSENCE ------------------------------------------------------
//
// A subject that harvested nothing across the whole scope means one of two very different
// things, and the whole value of this table is telling them apart.
//
//   « No <table> anywhere in what was audited » is a FACT ABOUT THE CODE. Every RGAA theme-5
//   criterion then has nothing to answer, and « non applicable » is the normative verdict —
//   not « à évaluer », which claims only that nobody has looked yet.
//
//   « No heading outline harvested » is a fact about the SCOPE: it usually means no full
//   document was parsed. Concluding NA from it would clear a criterion nobody measured.
//
// Worse than useless, some absences are the non-conformity itself. `langParts` harvests
// marked-up language changes; a page that fails RGAA 8.7 has exactly zero of them.
// `liveRegions` harvests status containers; a status message nobody marked up is what 4.1.3
// exists to catch. Those must never read as "not applicable", so they are not here.
//
// The rule for adding one: could a page that FAILS this criterion harvest nothing? If yes, it
// does not belong. Uncertainty resolves towards applicable — the same direction the
// applicability predicates in src/audit.ts resolve, and for the same reason: a wrong NA is a
// non-conformity hidden inside a report someone signs, while a needless « à évaluer » only
// costs somebody the work of writing "nothing here".
//
// In practice that rule admits exactly one kind of subject: the ones that collect an ELEMENT
// SPECIES by tag or role. "No <table> in this markup" is a fact; a reader can check it. The
// subjects built on a vocabulary — `sensoryText` matches « ci-dessous » and « to the right »,
// `shortcuts` matches a single-character key comparison, `timers` matches `setTimeout` — are
// heuristics aimed at SURFACING candidates, and their silence is precisely what a page that
// fails the criterion looks like: an instruction saying « cliquez sur l'icône en forme de
// loupe » matches no word on the list. Those stay out, however tempting the criteria they
// would close.
//
// Several are also simply redundant: 1.2.x, 1.3.5, 2.1.4, 2.2.x, 2.3.1 and 2.5.x already have
// hand-written applicability predicates in src/audit.ts, which are more careful than any
// subject here and which win outright where they exist. The pack criteria that map onto them
// inherit the NA through the derivation, so nothing is lost by leaving them out.
// `downloadDocs` earns its place by the same test as the rest: it collects an element species
// by tag and attribute — `a[href]` whose target is an office document — so « no office document
// is linked anywhere in scope » is a fact a reader can check, not a heuristic's silence. It
// closes RGAA 13.3 and 13.4, whose question (« is there an accessible version? ») is a question
// about nothing when there is nothing to download. Its recall is not perfect — a document
// served from an extensionless URL is missed — which is true of every subject here and is why
// absence is only ever read as « nothing of that kind is in scope », never as conformance.
//
// `newWindow` earns its place the same way, and it is worth spelling out because the criterion
// it closes has a single test. RGAA 13.2.1 asks one thing — « vérifier qu'à l'ouverture du
// document, aucune nouvelle fenêtre n'est ouverte » — and a browser has exactly three ways to
// do it: a `target` that leaves this browsing context, a `<meta http-equiv="refresh">`, and a
// literal `window.open(`. Two are markup and the third survives minification, so a page that
// FAILS 13.2 cannot harvest nothing. Its recall is imperfect in the same way every subject here
// is — `open` reached through an alias is missed — which is why the absence still reads only as
// « nothing of that kind is in scope », never as conformance.
//
// Measured on tests/fixtures/realworld, crawled and scanned, engine v5.25.0: 13.2 was one of
// only two criteria still reaching the adjudicator with `evidenceComplete` and a population of
// zero. The engine already knew the answer and was billing a model to restate it — on the run
// this comment was written from, both were ruled NA on the first pass with no gate refusal,
// which is the definition of a paid turn that decided nothing.
//
// `contextChange` is here too NOW, and it was not before — the earlier refusal was right about
// the rule and wrong about the subject, so it is worth writing down which changed.
//
// It used to enumerate CONSEQUENCES: `.submit(`, `location.href`, `router.push`, a handful of
// handler attributes. Read that way it is a heuristic, its silence is what a failing page looks
// like, and admitting it would have bought a cheap NA at the price of a hidden non-conformity.
// That refusal stood, and it also let a real defect stand: on tests/fixtures/realworld, 7.4
// arrived with population ZERO from a page shipping `onSubmit={(e) => …}` — a script the harvest
// simply did not look for.
//
// The subject is the SCRIPT now, not the endings: any `<script>`, any `on*` binding. RGAA 7.4
// asks about « chaque script qui initie un changement de contexte », so a page that FAILS it runs
// a script, and a scope with no script anywhere has nothing for the criterion to be about. That
// is an element species, and its silence is a fact a reader can check — the same test
// `downloadDocs` and `newWindow` pass. The heuristics stay in the harvest as POINTERS for
// whoever reads it; they are no longer what decides whether the subject exists.
export const EXISTENCE_SUBJECTS: ReadonlySet<string> = new Set([
  "images",
  "tables",
  "links",
  "controls",
  // Beside `controls`, which a group always holds: a page with no field shows neither.
  "fieldGroups",
  "autocomplete",
  "errors",
  "frames",
  "downloadDocs",
  "buttons",
  // Same elements as the 1.2.x applicability predicate, so « no media » means the same thing
  // whichever layer concludes it.
  "temporalMedia",
  "newWindow",
  "contextChange",
  "scriptAlternatives",
  // A page that declares no default language has no language code for 8.4 to be about. The
  // `<html>` element is always there; the attribute is what this subject looks for.
  "declaredLang",
  // A page whose captured accessibility tree announces no form field (#208). Its silence is the
  // tree's, so beside `controls` it can only ever make an absence harder to conclude, never easier.
  "sr:fields",
  // The forms of a page and what they said (#262): a page with none shows neither. Beside `controls`
  // too, so they can only keep a criterion open.
  "formErrors",
  "errorHelp",
]);

/** Pack criteria that apply to EVERY page with content, so « non applicable » is never a
 *  verdict an adjudicator may return for them. Each of these was answered NA on a real run
 *  (#61: 8.2, 10.11, 10.12, 12.8, 13.9), always the same way: nothing was harvested, and an
 *  empty harvest read as « nothing here is concerned ». A page always has a doctype to declare
 *  (8.1), generated source to validate (8.2), a default language and a title to carry (8.3,
 *  8.5), stylesheets that present it or not (10.1, 10.3), text to enlarge, reflow and respace
 *  (10.4, 10.11, 10.12), a tab order (12.8 — for a page with no focusable element, the right
 *  answer is C with that observation, not NA) and an orientation (13.9). */
export const ALWAYS_APPLICABLE: Readonly<Record<string, ReadonlySet<string>>> = {
  rgaa: new Set(["8.1", "8.2", "8.3", "8.5", "10.1", "10.3", "10.4", "10.11", "10.12", "12.8", "13.9"]),
};

/** Subjects whose PRESENCE is recorded in `scope.subjectsSeen` although their absence proves
 *  nothing. Presence alone is what a pack criterion needs to refuse an absence it would only
 *  INHERIT from its WCAG mapping (derive.ts `ownSubjectSeen`): RGAA 13.11 maps onto WCAG 2.5.2,
 *  whose predicate closes on « no down-event handler » — and a page full of click actions is
 *  then published « non applicable » for a criterion whose population is exactly those actions. */
export const PRESENCE_SUBJECTS: ReadonlySet<string> = new Set(["pointerActions", "cryptic", "lists"]);

/** The subjects that decide a success criterion. Empty ⇒ the criterion has none declared,
 *  which `tests/harvest-coverage.test.ts` refuses for any criterion the engine hands over. */
export const subjectsForSc = (sc: string): string[] => SC_SUBJECTS[sc] ?? [];

/** The subjects that decide a PACK criterion: its own when it declares them, else the union
 *  of its mapped success criteria's. The override is what stops RGAA 11.1 (are the fields
 *  labelled?) from being handed the page's heading outline because 1.3.1 happens to come
 *  first in its `wcag` list. */
/** The subjects a pack criterion declares FOR ITSELF, as opposed to the union it inherits from
 *  its WCAG mapping. Undefined when it declares none.
 *
 *  The distinction decides whether an INHERITED absence may close the criterion. RGAA 13.2 maps
 *  onto WCAG 3.2.1, whose subject is a script; 13.2's own subject is a window opening. On a page
 *  carrying `target="_blank"` and no script at all, 3.2.1 is legitimately « nothing of that kind
 *  in scope » — and 13.2 inherited that closure and published a conformity over an element
 *  nobody had looked at. Its own subject was right there in the harvest. */
export const ownPackSubjects = (standard: string, id: string): string[] | undefined => PACK_SUBJECTS[standard]?.[id];

export function subjectsForPackCriterion(standard: string, id: string, scs: string[]): string[] {
  const own = PACK_SUBJECTS[standard]?.[id];
  if (own) return own;
  const out: string[] = [];
  for (const sc of scs) for (const subject of subjectsForSc(sc)) if (!out.includes(subject)) out.push(subject);
  return out;
}

/** Did EVERY subject of this criterion look, across the whole scope, and find nothing — and is
 *  every one of them a subject whose emptiness proves absence?
 *
 *  `seen` is the set of subject ids that harvested at least one anchor anywhere in the audited
 *  scope, so this is an AND over the criterion's subjects and an OR over the scope. A criterion
 *  with no declared subject answers false: nothing was looked for, so nothing was proved. */
export function subjectsAbsent(ids: string[], seen: ReadonlySet<string>): boolean {
  if (!ids.length) return false;
  return ids.every((id) => EXISTENCE_SUBJECTS.has(id) && !seen.has(id));
}

/** Which subjects a document carries at least one anchor for. Used to fold absence across a
 *  scope one document at a time — the audit reads files in a stream and never holds them all,
 *  so the accounting has to be a growing set of subject ids rather than a list of anchors.
 *
 *  `skip` is what keeps this cheap: a subject already seen is never evaluated again, so after
 *  the first few documents this costs almost nothing. */
export function subjectsPresentIn(doc: Doc, skip: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const id of [...EXISTENCE_SUBJECTS, ...PRESENCE_SUBJECTS]) {
    if (skip.has(id)) continue;
    const run = SUBJECTS[id];
    if (!run) continue;
    try {
      if (run([doc]).length) out.push(id);
    } catch {
      // A subject that throws on an odd document has looked and found nothing here; the next
      // document still gets its chance. It must never take the audit down with it.
    }
  }
  return out;
}

/** The union of the named subjects, de-duplicated by anchor. Order is the subject order, so a
 *  criterion's own subject always comes before anything it merely inherits. */
export function harvestSubjects(ids: string[], docs: Doc[]): Harvested[] {
  const out: Harvested[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    for (const item of SUBJECTS[id]?.(docs) ?? []) {
      // Keyed on the anchor's OFFSET and its class, not on `file:line:selector`: the latter
      // is shared by every element on a line, so it deduplicated forty distinct links into
      // one. Two subjects reporting the same element with the same class is the real
      // duplicate this guards against.
      const key = `${item.ev.file}:${item.at}:${item.cls}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}
