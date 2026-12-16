// THE LIVE PROBES — the measurements that only exist while a browser is acting on the page.
//
// Contrast and colour can be settled from a recorded snapshot; zoom, reflow, text spacing,
// hover and focus visibility cannot. They are properties of a page being STRESSED — the root
// font-size doubled, the viewport narrowed to 320px, a spacing stylesheet forced on, Tab
// pressed, a tooltip hovered — and a digest taken beforehand says nothing about any of them.
//
// They lived inside `scan-local`, which opens its own browser, and that is precisely why a
// real application could never decide them: the screens that matter sit behind authentication
// and behind a state machine, so a scanner arriving cold gets a redirect. An E2E suite already
// has the page in the right state and had no way to ask for these measurements. Hence this
// module: no Playwright import, no engine import, nothing but strings evaluated in a page and
// a caller-supplied `page`. Both runtimes use it, so a probe means the same thing in each.

/** THE COVERAGE CONTRACT INSIDE `probes.json`, versioned apart from the snapshot itself.
 *
 *  `SNAPSHOT_VERSION` describes the DIRECTORY — a dom, some digests, a screenshot — and it has
 *  not changed. What changed is the meaning of one field: up to 5.42.0, `probed` was written
 *  for a walk of the tab ring, of the hover triggers or of the page's interactions with NO
 *  completeness check at all, so a ring cut off at the tagging cap made the same claim as a
 *  whole one. A snapshot outlives the engine that wrote it, and believing an older file's claim
 *  for those criteria reinstates the exact defect the check was added to close.
 *
 *  v2 = `probed` is written only for a pass that finished. Absent = v1 = it means whatever the
 *  producer of the day felt like, and the criteria whose completeness is now tracked are not
 *  credited from it. */
export const PROBES_VERSION = 2;

/** The criteria whose `probed` claim depends on a walk having FINISHED — the tab ring (2.4.7,
 *  2.4.11, 2.1.2), the hover triggers (1.4.13) and the page's interactions (4.1.3). The digest
 *  and one-shot measurements are deliberately absent: a 320px reflow either ran or it did not,
 *  and there is no half of it to have been cut short, so withholding it would cost coverage for
 *  nothing. */
export const WALK_DEPENDENT_SCS: readonly string[] = ["1.4.13", "2.1.2", "2.4.7", "2.4.11", "4.1.3"];

/** The sentences only: nothing of the engine, so a probe still runs wherever a `page` does. */
import { resolveMessage } from "./messages.js";
import type { Lang, ReflowMeasure, ReflowClipped, StressShot, TabStop, UnsureMeasure, ZoomMeasure } from "./types.js";

/** The reflow measure as a message parameter: how much TEXT and how many CONTROLS lie beyond
 *  the viewport. Absent on a capture older than the measure, so the sentence then says nothing
 *  about it rather than claiming a zero nobody measured. */
export function reflowClippedParams(clipped: ReflowClipped | undefined): Record<string, string> {
  if (!clipped || typeof clipped.textCount !== "number" || typeof clipped.controlCount !== "number") return {};
  return {
    clippedText: String(clipped.textCount),
    clippedControls: String(clipped.controlCount),
    // A capped walk is a lower bound, never a zero: the sentence says the measure is incomplete.
    ...(clipped.capped ? { clippedCapped: String(clipped.textNodesWalked ?? "") } : {}),
  };
}

/** The page scrolls sideways, and only for what may: a data table, a picture, boxes that stick out
 *  (#258). No failure by itself. Unknown on a capture that did not count them. */
export function scrollsForNothing(reflow: ReflowMeasure): boolean {
  const c = reflow.clipped;
  return c?.harmless !== undefined && !c.capped && c.harmless === c.textCount + c.controlCount;
}

/** One thing a probe observed. Structurally identical to `ProbeHit` in src/scan.ts, restated
 *  here so this module keeps no dependency on the scan runtime. */
export interface ProbeHit {
  selector: string;
  html: string;
  detail: string;
  /** The catalog sentence `detail` was written from, so a report can say it in its own language. */
  msg?: { id: string; params: Record<string, string | number> };
}

// Playwright's types are not a dependency of this package; the page is structurally typed to
// exactly the surface the probes use.
type Any = any;

/** The custom elements frameworks inject in DEVELOPMENT only — their focusable controls live
 *  in a shadow root and are no part of the audited product (#127). */
export const DEV_TOOL_HOSTS: readonly string[] = ["nextjs-portal", "vite-error-overlay", "astro-dev-toolbar", "nuxt-devtools-container", "nuxt-devtools"];

/** HOW AN ELEMENT IS HELD, read through the prototypes. A form answers for its fields before it answers
 *  for itself: in `<form><input name="parentElement">`, the parent of the form is its own field, and a
 *  walk up from there never ends. A page may also replace what a prototype answers: every walk knows
 *  where it has been, and one that comes round again throws. What was being measured is then not
 *  measured, which is said; it is never read as nothing found. */
const TREE = `
const __native = (type, name) => {
  const own = typeof globalThis[type] === 'function' && Object.getOwnPropertyDescriptor(globalThis[type].prototype, name);
  return own && own.get ? (n) => own.get.call(n) : (n) => n[name];
};
const __parent = __native('Node', 'parentElement');
const __slot = __native('Element', 'assignedSlot');
const __shadow = __native('Element', 'shadowRoot');
const __host = (n) => {
  if (typeof ShadowRoot === 'undefined') return null;
  const tree = Node.prototype.getRootNode.call(n);
  return tree instanceof ShadowRoot ? tree.host : null;
};
// No tree is that deep: what goes on past it answers something new each time it is asked.
const __DEEPEST = 10000;
function* __climb(n, up) {
  const seen = new Set();
  for (; n; n = up(n)) {
    if (seen.has(n) || seen.size > __DEEPEST) throw new Error('ultra11y: what holds <' + n.localName + '> goes round in a circle, so nothing can be measured there');
    seen.add(n);
    yield n;
  }
}
// What holds an element in the document, then what holds it on the screen: the slot it is shown in, its
// parent, the host of its root.
const __held = (n) => __parent(n) || __host(n);
const __up = (n) => __slot(n) || __held(n);
// And the way down: from an element into its open root, then the next one, as long as 'pick' finds in the
// root something of its own.
const __descend = (n, pick) => {
  const down = (host) => { const tree = __shadow(host); const inner = tree && pick(tree); return inner && Node.prototype.getRootNode.call(inner) === tree ? inner : null; };
  let deepest = n;
  for (const inner of __climb(n, down)) deepest = inner;
  return deepest;
};
const __focusedIn = { page: __native('Document', 'activeElement'), tree: __native('ShadowRoot', 'activeElement') };
`;

/** The document, or what it is given, and every open shadow root in it, development tools aside. */
const OPEN_ROOTS = `${TREE}
const __roots = (from) => {
  const roots = new Set([from || document]);
  if (from && from.nodeType === 1 && __shadow(from)) roots.add(__shadow(from));
  for (const root of roots) for (const e of Array.from(root.querySelectorAll('*'))) { const inner = __shadow(e); if (inner && ${JSON.stringify(DEV_TOOL_HOSTS)}.indexOf(e.localName) < 0) roots.add(inner); }
  return Array.from(roots);
};
`;

// Shared helpers injected at the top of every probe expression.
export const PRELUDE = `${OPEN_ROOTS}
// Unique in the tree the element is in. Inside a component, that of its host comes first:
// x-card#a >>> button.
const __sel = (e) => {
  if (!e || !e.tagName) return '—';
  const host = __host(e);
  return host ? __sel(host) + ' >>> ' + __path(e, Node.prototype.getRootNode.call(e)) : __path(e, document);
};
const __path = (e, tree) => {
  const esc = (v) => (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(v) : String(v).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
  const unique = (s) => { try { return tree.querySelectorAll(s).length === 1; } catch { return false; } };
  const short = (n) => {
    const t = n.tagName.toLowerCase();
    if (n.id) return t + '#' + esc(n.id);
    const c = typeof n.className === 'string' ? n.className.trim().split(/\\s+/)[0] : '';
    return c ? t + '.' + esc(c) : t;
  };
  const first = short(e);
  if (unique(first)) return first;
  const parts = [];
  for (const n of __climb(e, __parent)) {
    let part = short(n);
    if (n.id && unique(part)) { parts.unshift(part); return parts.join(' > '); }
    const parent = __parent(n);
    if (parent) {
      const same = Array.from(parent.children).filter((x) => x.tagName === n.tagName);
      if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(n) + 1) + ')';
    }
    parts.unshift(part);
    const path = parts.join(' > ');
    if (unique(path)) return path;
  }
  return parts.join(' > ') || first;
};
const __vis = (e) => {
  const r = e.getBoundingClientRect();
  if (r.width <= 4 || r.height <= 4) return false; // tiny / 1px sr-only boxes
  const s = getComputedStyle(e);
  if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0) return false;
  // visually-hidden "screen-reader-only" pattern (clip rect / clip-path inset) — present in
  // the a11y tree but not painted; must not be measured for clipping/target-size.
  if (s.clip && s.clip !== 'auto' && s.clip !== 'rect(auto, auto, auto, auto)') return false;
  if (s.clipPath && (s.clipPath.indexOf('inset(100%') >= 0 || s.clipPath.indexOf('inset(50%') >= 0)) return false;
  return true;
};
const __within = (n, e) => { for (const x of __climb(n, __up)) if (x === e) return true; return false; };
// What has the focus, through the open roots. A closed one answers with its host, and so does a
// frame with itself: what is focused in there is out of sight, and __shut says so of a host.
const __active = () => __descend(__focusedIn.page(document), __focusedIn.tree);
// The topmost of the elements a point is over, through the open roots: a component is not what lies on
// top, what it shows there is.
const __over = (x, y) => __descend(document.elementsFromPoint(x, y)[0], (tree) => tree.elementsFromPoint(x, y)[0]);
const __shut = (e) => { try { return !__shadow(e) && document.hasFocus() && !e.matches(':focus'); } catch { return false; } };
// Nothing to read in it, and it may hold a closed root: if Tab is pressed and it keeps the focus, the
// focus may well be moving inside.
const __blank = (e) => !__shadow(e) && /-|^(article|aside|blockquote|div|footer|h[1-6]|header|main|nav|p|section|span)$/.test(e.localName) && !e.firstElementChild && !(e.textContent || '').trim();
// A framework's development overlay, or something in it: not the product (#127).
const __devTool = (e) => { for (const n of __climb(e, __up)) if (${JSON.stringify(DEV_TOOL_HOSTS)}.indexOf(n.localName) >= 0) return true; return false; };
// The animations of the page and of its open roots: a document only tells its own.
const __anims = () => __roots().flatMap((root) => { try { return root.getAnimations(); } catch { return []; } });
// A transition leads to a state: be there at once.
const __settle = () => { for (const a of __anims()) if (typeof CSSTransition !== 'undefined' && a instanceof CSSTransition) { try { a.finish(); } catch {} } };
// The text of an element as it is quoted: \`textContent\`, where a line break or a block parts two words
// (\`wordsOf\`, src/exposure.ts, reads a capture the same way).
const __kids = __native('Node', 'childNodes');
const __words = (e) => Array.from(__kids(e)).map((n) => {
  if (n.nodeType !== 1) return n.nodeType === 3 ? n.data : '';
  const apart = n.localName === 'br' || !/^(inline|contents|none|ruby)/.test(getComputedStyle(n).display);
  return apart ? ' ' + __words(n) + ' ' : __words(n);
}).join('');
const __html = (e) => (e.outerHTML || '').replace(/ data-u11y-[\\w-]+="[^"]*"/g, '').slice(0, 160);
// The open dialog around an element that says it is modal, shadow roots crossed. Focus held in
// there is the dialog doing its job.
const __modal = (e) => {
  for (const n of __climb(e, __held)) {
    if (n.tagName === 'DIALOG' && n.open) { try { if (n.matches(':modal')) return n; } catch {} }
    const r = n.getAttribute('role');
    if ((r === 'dialog' || r === 'alertdialog') && n.getAttribute('aria-modal') === 'true') return n;
  }
  return null;
};
// The group of a radio button: one name, in one tree, for one form owner. A button without a name is alone.
const __grouped = (a, b) => a === b || (a.type === 'radio' && b.type === 'radio' && !!a.name && a.name === b.name && a.form === b.form && Node.prototype.getRootNode.call(a) === Node.prototype.getRootNode.call(b));
const __group = (e) => Array.from(Node.prototype.getRootNode.call(e).querySelectorAll('input[type="radio"]')).filter((r) => __grouped(r, e));
// What Tab can stop on inside an element. A group of radio buttons is one stop.
const __stops = (root) => {
  const stops = 'a[href],area[href],button,input:not([type=hidden]),select,textarea,summary,iframe,audio[controls],video[controls],[contenteditable=""],[contenteditable="true"],[tabindex]';
  const groups = [];
  return __roots(root).flatMap((tree) => Array.from(tree.querySelectorAll(stops))).filter((e) => {
    if (e.disabled || e.closest('[inert]') || e.tabIndex < 0 || !__vis(e)) return false;
    if (e.type !== 'radio') return true;
    return !groups.some((r) => __grouped(r, e)) && !!groups.push(e);
  });
};
`;

/** The numbers a probe stops at, and the width it narrows to.
 *
 *  320px is normative (WCAG 1.4.10) and stays the default; how many focusables are worth
 *  tabbing through, and how many hits are worth recording before the point is made, are
 *  judgements about the pages being audited. A repository that has 400 focusable elements on
 *  one screen should be able to say so instead of being quietly cut off at 120. */
export interface ProbeLimits {
  reflowWidth: number;
  maxFocusables: number;
  maxHits: number;
  /** Hover triggers opened before the probe stops looking. `maxHits` bounds what is
   *  RECORDED; this bounds what is TRIED, which is the number that costs wall-clock. */
  maxTriggers: number;
  /** Timeout handed to every interaction the probes drive (hover above all).
   *
   *  Playwright's own default is 0 — *wait forever*, bounded only by the caller's test
   *  timeout. That default is right for a test asserting on its own page and catastrophic
   *  here: a trigger that never becomes actionable then blocks OUR pass until SOMEBODY
   *  ELSE'S test dies. Measured on a real sweep: one such trigger killed its test at 120s
   *  and, through a serial group, took 15 more tests with it. */
  actionTimeoutMs: number;
  /** Wall-clock the whole pass may spend. What it cuts short is recorded in `skipped`, never
   *  silently dropped: a measurement that did not happen must not read as one that found
   *  nothing. */
  budgetMs: number;
}

export const PROBE_DEFAULTS: ProbeLimits = {
  reflowWidth: 320,
  maxFocusables: 120,
  maxHits: 20,
  maxTriggers: 60,
  actionTimeoutMs: 1_000,
  budgetMs: 20_000,
};

/** A deadline the probes can consult without every one of them knowing about the clock.
 *  `left()` is what an interaction may still spend; `out()` is the question a loop asks
 *  between iterations. */
export interface ProbeDeadline {
  out(): boolean;
  left(): number;
}

export function probeDeadline(budgetMs: number, now: () => number = Date.now): ProbeDeadline {
  const end = now() + budgetMs;
  return { out: () => now() >= end, left: () => Math.max(0, end - now()) };
}

/** Never wait longer than the interaction's own timeout OR the budget, whichever is nearer —
 *  and never wait zero, which Playwright reads as "no limit", the exact bug this closes. */
function actionTimeout(limits: ProbeLimits, deadline?: ProbeDeadline): number {
  const left = deadline ? deadline.left() : limits.actionTimeoutMs;
  return Math.max(1, Math.min(limits.actionTimeoutMs, left || limits.actionTimeoutMs));
}

/** Two animation frames — the layout a script reacting to the stress (a resize observer, a
 *  design system's own render loop) has had the chance to produce. Bounded by a timer, because
 *  a page in a background tab may never paint and a probe must not wait on a frame that never
 *  comes. */
const FRAMES = `
// A measure the budget cut is still at a pause in the page. It goes no further: the step that ended
// it (END_PROBE_STEP) has put everything back, and the page is somebody else's again.
const __run = window.__u11yRun || 0;
const __mine = () => { if ((window.__u11yRun || 0) !== __run) throw new Error('ultra11y: this measure had run out of time'); return true; };
// How to undo what a measure is about to do, once: at its end, or by the step that ends it.
const __putBack = (undo) => {
  const once = () => { if (window.__u11yBack !== once) return; delete window.__u11yBack; undo(); };
  return (window.__u11yBack = once);
};
const __frames = () => new Promise((res) => {
  let done = false;
  const end = () => { if (!done) { done = true; res(true); } };
  setTimeout(end, 200);
  try { requestAnimationFrame(() => requestAnimationFrame(end)); } catch { end(); }
}).then(__mine);
`;

/** Ends the measure in progress: it does nothing more, and what it had not put back yet is. Answers what
 *  could not be, in words, when the measure knows how to tell (`__u11yLeft`). */
export const END_PROBE_STEP = `(() => {
  window.__u11yRun = (window.__u11yRun || 0) + 1;
  if (window.__u11yBack) window.__u11yBack();
  const left = window.__u11yLeft;
  delete window.__u11yLeft;
  return (left && left()) || true;
})()`;

/** THE TEXT TWICE AS BIG, read off the page and not asked of it. 200 % is twice the size a browser
 *  starts from, which is not the size of a page that sets its own on the root; an author's
 *  !important won over it, and a transition was still on its way when the page was measured.
 *
 *  Answers how to undo it, to the attribute: none where there was none. */
export const DOUBLE_TEXT = `
const __double = () => {
  const root = document.documentElement;
  __settle();
  const had = root.getAttribute('style');
  // Written before it is removed: Chromium leaves an empty attribute behind when what was set through
  // the style object had never been read back.
  // And there at once: a root with a transition of its own takes it on the way back as well.
  const undo = () => { root.setAttribute('style', had || ''); if (had === null) root.removeAttribute('style'); __settle(); };
  const size = () => parseFloat(getComputedStyle(root).fontSize);
  const before = size();
  root.style.setProperty('transition', 'none', 'important');
  root.style.setProperty('font-size', before * 2 + 'px', 'important');
  const now = size();
  if (!(Math.abs(now / before - 2) < 0.01)) { undo(); throw new Error('the text of the page could not be doubled: ' + before + 'px became ' + now + 'px'); }
  __settle();
  return undo;
};
`;

/** How many non-empty text nodes the reflow probe measures before it stops, and says so. */
export const REFLOW_TEXT_CAP = 5000;

/** WHAT A READER CAN STILL GET AT (#258). Asked of every text and every control before a stress and
 *  under it: what was whole and no longer is has been lost, wherever it is — in the page, or in
 *  the dialog a journey opened, which no scroll of the page says anything about.
 *
 *  `__measure()` follows each one up through the boxes that hold it (a fixed layer escapes its
 *  ancestors) and keeps one of:
 *
 *    cut       part of it lies where no scrolling leads: past the edge of a box that clips, or out
 *              of the window when its layer is fixed;
 *    sideways  it is reached, by scrolling a box sideways;
 *    away      it, or the layer it is in, is out of sight as a whole: a drawer, a closed panel.
 *
 *  Only content counts. A button whose label is whole has lost nothing when its padding is cut, and
 *  a drawing that sticks out is not looked at. */
