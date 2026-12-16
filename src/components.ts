// THE COMPONENTS A PAGE HOLDS (#268): what several defects may have in common.
//
// `audit` records where each component starts and ends in a file, what says it is one, and a key
// that stays the same on every page and in every state that shows it. src/causes.ts then says which
// defects fall inside. Nothing here decides a verdict, and nothing compares texts: two blocks that
// read alike are two blocks.
//
// Three kinds, because a defect inside them has one owner and one fix: a carousel, a dialog, a form.
// A header or a section is not one: what it holds has nothing else in common.
import type { ComponentRegion } from "./types.js";
import { type Doc, type El, ancestors, attr, descendants, lineColAt, visibleText } from "./parse/html.js";
import { wordsOf } from "./exposure.js";

const childrenOf = (el: El): El[] => el.children.filter((c): c is El => c.type === "element");
const roleOf = (el: El): string => (attr(el, "role") ?? "").trim().toLowerCase().split(/\s+/)[0] ?? "";
const squash = (s: string): string => s.replace(/\s+/g, " ").trim();

// A class a script adds and removes says which state the component is in, not which component it is.
const STATE_CLASS =
  /^(?:is|has|js)-|^(?:active|current|selected|open(?:ed)?|closed|shown?|hide|hidden|visible|expanded|collapsed|focused|hover|loading|loaded|disabled|error|invalid|valid)$|(?:--?|_)(?:active|open(?:ed)?|selected|current|expanded|visible|hidden|initialized|enabled)$/i;
/** An id a framework numbers: another one on the next page, or in the next state. */
export const GENERATED_ID = /^(?::|radix-|headlessui-|react-)|\d{4,}/;

const classesOf = (el: El): string =>
  (attr(el, "class") ?? "")
    .split(/\s+/)
    .filter((c) => c && !STATE_CLASS.test(c))
    .sort()
    .join(".");
const idOf = (el: El): string => {
  const id = attr(el, "id") ?? "";
  return GENERATED_ID.test(id) ? "" : id;
};
const shapeOf = (el: El): string => `${el.tag}.${classesOf(el)}`;

const CAROUSEL = /carr?ousel|slide\s?show|diaporama/i;
// Whole names, or the last word of one: `home-carousel`, not `carousel-title`.
const CAROUSEL_CLASS = /^(?:swiper|swiper-container|slick-slider|splide|glide|flickity)$|(?:^|[-_])(?:carr?ousel|slideshow|diaporama)$/i;

