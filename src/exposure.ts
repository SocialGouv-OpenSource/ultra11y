// WHAT AN ELEMENT EXPOSES IN THE STATE THAT WAS CAPTURED — the one place that answers it (#252).
//
// A DOM holds everything a page may ever show: the mobile copy of a form beside the desktop one,
// the dialog nobody has opened, the slide out of the frame. A capture records ONE state at ONE
// viewport, so « is this element there? » has three answers, and they are independent:
//
//   exposureOf(el, doc).visual   is it drawn, somewhere a sighted user can look or scroll to?
//   exposureOf(el, doc).at       is it in the accessibility tree?
//   exposureOf(el, doc).tab      does the Tab key stop on it?
//
// each "yes", "no" or "unknown". Choose the property the test needs, and act on "no" only:
// "unknown" is what the capture does not say, and it must neither excuse nor accuse.
//
//   sr-only label            visual no       at yes       tab no
//   <button> in aria-hidden  visual yes      at no        tab yes    (the defect itself: keep it)
//   link moved off-screen    visual no       at yes       tab yes
//   field, closed <dialog>   visual no       at no        tab no     (a state to explore)
//
// FOR A RULE. Declare `exposure: "visual" | "at" | "tab"` on it (src/rules/rule.ts) and report
// every element that fails, hidden or not. On a capture, `runRules` drops the findings whose
// element does not have that property and hands them to the audit as UNEXPLORED: the criterion
// cannot conclude until another state of the same page shows the element. A rule that filtered by
// itself would lose that trace. For any OTHER element a rule looks at (a label, a child, an
// owner), ask `exposureOf`, `isHiddenFromAT`, `isDisplayHidden` or `hidesSubtree` directly.
//
// THERE IS NO GLOBAL « VISIBLE ONLY » FILTER, and there must not be one: RGAA 10.8 is about hidden
// content, a hidden text referenced by aria-labelledby names its field, and an element reachable
// with Tab that nobody sees is a defect.
//
// WHAT IT READS. On a capture: the computed styles and boxes of THAT capture (media queries are
// therefore already applied), and the attributes a style does not show (`inert`, `aria-hidden`,
// a closed <details>). On a source file: only what the markup itself hides — `hidden`, an inline
// display/visibility, `aria-hidden` — and everything else is "unknown", since a stylesheet or a
// script may hide or show it.
//
// BEHIND A MODAL <dialog>, everything is inert: drawn, but out of the accessibility tree and of the
// tab ring. The capture records which open dialogs are modal (#255). One that predates it does not
// say, and what lies outside an open <dialog> is then "unknown" to both. An `aria-modal="true"` is
// a declaration: it makes nothing inert, and is not read here.
//
// WHAT IT DOES NOT SAY. `clip-path`, a mask, a text-indent or another element painted on top are
// not recorded: `visual: "yes"` means laid out and not hidden by anything the capture holds.
import { type Doc, type El, ancestors, attr, hasAttr } from "./parse/html.js";
import { pageAddress } from "./same-page.js";
import type { BoxEntry } from "./types.js";

export type Exposed = "yes" | "no" | "unknown";
export type ExposureProperty = "visual" | "at" | "tab";
export type Exposure = Readonly<Record<ExposureProperty, Exposed>>;

// Inline style declarations that take an element (and its subtree) out of the page entirely: all
// a static parse can see of them, which is why source reasoning stays this narrow.
const HIDDEN_STYLE = /(^|;)\s*(display\s*:\s*none|visibility\s*:\s*(hidden|collapse))\s*(;|$)/i;
/** Not drawn by their parent, whatever their computed display says: an image map's area lives on
 *  the image, an SVG title names it. */
const DRAWN_ELSEWHERE = new Set(["area", "title", "desc"]);

/** A page recorded in a browser (src/snapshot.ts), as opposed to a source file or a component
 *  render: only the first has states. */
export const isCapture = (doc: Doc): boolean => doc.signals !== undefined || doc.capture?.page !== undefined;

