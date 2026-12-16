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
// A leaf: two strings evaluated in the page, with no import.

/** Set on the document: it is gone with it. */
const MARK = "window.__u11yRecorded";

const IDENTITY = `(() => {
  const said = (t) => String(t || '').replace(/\\d+/g, '').replace(/\\s+/g, ' ').trim();
  const path = (p) => p.replace(/\\/+$/, '');
  const routed = /^#!?\\//.test(location.hash);
  return {
    path: path(location.pathname),
    route: routed ? path(location.hash.replace(/^#!?/, '').split('?')[0]) : '',
    rest: location.search + location.hash,
    title: said(document.title),
    headings: Array.from(document.querySelectorAll('h1')).map((h) => said(h.textContent)).filter(Boolean),
  };
})()`;

/** Remember the page as it is. To be evaluated with the reading of its DOM, in one go. */
export const MARK_PAGE = `(() => { ${MARK} = ${IDENTITY}; return true; })()`;

/** Is the marked page still the one on screen? */
export const SAME_PAGE = `(() => {
  const was = ${MARK};
  if (!was) return false;
  const now = ${IDENTITY};
  if (was.path !== now.path || was.route !== now.route) return false;
  if (was.rest === now.rest) return true;
  return was.headings.length ? now.headings.includes(was.headings[0]) : was.title === now.title;
})()`;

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