const isButtonLike = (el: El): boolean => el.tag === "button" || roleOf(el) === "button" || roleOf(el) === "tab";
const isPositionControl = (el: El): boolean =>
  (isButtonLike(el) || (el.tag === "a" && /^#/.test(attr(el, "href") ?? ""))) && squash(visibleText(el)).length <= 3;

/** The largest group of alike siblings that `keep` accepts, at least two. */
function alike(siblings: El[], keep: (el: El) => boolean): El[] {
  const by = new Map<string, El[]>();
  for (const el of siblings) {
    if (!keep(el)) continue;
    const same = by.get(shapeOf(el));
    if (same) same.push(el);
    else by.set(shapeOf(el), [el]);
  }
  const [best] = [...by.values()].sort((a, b) => b.length - a.length);
  return best && best.length > 1 ? best : [];
}

/** The position buttons directly in `parent`, or one per `<li>` of it. */
const pagersIn = (parent: El): El[] =>
  alike(
    childrenOf(parent).flatMap((c) => (c.tag === "li" ? (childrenOf(c).length === 1 ? childrenOf(c) : []) : [c])),
    isPositionControl,
  );

const holdsContent = (el: El): boolean =>
  !isButtonLike(el) && (squash(visibleText(el)).length > 3 || el.tag === "img" || descendants(el).some((d) => d.tag === "img"));

/** A card, not a menu entry: three unnamed icons beside a menu of three links are no carousel. */
const isCard = (el: El): boolean =>
  !ancestors(el).some((a) => a.tag === "nav") &&
  [el, ...descendants(el)].some((d) => /^(?:h[1-6]|img|picture|video|article)$/.test(d.tag) || squash(visibleText(d)).length > 60);

/** The slides or cards of a region: the largest group of alike siblings holding content. */
function itemsIn(region: El, count?: number, apartFrom?: El): El[] {
  let best: El[] = [];
  for (const list of [region, ...descendants(region)]) {
    if (apartFrom && (list === apartFrom || ancestors(list).includes(apartFrom))) continue;
    const items = alike(childrenOf(list), holdsContent);
    if (count === undefined ? items.length > best.length : items.length === count) best = items;
    if (count !== undefined && best.length) break;
  }
  return best;
}

interface Found {
  el: El;
  kind: ComponentRegion["kind"];
  basis: ComponentRegion["basis"];
  pagers?: El[];
  items?: El[];
}

/** How far above its position buttons a carousel is looked for. */
const CLIMB = 4;

/** Past this many groups of small buttons, a region is a table of actions, not a carousel. It also
 *  bounds the work: without it, each row of a table reads the whole table again. */
const BUTTON_GROUPS_MAX = 8;

/** A carousel nobody declared: as many position buttons as there are alike cards beside them.
 *  `groups`: how many groups of small buttons each element holds. */
function undeclaredCarousel(parent: El, groups: ReadonlyMap<El, number>): Found | undefined {
  const pagers = pagersIn(parent);
  if (!pagers.length) return undefined;
  for (const el of ancestors(parent).slice(0, CLIMB)) {
    if (["body", "main", "html", "form", "dialog"].includes(el.tag) || (groups.get(el) ?? 0) > BUTTON_GROUPS_MAX) return undefined;
    const items = itemsIn(el, pagers.length, parent);
    if (items.length && items.every(isCard)) return { el, kind: "carousel", basis: "structure", pagers, items };
  }
  return undefined;
}

function find(doc: Doc): Found[] {
  const found: Found[] = [];
  const held = new Set<El>(); // what a carousel already covers
  const carousel = (f: Found): void => {
    if (held.has(f.el) || ancestors(f.el).some((a) => held.has(a))) return;
    held.add(f.el);
    found.push(f);
  };
  for (const el of doc.elements) {
    if (el.tag === "dialog" || ["dialog", "alertdialog"].includes(roleOf(el))) found.push({ el, kind: "dialog", basis: "declared" });
    else if (el.tag === "form" || roleOf(el) === "form") found.push({ el, kind: "form", basis: "declared" });
    else if (CAROUSEL.test(attr(el, "aria-roledescription") ?? "")) carousel({ el, kind: "carousel", basis: "declared" });
    else if ((attr(el, "class") ?? "").split(/\s+/).some((c) => CAROUSEL_CLASS.test(c)) && childrenOf(el).length)
      carousel({ el, kind: "carousel", basis: "class" });
  }
  const parents = new Set(doc.elements.filter(isPositionControl).flatMap((el) => (el.parent?.tag === "li" ? el.parent.parent : el.parent) ?? []));
  const groups = new Map<El, number>();
  for (const parent of parents) for (const a of ancestors(parent).slice(0, CLIMB)) groups.set(a, (groups.get(a) ?? 0) + 1);
  for (const parent of parents) {
    const hit = undeclaredCarousel(parent, groups);
    if (hit) carousel(hit);
  }
  return found;
}

/** The controls that tell a component from another one of the same class: the fields of a form, the
 *  commands of a carousel. Their number is left out, it follows the content. */
function controlsOf({ el, kind, items }: Found): string {
  const inItems = new Set((items ?? []).flatMap(descendants));
  const controls = descendants(el).filter((d) =>
    kind === "carousel" ? isButtonLike(d) && !inItems.has(d) : ["input", "select", "textarea", "button"].includes(d.tag),
  );
  const says = (c: El): string => [c.tag, classesOf(c) || idOf(c), kind === "carousel" ? "" : `${attr(c, "type") ?? ""}:${attr(c, "name") ?? ""}`].join("|");
  return [...new Set(controls.map(says))].sort().join(",");
}

/** A component's own name: what the author calls it, else its first heading. */
function labelOf(el: El, doc: Doc): string | undefined {
  const by = (attr(el, "aria-labelledby") ?? "").split(/\s+/).flatMap((id) => doc.byId.get(id) ?? []);
  const heading = descendants(el).find((d) => /^h[1-6]$/.test(d.tag));
  const label = squash(attr(el, "aria-label") ?? by.map((e) => wordsOf(e, doc)).join(" ")) || (el.tag === "form" || !heading ? "" : wordsOf(heading, doc));
  return label ? label.slice(0, 80) : undefined;
}

/** Items that hold several links to one address: a picture, a title and a « read more ». */
const repeatedLinks = (items: El[]): number =>
  items.filter((item) => {
    const to = [item, ...descendants(item)].flatMap((d) => (d.tag === "a" ? (attr(d, "href") ?? []) : [])).filter((h) => h && h !== "#");
    return new Set(to).size < to.length;
  }).length;

/** The components of one document, in document order. `address`: the page it is a state of. */
export function componentRegions(doc: Doc, address: string): ComponentRegion[] {
  if (doc.kind === "pdf") return [];
  return find(doc)
    .map((f): ComponentRegion => {
      const { el, kind, basis } = f;
      const classes = classesOf(el);
      // `form#form` is the id of every form of some sites: what it asks for tells them apart.
      const identity = classes ? `.${classes}|${controlsOf(f)}` : idOf(el) ? `#${idOf(el)}${kind === "carousel" ? "" : `|${controlsOf(f)}`}` : "";
      const items = kind === "carousel" ? (f.items ?? itemsIn(el)) : [];
      const pagers =
        kind === "carousel"
          ? (f.pagers ??
            descendants(el)
              .map(pagersIn)
              .sort((a, b) => b.length - a.length)[0] ??
            [])
          : [];
      const label = labelOf(el, doc);
      return {
        kind,
        // Nothing an author wrote names it: it is the component of this page, and of no other.
        key: `${kind}|${el.tag}${identity || `@${address}|${controlsOf(f)}`}`,
        locator: `${el.tag}${attr(el, "id") ? `#${attr(el, "id")}` : classes ? `.${classes.split(".")[0]}` : ""}`,
        ...(label ? { label } : {}),
        basis,
        start: el.start,
        end: el.end,
        line: el.line,
        endLine: lineColAt(doc.lineStarts, Math.max(el.start, el.end - 1)).line,
        ...(kind === "carousel" ? { facts: { items: items.length, pagers: pagers.length, repeatedLinks: repeatedLinks(items) } } : {}),
      };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
}
