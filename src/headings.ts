// THE HEADING OUTLINE OF ONE STATE — the headings a page has, and the passages it shows as titles
// without marking them up (#263).
//
// RGAA 9.1 asks three questions, and none of them is « which <hx> are there »:
//
//   9.1.1  is the hierarchy between the headings relevant?  → the levels, in order
//   9.1.2  is the content of each heading relevant?         → the text, and the section it opens
//   9.1.3  is each passage that IS a title marked up?       → the passages that are not
//
// The first two need each heading with its level and what it introduces; the third needs what a
// list of headings cannot hold, the text a reader takes for a title.
//
// A VISUAL TITLE IS A LEAD, NEVER A DECISION. What is returned is what the browser measured: a
// short text alone on its line, set larger or bolder than what follows it. Whether it is a title
// is the judge's to say: no rule reads this module, and no verdict comes from it.
//
// What is not a lead: what already has a structure or a function of its own (a caption, a label, a
// legend, a table header, a term, a quotation, a button, a menu), a price or a bare figure, a
// sentence, a text the state does not show.
//
// WHAT IT MISSES, so that its silence proves nothing: a title told apart by its colour, its capitals
// or its spacing only; one drawn in an image; one at the same size and weight as what it introduces;
// the inside of a frame or a shadow tree; and every page without computed styles.
import { type Doc, type El, type HNode, attr } from "./parse/html.js";
import { parseColor } from "./color.js";
import { consentContainerOf } from "./consent.js";
import { exposureOf, isDisplayHidden, isSetApart, ordinalsOf } from "./exposure.js";
import { accessibleName } from "./name.js";
import { typeOf } from "./rules/rendered.js";

/** Characters of the content a heading, or a visual title, introduces. */
const OPENS_MAX = 60;
/** Past this a text is a paragraph, whatever its type. */
const TITLE_MAX = 120;
/** How much larger than what follows, and how much heavier, a text has to be to stand out. */
const LARGER = 1.15;
const HEAVIER = 200;
const BOLD = 600;
/** Boxes are fractional, and a tight line-height makes two lines overlap by a hair. */
const OVERLAP_PX = 4;
/** A picture this small decorates a line; it is not the content a title introduces. */
const CONTENT_MIN_PX = 48;

export interface OutlineHeading {
  el: El;
  /** `aria-level`, else the level of the tag. Undefined on a `role="heading"` that gives none. */
  level?: number;
  text: string;
  /** Its accessible name where the text is empty: an image's alternative, an `aria-label`. */
  name: string;
  /** The first words between it and the next heading, in the state that shows it. */
  opens: string;
}

/** A text as the browser drew it: computed size in px, computed weight. */
export interface TextType {
  size: number;
  weight: number;
}

export interface VisualTitle {
  el: El;
  text: string;
  type: TextType;
  /** What comes right after it: its first words and their type, or the element it is. */
  before: { text: string; type?: TextType };
  /** The most common type of the page's text. */
  page: TextType;
  box?: { w: number; h: number };
  /** A heading exposed by this state has the same words (a visually hidden copy of the title). */
  sameAsHeading: boolean;
}

export interface Outline {
  headings: OutlineHeading[];
  /** Undefined where no style was computed: nothing was looked for. */
  visualTitles?: VisualTitle[];
}

const roleOf = (e: El): string => (attr(e, "role") ?? "").trim().toLowerCase().split(/\s+/)[0] ?? "";
const collapse = (s: string): string => s.replace(/\s+/g, " ").trim();

/** What 9.1's tests call a heading: `<hx>`, or `role="heading"`. */
export const isHeading = (e: El): boolean => /^h[1-6]$/.test(e.tag) || roleOf(e) === "heading";

/** The level the markup gives: `aria-level` wins over the tag. */
export function headingLevelOf(e: El): number | undefined {
  const declared = Number(attr(e, "aria-level"));
  if (Number.isInteger(declared) && declared >= 1) return declared;
  return /^h[1-6]$/.test(e.tag) ? Number(e.tag[1]) : undefined;
}

