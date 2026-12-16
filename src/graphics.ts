// INTERACTIVE GRAPHICS (#254): which drawings of a page are consulted, what can be done in them, what
// stands beside them, and what a journey saw when it tried.
//
// Glossary, « média non temporel »: « Contenu qui ne se déroule pas dans le temps, consultable via un
// plugin (…) ou via les éléments svg et canvas ». An SVG is not one by its tag. Three uses:
//
//   decorative   hidden from assistive technology, nothing to operate: no subject at all
//   static       an image that informs and does nothing: theme 1 judges its alternative
//   interactive  points, commands, tooltips, a zoom: 4.8, 4.12 and 4.13 are about it
//
// and `unknown` where no script was read: nothing says then that a drawing does nothing.
//
// MEASURED: the listeners, what Tab can reach, what the markup exposes, the links and tables beside it,
// what an action displayed. SUPPOSED: that a table found beside it is its alternative: the figures they
// share are counted, and whether it says the same thing is for whoever judges.
// NEVER CLAIMED: that a screen reader renders a point. An accessibility tree is not a test of one.
import { type Doc, type El, ancestors, attr, descendants, getById } from "./parse/html.js";
import { isOperated } from "./context-change.js";
import { exposureOf, isCapture, wordsOf } from "./exposure.js";
import type { ContextObservation } from "./types.js";

export interface Medium {
  el: El;
  container?: El;
  name: string;
}

export interface Alternative {
  /** The link or button that leads to it; absent for a table that stands there by itself. */
  via?: El;
  /** `beside`: the element right before or right after, as the glossary asks; `near`: one further. */
  where: "beside" | "near" | "described" | "elsewhere";
  target?: El;
  /** The address of the page it is on. */
  page?: string;
  /** The figures of the graphic it holds, out of those the markup of the graphic gives. */
  figures?: { held: number; of: number };
}

export interface Graphic extends Medium {
  use: "interactive" | "static" | "unknown";
  /** What shows that something can be done in it. */
  signs: string[];
  /** The parts of it that can be acted on, the outermost of each. */
  points: El[];
  /** The other links, buttons and fields beside it: a legend, a filter, a zoom. */
  commands: El[];
  alternatives: Alternative[];
  figures: string[];
}

// ---- charts and maps that another page draws -----------------------------------------------------

