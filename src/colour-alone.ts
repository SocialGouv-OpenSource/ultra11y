// IS THE COLOUR THE ONLY THING THAT DIFFERS? — the measure handed to the judge of RGAA 3.1 (#265).
//
// 3.1.4 asks whether the information a CSS colour conveys is « donnée uniquement par la couleur ».
// Two facts decide it, and a capture holds only one of them. What an element looks like beside its
// peers, and beside itself in another state of the page, is measured here: size, position, border,
// weight, drawing, pseudo-element, visible text, and colour. Whether that colour MEANS something,
// and whether the page says it elsewhere (« 2 / 3 » above the dots), is not in any computed style.
// So this module returns a lead with its measures, never a verdict, whatever it finds.
//
// The visual channel only. `aria-current`, `aria-selected` or an sr-only text is never a
// difference: nobody sees it. And no contrast is computed: two colours that are close are 3.2's or
// 3.3's question, not this one, and two that are far apart are still colour.
import { parseColor, type RGBA } from "./color.js";
import { exposureOf, ordinalsOf, pageAddressOf } from "./exposure.js";
import { ancestors, attr, descendants, hasAttr, type Doc, type El } from "./parse/html.js";
import { matchesSelector } from "./parse/selector.js";
import { pseudoRulesOf } from "./rules/rendered.js";
import type { BoxEntry } from "./types.js";

type Css = Record<string, string>;

/** What sets one drawing apart from another. */
interface Difference {
  /** A colour, and nothing but a colour. */
  colour: string[];
  /** Something visible that is not a colour. */
  cues: string[];
  /** A difference the capture cannot qualify, or a place it could not look. */
  unsettled: string[];
  /** The visible words of each, when they differ. */
  texts?: [string, string];
}

type Outcome = "colour-only" | "text" | "unsettled" | "cue" | "same";
const outcomeOf = (d: Difference): Outcome =>
  d.cues.length ? "cue" : d.unsettled.length ? "unsettled" : !d.colour.length ? "same" : d.texts ? "text" : "colour-only";

// ---- what an element draws -----------------------------------------------------------------

const SIDES = ["Top", "Right", "Bottom", "Left"] as const;
const SVG_SHAPES = new Set(["rect", "circle", "ellipse", "line", "path", "polygon", "polyline", "text", "use", "image"]);
const PICTURES = new Set(["img", "svg", "canvas", "video", "picture", "object", "embed", "iframe", "input", "select", "textarea", "progress", "meter"]);
const NO_TEXT = new Set(["script", "style", "title", "desc", "template", "noscript"]);
/** A subtree past this size is a region of the page, not an indicator. */
const MAX_PARTS = 60;
const MAX_PEERS = 8;

const cssOf = (doc: Doc, el: El): Css | undefined => {
  const i = ordinalsOf(doc).get(el);
  return i === undefined ? undefined : doc.signals?.styles?.get(i)?.css;
};
const boxOf = (doc: Doc, el: El): BoxEntry | undefined => {
  const i = ordinalsOf(doc).get(el);
  return i === undefined ? undefined : doc.signals?.boxes?.get(i);
};
const shown = (doc: Doc, el: El): boolean => exposureOf(el, doc).visual !== "no";
const px = (v: string | undefined): number => Number.parseFloat(v ?? "0") || 0;
/** A page uses a few colours and the comparisons read them many times. */
const inks = new Map<string, RGBA | null>();
function ink(v: string | undefined): RGBA | null {
  if (!v) return null;
  let colour = inks.get(v);
  if (colour === undefined) {
    if (inks.size > 2000) inks.clear();
    colour = parseColor(v);
    inks.set(v, colour);
  }
  return colour;
}
const paints = (v: string | undefined): boolean => (ink(v)?.a ?? 0) > 0;
const quoted = (s: string): string => `"${s.length > 40 ? `${s.slice(0, 40)}…` : s}"`;

/** The words a sighted user reads in the element. Hidden and clipped ones are left out. */
export function drawnText(doc: Doc, el: El): string {
  const walk = (e: El): string => {
    const css = cssOf(doc, e);
    const drawn = shown(doc, e) && (css?.fontSize === undefined || px(css.fontSize) > 0);
    return e.children.map((c) => (c.type === "text" ? (drawn ? c.data : "") : NO_TEXT.has(c.tag) ? "" : ` ${walk(c)} `)).join("");
  };
  const value = el.tag === "input" && /^(button|submit|reset)$/i.test(attr(el, "type") ?? "") ? (attr(el, "value") ?? "") : "";
  return `${walk(el)} ${value}`.replace(/\s+/g, " ").trim();
}

