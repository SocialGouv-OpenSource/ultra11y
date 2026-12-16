// WHERE EACH ACTION OF A JOURNEY WAS DONE: the page it was seen on (src/same-page.ts), which is not always
// the one its capture holds. Two pages may well carry the same component under the same id: what one was
// asked says nothing of the other. One answer, for what is left to try (src/collection.ts), what whoever
// judges reads (src/adjudicate-subjects.ts) and what the annex lists (src/report.ts).
import { differByFragment, sessionsAgree } from "./page-ids.js";
import { type Doc, textContent } from "./parse/html.js";
import { type PageFace, pageAddress, sameFace } from "./same-page.js";
import type { ContextObservation } from "./types.js";

/** A page at one moment of a journey, or a capture of one, which may be of none. */
export interface Place {
  url: string;
  title?: string;
  journey?: string;
  /** See `documentAt`. */
  document?: number;
  /** Signed in or not: the same address in another session is another page. */
  auth?: boolean;
  /** What it calls itself, when it is at hand. */
  face?: () => PageFace | undefined;
}

export interface ActedPages {
  /** Which document of the journey was there once a step was done: another one is another page. */
  documentAt(journey: string, step: number): number;
  placesOf(o: ContextObservation): (Place & { title: string })[];
  /** Are these two of one page? Their addresses say so, or the only page one of them can be of; else, in
   *  one same document, what the page calls itself. */
  isAt(a: Place, b: Place): boolean;
}

/** `gotos`: the steps that opened an address, as `journey#step`. `urls`: every address known. `faceOf`:
 *  what the page of a place calls itself, when it carries no face of its own. */
export function actedPages(
  acts: readonly ContextObservation[],
  known: { gotos: Iterable<string>; urls: readonly (string | undefined)[]; faceOf: (p: Place) => PageFace | undefined },
): ActedPages {
  const arrivals = new Map(acts.filter((o) => o.loaded).map((o) => [`${o.journey}#${o.step}`, o]));
  const loading = new Set([...arrivals.keys(), ...known.gotos]);
  const documentAt = (journey: string, step: number): number => {
    let n = 0;
    for (let s = 0; s <= step; s++) if (loading.has(`${journey}#${s}`)) n++;
    return n;
  };
  /** The route one of two addresses leaves unsaid, where a single one is known under it. */
  const oneRoute = (a: string, b: string): boolean =>
    differByFragment(a, b) && new Set([a, b, ...known.urls.map((u) => u ?? "")].filter((u) => differByFragment(u, a.split("#")[0])).map(pageAddress)).size <= 2;
  return {
    documentAt,
    placesOf(o) {
      const came = arrivals.get(`${o.journey}#${o.step}`);
      const document = documentAt(o.journey, o.step);
      const after = !came || o.before.url === came.after.url;
      const here = { url: o.before.url, title: o.before.title, journey: o.journey, document: after ? document : document - 1 };
      // What a server answers to a form is about the form that was sent as well.
      return came && after && o !== came && o.form && o.selector === came.selector
        ? [here, { url: came.before.url, title: came.before.title, journey: o.journey, document: document - 1 }]
        : [here];
    },
    isAt(a, b) {
      if (!a.url || !b.url || !sessionsAgree(a.auth, b.auth)) return false;
      const [one, other] = [pageAddress(a.url), pageAddress(b.url)];
      if (one === other || oneRoute(one, other)) return true;
      if (a.journey === undefined || a.journey !== b.journey || a.document !== b.document) return false;
      const was = (a.face ?? (() => known.faceOf(a)))();
      const now = was && (b.face ?? (() => known.faceOf(b)))();
      return !!now && sameFace(was, now);
    },
  };
}

/** What the page of a capture calls itself. */
export function faceOfDoc(doc: Doc, url: string): PageFace {
  const said = (tag: string): string[] => doc.elements.filter((e) => e.tag === tag).map(textContent);
  return { url, title: said("title")[0] ?? "", headings: said("h1") };
}

/** The same out of the captures alone, and where each of them stands. */
export function actedOn(docs: readonly Doc[]): { pages: ActedPages; of: (d: Doc) => Place } {
  const urlOf = (d: Doc): string => d.signals?.url ?? d.capture?.url ?? "";
  const of = (d: Doc): Place => {
    const { journey, auth } = d.signals ?? {};
    const at = journey ? { journey: journey.name, document: pages.documentAt(journey.name, journey.step) } : {};
    return { url: urlOf(d), ...at, ...(auth !== undefined ? { auth } : {}), face: () => faceOfDoc(d, urlOf(d)) };
  };
  const pages = actedPages(
    docs.flatMap((d) => d.signals?.probes?.contexts ?? []),
    {
      gotos: docs.flatMap(({ signals }) => (signals?.journey?.action === "goto" ? [`${signals.journey.name}#${signals.journey.step}`] : [])),
      urls: docs.map(urlOf),
      faceOf: (p) =>
        docs
          .map(of)
          .find((x) => x.url === p.url && x.journey === p.journey && x.document === p.document)
          ?.face?.(),
    },
  );
  return { pages, of };
}

/** What was seen, page by page, in order. `at`: the first place it was seen at. */
export function byPage<T extends { o: ContextObservation; auth?: boolean | undefined }>(pages: ActedPages, seen: readonly T[]): { at: Place; seen: T[] }[] {
  const out: { at: Place; spots: Place[]; seen: T[] }[] = [];
  for (const x of seen)
    for (const place of pages.placesOf(x.o)) {
      const at: Place = { ...place, ...(x.auth !== undefined ? { auth: x.auth } : {}) };
      let page = out.find((p) => p.spots.some((s) => pages.isAt(s, at)));
      if (!page) out.push((page = { at, spots: [], seen: [] }));
      page.spots.push(at);
      if (!page.seen.includes(x)) page.seen.push(x);
    }
  return out;
}
