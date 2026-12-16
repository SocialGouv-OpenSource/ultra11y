// IS THIS STILL THE PAGE THAT WAS RECORDED? A browser answers for what is on screen, and what is on
// screen may have changed under the instruments: another document loaded, or the application drew
// another page in the same one. What is measured after that is not about the DOM on record.
//
// THE IDENTITY. Another document is another page, always. In the same document, the page is the same as
// long as three things hold, the first two of which an application routes by:
//   - the path;
//   - the route a hash spells out (`#/b`, `#!/b`), without its query;
//   - when only the rest of the address moved (a query, an anchor), what the page calls itself: its first
//     heading, or its title when it has none. A filter that writes `?couleur=rouge` leaves them alone; a
//     site that serves its pages with `?page=b` does not. Digits are left out: « 12 résultats » counts.
// So a page changed without a word in its address, or by a query under one same heading, is not seen.
//
// `pageAddress` is the same rule for an address alone, when there is no browser left to ask, and
// `sameFace` for two captures of one document.
//
// A leaf: strings evaluated in the page, and a few lines about addresses, with no import.

/** A fragment is a place in the page, unless the application routes with it. */
const ROUTED = /^#!?\//;
/** The fragment of an address when it is a route, and nothing otherwise. */
export const routeOf = (fragment: string): string => (ROUTED.test(fragment) ? fragment : "");
/** The address of a page, without the place in it. */
export const pageAddress = (url: string): string => {
  const at = url.indexOf("#");
  return at < 0 ? url : url.slice(0, at) + routeOf(url.slice(at));
};

/** What a page calls itself, on record: its address, its title and its first-level headings. */
export interface PageFace {
  url: string;
  title: string;
  headings: string[];
}
/** The same rule, the one of `still` below, for two captures of one document. */
export function sameFace(was: PageFace, now: PageFace): boolean {
  const said = (t: string): string => t.replace(/\d+/g, "").replace(/\s+/g, " ").trim();
  const at = ({ url }: PageFace): string[] => {
    const u = new URL(url);
    const path = (p: string): string => p.replace(/\/+$/, "");
    return [u.origin + path(u.pathname), path(routeOf(u.hash).replace(/^#!?/, "").split("?")[0]!), u.search + u.hash];
  };
  try {
    const [a, b] = [at(was), at(now)];
    if (a[0] !== b[0] || a[1] !== b[1]) return false;
    if (a[2] === b[2]) return true;
  } catch {
    return was.url === now.url;
  }
  const first = was.headings.map(said).find(Boolean);
  return first ? now.headings.map(said).includes(first) : said(was.title) === said(now.title);
}

/** Set on the document: it is gone with it. */
const MARK = "window.__u11yRecorded";

const IDENTITY = `(() => {
  const said = (t) => String(t || '').replace(/\\d+/g, '').replace(/\\s+/g, ' ').trim();
  const path = (p) => p.replace(/\\/+$/, '');
  const routed = ${ROUTED}.test(location.hash);
  return {
    path: path(location.pathname),
    route: routed ? path(location.hash.replace(/^#!?/, '').split('?')[0]) : '',
    rest: location.search + location.hash,
    title: said(document.title),
    headings: Array.from(document.querySelectorAll('h1')).map((h) => said(h.textContent)).filter(Boolean),
  };
})()`;

/** Remember the page as it is. To be evaluated with the reading of its DOM, in one go. */
const marked = (mark: string): string => `(() => { ${mark} = ${IDENTITY}; return true; })()`;
export const MARK_PAGE = marked(MARK);

/** Is the marked page still the one on screen? */
const still = (mark: string): string => `(() => {
  const was = ${mark};
  if (!was) return false;
  const now = ${IDENTITY};
  if (was.path !== now.path || was.route !== now.route) return false;
  if (was.rest === now.rest) return true;
  return was.headings.length ? now.headings.includes(was.headings[0]) : was.title === now.title;
})()`;
export const SAME_PAGE = still(MARK);

/** A MOMENT OF A STEP: the page something was observed on, to be found again, or not, in the page that is
 *  recorded at the end of the step. `mark` is an expression, to be evaluated with the observation. */
export const moment = (name: "left" | "acted"): { mark: string; same: string } => {
  const at = `window.__u11y_${name}`;
  return { mark: marked(at), same: still(at) };
};

/** Is the page still in the document that was marked, whatever it shows now? */
export const SAME_DOCUMENT = `!!${MARK}`;

/** The page object, structurally. */
interface Evaluates {
  evaluate(script: string): Promise<unknown>;
}

const says = async (page: Evaluates, script: string): Promise<boolean> => (await page.evaluate(script).catch(() => false)) === true;

/** A page that does not answer is leaving. */
export const samePage = (page: Evaluates): Promise<boolean> => says(page, SAME_PAGE);
export const sameDocument = (page: Evaluates): Promise<boolean> => says(page, SAME_DOCUMENT);
