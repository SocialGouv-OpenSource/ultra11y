// Accessible-name computation — a pragmatic subset of the ARIA accname algorithm,
// enough for the link/button/image/control naming rules. Not a full implementation
// (no rendered CSS), so it stays conservative: it only claims a name it can see.
import type { Doc, El, HNode } from "./parse/html.js";
import type { AxNode } from "./types.js";
import { attr, hasAttr, boundAttr, hasBoundAttr, descendants, ancestors, allIds, textContent } from "./parse/html.js";
import { isIntrinsic } from "./parse/jsx-bridge.js";
import {
  awaitsAnotherState,
  exposureOf,
  hiddenInSource,
  hidesSubtree,
  isCapture,
  isDisabled,
  isDisplayHidden,
  isHiddenFromAT,
  isSetApart,
  ordinalsOf,
} from "./exposure.js";

// What is hidden, and from whom, is answered by src/exposure.ts alone.
export { isDisplayHidden, isHiddenFromAT } from "./exposure.js";

const collapse = (s: string): string => s.replace(/\s+/g, " ").trim();
const BUTTON_INPUT = new Set(["button", "submit", "reset"]);

/** Native input types whose `value` is visibly rendered as the button label. */
export function isButtonInput(el: El): boolean {
  return el.tag === "input" && BUTTON_INPUT.has((attr(el, "type") ?? "text").trim().toLowerCase());
}

/** JSX/SFC: the element's content/name may be injected at runtime in a way the static
 *  parse can't see — a `<slot>` projection or a child component (which can render
 *  anything). Rules that assert "this element is empty / unnamed" must bail on these. */
export function mayInjectContent(el: El): boolean {
  return descendants(el).some((d) => d.tag === "slot" || (d.tag !== "#fragment" && !isIntrinsic(d.tag)));
}

const NATIVE_FOCUSABLE = new Set(["button", "select", "textarea", "iframe", "summary"]);

/** Can the element receive focus at all (by Tab OR programmatically)? This is the test the
 *  WAI-ARIA presentational-role conflict resolution uses: ANY `tabindex` — `-1` included —
 *  or a natively focusable element. Deliberately literal: a dynamic `tabindex={…}` or a
 *  `disabled` binding proves nothing, so only the source as written counts. */
export function isFocusableElement(el: El): boolean {
  const ti = attr(el, "tabindex");
  if (ti !== undefined && !ti.includes("{") && ti.trim() !== "" && !Number.isNaN(Number(ti.trim()))) return true;
  if (isDisabled(el)) return false;
  if (NATIVE_FOCUSABLE.has(el.tag)) return true;
  if (el.tag === "a" || el.tag === "area") return hasAttr(el, "href");
  if (el.tag === "input") return (attr(el, "type") ?? "text").trim().toLowerCase() !== "hidden";
  return false;
}

/** `role="presentation"`/`role="none"` — the author has explicitly removed the element's
 *  semantics, so it exposes no name to remove. WAI-ARIA's conflict resolution overrides
 *  that intent on a FOCUSABLE element: a `<button role="none">` or an `<a href
 *  role="none">` keeps its native role (a user can still land on it), so it is not
 *  presentational and still owes a name. */
export function isPresentational(el: El): boolean {
  if (!["presentation", "none"].includes((attr(el, "role") ?? "").trim().toLowerCase())) return false;
  return !isFocusableElement(el);
}

/** Should a rule that demands an accessible name stay silent on this element? True when
 *  the element is not in the accessibility tree at all, or is explicitly presentational.
 *  Reporting either would be a defect no user can experience — the precision failure the
 *  W3C ACT corpus catches most often. On a capture the first half belongs to the rule's
 *  `exposure: "at"`, which keeps track of what the state left out (src/exposure.ts). */
export function isNameExempt(el: El, doc: Doc): boolean {
  return hiddenInSource(el, doc) || isPresentational(el);
}

/** The name an embedded image contributes to its container's accessible name. Per the
 *  accname computation an `<img>` is named by aria-labelledby > aria-label > alt > title,
 *  so a link wrapping `<img aria-label="…">` or `<img title="…">` is NOT unnamed.
 *  `doc` resolves an aria-labelledby to the text it points at; without one, the mere
 *  presence of the attribute still counts as "named" (the reference may resolve at
 *  runtime, and aria-ref-missing-id owns the dangling-idref case). `followRefs` is the one of
 *  `nameFromContent`: an image inside the target of a reference does not follow its own, which may
 *  well be that very target. */