/** The first opaque background around the element: what a line is seen against. */
function outside(doc: Doc, el: El): RGBA {
  for (const a of ancestors(el)) {
    const bg = ink(cssOf(doc, a)?.backgroundColor);
    if (bg && bg.a > 0.99) return bg;
  }
  return { r: 255, g: 255, b: 255, a: 1 };
}
const near = (a: RGBA, b: RGBA): boolean => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 12;

/** The borders that can be seen: a transparent line, or one of the colour of what it touches, is
 *  the shape of the box and not a border. */
function bordersOf(doc: Doc, el: El, css: Css): string {
  let around: RGBA | undefined;
  const own = ink(css.backgroundColor);
  return SIDES.flatMap((s) => {
    const style = css[`border${s}Style`] ?? "none";
    if (style === "none" || style === "hidden" || px(css[`border${s}Width`]) <= 0) return [];
    const colour = ink(css[`border${s}Color`]);
    if (colour?.a === 0) return [];
    around ??= outside(doc, el);
    if (colour && (near(colour, around) || (own && own.a > 0 && near(colour, own)))) return [];
    return [`${s.toLowerCase()} ${px(css[`border${s}Width`])}px ${style}`];
  }).join(", ");
}

const COLOUR_FUNCTION = /[a-z]+\([^)]*\)|#[0-9a-f]{3,8}/gi;
const shadowOf = (css: Css): string => {
  const layers = (css.boxShadow ?? "none").split(/,(?![^(]*\))/).filter((l) => l.trim() !== "none" && ink(COLOUR_AT(l))?.a !== 0);
  return layers.map((l) => l.replace(COLOUR_FUNCTION, "").trim()).join(", ");
};
const COLOUR_AT = (s: string): string => s.match(COLOUR_FUNCTION)?.[0] ?? "";
const outlineOf = (css: Css): string =>
  (css.outlineStyle ?? "none") === "none" || px(css.outlineWidth) <= 0 || !paints(css.outlineColor) ? "" : `${px(css.outlineWidth)}px ${css.outlineStyle}`;

/** Does the element put anything on the screen besides text? */
function draws(doc: Doc, el: El): boolean {
  const css = cssOf(doc, el);
  if (!css || PICTURES.has(el.tag) || SVG_SHAPES.has(el.tag)) return true;
  return (
    paints(css.backgroundColor) || (css.backgroundImage ?? "none") !== "none" || bordersOf(doc, el, css) !== "" || shadowOf(css) !== "" || pseudo(doc, el).drawn
  );
}

// ---- pseudo-elements -----------------------------------------------------------------------

const COLOUR_PROPERTY = /color$|^(fill|stroke)$/i;
const shapeOf = (decls: Css): string =>
  Object.entries(decls)
    .filter(([k]) => !COLOUR_PROPERTY.test(k))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");

interface Pseudo {
  drawn: boolean;
  content: string;
  shape: string;
  colour: string;
  /** False when a rule may apply that the capture does not settle. */
  certain: boolean;
}
const pseudos = new WeakMap<El, Pseudo>();

/** What the stylesheets draw around the element with `::before` and `::after`. */
function pseudo(doc: Doc, el: El): Pseudo {
  const known = pseudos.get(el);
  if (known) return known;
  const rules = pseudoRulesOf(doc);
  const out: Pseudo = { drawn: false, content: "", shape: "", colour: "", certain: rules !== undefined };
  for (const which of ["before", "after"]) {
    const decls: Css = {};
    for (const r of rules ?? []) {
      const matches = r.selectors.filter((s) => s.pseudoElement === which).map((s) => matchesSelector(el, s));
      if (!matches.some((m) => m !== false)) continue;
      // A state or a media query this capture may not be in.
      if (r.media || !matches.includes(true)) out.certain = false;
      else Object.assign(decls, r.decls);
    }
    if (!decls.content || /^(none|normal)$/.test(decls.content.trim()) || decls.display === "none") continue;
    out.drawn = true;
    out.content += ` ${decls.content}`;
    out.shape += ` ${which} { ${shapeOf(decls)} }`;
    out.colour += Object.entries(decls)
      .filter(([k]) => COLOUR_PROPERTY.test(k))
      .join(" ");
  }
  pseudos.set(el, out);
  return out;
}

// ---- one element against another -----------------------------------------------------------