const REACH_LIB = `
const __shown = (e) => __vis(e) && (!e.checkVisibility || e.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
const __wait = (ms) => new Promise((res) => setTimeout(res, ms)).then(__mine);
const __dialogs = () => Array.from(document.querySelectorAll('dialog[open],[role=dialog],[role=alertdialog]')).filter(__shown);
const __label = (e) => (e.getAttribute('aria-label') || e.innerText || e.getAttribute('title') || e.getAttribute('placeholder') || (e.labels && e.labels[0] && __words(e.labels[0])) || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
// The special cases the markup shows of itself: a data table, and what is not text.
const __twoDimensional = (e) => {
  if (e.closest('img,svg,video,canvas,picture,object,embed,iframe,[role=img]')) return true;
  const t = e.closest('table');
  return !!t && !/^(presentation|none)$/.test(t.getAttribute('role') || '') && !!t.querySelector('th,caption,[scope],[headers]');
};
const __REACHED = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=switch],[tabindex]:not([tabindex="-1"])';
const __measure = () => {
  const styles = new Map(), rects = new Map();
  const css = (n) => styles.get(n) || styles.set(n, getComputedStyle(n)).get(n);
  const rect = (n) => rects.get(n) || rects.set(n, n.getBoundingClientRect()).get(n);
  const vw = document.documentElement.clientWidth, vh = window.innerHeight, sx = window.scrollX || 0, sy = window.scrollY || 0;
  const rtl = css(document.documentElement).direction === 'rtl';
  const dialogs = new Set(__dialogs());
  const out = (q, b) => q.l >= b.r || q.r <= b.l || q.t >= b.b || q.b <= b.t;
  const scrolls = (v) => v === 'auto' || v === 'scroll';
  const reach = (e, box, own) => {
    let q = { l: box.left, r: box.right, t: box.top, b: box.bottom };
    // What hangs under a line may be shaved off; past a third of a letter, the line is not whole.
    const shave = (parseFloat(css(e).fontSize) || 16) * 0.3;
    const placed = (n) => css(n).position !== 'static' || css(n).transform !== 'none';
    let pos = own ? 'static' : css(e).position, sideways = null, layer = !own && placed(e) ? e : null;
    for (const n of __climb(own ? e : __held(e), __held)) {
      if (n === document.body || n === document.documentElement) break;
      const s = css(n), holds = s.transform !== 'none';
      if (pos === 'fixed' && !holds) continue;
      if (pos === 'absolute' && !holds && s.position === 'static') continue;
      pos = s.position;
      if (placed(n)) layer = n;
      if ((s.overflowX === 'visible' && s.overflowY === 'visible') || s.display === 'inline' || s.display === 'contents') continue;
      if (n.clientWidth <= 4 || n.clientHeight <= 4) return { away: true };
      const r = rect(n), l = r.left + n.clientLeft, t = r.top + n.clientTop;
      const b = { l: l, t: t, r: l + n.clientWidth, b: t + n.clientHeight };
      if (scrolls(s.overflowX) && n.scrollWidth > n.clientWidth) {
        if (q.r > b.r + 2 || q.l < b.l - 2) sideways = sideways || n;
        const d = q.r > b.r ? Math.max(0, Math.min(q.r - b.r, q.l - b.l)) : Math.min(0, q.l - b.l);
        q = { l: Math.max(b.l, q.l - d), r: Math.min(b.r, q.r - d), t: q.t, b: q.b };
      } else if (s.overflowX !== 'visible') {
        const px = Math.max(q.r - b.r, b.l - q.l);
        if (px > 2) return { cut: { by: n, px: px, axis: 'x', whole: out(q, b), layer: dialogs.has(n) } };
      }
      if (scrolls(s.overflowY) && n.scrollHeight > n.clientHeight) {
        const d = q.b > b.b ? Math.min(q.b - b.b, Math.max(0, n.scrollHeight - n.clientHeight - n.scrollTop)) : Math.max(Math.min(0, q.t - b.t), -n.scrollTop);
        q = { l: q.l, r: q.r, t: q.t - d, b: q.b - d };
        if (q.b - b.b <= shave) q.b = Math.min(q.b, b.b);
        q.t = Math.max(q.t, Math.min(b.t, q.b));
      } else if (s.overflowY !== 'visible') {
        const px = Math.max(q.b - b.b, b.t - q.t);
        if (px > shave) return { cut: { by: n, px: px, axis: 'y', whole: out(q, b), layer: dialogs.has(n) } };
      }
    }
    // Nothing holds it but the window: fixed, all of it has to fit; otherwise the page scrolls to
    // it, except above and before its own beginning.
    const win = { l: 0, t: 0, r: vw, b: vh }, fixed = pos === 'fixed';
    const x = fixed ? Math.max(q.r - vw, -q.l) : rtl ? 0 : -(q.l + sx);
    const y = fixed ? Math.max(q.b - vh, -q.t) : -(q.t + sy);
    if (layer && (x > 2 || y > shave)) {
      const r = rect(layer);
      if (fixed ? out({ l: r.left, r: r.right, t: r.top, b: r.bottom }, win) : r.right + sx <= 0 || r.bottom + sy <= 0) return { away: true };
      return { cut: { by: layer, px: Math.max(x, y), axis: x > 2 ? 'x' : 'y', whole: fixed ? out(q, win) : q.r + sx <= 0 || q.b + sy <= 0, layer: true, window: true } };
    }
    return sideways ? { sideways: sideways } : {};
  };
  const worst = (all) => {
    if (!all.length || all.every((a) => a.away)) return { away: true };
    const cuts = all.filter((a) => a.cut).sort((a, b) => b.cut.px - a.cut.px);
    if (cuts.length) return { cut: Object.assign({}, cuts[0].cut, { whole: cuts.length === all.length && cuts.every((a) => a.cut.whole) }) };
    return all.find((a) => a.sideways) || {};
  };
  const roots = __roots();
  const found = new Map();
  let texts = 0, vertical = 0;
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t && texts < ${REFLOW_TEXT_CAP}; t = walker.nextNode()) {
      const p = t.parentElement;
      if (!p || !t.nodeValue.trim() || p.closest('svg,script,style,noscript,template,select,textarea,datalist')) continue;
      texts++;
      if (!__shown(p)) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      const lines = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
      const upright = /^(vertical|sideways)/.test(css(p).writingMode);
      if (upright) vertical++;
      found.set(t, Object.assign({ e: p, name: t.nodeValue.replace(/\\s+/g, ' ').trim().slice(0, 40), tall: upright ? Math.max(0, ...lines.map((r) => r.height)) : 0 }, worst(lines.map((r) => reach(p, r, true)))));
    }
  }
  for (const root of roots) for (const e of Array.from(root.querySelectorAll(__REACHED))) {
    if (!__shown(e)) continue;
    const r = rect(e), is = reach(e, r, false);
    const field = e.localName === 'select' || e.localName === 'textarea' || (e.localName === 'input' && !/^(checkbox|radio|button|submit|reset|image)$/.test(e.type));
    // What a control shows as text is measured as text, above. Cut in part, a field hides what is
    // typed; a button that only has a picture is still one while half of it shows.
    const worse = is.cut && (is.cut.whole || (field ? is.cut.px > 8 : !(e.innerText || '').trim() && is.cut.px > (is.cut.axis === 'x' ? r.width : r.height) / 2));
    if (is.cut && !worse) delete is.cut;
    // What is typed and does not fit is out of the field, however whole the field is.
    if (field && e.localName === 'input' && e.value) is.value = e.scrollWidth - e.clientWidth;
    found.set(e, Object.assign({ e: e, control: true, name: __label(e) }, is));
  }
  return { width: vw, height: vh, found: found, capped: texts >= ${REFLOW_TEXT_CAP}, vertical: vertical, dialogs: Array.from(dialogs), x: sx, y: sy };
};
`;

/** The page before a stress, parked on `window` for `lossExpr`, which compares with it. */
export const LOSS_BASELINE_STEP = `(() => { ${PRELUDE} ${REACH_LIB}
  const base = window.__u11yLossBase = __measure();
  return { vertical: base.vertical, capped: base.capped };
})()`;

/** The dialogs open before the stress that are not any more, by name. */
export const LOSS_STATE_STEP = `(async () => { ${PRELUDE} ${FRAMES} ${REACH_LIB}
  // A window put back to its size is told to the page a frame later, and what closes then is closed.
  await __frames();
  const base = window.__u11yLossBase;
  return (base ? base.dialogs : []).filter((d) => !d.isConnected || !__shown(d)).map((d) => __sel(d));
})()`;

/** Back where the page was scrolled before the stress, the parked measure dropped. What the page
 *  does on getting its size back (closing a window, for one) is done when this answers. */
export const LOSS_UNDO_STEP = `(async () => { ${FRAMES}
  await __frames();
  const base = window.__u11yLossBase;
  delete window.__u11yLossBase;
  if (base) window.scrollTo({ left: base.x, top: base.y, behavior: 'instant' });
  return true;
})()`;

/** WHAT THE STRESS TOOK AWAY, measured under it and confirmed after a pause.
 *
 *  `lost` is what was whole before and is not any more. `unsure` is for a person to settle: what had
 *  to be scrolled sideways for, a slide out of its frame, and what the normal rendering did not show
 *  and is cut here. `narrow`: the page was this narrow already, so nothing says what is a loss and
 *  what is a design, except a dialog cut by the window or by itself. `upright`: in a window 256
 *  pixels high, only text read from top to bottom is asked about. `values`: what a field held whole
 *  has to stay whole. */
export function lossExpr(opts: { reflow?: boolean; upright?: boolean; values?: boolean } = {}): string {
  return `(async () => { ${PRELUDE} ${FRAMES} ${REACH_LIB}
  const base = window.__u11yLossBase;
  if (!base) throw new Error('ultra11y: the page was not measured before the stress, so nothing can be compared');
  await __frames();
  const narrow = ${opts.reflow ? "base.width <= document.documentElement.clientWidth" : "false"};
  const look = () => {
    const now = __measure(), lost = new Map(), unsure = new Map();
    for (const [n, m] of now.found) {
      const b = narrow ? undefined : base.found.get(n);
      ${opts.upright ? "if (!m.tall) continue;\n      if (m.tall > now.height + 2) { unsure.set(n, Object.assign(m, { kind: 'vertical', by: m.e })); continue; }" : ""}
      ${opts.values ? "if (!m.cut && b && m.value > 4 && !(b.value > 1)) m.cut = { by: m.e, px: m.value, axis: 'x', whole: false };\n      " : ""}if (m.cut) {
        if (b && (b.cut || b.away)) continue;
        const c = m.cut, inDialog = now.dialogs.some((d) => d.contains(m.e));
        const is = b ? c.layer || !c.whole || c.axis === 'y' : c.layer && inDialog;
        (is ? lost : unsure).set(n, Object.assign(m, { kind: b ? 'slide' : 'new', by: c.by }));
      } else if (m.sideways && ${opts.reflow ? "true" : "false"} && !(b && b.sideways) && !__twoDimensional(m.e)) unsure.set(n, Object.assign(m, { kind: 'sideways', by: m.sideways }));
    }
    return { now, lost, unsure };
  };
  let seen = look();
  if (seen.lost.size || seen.unsure.size) {
    await __wait(150);
    const again = look();
    for (const k of ['lost', 'unsure']) for (const n of Array.from(again[k].keys())) if (!seen[k].has(n)) again[k].delete(n);
    seen = again;
  }
  // One entry per box that cuts: forty links out of one panel are one thing to repair.
  const grouped = (all) => {
    const groups = [];
    for (const m of all.values()) {
      let g = groups.find((x) => x.by === m.by && x.kind === m.kind);
      if (!g) groups.push((g = { by: m.by, kind: m.kind, items: [], px: 0, axis: 'x' }));
      g.items.push(m);
      const px = m.cut ? m.cut.px : 0;
      if (px > g.px) { g.px = px; g.axis = m.cut.axis; }
    }
    return groups.slice(0, 10).map((g) => {
      // The control that lost the most comes first: it is what somebody has to get back.
      g.items.sort((a, b) => !!b.control - !!a.control || (b.cut ? b.cut.px : 0) - (a.cut ? a.cut.px : 0));
      const at = g.items.find((m) => m.control) || g.items.find((m) => m.e.closest('a[href],button,label,[role=button]')) || g.items[0];
      const e = at.control ? at.e : at.e.closest('a[href],button,[role=button]') || at.e;
      const names = Array.from(new Set(g.items.map((m) => m.name || __sel(m.e))));
      const r = g.by.getBoundingClientRect();
      return { kind: g.kind, selector: __sel(e), html: __html(e), items: names.slice(0, 3).map((n) => '« ' + n + ' »').join(', '), more: Math.max(0, names.length - 3), px: Math.round(g.px), axis: g.axis,
        by: __sel(g.by), box: Math.round(r.width) + '×' + Math.round(r.height), at: Math.round(r.left) + ',' + Math.round(r.top), win: seen.now.width + '×' + seen.now.height, before: !narrow };
    });
  };
  const out = { lost: grouped(seen.lost), unsure: grouped(seen.unsure), capped: seen.now.capped };
  // The picture that follows should show it.
  const first = Array.from(seen.lost.values())[0];
  if (first) {
    const r = first.by.getBoundingClientRect();
    if (r.top > window.innerHeight || r.bottom < 0) window.scrollTo({ left: window.scrollX, top: Math.max(0, window.scrollY + r.top - 80), behavior: 'instant' });
  }
  return out;
})()`;
}

// The 320px reflow check, mapped to 1.4.10.
//
// « Horizontal scroll: YES » is a fact nobody can act on. The page scrolls sideways because
// SOMETHING in it is wider than 320px, and finding that something by hand means opening a
// devtools and bisecting the DOM — so the probe names it. Only the OUTERMOST widening boxes are
// kept: when `body { min-width: 1200px }` is the cause, every child of the body is wider than
// the viewport too, and listing them would bury the one rule a developer has to change. A box
// inside its own horizontal scroller (a data table in `overflow-x: auto`) does not widen the
// page and is not named; neither is a `position: fixed` box, which the viewport never scrolls to.
export const REFLOW_PROBE = `(async () => { ${PRELUDE} ${FRAMES}
  await __frames();
  const el = document.scrollingElement || document.documentElement;
  const vw = el.clientWidth;
  const horizontalScroll = el.scrollWidth > vw + 2;
  if (!horizontalScroll) return { horizontalScroll };
  const sx = window.scrollX || 0;
  const contained = (e) => {
    for (const n of __climb(__parent(e), __parent)) {
      if (n === document.body || n === document.documentElement) break;
      if (getComputedStyle(n).overflowX !== 'visible') return true;
    }
    return false;
  };
  const boxes = new Set();
  const outer = [];
  const content = [];
  for (const e of Array.from(document.querySelectorAll('body, body *'))) {
    const r = e.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const s = getComputedStyle(e);
    if (s.position === 'fixed' || s.display === 'none' || s.visibility === 'hidden') continue;
    const boxOver = r.right + sx - vw;
    const contentOver = s.overflowX === 'visible' ? r.left + sx + e.scrollWidth - vw : 0;
    if (boxOver <= 2 && contentOver <= 2) continue;
    if (contained(e)) continue;
    if (boxOver > 2) {
      boxes.add(e);
      let top = true;
      for (const n of __climb(__parent(e), __parent)) if (boxes.has(n)) { top = false; break; }
      if (top) outer.push([e, 'déborde de ' + Math.round(boxOver) + 'px à droite (largeur ' + Math.round(r.width) + 'px)']);
    } else {
      content.push([e, 'son contenu (texte ou pseudo-élément) déborde de ' + Math.round(contentOver) + 'px à droite de la boîte']);
    }
  }
  // A box wider than the viewport is the cause; failing one, the DEEPEST element whose own
  // content (a long word, a ::before/::after) spills out — its ancestors only carry the spill.
  const deepest = content.filter(([e]) => !content.some(([o]) => o !== e && e.contains(o)) && !Array.from(boxes).some((b) => e.contains(b)));
  const widening = outer.concat(deepest).slice(0, 5).map(([e, d]) => ({ selector: __sel(e), html: __html(e), detail: d }));
  // A WIDE BOX IS NOT LOST CONTENT (#184). A footer logo sticking out by 8px makes the page
  // scroll sideways, and was reported on a dozen pages as if text had gone missing. What 1.4.10
  // is about is CONTENT the user has to scroll in two dimensions to reach: text and controls.
  // So the same pass measures, per element, which TEXT lays out beyond the viewport (the text
  // node's own line boxes, Range.getClientRects, not its container's box) and which controls or
  // replaced elements (a link, a field, an image) do. A box whose own text fits reports neither.
  const textOver = new Map();
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  // BOUNDED, AND SAYS SO. A walk that stops at the cap has not looked at the rest of the page,
  // so it must never read as « no text beyond the viewport »: capped travels with the counts.
  let seenText = 0;
  let capped = false;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.nodeValue || !t.nodeValue.trim()) continue;
    const p = t.parentElement;
    if (!p) continue;
    if (seenText >= ${REFLOW_TEXT_CAP}) { capped = true; break; }
    seenText++;
    const ps = getComputedStyle(p);
    if (ps.visibility === 'hidden' || ps.display === 'none') continue;
    const range = document.createRange();
    range.selectNodeContents(t);
    let over = 0;
    for (const r of Array.from(range.getClientRects())) if (r.width > 0 && r.height > 0) over = Math.max(over, r.right + sx - vw);
    if (over <= 2) continue;
    if (contained(p)) continue;
    let fixed = false;
    for (const n of __climb(p, __parent)) if (n !== document.documentElement && getComputedStyle(n).position === 'fixed') { fixed = true; break; }
    if (fixed) continue;
    const prev = textOver.get(p);
    textOver.set(p, { over: Math.max(over, prev ? prev.over : 0), text: ((prev ? prev.text + ' ' : '') + t.nodeValue.trim()).slice(0, 80) });
  }
  const textHits = Array.from(textOver.entries()).sort((a, b) => b[1].over - a[1].over);
  const CONTROL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[tabindex]:not([tabindex="-1"]),img,svg,video,iframe,canvas,object,embed';
  const controlHits = [];
  const dataTable = (e) => { const t = e.closest('table'); return !!t && !/^(presentation|none)$/.test(t.getAttribute('role') || '') && !!t.querySelector('th,caption,[scope],[headers]'); };
  for (const e of Array.from(document.querySelectorAll(CONTROL))) {
    const r = e.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const over = r.right + sx - vw;
    if (over <= 2) continue;
    const s = getComputedStyle(e);
    if (s.visibility === 'hidden' || s.display === 'none' || s.position === 'fixed') continue;
    if (contained(e)) continue;
    // The svg inside a link is the link: name the outermost control only.
    if (controlHits.some(([o]) => o.contains(e))) continue;
    for (let i = controlHits.length - 1; i >= 0; i--) if (e.contains(controlHits[i][0])) controlHits.splice(i, 1);
    controlHits.push([e, over, r.width, /^(img|svg|video|iframe|canvas|object|embed)$/i.test(e.tagName) ? 'replaced' : 'control']);
  }
  controlHits.sort((a, b) => b[1] - a[1]);
  const clipped = {
    text: textHits.slice(0, 5).map(([e, v]) => ({ selector: __sel(e), html: __html(e), detail: 'texte « ' + v.text + ' » posé ' + Math.round(v.over) + 'px au-delà du bord droit du viewport' })),
    textCount: textHits.length,
    controls: controlHits.slice(0, 5).map(([e, over, w, kind]) => ({ selector: __sel(e), html: __html(e), detail: (kind === 'replaced' ? 'élément remplacé' : 'contrôle') + ' posé ' + Math.round(over) + 'px au-delà du bord droit du viewport (largeur ' + Math.round(w) + 'px)' })),
    controlCount: controlHits.length,
    // What scrolling sideways for is no failure, or takes nothing away: a data table, a picture,
    // a control whose words are in view and that still shows most of itself.
    harmless: textHits.filter(([e]) => dataTable(e)).length
      + controlHits.filter(([e, over, w, kind]) => dataTable(e) || kind === 'replaced' || (over < w / 2 && !textHits.some(([t]) => e.contains(t) || t === e))).length,
    ...(capped ? { capped: true, textNodesWalked: seenText } : {}),
  };
  return { horizontalScroll, widening, clipped };
})()`;