function embeddedImageName(n: El, doc: Doc | undefined, followRefs: boolean): string {
  // A presentational image (role=none/presentation, not focusable) is out of the tree: its
  // alt names nothing — the very reason `decorative-alt-misuse` flags that pairing.
  if (isPresentational(n)) return "";
  const labelled = followRefs ? (attr(n, "aria-labelledby") ?? "").trim() : "";
  if (labelled && !(doc && labelledbyResolvesEmpty(n, doc))) return doc ? ariaLabelledbyText(n, doc) || labelled : labelled;
  return (boundAttr(n, "aria-label") ?? attr(n, "alt") ?? attr(n, "title") ?? "").trim();
}

/** Does a LITERAL `aria-labelledby` provably name nothing? True when every id it lists
 *  either resolves to an element with no text, or — in a plain HTML document, where the
 *  whole page is in hand — names no element at all. A JSX/SFC component can reference an
 *  id another component renders, so a MISSING id proves nothing there; an id that resolves
 *  to an empty element proves the same thing everywhere. Per accname, an empty
 *  aria-labelledby result falls through to the next naming step. */
export function labelledbyResolvesEmpty(el: El, doc: Doc): boolean {
  const raw = attr(el, "aria-labelledby");
  if (raw === undefined || raw.includes("{")) return false;
  const ids = raw.split(/\s+/).filter(Boolean);
  if (!ids.length) return false;
  for (const id of ids) {
    const ref = doc.byId.get(id);
    if (!ref) {
      if (doc.kind !== "html") return false;
      continue;
    }
    if (nameFromContent(ref, doc, isHiddenFromAT(ref, doc), undefined, false) || (attr(ref, "aria-label") ?? "").trim()) return false;
    if (mayInjectContent(ref)) return false;
  }
  return true;
}

/** Text content of a subtree, with <img> names and <svg><title> folded in. `except` is left out:
 *  a field is no part of the label that wraps it. `followRefs` is false when the subtree is itself the
 *  target of an aria-labelledby: accname follows one reference, never a reference inside it. */
function nameFromContent(el: El, doc?: Doc, includeHiddenSubtree = false, except?: El, followRefs = true): string {
  let out = "";
  const walk = (n: HNode): void => {
    if (n.type === "text") {
      out += n.data;
      return;
    }
    if (n === except) return;
    // Hidden descendants do not contribute to a name-from-content computation. Check this
    // before the image/SVG branches: an aria-hidden image's alt and a hidden SVG's title are
    // hidden too. Only the descendant's own state is checked here because aria-labelledby is
    // allowed to reference a hidden root; its otherwise-exposed descendants still name it.
    if (!includeHiddenSubtree && (hidesSubtree(n, doc) || attr(n, "aria-hidden") === "true")) return;
    // A descendant that names ITSELF contributes that name (accname 2B/2C, applied to each
    // child of the traversal): `<a href><svg role="img" aria-label="Aide">…</svg></a>` is a link
    // named « Aide », and reading only the svg's <title> called it empty — a decisive RGAA 6.2
    // non-conformity on a conforming link. Presentational nodes cannot be named this way.
    if (!isPresentational(n)) {
      // Its aria-labelledby first: an icon labelled by a text elsewhere names the link around it.
      const ref = followRefs && doc && !labelledbyResolvesEmpty(n, doc) ? (attr(n, "aria-labelledby") ?? "").trim() : "";
      if (ref && doc) {
        out += ` ${ariaLabelledbyText(n, doc) || ref} `;
        return;
      }
      const own = (attr(n, "aria-label") ?? "").trim();
      if (own && !own.includes("{")) {
        out += ` ${own} `;
        return;
      }
    }
    if (n.tag === "img") {
      const a = embeddedImageName(n, doc, followRefs);
      if (a) out += " " + a;
      return;
    }
    if (n.tag === "svg") {
      if (isPresentational(n)) return; // role=none on a graphic drops its <title> with it
      const title = descendants(n).find((d) => d.tag === "title");
      if (title && (includeHiddenSubtree || (!hidesSubtree(title, doc) && attr(title, "aria-hidden") !== "true"))) {
        out += " " + nameFromContent(title, doc, includeHiddenSubtree, undefined, followRefs);
      }
      return;
    }
    const apart = doc && isSetApart(n, doc) ? " " : "";
    out += apart;
    for (const c of n.children) walk(c);
    out += apart;
  };
  for (const c of el.children) walk(c);
  return collapse(out);
}

