// RENDERED RULES — criteria that only a real browser can answer, decided OFFLINE from a page
// snapshot's signals (src/snapshot.ts).
//
// The static engine reads source; `scan` needs a live browser and a served app. These rules
// sit in between: they read the COMPUTED styles, the LAID-OUT boxes and the SCREENSHOT that a
// snapshot recorded, so CI can decide contrast and colour-only affordances with no browser
// and no running server — from a committed artefact.
//
// Every rule here is inert without `doc.signals`, so an ordinary source audit is byte-for-byte
// unchanged. And every one of them reports only what it MEASURED: a colour it could not
// resolve, a region the screenshot could not settle, an element past the collector's cap — all
// leave the criterion undecided rather than guessed. That is the whole reason this tier is
// trustworthy: it can say "non-conforming" because it can also say "I don't know".
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { contrastRatio, formatRatio, over, parseColor, type RGBA } from "../color.js";
import { awaitsAnotherState, disabledBy, exposureOf, ordinalsOf, wordsOf } from "../exposure.js";
import { isButton, roleOf } from "../buttons.js";
import { textLink } from "../links.js";
import { contrastParams } from "../messages.js";
import { accessibleName, inIconFont, labelElementText } from "../name.js";
import { ancestors, attr, descendants, hasAttr, visibleText, type Doc, type El } from "../parse/html.js";
import { matchesSelector, parseSelectors, type Selector } from "../parse/selector.js";
import { decodePng, dominantBackground, type Image } from "../pixel.js";
import type { AxeContrast, BoxEntry, ContrastException, ContrastMeasure, ContrastUnresolved, RenderSignals, StyleEntry } from "../types.js";
import { selectorOf, type Rule, type RuleFinding } from "./rule.js";

const SKIP_TAGS = new Set(["script", "style", "head", "title", "meta", "noscript", "link", "html", "br", "wbr"]);

/** The style entry for an element, by its document-order index. */
function styleAt(doc: Doc, i: number): StyleEntry | undefined {
  return doc.signals?.styles?.get(i);
}

const WORD = /[\p{L}\p{N}]/u;

// WCAG 1.4.3 and 1.4.11 exempt « inactive user interface components » (#104): a disabled
// control, or anything inside a disabled fieldset, or marked aria-disabled, by itself or an
// ancestor. The first legend of a disabled fieldset is outside it for the controls it holds; with
// none, it only names a group in which nothing is active.
const CONTROL = new Set(["button", "input", "select", "textarea"]);
function inactive(el: El): boolean {
  const chain = [el, ...ancestors(el)];
  if (chain.some((n) => attr(n, "aria-disabled") === "true") || disabledBy(el)) return true;
  const legend = chain.find((n) => n.tag === "legend");
  return legend?.parent != null && disabledBy(legend.parent) !== undefined && !descendants(legend).some((n) => CONTROL.has(n.tag));
}

// ---- THE CONTRAST MEASURE (#264) ----------------------------------------------------------
//
// One function measures, and every surface reads its records (`ContrastMeasure`, src/types.ts):
// the rules below turn a failure into a finding, the judge's brief quotes every record, the audit
// keeps the ones that could not be measured. No model takes part, so the same capture gives the
// same records whatever is ruled afterwards.
//
// What it will not do is invent a value. A background that is an image, a gradient, another
// element or a pseudo-element is looked up on the screenshot when there is one, and otherwise
// stated as unmeasured with its cause.

interface Painted {
  color: RGBA;
  composited: boolean;
}
type Resolved = Painted | { cause: ContrastUnresolved };
const CLEAR: RGBA = { r: 0, g: 0, b: 0, a: 0 };
const OPAQUE = 0.999;

/** One entry per measured element, in document order. */
export interface MeasuredElement {
  el: El;
  m: ContrastMeasure;
}

/** Everything one capture's measures share, read once. */
interface Sheet {
  doc: Doc;
  index: ReadonlyMap<El, number>;
  /** The computed styles, as they are painted: see `painted`. */
  css(el: El): Record<string, string> | undefined;
  box(el: El): BoxEntry | undefined;
  painters: Painter[];
  pseudo: PseudoRule[] | undefined;
  axe: Map<El, AxeContrast>;
  axeValues: boolean;
  /** axe's list is complete and every entry names one element, so its silence says something. */
  axeWhole: boolean;
  mechanism: boolean;
  screenshot(): Image | undefined;
}

/** `display: contents` generates no box: whatever the element declares of a background, a border or
 *  an effect is painted nowhere, while its descendants still inherit its text properties. */
const NO_BOX: Record<string, string> = {
  backgroundColor: "rgba(0, 0, 0, 0)",
  backgroundImage: "none",
  borderTopStyle: "none",
  borderRightStyle: "none",
  borderBottomStyle: "none",
  borderLeftStyle: "none",
  outlineStyle: "none",
  boxShadow: "none",
  opacity: "1",
  filter: "none",
  mixBlendMode: "normal",
  position: "static",
};
/** WHAT THE BROWSER DRAWS OF A NATIVE CONTROL, whatever the stylesheet says: compared in Chromium,
 *  control by control, with each declaration alone on the page. The computed styles never tell: they
 *  give the background nobody painted as they give any other.
 *
 *                             its own box                          drawn by the browser besides
 *    radio, checkbox          nothing of it is painted, unless     all of it: the ring, the square, the
 *                             `appearance: none`                   check mark (`accent-color`)
 *    range                    the same                             the track and the thumb; the thumb
 *                                                                  stays under `appearance: none`
 *    color, file, date…       background and border, as declared   the swatch, the « Choose file »
 *                                                                  button, the icon of the picker
 *    select, drop-down        background and border, as declared   the arrow, in `color`, unless
 *                                                                  `appearance: none`
 *    text field, text area,   background and border, as declared   nothing
 *    list box, button
 *
 *  An outline and a shadow are painted around every one of them. A capture that does not record
 *  `appearance` does not say whose drawing it is. */
const DRAWN_WHOLE = new Set(["radio", "checkbox", "range"]);
const DRAWN_INSIDE = new Set(["range", "color", "file", "date", "datetime-local", "month", "week", "time"]);
const drawnByBrowser = (el: El, css: Record<string, string>): boolean => el.tag === "input" && DRAWN_WHOLE.has(typeAttr(el)) && css.appearance !== "none";

/** The declarations a native control does not paint: its background and its border. */
const UNPAINTED: Record<string, string> = Object.fromEntries(Object.entries(NO_BOX).filter(([k]) => /^(background|border)/.test(k)));

const painted = (el: El, css: Record<string, string> | undefined): Record<string, string> | undefined =>
  css?.display === "contents" ? { ...css, ...NO_BOX } : css && drawnByBrowser(el, css) ? { ...css, ...UNPAINTED } : css;

// ---- compositing --------------------------------------------------------------------------

/** The colour seen where `top` is painted on `el`: its own background, then each ancestor's, the
 *  translucent layers and the opacity groups composited in order. A background image is a layer
 *  whose colour nobody knows — unless something opaque already covers it. */