/** Services whose pages are charts or maps. A plain list: one more line is all a new one takes. */
export const GRAPHIC_HOSTS = [
  "datawrapper.dwcdn.net",
  "flo.uri.sh",
  "public.flourish.studio",
  "infogram.com",
  "public.tableau.com",
  "app.powerbi.com",
  "lookerstudio.google.com",
  "datastudio.google.com",
  "chart-studio.plotly.com",
  "cloud.highcharts.com",
  "observablehq.com",
  "google.com/maps",
  "maps.google.",
  "openstreetmap.org",
  "umap.openstreetmap.fr",
  "mapbox.com",
  "arcgis.com",
  "carto.com",
  "macarte.ign.fr",
  "/pubchart",
];
/** « Carte » is a map, and a payment card: what follows says which. */
const GRAPHIC_NAME =
  /(?<!charte )\bgraphi(?:que|c)s?\b|\bdiagramme|\bhistogramme|\bcamembert|\bcourbes?\b|\bdata ?vi[sz]|\bvisualisation|\btableau de bord|\bcharts?\b|\bgraphs?\b|\bdashboard|(?<!site )\bmaps?\b|\bcartographie|\bplan d['’]accès|\bcarte (?!bancaire|bleue|de (?:crédit|débit|paiement|fidélité|visite|vœux|identité))/i;

/** Is this frame a chart or a map, by the name it has or the service it comes from? */
export function isEmbeddedGraphic(e: El): boolean {
  if (e.tag !== "iframe") return false;
  const src = (attr(e, "src") ?? attr(e, "data-src") ?? "").toLowerCase();
  const named = [attr(e, "title"), attr(e, "aria-label"), attr(e, "name")].join(" ");
  return GRAPHIC_HOSTS.some((h) => src.replace(/^(?:https?:)?\/\//, "").includes(h)) || GRAPHIC_NAME.test(`${named} `);
}

// ---- what can be done in one ---------------------------------------------------------------------

/** Marks that charting and mapping libraries leave on what they draw. */
const LIBRARY = /recharts|highcharts|echarts|apexcharts|plotly|leaflet|mapboxgl|maplibre|ol-viewport|amcharts|chartjs|nvd3|bb-chart|c3-chart/i;
const POINTER = /^(?:click|dblclick|contextmenu|mouse\w*|pointer\w*|touch\w*|wheel)$/;
const KEY = /^key\w+$/;
const OPERABLE = new Set(["button", "link", "option", "menuitem", "checkbox", "radio", "switch", "slider", "tab", "treeitem", "gridcell"]);
const roleOf = (e: El): string => (attr(e, "role") ?? "").trim().toLowerCase().split(/\s+/)[0] ?? "";

/** The pointer and key events each element answers, recorded by the browser or written in the markup. */
function heardBy(d: Doc): Map<El, string[]> {
  const out = new Map<El, string[]>();
  const add = (e: El | undefined, events: string[]): void => {
    const own = events.filter((x) => POINTER.test(x) || KEY.test(x));
    if (e && own.length) out.set(e, [...new Set([...(out.get(e) ?? []), ...own])]);
  };
  for (const l of d.signals?.scripts?.listeners ?? []) if (d.elements[l.i]?.tag === l.tag) add(d.elements[l.i], l.events);
  for (const e of d.elements)
    add(
      e,
      Object.keys(e.attribs)
        .filter((a) => /^on[a-z]+$/i.test(a))
        .map((a) => a.slice(2).toLowerCase()),
    );
  return out;
}
const heardOf = new WeakMap<Doc, Map<El, string[]>>();
const heard = (d: Doc): Map<El, string[]> => {
  if (!heardOf.has(d)) heardOf.set(d, heardBy(d));
  return heardOf.get(d)!;
};

const canFocus = (e: El): boolean => {
  const t = attr(e, "tabindex");
  if (t !== undefined) return Number(t) >= 0;
  return (e.tag === "a" && (attr(e, "href") !== undefined || attr(e, "xlink:href") !== undefined)) || /^(?:button|input|select|textarea|summary)$/.test(e.tag);
};
const elementsIn = (e: El | null | undefined): El[] => (e?.children ?? []).filter((c): c is El => c.type === "element");
const said = (d: Doc, e: El, n = 80): string => wordsOf(e, d).slice(0, n);
const isCommand = (e: El): boolean =>
  (e.tag === "a" && attr(e, "href") !== undefined) || e.tag === "button" || e.tag === "summary" || ["button", "link"].includes(roleOf(e));

/** The figures a drawing gives in its markup: its points' names and data first, its texts otherwise. */
function figuresOf(d: Doc, points: readonly El[], el: El): string[] {
  const numbers = (s: string): string[] =>
    (s.replace(/(\d)[\s  ](?=\d{3}\b)/g, "$1").match(/(?<![\p{L}\d])\d+(?:[.,]\d+)?/gu) ?? []).map((n) => n.replace(",", "."));
  const data = points.flatMap((p) => {
    const values = Object.entries(p.attribs).flatMap(([k, v]) => (/^data-(?!u11y|index|id|key|testid)/.test(k) ? numbers(String(v)) : []));
    return values.length ? values : numbers(`${attr(p, "aria-label") ?? ""} ${said(d, p, 200)}`);
  });
  return [...new Set(data.length ? data : descendants(el).flatMap((e) => (["text", "title", "desc"].includes(e.tag) ? numbers(said(d, e, 200)) : [])))].slice(
    0,
    60,
  );
}
/** Every figure a table or a passage gives. Each drawing of a page is held against the same ones: they
 *  are read once, and so is the list of tables below. */
const readIn = new WeakMap<El, Set<string>>();
const figuresIn = (d: Doc, target: El): Set<string> => {
  let there = readIn.get(target);
  if (!there) {
    there = new Set(figuresOf(d, [target], target));
    for (const e of descendants(target)) if (["td", "th", "li", "dd", "p"].includes(e.tag)) for (const n of figuresOf(d, [e], e)) there.add(n);
    readIn.set(target, there);
  }
  return there;
};
const tablesOf = new WeakMap<Doc, El[]>();
const tables = (d: Doc): El[] => {
  if (!tablesOf.has(d))
    tablesOf.set(
      d,
      d.elements.filter((e) => e.tag === "table"),
    );
  return tablesOf.get(d)!;
};
const holds = (d: Doc, target: El, figures: readonly string[]): { held: number; of: number } | undefined => {
  if (!figures.length) return undefined;
  const there = figuresIn(d, target);
  return { held: figures.filter((f) => there.has(f)).length, of: figures.length };
};

/** The links, buttons and tables around a drawing, the closest first. */
function around(d: Doc, root: El, figures: readonly string[]): { commands: El[]; alternatives: Alternative[] } {
  // Alone in its wrapper, what stands beside it stands beside the wrapper.
  let top = root;
  for (let i = 0; i < 3 && top.parent && !/^(?:body|main|section|article|form)$/.test(top.parent.tag) && elementsIn(top.parent).length === 1; i++)
    top = top.parent;
  // What says the value just chosen, right under the drawing, does not push its link away.
  const siblings = elementsIn(top.parent).filter((e) => e === top || (attr(e, "aria-live") === undefined && !["status", "alert"].includes(roleOf(e))));
  const at = siblings.indexOf(top);
  const close = [at + 1, at - 1, at + 2, at - 2].flatMap((i) =>
    siblings[i] ? [{ e: siblings[i]!, where: Math.abs(i - at) === 1 ? ("beside" as const) : ("near" as const) }] : [],
  );
  if (root.tag === "figure")
    close.unshift(
      ...elementsIn(root)
        .filter((e) => e.tag === "figcaption" || isCommand(e) || e.tag === "table" || e.tag === "details")
        .map((e) => ({ e, where: "beside" as const })),
    );
  const commands: El[] = [];
  const alternatives: Alternative[] = [];
  const given = (target: El | undefined, more: Omit<Alternative, "target" | "figures">): void => {
    if (target && alternatives.some((a) => a.target === target)) return;
    const share = target ? holds(d, target, figures) : undefined;
    alternatives.push({ ...more, ...(target ? { target } : {}), ...(share ? { figures: share } : {}) });
  };
  for (const { e, where } of close) {
    const inner = [e, ...descendants(e)];
    for (const c of inner.filter(isCommand).slice(0, 8)) {
      const href = attr(c, "href") ?? "";
      const id = href.startsWith("#") ? href.slice(1) : (attr(c, "aria-controls") ?? "").trim().split(/\s+/)[0];
      const target = c.tag === "summary" ? (c.parent ?? undefined) : id ? getById(d, id) : undefined;
      if (target) given(target, { via: c, where });
      else if (href && !href.startsWith("#") && !/^(?:javascript|mailto|tel):/i.test(href)) given(undefined, { via: c, where, page: href.slice(0, 120) });
      else commands.push(c);
    }
    for (const f of inner.filter((x) => /^(?:input|select|textarea)$/.test(x.tag)).slice(0, 8)) commands.push(f);
    for (const t of inner.filter((x) => x.tag === "table").slice(0, 2)) given(t, { where });
  }
  const ids = `${attr(root, "aria-describedby") ?? ""} ${attr(root, "aria-details") ?? ""}`.split(/\s+/).filter(Boolean);
  for (const id of ids) {
    const target = getById(d, id);
    if (target) given(target, { where: "described" });
  }
  // A table further on that gives the same figures, which nothing beside the drawing leads to.
  for (const t of tables(d)) {
    const share = holds(d, t, figures);
    if (share && share.held * 2 >= share.of && share.held > 1) given(t, { where: "elsewhere" });
  }
  return { commands: [...new Set(commands)].slice(0, 12), alternatives: alternatives.filter((a) => a.target !== root).slice(0, 5) };
}

/** Everything the markup and the recorded listeners say of one drawing. */
export function examine(d: Doc, m: Medium): Graphic {
  const root = m.container ?? m.el;
  const ears = heard(d);
  const inner = descendants(m.el);
  const acts = (e: El): boolean => canFocus(e) || OPERABLE.has(roleOf(e)) || ears.has(e);
  const operable = inner.filter(acts);
  const points = operable.filter((e) => !ancestors(e).some((a) => a !== m.el && operable.includes(a)));
  const tips = inner.filter((e) => e.tag === "title" && e.parent !== m.el).length;
  const holders = [m.el, ...(m.container ? [m.container] : []), ...ancestors(root).slice(0, 2)].filter(
    (e) => !/^(?:body|html|main|form|section|article)$/.test(e.tag),
  );
  const listening = holders.filter((e) => ears.has(e));
  const marks = [m.el, ...(m.container ? [m.container] : []), ...ancestors(m.el).slice(0, 4)]
    .map((e) => `${attr(e, "class") ?? ""} ${Object.keys(e.attribs).join(" ")}`)
    .join(" ");
  const signs = [
    ...(points.length ? [`${points.length} part(s) that can be acted on`] : []),
    ...listening.map((e) => `<${e.tag}> answers ${ears.get(e)!.join(", ")}`),
    ...(tips ? [`${tips} tooltip(s) (<title>)`] : []),
    ...(LIBRARY.test(marks) ? [`drawn by a charting or mapping library (${LIBRARY.exec(marks)![0]})`] : []),
    ...(m.el.tag === "iframe" ? ["a chart or a map drawn by another page, whose content is NOT in this capture"] : []),
  ];
  const scripts = d.signals?.scripts;
  // Silence proves something only where every listener was read, and none sits higher up: a framework
  // answers for what it drew from the root of the page.
  const read =
    scripts?.collected === "cdp" &&
    !scripts.truncated &&
    !scripts.invalid &&
    !scripts.delegated?.some((x) => x.events.some((e) => POINTER.test(e))) &&
    !ancestors(root).some((e) => ears.get(e)?.some((x) => POINTER.test(x)));
  const plugin = m.el.tag === "object" || m.el.tag === "embed";
  const use = signs.length || /^[A-Z]/.test(m.el.tag) ? "interactive" : read && !plugin ? "static" : "unknown";
  const figures = figuresOf(d, points, m.el);
  return { ...m, use, signs, points, ...around(d, root, figures), figures };
}

// ---- what was tried ------------------------------------------------------------------------------

type Names = (el: El, selector: string) => boolean;
/** What leads to an alternative, and what operating it did. */
export interface Followed {
  via: El;
  did: ContextObservation;
}
/** What the captures of the page and of the others say of an alternative. */
export interface Witness {
  /** Some state of the page shows this element. */
  shown: (target: El) => boolean;
  /** The page this link names, or the one that following it led to, is among the captures. */
  captured: (via: El, followed: readonly ContextObservation[]) => boolean;
}
const within = (root: El, e: El): boolean => e === root || ancestors(e).includes(root);

/** The actions of a journey on a drawing (`in`), on what stands beside it (`beside`), and the ones that
 *  followed what leads to an alternative (`opened`). The selector is read against this document:
 *  another state of the same page has the same elements. */
export function triedOn(
  d: Doc,
  g: Graphic,
  contexts: readonly ContextObservation[],
  isNamed: Names,
): { in: ContextObservation[]; beside: ContextObservation[]; opened: Followed[] } {
  const root = g.container ?? g.el;
  const leads = new Set(g.alternatives.flatMap((a) => (a.via ? [a.via] : [])));
  const beside = new Set([...g.commands, ...leads]);
  const out = { in: [] as ContextObservation[], beside: [] as ContextObservation[], opened: [] as Followed[] };
  for (const o of contexts) {
    const el = d.elements.find((e) => isNamed(e, o.selector));
    if (!el) continue;
    if (within(root, el) && !beside.has(el)) out.in.push(o);
    else if (beside.has(el)) out.beside.push(o);
    if (leads.has(el) && isOperated(o)) out.opened.push({ via: el, did: o });
  }
  return out;
}

/** Which of the three criteria still have nothing observed to stand on. 4.8 is about the alternative:
 *  a captured state shows it, what leads to it having been followed, or its page is one of those
 *  captured. OPERATING WHAT LEADS TO IT PROVES NOTHING BY ITSELF: the button may do nothing. Operating
 *  the drawing says nothing of it either, and answers only where no alternative was found beside it.
 *  4.12 and 4.13 are about the functions: one of the drawing, or of the commands beside it when the
 *  drawing has no part a user could be followed on. */
export function unexplored(g: Graphic, tried: ReturnType<typeof triedOn>, witness: Partial<Witness> = {}): { alternative: boolean; functions: boolean } {
  if (g.use !== "interactive") return { alternative: false, functions: false };
  const acted = tried.in.some(isOperated);
  const next = tried.beside.some(isOperated);
  // A description is given with the drawing, whether or not it is displayed.
  const describing = new Set((attr(g.container ?? g.el, "aria-describedby") ?? "").split(/\s+/));
  const isSeen = ({ via, target, where }: Alternative): boolean => {
    const followed = tried.opened.filter((x) => x.via === via).map((x) => x.did);
    if (!target) return !!via && witness.captured?.(via, followed) === true;
    if (where === "described" && describing.has(attr(target, "id") ?? "")) return true;
    return (!via || followed.length > 0) && witness.shown?.(target) === true;
  };
  const beside = g.alternatives.filter((a) => a.where !== "elsewhere");
  const seen = beside.length ? beside.some(isSeen) : acted || next;
  return { alternative: !seen, functions: !(acted || (!g.points.length && next)) };
}

// ---- in words ------------------------------------------------------------------------------------

/** What an action on it displayed. */
export const shownBy = (o: ContextObservation): string => {
  const texts = [...(o.messages ?? []).map((m) => m.text), ...(o.reveals ?? [])].slice(0, 3);
  return texts.length
    ? texts.map((t) => `"${t.slice(0, 80)}"`).join(", ")
    : o.dialog
      ? `${o.dialog} opens`
      : o.content
        ? `text changed in ${o.content}`
        : "nothing seen to change";
};
const how = (o: ContextObservation): string => (o.action === "hover" ? "pointer over it" : o.action === "focus" ? "focus taken" : `${o.with ?? "action"}`);
export const observed = (list: readonly ContextObservation[]): string =>
  [...new Set(list.map((o) => `${how(o)} (journey "${o.journey}", ${o.step}) → ${shownBy(o)}`))].slice(0, 4).join("; ");

/** One part of a drawing, for 4.12: reached and activated, with what, and what was seen. */
export function describePoint(d: Doc, e: El, tried: readonly ContextObservation[], isNamed: Names): string {
  const events = heard(d).get(e) ?? [];
  const native = e.tag === "button" || (e.tag === "a" && attr(e, "href") !== undefined);
  const keys = events.filter((x) => KEY.test(x));
  const points = events.filter((x) => POINTER.test(x));
  const own = tried.filter((o) => [e, ...descendants(e)].some((x) => isNamed(x, o.selector)));
  return [
    `keyboard reaches it (4.12.1)? ${canFocus(e) ? "yes" : "NO, nothing puts it in the Tab order"}`,
    `keyboard activates it (4.12.2)? ${native ? "yes, natively" : keys.length ? `listens to ${keys.join(", ")}` : "NO key listener"}`,
    `pointer: ${points.length ? points.join(", ") : native ? "native" : "no listener"}`,
    own.length ? `OBSERVED ${observed(own)}` : "NEVER tried",
  ].join("; ");
}

/** One part of a drawing, for 4.13: what it exposes, and whether its state follows an action. */
export function describeExposure(d: Doc, e: El, name: string): string {
  const states = Object.entries(e.attribs).filter(([k]) => /^aria-(?:pressed|selected|checked|expanded|current|value\w+|disabled)$/.test(k));
  const changed = (d.signals?.scripts?.ariaMutations ?? []).filter((m) => d.elements[m.i] === e).map((m) => m.attr);
  return `name="${name.slice(0, 80)}"${name ? "" : " (NONE)"}, role="${roleOf(e) || (/^(?:a|button|input|select)$/.test(e.tag) ? `native ${e.tag}` : "")}"${roleOf(e) || /^(?:a|button|input|select)$/.test(e.tag) ? "" : " (NONE)"}, state ${states.length ? states.map(([k, v]) => `${k}="${v}"`).join(" ") : "none exposed"}${changed.length ? `, changed by a script: ${[...new Set(changed)].join(", ")}` : ""}`;
}

/** The alternatives found, each with what leads to it, whether it is displayed, and what it holds. */
export function describeAlternatives(d: Doc, g: Graphic): string {
  if (!g.alternatives.length) return "NO link, button or table beside it, nothing that shares its figures: no alternative found";
  return g.alternatives
    .map((a) => {
      const lead = a.via ? `${a.via.tag === "a" ? "link" : "button"} "${said(d, a.via, 60) || (attr(a.via, "aria-label") ?? "")}"` : "";
      const place = {
        beside: "right beside it",
        near: "near it, NOT right beside",
        described: "tied by aria-describedby or aria-details",
        elsewhere: "elsewhere on the page, with NOTHING beside the graphic that leads to it",
      }[a.where];
      const t = a.target;
      if (!t) return `${lead} ${place} → another page (${a.page}): open it to judge whether it is accessible and says the same`;
      const is = isCapture(d) ? exposureOf(t, d) : undefined;
      const cells =
        t.tag === "table"
          ? `, ${descendants(t).filter((x) => x.tag === "tr").length} row(s), ${descendants(t).filter((x) => x.tag === "th").length} header cell(s)`
          : "";
      const state =
        is && (is.visual === "no" || is.at === "no") ? `, ${is.visual === "no" ? "NOT DISPLAYED" : "hidden from assistive technology"} in this state` : "";
      const share = a.figures ? `, holds ${a.figures.held} of the ${a.figures.of} figures the graphic's markup gives` : "";
      return `${lead ? `${lead} ${place} → ` : `${place}: `}<${t.tag}> "${said(d, descendants(t).find((x) => x.tag === "caption") ?? t, 60)}"${cells}${state}${share}`;
    })
    .join("; ");
}