const NOT_LABEL_TEXT = new Set(["script", "style", "title", "desc", "noscript", "template", "canvas", "video", "img"]);
const shownValue = (el: El): string => {
  const value = isButtonInput(el) ? (attr(el, "value") ?? "").trim() : "";
  return value.includes("{") ? "" : value;
};

/** The literal text a control holds of its own, hidden subtrees and aria-hidden decoration (icon fonts,
 *  SVG text) left out: whether a picture is all a control says. What a sighted user reads of it, where
 *  `aria-hidden` hides nothing, is `visibleLabelRuns`. */
export function visibleLabelText(el: El, doc: Doc): string {
  let out = "";
  const walk = (n: HNode): void => {
    if (n.type === "text") {
      out += n.data;
      return;
    }
    if (hidesSubtree(n, doc) || attr(n, "aria-hidden") === "true" || NOT_LABEL_TEXT.has(n.tag)) return;
    const apart = isSetApart(n, doc) ? " " : "";
    out += apart;
    for (const child of n.children) walk(child);
    out += apart;
  };
  for (const child of el.children) walk(child);
  return collapse(`${out} ${shownValue(el)}`);
}

// A hint inside a <label> is not what the user reads as the field's intitulé: the DSFR renders
// `.fr-hint-text` as a second, smaller line under it. Comparing an aria-label against it would demand
// that the name repeat help text, which neither RGAA 11.2.5 nor WCAG 2.5.3 asks.
const HINT_CLASS = /(^|\s)(fr-hint-text|hint-text|help-text)(\s|$)/;
// The visually hidden classes: a <label> (or a wrapper of it) that carries one is no visible label
// at all, so there is no intitulé for the name to contain (#115).
const VISUALLY_HIDDEN_CLASS = /(^|\s)(fr-sr-only|sr-only|visually-hidden|visuallyhidden)(\s|$)/;
const FIELD_DESCENDANT = new Set(["input", "select", "textarea", "button", "datalist", "output", "svg"]);

/** Does the element set its text in an icon font, by the class of a known family? */
export const inIconFont = (el: El): boolean =>
  /material-(icons|symbols)|(^|\s)(fa|fas|far|fab|fa-(solid|regular|light|thin|duotone|brands)|glyphicon|icon)(\s|$)/i.test(attr(el, "class") ?? "");
/** What such a font draws as one symbol is written as one name in lower case (`close`, `calendar_today`):
 *  a word of the label that happens to be in such an element is not. */
const LIGATURE = /^\s*[a-z][a-z0-9_-]*\s*$/;

/** Part of a visible label. `unsure` holds the element that may be no part of it: a stylesheet may hide
 *  it from sight, by its class or its id, when nothing at hand says whether one does; or its author
 *  withheld it from assistive technology. */
export interface LabelRun {
  text: string;
  unsure?: El;
  /** `aria-hidden`, which takes nothing off the screen: a word of the label as well as the ligature of
   *  an icon font. `shown`: a capture proves it is drawn. The ligature of a known icon font is always
   *  `unproven`: a symbol is drawn, and the word that stands for it is not. */
  muted?: "shown" | "unproven";
}

/** The text a SIGHTED user reads as the label of a control, for tests 6.1.5, 7.1.3, 11.2.5 and 11.9.2
 *  (« intitulé visible: texte affiché… »). A capture says what is drawn (src/exposure.ts), and a text
 *  clipped for screen readers alone is left out. A source file does not: there, only the well-known
 *  class names settle it. `skip` leaves out what is no part of the label. */