const NOT_TEXT = new Set(["script", "style", "template", "noscript", "head", "title", "svg", "math", "select", "textarea", "datalist", "iframe", "object"]);
/** What has a structure or a function of its own: its text is never an unmarked title. */
const STRUCTURED_TAGS = new Set(
  "label legend caption th dt figcaption blockquote q cite button summary nav menu address time code pre kbd samp output del".split(" "),
);
const STRUCTURED_ROLES = new Set(
  "button tab option menu menubar menuitem menuitemcheckbox menuitemradio navigation tablist toolbar tooltip columnheader rowheader caption term blockquote img checkbox radio switch textbox progressbar".split(
    " ",
  ),
);
/** A bold line that is the whole of a list item or of a cell is an item or a header, not a title. */
const ITEM_TAGS = new Set(["li", "td", "dd"]);
const FIELDS = new Set(["input", "select", "textarea"]);
const PARTS = new Set(["main", "footer", "nav", "aside", "dialog"]);
const PART_ROLES = new Set(["main", "contentinfo", "navigation", "complementary", "dialog"]);
const CONTENT = new Set(["img", "svg", "picture", "video", "audio", "iframe", "canvas", "object", "table"]);

const AMOUNT = /(?:€|\$|£|\beur\b)\s*\d[\d\s.,]*|\d[\d\s.,]*(?:€|\$|£|eur\b|%)/gi;
const AROUND_A_PRICE = /(?<!\p{L})(?:à partir de|dès|from|par|per|an|mois|jour|personne|month|year|day|person|ttc|ht|seulement|only|au lieu de)(?!\p{L})/giu;
/** A price or a figure, with the words that go with it. */
function isFigure(s: string): boolean {
  const rest = s.replace(AMOUNT, " ");
  return !/\p{L}{2}/u.test(rest === s ? s : rest.replace(AROUND_A_PRICE, " "));
}
const isQuoted = (s: string): boolean => /^[«"“].*[»"”]$/.test(s);
/** A sentence, or a lead-in that stops short. A question and an exclamation can be titles. */
const isSentence = (s: string): boolean => /[.;,…]$/.test(s);

/** One thing the page shows, in reading order: a line of text, or an element that is not text. */
interface Item {
  el: El;
  /** The block the text is laid out in: two inline runs of one block are one line. */
  block?: El;
  text: string;
  type?: TextType;
  canBeTitle: boolean;
  field?: boolean;
}

/** What an element hands down to its content. */
interface Inherited {
  /** The outermost element the state does not render, when the content is inside one. */
  hidden?: El;
  /** The zone of the page it is in, or that hidden element: a heading opens nothing beyond it. */
  part?: El;
  inHeading: boolean;
  block?: El;
  structured: boolean;
  /** Inside a link drawn as a button, and in the same line as it. */
  buttonLike: boolean;
}

const isBlock = (css: Record<string, string> | undefined): boolean => css?.display !== undefined && !/^(inline|contents|ruby)/.test(css.display);

/** A link with a fill or a border of its own reads as a button. */
function drawnAsButton(css: Record<string, string> | undefined): boolean {
  if (!css) return false;
  const filled = (parseColor(css.backgroundColor ?? "")?.a ?? 0) > 0;
  return filled || ["Top", "Left"].some((s) => (css[`border${s}Style`] ?? "none") !== "none" && Number.parseFloat(css[`border${s}Width`] ?? "0") > 0);
}

/** The elements whose text names a field or a group of fields, whatever their tag. */
function fieldNamers(doc: Doc): Set<string> {
  const out = new Set<string>();
  for (const e of doc.elements) {
    const ids = attr(e, "aria-labelledby");
    if (ids && (FIELDS.has(e.tag) || /^(group|radiogroup|combobox|listbox|textbox|searchbox|slider|spinbutton)$/.test(roleOf(e))))
      for (const id of ids.split(/\s+/)) out.add(id);
  }
  return out;
}