/** Shapes the collector records since #265. An older capture does not have them. */
const SHAPES: [string, string][] = [
  ["borderRadius", "corner radius"],
  ["transform", "transform"],
  ["clipPath", "clip-path"],
];
const TYPE: [string, string][] = [
  ["fontWeight", "font-weight"],
  ["fontStyle", "font-style"],
  ["fontSize", "font-size"],
  ["fontFamily", "font-family"],
  ["textDecorationLine", "text decoration"],
  ["textTransform", "text-transform"],
];
const GEOMETRY = ["d", "r", "rx", "ry", "width", "height", "points", "viewbox", "stroke-dasharray"];

/** `path`s and `points` draw what they say: two icons that differ there are two icons. */
const geometryOf = ({ doc, el }: Side): string =>
  [el, ...descendants(el)]
    .filter((d) => SVG_SHAPES.has(d.tag))
    .map((d) => {
      const css = cssOf(doc, d);
      return [d.tag, ...GEOMETRY.map((g) => attr(d, g) ?? ""), css?.strokeWidth ?? "", css?.strokeDasharray ?? ""].join("|");
    })
    .join(" ");
const sourceOf = (el: El): string =>
  [el, ...descendants(el)]
    .map((d) => attr(d, "src") ?? (d.tag === "use" ? (attr(d, "href") ?? attr(d, "xlink:href")) : undefined) ?? "")
    .join(" ")
    .trim();

interface Side {
  doc: Doc;
  el: El;
}

function compareOne(a: Side, b: Side, name: string, out: Difference, sameText: boolean): void {
  const x = cssOf(a.doc, a.el);
  const y = cssOf(b.doc, b.el);
  if (!x || !y) {
    out.unsettled.push(`${name}: no computed style recorded`);
    return;
  }
  const cue = (what: string, p: string, q: string): void => {
    if (p !== q) out.cues.push(`${what} ${p || "none"} instead of ${q || "none"}`);
  };
  const colour = (what: string, p: string | undefined, q: string | undefined): void => {
    if (p !== q && p !== undefined && q !== undefined) out.colour.push(`${what} ${p} instead of ${q}`);
  };
  const doubt = (what: string): void => void out.unsettled.push(what);

  // The box. Where the words differ, the width is theirs.
  const p = boxOf(a.doc, a.el);
  const q = boxOf(b.doc, b.el);
  if (p && q) {
    const w = sameText && Math.abs(p.w - q.w) > 1;
    if (w || Math.abs(p.h - q.h) > 1) cue("size", `${p.w}×${p.h}px`, `${q.w}×${q.h}px`);
  } else if (sameText) doubt(`${name}: size not recorded`);

  const lines = [bordersOf(a.doc, a.el, x), bordersOf(b.doc, b.el, y)] as const;
  cue("border", ...lines);
  if (lines[0] && lines[0] === lines[1])
    for (const s of SIDES) if (lines[0].includes(s.toLowerCase())) colour(`border-${s.toLowerCase()}`, x[`border${s}Color`], y[`border${s}Color`]);
  cue("shadow", shadowOf(x), shadowOf(y));
  if (shadowOf(x) && shadowOf(x) === shadowOf(y)) colour("shadow", COLOUR_AT(x.boxShadow ?? ""), COLOUR_AT(y.boxShadow ?? ""));
  // The element that was just clicked often keeps the focus.
  if (outlineOf(x) !== outlineOf(y))
    doubt(`${name}: an outline differs (${outlineOf(x) || "none"} instead of ${outlineOf(y) || "none"}): a sign of the state, or only the focus?`);
  for (const [k, label] of SHAPES) if (x[k] !== undefined && y[k] !== undefined) cue(label, x[k], y[k]);

  if (paints(x.backgroundColor) !== paints(y.backgroundColor)) {
    // Drawn or not drawn at all is a shape. A field of colour behind the same words is what the
    // official glossary calls a colour, and a full dot beside a hollow one may be read either way.
    const empty = draws(a.doc, a.el) ? (draws(b.doc, b.el) ? undefined : b) : a;
    if (empty && !drawnText(empty.doc, empty.el)) out.cues.push(`${name} drawn on one of the two only`);
    else {
      out.colour.push(`background ${x.backgroundColor} instead of ${y.backgroundColor}`);
      doubt(`${name}: one has a background, the other none`);
    }
  } else if (paints(x.backgroundColor)) colour("background", x.backgroundColor, y.backgroundColor);
  if ((x.backgroundImage ?? "none") !== (y.backgroundImage ?? "none"))
    doubt(`${name}: the background images differ (another drawing, or the same one in another colour?)`);
  for (const k of ["maskImage", "filter", "textShadow"]) if (x[k] !== undefined && y[k] !== undefined && x[k] !== y[k]) doubt(`${name}: ${k} differs`);
  colour("opacity", x.opacity, y.opacity);

  if (SVG_SHAPES.has(a.el.tag) || a.el.tag === "svg") {
    if (geometryOf(a) !== geometryOf(b)) out.cues.push(`another drawing in the ${a.el.tag === "svg" ? "<svg>" : name}`);
    const drawnIn = (s: Side): string[] => [
      ...new Set(
        [s.el, ...descendants(s.el)]
          .filter((e) => SVG_SHAPES.has(e.tag))
          .flatMap((e) => [cssOf(s.doc, e)?.fill, cssOf(s.doc, e)?.stroke].filter((v): v is string => v !== undefined && v !== "none")),
      ),
    ];
    colour("drawing", drawnIn(a).join(" "), drawnIn(b).join(" "));
  }
  if (sourceOf(a.el) !== sourceOf(b.el) && PICTURES.has(a.el.tag)) doubt(`${name}: the two images are not the same file`);
  if ((attr(a.el, "title") ?? "") !== (attr(b.el, "title") ?? ""))
    doubt(`a title attribute differs (the official method accepts one as another means): "${attr(a.el, "title") ?? ""}"`);
  if (a.el.tag === "input" && ["checked", "type"].some((k) => attr(a.el, k) !== attr(b.el, k))) doubt(`${name}: a native control, drawn by the browser`);

  if (a.el.children.some((c) => c.type === "text" && c.data.trim())) {
    for (const [k, label] of TYPE) if (x[k] !== undefined && y[k] !== undefined) cue(label, x[k], y[k]);
    colour("text colour", x.color, y.color);
  }

  const before = pseudo(a.doc, a.el);
  const after = pseudo(b.doc, b.el);
  if (!before.certain || !after.certain) doubt(`${name}: a pseudo-element may be drawn that the capture does not settle`);
  else if (before.drawn !== after.drawn) out.cues.push(`a pseudo-element on one of the two only (content${before.drawn ? before.content : after.content})`);
  else if (before.shape !== after.shape) out.cues.push(`another pseudo-element:${before.shape} instead of${after.shape}`);
  else if (before.colour !== after.colour) out.colour.push("pseudo-element in another colour");
}