export function visibleLabelRuns(el: El, doc: Doc, skip: (n: El) => boolean = () => false): LabelRun[] {
  const out: LabelRun[] = [];
  // A skip link, or a closed dialog, is out of sight as a whole: the capture then says nothing of what
  // its label will look like once shown.
  const drawn = exposureOf(el, doc).visual !== "no";
  const walk = (n: HNode, unsure: El | undefined, muted: LabelRun["muted"], icon?: El): void => {
    if (n.type === "text") {
      if (icon && LIGATURE.test(n.data)) out.push({ text: n.data, unsure: icon, muted: "unproven" });
      else out.push({ text: n.data, ...(unsure ? { unsure } : {}), ...(muted ? { muted } : {}) });
      return;
    }
    if (hidesSubtree(n, doc) || NOT_LABEL_TEXT.has(n.tag) || skip(n)) return;
    const seen = drawn ? exposureOf(n, doc).visual : "unknown";
    if (seen === "no" || (seen === "unknown" && VISUALLY_HIDDEN_CLASS.test(attr(n, "class") ?? ""))) return;
    // Each element of such a subtree stands for itself: an icon and the words beside it are apart.
    const silent = muted !== undefined || attr(n, "aria-hidden") === "true";
    const mayHide = silent || (seen === "unknown" && (hasBoundAttr(n, "class") || hasBoundAttr(n, "id")));
    const apart = isSetApart(n, doc);
    if (apart) out.push({ text: " " });
    for (const child of n.children) walk(child, mayHide ? n : unsure, silent ? (seen === "yes" ? "shown" : "unproven") : undefined, inIconFont(n) ? n : icon);
    if (apart) out.push({ text: " " });
  };
  for (const child of el.children) walk(child, undefined, undefined, inIconFont(el) ? el : undefined);
  const value = shownValue(el);
  if (value) out.push({ text: ` ${value}` });
  return out;
}

/** The PRIMARY visible text of a `<label>`, its intitulé, for the label-in-name comparison of a form
 *  field: hints and the nested field itself (a wrapping label contains the <select> whose options are
 *  not label text) are left out, and a visually hidden label has none. Literal text only; a caller
 *  must still refuse an interpolated result. */
export function primaryLabelRuns(label: El, doc: Doc): LabelRun[] {
  if ([label, ...ancestors(label)].some((e) => VISUALLY_HIDDEN_CLASS.test(attr(e, "class") ?? ""))) return [];
  if (exposureOf(label, doc).visual === "no" && !awaitsAnotherState(label, doc)) return [];
  return visibleLabelRuns(label, doc, (n) => FIELD_DESCENDANT.has(n.tag) || HINT_CLASS.test(attr(n, "class") ?? ""));
}

/** Literal text that can visibly paint, regardless of accessibility-tree exposure.
 * `aria-hidden` removes semantics, not pixels; only rendering-hidden subtrees are excluded. */
export function visuallyRenderedText(el: El, doc: Doc): string {
  let out = "";
  const nonText = new Set(["script", "style", "title", "desc", "noscript", "template", "canvas", "video", "img"]);
  const walk = (n: HNode): void => {
    if (n.type === "text") {
      out += n.data;
      return;
    }
    if (hidesSubtree(n, doc) || nonText.has(n.tag)) return;
    const apart = isSetApart(n, doc) ? " " : "";
    out += apart;
    for (const child of n.children) walk(child);
    out += apart;
  };
  for (const child of el.children) walk(child);
  return collapse(out);
}

/** An aria-labelledby whose value the parse cannot know: a framework binding
 *  (`:aria-labelledby`, `v-bind:`, where the literal attribute is absent) or a JSX expression
 *  (`aria-labelledby={labelId}`, serialised with its braces). It names the element — the ids
 *  are just not resolvable here — so it must never be read as the literal id `{labelId}` and
 *  reported dangling (#94). Same treatment `aria-label={x}` has always had. */
export function labelledbyIsDynamic(el: El): boolean {
  const literal = attr(el, "aria-labelledby");
  if (literal === undefined) return hasBoundAttr(el, "aria-labelledby");
  return literal.includes("{");
}

/** The text an idref target contributes: its content (a hidden target still names), or its
 *  aria-label. */
const referencedText = (ref: El, doc: Doc): string =>
  nameFromContent(ref, doc, isHiddenFromAT(ref, doc), undefined, false) || (attr(ref, "aria-label") ?? "").trim();

function ariaLabelledbyText(el: El, doc: Doc): string {
  const ids = attr(el, "aria-labelledby");
  if (!ids) return "";
  const parts: string[] = [];
  for (const id of ids.split(/\s+/).filter(Boolean)) {
    const ref = doc.byId.get(id);
    if (ref) parts.push(referencedText(ref, doc));
  }
  return collapse(parts.join(" "));
}