/** THE STRESS LIBRARY — what the zoom and text-spacing probes share.
 *
 *  Both used to look at the page ONCE, after the stress, and report every element whose box
 *  clipped its text. That reads design as defect: an icon-only button hides its label on
 *  purpose (DSFR's `.fr-btn--tooltip`, `.fr-btn--close`, the first/last pagination links all
 *  do), and about a hundred egapro findings were exactly that — text that was just as hidden
 *  before the stress as after it. 1.4.4 and 1.4.12 are about what the stress TAKES AWAY, so the
 *  page is measured twice and only the difference is reported:
 *
 *  • CLIPPING, per axis. An axis that already hid more than half a glyph at baseline is hidden
 *    by design and is never reported; one that showed its content and then cuts it under the
 *    stress is the loss the criteria describe. Half a glyph of slack, because a fixed-height box
 *    routinely clips its descenders by a pixel or three, and that is not a design decision to
 *    respect but the very box the stress is about to break.
 *  • OVERLAP, by hit-testing. A control whose centre was its own at baseline and belongs to
 *    another element under the stress has been slid under it — egapro's « ? » help buttons in a
 *    table's row headers, pushed under the next column's input by the spacing override. No
 *    clipping check can see that: nothing clips, the button is simply no longer on top.
 *    `position: fixed`/`sticky` occluders are left to 2.4.11, whose criterion they are.
 *  • RELAYOUT. A measurement taken synchronously after the stress reads a layout some scripts
 *    have not finished reacting to — DSFR recomputes its tab panels' height on the next frame —
 *    so the probes wait two animation frames, and confirm any candidate once more after a short
 *    pause before reporting it.
 *
 *  An element the baseline did not see (not visible, or unreachable by hit-testing) is never
 *  compared: an unknown baseline proves nothing either way. */
const STRESS_LIB = `${FRAMES}
const __pause = (ms) => new Promise((res) => setTimeout(res, ms)).then(__mine);
const __CONTROLS = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=switch],[tabindex]:not([tabindex="-1"])';
// How far the element's CONTENT — its text and its child boxes, as laid out — reaches past the
// padding box its overflow clips at. Not \`scrollWidth\`: that counts a child's margin too, and
// the spacing override gives every paragraph a 2em bottom margin, so a panel sized to its text
// would read as « clipped » by a margin nobody can see. And not one Range over the whole
// subtree either: an sr-only label is a 1px clipped box whose text is still laid out at full
// width, and counting that text would call every icon-only button « clipped ». A descendant
// that is not painted is skipped with everything inside it; one that clips its own overflow
// counts by its own box, its content being its own measurement; a panel's padding is not
// content, so a design system's tab container trimming its panel's bottom padding is not a loss.
const __REPLACED = ['img', 'svg', 'video', 'canvas', 'iframe', 'object', 'embed', 'input', 'select', 'textarea', 'button', 'meter', 'progress', 'audio'];
const __extent = (e) => {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  const add = (q) => { if (!q || (!q.width && !q.height)) return; l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); };
  const range = document.createRange();
  const walk = (n, depth) => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === 3) {
        if (!c.textContent || !c.textContent.trim()) continue;
        range.selectNodeContents(c);
        add(range.getBoundingClientRect());
      } else if (c.nodeType === 1) {
        const cs = getComputedStyle(c);
        if (cs.display === 'contents') { if (depth < 40) walk(c, depth + 1); continue; }
        if (!__vis(c)) continue;
        // CONTENT, not decoration: a replaced element or a form control counts by its box, a
        // box that clips counts by its box; any other element only through what it holds — its
        // padding, its background and its margins are nothing a reader can lose.
        if (__REPLACED.indexOf(c.localName) >= 0 || cs.overflowX !== 'visible' || cs.overflowY !== 'visible') add(c.getBoundingClientRect());
        else if (depth < 40) walk(c, depth + 1);
      }
    }
  };
  walk(e, 0);
  return l === Infinity ? null : { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t };
};
const __excess = (e) => {
  const r = e.getBoundingClientRect();
  const left = r.left + e.clientLeft, top = r.top + e.clientTop;
  const right = left + e.clientWidth, bottom = top + e.clientHeight;
  const t = __extent(e);
  if (!t) return { x: 0, y: 0, sw: 1, sh: 1 };
  return {
    x: Math.max(0, t.right - right) + Math.max(0, left - t.left),
    y: Math.max(0, t.bottom - bottom) + Math.max(0, top - t.top),
    sw: Math.max(1, t.width),
    sh: Math.max(1, t.height),
  };
};
const __clipsX = (s) => s.overflowX === 'hidden' || s.overflowX === 'clip' || s.overflow === 'hidden' || s.textOverflow === 'ellipsis';
const __clipsY = (s) => s.overflowY === 'hidden' || s.overflowY === 'clip' || s.overflow === 'hidden';
const __clipBase = (sel) => {
  const m = new Map();
  for (const e of Array.from(document.querySelectorAll(sel))) {
    if (!__vis(e)) continue;
    if ((e.textContent || '').trim().length < 8) continue;
    // Only a box that CLIPS can lose content by clipping, and the stress changes spacing and
    // size, never a box's overflow — so the rest of the page is not measured at all.
    const s = getComputedStyle(e);
    if (!__clipsX(s) && !__clipsY(s)) continue;
    m.set(e, { ...__excess(e), slack: (parseFloat(s.fontSize) || 16) / 2 });
  }
  return m;
};
const __clipLost = (e, b, tol) => {
  if (!e.isConnected || !__vis(e)) return false;
  const s = getComputedStyle(e);
  const now = __excess(e);
  // Whole at baseline: any cut the stress makes is a loss. Cut by up to half a glyph (a fixed
  // box shaving its descenders): the stress must cut MORE, in pixels and as a share of the
  // content — a box sized in rem that hides a sliver at 100 % hides the same share at 200 %.
  // Cut by more than that: hidden by design, never reported.
  const lost = (clips, b0, s0, n0, s1) => {
    if (!clips || n0 <= tol) return false;
    if (b0 <= tol) return true;
    if (b0 > Math.max(tol, b.slack)) return false;
    return n0 - b0 > tol && n0 / s1 - b0 / s0 > 0.05;
  };
  return lost(__clipsX(s), b.x, b.sw, now.x, now.sw) || lost(__clipsY(s), b.y, b.sh, now.y, now.sh);
};
const __fixedish = (e) => {
  for (const n of __climb(e, __up)) {
    if (n === document.documentElement) break;
    if (${JSON.stringify(DEV_TOOL_HOSTS)}.indexOf((n.localName || '').toLowerCase()) >= 0) return true;
    const p = getComputedStyle(n).position;
    if (p === 'fixed' || p === 'sticky') return true;
  }
  return false;
};
const __topAt = (e) => {
  let r = e.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return undefined;
  const inView = (r) => {
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    return x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight;
  };
  if (!inView(r)) {
    window.scrollTo({ left: Math.max(0, window.scrollX + r.left + r.width / 2 - window.innerWidth / 2), top: Math.max(0, window.scrollY + r.top + r.height / 2 - window.innerHeight / 2), behavior: 'instant' });
    r = e.getBoundingClientRect();
    if (!inView(r)) return undefined;
  }
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  // Through the open roots: a dev-tools overlay's fixed layer lives in there.
  const t = __over(x, y);
  if (!t) return undefined;
  if (__within(t, e)) return null;
  if (t.tagName === 'LABEL' && t.control === e) return null;
  if (__within(e, t)) return undefined;
  return t;
};
const __hitBase = () => {
  const m = new Set();
  for (const e of Array.from(document.querySelectorAll(__CONTROLS))) {
    if (!__vis(e)) continue;
    if (__topAt(e) === null) m.add(e);
  }
  return m;
};
const __covered = (e) => {
  if (!e.isConnected || !__vis(e)) return null;
  const t = __topAt(e);
  if (!t || __fixedish(t)) return null;
  return t;
};
const __compare = async (base, tol, clipDetail, coverDetail, max) => {
  const look = () => {
    const clip = [];
    for (const [e, b] of base.clip) if (__clipLost(e, b, tol)) clip.push(e);
    const cover = [];
    for (const e of base.hit) { const t = __covered(e); if (t) cover.push([e, t]); }
    return { clip, cover };
  };
  await __frames();
  let first = look();
  if (first.clip.length || first.cover.length) {
    await __pause(150);
    await __frames();
    const again = look();
    const stillClip = new Set(again.clip);
    const stillCover = new Map(again.cover);
    first = { clip: first.clip.filter((e) => stillClip.has(e)), cover: first.cover.filter(([e]) => stillCover.has(e)).map(([e]) => [e, stillCover.get(e)]) };
  }
  const hits = [];
  for (const e of first.clip) {
    if (hits.length >= max) break;
    hits.push({ selector: __sel(e), html: __html(e), detail: clipDetail });
  }
  for (const [e, t] of first.cover) {
    if (hits.length >= max) break;
    hits.push({ selector: __sel(e), html: __html(e), detail: coverDetail.replace('{by}', __sel(t)) });
  }
  return hits;
};
`;

// 1.4.4 Resize Text: enlarge text to 200% and detect actual LOSS OF CONTENT — text the
// stress clips that the normal rendering showed, or a control it slides under another element.
// (A mere horizontal scrollbar at 200% text is NOT a 1.4.4 failure — 2D reflow is 1.4.10 — so
// we do not flag page-level horizontal scroll here; only content the user can no longer read.)
// Self-contained: the baseline, the stress and its undoing all happen inside the one evaluate.
export const REFLOW_ZOOM_PROBE = `(async () => { ${PRELUDE} ${STRESS_LIB} ${DOUBLE_TEXT}
  const sx = window.scrollX, sy = window.scrollY;
  const base = { clip: __clipBase('p,li,h1,h2,h3,h4,h5,h6,td,th,button,a,label,span,div'), hit: __hitBase() };
  window.scrollTo({ left: sx, top: sy, behavior: 'instant' });
  const undoText = __double();
  const back = __putBack(() => { undoText(); window.scrollTo({ left: sx, top: sy, behavior: 'instant' }); });
  try {
    return await __compare(base, 6,
      'Texte tronqué/masqué à 200 % alors qu\\'il était entièrement visible au rendu normal — perte de contenu au zoom.',
      'Contrôle recouvert par {by} à 200 % alors qu\\'il ne l\\'était pas au rendu normal — chevauchement, le contrôle n\\'est plus atteignable à cet endroit.',
      12);
  } finally {
    back();
  }
})()`;

/** The text alone at 200 %: the size every relative unit starts from, doubled, until it is undone.
 *  Answers how many texts kept their size, being written in pixels. */
export const ZOOM_TEXT_STEP = `(async () => { ${PRELUDE} ${FRAMES} ${REACH_LIB} ${DOUBLE_TEXT}
  const base = window.__u11yLossBase;
  const before = new Map();
  for (const m of base.found.values()) if (!m.control && !m.away) before.set(m.e, parseFloat(getComputedStyle(m.e).fontSize));
  base.undoText = __double();
  await __frames();
  let fixed = 0;
  for (const [e, size] of before) if (parseFloat(getComputedStyle(e).fontSize) < size * 1.5) fixed++;
  return fixed;
})()`;

/** The root element as it was, to the attribute. */
export const ZOOM_TEXT_UNDO_STEP = `(() => {
  const base = window.__u11yLossBase;
  if (base && base.undoText) base.undoText();
  return true;
})()`;

// 1.4.12 Text Spacing override (line-height 1.5, letter 0.12em, word 0.16em, p 2em).
export const TEXT_SPACING_CSS =
  "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }";

/** THE TEXT-SPACING BASELINE, recorded BEFORE the override is injected.
 *
 *  The override is a stylesheet the CALLER injects (`addStyleTag`, whose capability is checked
 *  apart), so the probe cannot take its own « before » the way the zoom probe does. This step
 *  takes it and parks it on `window`; `TEXT_SPACING_PROBE` reads it once the stylesheet is in
 *  and throws without it — a comparison with nothing is not a measurement, and must surface as a
 *  skipped criterion rather than as a clean page. */
export const TEXT_SPACING_BASELINE_STEP = `(() => { ${PRELUDE} ${STRESS_LIB}
  const sx = window.scrollX, sy = window.scrollY;
  window.__u11ySpacingBase = { clip: __clipBase('p,li,span,a,button,h1,h2,h3,h4,h5,h6,td,th,label,div'), hit: __hitBase() };
  window.scrollTo({ left: sx, top: sy, behavior: 'instant' });
  return true;
})()`;

export const TEXT_SPACING_PROBE = `(async () => { ${PRELUDE} ${STRESS_LIB}
  const base = window.__u11ySpacingBase;
  delete window.__u11ySpacingBase;
  if (!base) throw new Error('ultra11y: the text-spacing baseline was not recorded before the override, so nothing can be compared');
  const sx = window.scrollX, sy = window.scrollY;
  const back = __putBack(() => window.scrollTo({ left: sx, top: sy, behavior: 'instant' }));
  try {
    // No criterion id in the text: every rendering already names the criterion this finding
    // belongs to, and a hard-coded « 1.4.12 » is a WCAG number appearing inside a deliverable
    // that may be keyed on another standard entirely.
    return await __compare(base, 2,
      'Texte tronqué/masqué sous l\\'espacement de texte imposé alors qu\\'il était entièrement visible au rendu normal — perte de contenu.',
      'Contrôle recouvert par {by} sous l\\'espacement de texte imposé alors qu\\'il ne l\\'était pas au rendu normal — chevauchement, le contrôle n\\'est plus atteignable à cet endroit.',
      20);
  } finally {
    back();
  }
})()`;

/** WHAT IS DRAWN OF A CONTROL, read before focus and under it: the difference is the indicator.
 *
 *  DRAWN, not declared (#260). `outline: none` keeps an outline colour, which the browser changes on
 *  focus; a border of no width has one as well. Compared raw, a button without any indicator was
 *  « changed ». Each property therefore counts only when it paints something.
 *
 *  THE INDICATOR MAY NOT BE ON THE ELEMENT. RGAA 10.7.1 accepts « un style du focus défini par
 *  l'auteur [qui] est visible », and authors put it on a wrapper (:focus-within outlining a card), on
 *  the element beside it (input:focus + .label), on what it holds (a:focus img, unless that holds
 *  controls of its own), or on the generated boxes of any of them: each is looked at apart.
 *
 *  NOR IS WHAT HIDES IT ALWAYS ITS STYLE. A ring may be there in full, hidden until the focus comes: out
 *  of sight (visibility, opacity, display), reduced to nothing (a scale, a clip, a box without a width)
 *  or slid out of its control. What nobody sees is drawn as nothing, so that showing it is a change and
 *  repainting it is none.
 *
 *  WHAT MOVES BY ITSELF IS READ AT ONE SAME INSTANT. Two readings of a button that pulses differ
 *  whether it has the focus or not, and a button left out of the comparison because it pulses was
 *  accused with its indicator in plain sight. So every animation is put for the length of a reading,
 *  which the page does not see, where it ends, or where it starts when it never does. Focus starting
 *  an endless animation is a change; one that only a scroll moves cannot be put anywhere, and what
 *  it draws is not compared. */
const FOCUS_PAINT = `
const __stuck = new Set();
const __still = (read) => {
  const held = [];
  __settle();
  for (const a of __anims()) {
    if ((typeof CSSTransition !== 'undefined' && a instanceof CSSTransition) || a.playState === 'finished') continue;
    const at = a.currentTime;
    try {
      if (typeof at !== 'number') throw new Error('not on the clock');
      const end = a.effect.getComputedTiming().endTime;
      a.currentTime = Number.isFinite(end) ? end : 0;
      held.push([a, at]);
    } catch { if (a.effect && a.effect.target) __stuck.add(a.effect.target); }
  }
  __settle();
  try { return read(); } finally { for (const [a, at] of held) a.currentTime = at; __settle(); }
};
const __unseen = (c) => !c || c === 'transparent' || /^rgba\\(.*, 0\\)$|\\/ 0\\)$/.test(c);
// Is nothing of this box on the screen, whatever its colours?
const __hiddenBox = (s, pseudo) => {
  if (s.display === 'none' || (!pseudo && s.display === 'contents') || s.visibility !== 'visible' || parseFloat(s.opacity) === 0 || /\\bopacity\\(0\\)/.test(s.filter)) return true;
  // An inline box is never transformed.
  if (s.display !== 'inline') {
    if (s.scale && s.scale.split(' ').slice(0, 2).some((n) => parseFloat(n) === 0)) return true;
    const m = s.transform === 'none' ? null : new DOMMatrix(s.transform);
    if (m && Math.abs(m.a * m.d - m.b * m.c) < 1e-6) return true;
  }
  const cut = /^(?:absolute|fixed)$/.test(s.position) && /^rect\\(([^)]*)\\)$/.exec(s.clip);
  const [top, right, bottom, left] = cut ? cut[1].split(/,? +/).map(parseFloat) : [];
  if (bottom <= top || right <= left) return true;
  const inset = /^inset\\(((?:[\\d.]+% ?|0px ?)+)(?:round .*)?\\)$/.exec(s.clipPath);
  const [t, r = t, b = t, l = r] = inset ? inset[1].trim().split(' ').map(parseFloat) : [];
  return t + b >= 100 || r + l >= 100 || /^(?:circle|ellipse)\\(0(?:px|%)?[ )]/.test(s.clipPath);
};
// The shadows that show: one with a colour, and with an offset, a blur or a spread.
const __shadows = (s) => (s.boxShadow === 'none' ? [] : s.boxShadow.split(/, (?![^(]*\\))/)).filter((one) => {
  const colour = (/^[a-z]+\\([^)]*\\)/.exec(one) || [''])[0];
  return !__unseen(colour) && /[1-9]/.test(one.slice(colour.length));
});
// Has a generated box any surface for its background to show on?
const __surface = (s) => ['width', 'height'].every((side) => {
  const [a, b] = side === 'width' ? ['Left', 'Right'] : ['Top', 'Bottom'];
  // An inline box says « auto », and has the width of its text.
  const size = side === 'width' && s.display === 'inline' && s.content === '""' ? 0 : parseFloat(s[side]);
  return isNaN(size) || size + [s['padding' + a], s['padding' + b], s['border' + a + 'Width'], s['border' + b + 'Width']].reduce((sum, n) => sum + (parseFloat(n) || 0), 0) > 0;
});
const __paint = (e, pseudo) => {
  const s = getComputedStyle(e, pseudo);
  if (pseudo && (!s.content || s.content === 'none' || s.content === 'normal')) return '';
  if (__stuck.has(e)) return 'moving';
  if (__hiddenBox(s, pseudo)) return '';
  const ring = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 && (s.outlineStyle === 'auto' || !__unseen(s.outlineColor));
  const shadow = __shadows(s).join(', ') || 'none';
  const ground = !pseudo || __surface(s);
  const written = !pseudo || s.content !== '""';
  const border = (side) => (parseFloat(s['border' + side + 'Width']) > 0 && !/^(none|hidden)$/.test(s['border' + side + 'Style']) && !__unseen(s['border' + side + 'Color']) ? s['border' + side + 'Width'] + ' ' + s['border' + side + 'Style'] + ' ' + s['border' + side + 'Color'] : 'none');
  return ['outline: ' + (ring ? s.outlineWidth + ' ' + s.outlineStyle + ' ' + s.outlineColor + ' ' + s.outlineOffset : 'none'), 'box-shadow: ' + shadow,
    'border: ' + ['Top', 'Right', 'Bottom', 'Left'].map(border).filter((b, i, all) => all.indexOf(b) === i).join(' / '), 'background: ' + (!ground || __unseen(s.backgroundColor) ? 'none' : s.backgroundColor) + (!ground || s.backgroundImage === 'none' ? '' : ' ' + [s.backgroundImage, s.backgroundSize, s.backgroundPosition].join(' ')),
    'color: ' + (!written || __unseen(s.color) ? 'none' : s.color), 'text-decoration: ' + (s.textDecorationLine === 'none' ? 'none' : s.textDecorationLine + ' ' + s.textDecorationStyle + ' ' + s.textDecorationThickness + ' ' + s.textDecorationColor),
    'font: ' + s.fontWeight + ' ' + s.fontSize, 'text-shadow: ' + s.textShadow, 'transform: ' + [s.transform, s.translate, s.rotate, s.scale].join(' '), 'clip: ' + s.clip + ' ' + s.clipPath, 'opacity: ' + s.opacity, 'filter: ' + s.filter, 'fill: ' + s.fill + ' ' + s.stroke,
    'animation: ' + (/infinite/.test(s.animationIterationCount) ? s.animationName : 'none')].concat(pseudo ? 'content: ' + s.content : []).join('; ');
};
// « read »: what was already read at this same instant. Most controls of a page are held by the same boxes.
const __drawn = (e, read = new Map()) => {
  const all = (x) => {
    if (!x) return '';
    if (!read.has(x)) read.set(x, [__paint(x, null), __paint(x, '::before'), __paint(x, '::after')].join(' # '));
    return read.get(x);
  };
  // The ring of a checkbox hidden behind its label is drawn where nobody sees it. A line is seen, however thin.
  const near = (x) => { const r = x && x.getBoundingClientRect(); return r && (r.width > 4 || r.height > 4) ? all(x) : ''; };
  // Its own size as well, and that of its generated boxes: a field that widens, a line that grows
  // or comes from the side under a link. Nobody else's: theirs follows whatever the page does. Nor the size of what holds a
  // picture, which may load while Tab goes by.
  const box = e.getBoundingClientRect();
  const grown = ['::before', '::after'].map((p) => { const s = getComputedStyle(e, p); return !__paint(e, p) || __stuck.has(e) ? '' : s.width + ' ' + s.height + (s.position === 'absolute' && getComputedStyle(e).position !== 'static' ? ' ' + s.left + ' ' + s.top : ''); });
  const size = !__stuck.has(e) && !e.querySelector('img,video,iframe') ? Math.round(box.width) + ' ' + Math.round(box.height) : '';
  const out = { self: [all(e), size].concat(grown).join(' # '), next: near(e.nextElementSibling), previous: near(e.previousElementSibling), inside: e.localName !== 'label' && e.querySelector('a[href],button,input,select,textarea,[tabindex]') ? '' : Array.from(e.querySelectorAll('*')).concat(__shadow(e) ? Array.from(__shadow(e).querySelectorAll('*')) : []).slice(0, 12).map(near).join(' @ ') };
  // Four boxes around it, and at any depth the components that hold it and the boxes it is shown in
  // there. The other boxes, further out, are read as well but told apart (far): what changes there may be
  // the indicator or not, and only when nothing changed anywhere is there none.
  let left = 4;
  __around(e).forEach((up, i) => {
    const tree = up.getRootNode();
    const own = tree === document || tree === e.getRootNode();
    if (up.localName !== 'slot') out[(left > 0 || !own || __shadow(up) ? 'up' : 'far') + i] = all(up);
    if (own) left--;
  });
  return out;
};
const __around = (e) => { const out = []; for (const n of __climb(__up(e), __up)) { if (n === document.body || n === document.documentElement) break; out.push(n); } return out; };
const __look = (e) => __paint(e, null).split('; ').slice(0, 4).map((p) => p.slice(0, 90)).join('; ');
// The box that hides the whole of a ring drawn outside its control, or null.
const __ringClipped = (e, rest, now) => {
  const part = (v, i) => v.split(' # ')[0].split('; ')[i];
  const rows = now.split(' # ')[0].split('; ').length;
  for (let i = 1; i < rows; i++) if (i !== 1 && part(rest, i) !== part(now, i)) return null;
  if (rest.split(' # ').slice(1).join() !== now.split(' # ').slice(1).join()) return null;
  const s = getComputedStyle(e);
  const ring = part(rest, 0) !== part(now, 0);
  const shadow = part(rest, 1) !== part(now, 1);
  if (shadow && (/inset/.test(s.boxShadow) || !/^rgba?\\([^)]*\\) 0px 0px /.test(s.boxShadow))) return null;
  if (ring && parseFloat(s.outlineOffset) < 0) return null;
  const r = e.getBoundingClientRect();
  for (const n of __around(e)) {
    const c = getComputedStyle(n);
    if (c.display === 'inline' || c.display === 'contents' || c.overflowX === 'visible' || c.overflowY === 'visible') continue;
    const b = n.getBoundingClientRect();
    const l = b.left + n.clientLeft, t = b.top + n.clientTop;
    if (r.left - l < 0.5 && r.top - t < 0.5 && l + n.clientWidth - r.right < 0.5 && t + n.clientHeight - r.bottom < 0.5) return n;
  }
  return null;
};
`;

