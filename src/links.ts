// WHAT A LINK IS, WHAT EXPLAINS IT, AND WHAT TELLS IT FROM THE TEXT AROUND IT (#266).
//
// Three official criteria ask three different questions, and a defect of one is never one of another:
//
//   6.2   does the link HAVE a name (« intitulé »)?            decided by the engine, from the name
//   6.1   is that name explicit, alone or WITH ITS CONTEXT?    a judgment: `linkContext` collects
//                                                              what the glossary allows, no list of
//                                                              words ever decides
//   10.6  does a text link whose nature is not obvious stand   measured by `textLink`, on a link
//         out from the surrounding text?                       that really sits in a text
//
// This is the ONE place that answers them, for the rules and for the judge's evidence.
import { COMMAND_ROLES } from "./axe-map.js";
import { contrastRatio, parseColor } from "./color.js";
import { exposureOf, isCapture, isDisplayHidden, ordinalsOf } from "./exposure.js";
import { FUNCTION_WORDS } from "./function-words.js";
import { type Doc, type El, type HNode, ancestors, attr, descendants, hasAttr } from "./parse/html.js";
import { isIntrinsic } from "./parse/jsx-bridge.js";
import { matchesSelector, parseSelectors } from "./parse/selector.js";
import { isButton, isFormButton, isImageButton, roleOf } from "./buttons.js";
import { accessibleName, visuallyRenderedText } from "./name.js";

/** The glossary's « lien »: `<a href>`, role="link", and in SVG `<a xlink:href>`. An `<area href>`
 *  is not one: it is a « zone cliquable », whose missing alternative test 1.1.2 asks about. */
export const isLink = (el: El): boolean =>
  (el.tag === "a" && (hasAttr(el, "href") || hasAttr(el, "xlink:href"))) || (roleOf(el) === "link" && isIntrinsic(el.tag) && el.tag !== "area");

/** WHAT THE NAME OF A CONTROL IS CHARGED TO, each control once: `link` (6.1, 6.2), `form`, a button
 *  its form acts on (11.9), `image`, an `<input type="image">` (1.1.3), `script`, a component driven by
 *  a script (7.1). An explicit role says what the control is, over the tag that carries it (glossary,
 *  « Le nom, le rôle… »: a component « peut s'appuyer sur un élément interactif HTML […] surchargé par
 *  WAI-ARIA via un rôle ad hoc »): `<a href role="button">` is 7.1's and not 6.2's, `<button
 *  role="link">` the reverse. Undefined for what is none of these. */
export type ControlOwner = "link" | "form" | "image" | "script";
export function controlOwner(el: El, doc: Doc): ControlOwner | undefined {
  const command = COMMAND_ROLES.has(roleOf(el));
  if (isLink(el) && !command) return "link";
  if (isImageButton(el)) return "image";
  if (isFormButton(el, doc)) return "form";
  return isButton(el) || command ? "script" : undefined;
}

/** The action a control declares in the page itself, or undefined when none can be read: the code of
 *  its handlers, the address or the element it targets. A code that reads the element it sits on
 *  (`this`, the event) may act differently elsewhere, and says nothing. */