/** The shown descendants by their place under the root, so that two copies can be aligned. The
 *  inside of a drawing belongs to the drawing. */
function partsUnder(doc: Doc, root: El): Map<string, El> {
  const out = new Map<string, El>();
  const walk = (el: El, path: string): void => {
    const seen = new Map<string, number>();
    for (const c of el.children) {
      if (c.type !== "element" || NO_TEXT.has(c.tag) || !shown(doc, c)) continue;
      const n = (seen.get(c.tag) ?? 0) + 1;
      seen.set(c.tag, n);
      const at = `${path}>${c.tag}:${n}`;
      out.set(at, c);
      if (c.tag !== "svg" && out.size <= MAX_PARTS) walk(c, at);
    }
  };
  if (root.tag !== "svg") walk(root, "");
  return out;
}

/** The element, what it holds, and what wraps it up to the place its peers stand in. */
function compare(a: Side, b: Side, levels: number): Difference {
  const out: Difference = { colour: [], cues: [], unsettled: [] };
  const wrap = (s: Side): El[] => [s.el, ...ancestors(s.el)].slice(0, levels + 1);
  const [outerA, outerB] = [wrap(a), wrap(b)];
  const textA = drawnText(a.doc, outerA.at(-1)!);
  const textB = drawnText(b.doc, outerB.at(-1)!);
  if (textA !== textB) out.texts = [textA, textB];
  const tag = (el: El): string => `<${el.tag}>`;
  outerA.forEach((el, i) => {
    const other = outerB[i];
    if (other) compareOne({ doc: a.doc, el }, { doc: b.doc, el: other }, tag(el), out, textA === textB);
  });
  const partsA = partsUnder(a.doc, outerA.at(-1)!);
  const partsB = partsUnder(b.doc, outerB.at(-1)!);
  if (partsA.size > MAX_PARTS || partsB.size > MAX_PARTS) out.unsettled.push("too much content to compare part by part");
  else
    for (const path of new Set([...partsA.keys(), ...partsB.keys()])) {
      const p = partsA.get(path);
      const q = partsB.get(path);
      if (p && outerA.includes(p)) continue;
      if (p && q) compareOne({ doc: a.doc, el: p }, { doc: b.doc, el: q }, tag(p), out, textA === textB);
      else if (p ? draws(a.doc, p) : draws(b.doc, q!)) out.cues.push(`a ${tag((p ?? q)!)} on one of the two only`);
    }
  for (const k of ["colour", "cues", "unsettled"] as const) out[k] = [...new Set(out[k])];
  return out;
}