// ---- What a duplicated id really breaks (RGAA 8.2 → 11.1 / 7.1) ----
// A duplicated id is a syntax defect (8.2.1) and, alone, nothing more. `labelFailure` and the helper
// below answer the other question, « did this one cost somebody something? », and only with a proof: every
// `for` and every idref resolves to the FIRST element carrying the id, so the effect can be read
// off the document. Plain HTML only (a page, or a capture of one): in a component the copies may
// never coexist, and the id may be rewritten.
const inTemplate = (el: El): boolean => ancestors(el).some((a) => a.tag === "template");
const holdersByDoc = new WeakMap<Doc, Map<string, El[]>>();
/** Every element carrying each id, in document order. Built once per document, on demand. */
function idHolders(doc: Doc): Map<string, El[]> {
  let map = holdersByDoc.get(doc);
  if (!map) {
    map = new Map();
    for (const { id, el } of allIds(doc)) {
      const held = map.get(id);
      if (held) held.push(el);
      else map.set(id, [el]);
    }
    holdersByDoc.set(doc, map);
  }
  return map;
}

/** Every element that carries an id, in document order: the first is the one it designates. */
export const holdersOf = (doc: Doc, id: string): readonly El[] => idHolders(doc).get(id) ?? [];

/** An idref of `el` that reaches the wrong element because its id is duplicated, with the text it
 *  conveys (`got`) and the text it was meant to (`meant`). Proven when the element CONTAINS
 *  another holder of that id (a dialog and its own title) while the first one is elsewhere, or
 *  when `nameless`: the reference leaves the element with no name though another holder has text. */
export function referenceLostToDuplicateId(el: El, doc: Doc, ids: string[], nameless: boolean): { id: string; got: string; meant: string } | undefined {
  if (doc.kind !== "html" || inTemplate(el) || isHiddenFromAT(el, doc)) return undefined;
  const inside = (e: El): boolean => ancestors(e).includes(el);
  for (const id of ids) {
    const [owner, ...others] = idHolders(doc).get(id) ?? [];
    if (!owner || !others.length || inTemplate(owner) || inside(owner)) continue;
    const got = referencedText(owner, doc);
    for (const other of others) {
      if (inTemplate(other) || !(nameless || inside(other))) continue;
      const meant = referencedText(other, doc);
      if (meant && meant !== got) return { id, got, meant };
    }
  }
  return undefined;
}

const NAMELESS_BY_DEFAULT = new Set(["submit", "reset"]); // UA supplies a default label

/** Compute the accessible name of an element (links, buttons, images, generic). */
export function accessibleName(el: El, doc: Doc): string {
  // 1. aria-labelledby (a dynamically-bound :aria-labelledby can't be resolved, but it
  //    names the element — treat as present so we don't hallucinate a missing name)
  const labelledby = ariaLabelledbyText(el, doc);
  if (labelledby) return labelledby;
  if (labelledbyIsDynamic(el)) return " ";
  // 2. aria-label (incl. dynamic `:aria-label`/`v-bind:` binding → value unknown but present)
  const ariaLabel = (boundAttr(el, "aria-label") ?? "").trim();
  if (ariaLabel) return ariaLabel;
  // 3. element-specific
  if (el.tag === "img" || el.tag === "area") {
    return (boundAttr(el, "alt") ?? "").trim(); // alt="" → intentional empty name; :alt="x" → present
  }
  if (el.tag === "input") {
    const type = (attr(el, "type") ?? "text").toLowerCase();
    if (type === "image") return (boundAttr(el, "alt") ?? attr(el, "title") ?? "").trim();
    if (BUTTON_INPUT.has(type)) {
      const value = (attr(el, "value") ?? "").trim();
      if (value) return value;
      if (NAMELESS_BY_DEFAULT.has(type)) return type === "submit" ? "Submit" : "Reset";
      return (attr(el, "title") ?? "").trim();
    }
  }
  // 4. content + title fallback
  const content = nameFromContent(el, doc);
  if (content) return content;
  return (attr(el, "title") ?? attr(el, "xlink:title") ?? "").trim(); // xlink:title: an SVG link
}