// 2.4.7 Focus Visible — pass 1: tag each focusable + snapshot its unfocused style.
// `scope` (a CSS selector or "" for the whole document) restricts the pass — used to
// re-run it INSIDE an opened dialog whose focusables the pristine pass could not see.
//
// Custom radios/checkboxes (RGAA 10.7): the DSFR-style pattern hides the native input
// (sr-only) and paints the focus ring on its LABEL. Measuring the hidden input would
// always report "no visible change" as a false pass — so for a visually-hidden but
// focusable radio/checkbox we measure the PROXY (label[for], wrapping label, or the
// aria-labelledby target) instead, keyed by the input (which is what Tab focuses).
//
// AND THE PROXY'S PSEUDO-ELEMENTS, WHICH IS WHERE THE RING ACTUALLY IS. Having gone to
// the trouble of finding the label, reading only the label's OWN computed style measures
// the one box the design system does not paint: DSFR, GOV.UK, USWDS and Bootstrap all
// draw the control — the box, the tick, and the focus ring — in `label::before`. The
// label element itself never changes on focus, so every custom checkbox and radio came
// back "focus not visible".
//
// Measured on a real 37-page audit: TWELVE findings, all of them `<label class="fr-label">`
// proxies for DSFR checkboxes and radios, all false. Worse than noise — RGAA 10.7 is not on
// the `completeBySilence` allowlist, so one bogus NC on three pages left the criterion
// « to assess » on the thirty-four others, and no adjudication can reach it: a criterion
// already decided run-wide never enters the worklist.
//
// So `snap` reads the element and both generated boxes, and the check compares the same
// three. Symmetry is the whole contract here: comparing a two-part snapshot against a
// one-part one would report a change on every element that has a `::before` at all.
export function focusSetupExpr(scope = "", maxFocusables = PROBE_DEFAULTS.maxFocusables): string {
  const rootExpr = scope ? `document.querySelectorAll(${JSON.stringify(scope)})` : `[document.documentElement]`;
  return `(async () => { ${PRELUDE} ${FRAMES} ${FOCUS_PAINT}
  // FOCUSABLE MEANS FOCUSABLE, NOT "the six tags we thought of". This list decides which
  // elements get tagged, and since the walk may now license a conformity, an element missing
  // from it is not merely unmeasured -- it is silently cleared. A page whose only control is a
  // <summary> tagged nothing at all, so the count was zero, so the ring was "vacuously whole",
  // so 2.4.7 and 2.4.11 closed without a single Tab press.
  //
  // AND NOT iframe / audio[controls] / video[controls], which were here for one release and
  // had to come back out. They are genuinely focusable, but their focus lives in another
  // document: everything below reads the PARENT'S activeElement, which stays the host element
  // press after press while the user tabs through the controls inside. The trap walk reads
  // exactly that as a cage, so an ordinary page with a video player, a payment frame, a map or
  // a support widget was reported as a bloquant 2.1.2 -- a blocker manufactured out of our own
  // blindness, able to fail somebody else's gate. The measurement we cannot make is not a
  // finding; Tab still crosses them, the walk still records that it crossed something it never
  // measured, and the page is not cleared either.
  // (No backticks in this comment: it lives inside a template literal.)
  const sel = 'a[href],area[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[contenteditable]:not([contenteditable="false"]),[tabindex]:not([tabindex="-1"]),[role=button]:not([disabled])';
  // What counts as drawn, where it is looked for, and what is done of animations: FOCUS_PAINT.
  // Visually-hidden radio/checkbox → measure its visible label/proxy, not the input.
  const proxyFor = (e) => {
    const type = (e.getAttribute('type') || '').toLowerCase();
    const custom = e.tagName === 'INPUT' && (type === 'radio' || type === 'checkbox') && !__vis(e);
    if (!custom) return __vis(e) ? e : null;
    const tree = e.getRootNode();
    let p = null;
    if (e.id) { try { p = tree.querySelector('label[for="' + (window.CSS && CSS.escape ? CSS.escape(e.id) : e.id) + '"]'); } catch (_) {} }
    if (!p) p = e.closest('label');
    if (!p) { const lb = (e.getAttribute('aria-labelledby') || '').split(/\\s+/)[0]; if (lb) p = tree.getElementById ? tree.getElementById(lb) : null; }
    return (p && __vis(p)) ? p : null;
  };
  // Fresh authoritative pass: drop any tags a previous (whole-document or dialog) pass left.
  for (const tree of __roots()) for (const el of Array.from(tree.querySelectorAll('[data-u11y-f],[data-u11y-fp]'))) { el.removeAttribute('data-u11y-f'); el.removeAttribute('data-u11y-fp'); }
  const roots = ${rootExpr};
  const focusables = [];
  let total = 0;
  for (const root of Array.from(roots)) {
    if (root.matches && root.matches(sel)) focusables.push(root);
    // The controls of a component are controls of the page: its open root is read as well.
    for (const tree of __roots(root)) for (const e of Array.from(tree.querySelectorAll(sel))) {
      // A frame stays out whatever attribute it carries: what moves in it cannot be seen from here.
      if (!/^(iframe|frame|object|embed)$/.test(e.localName)) focusables.push(e);
    }
  }
  // THE REST STATE IS THE UNFOCUSED STATE, and an element focused at load is not at rest. An
  // autofocus field (a login form's username, #184) was photographed with its ring already on,
  // so the comparison after Tab saw no change and reported a decisive « focus not visible » on
  // a ring that was plainly there. Blur whatever holds focus, let the page repaint (and finish
  // any focus transition, whose mid-flight value is neither state), snapshot, then hand focus
  // back so the walk starts where a keyboard user would.
  // NOT INSIDE AN OPENED DIALOG: the scoped pass runs on a dialog this tool opened, and blurring
  // its focused control is exactly what closes a menu or a popover listening on focusout. There
  // the focused element is simply recorded as not at rest, and never accused.
  // (No backticks in this comment: it lives inside a template literal.)
  const held = __active();
  const focusedHeld = !!(held && held !== document.body && held !== document.documentElement);
  const blurred = ${scope ? "false" : "true"} && focusedHeld && typeof held.blur === 'function';
  const giveBack = blurred && __putBack(() => { if (__active() !== held) { try { held.focus({ preventScroll: true }); } catch (_) {} } });
  try {
  if (blurred) {
    try { held.blur(); } catch (_) {}
    await __frames();
  }
  // A page that pulls focus straight back (a focus handler, a trap) leaves nothing at rest to
  // compare with: that element is recorded as such, and the check refuses to accuse it.
  const stillHeld = focusedHeld && __active() === held ? held : null;
  window.__u11yF = {};
  window.__u11yStops = null; // a walk measures its own state: a journey replays several in one page
  let n = 0;
  // Seen as it is now, or at the instant everything is read at: what is fading in is there too.
  const shown = new Map(focusables.map((e) => [e, proxyFor(e)]));
  const read = new Map();
  __still(() => { for (const e of focusables) {
    const proxy = shown.get(e) || proxyFor(e);
    if (!proxy) continue;
    const key = 'k' + n;
    total++;
    if (n >= ${maxFocusables}) continue; // tagged the cap; keep COUNTING so the caller knows it was cut
    e.setAttribute('data-u11y-f', key);
    proxy.setAttribute('data-u11y-fp', key);
    const focusedAtRest = !!stillHeld && (stillHeld === e || stillHeld === proxy || __within(stillHeld, e));
    window.__u11yF[key] = { at: proxy, rest: __drawn(proxy, read), sel: __sel(proxy), html: __html(proxy), ...(focusedAtRest ? { focusedAtRest: true } : {}) };
    n++;
  } });
  return { n: n, total: total };
  } finally { if (giveBack) giveBack(); }
})()`;
}

// Pass 2 (after each Tab): is the active element a tagged focusable whose focus PROXY
// (itself, or its label for a custom control) is UNCHANGED vs the unfocused snapshot?
// If so, focus produced no visible indicator.

export const FOCUS_CHECK_PROBE = `(() => { ${PRELUDE} ${FOCUS_PAINT}
  // What the setup laid down went with its document.
  if (!window.__u11yF) return { gone: true };
  const e = __active();
  // FOCUS LEFT THE DOCUMENT — the normal end of a tab ring, and nothing to measure.
  if (!e || e === document.body || e === document.documentElement) return null;
  // A FRAMEWORK'S DEV-TOOLS OVERLAY is not the product (#127): Next's <nextjs-portal> holds a
  // focusable button in its shadow root, and counting it as an untagged stop refused every page
  // captured under a dev server. Not compared, not counted; the walk goes on.
  if (__devTool(e)) return { devTools: true, key: '', changed: true, selector: '', html: '' };
  const key = e.getAttribute && e.getAttribute('data-u11y-f');
  // FOCUS IS ON SOMETHING THE SETUP NEVER TAGGED, which is a different fact entirely and used
  // to be reported as the same one. A skip link revealed only on focus, a widget that moves
  // focus into a node the selector does not match -- Tab crossed it, nothing measured it, and
  // the walk went on to call itself whole. The caller needs to know the ring contained an
  // element it cannot speak for. A frame and a component whose root is closed are such elements:
  // Tab moves inside, and all that shows is the box around.
  // (No backticks here: this lives inside a template literal.)
  if (!key || !window.__u11yF[key] || __shut(e)) return { untagged: true, key: '', changed: true, selector: __sel(e), html: '' };
  const rec = window.__u11yF[key];
  const proxy = rec.at && rec.at.isConnected ? rec.at : e;
  // The ring of the control Tab just left may still be fading out beside this one, and its own may
  // not be drawn yet: neither is the state to compare, and __still settles both.
  return __still(() => {
    const now = __drawn(proxy);
    const moved = Object.keys(now).filter((k) => now[k] !== rec.rest[k]);
    const far = moved.filter((k) => /^far/.test(k));
    const changed = moved.filter((k) => !/^far/.test(k));
    // FOCUSED AT LOAD AND NEVER LET GO: the setup could not photograph this element unfocused
    // (the page pulled focus back, or the pass ran inside an opened dialog), so its « rest » is
    // its focused look and an unchanged read proves nothing. Unmeasured, never accused (#184).
    // Nor is one drawn by something only a scroll moves, when nothing else changed.
    // (No backticks in this comment: it lives inside a template literal.)
    const moving = Object.keys(now).some((k) => !/^far/.test(k) && /(^|[#@] )moving/.test(now[k]));
    if (!changed.length && (rec.focusedAtRest || moving)) return { key: key, changed: true, unmeasured: rec.focusedAtRest ? 'held' : 'moving', selector: rec.sel, html: rec.html };
    const out = { key: key, changed: changed.length > 0, selector: rec.sel, html: rec.html };
    if (__blank(e)) out.blank = true;
    if (!out.changed) {
      out.look = __look(proxy);
      if (far.length) out.far = __sel(__around(proxy)[Number(far[0].slice(3))]);
    }
    // A ring drawn outside a box that fills what clips it is in the styles and nowhere on the screen.
    else if (changed.every((k) => k === 'self') && __ringClipped(proxy, rec.rest.self, now.self)) out.clippedBy = __sel(__ringClipped(proxy, rec.rest.self, now.self));
    return out;
  });
})()`;

// 2.4.11 Focus Not Obscured (Minimum) — pass 2', run after the same Tab press as the
// focus-visible check, on the same tagged ring.
//
// THE CRITERION, from its own wording: « When a user interface component receives keyboard
// focus, the component is not ENTIRELY hidden due to author-created content. » Three things
// follow, and each one is a way to get this wrong:
//
//   • ENTIRELY, not partially. A sticky header covering the top half of a focused button
//     satisfies 2.4.11 (it is 2.4.12 Focus Not Obscured (Enhanced), AAA, that forbids any
//     obscuring). So a single visible point anywhere on the component is a pass, which is why
//     this samples a grid rather than testing the centre.
//   • AUTHOR-CREATED CONTENT. Scrolled out of the viewport is not this criterion — the browser
//     scrolls focus into view, and content below the fold is not "hidden by content". The
//     occluder must be something the author overlaid, so only `position: fixed` and `sticky`
//     ancestors count: the sticky headers, the cookie banners and the floating action bars
//     the Understanding document names.
//   • The component's OWN subtree does not obscure it. An icon inside a button is the topmost
//     element over the button's centre on every well-built page in existence; reading that as
//     occlusion would fail everything.
//
// `elementsFromPoint` is what makes this measurable: it returns the whole hit-test stack at a
// point, so "is any part of me on top anywhere?" is answered without guessing at z-index,
// transforms or stacking contexts — the three things that make a computed-style approach wrong.
export const FOCUS_OBSCURED_PROBE = `(() => { ${PRELUDE}
  const e = __active();
  if (!e || e === document.body || e === document.documentElement) return null;
  const key = e.getAttribute && e.getAttribute('data-u11y-f');
  if (!key) return null;
  const r = e.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;         // nothing to obscure
  const vw = window.innerWidth, vh = window.innerHeight;
  // Sample a 5×5 grid inset by a pixel, keeping only points inside the viewport. A component
  // scrolled off-screen leaves no sampleable point and is NOT reported: out of view is not
  // obscured, and the criterion is about content laid over it.
  const xs = [0.02, 0.25, 0.5, 0.75, 0.98], pts = [];
  for (const fx of xs) for (const fy of xs) {
    const x = r.left + r.width * fx, y = r.top + r.height * fy;
    if (x >= 0 && y >= 0 && x < vw && y < vh) pts.push([x, y]);
  }
  if (!pts.length) return null;
  // The topmost element over a point, for each sampled point. The focused element counts as
  // visible when it — or anything inside it — is on top: an icon inside a button is the button
  // being visible, and reading that as occlusion would fail every well-built page.
  let occluder = null;
  for (const [x, y] of pts) {
    const top = __over(x, y);
    if (!top) continue;
    if (__within(top, e)) return null;      // some part of it is on top → pass
    if (!occluder) occluder = top;
  }
  if (!occluder) return null;
  // AUTHOR-CREATED OVERLAY, or nothing. Walk up from the occluder looking for the fixed/sticky
  // ancestor that puts it over the page; without one this is ordinary layout, not obscuring.
  let overlay = null;
  for (const n of __climb(occluder, __up)) {
    if (n === document.documentElement) break;
    const pos = getComputedStyle(n).position;
    if (pos === 'fixed' || pos === 'sticky') { overlay = n; break; }
  }
  if (!overlay || __devTool(overlay)) return null;
  if (__within(e, overlay)) return null;                 // it is the component's own container
  return { key: key, selector: __sel(e), html: __html(e), overlay: __sel(overlay) };
})()`;