function hiddenByMarkup(el: El): boolean {
  const hidden = attr(el, "hidden");
  // A literal HTML/JSX boolean attribute is definitely hidden. A JSX expression such as
  // `hidden={busy}` is conditional, though: treating mere attribute presence as always
  // hidden can erase the only possible label of a control and create a false positive.
  return (hidden !== undefined && !hidden.includes("{")) || HIDDEN_STYLE.test(attr(el, "style") ?? "");
}

// ---- one document, read once ---------------------------------------------------------------

/** What an element inherits of its ancestors' hiding, itself included. */
interface Chain {
  /** No box at all: `display: none`, a closed <details>. A descendant cannot take it back. */
  boxless: boolean;
  /** `visibility: hidden`, which a descendant can take back: its own computed value decides. */
  unseen: boolean;
  transparent: boolean;
  ariaHidden: boolean;
  inert: boolean;
}
interface Reading {
  styles: unknown;
  boxes: unknown;
  ordinals: Map<El, number>;
  chains: Map<El, Chain>;
  exposures: Map<El, Exposure>;
  /** The modal <dialog>s: what lies outside them all is inert. Empty when nobody recorded it. */
  modals: El[];
  /** What lies outside one of these may be inert, and the capture does not say: every open
   *  <dialog> when modality was not recorded, the modal ones when several are stacked, since
   *  only the last one opened is live and the order is not recorded. */
  dialogs: El[];
}
const readings = new WeakMap<Doc, Reading>();

function reading(doc: Doc): Reading {
  const known = readings.get(doc);
  if (known && known.styles === doc.signals?.styles && known.boxes === doc.signals?.boxes) return known;
  const open = isCapture(doc) ? doc.elements.filter((e) => e.tag === "dialog" && hasAttr(e, "open")) : [];
  const recorded = doc.signals?.modals?.map((i) => doc.elements[i]);
  // An ordinal that is not an open dialog was recorded on another DOM: it says nothing of this one.
  const modals = recorded?.every((e): e is El => e !== undefined && open.includes(e)) ? recorded : undefined;
  const r: Reading = {
    styles: doc.signals?.styles,
    boxes: doc.signals?.boxes,
    ordinals: new Map(doc.elements.map((el, i) => [el, i])),
    chains: new Map(),
    exposures: new Map(),
    modals: modals ?? [],
    dialogs: modals ? (modals.length > 1 ? modals : []) : open,
  };
  readings.set(doc, r);
  return r;
}

/** Every element's position in document order, the key the signals are joined by. */
export const ordinalsOf = (doc: Doc): ReadonlyMap<El, number> => reading(doc).ordinals;

function cssOf(el: El, doc: Doc): Record<string, string> | undefined {
  const i = reading(doc).ordinals.get(el);
  const css = i === undefined ? undefined : doc.signals?.styles?.get(i)?.css;
  return css?.display === undefined ? undefined : css;
}
const BLOCKS = new Set(
  "address article aside blockquote dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr legend li main nav ol p pre section table td th tr ul".split(
    " ",
  ),
);
/** Is what the element holds set apart from the words beside it: a line break, a box on its own line?
 *  The computed display says it, else the tag. */
export function isSetApart(el: El, doc: Doc): boolean {
  const display = cssOf(el, doc)?.display;
  return el.tag === "br" || (display === undefined ? BLOCKS.has(el.tag) : !/^(inline|contents|none|ruby)/.test(display));
}
/** The text an element holds, with a space on either side when it is set apart. */
export const setApart = (el: El, doc: Doc, text: string): string => (isSetApart(el, doc) ? ` ${text} ` : text);

/** THE WORDS OF AN ELEMENT, AS THEY ARE QUOTED TO A READER: all its markup holds, hidden or not, where
 *  « Réserver<br>le livre » is two words. `visibleText` (src/parse/html.ts) glues them together: it
 *  says whether there is a text, and is not to be shown. */
export function wordsOf(el: El, doc: Doc): string {
  const walk = (e: El): string => e.children.map((c) => (c.type === "text" ? c.data : setApart(c, doc, walk(c)))).join("");
  return walk(el).replace(/\s+/g, " ").trim();
}
function boxOf(el: El, doc: Doc): BoxEntry | undefined {
  const i = reading(doc).ordinals.get(el);
  return i === undefined ? undefined : doc.signals?.boxes?.get(i);
}