function declaredAction(el: El, doc: Doc): string | undefined {
  const parts: string[] = [];
  let stays = false;
  for (const name of Object.keys(el.attribs)
    .filter((k) => /^on[a-z]+$/i.test(k))
    .sort()) {
    const raw = (el.attribs[name] ?? "").trim();
    const expression = /^\{([\s\S]*)\}$/.exec(raw)?.[1]?.trim();
    // In a component, only a handler passed by its name is the same one on two elements.
    if (expression !== undefined && !/^[\w$]+(\.[\w$]+)*$/.test(expression)) return undefined;
    const code = (expression ?? raw)
      .replace(/\bevent\.(preventDefault|stopPropagation)\(\)|\breturn false\b/g, (said) => {
        stays ||= !said.includes("stop");
        return "";
      })
      .replace(/\s+/g, " ")
      .replace(/^[;\s]+|[;\s]+$/g, "");
    if (/\b(this|event)\b/.test(code)) return undefined;
    if (code) parts.push(`${name}=${code}`);
  }
  const href = isLink(el) ? linkTarget(el).trim() : "";
  if (href && !stays && !/^(#$|#!|javascript:\s*(void\b|;|$))/i.test(href)) parts.push(`href=${resolvedAddress(href, doc)}`);
  for (const [target, verb] of [
    ["popovertarget", "popovertargetaction"],
    ["commandfor", "command"],
  ] as const) {
    const id = attr(el, target)?.trim();
    if (id && doc.byId.has(id)) parts.push(`${target}=${id} ${(attr(el, verb) ?? "").trim().toLowerCase()}`);
  }
  return parts.join("\n") || undefined;
}
function resolvedAddress(href: string, doc: Doc): string {
  try {
    return new URL(href, doc.capture?.url ?? "https://page.invalid/").href;
  } catch {
    return href;
  }
}

const actionsByDoc = new WeakMap<Doc, Map<string, El[]>>();

/** RGAA 7.1.1 accepts a component with no name when « un composant d'interface accessible permettant
 *  d'accéder aux mêmes fonctionnalités est présent dans la page ». THE ONE CASE THE MARKUP SHOWS:
 *  another control, named, exposed and reachable with Tab, that declares the very same action. Whether
 *  it is accessible all the same is for somebody to judge, so the failure is then a candidate. */
export function equivalentControl(el: El, doc: Doc): El | undefined {
  const action = declaredAction(el, doc);
  if (!action) return undefined;
  let known = actionsByDoc.get(doc);
  if (!known) {
    known = new Map();
    for (const o of doc.elements) {
      const does = controlOwner(o, doc) ? declaredAction(o, doc) : undefined;
      if (!does) continue;
      const same = known.get(does);
      if (same) same.push(o);
      else known.set(does, [o]);
    }
    actionsByDoc.set(doc, known);
  }
  return known.get(action)?.find((o) => {
    if (o === el || attr(o, "aria-disabled") === "true" || !accessibleName(o, doc).trim()) return false;
    const { at, tab, visual } = exposureOf(o, doc);
    return at !== "no" && tab !== "no" && visual !== "no";
  });
}

/** Words that say to go somewhere, never where: what most of the links repeated on a page open with. */
const TO_GO = new Set(
  (
    "voir lire consulter découvrir decouvrir télécharger telecharger accéder acceder cliquer cliquez afficher ouvrir visiter parcourir savoir choisir commencer continuer " +
    "see read view learn discover download access click open show visit browse find get explore start continue check"
  ).split(" "),
);
/** Words that name no subject either. */
const NO_SUBJECT = new Set("ici suite plus détail détails detail details tout tous toute toutes page lien site aller here more all next link go".split(" "));
/** Back, up, home: a place of the site, the same whatever the heading above. */
const OF_THE_SITE = new Set("retour retourner haut accueil back top home homepage".split(" "));
const IN_ADDRESS = new Set("www html htm php aspx jsp index fr en com org net gouv https http".split(" "));
const ROOT = /^(?:https?:\/\/[^/?#]+)?\/?(?:fr|en)?\/?(?:index\.\w+)?$/i;

/** Its words, without their accents. */
const plainWords = (s: string): string[] =>
  (
    s
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .match(/\p{L}+/gu) ?? []
  ).filter((w) => w.length > 1);
/** « horaires » and « horaire », « contactez » and « contact ». */
const sameWord = (a: string, b: string): boolean => a === b || (a.slice(0, 5) === b.slice(0, 5) && Math.min(a.length, b.length) >= 5);

/** DOES THE HEADING ABOVE SAY WHERE THIS LINK LEADS? Of « Voir les horaires », it does, and under two
 *  headings it is two questions of 6.1.1; of « Accueil » or « Mentions légales », it is one. No verdict
 *  comes of it: it says which links are put to the judge apart. A link is left to its own text when its
 *  address says the same, or when it names a thing and does not only ask to go and see it. One word with
 *  another address, « Horaires » to `/bus`, leans on the heading that names that address: « Bus ». */
export function leansOnHeading(name: string, href: string, heading: string): boolean {
  if (!name.trim() || name.includes("{")) return false; // no name is another criterion's, and this one the source does not say
  const said = name.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (!said.length || said.some((w) => OF_THE_SITE.has(w))) return false; // « 2 », « › »
  const subject = said.filter((w) => !FUNCTION_WORDS.has(w) && !TO_GO.has(w) && !NO_SUBJECT.has(w));
  if (!subject.length) return true;
  const goes = said.some((w) => TO_GO.has(w));
  if (subject.length > (goes ? 2 : 1) || (href.trim() && ROOT.test(href.trim()))) return false;
  let address = href;
  try {
    address = decodeURIComponent(href);
  } catch {
    /* kept as it is written */
  }
  const leads = plainWords(address).filter((w) => !IN_ADDRESS.has(w) && !FUNCTION_WORDS.has(w));
  const words = plainWords(subject.join(" "));
  const among = (w: string, all: string[]): boolean => all.some((x) => sameWord(w, x));
  if (leads.length && words.every((w) => among(w, leads)) && leads.every((w) => among(w, words))) return false;
  return goes || plainWords(heading).some((w) => among(w, leads));
}

/** The address a link states, "" for a role="link" whose navigation a script handles. */
export const linkTarget = (el: El): string => attr(el, "href") ?? attr(el, "xlink:href") ?? "";

const IMAGE_TAGS = new Set(["img", "svg", "object", "canvas"]);
const isImage = (el: El): boolean => IMAGE_TAGS.has(el.tag) || roleOf(el) === "img";

/** The four kinds tests 6.1.1 to 6.1.4 are written for. */
export type LinkKind = "text" | "image" | "composite" | "svg";
export const LINK_KIND_TEST: Readonly<Record<LinkKind, string>> = { text: "6.1.1", image: "6.1.2", composite: "6.1.3", svg: "6.1.4" };
export function linkKind(el: El, doc: Doc): LinkKind {
  if (ancestors(el).some((a) => a.tag === "svg")) return "svg";
  if (el.tag === "area") return "image";
  if (!isImage(el) && !descendants(el).some(isImage)) return "text";
  return visuallyRenderedText(el, doc) ? "composite" : "image";
}

// ---- 6.1: the context a link may be read with ----------------------------------------------

/** « Contexte du lien »: what the glossary allows beside the preceding heading. A context that says
 *  no more than the link itself is left out. */
export interface LinkContext {
  sentence?: string;
  paragraph?: string;
  /** The list item, then the items that contain it. */
  items: string[];
  /** The header cells associated with the data cell. */
  headers: string[];
  cell?: string;
}

const collapse = (s: string): string => s.replace(/\s+/g, " ").trim();

/** The text of an element, read once for every link it holds: a page of a thousand links in one block
 *  would otherwise be read a thousand times. */
interface Reading {
  signals: Doc["signals"];
  text: string;
  /** Where each element starts and ends in the text; `apart` when line breaks set it apart. */
  spans: Map<El, { at: number; end: number; apart: boolean }>;
  /** Where the sentences end, in order. */
  stops: number[];
  sentences: Map<number, string>;
  whole?: string;
}
const readings = new WeakMap<El, Reading>();

const SILENT = new Set(["script", "style", "template", "noscript", "title", "desc"]);
const SENTENCE_END = /[.!?…](?=\s+[^\s\p{Ll}])|\n/gu;

/** Sentences never cross a block, so blocks are set apart: « Titre » and the paragraph below it are
 *  not one sentence. */
function read(root: El, doc: Doc): Reading {
  const known = readings.get(root);
  if (known && known.signals === doc.signals) return known;
  let text = "";
  const spans: Reading["spans"] = new Map();
  const walk = (n: HNode): void => {
    if (n.type === "text") {
      text += n.data.replace(/\s+/g, " ");
      return;
    }
    if (SILENT.has(n.tag) || isDisplayHidden(n, doc)) return;
    const apart = n !== root && !isInline(n, doc);
    if (apart) text += "\n";
    const at = text.length;
    if (n.tag === "img") text += ` ${attr(n, "alt") ?? ""} `;
    // A line break parts two words, not two sentences.
    if (n.tag === "br") text += " ";
    for (const c of n.children) walk(c);
    spans.set(n, { at, end: text.length, apart });
    if (apart) text += "\n";
  };
  walk(root);
  const made: Reading = { signals: doc.signals, text, spans, stops: [...text.matchAll(SENTENCE_END)].map((m) => m.index + 1), sentences: new Map() };
  readings.set(root, made);
  return made;
}

/** The text of an element and where the link starts in it. The link itself is never set apart: a
 *  link drawn as a block is still read with the words beside it. */
function textAround(root: El, link: El, doc: Doc): { text: string; at: number; end: number } {
  const { text, spans } = read(root, doc);
  const s = spans.get(link);
  if (!s) return { text, at: -1, end: -1 };
  if (!s.apart) return { text, at: s.at, end: s.end };
  return { text: text.slice(0, s.at - 1) + text.slice(s.at, s.end) + text.slice(s.end + 1), at: s.at - 1, end: s.end - 1 };
}

function textOf(root: El, link: El, doc: Doc): string {
  const r = read(root, doc);
  if (r.spans.get(link)?.apart) return collapse(textAround(root, link, doc).text);
  r.whole ??= collapse(r.text);
  return r.whole;
}

/** How many of the sorted `stops` are at `at` or before it. */
function stopsUpTo(stops: number[], at: number): number {
  let [low, high] = [0, stops.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (stops[mid]! <= at) low = mid + 1;
    else high = mid;
  }
  return low;
}

function sentenceOf(root: El, link: El, doc: Doc): string {
  const r = read(root, doc);
  const s = r.spans.get(link);
  if (!s) return "";
  if (!s.apart) {
    const n = stopsUpTo(r.stops, s.at);
    const from = n ? r.stops[n - 1]! : 0;
    // A link with no text may start where a sentence ends: that stop is behind it.
    const to = r.stops[Math.max(n, stopsUpTo(r.stops, s.end - 1))] ?? r.text.length;
    const key = from * (r.text.length + 1) + to;
    const known = r.sentences.get(key);
    if (known !== undefined) return known;
    const made = collapse(r.text.slice(from, to));
    r.sentences.set(key, made);
    return made;
  }
  // Without its own line breaks, the end of a sentence beside the link may move: it is read again
  // between the nearest stops that those breaks cannot change.
  let n = stopsUpTo(r.stops, s.at - 1);
  while (n && !r.text.slice(r.stops[n - 1]!, s.at - 1).trim()) n--;
  const low = n ? r.stops[n - 1]! : 0;
  const high = r.stops[stopsUpTo(r.stops, s.end + 1)] ?? r.text.length;
  const text = r.text.slice(low, s.at - 1) + r.text.slice(s.at, s.end) + r.text.slice(s.end + 1, high);
  const [at, end] = [s.at - 1 - low, s.end - 1 - low];
  let from = 0;
  let to = text.length;
  for (const m of text.matchAll(SENTENCE_END)) {
    const stop = m.index + 1;
    if (stop <= at) from = stop;
    else if (stop >= end) {
      to = stop;
      break;
    }
  }
  return collapse(text.slice(from, to));
}

const span = (cell: El): number => Math.max(1, Number.parseInt(attr(cell, "colspan") ?? "1", 10) || 1);
const cellsOf = (row: El): El[] => row.children.filter((c): c is El => c.type === "element" && (c.tag === "td" || c.tag === "th"));

const columnOf = (c: El, cells: El[]): number => cells.slice(0, cells.indexOf(c)).reduce((n, x) => n + span(x), 0);

const headersByTable = new WeakMap<El, { cell: El; row: El; column: number }[]>();
/** The `<th>` of a table, with the column each starts at. */
function headersOf(table: El): { cell: El; row: El; column: number }[] {
  const known = headersByTable.get(table);
  if (known) return known;
  const out = descendants(table)
    .filter((r) => r.tag === "tr" && ancestors(r).find((a) => a.tag === "table") === table)
    .flatMap((row) => {
      const cells = cellsOf(row);
      return cells.filter((c) => c.tag === "th").map((cell) => ({ cell, row, column: columnOf(cell, cells) }));
    });
  headersByTable.set(table, out);
  return out;
}

/** The header cells of a data cell: those its `headers` names, else the `<th>` of its row and of its
 *  column. A `rowspan` is not followed, so the judge is told the cells were found by position. */
function headerCells(cell: El, doc: Doc): El[] {
  const named = (attr(cell, "headers") ?? "").split(/\s+/).filter(Boolean);
  if (named.length) return named.map((id) => doc.byId.get(id)).filter((e): e is El => !!e);
  const row = cell.parent;
  const table = ancestors(cell).find((a) => a.tag === "table");
  if (row?.tag !== "tr" || !table) return [];
  const mine = cellsOf(row);
  const column = columnOf(cell, mine);
  const above = headersOf(table)
    .filter((h) => h.row.start < row.start && h.column <= column && column < h.column + span(h.cell))
    .map((h) => h.cell);
  return [...above, ...mine.filter((c) => c.tag === "th" && c !== cell)];
}

/** What the glossary lets a link be read with, as collected. Whether it makes the link explicit is
 *  for the judge: nothing here reads the words. */
export function linkContext(el: El, doc: Doc): LinkContext {
  const own = collapse(visuallyRenderedText(el, doc)) || accessibleName(el, doc).trim();
  const said = new Set(["", own]);
  const fresh = (text: string): string | undefined => {
    if (said.has(text)) return undefined;
    said.add(text);
    return text;
  };
  const around = ancestors(el);
  const block = around.find((a) => !isInline(a, doc));
  const paragraph = around.find((a) => a.tag === "p");
  const cell = around.find((a) => a.tag === "td" || a.tag === "th");
  // The largest first would drop the sentence when a paragraph holds only one: they are then one text.
  const sentence = block && fresh(sentenceOf(block, el, doc));
  return {
    ...(sentence ? { sentence } : {}),
    ...pick("paragraph", paragraph && fresh(textOf(paragraph, el, doc))),
    items: around
      .filter((a) => a.tag === "li")
      .slice(0, 2)
      .map((li) => fresh(textOf(li, el, doc)))
      .filter((s): s is string => !!s),
    headers:
      cell?.tag === "td"
        ? headerCells(cell, doc)
            .map((h) => textOf(h, el, doc))
            .filter(Boolean)
        : [],
    ...pick("cell", cell?.tag === "td" ? fresh(textOf(cell, el, doc)) : undefined),
  };
}
const pick = <K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> => (value ? ({ [key]: value } as Record<K, string>) : {});

// ---- 10.6: a link in a text ----------------------------------------------------------------
//
// « Lien dont la nature n'est pas évidente »: a link « qui peut être confondu avec un texte normal ».
// There must be a text to confuse it with, so the criterion is about a link on a LINE of words that
// are not themselves a control. A menu, a skip link, a call to action alone in its item have none
// (#103), and neither has the parent entry of a menu, whose sub-menu is another block.

const INLINE = new Set(
  "a abbr acronym b bdi bdo big cite code data del dfn em font i img ins kbd label mark output q ruby s samp small span strong sub sup svg time tt u var wbr br".split(
    " ",
  ),
);
const cssOf = (el: El, doc: Doc): Record<string, string> | undefined => {
  const i = ordinalsOf(doc).get(el);
  return i === undefined ? undefined : doc.signals?.styles?.get(i)?.css;
};
/** Is the element laid on the line of the text around it? The computed display when the capture has
 *  it, the tag otherwise. */
function isInline(el: El, doc: Doc): boolean {
  const display = cssOf(el, doc)?.display;
  return display ? /^(inline|contents|ruby)/.test(display) : INLINE.has(el.tag);
}
const NAVIGATION = new Set(["navigation", "menu", "menubar", "tablist", "toolbar"]);
const WORD = /[\p{L}\p{N}]/u;
const CONTROLS = new Set(["button", "select", "input", "textarea"]);

/** The blocks prose is written in. In any other (a `<div>` header, a toolbar) words on the same line
 *  may belong to the next control, so only those that touch the link count there. */
const PROSE = new Set(["p", "li", "dd", "dt", "td", "th", "blockquote", "figcaption", "caption"]);

/** What the line meets on one side of a child: the first element that holds words, or « stop »
 *  where the line ends. Undefined when that side has neither. */
type Met = El | "stop" | undefined;
interface Line {
  signals: Doc["signals"];
  prose: boolean;
  place: Map<HNode, number>;
  /** By child: what is met from it on, going back (`before`) or forward (`after`). */
  before: Met[];
  after: Met[];
}
const lines = new WeakMap<El, Line>();

/** Each child is read once, whatever the number of links beside it. */
function lineIn(holder: El, doc: Doc, prose: boolean): Line {
  const known = lines.get(holder);
  if (known && known.signals === doc.signals && known.prose === prose) return known;
  const meets = (c: HNode, back: boolean): Met => {
    if (c.type === "text") return WORD.test(c.data) && !ghost(holder, doc) ? holder : undefined;
    if (SILENT.has(c.tag) || isDisplayHidden(c, doc)) return undefined;
    if (isLink(c) || CONTROLS.has(c.tag) || roleOf(c) === "button") return prose ? undefined : "stop";
    if (!isInline(c, doc)) return "stop";
    const inside = lineIn(c, doc, prose);
    return back ? inside.before.at(-1) : inside.after[0];
  };
  const nodes = holder.children;
  const made: Line = { signals: doc.signals, prose, place: new Map(nodes.map((c, i) => [c, i])), before: [], after: [] };
  for (let i = 0; i < nodes.length; i++) made.before[i] = meets(nodes[i]!, true) ?? made.before[i - 1];
  for (let i = nodes.length - 1; i >= 0; i--) made.after[i] = meets(nodes[i]!, false) ?? made.after[i + 1];
  lines.set(holder, made);
  return made;
}

/** The element that holds the nearest words on the line of the link, before it and after it;
 *  undefined when no text surrounds it. Only the nearest: a longer look would read a whole block
 *  again for each of its links. */
function lineOf(el: El, doc: Doc): { block: El; before?: El; after?: El } | undefined {
  if (!isInline(el, doc) && cssOf(el, doc)?.display) return undefined; // on a line of its own
  if (ancestors(el).some((a) => a.tag === "nav" || NAVIGATION.has(roleOf(a)))) return undefined;
  let block = el.parent;
  // `inline-block` sits on a line, and starts one of its own inside.
  while (block && isInline(block, doc) && !/^inline-/.test(cssOf(block, doc)?.display ?? "")) block = block.parent;
  if (!block) return undefined;
  const prose = PROSE.has(block.tag);
  const side = (back: boolean): El | undefined => {
    for (let n = el; n !== block; n = n.parent!) {
      const line = lineIn(n.parent!, doc, prose);
      const i = line.place.get(n)!;
      const found = back ? line.before[i - 1] : line.after[i + 1];
      if (found) return found === "stop" ? undefined : found;
    }
    return undefined;
  };
  const [before, after] = [side(true), side(false)];
  return before || after ? { block, ...(before ? { before } : {}), ...(after ? { after } : {}) } : undefined;
}
/** Text a screen reader hears and nobody sees (`sr-only`) surrounds nothing. */
const ghost = (el: El, doc: Doc): boolean => isCapture(doc) && exposureOf(el, doc).visual === "no";

/** The element that holds the first words of the link: its colour is the link's colour. */
function wordsIn(el: El, doc: Doc): El | undefined {
  for (const c of el.children) {
    if (c.type === "text") {
      if (WORD.test(c.data) && !ghost(el, doc)) return el;
    } else if (!SILENT.has(c.tag) && !isDisplayHidden(c, doc)) {
      const found = wordsIn(c, doc);
      if (found) return found;
    }
  }
  return undefined;
}

const SIDES = ["Top", "Right", "Bottom", "Left"] as const;
const opaque = (colour: string | undefined): boolean => (parseColor(colour ?? "")?.a ?? 0) > 0;
const drawnBorder = (css: Record<string, string>, side: string): boolean =>
  (css[`border${side}Style`] ?? "none") !== "none" &&
  Number.parseFloat(css[`border${side}Width`] ?? "0") > 0 &&
  // A transparent border only keeps the place of the one shown on hover.
  (css[`border${side}Color`] === undefined || opaque(css[`border${side}Color`]));

/** The background colour the element sits on, white when no ancestor paints one: a white link on a
 *  white page has a background that nobody sees. */
const backgroundBehind = (el: El, doc: Doc): string =>
  ancestors(el)
    .map((a) => cssOf(a, doc)?.backgroundColor)
    .find(opaque) ?? "rgb(255, 255, 255)";

/** The marks an element draws at rest, other than the colour of its text. The design system paints
 *  its underline with a `background-image`, others with a border: both are marks (#103). */
function marksOf(el: El, doc: Doc): string[] {
  const css = cssOf(el, doc) ?? {};
  const out: string[] = [];
  const line = css.textDecorationLine ?? "";
  if (line && line !== "none") out.push(`text-decoration ${line}`);
  for (const side of SIDES) if (drawnBorder(css, side)) out.push(`border-${side.toLowerCase()}`);
  if (opaque(css.backgroundColor) && css.backgroundColor !== backgroundBehind(el, doc)) out.push(`background ${css.backgroundColor}`);
  if ((css.backgroundImage ?? "none") !== "none") out.push("background-image");
  if ((css.boxShadow ?? "none") !== "none") out.push("box-shadow");
  return out;
}

// ---- what the stylesheets add: a drawn icon, a state -----------------------------------------

interface StyleRule {
  selector: string;
  /** `before`/`after` when the rule draws a pseudo-element. */
  pseudo?: string;
  states: ReadonlySet<string>;
  decls: Record<string, string>;
  /** Does it concern the element, its state put aside? `undefined`: the capture cannot say. */
  matches(el: El): boolean | undefined;
}
const STATE = /:(hover|focus-visible|focus-within|focus|active|visited)\b/g;
/** A state with nothing before it in its compound: `nav :hover` is `nav *:hover`. */
const LONE_STATE = /(^|[\s>+~])(?::(?:hover|focus-visible|focus-within|focus|active|visited)\b)+(?=$|[\s>+~:])/g;
/** `:focus:not(:focus-visible)` speaks of the mouse: it takes nothing from a keyboard user. */
const MOUSE_FOCUS = /:not\([^)]*:focus-visible/;
const rulesByCss = new WeakMap<object, StyleRule[]>();

/** The rules of the page's stylesheets that can draw a mark on a link or change it in a state.
 *  Undefined when the capture holds no stylesheet. */
function styleRules(doc: Doc): StyleRule[] | undefined {
  const digest = doc.signals?.css;
  if (!digest) return undefined;
  const known = rulesByCss.get(digest);
  if (known) return known;
  const out: StyleRule[] = [];
  for (const r of digest.rules) {
    if (/\bprint\b/.test(r.media ?? "")) continue;
    for (const selector of r.selector.split(/,(?![^()[\]]*[)\]])/).map((s) => s.trim())) {
      if (MOUSE_FOCUS.test(selector)) continue;
      const states = new Set([...selector.matchAll(STATE)].map((m) => m[1]!));
      const outline = r.decls.outlineStyle ?? r.decls.outline;
      if (!states.size && !/:(before|after)\b/.test(selector) && outline === undefined) continue;
      const bare = selector.replace(LONE_STATE, "$1*").replace(STATE, "");
      const parsed = parseSelectors(bare);
      const [one] = parsed ?? [];
      out.push({
        selector,
        states,
        decls: r.decls,
        ...(one?.pseudoElement ? { pseudo: one.pseudoElement } : {}),
        matches: (el) => (one ? matchesSelector(el, one) : undefined),
      });
    }
  }
  rulesByCss.set(digest, out);
  return out;
}

const NOTHING = /^(none|normal|transparent|auto|initial|inherit|unset|rgba\(0, 0, 0, 0\)|0(px)?)?$/;
const CONTENT_TEXT = /^(?!none$|normal$|""$|'')./;
const DRAWS = /^(background(Image|Color)|maskImage|webkitMaskImage|mask|border(Top|Right|Bottom|Left)(Style|Width))$/;

/** An icon or a line a `::before`/`::after` rule draws on the link at rest. */
function drawnByPseudo(el: El, doc: Doc): string | undefined {
  return styleRules(doc)?.find(
    (r) =>
      !r.states.size &&
      (r.pseudo === "before" || r.pseudo === "after") &&
      r.decls.content !== undefined &&
      (CONTENT_TEXT.test(r.decls.content) || Object.entries(r.decls).some(([k, v]) => DRAWS.test(k) && !NOTHING.test(v))) &&
      r.matches(el) === true,
  )?.selector;
}

/** Does a state give the link a visual indication other than a change of colour? « unknown » when
 *  the stylesheets were not all read. */
export interface StateCue {
  cue: "yes" | "no" | "unknown";
  /** The rules that concern the link in this state, as written. */
  rules: string[];
}
const COLOUR_ONLY = /^(color|cursor|fill|stroke|caretColor|textDecorationColor|transition.*|webkit(Transition|TextFillColor).*|--.*)$/;
const REMOVED_OUTLINE = (d: Record<string, string>): boolean => d.outlineStyle === "none" || /^(none|0(px)?)\b/.test(d.outline ?? "");

function stateCue(el: El, doc: Doc, state: "hover" | "focus"): StateCue {
  const digest = doc.signals?.css;
  const all = styleRules(doc);
  if (!digest || !all) return { cue: "unknown", rules: [] };
  // `:focus-within` on an ancestor changes what surrounds the link, not the link.
  const asks = (r: StyleRule): boolean => (state === "hover" ? r.states.has("hover") : r.states.has("focus") || r.states.has("focus-visible"));
  const mine = all.filter((r) => asks(r) && r.matches(el) !== false);
  const changes = (r: StyleRule): [string, string][] => Object.entries(r.decls).filter(([k]) => !COLOUR_ONLY.test(k));
  const rules = mine.slice(0, 3).map(
    (r) =>
      `${r.selector.slice(0, 60)} { ${Object.entries(r.decls)
        .slice(0, 4)
        .map(([k, v]) => `${k}: ${v.slice(0, 40)}`)
        .join("; ")} }`,
  );
  if (mine.some((r) => changes(r).some(([, v]) => !NOTHING.test(v)))) return { cue: "yes", rules };
  // A shorthand written with a `var()` comes back with empty values: its effect is not known.
  if (mine.some((r) => changes(r).some(([, v]) => v === ""))) return { cue: "unknown", rules };
  // The browser draws a ring of its own on focus, until a rule takes it away.
  if (state === "focus") {
    const removed = all.find((r) => (!r.states.size || asks(r)) && !r.pseudo && REMOVED_OUTLINE(r.decls) && r.matches(el) !== false);
    if (!removed)
      return digest.unreadable > 0 ? { cue: "unknown", rules } : { cue: "yes", rules: [...rules, "the browser's own focus ring, which no rule removes"] };
    if (removed.matches(el) === undefined) return { cue: "unknown", rules };
  }
  // The collector may drop an ordinary rule, `:hover` ones included, but never a `:focus` one.
  return { cue: digest.unreadable > 0 || (state === "hover" && digest.truncated) ? "unknown" : "no", rules };
}

/** A link that sits in a text, and what tells it from that text. */
export interface TextLink {
  el: El;
  /** Is it in a block of prose (a paragraph, a list item, a cell…)? */
  prose: boolean;
  /** The words around it, the link itself in brackets. */
  line: string;
  /** Marks other than colour, at rest. Undefined without computed styles: nothing was measured. */
  marks?: string[];
  /** The unrounded contrast between the two text colours, when both are known. */
  ratio?: number;
  hover: StateCue;
  focus: StateCue;
}

/** The link as 10.6 asks about it, or undefined when the criterion is not about it: it is alone on
 *  its line, in a navigation, or an image names it. */
export function textLink(el: El, doc: Doc): TextLink | undefined {
  if (!isLink(el)) return undefined;
  const words = wordsIn(el, doc);
  const line = words && lineOf(el, doc);
  if (!line) return undefined;
  const { text, at, end } = textAround(line.block, el, doc);
  const around = collapse(`${text.slice(Math.max(0, at - 60), at)}[${text.slice(at, end)}]${text.slice(end, end + 60)}`);
  const base = { el, prose: PROSE.has(line.block.tag), line: around, hover: stateCue(el, doc, "hover"), focus: stateCue(el, doc, "focus") };
  const css = cssOf(words, doc);
  const beside = (line.before ?? line.after)!;
  const nearby = cssOf(beside, doc);
  if (!css || !nearby) return base;

  // The link, what it contains, and the inline boxes that hold the link alone: `<u><a>` is underlined.
  // The nearest words are the ones a wrapper would hold first.
  const shared = new Set([line.before, line.after].flatMap((e) => (e ? [e, ...ancestors(e)] : [])));
  const wrappers = ancestors(el).slice(0, ancestors(el).indexOf(line.block));
  const own = [el, ...descendants(el).filter((d) => !isDisplayHidden(d, doc)), ...wrappers.filter((w) => !shared.has(w))];
  const marks = own.flatMap((e) => marksOf(e, doc));
  if (own.some((e) => isImage(e))) marks.push("icon");
  const pseudo = drawnByPseudo(el, doc);
  if (pseudo) marks.push(`drawn by ${pseudo}`);
  const weight = (c: Record<string, string>): number => Number.parseInt(c.fontWeight ?? "400", 10) || 400;
  if (weight(css) >= weight(nearby) + 200) marks.push(`font-weight ${css.fontWeight}`);
  if ((css.fontStyle ?? "normal") !== (nearby.fontStyle ?? "normal")) marks.push(`font-style ${css.fontStyle}`);
  const [link, other] = [parseColor(css.color ?? ""), parseColor(nearby.color ?? "")];
  return { ...base, marks: [...new Set(marks)], ...(link && other ? { ratio: contrastRatio(link, other) } : {}) };
}