/** The outline of a document, in one walk of its tree. `rendered` gives what a text node shows (a
 *  component file holds code in its text nodes). */
export function outlineOf(doc: Doc, rendered: (data: string) => string): Outline {
  const ordinals = ordinalsOf(doc);
  const styles = doc.signals?.styles;
  const cssOf = (e: El): Record<string, string> | undefined => styles?.get(ordinals.get(e) ?? -1)?.css;
  const boxOf = (e: El) => doc.signals?.boxes?.get(ordinals.get(e) ?? -1);
  const namers = styles ? fieldNamers(doc) : new Set<string>();

  const headings: OutlineHeading[] = [];
  const items: Item[] = [];
  // The heading that is open in each part of the page: the title of a closed dialog opens neither
  // the text after the dialog nor another panel, and the last one of the content not the footer.
  const open = new Map<El | undefined, OutlineHeading>();

  const addText = (parent: El, data: string, at: Inherited): void => {
    const text = rendered(data);
    const last = items.at(-1);
    if (!text.trim()) {
      if (text && last?.type && last.block === at.block) last.text += " ";
      return;
    }
    const heading = open.get(at.part);
    if (heading && !at.inHeading && heading.opens.length < OPENS_MAX) heading.opens += ` ${text}`;
    const css = cssOf(parent);
    const size = css && typeOf(css);
    if (!css || !size?.fontSize || exposureOf(parent, doc).visual === "no") return;
    const type = { size: size.fontSize, weight: size.fontWeight };
    if (last?.type && last.block === at.block && (!brokenLine || (last.type.size === type.size && last.type.weight === type.weight))) {
      if (last.el !== parent) last.el = at.block!;
      if (last.text.length <= TITLE_MAX) last.text += `${brokenLine ? " " : ""}${text}`;
      last.type = { size: Math.min(last.type.size, type.size), weight: Math.min(last.type.weight, type.weight) };
      last.canBeTitle &&= !at.structured && !at.buttonLike;
    } else {
      items.push({
        el: parent,
        block: at.block,
        text,
        type,
        canBeTitle: !at.structured && !at.buttonLike && !ITEM_TAGS.has(at.block?.tag ?? ""),
      });
    }
    brokenLine = false;
  };

  let brokenLine = false;
  // An explicit stack: a generated page nests deeper than a recursion should.
  const stack: { node: HNode; at: Inherited }[] = [];
  const push = (nodes: HNode[], at: Inherited): void => {
    for (let i = nodes.length - 1; i >= 0; i--) stack.push({ node: nodes[i]!, at });
  };
  push(doc.roots, { inHeading: false, structured: false, buttonLike: false });
  while (stack.length) {
    const { node, at } = stack.pop()!;
    if (node.type === "text") {
      if (node.parent) addText(node.parent, node.data, at);
      continue;
    }
    const el = node;
    if (el.tag === "br") brokenLine = true;
    const hidden = at.hidden ?? (isDisplayHidden(el, doc) ? el : undefined);
    const part = hidden !== at.hidden || PARTS.has(el.tag) || PART_ROLES.has(roleOf(el)) ? el : at.part;
    const heading = isHeading(el);
    if (heading) {
      const level = headingLevelOf(el);
      const entry: OutlineHeading = { el, ...(level ? { level } : {}), text: "", name: "", opens: "" };
      headings.push(entry);
      open.set(part, entry);
    }
    const css = cssOf(el);
    if (styles && !hidden && (FIELDS.has(el.tag) || CONTENT.has(el.tag))) {
      const box = boxOf(el);
      const field = FIELDS.has(el.tag) && (attr(el, "type") ?? "").toLowerCase() !== "hidden";
      if (field || (CONTENT.has(el.tag) && box && box.w >= CONTENT_MIN_PX && box.h >= CONTENT_MIN_PX))
        items.push({ el, text: `<${el.tag}>`, canBeTitle: false, field });
    }
    if (NOT_TEXT.has(el.tag)) continue;
    const block = isBlock(css);
    const link = el.tag === "a" || roleOf(el) === "link";
    push(el.children, {
      hidden,
      part,
      inHeading: at.inHeading || heading,
      block: block || !at.block ? el : at.block,
      structured: at.structured || heading || STRUCTURED_TAGS.has(el.tag) || STRUCTURED_ROLES.has(roleOf(el)) || namers.has(attr(el, "id") ?? "\0"),
      // A card is a link with a background too: the blocks inside it are content again.
      buttonLike: link ? drawnAsButton(css) : at.buttonLike && !block,
    });
  }

  for (const h of headings) {
    h.text = headingText(h.el, doc, rendered);
    if (!h.text) h.name = accessibleName(h.el, doc).trim();
    h.opens = collapse(h.opens).slice(0, OPENS_MAX);
  }
  return { headings, ...(styles ? { visualTitles: visualTitles(doc, items, headings, boxOf) } : {}) };
}