// RGAA 12.8 — run after the same Tab press as the two checks above: is the element that HAS the
// focus drawn anywhere? Two native answers must agree before it is called hidden: the hit-test
// stack at its boxes (which leaves out what an ancestor clips) and an IntersectionObserver (which
// also answers for pointer-events: none). An element under a banner is in the stack: that is
// 2.4.11, not this. The position of the box is never the argument.
//
// "unknown", never "no", for the ways of hiding that a sound page uses as well:
//   - a box reduced to a point or clipped by its own style: the screen-reader-only technique, and
//     the sentinels of a focus trap;
//   - its OWN zero opacity: a control laid over the drawing that stands for it;
//   - a form field, whose label or styled twin is what the user sees;
//   - a link into the page itself, with no shown sibling: a skip link that never appears is 12.7.
// Each element is measured once: a second visit only returns its id.
export const FOCUS_STOP_PROBE = `(async () => { ${PRELUDE} ${FRAMES}
  const e = __active();
  if (!e || e === document.body || e === document.documentElement) return null;
  const W = window.__u11yStops || (window.__u11yStops = { ids: new WeakMap(), n: 0 });
  if (W.ids.has(e)) return { id: W.ids.get(e) };
  const id = ++W.n;
  W.ids.set(e, id);
  const opaque = (n) => !n.checkVisibility || n.checkVisibility({ opacityProperty: true, checkOpacity: true });
  const inStack = () => Array.from(e.getClientRects()).slice(0, 3).some((r) => {
    const x = (Math.max(r.left, 0) + Math.min(r.right, window.innerWidth)) / 2;
    const y = (Math.max(r.top, 0) + Math.min(r.bottom, window.innerHeight)) / 2;
    // Asked of the tree it is in: from outside, all of a component answers with its host.
    const tree = e.getRootNode();
    return (tree.elementsFromPoint ? tree : document).elementsFromPoint(x, y).some((n) => __within(n, e));
  });
  const drawn = (els) => new Promise((res) => {
    const obs = new IntersectionObserver((list) => {
      obs.disconnect();
      res(new Set(list.filter((i) => i.intersectionRatio > 0).map((i) => i.target)));
    });
    for (const n of els) obs.observe(n);
    setTimeout(() => { obs.disconnect(); res(null); }, 500);
  });
  const up = [];
  for (const n of __climb(e, __up)) { if (n === document.body || n === document.documentElement) break; if (n.localName !== 'slot') up.push(n); }
  const out = { id: id, selector: __sel(e), shown: 'yes', name: (e.getAttribute('aria-label') || __words(e).trim() || e.getAttribute('title') || e.getAttribute('name') || '').replace(/\\s+/g, ' ').trim().slice(0, 60) };
  if (!opaque(e) || !inStack()) {
    // Let whatever the focus set off finish: a skip link sliding in, a carousel following.
    const running = __anims().filter((a) => a.playState === 'running' && a.effect && up.includes(a.effect.target));
    await Promise.race([Promise.all(running.map((a) => a.finished.catch(() => 0))), new Promise((r) => setTimeout(r, 1000))]);
    __mine();
    // A smooth scroll may still be on its way: take the same step at once.
    e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    await __frames();
    if (__active() !== e) out.shown = 'unknown';
    else if (!opaque(e) || !inStack()) {
      const twins = up.map((n) => Array.from(n.parentNode ? n.parentNode.children : []).filter((s) => s !== n && s.tagName === n.tagName).slice(0, 20));
      const seen = await drawn([e].concat(twins.flat()));
      const point = up.some((n) => { const r = n.getBoundingClientRect(); return r.width <= 1 && r.height <= 1; });
      const s = getComputedStyle(e);
      const own = e.getBoundingClientRect();
      const itself = point || own.width <= 1 || own.height <= 1 || parseFloat(s.opacity) === 0 || (s.clip && s.clip !== 'auto') || (s.clipPath && s.clipPath !== 'none');
      const field = /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) || e.isContentEditable;
      const at = seen ? twins.findIndex((t) => t.some((n) => seen.has(n) && opaque(n))) : -1;
      const inPage = (e.getAttribute('href') || '').charAt(0) === '#';
      if (seen && opaque(e) && seen.has(e)) out.shown = 'yes';
      else if (!seen || itself || field || (inPage && at < 0)) out.shown = 'unknown';
      else {
        out.shown = 'no';
        out.html = (e.outerHTML || '').replace(/ data-u11y-[\\w-]+="[^"]*"/g, '').slice(0, 160);
        if (at >= 0) { out.item = __sel(up[at]); out.beside = __sel(twins[at].find((n) => seen.has(n) && opaque(n))); }
      }
    }
  }
  const shut = up.slice(1).find((n) => { const s = getComputedStyle(n); return (n.scrollLeft && s.overflowX === 'hidden') || (n.scrollTop && s.overflowY === 'hidden'); });
  if (shut) out.scrolled = __sel(shut);
  const mute = Array.from(__climb(e, __up)).find((n) => n.getAttribute('aria-hidden') === 'true');
  if (mute) out.ariaHidden = __sel(mute);
  return out;
})()`;

/** The stops of a walk that nothing showed while they had the focus, each with what came before and
 *  after it: the parameters of the `dyn-focus-hidden` message (src/messages.ts). */
export function hiddenStops(stops: readonly TabStop[] | undefined): { stop: TabStop; params: Record<string, string> }[] {
  if (!Array.isArray(stops)) return [];
  const label = (s: TabStop | undefined): string => (s ? (s.name ? `« ${s.name} »` : s.selector) : "—");
  return stops.flatMap((stop, i) =>
    stop.shown === "no"
      ? [
          {
            stop,
            params: {
              sequence: [stops[i - 1], stop, stops[i + 1]].map(label).join(" → "),
              position: String(i + 1),
              ...(stop.item && stop.beside ? { item: stop.item, beside: stop.beside } : {}),
              ...(stop.ariaHidden ? { ariaHidden: stop.ariaHidden } : {}),
            },
          },
        ]
      : [],
  );
}

// 1.4.13 Content on Hover — find triggers whose aria-describedby target is hidden, so
// hovering can reveal it. probeHover then checks it is dismissible (Escape).
export const HOVER_SETUP_PROBE = `(() => { ${PRELUDE}
  const out = [];
  let n = 0;
  let total = 0;
  for (const e of Array.from(document.querySelectorAll('[aria-describedby]'))) {
    const id = (e.getAttribute('aria-describedby') || '').split(/\\s+/)[0];
    if (!id) continue;
    const t = document.getElementById(id);
    if (!t) continue;
    // THE TRIGGER ITSELF HAS TO BE THERE. 1.4.13 is about content revealed on hover or focus,
    // and an element that is not rendered reveals nothing to anybody -- hovering it was always
    // futile, and once an unreachable trigger started withholding the criterion, that futility
    // would have turned into a page nobody could ever clear.
    if (!__vis(e)) continue;
    const s = getComputedStyle(t);
    const hidden = s.display === 'none' || s.visibility === 'hidden' || t.getBoundingClientRect().height === 0;
    if (!hidden) continue;
    total++;
    if (n >= 10) continue; // tagged ten; keep COUNTING so the caller knows what it did not see
    const key = 'h' + n;
    e.setAttribute('data-u11y-h', key);
    out.push({ key: key, target: id, selector: __sel(e) });
    n++;
  }
  for (const o of out) o.total = total;
  return out;
})()`;

export function hoverVisibleExpr(id: string, wantHidden = false): string {
  const j = JSON.stringify(id);
  return `(() => { const t = document.getElementById(${j}); if (!t) return ${wantHidden ? "true" : "false"}; const s = getComputedStyle(t); const shown = s.display !== 'none' && s.visibility !== 'hidden' && t.getBoundingClientRect().height > 0; return ${wantHidden ? "!shown" : "shown"}; })()`;
}

/** What ONE walk of the tab ring measures. Two criteria, one walk: pressing Tab through a
 *  130-element ring is the expensive part (two round-trips per press on a loaded CI runner),
 *  and both questions are asked of the same focused element at the same moment. Walking twice
 *  would double the cost of the most expensive probe in the tier to learn nothing extra. */
export interface FocusRingHits extends RingCoverage {
  /** 2.4.7 — focus produced no visible change. */
  visible: ProbeHit[];
  /** 2.4.11 — the focused component was entirely hidden behind author-created content. */
  obscured: ProbeHit[];
  /** 2.4.7 — an indicator the styles draw and that seems to be nowhere on the screen. */
  unsure: UnsureMeasure[];
  /** 12.8 — every element focus stopped on, in order, whatever the walk managed to finish. */
  tabStops: TabStop[];
}

/** DID THE WALK CROSS THE WHOLE RING?
 *
 *  Both walks below stop early in three ordinary ways — the setup pass stops tagging at
 *  `maxFocusables`, the wall-clock budget runs out mid-ring, the hit caps stop the recording
 *  — and each one used to return its partial result in the shape of a finished one. The caller
 *  then wrote 2.4.7 / 2.4.11 / 2.1.2 into `probed`, which is the field that licenses reading
 *  an empty hit list as conformity. A ring cut off at element 120 of 300 was therefore
 *  published as « measured, nothing wrong » for the 180 nobody looked at.
 *
 *  `complete` is what the caller must consult before crediting anything, and `why` is what it
 *  puts in `skipped` when it cannot. */
export interface RingCoverage {
  complete: boolean;
  /** The reason the walk stopped short. Absent exactly when `complete` is true. */
  why?: string;
}

/** What the tagging pass tagged, and how many candidates it saw.
 *
 *  It used to return the count alone, and the caller inferred truncation from
 *  `count >= maxFocusables` — which reads a page with EXACTLY 120 focusables as proof that a
 *  121st exists, and withholds a conformity the page earned. Counting past the cap answers the
 *  question directly. A producer that predates the shape returns a bare number and keeps the
 *  old conservative inference, which is the safe direction to be wrong in. */
function readSetup(raw: unknown, limits: ProbeLimits): { count: number; capped: boolean; total?: number } {
  if (typeof raw === "number") return { count: raw, capped: raw >= limits.maxFocusables };
  const o = (raw ?? {}) as { n?: number; total?: number };
  const count = o.n ?? 0;
  return { count, capped: (o.total ?? count) > count, ...(o.total !== undefined ? { total: o.total } : {}) };
}

/** The tagging pass stopped at the cap, so the ring itself is shorter than the page's. No
 *  amount of walking can reach an element the setup never tagged. */
function cappedRing(capped: boolean, limits: ProbeLimits, total?: number): string | undefined {
  return capped
    ? `the setup pass stopped tagging at ${limits.maxFocusables} focusable elements (probes.maxFocusables)${total ? ` of the ${total} this page shows` : ""}, so everything past that was never focused and never measured`
    : undefined;
}

/** THE CONTROLS TAB SHOULD STOP ON AND NEVER DID, asked when a walk comes back to one it has seen. Those
 *  are not the rest of the tagged ones: Tab passes by what is disabled, inert, folded away or outside the
 *  open modal dialog, by `tabindex="-1"` (the members of a composite widget the arrow keys go through), by
 *  a link in a text being edited, and stops once on a group of radio buttons. */
export const unvisitedExpr = (seen: Iterable<string>): string => `(() => { ${PRELUDE}
  const seen = new Set(${JSON.stringify([...seen])});
  const roots = __roots();
  const tagged = roots.flatMap((tree) => Array.from(tree.querySelectorAll('[data-u11y-f]')));
  const been = tagged.filter((e) => seen.has(e.getAttribute('data-u11y-f')));
  const open = roots.flatMap((tree) => Array.from(tree.querySelectorAll('dialog[open]'))).filter((d) => { try { return d.matches(':modal'); } catch { return false; } });
  const modal = __modal(__active()) || open[open.length - 1];
  return tagged.filter((e) => {
    if (been.includes(e) || e.matches(':disabled') || been.some((r) => __grouped(r, e)) || (modal && !__within(e, modal))) return false;
    if (!(e.checkVisibility ? e.checkVisibility({ visibilityProperty: true }) : e.getClientRects().length)) return false;
    if (e.isContentEditable ? (e.matches('a,area') || /^\\s*-/.test(e.getAttribute('tabindex') || '')) : e.tabIndex < 0) return false;
    for (const n of __climb(e, __up)) if (n.hasAttribute('inert') || (n !== e && __shadow(n) && /^\\s*-/.test(n.getAttribute('tabindex') || ''))) return false;
    return true;
  }).map(__sel);
})()`;

/** Why a walk that came round is not over yet; undefined when it went everywhere Tab goes. */
async function unreached(page: Any, seen: ReadonlySet<string>): Promise<string | undefined> {
  const left = (await page.evaluate(unvisitedExpr(seen))) as unknown;
  if (!Array.isArray(left) || !left.length) return undefined;
  return `Tab came back to where it had been while ${left.length} control(s) it should stop on were never reached (first: ${left[0]}), so nothing was measured of them`;
}
/** Why a walk stops at once: the rest of the ring went with its page, and what Tab reaches now is another's. */
const REPLACED_UNDER_TAB = "another page took the place of this one while Tab went through it, so the rest of it was never reached";
/** The stops a walk may go through again without meeting a new one, once it has come round: two laps. A page
 *  that sends Tab back once is crossed by then; one that always does would spend the budget of the others. */
const againLimit = (seen: ReadonlySet<string>): number => seen.size * 2 + 2;

export async function probeFocusVisible(
  page: Any,
  scope = "",
  limits: ProbeLimits = PROBE_DEFAULTS,
  deadline?: ProbeDeadline,
  lang: Lang = "fr",
): Promise<ProbeHit[]> {
  return (await probeFocusRing(page, scope, limits, deadline, lang)).visible;
}

export async function probeFocusRing(
  page: Any,
  scope = "",
  limits: ProbeLimits = PROBE_DEFAULTS,
  deadline?: ProbeDeadline,
  lang: Lang = "fr",
): Promise<FocusRingHits> {
  const { count, capped, total } = readSetup(await page.evaluate(focusSetupExpr(scope, limits.maxFocusables)), limits);
  // Nothing tagged in an opened dialog: there is no ring in there to cross.
  if (!count && scope) return { visible: [], obscured: [], unsure: [], tabStops: [], complete: true };
  const hits: ProbeHit[] = [];
  const unsure: UnsureMeasure[] = [];
  const obscured: ProbeHit[] = [];
  const tabStops = new Map<number, TabStop>();
  const seen = new Set<string>();
  const limit = tabPressBudget(count, limits);
  let prevKey: string | null = null;
  // Pessimistic until the ring closes. The loop running out of presses is not a normal ending
  // — `tabPressBudget` is a backstop — so this is the reason that survives when nothing
  // else sets one.
  let cutShort: string | undefined = `the walk spent its ${limit} Tab presses without the ring ever closing, so the tail of it was never reached`;
  let untagged = 0;
  let again = 0;
  let outside = "";
  const unmeasured = { held: 0, moving: 0 };
  for (let i = 0; i < limit; i++) {
    // A tab ring of 130 elements is two round-trips each on a loaded CI runner. Stopping at
    // the deadline costs the tail of the ring, which `runLiveProbes` then records.
    if (deadline?.out()) {
      cutShort = `the probe budget of ${limits.budgetMs}ms ran out after ${seen.size} of the ${count} focusable elements — the rest of the ring was never focused`;
      break;
    }
    await page.keyboard.press("Tab");
    const r = (await page.evaluate(FOCUS_CHECK_PROBE)) as {
      gone?: boolean;
      key: string;
      changed: boolean;
      selector: string;
      html: string;
      untagged?: boolean;
      devTools?: boolean;
      unmeasured?: "held" | "moving";
      look?: string;
      far?: string;
      clippedBy?: string;
      blank?: boolean;
    } | null;
    if (r?.gone) return { visible: hits, obscured, unsure, tabStops: [...tabStops.values()], complete: false, why: REPLACED_UNDER_TAB };
    if (typeof r?.key !== "string") {
      // Nothing was tagged and Tab stops nowhere: the page has no ring, and that is a whole measure.
      // Pressed all the same, because a page whose only control is in a frame tags nothing either.
      if (!count) {
        cutShort = undefined;
        break;
      }
      continue;
    }
    if (r.devTools) continue;
    // Third question on the same element, asked of the untagged ones too: the tagging pass leaves
    // out what is transparent, which is how some sliders hide the slides that are not shown.
    let hidden = false;
    if (!deadline?.out()) {
      const { id, ...stop } = ((await page.evaluate(FOCUS_STOP_PROBE).catch(() => null)) ?? {}) as Partial<TabStop> & { id?: number };
      if (typeof id === "number" && stop.selector) tabStops.set(id, stop as TabStop);
      hidden = stop.shown === "no";
    }
    // Tab landed on a focusable the setup never tagged. Nothing here can be measured, and the
    // walk must not later claim it crossed the whole ring: a skip link that only appears on
    // focus is exactly the control this criterion is about.
    if (r.untagged) {
      untagged++;
      outside ||= r.selector;
      if (!count) {
        cutShort = undefined; // said below, and there is nothing else to walk to
        break;
      }
      continue;
    }
    // STAYING PUT IS NOT WRAPPING ROUND, and reading it as such ended this walk early.
    //
    // A native multi-segment editor holds focus across several presses — `input[type=date]`
    // has four tab stops (day, month, year, picker) and `datetime-local` seven, all reported
    // as the same element. The wrap test below saw that repeat, concluded the ring had come
    // full circle, and stopped: on tests/fixtures/realworld/contact.html the walk ended on the
    // FIRST date field, 18 of 34 focusables in, and every control after it went unmeasured —
    // while `pageCoverage.scs` went on claiming 2.4.7 was measured for the whole page. Silent
    // under-coverage is the one outcome this engine must never produce.
    //
    // A wrap is returning to a key seen EARLIER in the walk. Being on the key we were already
    // on is the control eating a keystroke, and the loop's own `limit` still bounds it.
    if (r.key === prevKey) {
      // Unless nothing can be read in it: Tab may be going through what a closed root holds.
      if (r.blank) {
        untagged++;
        outside ||= r.selector;
      }
      continue;
    }
    if (seen.has(r.key)) {
      // Wrapped around the tab ring: it is closed, and the walk whole, unless a control is still to be
      // reached. A page that sends Tab back once goes on at the next lap.
      cutShort = seen.size < count ? await unreached(page, seen) : undefined;
      if (!cutShort || ++again > againLimit(seen)) break;
      prevKey = r.key;
      continue;
    }
    again = 0;
    seen.add(r.key);
    prevKey = r.key;
    // Crossed, but nothing sound to compare it with (FOCUS_CHECK_PROBE).
    if (r.unmeasured) unmeasured[r.unmeasured]++;
    // Nothing shows the element itself: that is the order of focus to repair (tabStops, 12.8), and
    // saying its ring is missing would send somebody to draw one out of sight. It clears nothing.
    const { selector, html } = r;
    const say = (
      id: "dyn-focus-no-indicator" | "dyn-focus-clipped" | "dyn-focus-unseen" | "dyn-focus-far",
      params: Record<string, string | number>,
    ): ProbeHit => {
      const msg = { id, params: { ...params, stop: seen.size } };
      return { selector, html, detail: resolveMessage({ message: "", msg }, lang), msg };
    };
    if (hidden) unsure.push({ sc: "2.4.7", ...say("dyn-focus-unseen", {}) });
    else if (!r.changed && r.far) unsure.push({ sc: "2.4.7", ...say("dyn-focus-far", { by: r.far }) });
    else if (!r.changed) hits.push(say("dyn-focus-no-indicator", { look: r.look ?? "" }));
    else if (r.clippedBy) unsure.push({ sc: "2.4.7", ...say("dyn-focus-clipped", { by: r.clippedBy }) });
    // Same focused element, same moment, second question. Evaluated after the visibility
    // check so a page with neither defect costs one extra round-trip per tab stop and no
    // second walk.
    if (obscured.length < 20 && !deadline?.out()) {
      const o = (await page.evaluate(FOCUS_OBSCURED_PROBE)) as { selector: string; html: string; overlay: string } | null;
      if (o) {
        obscured.push({
          selector: o.selector,
          html: o.html,
          detail: `Le composant qui reçoit le focus clavier est entièrement masqué par un contenu ajouté par l'auteur (${o.overlay}) — il est impossible de voir où l'on se trouve au clavier.`,
        });
      }
    }
    if (hits.length >= 20 && obscured.length >= 20) {
      cutShort = `both recording caps filled at ${seen.size} of the ${count} focusable elements — enough was found to fail the page, not enough to clear the rest of it`;
      break;
    }
  }
  // …unless every tagged element was in fact visited. A ring that never wraps because focus
  // left the document for good was still crossed end to end, and refusing it a verdict on the
  // shape of its ending would withhold a measurement that really happened.
  if (cutShort && seen.size >= count) cutShort = undefined;
  const why =
    cappedRing(capped, limits, total) ??
    cutShort ??
    (untagged > 0
      ? `Tab crossed ${untagged} element(s) the tagging pass never matched${outside ? ` (first: ${outside})` : ""} — what a frame or a closed shadow root holds, or a control focusable in the browser but not by this selector (a skip link revealed on focus, a widget moving focus into an untagged node). They were never compared, so this page is not cleared`
      : unmeasured.held > 0
        ? `${unmeasured.held} element(s) held focus from page load and could not be photographed unfocused (the page pulled focus straight back), so their focus indicator was never compared and this page is not cleared`
        : unmeasured.moving > 0
          ? `${unmeasured.moving} element(s) are drawn by an animation that follows the scroll, which cannot be held still, and nothing else in them changed with the focus: whether they show it was not measured`
          : undefined);
  return { visible: hits, obscured, unsure, tabStops: [...tabStops.values()], complete: !why, ...(why ? { why } : {}) };
}