const unseen = (css: Record<string, string>): boolean => css.visibility === "hidden" || css.visibility === "collapse";
const isSummaryOf = (el: El, details: El): boolean => details.children.find((c) => c.type === "element" && c.tag === "summary") === el;

function chainOf(el: El, doc: Doc): Chain {
  const { chains, modals } = reading(doc);
  // Iterative on purpose: a generated page nests deeper than a recursion should.
  const todo: El[] = [];
  for (let n: El | null = el; n && !chains.has(n); n = n.parent) todo.push(n);
  for (const n of todo.reverse()) {
    const up = n.parent ? chains.get(n.parent) : undefined;
    const css = cssOf(n, doc);
    // The content of a closed <details> keeps an ordinary computed display.
    const folded = css && n.parent?.tag === "details" && !hasAttr(n.parent, "open") && !isSummaryOf(n, n.parent);
    const none = css ? (css.display === "none" && !DRAWN_ELSEWHERE.has(n.tag)) || folded === true : hiddenByMarkup(n);
    chains.set(n, {
      boxless: up?.boxless === true || none,
      unseen: css ? unseen(css) : up?.unseen === true,
      transparent: up?.transparent === true || Number.parseFloat(css?.opacity ?? "1") === 0,
      ariaHidden: up?.ariaHidden === true || attr(n, "aria-hidden") === "true",
      // A modal dialog escapes the inertness around it, its own `inert` excepted.
      inert: (modals.includes(n) ? false : up ? up.inert : modals.length > 0) || (isCapture(doc) && hasAttr(n, "inert")),
    });
  }
  return chains.get(el)!;
}

// ---- drawn where it can be seen ------------------------------------------------------------

const clips = (v: string | undefined): boolean => v === "hidden" || v === "clip";

/** Can a sighted user look at, or scroll to, some part of the element's box? */
function inSight(el: El, doc: Doc): Exposed {
  const box = boxOf(el, doc);
  const css = cssOf(el, doc);
  if (!box || !css) return "unknown";
  const root = doc.elements.find((e) => e.tag === "html");
  // Boxes are relative to the viewport. The root's own box says how far the page was scrolled
  // when the state was captured, and what was scrolled past is not off-screen.
  const origin = (root && boxOf(root, doc)) || { x: 0, y: 0 };
  let pinned = false;
  let position = css.position ?? "static";
  const clipped = (a: Record<string, string>, b: BoxEntry): boolean =>
    (clips(a.overflowX) && (b.w <= 1 || box.x + box.w <= b.x || box.x >= b.x + b.w)) ||
    (clips(a.overflowY) && (b.h <= 1 || box.y + box.h <= b.y || box.y >= b.y + b.h));
  if ((clips(css.overflowX) && box.w <= 1) || (clips(css.overflowY) && box.h <= 1)) return "no";
  for (const a of ancestors(el)) {
    if (position === "fixed") pinned = true;
    if (pinned || a.tag === "body" || a.tag === "html") break;
    const style = cssOf(a, doc);
    const at = boxOf(a, doc);
    if (!style) continue;
    // An absolutely positioned box is clipped from its containing block up, not before.
    if (position === "absolute" && (style.position ?? "static") === "static") continue;
    if (at && clipped(style, at)) return "no";
    position = style.position ?? "static";
  }
  const x = pinned ? box.x : box.x - origin.x;
  const y = pinned ? box.y : box.y - origin.y;
  // Right to left, the page scrolls towards negative abscissae.
  const rtl = (root && (attr(root, "dir") ?? "").toLowerCase() === "rtl") === true;
  if ((!rtl && box.w > 0 && x + box.w <= 0) || (box.h > 0 && y + box.h <= 0)) return "no";
  // No area of its own, yet its children may be drawn outside it.
  return box.w > 0 && box.h > 0 ? "yes" : "unknown";
}

// ---- the tab ring --------------------------------------------------------------------------