// ---- who it is compared with ---------------------------------------------------------------

/** The elements that hold the same place in one repetition: the siblings themselves, or the same
 *  cell of every row. Read once for all of them: a long list would otherwise be read once per item. */
interface Row {
  members: El[];
  /** One entry per way its marks are drawn (`colourGroups`). */
  kinds?: MarkKinds;
}
interface Rows {
  signals: Doc["signals"];
  byPlace: Map<El, Map<string, Row>>;
  /** Each element's rank among the siblings of its tag. */
  ranks: Map<El, number>;
}
const rowsByDoc = new WeakMap<Doc, Rows>();
function rowsOf(doc: Doc): Rows {
  let rows = rowsByDoc.get(doc);
  if (!rows || rows.signals !== doc.signals) rowsByDoc.set(doc, (rows = { signals: doc.signals, byPlace: new Map(), ranks: new Map() }));
  return rows;
}

function rankOf(rows: Rows, el: El): number {
  if (!rows.ranks.has(el)) {
    const seen = new Map<string, number>();
    for (const c of el.parent?.children ?? []) {
      if (c.type !== "element") continue;
      const n = seen.get(c.tag) ?? 0;
      rows.ranks.set(c, n);
      seen.set(c.tag, n + 1);
    }
  }
  return rows.ranks.get(el) ?? 0;
}

/** The repetition an element stands in: its siblings, else the same cell of the other rows, the same
 *  link of the other entries. Undefined when nothing around it repeats. */
function rowOf(doc: Doc, el: El): { row: Row; levels: number } | undefined {
  const rows = rowsOf(doc);
  const path: [string, number][] = [];
  let levels = 0;
  for (let n: El = el; n.parent && n.tag !== "body" && n.tag !== "main" && levels <= 4; n = n.parent, levels++) {
    const place = [n.tag, ...path.map(([tag, nth]) => `${tag}:${nth}`)].join(">");
    let here = rows.byPlace.get(n.parent);
    if (!here) rows.byPlace.set(n.parent, (here = new Map()));
    let row = here.get(place);
    if (!row) {
      const members = n.parent.children.flatMap((s) => {
        let at: El | undefined = s.type === "element" && s.tag === n.tag ? s : undefined;
        for (const [tag, nth] of path) at = at?.children.filter((c): c is El => c.type === "element" && c.tag === tag)[nth];
        return at && shown(doc, at) ? [at] : [];
      });
      here.set(place, (row = { members }));
    }
    if (row.members.some((m) => m !== el)) return { row, levels };
    path.unshift([n.tag, rankOf(rows, n)]);
  }
  return undefined;
}

/** The elements that hold the same place as this one in the repetitions around it. */
function peersOf(doc: Doc, el: El): { peers: El[]; levels: number } {
  const found = rowOf(doc, el);
  return found ? { peers: found.row.members.filter((p) => p !== el), levels: found.levels } : { peers: [], levels: 0 };
}

const ALIGNED: ((b: BoxEntry) => number)[] = [(b) => b.x, (b) => b.x + b.w / 2, (b) => b.x + b.w, (b) => b.y, (b) => b.y + b.h / 2, (b) => b.y + b.h];

/** Is the element out of the line all its peers stand on? */
function outOfLine(doc: Doc, el: El, peers: El[]): boolean {
  const mine = boxOf(doc, el);
  const theirs = peers.map((p) => boxOf(doc, p)).filter((b): b is BoxEntry => b !== undefined);
  if (!mine || theirs.length < 2) return false;
  const lines = ALIGNED.filter((at) => theirs.every((b) => Math.abs(at(b) - at(theirs[0]!)) <= 1));
  return lines.length > 0 && lines.every((at) => Math.abs(at(mine) - at(theirs[0]!)) > 1);
}