/** The roles that take their name from what they hold (WAI-ARIA 1.2, « Roles Supporting Name from Content »). */
const NAMED_BY_CONTENT = new Set(
  "button cell checkbox columnheader gridcell heading link menuitem menuitemcheckbox menuitemradio option radio row rowheader switch tab tooltip treeitem".split(
    " ",
  ),
);
/** The name of an element that has this role. A landmark, a region or a group has the one it is given, and
 *  none otherwise: the text of the page is not the name of its <main>. */
export const nameInRole = (el: El, doc: Doc, role: string): string =>
  ["img", "svg"].includes(el.tag) || NAMED_BY_CONTENT.has(role)
    ? accessibleName(el, doc)
    : ariaLabelledbyText(el, doc) || (boundAttr(el, "aria-label") ?? attr(el, "title") ?? "").trim();

const FIELD_TAGS = new Set(["input", "select", "textarea"]);
const NON_LABELABLE_INPUT = new Set(["hidden", "submit", "reset", "button", "image"]);

/** Is this a labelable form field (excludes buttons/hidden)? */
export function isFormField(el: El): boolean {
  if (!FIELD_TAGS.has(el.tag)) return false;
  if (hasAttr(el, "hidden")) return false; // a [hidden] field is not an exposed UI control
  if (el.tag === "input") {
    const type = (attr(el, "type") ?? "text").toLowerCase();
    return !NON_LABELABLE_INPUT.has(type);
  }
  return true;
}

// ---- THE LABEL OF A FIELD: one resolution, for the rules and for the judge's evidence (#261) ----
//
// It follows what the browser does, in the order the RGAA glossary gives (« Étiquette de champ de
// formulaire »): aria-labelledby, else aria-label, else <label>, else title. A <label> is the
// label of ONE element: the first that holds the id in its `for`, or, with no `for`, the first
// labelable element it contains. So a `for` equal to the field's id is no proof, and neither is a
// text placed next to it.
//
// What each official test asks, and what is settled here:
//   11.1.1  is the field tied to one of the five mechanisms? An empty <label>, or one that this
//           state hides, is none: the glossary calls a label a text that says what to enter. A
//           label hidden from sight alone (sr-only) is one, and so is a `title`.
//   11.1.2  does the `for` hold the id of the field? `labelFailure` says where it leads instead.
//   11.1.3  is there a visible text beside a label that is not visible? Left to the judge.
// Whether the label is RELEVANT is criterion 11.2, and never decided here.
//
// PLAIN HTML ONLY (a page, or a capture of one). In a component the copies may never coexist, the
// text may be injected and the id rewritten: there, a `for` equal to the id and a label around the
// field keep counting as labels.

const LABELABLE = new Set(["button", "input", "meter", "output", "progress", "select", "textarea"]);
const isLabelable = (el: El): boolean => LABELABLE.has(el.tag) && !(el.tag === "input" && (attr(el, "type") ?? "").trim().toLowerCase() === "hidden");

/** The field a <label> with no `for` labels: the first labelable element in it. (`descendants`
 *  does not follow the order of the document.) */
function firstIn(label: El, doc: Doc): El | undefined {
  const at = ordinalsOf(doc);
  return descendants(label)
    .filter(isLabelable)
    .sort((a, b) => at.get(a)! - at.get(b)!)[0];
}