// HOW MANY TAB STOPS ONE NATIVE CONTROL LEGITIMATELY HOLDS.
//
// A date field is not one tab stop. Chromium splits `input[type=date]` into day, month, year
// and the picker button, and Tab walks them one by one WITHOUT leaving the element — so
// `document.activeElement` is unchanged for several presses on a page with nothing wrong with
// it. MEASURED in Chromium, presses needed before focus leaves the input:
//
//     text · number · color · range · file   1
//     month · week                           3
//     date · time                            4
//     datetime-local                         7
//
// The trap walk confirmed over three presses, so `date`, `time` and `datetime-local` were all
// reported as keyboard traps — a `bloquant` 2.1.2 non-conformity, raised on a plain date field
// that any keyboard user tabs straight through. Found on tests/fixtures/realworld/contact.html,
// which carries two ordinary `<input type="date">`.
//
// The budget is read from the ELEMENT rather than raised to a constant: a bigger magic number
// would still be wrong for the next composite control, and it would make every genuine trap
// four presses slower to confirm. `+1` over the measured figure so the confirmation ends on a
// press that really did leave.
export const NATIVE_SEGMENT_STOPS: Record<string, number> = {
  date: 5,
  time: 5,
  "datetime-local": 8,
  month: 4,
  week: 4,
};

/** THE PRESS BUDGET OF A TAB WALK, which is not the same number as the ring's length.
 *
 *  Both walks below bounded themselves at `count + 2` PRESSES while `count` counts ELEMENTS,
 *  and the two only agree on a page where every control is crossed in one press. A composite
 *  native editor costs up to seven (see NATIVE_SEGMENT_STOPS), so a form with a handful of date
 *  fields ran the budget out before the end of the ring — and stopped measuring without saying
 *  so, which is the same silent under-coverage the wrap test used to produce.
 *
 *  The ceiling is generous because it is a BACKSTOP, not a schedule: `seen` stops the walk as
 *  soon as the ring closes, `hits` caps what is recorded, and `deadline` bounds the wall clock.
 *  What this number must never do is stop a walk that still had ring left to cross. */
function tabPressBudget(count: number, limits: ProbeLimits): number {
  return Math.min(count * 2 + 20, limits.maxFocusables * 2 + 20);
}

// 2.1.2 No Keyboard Trap — where the ACTIVE element is, and whether it is still inside the
// page. `focusSetupExpr` has already tagged the focusable ring with `data-u11y-f`; this reads
// the tag back, so the walk below identifies an element without re-querying the document on
// every step.
//
// `null` means focus has left the ring — body, documentElement, or nothing at all, which is
// what Playwright reports once Tab hands focus back to the browser chrome. That is the NORMAL
// end of a tab ring, never a trap, and conflating the two would report every well-behaved page.
//
// `tagged` decides whether the caller may COMPARE two observations. An element the setup pass
// never tagged is identified by its selector alone, and a selector is not an identity: two links
// in the same list share one, so a walk that compared them would report a trap on a page whose
// focus was moving perfectly well. Untagged means « cannot accuse ».
export const FOCUS_WHERE_PROBE = `(() => { ${PRELUDE}
  if (!window.__u11yF) return { gone: true };
  const e = __active();
  if (!e || e === document.body || e === document.documentElement) return null;
  if (__devTool(e)) return null; // dev tooling, not the product (#127)
  // Behind a closed root Tab moves and its host does not: nothing to hold against it.
  const key = !__shut(e) && !__blank(e) && e.getAttribute && e.getAttribute('data-u11y-f');
  const stops = ${JSON.stringify(NATIVE_SEGMENT_STOPS)};
  const type = e.tagName === 'INPUT' ? (e.getAttribute('type') || 'text').toLowerCase() : '';
  // The only stop of an open modal dialog: Tab has nowhere else to go, as on a page with one control.
  const modal = __modal(e);
  return { key: key || __sel(e), tagged: !!key, selector: __sel(e), html: __html(e), segments: stops[type] || 1, alone: !!modal && __stops(modal).length < 2 };
})()`;

/** RGAA 12.9 / WCAG 2.1.2 — can the keyboard always LEAVE?
 *
 *  The one rendering criterion this tool documented as measured by no tier at all (see
 *  src/report.ts NEEDS_RENDERING), and the reason RGAA 12.9 reached a paid adjudicator on every
 *  run carrying nothing but a React `preventDefault` line to rule on. A trap is not a property
 *  of the source; it is a property of the tab ring, and the tab ring only exists in a browser.
 *
 *  The measurement is deliberately narrow, because a wrong NC here is expensive: focus is
 *  TRAPPED when Tab is pressed and the active element does not change, on a page that has more
 *  than one focusable — confirmed over `confirmPresses` further presses so a control that
 *  swallows one keystroke (a listbox stepping through its options) is not reported as a cage.
 *  An open modal dialog with one control is such a page of its own: what lies behind it is out of
 *  reach on purpose, and counts for nothing here.
 *  Everything else — focus leaving for the browser chrome, the ring wrapping round to its first
 *  element — is a page behaving correctly, and returns no hit. */
export async function probeKeyboardTrap(page: Any, limits: ProbeLimits = PROBE_DEFAULTS, deadline?: ProbeDeadline): Promise<ProbeHit[]> {
  return (await probeKeyboardTrapRing(page, limits, deadline)).hits;
}

/** What one walk of the ring found, AND whether it crossed the whole of it. The hits alone
 *  cannot say: an empty list is « no cage anywhere » or « the budget ran out on the third
 *  element », and only the first may be read as conformity on 2.1.2. */
export interface KeyboardTrapWalk extends RingCoverage {
  hits: ProbeHit[];
}

export async function probeKeyboardTrapRing(page: Any, limits: ProbeLimits = PROBE_DEFAULTS, deadline?: ProbeDeadline): Promise<KeyboardTrapWalk> {
  const { count, capped } = readSetup(await page.evaluate(focusSetupExpr("", limits.maxFocusables)), limits);
  const hits: ProbeHit[] = [];
  /** Every stop, to see the ring close; and those the setup tagged, which alone say what was covered. */
  const seen = new Set<string>();
  const reached = new Set<string>();
  const confirmPresses = 2;
  const limit = tabPressBudget(count, limits);
  type Where = { gone?: boolean; key: string; tagged?: boolean; selector: string; html: string; segments?: number; alone?: boolean };
  let prev: Where | null = null;
  let again = 0;
  let cutShort: string | undefined = `the walk spent its ${limit} Tab presses without the ring ever closing, so the tail of it was never reached`;
  for (let i = 0; i < limit; i++) {
    if (deadline?.out()) {
      cutShort = `the probe budget of ${limits.budgetMs}ms ran out after ${reached.size} of the ${count} focusable elements — the rest of the ring was never walked`;
      break;
    }
    await page.keyboard.press("Tab");
    const at = (await page.evaluate(FOCUS_WHERE_PROBE)) as Where | null;
    if (at?.gone) return { hits, complete: false, why: REPLACED_UNDER_TAB };
    const now = typeof at?.key === "string" ? at : null;
    // Focus left the page. The ring ended the way it should; nothing to report and nothing left to
    // walk, unless the walk began in the middle: Tab then comes in again by the beginning.
    if (!now) {
      cutShort = reached.size < count ? await unreached(page, reached) : undefined;
      if (!cutShort || ++again > againLimit(seen)) break;
      prev = null;
      continue;
    }
    if (prev?.tagged && now.tagged && now.key === prev.key) {
      // One control cannot be a trap: Tab has nowhere else to go, and that is the page's shape
      // rather than a cage.
      if (now.alone || (count < 2 && seen.size < 2)) {
        cutShort = undefined; // a whole ring of one
        break;
      }
      // Stuck for one press. Confirm before accusing: press again, and only call it a trap if
      // focus is STILL on the same element every time.
      //
      // How many times is a property of the CONTROL, not a constant — see NATIVE_SEGMENT_STOPS.
      // An ordinary control gets the two extra presses this loop always used; a native
      // multi-segment editor gets as many as its segments need, because walking its own
      // segments is the control working, not a cage.
      const budget = Math.max(confirmPresses, (now.segments ?? 1) - 1);
      let stuck = true;
      // A CONFIRMATION THE BUDGET CUT IS NOT A CONFIRMATION. `stuck` starts true, so a
      // deadline firing on the first press left it true and the walk accused a control it had
      // pressed Tab on exactly once — a `bloquant` non-conformity manufactured out of our own
      // clock running out. The walk stops and says so instead.
      let confirmed = true;
      for (let k = 0; k < budget && stuck; k++) {
        if (deadline?.out()) {
          confirmed = false;
          break;
        }
        await page.keyboard.press("Tab");
        const again = (await page.evaluate(FOCUS_WHERE_PROBE)) as Where | null;
        if (again?.gone) return { hits, complete: false, why: REPLACED_UNDER_TAB };
        stuck = again !== null && again.tagged === true && again.key === now.key;
      }
      if (!confirmed) {
        cutShort = `the probe budget of ${limits.budgetMs}ms ran out while confirming whether focus could leave ${now.selector} — an unconfirmed suspicion is not a non-conformity`;
        break;
      }
      if (stuck) {
        hits.push({
          selector: now.selector,
          html: now.html,
          detail: `Le focus reste sur cet élément après ${1 + budget} appuis sur Tab, alors que la page compte ${count} éléments focalisables — piège au clavier (2.1.2).`,
        });
        // One cage is the finding; walking further inside it only produces the same hit again.
        // The measurement REACHED ITS CONCLUSION — 2.1.2 fails on this page — so the walk
        // counts as complete even though it stopped mid-ring.
        cutShort = undefined;
        break;
      }
    }
    // The ring wrapped round to somewhere already visited: a complete, escapable cycle.
    //
    // Same exemption as the focus walk above: a key equal to the PREVIOUS one is a composite
    // control walking its own segments, not a cycle. Without it, a walk that started on a date
    // field — which is exactly where `probeFocusVisible` used to leave the focus — broke after
    // two iterations and never reached the real trap ten controls later. Measured on
    // tests/fixtures/realworld/contact.html: the seeded trap on `#confirmation` was reported by
    // a hand walk and by nothing else.
    if (now.key !== prev?.key) {
      if (seen.has(now.key)) {
        // The ring came full circle: a complete, escapable cycle, unless a control is still to be reached.
        cutShort = reached.size < count ? await unreached(page, reached) : undefined;
        if (!cutShort || ++again > againLimit(seen)) break;
      } else {
        again = 0;
        seen.add(now.key);
        if (now.tagged) reached.add(now.key);
      }
    }
    prev = now;
  }
  // Not when it stopped in something that cannot be looked into: whether Tab comes out of a frame
  // or of a closed shadow root is then what nobody saw.
  if (cutShort && prev && !prev.tagged) cutShort = `${cutShort} — the focus was last seen in ${prev.selector}, which cannot be looked into`;
  const why = cappedRing(capped, limits) ?? cutShort;
  return { hits, complete: !why, ...(why ? { why } : {}) };
}

export async function probeHover(page: Any, limits: ProbeLimits = PROBE_DEFAULTS, deadline?: ProbeDeadline): Promise<ProbeHit[]> {
  return (await probeHoverWalk(page, limits, deadline)).hits;
}

/** What the hover pass found, AND whether it opened every trigger on the page. Same reason as
 *  the tab-ring walks: `HOVER_SETUP_PROBE` stops tagging at ten, `maxTriggers` bounds what is
 *  tried and `maxHits` what is recorded, and all three used to return a partial pass in the
 *  shape of a finished one — after which 1.4.13 was credited for a page with eleven tooltips
 *  of which the eleventh was the one that would not close. */
export interface HoverWalk extends RingCoverage {
  hits: ProbeHit[];
}

export async function probeHoverWalk(page: Any, limits: ProbeLimits = PROBE_DEFAULTS, deadline?: ProbeDeadline): Promise<HoverWalk> {
  const setup = (await page.evaluate(HOVER_SETUP_PROBE)) as { key: string; target: string; selector: string; total?: number }[];
  const triggers = setup;
  const hits: ProbeHit[] = [];
  let cutShort: string | undefined;
  let unreachable = 0;
  // What is TRIED is capped, not just what is recorded: a design system that puts a tooltip
  // on every icon offers hundreds of triggers, and each one costs a hover plus two waits.
  const tried = triggers.slice(0, Math.max(1, limits.maxTriggers));
  if (tried.length < triggers.length) {
    cutShort = `only ${tried.length} of the ${triggers.length} hover triggers on this page were opened (probes.maxTriggers) — the rest were never asked whether Escape dismisses them`;
  }
  for (const tr of tried) {
    if (deadline?.out()) {
      cutShort = `the probe budget of ${limits.budgetMs}ms ran out with triggers left unopened`;
      break;
    }
    try {
      // The timeout is the whole point. Without it Playwright waits for actionability
      // FOREVER — an element behind a sticky header, or one that never settles, then hangs
      // the caller's test instead of costing this trigger.
      await page.hover(`[data-u11y-h="${tr.key}"]`, { timeout: actionTimeout(limits, deadline) });
    } catch {
      // NOT « one trigger less to worry about ». A trigger that will not become actionable —
      // covered by a sticky bar, detached mid-pass, never settling — is one whose tooltip was
      // never opened and never asked whether Escape dismisses it. Swallowing the exception and
      // walking on left 1.4.13 credited for a page this pass had not finished looking at.
      unreachable++;
      continue;
    }
    await page.waitForTimeout(150);
    const shown = (await page.evaluate(hoverVisibleExpr(tr.target))) as boolean;
    if (!shown) continue; // not actually a hover-revealed tooltip
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    const dismissed = (await page.evaluate(hoverVisibleExpr(tr.target, true))) as boolean;
    await page.mouse.move(2, 2).catch(() => {});
    if (!dismissed) {
      hits.push({
        selector: tr.selector,
        html: "",
        detail: `Le contenu révélé au survol (aria-describedby #${tr.target}) ne se masque pas avec Échap — Contenu au survol ou au focus (1.4.13).`,
      });
    }
    if (hits.length >= Math.min(limits.maxHits, 8)) {
      cutShort = "the recording cap filled with triggers left unopened — enough was found to fail the page, not enough to clear the rest of it";
      break;
    }
  }
  // The SETUP pass has its own ceiling of ten, and it is the one nobody could see: a page with
  // eleven tooltips handed back ten, and the eleventh — which may be the broken one — was
  // never in the list this loop walks.
  const capped = (setup as { total?: number }[])[0]?.total;
  const why =
    cutShort ??
    (typeof capped === "number" && capped > triggers.length
      ? `only ${triggers.length} of the ${capped} hover triggers on this page were tagged — the rest were never opened`
      : undefined) ??
    (unreachable > 0 ? `${unreachable} hover trigger(s) never became actionable, so their content was never opened or dismissed` : undefined);
  return { hits, complete: !why, ...(why ? { why } : {}) };
}

/** THE LIVE PROBES, RUN ON A PAGE SOMEBODY ELSE OPENED.
 *
 *  `scanLocal` navigates its own browser, which is the whole reason a handful of criteria
 *  could never be decided on a real application: the screens that matter sit behind
 *  authentication and behind a state machine, and a scanner arriving cold gets a redirect.
 *  An E2E suite already has the page in the right state — it just had no way to ask for
 *  these measurements.
 *
 *  So the same probes, against a page the caller owns. Everything here is measured and then
 *  PUT BACK: the viewport is restored to what the caller had, the injected text-spacing
 *  stylesheet is removed, and the root font-size the zoom probe changes is reset inside the
 *  probe itself. A suite that calls this must find its page as it left it, or the assertion
 *  it runs next is measuring our leftovers.
 *
 *  Read-only by contract: no fill, no click, no navigation. The stateful probes stay in
 *  `scanLocal`, where the safety contract for driving a page is already stated and where a
 *  mutation cannot surprise a test that owns the session. */
/** What the caller asks `runLiveProbes` for.
 *
 *  `liveRegion` is the one option that changes the CONTRACT rather than the tuning. Every other
 *  probe here measures and puts back: the viewport is restored, the injected stylesheet
 *  removed, the root font-size reset. This one fills the page's text inputs and toggles its
 *  controls to see what gets announced — restored, but observed by anything watching — and
 *  with `clicks` it presses buttons whose side effects nothing can restore. So it is off unless
 *  asked for, and its clicks are off even then. */
export interface LiveProbeOptions {
  only?: string[];
  limits?: Partial<ProbeLimits>;
  /** Measure 4.1.3 Status Messages. `true` performs the RESTORED interactions only (fill a
   *  field, toggle a control); `{ clicks: true }` also presses `button[type=button]`, which no
   *  `location.href` check can undo on an authenticated application. */
  liveRegion?: boolean | { clicks?: boolean };
  /** The language the live-region finding is worded in. Defaults to French, which is what
   *  every other probe in this module already hard-codes into its `detail` — one document
   *  should not carry two languages of finding. */
  lang?: keyof typeof LIVE_REGION_DETAIL;
  /** See StressOptions: a caller who opened a dialog can open it again, and keep a picture. */
  reopen?: StressOptions["reopen"];
  shot?: StressOptions["shot"];
}

/** What a probe may ask of the caller who brought the page to its state. */
export interface StressOptions {
  /** The language the losses are worded in (French by default, as every `detail` here). */
  lang?: Lang;
  deadline?: ProbeDeadline;
  /** Open again the dialog a stress has closed; false when nobody can. Given the page to do it on,
   *  which answers for as long as the measure has time left. */
  reopen?: (page: Any) => Promise<boolean>;
  /** Called under the stress, once it is measured: the moment to take the picture. */
  shot?: (file: StressShot) => Promise<void>;
}

interface Losses {
  lost: ProbeHit[];
  unsure: UnsureMeasure[];
  /** What was not measured, and why. */
  why?: string;
}

interface RawLoss extends Record<string, string | number | boolean> {
  selector: string;
  html: string;
}

/** Read under a stress what it took away. The dialog it closed is opened again first, or the
 *  measure says it was made without it. */
async function readLosses(page: Any, sc: string, stress: string, expr: string, opts: StressOptions): Promise<Losses> {
  const lang = opts.lang ?? "fr";
  const word = ({ selector, html, ...raw }: RawLoss, id: string): ProbeHit => {
    const params = Object.fromEntries(Object.entries({ ...raw, stress }).map(([k, v]) => [k, typeof v === "boolean" ? String(v) : v]));
    const msg = { id, params };
    return { selector, html, detail: resolveMessage({ message: "", msg }, lang), msg };
  };
  // What was opened again has texts of its own.
  const why = (await keepState(page, stress, opts)) ?? (sc === "1.4.12" ? await holdTextSpacing(page) : undefined);
  const raw = (await page.evaluate(expr)) as { lost?: RawLoss[]; unsure?: RawLoss[]; capped?: boolean } | undefined;
  return {
    lost: (raw?.lost ?? []).map((r) => word(r, "dyn-content-lost")),
    unsure: (raw?.unsure ?? []).map((r) => ({ sc, ...word(r, "dyn-content-unsure") })),
    ...(why ? { why } : raw?.capped ? { why: `the walk stopped after ${REFLOW_TEXT_CAP} texts: what comes after them was not measured` } : {}),
  };
}

/** Is the dialog that was open still there? Opened again when it can be; else, why not. */
async function keepState(page: Any, stress: string, opts: StressOptions): Promise<string | undefined> {
  const closed = async (): Promise<string[]> => {
    const gone = (await page.evaluate(LOSS_STATE_STEP)) as unknown;
    return Array.isArray(gone) ? gone : [];
  };
  const gone = await closed();
  if (!gone.length || (!opts.deadline?.out() && (await opts.reopen?.(page)))) return undefined;
  return `${gone.join(", ")} closed under the stress (${stress}) and could not be opened again: what it holds was not measured`;
}

/** 1.4.10 AT 320 PIXELS, then in a window 256 pixels high when the page has text read from top to
 *  bottom (RGAA 10.11.1 and 10.11.2). The state on screen is the one measured, the window goes back
 *  to what it was, whatever happens in between. */