function compose(sheet: Sheet, el: El | null, top: RGBA = CLEAR): Resolved {
  let acc = top;
  let composited = false;
  let root: Record<string, string> | undefined;
  for (let n = el; n; n = n.parent) {
    const css = sheet.css(n);
    if (!css) continue;
    root = css;
    if ((css.filter ?? "none") !== "none" || (css.mixBlendMode ?? "normal") !== "normal") return { cause: "effect" };
    if (acc.a < OPAQUE) {
      const image = css.backgroundImage;
      if (image && image !== "none") return { cause: /gradient\(/i.test(image) ? "gradient" : "background-image" };
      const declared = css.backgroundColor;
      const bg = declared ? parseColor(declared) : CLEAR;
      if (!bg) return { cause: "colour-syntax" };
      if (bg.a > 0 && acc.a > 0) composited = true;
      acc = over(acc, bg);
    }
    const opacity = Number.parseFloat(css.opacity ?? "1");
    if (opacity < 1) {
      acc = { ...acc, a: acc.a * opacity };
      composited = true;
    }
  }
  // Below the root there is only the browser's canvas. It is white in a light colour scheme, which
  // is what CSS defines and axe-core assumes; a capture that does not give the scheme does not say.
  if (acc.a < OPAQUE && /^(normal|(only )?light( only)?)$/.test(root?.colorScheme ?? "")) {
    if (acc.a > 0) composited = true;
    acc = over(acc, { r: 255, g: 255, b: 255, a: 1 });
  }
  if (acc.a < OPAQUE) return { cause: "no-opaque-background" };
  return { color: { ...acc, a: 1 }, composited };
}

/** Is there a translucent group between the element and the page? */
const inTranslucentGroup = (sheet: Sheet, el: El): boolean => [el, ...ancestors(el)].some((n) => Number.parseFloat(sheet.css(n)?.opacity ?? "1") < 1);

// ---- what is painted behind, outside the ancestors ---------------------------------------

const REPLACED = new Set(["img", "video", "canvas", "svg", "iframe", "object", "embed"]);
const SVG_SHAPES = new Set(["rect", "circle", "ellipse", "path", "polygon", "polyline", "image", "use"]);
interface Painter {
  el: El;
  box: BoxEntry;
  kind: "replaced" | "image" | "colour" | "shape";
}

function paintersOf(doc: Doc, index: ReadonlyMap<El, number>): Painter[] {
  const out: Painter[] = [];
  for (const [el, i] of index) {
    const box = doc.signals?.boxes?.get(i);
    const css = painted(el, styleAt(doc, i)?.css);
    if (!box || !css || box.w < 4 || box.h < 4 || el.tag === "html" || el.tag === "body") continue;
    const kind = SVG_SHAPES.has(el.tag)
      ? css.fill === "none"
        ? undefined
        : "shape"
      : REPLACED.has(el.tag)
        ? "replaced"
        : (css.backgroundImage ?? "none") !== "none"
          ? "image"
          : (parseColor(css.backgroundColor ?? "")?.a ?? 0) > 0
            ? "colour"
            : undefined;
    if (kind && exposureOf(el, doc).visual !== "no") out.push({ el, box, kind });
  }
  return out;
}

/** The outermost ancestor-or-self of `el`, below `common`, that has its own place in the stack. */
function layerOf(sheet: Sheet, el: El, common: El | undefined): { root: El; z: number | undefined; pinned: boolean } | undefined {
  let found: El | undefined;
  for (let n: El | null = el; n && n !== common; n = n.parent) {
    const css = sheet.css(n);
    if (css && ((css.position ?? "static") !== "static" || Number.parseFloat(css.opacity ?? "1") < 1)) found = n;
  }
  if (!found) return undefined;
  const css = sheet.css(found)!;
  const z = css.zIndex === undefined ? undefined : css.zIndex === "auto" ? 0 : Number.parseInt(css.zIndex, 10);
  return { root: found, z, pinned: css.position === "fixed" || css.position === "sticky" };
}

/** Does an opaque background inside this part of the tree cover whatever is painted below it? */
function coversBelow(sheet: Sheet, el: El, stop: El | null | undefined): boolean {
  for (let n: El | null = el; n && n !== stop; n = n.parent) {
    const css = sheet.css(n);
    if ((parseColor(css?.backgroundColor ?? "")?.a ?? 0) >= OPAQUE && Number.parseFloat(css?.opacity ?? "1") >= 1) return true;
  }
  return false;
}

/** Is another element, that is not an ancestor, painted behind this one? `unknown` when the two
 *  overlap and the capture does not say which is on top. What is painted IN FRONT changes nothing:
 *  a banner over a paragraph is not the paragraph's background. */
function paintedBehind(sheet: Sheet, el: El): "no" | "behind" | "unknown" {
  const box = sheet.box(el);
  if (!box) return "no";
  let chain: Set<El> | undefined;
  let doubt = false;
  for (const p of sheet.painters) {
    const w = Math.min(box.x + box.w, p.box.x + p.box.w) - Math.max(box.x, p.box.x);
    const h = Math.min(box.y + box.h, p.box.y + p.box.h) - Math.max(box.y, p.box.y);
    if (w <= 2 || h <= 2 || p.el === el) continue;
    chain ??= new Set(ancestors(el));
    if (chain.has(p.el)) continue;
    const theirs = ancestors(p.el);
    if (theirs.includes(el)) continue;
    const common = theirs.find((a) => chain?.has(a));
    const order = (sheet.index.get(p.el) ?? 0) < (sheet.index.get(el) ?? 0);
    if (p.kind === "shape") {
      // Inside one drawing, the order of the document is the order of painting.
      if (order && common && (common.tag === "svg" || ancestors(common).some((a) => a.tag === "svg"))) return "behind";
      continue;
    }
    const mine = layerOf(sheet, el, common);
    const other = layerOf(sheet, p.el, common);
    // A dialog with a background of its own hides what it covers, whatever the order.
    if ((mine || other) && coversBelow(sheet, el, mine ? mine.root.parent : common)) continue;
    if (!other) {
      // In the normal flow only a picture is worth the doubt: two blocks do not share their place.
      if (mine ? (mine.z ?? 0) >= 0 : p.kind !== "colour") return "behind";
      continue;
    }
    if (other.pinned && !mine?.pinned) {
      if ((other.z ?? 0) >= 0) continue;
      return "behind";
    }
    if (other.z === undefined || (mine && mine.z === undefined)) {
      doubt = true;
      continue;
    }
    const level = mine?.z ?? 0;
    if (other.z < level || (other.z === level && mine && order)) return "behind";
  }
  return doubt ? "unknown" : "no";
}

// ---- pseudo-elements ----------------------------------------------------------------------

const drawnContent = (v: string | undefined): boolean => v !== undefined && !/^(none|normal)?$/.test(v.trim());

/** A stylesheet rule that draws a `::before` or an `::after`. */
export interface PseudoRule {
  selectors: Selector[];
  decls: Record<string, string>;
  media?: string;
}
const pseudoRules = new WeakMap<object, PseudoRule[]>();

/** Every such rule of a capture, or undefined when its stylesheets were not all read. */
export function pseudoRulesOf(doc: Doc): PseudoRule[] | undefined {
  const digest = doc.signals?.css;
  if (!digest || digest.unreadable > 0 || digest.truncated) return undefined;
  let rules = pseudoRules.get(digest);
  if (!rules) {
    rules = digest.rules
      .filter((r) => /:(before|after)\b/i.test(r.selector))
      .map((r) => ({
        // A selector this engine cannot read may match anything.
        selectors: (parseSelectors(r.selector) ?? [{ steps: [{ tests: [() => undefined] }], pseudoElement: "before" }]).filter((s) =>
          /^(before|after)$/.test(s.pseudoElement ?? ""),
        ),
        decls: r.decls,
        ...(r.media ? { media: r.media } : {}),
      }));
    pseudoRules.set(digest, rules);
  }
  return rules;
}

/** The declarations of the `::before`/`::after` rules that may apply to the element, or undefined
 *  when the stylesheets were not all read: the capture then cannot say there is none. */
function pseudoDeclarations(sheet: Sheet, el: El): Record<string, string>[] | undefined {
  return sheet.pseudo?.filter((r) => r.selectors.some((s) => matchesSelector(el, s) !== false)).map((r) => r.decls);
}

/** Does a pseudo-element cover the element, or one of its ancestors, with a background? axe asks
 *  the browser itself; without its answer, only a layer stretched over its parent counts. */
function pseudoBehind(sheet: Sheet, el: El): boolean {
  const said = sheet.axe.get(el);
  if (sheet.axeValues || said) return said?.reason === "pseudoContent";
  if (!sheet.pseudo?.length) return false;
  return [el, ...ancestors(el)].some((n) => {
    const decls = Object.assign({}, ...(pseudoDeclarations(sheet, n) ?? [])) as Record<string, string>;
    if (!drawnContent(decls.content) || !/absolute|fixed/.test(decls.position ?? "")) return false;
    const stretched = ["top", "right", "bottom", "left"].every((k) => /^0(px|%)?$/.test(decls[k] ?? "")) || (decls.width === "100%" && decls.height === "100%");
    const paints = /url\(|gradient\(/.test(decls.backgroundImage ?? "") || (parseColor(decls.backgroundColor ?? "")?.a ?? 0) > 0;
    return stretched && paints;
  });
}

// ---- one capture --------------------------------------------------------------------------

const MECHANISMS = new Set(["button", "a", "input", "select", "label", "summary"]);
const CONTRAST_CONTROL = /contrast/i;
// The other names such a control goes by. The glossary asks for « [un] composant d'interface dont
// l'activation permet de modifier l'apparence du site ou de la page », and requires no word: these are
// the ones in use for a dark mode, a theme switch or a display panel. A word that also names a subject
// or a layout does not count by itself: « Accessibilité : partiellement conforme » is the footer link
// of every public site, « Thème » filters a list, « Affichage en grille » arranges one.
const LIGHT = "dark|light|night|day|sombre|clair|foncee?|nuit|jour|lisible";
const SETTINGS =
  "settings?|options?|preferences?|tools?|menu|panel|parametres?|reglages?|outils?|panneau|personnaliser|adapter|modifier|customi[sz]e|adjust|configurer";
const APPEARANCE_CONTROL = new RegExp(
  [
    "\\b(lisibilite|legibility|readability|confort de lecture|confort visuel|malvoyante?s?|basse vision|low vision)\\b",
    `\\b(mode|theme|version|affichage)\\s+(${LIGHT})\\b`,
    `\\b(${LIGHT})\\s+(mode|theme|version)\\b`,
    "\\b(changer|basculer|inverser|changer de|changer le|basculer le|switch|toggle|change|invert)\\s+(de |le |les |the )?(themes?|couleurs?|colou?rs?|apparence|appearance)\\b",
    "\\btheme\\s+(switch(er)?|toggle|selector|du site|d'affichage|de couleurs?)\\b",
    `\\b(${SETTINGS})\\b.{0,12}\\b(affichage|apparence|accessibilite|display|appearance|accessibility|theme)\\b`,
    "\\b(display|appearance|accessibility|theme)\\s+(settings?|options?|preferences?|tools?|menu|panel)\\b",
    "^(affichage|display|apparence|appearance|theme)$",
  ].join("|"),
);
const plain = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\u2019/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Acts on this page: a link to another one is about the subject it names. */
const actsHere = (e: El): boolean =>
  (e.tag === "a" ? /^([#?]|javascript:|$)/i.test((attr(e, "href") ?? "").trim()) : e.tag !== "label" && MECHANISMS.has(e.tag)) ||
  isButton(e) ||
  roleOf(e) === "switch";

/** Does the page offer a control that may change its contrast? RGAA accepts a sufficient contrast
 *  obtained through such a mechanism (3.2.1 to 3.2.5, 3.3.1, 3.3.4), and whether this one gives it is
 *  not measured here: a failure beside it is left to the judge. The name is all that is read, so a
 *  mechanism whose name says nothing of it is not seen, and the failure is then reported as proven. */
const offersContrast = (doc: Doc): boolean =>
  doc.elements.some((e) => {
    const here = actsHere(e);
    if (!here && !MECHANISMS.has(e.tag) && attr(e, "role") === undefined) return false;
    const label = e.tag === "input" || e.tag === "select" ? labelElementText(e, doc) : accessibleName(e, doc);
    const said = [label, attr(e, "aria-label"), attr(e, "title"), attr(e, "value"), wordsOf(e, doc).slice(0, 80)].filter((s): s is string => !!s);
    return CONTRAST_CONTROL.test(said.join(" ")) || (here && said.some((s) => APPEARANCE_CONTROL.test(plain(s))));
  });

/** Every element that answers to what axe or a probe named: its selector, else its markup.
 *
 *  axe writes one entry per document, so that `["#w", "#t"]` is #t in the frame #w, whose document no
 *  capture holds: an element of the page with the same markup is another one. Inside a shadow root the
 *  entry is itself a path, `[["x-card", "#t"]]`, or `"x-card,#t"` in a record that made strings of the
 *  entries: no selector axe writes holds a comma of its own. It is followed into the shadow root the
 *  markup declares, the only one a capture can hold. */
function axeCandidates(doc: Doc, node: { target?: string[]; html?: string }): El[] {
  if ((node.target?.length ?? 0) > 1) return [];
  const path = node.target?.length ? parseSelectors(String(node.target[0])) : undefined;
  let bySelector = doc.elements;
  for (const [i, selector] of (path ?? []).entries()) {
    if (i) {
      const shadow = bySelector.length === 1 && bySelector[0]!.children.find((c): c is El => c.type === "element" && hasAttr(c, "shadowrootmode"));
      if (!shadow) return [];
      bySelector = descendants(shadow);
    }
    bySelector = bySelector.filter((e) => matchesSelector(e, selector) === true);
  }
  if (path && (bySelector.length === 1 || path.length > 1)) return bySelector;
  const html = node.html ?? "";
  const byMarkup = html ? doc.elements.filter((e) => doc.source.startsWith(html, e.start)) : [];
  return byMarkup.length || !path ? byMarkup : bySelector;
}

/** The element axe or a probe named, when exactly one answers. */
export function axeTarget(doc: Doc, node: { target?: string[]; html?: string }): El | undefined {
  const found = axeCandidates(doc, node);
  return found.length === 1 ? found[0] : undefined;
}

/** Past these counts the producer cut the list: src/axe-engine.ts, and the older violation digest. */
const AXE_LISTED = { contrast: 200, violations: 10 };

function axeContrasts(doc: Doc): { by: Map<El, AxeContrast>; whole: boolean } {
  const axe = doc.signals?.axe;
  const listed =
    axe?.contrast ??
    (axe?.violations ?? [])
      .filter((v) => v.id === "color-contrast")
      .flatMap((v) => (v.nodes ?? []).map((n): AxeContrast => ({ result: "fail", target: n.target ?? [], html: n.html ?? "" })));
  const by = new Map<El, AxeContrast>();
  for (const c of listed) {
    const el = axeTarget(doc, c);
    if (el) by.set(el, c);
  }
  return { by, whole: by.size === listed.length && listed.length < AXE_LISTED[axe?.contrast ? "contrast" : "violations"] };
}

function sheetOf(doc: Doc): Sheet {
  const index = ordinalsOf(doc);
  const at = <T>(el: El, from: ReadonlyMap<number, T> | undefined): T | undefined => {
    const i = index.get(el);
    return i === undefined ? undefined : from?.get(i);
  };
  const axe = axeContrasts(doc);
  let shot: Image | null | undefined;
  return {
    doc,
    index,
    css: (el) => painted(el, at(el, doc.signals?.styles)?.css),
    box: (el) => at(el, doc.signals?.boxes),
    painters: doc.signals?.boxes ? paintersOf(doc, index) : [],
    pseudo: pseudoRulesOf(doc),
    axe: axe.by,
    axeWhole: axe.whole,
    axeValues: doc.signals?.axe?.contrast !== undefined,
    mechanism: offersContrast(doc),
    screenshot: () => {
      if (shot === undefined) {
        try {
          const { screenshot: file, screenshotSha256: hash } = doc.signals ?? {};
          const png = file ? readFileSync(file) : undefined;
          // Another collection's picture, or one edited since: its pixels are not under these boxes.
          shot = png && (!hash || createHash("sha256").update(png).digest("hex") === hash) ? decodePng(png) : null;
        } catch {
          shot = null; // unreadable screenshot: no measurement
        }
      }
      return shot ?? undefined;
    },
  };
}

const STATE_ATTRIBUTES = ["aria-selected", "aria-current", "aria-pressed", "aria-checked", "aria-expanded", "checked"];
function elementStateOf(el: El): string | undefined {
  const said = STATE_ATTRIBUTES.filter((a) => attr(el, a) !== undefined).map((a) => (a === "checked" ? a : `${a}="${attr(el, a)}"`));
  return said.length ? said.join(" ") : undefined;
}

function blank(sheet: Sheet, el: El, subject: ContrastMeasure["subject"], threshold: number): Omit<ContrastMeasure, "outcome"> {
  const state = sheet.doc.capture?.page;
  const elementState = elementStateOf(el);
  return {
    v: 1,
    subject,
    selector: selectorOf(el),
    line: el.line,
    ...(state ? { state } : {}),
    ...(elementState ? { elementState } : {}),
    threshold,
  };
}
const rgb = ({ r, g, b }: RGBA): { r: number; g: number; b: number } => ({ r, g, b });

// ---- 3.2: the texts ------------------------------------------------------------------------

/** WCAG 1.4.3 large text, from COMPUTED values (no unit guessing needed — the browser already
 *  resolved everything to px). ≥24px, or ≥18.66px when bold. */
const LARGE_PX = 24;
const LARGE_BOLD_PX = 18.66;
/** RGAA 3.2.2 and 3.2.4 write the same limit « 18,5px ». */
const RGAA_LARGE_BOLD_PX = 18.5;

export function typeOf(css: Record<string, string>): { fontSize?: number; fontWeight: number; bold: boolean } {
  const px = Number.parseFloat(css.fontSize ?? "");
  const declared = Number.parseInt(css.fontWeight ?? "400", 10);
  const fontWeight = Number.isFinite(declared) ? declared : css.fontWeight === "bold" ? 700 : 400;
  return { ...(Number.isFinite(px) ? { fontSize: px } : {}), fontWeight, bold: fontWeight >= 700 };
}

const LOGO = /(^|[\s_-])logo(type)?([\s_-]|$)/i;

/** The special case a failing text may fall under, which the engine cannot settle. */
function textDoubt(
  sheet: Sheet,
  el: El,
  text: string,
  css: Record<string, string>,
  ratio: number,
  size: ReturnType<typeof typeOf>,
): ContrastException | undefined {
  const chain = [el, ...ancestors(el)];
  if (chain.some((n) => attr(n, "aria-hidden") === "true") || !WORD.test(text) || inIconFont(el)) return "decorative";
  if (chain.some((n) => LOGO.test(`${attr(n, "class") ?? ""} ${attr(n, "id") ?? ""}`))) return "logo";
  if (sheet.mechanism) return "mechanism";
  if (ratio < 1.01) return "same-colour";
  if ((css.textShadow ?? "none") !== "none") return "text-shadow";
  if (size.bold && ratio >= 3 && (size.fontSize ?? 0) >= RGAA_LARGE_BOLD_PX && (size.fontSize ?? 0) < LARGE_BOLD_PX) return "large-bold";
  return undefined;
}

/** The label of a disabled control is part of the same inactive component. */
function labelsInactive(doc: Doc, el: El): boolean {
  const label = [el, ...ancestors(el)].find((n) => n.tag === "label");
  if (!label) return false;
  const id = attr(label, "for");
  const control = id ? doc.byId.get(id) : descendants(label).find((d) => CONTROL.has(d.tag));
  return control !== undefined && inactive(control);
}

const BUTTON_TYPES = new Set(["button", "submit", "reset"]);
const typeAttr = (el: El): string => (attr(el, "type") ?? "").toLowerCase();

/** The text an element draws itself: its own text nodes, or the value a button or a field shows. */
function ownText(el: El): string {
  if (el.tag === "input") return typeAttr(el) === "" || BUTTON_TYPES.has(typeAttr(el)) || typeAttr(el) === "text" ? (attr(el, "value") ?? "").trim() : "";
  return el.children
    .map((c) => (c.type === "text" ? c.data : ""))
    .join(" ")
    .trim();
}

/** Drawn at all: a box of some size. `display: contents` has none, and its text is drawn. What a
 *  closed dialog holds has none YET: its colours are known and its measure belongs to the state that
 *  will show it, so dropping it would let this state answer for it (#252). */
function hasBox(sheet: Sheet, el: El): boolean {
  const box = sheet.box(el);
  if (!box || box.w > 1 || box.h > 1 || sheet.css(el)?.display === "contents") return true;
  return box.w === 0 && box.h === 0 && !neverDrawn(sheet, el) && awaitsAnotherState(el, sheet.doc);
}

const CONTENT_NEVER_DRAWN = new Set(["datalist", "template", "noscript", "rp"]);
/** No state will draw it: a text for screen readers alone, the content of a <datalist>. */
function neverDrawn(sheet: Sheet, el: El): boolean {
  const css = sheet.css(el);
  const clipped =
    /^(absolute|fixed)$/.test(css?.position ?? "") && /^(hidden|clip)$/.test(css?.overflowX ?? "") && /^(hidden|clip)$/.test(css?.overflowY ?? "");
  return clipped || [el, ...ancestors(el)].some((n) => CONTENT_NEVER_DRAWN.has(n.tag) || VISUALLY_HIDDEN_CLASS.test(attr(n, "class") ?? ""));
}

const PIXEL_CAUSES = new Set<ContrastUnresolved>(["background-image", "gradient", "overlap", "no-opaque-background", "pseudo-element"]);

function measureText(sheet: Sheet, el: El): ContrastMeasure | undefined {
  const css = sheet.css(el);
  const text = ownText(el);
  if (!css || !text || !hasBox(sheet, el)) return undefined;
  const declared = el.parent && ancestors(el).some((a) => a.tag === "svg") ? (css.fill ?? "") : css.color;
  if (declared === undefined) return undefined;
  const size = typeOf(css);
  const large = (size.fontSize ?? 0) >= LARGE_PX || (size.bold && (size.fontSize ?? 0) >= LARGE_BOLD_PX);
  const base = {
    ...blank(sheet, el, "text", large ? 3 : 4.5),
    ...(size.fontSize !== undefined ? { fontSize: size.fontSize } : {}),
    fontWeight: size.fontWeight,
  };
  if (inactive(el) || labelsInactive(sheet.doc, el)) return { ...base, outcome: "exempt", exception: "inactive" };
  const unmeasured = (unresolved: ContrastUnresolved): ContrastMeasure => ({ ...base, outcome: "unmeasured", unresolved });
  const ink = parseColor(declared);
  if (!ink) return unmeasured("colour-syntax");
  if (ink.a === 0) return unmeasured("transparent-text");

  const measured = (fg: RGBA, bg: RGBA, resolved: NonNullable<ContrastMeasure["resolved"]>): ContrastMeasure => {
    const ratio = contrastRatio(fg, bg);
    const values = { ...base, foreground: rgb(fg), background: rgb(bg), ratio, resolved };
    if (ratio >= base.threshold) return { ...values, outcome: "pass" };
    const exception = textDoubt(sheet, el, text, css, ratio, size);
    return { ...values, outcome: "fail", ...(exception ? { exception } : {}) };
  };

  const behind = paintedBehind(sheet, el);
  if (behind === "unknown") return unmeasured("overlap");
  const under: Resolved = behind === "behind" ? { cause: "overlap" } : pseudoBehind(sheet, el) ? { cause: "pseudo-element" } : compose(sheet, el);
  if ("color" in under) {
    const drawn = compose(sheet, el, ink);
    if (!("color" in drawn)) return unmeasured(drawn.cause);
    return measured(
      drawn.color,
      under.color,
      under.composited || drawn.color.r !== ink.r || drawn.color.g !== ink.g || drawn.color.b !== ink.b ? "composited" : "opaque",
    );
  }
  // THE SCREENSHOT, for exactly what the CSSOM cannot answer. Deliberately conservative: only a
  // region with ONE dominant colour gives a background (`dominantBackground`), and a translucent
  // group is left out, since what lies under it cannot be told from what it draws.
  if (!PIXEL_CAUSES.has(under.cause)) return unmeasured(under.cause);
  if (inTranslucentGroup(sheet, el)) return unmeasured("opacity");
  const box = sheet.box(el);
  const image = box && box.w >= 4 && box.h >= 4 ? sheet.screenshot() : undefined;
  const bg = image && box ? dominantBackground(image, box) : null;
  return bg ? measured(over(ink, bg), bg, "screenshot") : unmeasured(under.cause);
}

// ---- 3.3: the components -------------------------------------------------------------------

// The controls whose boundary 1.4.11 (RGAA 3.3) is about. `input[type=hidden]` is excluded
// below; so is anything the browser is not painting.
const BOUNDED_CONTROLS = new Set(["input", "select", "textarea", "button"]);
/** Not a native control, yet drawn like one: the dots of a carousel are often links or tabs. They
 *  are measured when they draw something themselves; an empty link laid over a card draws nothing. */
const DRAWN_ROLES = new Set(["button", "tab", "radio", "checkbox", "switch", "menuitemradio", "menuitemcheckbox", "link"]);
const SIDES = ["Top", "Right", "Bottom", "Left"] as const;
const VISUALLY_HIDDEN_CLASS = /(^|\s)(fr-sr-only|sr-only|visually-hidden|visuallyhidden)(\s|$)/;
const NON_TEXT_MIN = 3;

const isDrawn = (v: string | undefined): boolean => v !== undefined && v !== "none" && v !== "hidden";

/** Text the component shows. A name clipped to one pixel for screen readers identifies nothing. */
function showsText(doc: Doc, el: El): boolean {
  const own = ownText(el);
  if (el.tag === "input") return BUTTON_TYPES.has(typeAttr(el)) && (WORD.test(own) || (typeAttr(el) !== "button" && attr(el, "value") === undefined));
  return [el, ...descendants(el)].some(
    (d) => WORD.test(ownText(d)) && exposureOf(d, doc).visual !== "no" && !VISUALLY_HIDDEN_CLASS.test(attr(d, "class") ?? ""),
  );
}

interface Part {
  part: NonNullable<ContrastMeasure["part"]>;
  fg: RGBA;
  bg: RGBA;
  ratio: number;
  composited: boolean;
}
const best = (parts: Part[]): Part | undefined => parts.reduce<Part | undefined>((a, b) => (a && a.ratio >= b.ratio ? a : b), undefined);

/** Every part an element draws that can mark where it is, against what surrounds it; and why one
 *  of them could not be read. */
function partsOf(sheet: Sheet, el: El, around: Painted): { parts: Part[]; fill?: RGBA; draws: boolean; cause?: ContrastUnresolved } {
  const css = sheet.css(el) ?? {};
  const parts: Part[] = [];
  let cause: ContrastUnresolved | undefined;
  let draws = false;
  const inside = compose(sheet, el);
  const fill = "color" in inside ? inside.color : undefined;
  if (!("color" in inside)) {
    cause = inside.cause;
    draws = true;
  } else if ((parseColor(css.backgroundColor ?? "")?.a ?? 0) > 0) {
    draws = true;
    parts.push({ part: "fill", fg: inside.color, bg: around.color, ratio: contrastRatio(inside.color, around.color), composited: inside.composited });
  }
  const line = (part: Part["part"], declared: string | undefined, under: El | null): void => {
    draws = true;
    const colour = parseColor(declared ?? "");
    const seen = colour ? compose(sheet, under, colour) : undefined;
    if (!seen || !("color" in seen)) {
      cause ??= seen && "cause" in seen ? seen.cause : "colour-syntax";
      return;
    }
    // A border is seen against either side of itself.
    for (const bg of fill && part !== "outline" ? [around.color, fill] : [around.color])
      parts.push({ part, fg: seen.color, bg, ratio: contrastRatio(seen.color, bg), composited: seen.composited });
  };
  const width = (v: string | undefined): number => Number.parseFloat(v ?? "0");
  for (const s of SIDES) if (isDrawn(css[`border${s}Style`]) && width(css[`border${s}Width`]) > 0) line("border", css[`border${s}Color`], el);
  if (isDrawn(css.outlineStyle) && width(css.outlineWidth) > 0) line("outline", css.outlineColor, el.parent);
  // « <colour> <x> <y> <blur> <spread> [inset] » per layer. Sharp, it is a line like a border.
  for (const layer of isDrawn(css.boxShadow) ? css.boxShadow!.split(/,(?![^(]*\))/) : []) {
    const colour = /[a-z]+\([^)]*\)|#[0-9a-f]+/i.exec(layer)?.[0];
    const [x = 0, y = 0, blur = 0, spread = 0] =
      layer
        .replace(colour ?? "", "")
        .match(/-?[\d.]+(?=px|\s|$)/g)
        ?.map(Number) ?? [];
    if (colour && parseColor(colour)?.a === 0) continue;
    // Neither moved, nor spread, nor blurred past the box that covers it: nothing of it shows.
    if (Math.max(Math.abs(x), Math.abs(y)) + spread + blur <= 0) continue;
    if (blur > 0) {
      draws = true;
      cause ??= "shadow";
    } else line("shadow", colour, /\binset\b/.test(layer) ? el : el.parent);
  }
  return { parts, draws, ...(fill ? { fill } : {}), ...(cause ? { cause } : {}) };
}

/** A field is often borderless inside a wrapper that draws its frame, or under a sibling that
 *  does. Anything whose box closely surrounds the control's and draws a perceivable line counts. */
function frameOf(sheet: Sheet, el: El): Part | "unknown" | undefined {
  const box = sheet.box(el);
  if (!box || (box.w === 0 && box.h === 0)) return "unknown"; // not laid out in this state
  const within = new Set(descendants(el));
  let doubt = false;
  for (const [other] of sheet.index) {
    const b = sheet.box(other);
    if (!b || other === el || within.has(other) || other.tag === "body" || other.tag === "html") continue;
    if (b.x > box.x + 2 || b.y > box.y + 2 || b.x + b.w < box.x + box.w - 2 || b.y + b.h < box.y + box.h - 2 || b.h > box.h + 40) continue;
    const around = compose(sheet, other.parent);
    if (!("color" in around)) {
      doubt = true;
      continue;
    }
    const { parts, cause } = partsOf(sheet, other, around);
    const drawn = best(parts);
    if (drawn && drawn.ratio >= NON_TEXT_MIN) {
      if (b.w <= box.w + 160) return { ...drawn, part: "frame" };
      doubt = true;
    } else if (cause) doubt = true;
  }
  return doubt ? "unknown" : undefined;
}

/** Can something other than the boundary identify the control: an icon, drawn by a child or by a
 *  pseudo-element? Only a stylesheet read in full can answer « no ». */
function mayHoldGlyph(sheet: Sheet, el: El): boolean {
  const shown = descendants(el).filter((d) => exposureOf(d, sheet.doc).visual !== "no");
  if (shown.length) return true;
  const decls = pseudoDeclarations(sheet, el);
  return decls === undefined || decls.some((d) => drawnContent(d.content));
}

/** No background and no border of its own. */
const declaresNoBox = (css: Record<string, string>): boolean =>
  (parseColor(css.backgroundColor ?? "")?.a ?? 0) === 0 &&
  !isDrawn(css.backgroundImage) &&
  SIDES.every((s) => !isDrawn(css[`border${s}Style`]) || !(Number.parseFloat(css[`border${s}Width`] ?? "0") > 0));

/** Does the browser draw, on this background, something that may show where the control is, whatever
 *  its box looks like? The arrow of a drop-down takes the colour of its text: as faint as the box, it
 *  shows nothing. The capture holds no other colour of these drawings. */
function shownByBrowser(sheet: Sheet, el: El, on: RGBA): boolean {
  if (el.tag === "input") return DRAWN_INSIDE.has(typeAttr(el));
  const css = sheet.css(el);
  if (el.tag !== "select" || css?.appearance === "none" || attr(el, "multiple") !== undefined || Number.parseInt(attr(el, "size") ?? "1", 10) > 1) return false;
  const ink = parseColor(css?.color ?? "");
  const arrow = ink && compose(sheet, el, ink);
  return !arrow || !("color" in arrow) || contrastRatio(arrow.color, on) >= NON_TEXT_MIN;
}

function measureComponent(sheet: Sheet, el: El): ContrastMeasure | undefined {
  const native = BOUNDED_CONTROLS.has(el.tag);
  const type = typeAttr(el);
  const css = sheet.css(el);
  if (
    !css ||
    css.display === "contents" ||
    (!native && !(el.tag === "a" && attr(el, "href") !== undefined) && !DRAWN_ROLES.has((attr(el, "role") ?? "").toLowerCase()))
  )
    return undefined;
  if (el.tag === "input" && (type === "hidden" || type === "image")) return undefined;
  // A visually hidden control (sr-only class, or a box of at most 1×1 px) has nothing visible
  // to delimit: the control a sighted user operates is another element (#118).
  if (VISUALLY_HIDDEN_CLASS.test(attr(el, "class") ?? "") || !hasBox(sheet, el)) return undefined;
  const base = blank(sheet, el, "component", NON_TEXT_MIN);
  const button = !native || el.tag === "button" || (el.tag === "input" && BUTTON_TYPES.has(type));
  // Understanding 1.4.11, and the RGAA special case: a button identified by its VISIBLE TEXT needs
  // no visible boundary — the text is the identifier, and its contrast is 3.2's question. Fields
  // and text-less (icon-only) controls still need one (#103).
  const named = button && showsText(sheet.doc, el);
  if (!native && named) return undefined;
  if (inactive(el)) return { ...base, outcome: "exempt", exception: "inactive" };
  if (named) return { ...base, outcome: "exempt", exception: "text-identified" };
  const unmeasured = (unresolved: ContrastUnresolved): ContrastMeasure => ({ ...base, outcome: "unmeasured", unresolved });
  if (drawnByBrowser(el, css)) {
    // RGAA leaves the browser's own rendering out as long as the author changed nothing. It does not
    // say what a declaration without effect is, so that one is left to assess.
    return css.appearance !== undefined && (css.accentColor ?? "auto") === "auto" && declaresNoBox(styleAt(sheet.doc, sheet.index.get(el)!)!.css)
      ? { ...base, outcome: "exempt", exception: "browser-default" }
      : unmeasured("native-rendering");
  }

  if (paintedBehind(sheet, el) !== "no") return unmeasured("overlap");
  const around = compose(sheet, el.parent);
  if (!("color" in around)) return unmeasured(around.cause);
  const { parts, fill, draws, cause } = partsOf(sheet, el, around);
  if (!native && !draws) return undefined;
  const own = best(parts);
  // The background of a link around a logo, the colour of the page itself, draws nothing.
  if (!native && !cause && (own?.ratio ?? 1) < 1.01) return undefined;
  const result = (p: Part, outcome: "pass" | "fail", exception?: ContrastException): ContrastMeasure => ({
    ...base,
    outcome,
    part: p.part,
    foreground: rgb(p.fg),
    background: rgb(p.bg),
    ratio: p.ratio,
    resolved: p.composited || around.composited ? "composited" : "opaque",
    ...(exception ? { exception } : {}),
  });
  if (own && own.ratio >= NON_TEXT_MIN) return result(own, "pass");
  if (cause) return unmeasured(cause);
  // The border and the fill a browser gives an unstyled field or button.
  if (SIDES.every((s) => /^(inset|outset)$/.test(css[`border${s}Style`] ?? "")) && css.appearance !== "none")
    return { ...base, outcome: "exempt", exception: "browser-default" };
  const frame = frameOf(sheet, el);
  if (frame !== undefined && frame !== "unknown") return result(frame, "pass");
  if (shownByBrowser(sheet, el, fill ?? around.color)) return unmeasured("native-rendering");
  const least = own ?? {
    part: "fill" as const,
    fg: fill ?? around.color,
    bg: around.color,
    ratio: contrastRatio(fill ?? around.color, around.color),
    composited: false,
  };
  if (button && mayHoldGlyph(sheet, el)) {
    // Icon fonts and masks paint in `currentColor` (#118): faint, it is reported; strong enough,
    // it is not a proof that the icon really uses it.
    const ink = parseColor(css.color ?? "");
    const glyph = ink && ink.a > 0 ? compose(sheet, el, ink) : undefined;
    if (glyph && "color" in glyph) {
      const on = fill ?? around.color;
      const ratio = contrastRatio(glyph.color, on);
      if (ratio >= NON_TEXT_MIN) return unmeasured("glyph");
      if (ratio > least.ratio) return result({ part: "glyph", fg: glyph.color, bg: on, ratio, composited: glyph.composited }, "fail", "glyph");
    }
    return result(least, "fail", "glyph");
  }
  // Nothing drawn at all: no colour is used, so there is no contrast to measure. A field is
  // different — where to type is then shown by nothing.
  if (button && !draws) return unmeasured("glyph");
  return result(least, "fail", frame === "unknown" ? "frame" : sheet.mechanism ? "mechanism" : undefined);
}

// ---- the record, confronted with axe-core --------------------------------------------------

/** Which of the two said what, and why they differ. Never a vote: the measure stands on the
 *  colours it carries, and the difference is stated beside it. */
function confront(sheet: Sheet, el: El, m: ContrastMeasure): ContrastMeasure["axe"] {
  const axe = sheet.doc.signals?.axe;
  if (!axe?.ran || m.subject !== "text") return undefined;
  const said = sheet.axe.get(el);
  const ratio = said?.ratio !== undefined ? { ratio: said.ratio } : {};
  if (said?.result === "undecided") return { verdict: "undecided", ...ratio, ...(said.reason ? { reason: said.reason } : {}) };
  if (said) {
    if (m.outcome === "fail") return { verdict: "fail", ...ratio };
    const why = m.outcome === "pass" ? "other-colours" : m.outcome === "exempt" ? "special-case" : "background-settled";
    return { verdict: "fail", ...ratio, why };
  }
  return sheet.axeWhole && m.outcome === "fail" ? { verdict: "pass", why: "not-reported" } : undefined;
}

const measures = new WeakMap<Doc, { styles: unknown; list: MeasuredElement[] }>();

/** Every contrast measure of a capture, texts (3.2) and components (3.3), in document order.
 *  Empty without computed styles. Pure: the capture decides, nothing else. */
export function contrastMeasures(doc: Doc): MeasuredElement[] {
  const styles = doc.signals?.styles;
  if (!styles) return [];
  const known = measures.get(doc);
  if (known?.styles === styles) return known.list;
  const sheet = sheetOf(doc);
  const list: MeasuredElement[] = [];
  const add = (el: El, m: ContrastMeasure | undefined): void => {
    if (!m) return;
    const axe = confront(sheet, el, m);
    list.push({ el, m: axe ? { ...m, axe } : m });
  };
  for (const [el] of sheet.index) {
    if (SKIP_TAGS.has(el.tag)) continue;
    add(el, measureText(sheet, el));
    add(el, measureComponent(sheet, el));
  }
  // A TEXT AXE SAW, COULD NOT DECIDE, AND NOBODY MEASURED HERE: past the cut of a truncated capture, or
  // drawn by a control this engine reads no text of. Said, or axe's own pass would answer for it.
  const texts = new Set(list.flatMap(({ el, m }) => (m.subject === "text" ? [el] : [])));
  for (const c of doc.signals?.axe?.contrast ?? []) {
    const found = axeCandidates(doc, c);
    // One of several look-alikes is among those measured, when all of them were.
    if (c.result !== "undecided" || (found.some((e) => texts.has(e)) && (found.length === 1 || styles.size >= doc.elements.length))) continue;
    const el = found.length === 1 ? found[0] : undefined;
    const at = el ?? doc.elements[0]!;
    const base = { ...blank(sheet, at, "text", 4.5), ...(el ? {} : { selector: c.target.join(" ") }) };
    list.push({
      el: at,
      m: { ...base, outcome: "unmeasured", unresolved: "colour-syntax", axe: { verdict: "undecided", ...(c.reason ? { reason: c.reason } : {}) } },
    });
  }
  measures.set(doc, { styles, list });
  return list;
}

/** The measures of what the captured state shows. The others belong to another state (#252). */
export const shownContrastMeasures = (doc: Doc): MeasuredElement[] => contrastMeasures(doc).filter((x) => exposureOf(x.el, doc).visual !== "no");

/** The rule that carries a measure, which names its criterion and its instrument. */
export const contrastRuleOf = (m: ContrastMeasure): string =>
  m.subject === "component" ? "rendered-nontext-contrast" : m.resolved === "screenshot" ? "rendered-contrast-pixel" : "rendered-contrast";

/** The measure of the element axe named, to reconcile its `color-contrast` hit with. */
export function measureForAxe(doc: Doc, node: { target?: string[]; html?: string }): ContrastMeasure | undefined {
  const texts = contrastMeasures(doc).filter((x) => x.m.subject === "text");
  if (!texts.length) return undefined;
  const el = axeTarget(doc, node);
  return el && texts.find((x) => x.el === el)?.m;
}

/** A contrast rule reports the failures its instrument measured: nothing is computed here. */
const failuresOf = (doc: Doc, id: string): MeasuredElement[] => contrastMeasures(doc).filter(({ m }) => m.outcome === "fail" && contrastRuleOf(m) === id);

const renderedContrast: Rule = {
  id: "rendered-contrast",
  criteria: ["1.4.3"],
  severity: "majeur",
  exposure: "visual",
  run: (doc) =>
    failuresOf(doc, "rendered-contrast").map(({ el, m }) => ({ criteriaId: "1.4.3", el, msgId: "rendered-contrast", params: contrastParams(m), contrast: m })),
};
// Over a gradient, an image or another element. A region of the screenshot is measured, not
// guessed; which of its pixels lie behind the text is not, so a pack keeps it a candidate.
const renderedContrastPixel: Rule = {
  id: "rendered-contrast-pixel",
  criteria: ["1.4.3"],
  severity: "majeur",
  exposure: "visual",
  run: (doc) =>
    failuresOf(doc, "rendered-contrast-pixel").map(({ el, m }) => ({
      criteriaId: "1.4.3",
      el,
      msgId: "rendered-contrast-pixel",
      params: contrastParams(m),
      contrast: m,
    })),
};
const renderedNonTextContrast: Rule = {
  id: "rendered-nontext-contrast",
  criteria: ["1.4.11"],
  severity: "majeur",
  exposure: "visual",
  run: (doc) =>
    failuresOf(doc, "rendered-nontext-contrast").map(({ el, m }) => ({
      criteriaId: "1.4.11",
      el,
      msgId: "rendered-nontext-contrast",
      params: contrastParams(m, el.tag),
      contrast: m,
    })),
};

// ---- 1.4.1 a link identified by colour alone ----------------------------------------------

// WCAG 1.4.1 / RGAA 10.6: a link inside running text must be identifiable without relying on
// colour. The classic failure, a coloured link with `text-decoration: none` in a paragraph, is
// invisible to source analysis (the rule lives in a stylesheet), but the computed styles state it
// plainly. `textLink` (src/links.ts) says which links are in a text and what marks them.
//
// 10.6.1 accepts a link told apart by colour alone on three conditions: 3:1 against the surrounding
// text, and an indication other than colour on hover and on focus. So at 3:1 or more there is a
// failure only when a state is known to bring nothing; a stylesheet that was not read proves neither.
const renderedLinkColourOnly: Rule = {
  id: "rendered-link-colour-only",
  criteria: ["1.4.1"],
  severity: "majeur",
  exposure: "visual",
  run(doc: Doc): RuleFinding[] {
    if (!doc.signals?.styles) return [];
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      const link = textLink(el, doc);
      // Elsewhere than in prose, whether the words beside a link are a text is for the judge.
      if (!link?.prose || !link.marks || link.marks.length || link.ratio === undefined) continue;
      // Same colour as the surrounding text: nothing is conveyed by colour, so WCAG 1.4.1 has
      // nothing to say. RGAA 10.6 does (glossary, « Lien dont la nature n'est pas évidente »): the
      // judge receives the link with that fact.
      if (link.ratio <= 1.02) continue;
      const missing = (["hover", "focus"] as const).filter((s) => link[s].cue === "no");
      if (link.ratio >= 3 && !missing.length) continue;
      out.push({
        criteriaId: "1.4.1",
        el,
        msgId: "rendered-link-colour-only",
        params: { ratio: formatRatio(link.ratio), ...(link.ratio >= 3 ? { missing: missing.join("+") } : {}) },
      });
    }
    return out;
  },
};

// ---- stylesheet-level criteria ------------------------------------------------------------
// Some criteria are properties of the STYLESHEET, not of any element's computed style. They
// are only answerable from `signals.css`, and only when the browser let us read every sheet:
// `unreadable > 0` means a cross-origin stylesheet was opaque to us, so the ABSENCE of a rule
// proves nothing and both rules below decline.

const FOCUS_SEL = /:focus(-visible|-within)?\b/;

/** Does this declaration block remove the focus outline? */
function killsOutline(d: Record<string, string>): boolean {
  const o = (d.outline ?? "").trim();
  if (o === "none" || /^0(px)?( |$)/.test(o) || /\bnone\b/.test(o)) return true;
  if ((d.outlineStyle ?? "") === "none") return true;
  return d.outlineWidth !== undefined && Number.parseFloat(d.outlineWidth) === 0;
}

/** Does it provide SOME visible focus affordance instead? */
function restoresIndicator(d: Record<string, string>): boolean {
  if (d.boxShadow && d.boxShadow !== "none") return true;
  if (d.outlineStyle && d.outlineStyle !== "none" && Number.parseFloat(d.outlineWidth ?? "1") > 0) return true;
  if (d.outline && !killsOutline(d)) return true;
  if (d.textDecorationLine && d.textDecorationLine !== "none") return true;
  for (const k of Object.keys(d)) {
    if (/^border(Top|Right|Bottom|Left)?(Color|Width|Style)?$/.test(k) && d[k] && d[k] !== "none") return true;
    if (/^background(Color|Image)?$/.test(k) && d[k] && d[k] !== "none" && d[k] !== "rgba(0, 0, 0, 0)") return true;
  }
  return d.filter !== undefined || d.transform !== undefined || d.color !== undefined;
}

// 2.4.7 / RGAA 10.7. The classic killer is a reset — `*:focus { outline: none }` — with
// nothing put back. Reported ONLY when no `:focus` rule anywhere in the document restores an
// affordance: a document-wide check, so a targeted `outline:none` that a sibling rule replaces
// is never flagged. That leaves this unable to see a focus style applied by JS or by an
// unreadable sheet — which is exactly why it declines in both cases rather than guessing.
// Elements that are not in the sequential focus order unless an author puts them there. A
// `main:focus { outline: none }` styles the TARGET of a skip link (`<main tabindex="-1">`),
// which Tab never reaches — RGAA 10.7 and WCAG 2.4.7 are about the focus a keyboard user
// moves. Measured on the documentation site: a majeur NC on all seven pages for exactly that.
const NOT_TABBABLE_BY_DEFAULT = new Set([
  "main",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "nav",
  "div",
  "span",
  "p",
  "body",
  "html",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "dl",
  "table",
  "form",
  "figure",
  "img",
]);

/** Can this focus rule reach an element a keyboard user tabs to? Each comma part is read by
 *  its subject (the last compound): a non-interactive tag only counts when some element of
 *  that tag on the page carries `tabindex >= 0`. A part with no tag (`:focus`, `.btn:focus`)
 *  may match anything, so it counts. */
function reachesTabbable(selector: string, doc: Doc): boolean {
  return selector.split(",").some((part) => {
    const subject =
      part
        .trim()
        .split(/[\s>+~]+/)
        .pop() ?? "";
    const tag = /^[a-z][a-z0-9-]*/i.exec(subject)?.[0]?.toLowerCase();
    if (!tag || !NOT_TABBABLE_BY_DEFAULT.has(tag)) return true;
    return doc.elements.some((e) => e.tag === tag && Number.parseInt(attr(e, "tabindex") ?? "-1", 10) >= 0);
  });
}

const renderedFocusNotVisible: Rule = {
  id: "rendered-focus-not-visible",
  criteria: ["2.4.7"],
  severity: "majeur",
  scope: "page",
  run(doc: Doc): RuleFinding[] {
    const css = doc.signals?.css;
    if (!css || css.unreadable > 0 || css.truncated) return [];
    const focusRules = css.rules.filter((r) => FOCUS_SEL.test(r.selector) && reachesTabbable(r.selector, doc));
    if (!focusRules.length) return []; // no focus styling at all is a different (manual) question
    if (!focusRules.some((r) => killsOutline(r.decls))) return [];
    if (focusRules.some((r) => restoresIndicator(r.decls))) return [];
    // Only meaningful on a page that has something to focus.
    const anchor = doc.elements.find((e) => ["a", "button", "input", "select", "textarea"].includes(e.tag));
    if (!anchor) return [];
    const killer = focusRules.find((r) => killsOutline(r.decls));
    return [{ criteriaId: "2.4.7", el: doc.elements[0] ?? anchor, msgId: "rendered-focus-not-visible", params: { selector: killer?.selector ?? ":focus" } }];
  },
};

// 1.3.4 / RGAA 13.9. The orientation lock: a media query on `orientation` that rotates the
// whole document a quarter turn, forcing the user back to one orientation. Restricted to
// document-level selectors (html/body/:root/*) and to rotations that are an odd multiple of
// 90° — a decorative element rotated in landscape is legitimate and must not be flagged.
const DOC_SEL = /^\s*(\*|:root|html|body)\s*$/i;

function quarterTurn(transform: string): boolean {
  const m = /rotate[ZY]?\(\s*(-?[\d.]+)deg\s*\)/i.exec(transform);
  if (!m) return false;
  const deg = Math.abs(Number.parseFloat(m[1] as string)) % 180;
  return Math.abs(deg - 90) < 1;
}

const renderedOrientationLock: Rule = {
  id: "rendered-orientation-lock",
  criteria: ["1.3.4"],
  severity: "majeur",
  scope: "page",
  run(doc: Doc): RuleFinding[] {
    const css = doc.signals?.css;
    if (!css || css.unreadable > 0) return [];
    for (const r of css.rules) {
      if (!r.media || !/orientation\s*:/i.test(r.media)) continue;
      if (!r.selector.split(",").some((s) => DOC_SEL.test(s))) continue;
      const t = r.decls.transform ?? "";
      if (!quarterTurn(t)) continue;
      const el = doc.elements[0];
      if (!el) continue;
      return [{ criteriaId: "1.3.4", el, msgId: "rendered-orientation-lock", params: { media: r.media, transform: t } }];
    }
    return [];
  },
};

export const renderedRules: Rule[] = [
  renderedContrast,
  renderedContrastPixel,
  renderedLinkColourOnly,
  renderedNonTextContrast,
  renderedFocusNotVisible,
  renderedOrientationLock,
];

// ---- COVERAGE: which criteria a snapshot actually let this tier measure -------------------
//
// A snapshot's coverage was invisible. `scope.scan.testedScs` is stamped only by
// `mergeDynamic` (the live-browser path), so an audit that ingested 35 recorded pages and
// decided contrast and focus visibility from them still printed "the rendering criteria were
// not tested" — naming criteria it had in fact just measured. A reader who trusts that banner
// goes looking for a browser run that already happened.
//
// Coverage is claimed PER RULE and only when the signals that rule reads are present, because
// the tier's trustworthiness rests on being able to say "I don't know": a snapshot whose style
// digest failed verification, or whose collector truncated, measured nothing and must credit
// nothing. Declared beside the rules, and `tests/rendered-rules.test.ts` asserts every rule has
// an entry, so a new rule cannot silently claim — or silently lose — coverage.
const SIGNALS_REQUIRED: Record<string, (s: RenderSignals) => boolean> = {
  // Computed colours, per element.
  "rendered-contrast": (s) => !!s.styles && !s.truncated,
  "rendered-link-colour-only": (s) => !!s.styles && !s.truncated,
  "rendered-nontext-contrast": (s) => !!s.styles && !s.truncated,
  // The pixel fallback needs the screenshot AND the boxes to sample it by.
  "rendered-contrast-pixel": (s) => !!s.screenshot && !!s.boxes && !s.truncated,
  // These two read the page's own stylesheets, and both decline on an unreadable sheet — a
  // sheet the browser refused is a sheet that could hold the very rule they are looking for.
  //
  // Truncation is a different question, and it used to be conflated with that one. The
  // collector now KEEPS every :focus/:target/:active rule regardless of its pool cap, so
  // `truncated` no longer means "a focus rule may be missing", it means "some ordinary rule
  // was dropped". Declining on it made 2.4.7 undecidable on every page of a design-system app
  // — measured: 38 captures, 38 truncated, zero verdicts — for a cap that never touched the
  // rules this reads.
  "rendered-focus-not-visible": (s) => !!s.css && s.css.unreadable === 0,
  "rendered-orientation-lock": (s) => !!s.css && s.css.unreadable === 0,
};

/** The success criteria this tier measured on a document carrying `signals`. Derived from the
 *  rules themselves, so the list cannot drift from what actually ran. */
export function renderedTestedScs(signals: RenderSignals): string[] {
  const scs = new Set<string>();
  for (const rule of renderedRules) {
    if (SIGNALS_REQUIRED[rule.id]?.(signals)) for (const sc of rule.criteria) scs.add(sc);
  }
  return [...scs].sort();
}

/** The rendered rules whose required signals were present on a document — i.e. the rules that
 *  genuinely RAN there, as opposed to declining. Same table as `renderedTestedScs`, reported
 *  per RULE rather than per criterion, because concluding conformity needs to know that every
 *  rule carrying a criterion ran on every page — not merely that some rule ran somewhere. */
export function renderedRulesRan(signals: RenderSignals | undefined): string[] {
  if (!signals) return [];
  return renderedRules.filter((rule) => SIGNALS_REQUIRED[rule.id]?.(signals)).map((rule) => rule.id);
}

/** The rendered rules that carry a success criterion. A criterion with none is not measured by
 *  this tier at all, and must never be concluded from its silence. */
export function renderedRulesFor(sc: string): string[] {
  return renderedRules.filter((rule) => rule.criteria.includes(sc)).map((rule) => rule.id);
}

/** Every rule id that declares its signal requirement — for the drift test. */
export const RENDERED_SIGNAL_RULES: readonly string[] = Object.keys(SIGNALS_REQUIRED);
