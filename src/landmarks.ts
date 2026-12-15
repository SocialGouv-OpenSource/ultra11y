// DOCUMENT STRUCTURE TAGS AND CONTENT ZONES — two RGAA questions about the same few elements.
//
//   9.2.1   is about TAGS: <header>, <nav>, <footer>, and one single visible <main>. A
//           role="main" wrapper is not a second <main>, and role="main" alone is not one at all.
//   12.6.1  is about ZONES a user can reach or skip: each one needs ANY ONE of a landmark role,
//           a heading that names it, a button just before it that hides it, a skip link just
//           before it, or a quick access link to it. A missing landmark alone fails nothing, and
//           neither does the same landmark exposed twice.
//
// This module reads the facts; src/rules/navigation.ts and the harvest (adjudicate-subjects.ts)
// share them, so what the rules report and what the judge is shown cannot disagree.
import { type Doc, type El, ancestors, attr, descendants, elementsByTag, hasAttr, hasBoundAttr, hasDynamicSpread, visibleText } from "./parse/html.js";
import { isHiddenFromAT } from "./name.js";

export type LandmarkRole = "banner" | "navigation" | "main" | "contentinfo" | "search" | "complementary" | "region" | "form";
/** The zones RGAA 12.6 names: header, navigation, main content, footer and search engine. */
export type ZoneKind = "banner" | "navigation" | "main" | "contentinfo" | "search";
/** Is it shown in this state? A source file only says what its own markup hides. */
export type Shown = "yes" | "no" | "unknown";

const ROLES: ReadonlySet<string> = new Set(["banner", "navigation", "main", "contentinfo", "search", "complementary", "region", "form"]);
const ZONES: ReadonlySet<string> = new Set(["banner", "navigation", "main", "contentinfo", "search"]);
const SECTIONING_TAGS = new Set(["article", "aside", "main", "nav", "section"]);
const SECTIONING_ROLES = new Set(["article", "complementary", "main", "navigation", "region"]);
const squash = (s: string): string => s.replace(/\s+/g, " ").trim();

/** Where the browser recorded computed styles, they decide; elsewhere the markup can only prove
 *  that an element is hidden, never that it is shown. */
export function shownIn(doc: Doc): (el: El) => Shown {
  const styles = doc.signals?.styles;
  if (!styles) return (el) => (isHiddenFromAT(el) ? "no" : "unknown");
  const index = new Map(doc.elements.map((el, i) => [el, i]));
  const css = (el: El): Record<string, string> | undefined => styles.get(index.get(el) ?? -1)?.css;
  return (el) => {
    if ([el, ...ancestors(el)].some((n) => attr(n, "aria-hidden") === "true" || hasAttr(n, "inert") || css(n)?.display === "none")) return "no";
    const own = css(el);
    if (!own) return isHiddenFromAT(el) ? "no" : "unknown";
    return own.visibility === "hidden" || own.visibility === "collapse" ? "no" : "yes";
  };
}

/** The name that tells two landmarks of one role apart. `undefined`: none. A value only the
 *  runtime knows comes back as the expression the source carries. */