export async function probeReflow(
  page: Any,
  size: { width: number; restore: { width: number; height: number } },
  opts: StressOptions = {},
): Promise<Losses & { reflow: ReflowMeasure }> {
  const { width, restore } = size;
  // A window that closes whenever the size changes was closed by the zoom measured before this.
  await opts.reopen?.(page).catch(() => undefined);
  const base = (await page.evaluate(LOSS_BASELINE_STEP)) as { vertical?: number } | undefined;
  try {
    await page.setViewportSize({ width, height: restore.height });
    const reflow = (await page.evaluate(REFLOW_PROBE)) as ReflowMeasure;
    const found = await readLosses(page, "1.4.10", "reflow", lossExpr({ reflow: true }), opts);
    await opts.shot?.("screen-320.png");
    if (reflow.horizontalScroll && scrollsForNothing(reflow)) {
      const { selector = "document", html = "" } = reflow.widening?.[0] ?? {};
      const msg = { id: "dyn-content-unsure", params: { kind: "overhang", items: selector } };
      found.unsure.push({ sc: "1.4.10", selector, html, detail: resolveMessage({ message: "", msg }, opts.lang ?? "fr"), msg });
    }
    if (base?.vertical && !opts.deadline?.out()) {
      await page.setViewportSize({ width: restore.width, height: VERTICAL_HEIGHT });
      const upright = await readLosses(page, "1.4.10", "vertical", lossExpr({ upright: true }), opts);
      // Whether these lines have to be read from top to bottom is for a person to say.
      for (const { msg: _, ...hit } of [...upright.lost, ...upright.unsure]) found.unsure.push({ sc: "1.4.10", ...hit });
      found.why ??= upright.why;
    }
    return { reflow: { ...reflow, vertical: base?.vertical ?? 0 }, ...found };
  } finally {
    await page.setViewportSize(restore).catch(() => {});
    await page.evaluate(LOSS_UNDO_STEP).catch(() => {});
  }
}

/** The box that cuts is named once, whichever of two measures saw it, by the one that says what it
 *  cuts and by how much. */
function mergeLosses(hits: ProbeHit[], lost: ProbeHit[]): ProbeHit[] {
  const same = (l: ProbeHit, h: ProbeHit): boolean => h.selector === l.selector || h.selector === l.msg?.params.by;
  return [
    ...hits.map((h) => (h.msg ? h : { ...(lost.find((l) => same(l, h)) ?? h), selector: h.selector, html: h.html })),
    ...lost.filter((l) => !hits.some((h) => same(l, h))),
  ];
}

/** 1.4.4 AT 200 % (RGAA 10.4), by the two ways a browser enlarges text. One that loses nothing is
 *  enough, so each is told apart: what the enlarged text takes away is a finding that says what the
 *  zoomed page does, and what the zoomed page alone takes away is left to be judged. Never read off
 *  the 320px window: that is another criterion, and another width. */
export async function probeZoom(
  page: Any,
  restore: { width: number; height: number } | null,
  opts: StressOptions = {},
): Promise<Losses & { zoom: ZoomMeasure }> {
  // The text alone. The first probe sees what is covered and what a box clips; the second, all the rest.
  await page.evaluate(LOSS_BASELINE_STEP);
  let text: Losses;
  let fixed = 0;
  try {
    const hits = ((await page.evaluate(REFLOW_ZOOM_PROBE)) as ProbeHit[] | undefined) ?? [];
    fixed = Number(await page.evaluate(ZOOM_TEXT_STEP)) || 0;
    const found = await readLosses(page, "1.4.4", "zoom-text", lossExpr({ values: true }), opts);
    text = { ...found, lost: mergeLosses(hits, found.lost) };
    if (text.lost.length) await opts.shot?.("screen-zoom.png");
  } finally {
    await page.evaluate(ZOOM_TEXT_UNDO_STEP).catch(() => {});
    await page.evaluate(LOSS_UNDO_STEP).catch(() => {});
  }
  const zoom: ZoomMeasure = { text: { factor: 2, lost: text.lost.length, fixed } };
  // Enlarged text may be read by scrolling sideways: RGAA 10.4 asks nothing about that.
  const doubts = (found: Losses): UnsureMeasure[] => found.unsure.filter((u) => u.msg?.params.kind !== "sideways");
  if (!restore) return { ...text, unsure: doubts(text), zoom };

  // The whole page: to the stylesheets, a window half the size.
  const width = Math.round(restore.width / 2);
  const height = Math.round(restore.height / 2);
  let whole: Losses;
  await page.evaluate(LOSS_BASELINE_STEP);
  if (opts.deadline?.out()) throw new Error("the probe budget ran out before the page was zoomed");
  try {
    await page.setViewportSize({ width, height });
    whole = await readLosses(page, "1.4.4", "zoom-page", lossExpr({ values: true }), opts);
    if (whole.lost.length && !text.lost.length) await opts.shot?.("screen-zoom.png");
  } finally {
    await page.setViewportSize(restore).catch(() => {});
    await page.evaluate(LOSS_UNDO_STEP).catch(() => {});
  }
  // A window that closed and stayed closed was not measured: its silence clears nothing.
  if (!whole.why) zoom.page = { factor: 2, lost: whole.lost.length, width, height };
  const why = text.why ?? whole.why;
  const told = (h: ProbeHit, params: Record<string, string | number>, id = h.msg?.id): ProbeHit => {
    if (!id) return h;
    const msg = { id, params: { ...h.msg?.params, ...params } };
    return { selector: h.selector, html: h.html, detail: resolveMessage({ message: "", msg }, opts.lang ?? "fr"), msg };
  };
  let lost = mergeLosses(text.lost, whole.lost);
  let unsure: UnsureMeasure[] = [];
  if (!whole.lost.length) {
    if (!whole.why) lost = text.lost.map((h) => told(h, { zoomed: `${width}×${height}` }));
    if (!lost.length && doubts(text).length) unsure = doubts(whole);
  } else if (!text.lost.length) {
    lost = [];
    unsure = whole.lost.slice(0, 5).map((h) => ({ sc: "1.4.4", ...told(h, { kind: "one-zoom", fixed }, "dyn-content-unsure") }));
  }
  return { lost, unsure, ...(why ? { why } : {}), zoom };
}

/** 1.4.12 UNDER THE FOUR VALUES AT ONCE (RGAA 10.12): the text or the control the raised spacing cuts
 *  or covers, where the page as it was showed it. The stylesheet goes away whatever happens, and
 *  with it the place the page was scrolled to. */
export async function probeTextSpacing(page: Any, opts: StressOptions = {}): Promise<Losses> {
  await page.evaluate(TEXT_SPACING_BASELINE_STEP);
  await page.evaluate(LOSS_BASELINE_STEP);
  if (opts.deadline?.out()) throw new Error("the probe budget ran out before the spacing was raised");
  try {
    await page.addStyleTag({ content: TEXT_SPACING_CSS });
    await page.evaluate(SPACE_SHADOWS_STEP);
    await holdTextSpacing(page);
    const hits = ((await page.evaluate(TEXT_SPACING_PROBE)) as ProbeHit[] | undefined) ?? [];
    const found = await readLosses(page, "1.4.12", "spacing", lossExpr(), opts);
    const lost = mergeLosses(hits, found.lost);
    if (lost.length) await opts.shot?.("screen-spacing.png");
    return { ...found, lost };
  } finally {
    await page.evaluate(REMOVE_TEXT_SPACING_STEP).catch(() => {});
    await page.evaluate(LOSS_UNDO_STEP).catch(() => {});
  }
}

/** RGAA 10.11.2: the height at which text read from top to bottom is asked about. */
const VERTICAL_HEIGHT = 256;

/** How long the page is given to be put back once a measure is over: to do what it was already asked,
 *  then to undo it. */
const PUT_BACK_MS = 1_000;
const UNDO_MS = 500;

/** THE PAGE, LENT TO ONE MEASURE. A measure that ran out of time cannot be stopped: it wakes up later
 *  and goes on with what it had to do, resizing the window under the test that came next. The page it
 *  holds no longer answers then, and nothing it asks for is done. */
function lend(page: Any, live: () => boolean, asked?: Asked): Any {
  return new Proxy(page, {
    get(target, name) {
      const value = Reflect.get(target, name, target);
      if (typeof value === "function") {
        return (...args: unknown[]) => {
          if (!live()) return Promise.reject(new Error("this measure had run out of time"));
          const result = value.apply(target, args);
          if (asked && CHANGES.has(String(name)) && typeof result?.then === "function") {
            const over = (): void => void asked.delete(result);
            asked.set(result, String(name));
            result.then(over, over);
          }
          return result;
        };
      }
      return (name === "keyboard" || name === "mouse") && value ? lend(value, live, asked) : value;
    },
  });
}

/** What changes the page from outside it, and was asked for without an answer yet: nothing can take it
 *  back. What a script does inside the page stops by itself (`__mine`). */
type Asked = Map<Promise<unknown>, string>;
const CHANGES: ReadonlySet<string> = new Set(["setViewportSize", "addStyleTag", "hover", "press", "move"]);

/** Wait for `work`, at most `ms`: did it end? */
async function ends(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = await Promise.race([
    work.then(
      () => true,
      () => true,
    ),
    new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), Math.max(1, ms)))),
  ]);
  clearTimeout(timer);
  return over;
}