/** The place of an element in its page, which a change of state rarely moves. */
function placeOf(el: El): string {
  const steps: string[] = [];
  for (let n: El | null = el; n; n = n.parent) {
    const id = n === el ? undefined : attr(n, "id");
    if (id) return [`#${id}`, ...steps].join(">");
    const row: El[] = (n.parent?.children ?? []).filter((c): c is El => c.type === "element" && c.tag === n!.tag);
    steps.unshift(`${n.tag}:${row.indexOf(n)}`);
  }
  return steps.join(">");
}
/** The elements that one key alone designates in a page; null where several share it. */
type Index = Map<string, El | null>;
const indexes = new WeakMap<Doc, { ids: Index; places: Index }>();
function indexesOf(doc: Doc): { ids: Index; places: Index } {
  const known = indexes.get(doc);
  if (known) return known;
  const ids: Index = new Map();
  const places: Index = new Map();
  for (const e of doc.elements) {
    const id = attr(e, "id");
    if (id) ids.set(id, ids.has(id) ? null : e);
    const place = placeOf(e);
    places.set(place, places.has(place) ? null : e);
  }
  const built = { ids, places };
  indexes.set(doc, built);
  return built;
}

/** The same element in another state of its page: the one that has its id, where both pages give it
 *  once. Its place comes after: what a state inserts or takes away gives it to another element, which
 *  an id of its own, or none, tells. */
function twinIn(other: Doc, doc: Doc, el: El): El | undefined {
  const id = attr(el, "id") || undefined;
  const named = id && indexesOf(doc).ids.get(id) === el ? indexesOf(other).ids.get(id) : undefined;
  const twin = named ?? indexesOf(other).places.get(placeOf(el));
  return twin && twin.tag === el.tag && (attr(twin, "id") || undefined) === id ? twin : undefined;
}

// ---- what is said to the judge -------------------------------------------------------------

const RANK: Outcome[] = ["colour-only", "text", "unsettled", "cue", "same"];
const list = (items: string[]): string => `${items.slice(0, 4).join("; ")}${items.length > 4 ? "; …" : ""}`;
const unrecorded = (doc: Doc, el: El): string => {
  const css = cssOf(doc, el);
  const missing = SHAPES.filter(([k]) => css?.[k] === undefined).map(([, label]) => label);
  return missing.length ? ` (this capture does not record: ${missing.join(", ")})` : "";
};

function sentence(d: Difference, subject: string, other: string, gap: string): string {
  const colour = d.colour.length ? `colour: ${list(d.colour)}` : "no colour differs";
  const words = d.texts ? `; visible texts: ${quoted(d.texts[0])} / ${quoted(d.texts[1])}` : "";
  switch (outcomeOf(d)) {
    case "colour-only":
      return `${subject} differs from ${other} by its COLOUR ONLY (${list(d.colour)}): same size, border and drawing, same visible text or none${gap}`;
    case "text":
      return `${subject} differs from ${other} by its colour (${list(d.colour)}) and its visible text (${quoted(d.texts![0])} / ${quoted(d.texts![1])}), by nothing else${gap}: does the text say the state, or only name the element?`;
    case "unsettled":
      return `${subject} against ${other}: ${colour}${words}; NOT SETTLED by the capture: ${list(d.unsettled)}`;
    case "cue":
      return `${subject} differs from ${other} by something other than colour: ${list(d.cues)} (${colour}${words})`;
    default:
      return `${subject} is drawn like ${other}${d.texts ? `, apart from its visible text (${quoted(d.texts[0])} / ${quoted(d.texts[1])})` : ""}: no colour gives the state here`;
  }
}

const ELSEWHERE =
  "An aria-* state or a hidden text is NOT a visual cue, and a contrast ratio (3.2, 3.3) settles nothing here. Before ruling: does this colour carry information, and does the page show it another way nearby (a visible « 2 / 3 », a label)?";

/** The measure of one element the page gives a state, for the judge of 3.1. Undefined when the
 *  capture holds no computed style: there is then nothing to compare.
 *  `marks` gives what marks the state of an element, so that peers in the SAME state are left out. */