export function landmarkName(doc: Doc, el: El): string | undefined {
  const ids = (attr(el, "aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
  const referenced = squash(ids.map((id) => (doc.byId.has(id) ? visibleText(doc.byId.get(id)!) : "")).join(" "));
  const own = referenced || squash(attr(el, "aria-label") ?? "") || squash(attr(el, "title") ?? "");
  if (own) return own;
  if (hasBoundAttr(el, "aria-label") && !hasAttr(el, "aria-label")) return "(bound at runtime)";
  if (hasBoundAttr(el, "aria-labelledby") && !hasAttr(el, "aria-labelledby")) return "(bound at runtime)";
  // A component may render the id elsewhere, and a spread may bring the name.
  if ((ids.length && doc.kind !== "html") || hasDynamicSpread(el)) return "(not decidable from the source)";
  return undefined;
}

/** The landmark role the element exposes, explicit or implicit (HTML-AAM). */
export function landmarkRole(doc: Doc, el: El): LandmarkRole | undefined {
  const explicit = squash(attr(el, "role") ?? "")
    .toLowerCase()
    .split(" ")[0];
  if (explicit) {
    if (!ROLES.has(explicit)) return undefined;
    // `region` and `form` are landmarks only once named.
    return (explicit === "region" || explicit === "form") && landmarkName(doc, el) === undefined ? undefined : (explicit as LandmarkRole);
  }
  switch (el.tag) {
    case "main":
    case "search":
      return el.tag;
    case "nav":
      return "navigation";
    case "aside":
      return "complementary";
    case "form":
      return landmarkName(doc, el) === undefined ? undefined : "form";
    case "section":
      return landmarkName(doc, el) === undefined ? undefined : "region";
    case "header":
    case "footer":
      // The header of an article or of a section is not the page's.
      if (ancestors(el).some((a) => SECTIONING_TAGS.has(a.tag) || SECTIONING_ROLES.has(attr(a, "role") ?? ""))) return undefined;
      return el.tag === "header" ? "banner" : "contentinfo";
    default:
      return undefined;
  }
}

const CONTROLS = new Set(["a", "button", "input", "select", "textarea"]);
const controlsIn = (el: El): number => descendants(el).filter((d) => CONTROLS.has(d.tag)).length;

/** A wrapper around the very same zone: <div role="main"><main>…</main></div>. A landmark that
 *  holds anything more than the inner one is a zone of its own. */
function wraps(outer: El, inner: El): boolean {
  return ancestors(inner).includes(outer) && visibleText(outer) === visibleText(inner) && controlsIn(outer) === controlsIn(inner);
}

/** The <main> TAGS of 9.2.1 this state does not hide. */
export function shownMainTags(doc: Doc, shown = shownIn(doc)): { el: El; shown: Shown }[] {
  return elementsByTag(doc, "main")
    .map((el) => ({ el, shown: shown(el) }))
    .filter((m) => m.shown !== "no");
}

/** The exposed landmarks of one role, a wrapper and what it wraps counted as one zone. */
export function landmarkZones(doc: Doc, role: LandmarkRole, shown = shownIn(doc)): { el: El; wrappers: El[] }[] {
  const all = doc.elements.filter((e) => landmarkRole(doc, e) === role && shown(e) !== "no");
  const wrappersOf = new Map(all.map((el) => [el, all.filter((outer) => outer !== el && wraps(outer, el))]));
  const wrappers = new Set([...wrappersOf.values()].flat());
  return all.filter((el) => !wrappers.has(el)).map((el) => ({ el, wrappers: wrappersOf.get(el)! }));
}

export interface RedundantLandmark {
  role: "main" | "search";
  el: El;
  twin: El;
  how: "nested" | "repeated";
}

/** The `main` and `search` landmarks exposed more than once with nothing to tell them apart.
 *  Navigations are legitimately several: their own rule asks for a name. Two <main> TAGS are
 *  9.2.1's defect and are left to it, so one fact is never reported twice. */
export function redundantLandmarks(doc: Doc): RedundantLandmark[] {
  const shown = shownIn(doc);
  const out: RedundantLandmark[] = [];
  for (const role of ["main", "search"] as const) {
    if (role === "main" && shownMainTags(doc, shown).length > 1) continue;
    const zones = landmarkZones(doc, role, shown);
    for (const z of zones) for (const el of z.wrappers) out.push({ role, el, twin: z.el, how: "nested" });
    const nameOf = (z: { el: El; wrappers: El[] }): string => [z.el, ...z.wrappers].map((e) => landmarkName(doc, e)).find((n) => n !== undefined) ?? "";
    zones.forEach((z, i) => {
      const twin = zones.slice(0, i).find((o) => role === "main" || nameOf(o).toLowerCase() === nameOf(z).toLowerCase());
      if (twin) out.push({ role, el: z.el, twin: twin.el, how: "repeated" });
    });
  }
  return out;
}

// ---- the inventory of 12.6.1 ---------------------------------------------------------------

export interface ContentZone {
  el: El;
  kind: ZoneKind;
  /** Is the landmark there, or only the zone? */
  landmark: boolean;
  shown: Shown;
  name?: string;
  /** The same landmark around it, or the one it wraps. */
  twins: El[];
  heading?: El;
  /** A button, with nothing but markup between it and the zone. */
  button?: { el: El; controls: boolean };
  /** An in-page link just before the zone that leads past it. */
  skipLink?: El;
  /** The in-page links that lead to the zone. */
  accessLinks: El[];
}

/** The same vocabulary 12.5's harvest looks for a search engine with, plus the usual field names. */
const SEARCH = /search|recherch/i;
const isSearchField = (e: El): boolean =>
  (e.tag === "input" || attr(e, "role") === "searchbox") &&
  !["hidden", "submit", "button", "image", "reset", "checkbox", "radio"].includes((attr(e, "type") ?? "").toLowerCase()) &&
  (attr(e, "type")?.toLowerCase() === "search" ||
    attr(e, "role") === "searchbox" ||
    attr(e, "name") === "q" ||
    SEARCH.test(["name", "id", "class", "placeholder", "aria-label", "title"].map((a) => attr(e, a) ?? "").join(" ")));

/** The outermost element that is about this search alone: its form, or a container named after the
 *  search that holds hardly more (a button to open it, another to close it). */
function searchZoneOf(field: El): El {
  const up = ancestors(field).filter((a) => a.tag !== "body" && a.tag !== "html");
  const form = up.find((a) => a.tag === "form");
  const most = (form ? controlsIn(form) : 1) + 2;
  const named = up.filter((a) => SEARCH.test(`${attr(a, "id") ?? ""} ${attr(a, "class") ?? ""}`) && controlsIn(a) <= most);
  return named.at(-1) ?? form ?? field.parent ?? field;
}

const isButton = (e: El): boolean =>
  e.tag === "button" ||
  e.tag === "summary" ||
  attr(e, "role") === "button" ||
  (e.tag === "input" && ["button", "submit", "image", "reset"].includes((attr(e, "type") ?? "").toLowerCase()));
const isStop = (e: El): boolean =>
  isButton(e) || (e.tag === "a" && hasAttr(e, "href")) || (CONTROLS.has(e.tag) && e.tag !== "a" && attr(e, "type") !== "hidden");
const isHeading = (e: El): boolean => (/^h[1-6]$/.test(e.tag) ? !attr(e, "role") || attr(e, "role") === "heading" : attr(e, "role") === "heading");

/** Does it submit or reset its form? That is what a <button> with no type does in one. */
function sends(button: El): boolean {
  const type = (attr(button, "type") ?? "").toLowerCase();
  if (button.tag === "input") return type !== "button";
  return button.tag === "button" && type !== "button" && ancestors(button).some((a) => a.tag === "form");
}

function inPageTarget(doc: Doc, link: El): El | undefined {
  const href = squash(attr(link, "href") ?? "");
  if (link.tag !== "a" || !href.startsWith("#") || href === "#") return undefined;
  let id = href.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    /* keep raw */
  }
  return doc.byId.get(id) ?? doc.elements.find((e) => e.tag === "a" && attr(e, "name") === id);
}

const within = (el: El, box: El): boolean => el === box || ancestors(el).includes(box);

/** Every zone 12.6 names that this document shows or hides, with what 12.6.1 accepts for it.
 *  These are facts about the markup: whether the heading says what the zone is, whether the
 *  button really hides it and whether the link is visible on focus stay the judge's questions. */
export function contentZones(doc: Doc): ContentZone[] {
  const shown = shownIn(doc);
  const zones: ContentZone[] = [];
  for (const el of doc.elements) {
    const role = landmarkRole(doc, el);
    if (role && ZONES.has(role)) zones.push({ el, kind: role as ZoneKind, landmark: true, shown: shown(el), twins: [], accessLinks: [] });
  }
  const searches = new Set<El>();
  for (const field of doc.elements.filter(isSearchField)) {
    if (zones.some((z) => z.kind === "search" && z.landmark && within(field, z.el))) continue;
    searches.add(searchZoneOf(field));
  }
  for (const el of searches) {
    // A named container around a landmark is that landmark's zone, already listed.
    if (zones.some((z) => z.kind === "search" && z.landmark && within(z.el, el))) continue;
    zones.push({ el, kind: "search", landmark: false, shown: shown(el), twins: [], accessLinks: [] });
  }
  zones.sort((a, b) => a.el.start - b.el.start);
  if (!zones.length) return zones;

  const stops = doc.elements.filter((e) => isStop(e) && shown(e) !== "no");
  const headings = doc.elements.filter((e) => isHeading(e) && shown(e) !== "no" && (visibleText(e) || descendants(e).some((d) => attr(d, "alt"))));
  const links = stops.flatMap((el) => {
    const target = inPageTarget(doc, el);
    return target ? [{ el, target }] : [];
  });
  const texts = doc.elements.filter((e) => !["script", "style"].includes(e.tag) && e.children.some((c) => c.type === "text" && c.data.trim() !== ""));

  for (const z of zones) {
    const name = landmarkName(doc, z.el);
    if (name !== undefined) z.name = name;
    z.twins = zones.filter((o) => o !== z && o.landmark && z.landmark && o.kind === z.kind && (wraps(o.el, z.el) || wraps(z.el, o.el))).map((o) => o.el);
    const same = new Set([z.el, ...z.twins]);
    // A heading belongs to the innermost zone around it: the page's h1 does not name its header.
    const owner = (h: El): El | undefined => [h, ...ancestors(h)].find((a) => zones.some((o) => o.el === a));
    z.heading = headings.find((h) => {
      const o = owner(h);
      return o !== undefined && same.has(o);
    });
    const first = [...same].reduce((a, b) => (b.start < a.start ? b : a));
    const before = stops.filter((s) => s.end <= first.start).at(-1);
    if (before && !texts.some((e) => e.start >= before.end && e.end <= first.start && shown(e) !== "no")) {
      const controlled = (attr(before, "aria-controls") ?? "").split(/\s+/).map((id) => doc.byId.get(id));
      const controls = controlled.some((c) => c !== undefined && (within(c, z.el) || within(z.el, c)));
      // The last button of another zone, or the one that sends the form above, hides nothing here.
      const home = owner(before);
      if (isButton(before) && (controls || (!sends(before) && (!home || within(z.el, home))))) z.button = { el: before, controls };
      const target = inPageTarget(doc, before);
      if (target && target.start >= first.end) z.skipLink = before;
    }
    z.accessLinks = links.filter((l) => [...same].some((e) => within(l.target, e)) && !within(l.el, z.el)).map((l) => l.el);
  }
  return zones;
}