// Template markup parsed as HTML (Angular, Vue or Alpine in the page, a server-side language): the
// text of a label and the field it contains may be decided later. A capture has nothing left to
// decide, whatever attributes the framework left behind.
const DIRECTIVE = /^(?:[:@*[(#]|v-|x-|ng-|data-ng-|data-bind|th:|data-i18n|i18n)/i;
const isTemplated = (label: El, doc: Doc): boolean =>
  !isCapture(doc) &&
  ([label, ...descendants(label)].some((e) => Object.keys(e.attribs).some((k) => DIRECTIVE.test(k))) || /\{[{%#]|<%/.test(textContent(label)));

const labelsForByDoc = new WeakMap<Doc, Map<string, El[]>>();
/** The <label>s of a document by the value of their `for`. Built once per document, on demand. */
function labelsForId(doc: Doc, id: string): El[] {
  let map = labelsForByDoc.get(doc);
  if (!map) {
    map = new Map();
    for (const el of doc.elements) {
      const target = el.tag === "label" ? attr(el, "for") : undefined;
      if (!target) continue;
      const held = map.get(target);
      if (held) held.push(el);
      else map.set(target, [el]);
    }
    labelsForByDoc.set(doc, map);
  }
  return map.get(id) ?? [];
}

/** The element an id reaches: the first of the page that holds it. A <template> is inert. */
const idOwner = (doc: Doc, id: string): El | undefined => holdersOf(doc, id).find((e) => !inTemplate(e));
/** Can what the markup says of this field's labels be taken literally? */
const isSettled = (el: El, doc: Doc): boolean => doc.kind === "html" && !inTemplate(el);

/** The <label> elements the browser associates with a field, those naming its id first. An
 *  associated label may still be empty: see `labelElementText`. */
export function labelsOf(el: El, doc: Doc): El[] {
  const id = attr(el, "id");
  const byId = id ? labelsForId(doc, id) : [];
  const around = ancestors(el).filter((a) => a.tag === "label" && !byId.includes(a));
  if (!isSettled(el, doc)) return [...byId, ...around];
  return [
    ...(id && idOwner(doc, id) === el ? byId.filter((l) => !inTemplate(l)) : []),
    ...around.filter((l) => !hasAttr(l, "for") && (firstIn(l, doc) === el || isTemplated(l, doc))),
  ];
}

/** Does this state keep the label from assistive technology while it exposes the field? (When
 *  both are hidden, as in a closed dialog, the label is read as the state that shows them will.) */
const isSilenced = (label: El, el: El, doc: Doc): boolean =>
  !isHiddenFromAT(el, doc) && (isDisplayHidden(label, doc) || [label, ...ancestors(label)].some((a) => attr(a, "aria-hidden") === "true"));

/** The text a <label> gives to a field, "" when it gives none. */
function labelText(label: El, el: El, doc: Doc): string {
  if (isSilenced(label, el, doc)) return "";
  return (
    ariaLabelledbyText(label, doc) || (attr(label, "aria-label") ?? "").trim() || nameFromContent(label, doc, false, el) || (attr(label, "title") ?? "").trim()
  );
}

/** Does the label name the field? Yes when its content cannot be read: a component, a custom
 *  element or a template may render text the parse does not see. */
const labelSpeaks = (label: El, el: El, doc: Doc): boolean =>
  !isSettled(el, doc) ||
  labelText(label, el, doc) !== "" ||
  (!isSilenced(label, el, doc) && (isTemplated(label, doc) || descendants(label).some((d) => d.tag === "slot" || /[A-Z-]/.test(d.tag))));

/** What the <label>s of a field say, joined as the browser joins them. "" when there is none. */
export const labelElementText = (el: El, doc: Doc): string =>
  collapse(
    labelsOf(el, doc)
      .map((l) => labelText(l, el, doc))
      .join(" "),
  );

/** The labels of a field that really name it. */
export const speakingLabelsOf = (el: El, doc: Doc): El[] => labelsOf(el, doc).filter((l) => labelSpeaks(l, el, doc));

export interface LabelInfo {
  hasLabel: boolean;
  via: "for" | "wrapping" | "aria-labelledby" | "aria-label" | "title" | null;
}

/** Which mechanism labels a form field? A placeholder does NOT count. */
export function controlLabel(el: El, doc: Doc): LabelInfo {
  // Mirror accessibleName's guard: a labelledby is a real label only when it resolves to
  // text, OR is a DYNAMIC binding (present but value unknown). A literal aria-labelledby
  // whose target is missing/empty names nothing — the field is effectively unlabeled.
  if ((attr(el, "aria-labelledby") && ariaLabelledbyText(el, doc)) || labelledbyIsDynamic(el)) return { hasLabel: true, via: "aria-labelledby" };
  if ((boundAttr(el, "aria-label") ?? "").trim()) return { hasLabel: true, via: "aria-label" };
  const [label] = speakingLabelsOf(el, doc);
  if (label) return { hasLabel: true, via: attr(label, "for") && attr(label, "for") === attr(el, "id") ? "for" : "wrapping" };
  if ((attr(el, "title") ?? "").trim()) return { hasLabel: true, via: "title" };
  return { hasLabel: false, via: null };
}

/** Why a <label> that exists does not label this field. `label` is its text. */
export type LabelFailure =
  /** Its `for` names an id that another element holds first. */
  | { kind: "duplicate-id"; id: string; label: string; owner: string }
  /** It is tied to the field, and says nothing: empty, or hidden (`label` is then what it hides). */
  | { kind: "silent-label"; label: string }
  /** It surrounds the field, and goes elsewhere: to the holder of `id`, or to the first field it
   *  contains (no `id`). */
  | { kind: "label-elsewhere"; id: string; label: string; owner: string }
  /** It stands right beside the field, and its `for` holds an id that does not exist. The only
   *  one read from a position: it explains a missing label, it never proves one. */
  | { kind: "dangling-for"; id: string; label: string };

/** The elements just before and just after this one under the same parent, found from its place in
 *  the document: a form may hold thousands of siblings. */
function besides(el: El, doc: Doc): El[] {
  const at = ordinalsOf(doc).get(el)!;
  let before: El | null | undefined = doc.elements[at - 1];
  while (before && before.parent !== el.parent) before = before.parent;
  const after = doc.elements[at + 1 + descendants(el).length];
  return [before, after].filter((e): e is El => !!e && e.parent === el.parent);
}

/** The association that fails, for a field that has no label at all; undefined when the field has
 *  one, or when no <label> was meant for it. */
export function labelFailure(el: El, doc: Doc): LabelFailure | undefined {
  if (!isSettled(el, doc) || controlLabel(el, doc).via) return undefined;
  const id = attr(el, "id");
  const said = (l: El): string => nameFromContent(l, doc, false, el).slice(0, 80);
  const owner = id ? idOwner(doc, id) : undefined;
  const meant = id && owner !== el ? labelsForId(doc, id).find((l) => !inTemplate(l)) : undefined;
  if (id && owner && meant) return { kind: "duplicate-id", id, label: said(meant), owner: owner.tag };
  const [silent] = labelsOf(el, doc);
  if (silent) return { kind: "silent-label", label: said(silent) };
  const around = ancestors(el).find((a) => a.tag === "label");
  if (around) {
    const target = attr(around, "for");
    const holder = target === undefined ? firstIn(around, doc) : idOwner(doc, target);
    return { kind: "label-elsewhere", id: target ?? "", label: said(around), owner: holder?.tag ?? "" };
  }
  const stray = besides(el, doc).find((l) => l.tag === "label" && (attr(l, "for") ?? "") !== "" && !doc.byId.has(attr(l, "for")!));
  return stray ? { kind: "dangling-for", id: attr(stray, "for")!, label: said(stray) } : undefined;
}

const axByTree = new WeakMap<AxNode, Map<number, AxNode>>();
/** The name the browser computed for an element, "" when it exposes the element without one.
 *  Undefined when the capture does not say: no accessibility tree, or no node for the element. A
 *  file field is left out, because the browser names it after its own button. */
export function browserNameOf(el: El, doc: Doc): string | undefined {
  const tree = doc.signals?.axtree;
  const ordinal = ordinalsOf(doc).get(el);
  if (!tree || ordinal === undefined || (el.tag === "input" && (attr(el, "type") ?? "").trim().toLowerCase() === "file")) return undefined;
  let map = axByTree.get(tree);
  if (!map) {
    map = new Map();
    const todo = [tree];
    for (let n = todo.pop(); n; n = todo.pop()) {
      if (n.i !== undefined && !map.has(n.i)) map.set(n.i, n);
      todo.push(...(n.children ?? []));
    }
    axByTree.set(tree, map);
  }
  const node = map.get(ordinal);
  return node && node.tag === el.tag ? (node.name ?? "").trim() : undefined;
}

/** Where the accessibility tree contradicts the markup: "unexpected" when the browser names a
 *  field that nothing in the markup labels (its placeholder put aside), "absent" when it exposes
 *  no name for one that has a label. Neither settles the question alone, so neither accuses. */
export function labelDisagreement(el: El, doc: Doc): "unexpected" | "absent" | undefined {
  const name = browserNameOf(el, doc);
  if (name === undefined) return undefined;
  const { via } = controlLabel(el, doc);
  if (via) return name === "" ? "absent" : undefined;
  return name !== "" && name !== collapse(attr(el, "placeholder") ?? "") ? "unexpected" : undefined;
}