export function stateMeasure(docs: Doc[], doc: Doc, el: El, marks: (el: El) => string): string | undefined {
  if (!cssOf(doc, el) || !shown(doc, el)) return undefined;
  const mine = marks(el);
  const { peers, levels } = peersOf(doc, el);
  const others = peers.filter((p) => marks(p) !== mine);
  const gap = unrecorded(doc, el);
  const said: string[] = [];
  const outcomes: Outcome[] = [];
  let worst: Difference | undefined;
  for (const peer of others.slice(0, MAX_PEERS)) {
    const d = compare({ doc, el }, { doc, el: peer }, levels);
    // The peer that is hardest to tell apart decides: one lookalike is enough to lose the state.
    if (!worst || RANK.indexOf(outcomeOf(d)) < RANK.indexOf(outcomeOf(worst))) worst = d;
    if (outcomeOf(worst) === "colour-only") break;
  }
  if (worst) {
    const same = others.filter((p) => marks(p) === marks(others[0]!));
    if (outOfLine(doc, el, same)) worst.cues.push("a position out of the line of the others");
    outcomes.push(outcomeOf(worst));
    said.push(sentence(worst, "it", `its ${others.length > 1 ? `${others.length} peers` : "peer"} in another state`, gap));
  }

  // The same element, where another capture of the page shows it in another state.
  const address = pageAddressOf(doc);
  for (const other of docs) {
    if (other === doc || pageAddressOf(other) !== address || !other.signals?.styles) continue;
    const twin = twinIn(other, doc, el);
    if (!twin || marks(twin) === mine || !shown(other, twin)) continue;
    const d = compare({ doc, el }, { doc: other, el: twin }, 0);
    outcomes.push(outcomeOf(d));
    said.push(sentence(d, "this same element", `itself in the state "${other.capture?.page ?? other.file}"`, gap));
    break;
  }
  if (!said.length)
    return "MEASURED: no other element, and no other capture of this page, shows it in another state: nothing to compare it with. Open the page before ruling";
  const open = outcomes.some((o) => o !== "cue" && o !== "same");
  return `MEASURED: ${said.join(" — ")}.${open ? ` ${ELSEWHERE}` : ""}`;
}

// ---- colour with no declared state ---------------------------------------------------------

/** An indicator: a dot, a swatch, a pill. Larger, it is a block of the layout. */
const MARK_MAX = 64;
const MARK_MIN = 4;
const CHART_MIN = 96;

function isMark(doc: Doc, el: El): boolean {
  if (PICTURES.has(el.tag) || SVG_SHAPES.has(el.tag) || hasAttr(el, "contenteditable") || ancestors(el).some((a) => a.tag === "svg")) return false;
  const box = boxOf(doc, el);
  if (!box || box.w < MARK_MIN || box.h < MARK_MIN || box.w > MARK_MAX || box.h > MARK_MAX) return false;
  const css = cssOf(doc, el);
  if (!css || !shown(doc, el) || descendants(el).some((d) => shown(doc, d) && draws(doc, d))) return false;
  // A glyph (« ● ») is drawn in the colour of the text.
  return paints(css.backgroundColor) || bordersOf(doc, el, css) !== "" || drawnText(doc, el).length === 1;
}

export interface ColourGroup {
  el: El;
  note: string;
  /** What makes two groups the same question. */
  key: string;
}

/** The marks of one repetition, by what they draw: two marks of one kind compare with any third alike,
 *  so a kind is compared once, however long the list. */
interface MarkKinds {
  /** Every mark of the repetition in order, with the rank of its kind. */
  of: Map<El, number>;
  outcomes: Map<string, Outcome>;
  /** The kinds already found to differ from no other by colour alone. */
  settled: Set<number>;
}

/** All `compareOne` reads of an element and of what it holds. */
function kindOf(doc: Doc, root: El): string {
  const parts = [root, ...descendants(root)].map((el) => {
    const css = cssOf(doc, el);
    const box = boxOf(doc, el);
    const { drawn, content, shape, colour, certain } = pseudo(doc, el);
    const read = ["title", "src", "href", "xlink:href", "type", "checked", ...GEOMETRY].map((a) => attr(el, a) ?? null);
    const words = el.children.some((c) => c.type === "text" && c.data.trim());
    return [el.tag, shown(doc, el), css, css && bordersOf(doc, el, css), box && [box.w, box.h], drawn, content, shape, colour, certain, read, words];
  });
  return JSON.stringify([drawnText(doc, root), parts]);
}

function kindsIn(doc: Doc, row: Row, isCandidate: (el: El) => boolean): MarkKinds {
  if (row.kinds) return row.kinds;
  const kinds: MarkKinds = { of: new Map(), outcomes: new Map(), settled: new Set() };
  const ranks = new Map<string, number>();
  for (const el of row.members.filter(isCandidate)) {
    const drawing = kindOf(doc, el);
    const kind = ranks.get(drawing) ?? ranks.size;
    ranks.set(drawing, kind);
    kinds.of.set(el, kind);
  }
  return (row.kinds = kinds);
}

/** The small marks repeated across the page that differ by their colour alone and that no state
 *  attribute or class announces: the red and green dots of a list, the swatches of a legend — and
 *  the coloured bullets of a decoration, which only a reader can tell apart from them. */