export async function runLiveProbes(page: Any, opts: LiveProbeOptions = {}): Promise<LiveProbeResult> {
  const limits: ProbeLimits = { ...PROBE_DEFAULTS, ...opts.limits };
  const only = opts.only?.length ? new Set(opts.only) : null;
  const want = (id: string): boolean => only === null || only.has(id);
  const deadline = probeDeadline(limits.budgetMs);
  // Capability checks, not assumptions. A page object that cannot resize or press a key is a
  // page whose reflow and focus-visibility simply were not measured — which is a fact to
  // record, not a crash to propagate into somebody's test run.
  const canResize = typeof page.setViewportSize === "function" && typeof page.viewportSize === "function";
  const canType = !!page.keyboard && typeof page.keyboard.press === "function";
  const canHover = typeof page.hover === "function" && typeof page.waitForTimeout === "function";
  const canStyle = typeof page.addStyleTag === "function";
  const size = (canResize ? (page.viewportSize() ?? null) : null) as { width: number; height: number } | null;
  const restore = size ?? { width: 1280, height: 900 };
  const out: LiveProbeResult = {
    v: PROBES_VERSION,
    focusVisible: [],
    hover: [],
    keyboardTrap: [],
    reflowZoom: [],
    textSpacing: [],
    reflow: { horizontalScroll: false },
    probed: [],
    skipped: [],
  };
  const skip = (sc: string, why: string): void => {
    out.skipped?.push({ sc, why });
  };
  const asked: Asked = new Map();
  const notBack = (sc: string, why: string): void => {
    out.unrestored ??= `the page was not put back as it was after the measure of ${sc}: ${why}`;
  };
  /** The page as it was before the measure of this criterion: what it was asked to do first, for a resize
   *  that lands after ours would win; then its window, then what the page itself holds. When one of them
   *  does not end in time, the page is said not to be put back (`unrestored`). */
  const putBack = async (sc: string): Promise<void> => {
    const landed = !asked.size || (await ends(Promise.allSettled([...asked.keys()]), PUT_BACK_MS));
    const late = [...new Set(asked.values())].join(", ");
    let live = true;
    const lent = lend(page, () => live);
    const steps = [END_PROBE_STEP];
    if (sc === "1.4.4") steps.push(ZOOM_TEXT_UNDO_STEP);
    if (sc === "1.4.12") steps.push(REMOVE_TEXT_SPACING_STEP);
    if (["1.4.4", "1.4.10", "1.4.12"].includes(sc)) steps.push(LOSS_UNDO_STEP);
    let kept: string | undefined;
    const work = (async () => {
      if (canResize && (sc === "1.4.4" || sc === "1.4.10")) await lent.setViewportSize(restore).catch(() => {});
      for (const step of steps) {
        const said = (await lent.evaluate(step).catch(() => {})) as unknown;
        if (step === END_PROBE_STEP && typeof said === "string") kept = said;
      }
    })().catch(() => {});
    const undone = await ends(work, UNDO_MS);
    live = false;
    const at = canResize && size ? page.viewportSize() : null;
    const why = !landed
      ? `${late} had not ended ${PUT_BACK_MS}ms after the probes stopped, and may still change the page`
      : !undone
        ? `the page did not answer within ${UNDO_MS}ms when it was put back`
        : at && (at.width !== size!.width || at.height !== size!.height)
          ? `its window stayed at ${at.width}x${at.height} instead of ${size!.width}x${size!.height}`
          : kept;
    if (why) notBack(sc, why);
  };
  /** Did another document take the place of this one since it was marked? Undefined when nothing answers. */
  const gone = async (): Promise<boolean | undefined> => {
    let is: boolean | undefined;
    await ends(
      page.evaluate("(() => { const gone = !window.__u11yLent; delete window.__u11yLent; return gone; })()").then((r: unknown) => (is = r === true)),
      UNDO_MS,
    );
    return is;
  };
  /** The same for a probe that gives the focus: what comes after it would be measured on the other page. */
  let replaced: string | undefined;
  const staying = async <T>(sc: string, run: (page: Any, stress: StressOptions) => Promise<T>): Promise<T | null> => {
    await page.evaluate("window.__u11yLent = true").catch(() => {});
    const r = await bounded(sc, run);
    if (!replaced && (await gone()) === true) replaced = `another page took the place of this one during the measure of ${sc}`;
    return r;
  };
  /** Run one probe, and NEVER wait longer than the budget allows.
   *
   *  The timeout handed to `page.hover` is the polite ask; this is the guarantee. A page
   *  object is whatever the caller's runtime hands us — a Playwright `Page`, a Cypress shim,
   *  a home-made harness — and one that ignores the option would otherwise hang this pass and
   *  the test around it. The cut promise keeps running in the background where we cannot
   *  cancel it: the page it was lent stops answering, and its rejection is absorbed.
   *
   *  Cut or failed, the page is put back here, by a step that has a time of its own: the measure
   *  can no longer do it, and the next one would be measuring what it left. */
  const bounded = async <T>(sc: string, run: (page: Any, stress: StressOptions) => Promise<T>): Promise<T | null> => {
    const over = out.unrestored ?? replaced;
    if (over) {
      skip(sc, over);
      return null;
    }
    if (deadline.out()) {
      skip(sc, `the probe budget of ${limits.budgetMs}ms was already spent when this criterion came up`);
      return null;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const CUT = Symbol("cut");
    const started = Date.now();
    let live = true;
    const lent = lend(page, () => live, asked);
    const shot = opts.shot;
    const work = run(lent, { lang: opts.lang, deadline, reopen: opts.reopen, ...(shot ? { shot: async (file) => (live ? shot(file) : undefined) } : {}) });
    work.catch(() => {});
    try {
      const raced = await Promise.race([
        work,
        new Promise<typeof CUT>((resolve) => {
          timer = setTimeout(() => resolve(CUT), Math.max(1, deadline.left()));
        }),
      ]);
      if (raced === CUT) {
        live = false;
        await putBack(sc);
        skip(sc, `the probe budget of ${limits.budgetMs}ms ran out after ${Date.now() - started}ms — this measurement did not complete`);
        return null;
      }
      return raced as T;
    } catch (e: unknown) {
      live = false;
      await putBack(sc);
      skip(sc, String((e as Error)?.message ?? e).slice(0, 160));
      return null;
    } finally {
      live = false;
      if (timer) clearTimeout(timer);
    }
  };
  if (!canResize) skip("1.4.10", "the page object cannot resize its viewport");
  if (!canType) for (const sc of ["2.4.7", "2.1.2"]) skip(sc, "the page object exposes no keyboard");
  if (!canHover) skip("1.4.13", "the page object cannot hover");
  if (!canStyle) skip("1.4.12", "the page object cannot inject a stylesheet");
  // ORDER IS DELIBERATE: cheap and deterministic first, interactive last.
  //
  // Zoom, reflow and text spacing are one `evaluate` (plus a resize) each — milliseconds.
  // Focus visibility tabs through the whole ring, and hover opens one trigger after another;
  // those are the two that cost seconds, and the two that can be cut short. Running them last
  // means a budget overrun costs the interactive tail rather than three measurements that
  // would have completed in the time it takes to say so. It also leaves the caller's page
  // closer to how they left it: nothing after us moves the focus or hovers an element.
  //
  // Each probe is guarded on its own: one that throws — or outlives the budget — costs its
  // criterion, never the others and never the caller's test.
  if (want("1.4.4")) {
    const r = await bounded("1.4.4", (lent, stress) => probeZoom(lent, canResize ? restore : null, stress));
    if (r) {
      out.reflowZoom = r.lost;
      out.zoom = r.zoom;
      if (r.unsure.length) out.unsure = [...(out.unsure ?? []), ...r.unsure];
      if (r.why) skip("1.4.4", r.why);
      else out.probed.push("1.4.4");
    }
  }
  if (want("1.4.10") && canResize) {
    const r = await bounded("1.4.10", (lent, stress) => probeReflow(lent, { width: limits.reflowWidth, restore }, stress));
    if (r) {
      // A repository may tune the width; the criterion asks about 320px, so say when it was not.
      out.reflow = limits.reflowWidth === PROBE_DEFAULTS.reflowWidth ? r.reflow : { ...r.reflow, width: limits.reflowWidth };
      if (r.lost.length) out.reflowLost = r.lost;
      if (r.unsure.length) out.unsure = [...(out.unsure ?? []), ...r.unsure];
      if (r.why) skip("1.4.10", r.why);
      else out.probed.push("1.4.10");
    }
  }
  if (want("1.4.12") && canStyle) {
    const r = await bounded("1.4.12", (lent, stress) => probeTextSpacing(lent, stress));
    if (r) {
      out.textSpacing = r.lost;
      if (r.unsure.length) out.unsure = [...(out.unsure ?? []), ...r.unsure];
      if (r.why) skip("1.4.12", r.why);
      else out.probed.push("1.4.12");
    }
  }
  // ONE WALK, TWO CRITERIA. 2.4.7 asks whether focus is visible, 2.4.11 whether the focused
  // component is entirely hidden behind author-created content — both about the same element
  // at the same moment, so they share the ring rather than each paying for a walk of it.
  // `probed` records them separately: a run that reached the deadline mid-ring must not claim
  // to have measured either one for the whole page.
  if ((want("2.4.7") || want("2.4.11")) && canType) {
    const r = await staying("2.4.7", (lent) => probeFocusRing(lent, "", limits, deadline, opts.lang));
    if (r) {
      out.focusVisible = r.visible;
      out.focusObscured = r.obscured;
      if (r.unsure.length) out.unsure = [...(out.unsure ?? []), ...r.unsure];
      if (r.tabStops.length) out.tabStops = r.tabStops;
      // WHAT IT FOUND IS KEPT EITHER WAY; WHAT IT MAY CONCLUDE IS NOT.
      //
      // A hit is a failure the browser reproduced on an element it really did focus, so a
      // truncated walk's hits are as good as a whole one's. Its SILENCE is not: nobody looked
      // at the tail of that ring, and `probed` is precisely the claim that somebody did.
      for (const sc of ["2.4.7", "2.4.11"]) {
        if (!want(sc)) continue;
        if (r.complete) out.probed.push(sc);
        else skip(sc, r.why ?? "the walk of the tab ring did not cross the whole of it");
      }
    }
  }
  // AFTER focus visibility, and for the same reason it comes late: it walks the tab ring, which
  // is one of the two measurements that cost seconds. It also reuses the tagging that
  // `probeFocusVisible` has just laid down, so on the common path it costs the walk and not the
  // setup.
  if (want("2.1.2") && canType) {
    const r = await staying("2.1.2", (lent) => probeKeyboardTrapRing(lent, limits, deadline));
    if (r) {
      out.keyboardTrap = r.hits;
      if (r.complete) out.probed.push("2.1.2");
      else skip("2.1.2", r.why ?? "the walk of the tab ring did not cross the whole of it");
    }
  }
  if (want("1.4.13") && canHover && canType) {
    const r = await staying("1.4.13", (lent) => probeHoverWalk(lent, limits, deadline));
    if (r) {
      out.hover = r.hits;
      if (r.complete) out.probed.push("1.4.13");
      else skip("1.4.13", r.why ?? "the hover pass did not open every trigger on the page");
    }
  }
  // LAST, AND FOR A REASON THE ORDER ABOVE ALREADY STATES TWICE: this is the only probe here
  // that changes the page rather than stressing it. Its fills and toggles are restored, but a
  // framework that reacted to them has reacted, so nothing measured after it would be
  // measuring the page the caller handed over. Running it at the end costs the tail of the
  // budget and nothing else.
  if (want("4.1.3") && opts.liveRegion) {
    const clicks = typeof opts.liveRegion === "object" && opts.liveRegion.clicks === true;
    await page.evaluate("window.__u11yLent = true").catch(() => {});
    const r = await bounded("4.1.3", (lent) => probeLiveRegion(lent, opts.lang ?? "fr", clicks));
    if (r?.unrestored) notBack("4.1.3", r.unrestored);
    // What was typed may as well have led to another document: there is nothing left to put back.
    if ((await gone()) !== false) notBack("4.1.3", "another page took its place");
    if (r) {
      out.liveRegion = r.hits;
      if (r.complete) out.probed.push("4.1.3");
      else skip("4.1.3", r.why ?? "the live-region pass did not exercise the whole page");
    }
  }
  // WHAT AN OLDER READER WOULD MISREAD IS NOT CLAIMED. The finding itself is kept — it is the
  // COVERAGE CLAIM that is withdrawn — so this engine still folds the hit into a
  // non-conformity, while a 5.41.x one that cannot see the bucket is left with an undecided
  // criterion instead of a `C` published over a failure a browser reproduced. Costs nothing on
  // a clean page, which is every page that has nothing to hide.
  for (const [bucket, sc] of UNREADABLE_BY_OLDER) {
    if (out[bucket]?.length) {
      const at = out.probed.indexOf(sc);
      if (at >= 0) out.probed.splice(at, 1);
    }
  }
  return out;
}

// (5) LIVE_REGION_PROBE — WCAG 4.1.3 Status Messages (honest heuristic, severity mineur).
// Install a MutationObserver on <body>, perform ONLY the safe interactions above, and flag
// a text update whose nearest ancestor is NOT a live region (aria-live / role=status|alert
// |log) — it was likely never announced to assistive tech. location.href is asserted after
// each interaction (abort + restore on any change). Interactions and hits are bounded.
//
// HEURISTIC HONESTY: an EXPECTED context change (a dialog opening, an accordion panel
// expanding after its toggle) also mutates non-live text and can fire this probe — such
// updates don't necessarily need a live region. That is why the finding is `mineur` with
// "likely/probablement" framing, deliberately: it points the auditor at the update, it does
// not claim certainty.
//
// CLICK SAFETY (authenticated scans): even a `button[type="button"]` click can trigger a
// server MUTATION (delete a row, send a message) that the location.href assertion cannot
// see. So the click loop is emitted ONLY when `allowClicks` is true — the caller disables
// it by default whenever a storageState (authenticated session) is in use, re-enabled via
// `scan --interact-clicks`; unauthenticated scans keep clicks on. Defense-in-depth on top:
// even when clicks are on, a button whose accessible name matches a destructive/submitting
// verb (fr/en: supprimer, retirer, effacer, envoyer, valider, confirmer, payer, delete,
// remove, send, submit, confirm, pay, …) is never clicked. Fill/toggle interactions always
// run (they are the confirmed real-world need) and are restored.
export const DESTRUCTIVE_NAME_RE = "\\b(supprim|retir|effac|envoy|valid|confirm|pay|achet|command|delete|remove|eras|clear|send|submit|buy|order)";
export function liveRegionExpr(detail: string, allowClicks: boolean): string {
  const d = JSON.stringify(detail);
  const clickLoop = allowClicks
    ? `
  // click button[type=button] only (never a submit/link), skipping destructive names
  const dangerous = new RegExp(${JSON.stringify(DESTRUCTIVE_NAME_RE)}, 'i');
  const nameOf = (b) => {
    let n = (b.getAttribute('aria-label') || '') + ' ' + __words(b) + ' ' + (b.getAttribute('title') || '');
    // ALL aria-labelledby ids (attribute trimmed): a destructive verb may sit in ANY
    // referenced id, and the value may carry stray leading/trailing whitespace.
    for (const id of (b.getAttribute('aria-labelledby') || '').trim().split(/\\s+/)) {
      if (!id) continue;
      const t = document.getElementById(id);
      if (t) n += ' ' + __words(t);
    }
    // Icon-only buttons: the name lives in img[alt] (an attribute — invisible to
    // textContent) or an svg <title> (belt-and-braces; textContent usually includes it).
    for (const im of Array.from(b.querySelectorAll('img[alt]'))) n += ' ' + (im.getAttribute('alt') || '');
    for (const ti of Array.from(b.querySelectorAll('svg title'))) n += ' ' + (ti.textContent || '');
    return n;
  };
  for (const b of Array.from(document.querySelectorAll('button[type="button"]'))) {
    if (count >= 20 || hits.length >= 10) { untried += 1; continue; }
    if (b.disabled || !__vis(b)) continue;
    if (dangerous.test(nameOf(b))) { untried += 1; continue; } // defense-in-depth: never click a destructive-named button
    try { b.click(); } catch (_) {}
    await settle();
    if (location.href !== start) return await end(true);
    drain();
    count++;
  }`
    : `
  // CLICKS DISABLED, and the buttons are counted rather than ignored. A status message very
  // often appears after a button press and nothing else, so a pass that never pressed one has
  // not measured 4.1.3 on this page -- it has measured the fields. Reporting how many it
  // declined is what lets the caller withhold the credit instead of publishing silence.
  for (const b of Array.from(document.querySelectorAll('button[type="button"]'))) {
    if (!b.disabled && __vis(b)) untried += 1;
  }`;
  return `(async () => { ${PRELUDE} ${FRAMES}
  const isLive = (node) => {
    for (const el of __climb(node && node.nodeType === 1 ? node : (node ? node.parentElement : null), __parent)) {
      if (el === document.documentElement) break;
      const live = (el.getAttribute && el.getAttribute('aria-live')) || '';
      const role = (el.getAttribute && el.getAttribute('role')) || '';
      if (live === 'polite' || live === 'assertive') return true;
      if (role === 'status' || role === 'alert' || role === 'log') return true;
    }
    return false;
  };
  const hits = [];
  const seen = new Set();
  const records = [];
  const obs = new MutationObserver((muts) => { for (const m of muts) records.push(m); });
  obs.observe(document.body, { subtree: true, childList: true, characterData: true });
  const settle = () => new Promise((r) => setTimeout(r, 40)).then(__mine);
  const start = location.href;
  // What was written in the page, and what was there: putting it back is checked, not assumed. A page
  // may keep the test value, draw the field again, or hold it in its address.
  const written = [];
  const left = window.__u11yLeft = () => {
    const kept = written.filter((w) => !w.e.isConnected || w.e[w.key] !== w.was).map((w) => w.at);
    return kept.length ? 'what was there could not be put back in ' + kept.slice(0, 3).join(', ') : location.href !== start ? 'its address is not the one it had' : '';
  };
  const end = async (navigated) => {
    await settle();
    const why = left();
    delete window.__u11yLeft;
    return Object.assign({ hits: hits.slice(0, 10), untried: untried, navigated: navigated }, why ? { unrestored: why } : {});
  };
  const drain = () => {
    for (const m of records.splice(0)) {
      const targets = m.type === 'characterData' ? [m.target] : Array.from(m.addedNodes);
      for (const t of targets) {
        if (!t || (t.textContent || '').trim().length === 0) continue;
        if (isLive(t)) continue;
        const host = t.nodeType === 1 ? t : t.parentElement;
        if (!host || !__vis(host)) continue;
        const key = __sel(host);
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({ selector: key, html: __html(host), detail: ${d} });
      }
    }
  };
  let count = 0;
  // How many candidate interactions this pass did NOT perform -- caps, a destructive-sounding
  // name, clicks turned off. A probe that skipped half a page has not measured it, and the
  // caller may not read its silence as conformity.
  let untried = 0;
  try {${clickLoop}
  // toggle checkbox/radio, then restore
  for (const t of Array.from(document.querySelectorAll('input[type="checkbox"], input[type="radio"]'))) {
    if (count >= 40 || hits.length >= 10) { untried += 1; continue; }
    if (t.disabled || !__vis(t)) continue;
    // A RADIO IS NOT A CHECKBOX: clicking one UNCHECKS its pair, and restoring only the one we
    // clicked left the group with nothing selected -- a form the caller's next assertion, or
    // the user, finds broken. Remember the whole group, wherever its members stand, put back the one
    // that was checked, and look at all of them afterwards.
    const group = t.type === 'radio' ? __group(t) : [t];
    const prev = group.map((r) => r.checked);
    // A click also ends the third state of a checkbox, which its checkedness says nothing of. Given back
    // after the event, whose listeners may change it too.
    const mixed = t.indeterminate;
    const back = __putBack(() => { try {
      const was = group[prev.indexOf(true)] || t;
      if (was.checked !== prev[group.indexOf(was)]) {
        was.checked = !was.checked;
        was.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (t.indeterminate !== mixed) t.indeterminate = mixed;
    } catch (_) {} });
    group.forEach((r, i) => written.push({ e: r, key: 'checked', was: prev[i], at: __sel(r) }));
    written.push({ e: t, key: 'indeterminate', was: mixed, at: __sel(t) });
    let moved = false;
    try {
      try { t.click(); } catch (_) {}
      await settle();
      moved = location.href !== start;
      if (!moved) drain();
    } finally { back(); }
    if (moved) return await end(true);
    count++;
  }
  // fill text inputs, then restore
  for (const inp of Array.from(document.querySelectorAll('input[type="text"], input[type="email"], input[type="search"], textarea'))) {
    if (count >= 60 || hits.length >= 10) { untried += 1; continue; }
    if (inp.disabled || inp.readOnly || !__vis(inp)) continue;
    const prev = inp.value == null ? '' : String(inp.value);
    const back = __putBack(() => { try { inp.value = prev; inp.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {} });
    written.push({ e: inp, key: 'value', was: prev, at: __sel(inp) });
    let moved = false;
    try {
      try { inp.value = 'test 123'; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); } catch (_) {}
      await settle();
      moved = location.href !== start;
      if (!moved) drain();
    } finally { back(); }
    if (moved) return await end(true);
    count++;
  }
  return await end(false);
  } finally { obs.disconnect(); }
})()`;
}
export const LIVE_REGION_DETAIL = {
  fr: "Mise à jour de contenu déclenchée par une interaction hors d'une région live (aria-live / role=status|alert|log) — probablement non restituée aux technologies d'assistance.",
  en: "Content update triggered by an interaction outside any live region (aria-live / role=status|alert|log) — likely not announced to assistive technology.",
};

/** What the live-region pass found, AND whether it exercised the page. `untried` is what
 *  stands between a measurement and a shrug: a status message very often appears after a
 *  button press and nothing else, so a pass that pressed none of a page's buttons has not
 *  decided 4.1.3 on it. */
export interface LiveRegionWalk extends RingCoverage {
  /** An interaction changed the address: `hits` are what was seen before it. */
  navigated?: true;
  /** What the pass wrote could not be taken back, and why. */
  unrestored?: string;
  hits: ProbeHit[];
}

export async function probeLiveRegion(page: Any, lang: keyof typeof LIVE_REGION_DETAIL, allowClicks: boolean): Promise<LiveRegionWalk> {
  const detail = LIVE_REGION_DETAIL[lang] ?? LIVE_REGION_DETAIL.en;
  // NO `.catch(() => [])` HERE ANY MORE. It turned a probe that never ran into a probe that
  // found nothing, and the callers then credited 4.1.3 either way — the same shape of false
  // conformity the tab-ring walks used to produce. Each caller has its own guard, and each one
  // records the failure where it belongs (`skipped`) instead of publishing silence.
  const r = (await page.evaluate(liveRegionExpr(detail, allowClicks))) as { hits: ProbeHit[]; untried: number; navigated: boolean; unrestored?: string };
  const hits = r?.hits ?? [];
  const unrestored = r?.unrestored ? { unrestored: r.unrestored } : {};
  if (r?.navigated) {
    return {
      hits,
      complete: false,
      navigated: true,
      ...unrestored,
      why: "an interaction navigated away mid-pass — everything after it happened on another page, and this one was not finished",
    };
  }
  if (r?.untried > 0) {
    return {
      hits,
      complete: false,
      ...unrestored,
      why: `${r.untried} interactive element(s) were never exercised (clicks disabled, a destructive-sounding name, or a cap) — a status message that only appears after one of them would not have been seen`,
    };
  }
  return { hits, complete: true, ...unrestored };
}

/** A stylesheet of the page stops at a shadow root: the same one goes into each open root. */
export const SPACE_SHADOWS_STEP = `(() => { ${OPEN_ROOTS}
  for (const root of __roots()) {
    if (root === document) continue;
    const sheet = document.createElement('style');
    sheet.textContent = ${JSON.stringify(TEXT_SPACING_CSS)};
    root.appendChild(sheet);
  }
  return true;
})()`;

/** THE FOUR VALUES, ON EVERY TEXT SHOWN. The sheet above is the author's as far as the cascade knows, and
 *  loses to a declaration of the page that is more precise and `!important`; the reader's own, which
 *  RGAA 10.12 is about, wins over it. So the value goes on the element itself where the sheet did not
 *  get through (undone by REMOVE_TEXT_SPACING_STEP), and the answer is what resists even that: a text
 *  measured at its former spacing says nothing of the one asked for. What nobody sees does not count. */
export const HOLD_TEXT_SPACING_STEP = `(() => { ${PRELUDE}
  const shown = (e) => __vis(e) && (!e.checkVisibility || e.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  const read = (e) => {
    const s = getComputedStyle(e), size = parseFloat(s.fontSize) || 0;
    const short = [['letter-spacing', s.letterSpacing, 0.12], ['word-spacing', s.wordSpacing, 0.16]];
    // A list the browser draws has one line, whose height no style sheet sets.
    if (e.localName !== 'select') short.push(['line-height', s.lineHeight, 1.5]);
    if (e.localName === 'p') short.push(['margin-bottom', s.marginBottom, 2]);
    // A rounded length is the one asked for.
    return short.filter(([, is, times]) => !(parseFloat(is) >= times * size * 0.99 - 0.02)).map(([name, , times]) => [name, name === 'line-height' ? '1.5' : times + 'em']);
  };
  const texts = new Set();
  let n = 0;
  for (const root of __roots()) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t && n < ${REFLOW_TEXT_CAP}; t = walker.nextNode()) {
      const e = t.parentElement;
      if (!e || !t.nodeValue.trim() || e.closest('svg,script,style,noscript,template,select,datalist')) continue;
      n++;
      texts.add(e);
      const p = e.closest('p');
      if (p) texts.add(p);
    }
    for (const e of Array.from(root.querySelectorAll('input:not([type=hidden]),textarea,select'))) texts.add(e);
  }
  __settle();
  const held = window.__u11ySpaced = window.__u11ySpaced || [];
  const short = Array.from(texts).filter(shown).map((e) => [e, read(e)]).filter(([, left]) => left.length);
  for (const [e, left] of short) {
    const was = held.find((h) => h.e === e) || { e: e, was: e.getAttribute('style'), set: {} };
    if (held.indexOf(was) < 0) held.push(was);
    for (const [name, value] of left) {
      if (!was.set[name]) was.set[name] = [e.style.getPropertyValue(name), e.style.getPropertyPriority(name)];
      e.style.setProperty(name, value, 'important');
      was.set[name][2] = e.style.getPropertyValue(name);
    }
    was.now = e.getAttribute('style');
  }
  __settle();
  const kept = short.map(([e]) => e).filter((e) => read(e).length);
  return { kept: kept.length, first: kept.length ? __sel(kept[0]) : '' };
})()`;

/** What the spacing did not reach, in words; undefined when it reached every text shown. */
export async function holdTextSpacing(page: Any): Promise<string | undefined> {
  const { kept = 0, first = "" } = ((await page.evaluate(HOLD_TEXT_SPACING_STEP)) ?? {}) as { kept?: number; first?: string };
  return kept ? `the spacing asked for did not take effect on ${kept} text(s) (first: ${first}), so what it takes away there was not measured` : undefined;
}

/** Undo the text-spacing override. Identified by its whole text rather than by a handle, because
 *  `addStyleTag` returns an ElementHandle the caller's runtime may not expose. Not by one of its
 *  declarations: a page may well space its own capitals by 0.12em, and that sheet is its own. */
export const REMOVE_TEXT_SPACING_STEP = `(() => { ${OPEN_ROOTS}
  const css = ${JSON.stringify(TEXT_SPACING_CSS)};
  for (const root of __roots()) for (const s of Array.from(root.querySelectorAll('style'))) if ((s.textContent || '').trim() === css) s.remove();
  const held = window.__u11ySpaced || [];
  delete window.__u11ySpaced;
  for (const { e, was, now, set } of held) {
    // As it was, unless the page wrote there meanwhile: then only what is still ours goes.
    if (e.getAttribute('style') === now) {
      if (was === null) e.removeAttribute('style');
      else e.style.cssText = was;
    } else for (const name of Object.keys(set)) {
      const [value, priority, ours] = set[name];
      if (e.style.getPropertyValue(name) !== ours) continue;
      if (value) e.style.setProperty(name, value, priority);
      else e.style.removeProperty(name);
    }
  }
  return true;
})()`;

/** What `runLiveProbes` measured, and which criteria it is entitled to speak for. */
/** Buckets an engine older than this one does not know how to fold, and the criterion each is
 *  the sole evidence for. A writer that fills one of these and still declares the criterion
 *  measured hands a 5.41.x reader a silence it will publish as `C` — over a finding a browser
 *  reproduced. Nothing in a future version can fix a reader that already shipped; not making
 *  the claim is what a writer can do. */
const UNREADABLE_BY_OLDER: readonly ["focusObscured" | "keyboardTrap" | "liveRegion" | "reflowLost", string][] = [
  ["focusObscured", "2.4.11"],
  ["keyboardTrap", "2.1.2"],
  ["liveRegion", "4.1.3"],
  ["reflowLost", "1.4.10"],
];

export interface LiveProbeResult {
  /** Set when the page could NOT be given back as it was, with the reason: something the probes had asked
   *  for may still land on it. Open the page again before measuring or asserting anything on it. */
  unrestored?: string;
  /** The coverage contract this result is written under. See PROBES_VERSION. */
  v?: number;
  focusVisible: ProbeHit[];
  /** 2.4.11 — the focused component entirely hidden behind author-created content. Optional
   *  so every existing caller and fixture that omits it stays valid. */
  focusObscured?: ProbeHit[];
  /** 12.8 — where Tab stopped in this state, in order. */
  tabStops?: TabStop[];
  hover: ProbeHit[];
  /** 2.1.2 — focus that Tab cannot move off. Empty AND `probed` carrying "2.1.2" is the only
   *  combination that means "the ring was walked and it always let go". */
  keyboardTrap: ProbeHit[];
  reflowZoom: ProbeHit[];
  textSpacing: ProbeHit[];
  /** `widening` names the outermost boxes wider than the viewport — what a developer has to
   *  change. Absent when the page does not scroll, or from a producer that predates the naming. */
  /** How the text was enlarged, and what each way took away (1.4.4). */
  zoom?: ZoomMeasure;
  reflow: ReflowMeasure;
  /** 1.4.10 — content the narrow window cut, that nothing scrolls to. */
  reflowLost?: ProbeHit[];
  /** What a stress did that no measure can call a loss or rule out. */
  unsure?: UnsureMeasure[];
  /** 4.1.3 — content updated by an interaction outside any live region. Present only when the
   *  caller opted in: unlike every other probe here, this one TYPES INTO the page. */
  liveRegion?: ProbeHit[];
  /** The success criteria actually probed on THIS page. Absence of a hit only means
   *  something when the probe ran, which is why this travels with the hits. */
  probed: string[];
  /** Why a probe did not run, when one did not. Recorded rather than dropped: a measurement
   *  that vanishes silently is indistinguishable from a page with nothing wrong, and the
   *  criteria it would have decided then sit at « to assess » with nobody able to tell which
   *  of the two happened. */
  skipped?: { sc: string; why: string }[];
}