function headingText(el: El, doc: Doc, rendered: (data: string) => string): string {
  let out = "";
  const stack: (HNode | " ")[] = [...el.children].reverse();
  while (stack.length) {
    const n = stack.pop()!;
    if (n === " ") out += n;
    else if (n.type === "text") out += rendered(n.data);
    else if (!NOT_TEXT.has(n.tag)) {
      const inside = [...n.children].reverse();
      stack.push(...(isSetApart(n, doc) ? [" " as const, ...inside, " " as const] : inside));
    }
  }
  return collapse(out);
}

/** The type most characters of the page are set in, its headings left out. */
function pageType(items: Item[]): TextType | undefined {
  const chars = new Map<string, { type: TextType; n: number }>();
  for (const { type, text, el } of items) {
    if (!type || isHeading(el)) continue;
    const key = `${type.size}/${type.weight}`;
    const known = chars.get(key) ?? { type, n: 0 };
    known.n += text.length;
    chars.set(key, known);
  }
  return [...chars.values()].sort((a, b) => b.n - a.n)[0]?.type;
}

/** Does `a` stand out from what it introduces, and from the page? */
function standsOut(a: TextType, next: TextType, page: TextType): { larger: boolean; heavier: boolean } {
  return {
    larger: a.size >= next.size * LARGER && a.size >= page.size * LARGER,
    heavier: a.weight >= BOLD && a.weight - next.weight >= HEAVIER && a.size >= next.size * 0.95,
  };
}

function visualTitles(
  doc: Doc,
  items: Item[],
  headings: OutlineHeading[],
  boxOf: (e: El) => { x: number; y: number; w: number; h: number } | undefined,
): VisualTitle[] {
  const page = pageType(items);
  if (!page) return [];
  const marked = new Set(headings.filter((h) => exposureOf(h.el, doc).at !== "no").map((h) => h.text.toLowerCase()));
  return items.flatMap((item, i) => {
    const next = items[i + 1];
    const text = collapse(item.text);
    if (!item.canBeTitle || !item.type || !next || next.field || text.length > TITLE_MAX) return [];
    if (isFigure(text) || isQuoted(text) || isSentence(text)) return [];
    const { larger, heavier } = standsOut(item.type, next.type ?? page, page);
    if (!larger && !heavier) return [];
    // Beside it rather than above it: at the same size, « Status  Open » is a label and its value.
    const box = boxOf(item.el);
    const under = next.block === item.block && next.block ? undefined : boxOf(next.el);
    if (!larger && box && under && under.y + under.h > box.y && under.y < box.y + box.h - OVERLAP_PX) return [];
    // The stand-in of a blocked service is the capture's state, not the page's content (#184).
    if (consentContainerOf(item.el)?.kind === "placeholder") return [];
    return [
      {
        el: item.el,
        text,
        type: item.type,
        before: { text: collapse(next.text).slice(0, OPENS_MAX), ...(next.type ? { type: next.type } : {}) },
        page,
        ...(box ? { box: { w: Math.round(box.w), h: Math.round(box.h) } } : {}),
        sameAsHeading: marked.has(text.toLowerCase()),
      },
    ];
  });
}