const CONTROLS = new Set(["button", "input", "select", "textarea"]);
const DISABLEABLE = new Set([...CONTROLS, "option", "optgroup", "fieldset"]);
const NATIVE_STOPS = new Set(["button", "select", "textarea", "iframe", "summary"]);

/** The element whose `disabled` disables what `el` is in, itself included. A disabled fieldset spares
 *  what its first legend holds, which another one around it may still disable. */
export function disabledBy(el: El): El | undefined {
  for (let n: El | null = el, from: El | undefined; n; from = n, n = n.parent) {
    if (!DISABLEABLE.has(n.tag) || !hasAttr(n, "disabled")) continue;
    const spared = n.tag === "fieldset" && from?.tag === "legend" && n.children.find((c): c is El => c.type === "element" && c.tag === "legend") === from;
    if (!spared) return n;
  }
  return undefined;
}

/** Is it a control that HTML disables, by its own attribute or by what it is in? The ONE answer: a
 *  control that a rule holds inactive and another one operates has two states. */
export const isDisabled = (el: El): boolean => DISABLEABLE.has(el.tag) && disabledBy(el) !== undefined;

/** Does the markup put the element in the tab ring, shown or not? */
export function isTabStop(el: El): boolean {
  const ti = attr(el, "tabindex");
  if (ti !== undefined && Number.parseInt(ti, 10) < 0) return false;
  if (hasAttr(el, "disabled")) return false;
  if (ti !== undefined) return true;
  if (el.tag === "a" || el.tag === "area") return hasAttr(el, "href");
  if (el.tag === "input") return (attr(el, "type") ?? "").toLowerCase() !== "hidden";
  return NATIVE_STOPS.has(el.tag) || (attr(el, "contenteditable") ?? "false") !== "false";
}

function tabOf(el: El, doc: Doc): Exposed {
  if (isDisplayHidden(el, doc) || chainOf(el, doc).inert) return "no";
  if (!isTabStop(el)) {
    // A component, a custom element or a player may hold a stop the markup does not show.
    return /[A-Z-]/.test(el.tag) || ["object", "embed", "audio", "video"].includes(el.tag) ? "unknown" : "no";
  }
  if (isCapture(doc) && isDisabled(el)) return "no";
  // Tab stops on one radio button of a group, and which one depends on the live state.
  const radio = el.tag === "input" && (attr(el, "type") ?? "").toLowerCase() === "radio" && !hasAttr(el, "checked");
  return radio || !cssOf(el, doc) || outsideOpenDialog(el, doc) ? "unknown" : "yes";
}

const outsideOpenDialog = (el: El, doc: Doc): boolean => {
  const { dialogs, modals } = reading(doc);
  if (!dialogs.length) return false;
  const inside = (d: El): boolean => d === el || ancestors(el).includes(d);
  return modals.length ? !dialogs.every(inside) : !dialogs.some(inside);
};

// ---- the interface -------------------------------------------------------------------------

/** What the element exposes in this document: see the header. Cheap to call again. */
export function exposureOf(el: El, doc: Doc): Exposure {
  const { exposures } = reading(doc);
  const known = exposures.get(el);
  if (known) return known;
  const c = chainOf(el, doc);
  const gone = c.boxless || c.unseen;
  const computed = cssOf(el, doc) !== undefined && el.tag !== "area";
  const out: Exposure = {
    visual: gone || c.transparent ? "no" : computed ? inSight(el, doc) : "unknown",
    at: gone || c.ariaHidden || c.inert ? "no" : computed && !outsideOpenDialog(el, doc) ? "yes" : "unknown",
    tab: tabOf(el, doc),
  };
  exposures.set(el, out);
  return out;
}

/** Is the element not rendered at all (no box, no accessibility node, no focus), whatever its
 *  ARIA says? Off-screen, transparent or clipped content IS rendered: it can be reached. */
export const isDisplayHidden = (el: El, doc: Doc): boolean => chainOf(el, doc).boxless || chainOf(el, doc).unseen;

/** Is the element out of the accessibility tree? Such an element exposes no name to anyone. */
export const isHiddenFromAT = (el: El, doc: Doc): boolean => exposureOf(el, doc).at === "no";