export function colourGroups(doc: Doc, marked: (el: El) => boolean): ColourGroup[] {
  if (!doc.signals?.styles || !doc.signals.boxes) return [];
  const done = new Set<El>();
  const out: ColourGroup[] = [];
  const candidates = new Set(doc.elements.filter((el) => !marked(el) && isMark(doc, el)));
  for (const el of candidates) {
    if (done.has(el)) continue;
    const found = rowOf(doc, el);
    if (!found) continue;
    const { row, levels } = found;
    const kinds = kindsIn(doc, row, (p) => candidates.has(p));
    const mine = kinds.of.get(el)!; // shown, as every mark is, hence one of the row
    if (kinds.settled.has(mine)) continue;
    const outcomeWith = (p: El, kind: number): Outcome => {
      const pair = `${mine} ${kind}`;
      const known = kinds.outcomes.get(pair) ?? outcomeOf(compare({ doc, el }, { doc, el: p }, 0));
      kinds.outcomes.set(pair, known);
      return known;
    };
    const alike = [...kinds.of].filter(([p]) => p !== el && !done.has(p)).map(([p, kind]) => ({ p, outcome: outcomeWith(p, kind) }));
    if (!alike.some((x) => x.outcome === "colour-only")) {
      kinds.settled.add(mine);
      continue;
    }
    const group = [el, ...alike.filter((x) => x.outcome === "colour-only" || x.outcome === "same").map((x) => x.p)];
    for (const p of group) done.add(p);
    const colours = new Set(group.map((e) => ["backgroundColor", "color", "borderTopColor"].map((k) => cssOf(doc, e)?.[k]).join(" / ")));
    // The row or the entry each stands in names it; among siblings, only the text around them all.
    const beside = levels > 0 ? group.map((e) => drawnText(doc, ancestors(e)[levels - 1]!)) : el.parent ? [drawnText(doc, el.parent)] : [];
    const named = beside.some(Boolean);
    const legend = named && chartNear(doc, el, levels);
    out.push({
      el,
      key: `${el.tag}|${attr(el, "class")?.split(/\s+/)[0] ?? ""}|${colours.size}|${named}|${legend}`,
      note: `MEASURED: ${group.length} <${el.tag}> of the same size, border and drawing, set apart by their COLOUR ONLY (${colours.size} colours)${unrecorded(doc, el)}; visible text beside them: ${named ? beside.slice(0, 4).map(quoted).join(", ") : "none"}.${
        legend
          ? " A chart stands beside them: if this is its legend, the names say what each colour means, NOT which series is which in the chart — look there for a label, a pattern or a shape."
          : ""
      } No state attribute and no state class says these colours mean something: if they are decoration, 3.1 is not concerned; if they do, is it written or drawn another way? A contrast ratio (3.2, 3.3) settles nothing here.`,
    });
  }
  return out;
}

/** Is a drawing too large to be an icon next to the group? */
const chartNear = (doc: Doc, el: El, levels: number): boolean =>
  ancestors(el)
    .slice(levels, levels + 3)
    .some((a) => a.tag !== "body" && descendants(a).some((d) => (d.tag === "svg" || d.tag === "canvas") && (boxOf(doc, d)?.w ?? 0) > CHART_MIN));

/** How a chart tells its series apart, as far as its markup says. */
export function chartMeasure(doc: Doc, el: El): string | undefined {
  if (el.tag !== "svg") return undefined;
  const shapes = descendants(el).filter(
    (d) =>
      ["rect", "circle", "ellipse", "line", "path", "polygon", "polyline"].includes(d.tag) &&
      !ancestors(d).some((a) => ["defs", "clippath", "mask"].includes(a.tag.toLowerCase())),
  );
  const of = (e: El, k: "fill" | "stroke"): string | undefined => cssOf(doc, e)?.[k] ?? attr(e, k);
  const colours = new Set(
    shapes.flatMap((s) => [of(s, "fill"), of(s, "stroke")]).filter((v): v is string => v !== undefined && v !== "none" && !v.startsWith("url(")),
  );
  const patterns = shapes.filter(
    (s) => (of(s, "fill") ?? "").startsWith("url(") || !/^(none)?$/.test(cssOf(doc, s)?.strokeDasharray ?? attr(s, "stroke-dasharray") ?? ""),
  ).length;
  const texts = descendants(el).filter((d) => d.tag === "text").length;
  return `${shapes.length} shape(s), ${colours.size ? `${colours.size} colour(s)` : "colours not recorded"}, ${patterns} with a pattern or a dashed line, ${texts} <text>`;
}