/** Does the element itself take its own subtree out of rendering? For a walk DOWN from a root
 *  that may itself be hidden (the content of a closed dialog, an aria-labelledby target): only
 *  what is hidden within the root counts. Without a document, the markup alone is read. */
export function hidesSubtree(el: El, doc?: Doc): boolean {
  const css = doc && !DRAWN_ELSEWHERE.has(el.tag) ? cssOf(el, doc) : undefined;
  if (!css || !doc) return hiddenByMarkup(el);
  if (css.display === "none") return true;
  const above = el.parent ? cssOf(el.parent, doc) : undefined;
  return unseen(css) && !(above && unseen(above));
}

/** Does the MARKUP of a source file put the element out of the accessibility tree? False on a
 *  capture, where `Rule.exposure` settles the rule's subject and keeps track of it. */
export const hiddenInSource = (el: El, doc: Doc): boolean => !isCapture(doc) && isHiddenFromAT(el, doc);

/** Is the element left out of THIS state, so that another one is expected to show it: a closed
 *  dialog, an inert panel, a slide out of the frame? Not a text clipped to a point for screen
 *  readers alone, nor what only `aria-hidden` removes: no other state would show those. */
export function awaitsAnotherState(el: El, doc: Doc): boolean {
  if (isDisplayHidden(el, doc) || chainOf(el, doc).inert) return true;
  if (exposureOf(el, doc).visual !== "no") return false;
  return ![el, ...ancestors(el)].some((a) => {
    const box = boxOf(a, doc);
    return box !== undefined && box.w <= 1 && box.h <= 1 && clips(cssOf(a, doc)?.overflowX);
  });
}

// ---- one element across the states of a page -----------------------------------------------

/** The page a capture is a state of: its address, without the place in it. `#/a` and `#/b` are two pages. */
export const pageAddressOf = (doc: Doc): string => pageAddress(doc.capture?.url ?? "") || doc.file;

/** What identifies an element from one capture of a page to another, where its ordinal moves: its
 *  id, else the attributes a state does not change and its own text. */
function identityOf(el: El): string {
  const id = attr(el, "id");
  if (id) return `${el.tag}#${id}`;
  const unchanging = ["name", "type", "href", "src", "alt", "for", "title"].map((a) => attr(el, a) ?? "").join("|");
  const text = el.children.map((c) => (c.type === "text" ? c.data : "")).join(" ");
  return `${el.tag}|${unchanging}|${text.replace(/\s+/g, " ").trim().slice(0, 80)}`;
}

/** The elements of a capture another capture of the same page can be compared with. An identity
 *  two elements share (the two copies of a responsive field) names neither, and is left out: the
 *  visible copy must never answer for the hidden one. */
export function identitiesOf(doc: Doc): Map<El, string> {
  const byIdentity = new Map<string, El | null>();
  for (const el of doc.elements) {
    const identity = identityOf(el);
    byIdentity.set(identity, byIdentity.has(identity) ? null : el);
  }
  return new Map([...byIdentity].flatMap(([identity, el]) => (el ? [[el, identity] as const] : [])));
}

/** Was this element of one capture PROVEN to be displayed, or given to assistive technology, in another
 *  capture of the same page? `own`: that capture is the one the element was read in, parsed again with
 *  its signals. The computed styles say it: with none, nothing does. A <details> keeps a box while
 *  closed, so its content is what counts. */
export function isShownIn(el: El, doc: Doc, state: Doc, own: boolean): boolean {
  const id = attr(el, "id");
  const identity = id ? undefined : identitiesOf(doc).get(el);
  const twin = own
    ? state.elements[doc.elements.indexOf(el)]
    : id
      ? state.byId.get(id)
      : identity && [...identitiesOf(state)].find(([, other]) => other === identity)?.[0];
  if (!twin || twin.tag !== el.tag || (twin.tag === "details" && !hasAttr(twin, "open"))) return false;
  const is = exposureOf(twin, state);
  return (is.visual === "yes" || is.at === "yes") && !awaitsAnotherState(twin, state);
}
