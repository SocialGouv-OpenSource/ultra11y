// src/integrations/playwright.ts
import { existsSync as existsSync3, readFileSync as readFileSync3 } from "fs";
import { createRequire as createRequire3 } from "module";
import { join as join3 } from "path";

// src/consent.ts
var CONSENT_MARKERS = [
  // DSFR (système de design de l'État): the consent placeholder and the consent banner.
  { vendor: "dsfr", kind: "placeholder", cls: "fr-consent-placeholder" },
  { vendor: "dsfr", kind: "banner", cls: "fr-consent-banner" },
  // EU Cookie Compliance (Drupal).
  { vendor: "eu-cookie-compliance", kind: "banner", id: "sliding-popup" },
  { vendor: "eu-cookie-compliance", kind: "banner", cls: "eu-cookie-compliance-banner" },
  // tarteaucitron: its root and the « activate » box it puts where a blocked service was.
  { vendor: "tarteaucitron", kind: "banner", id: "tarteaucitron", idPrefix: true },
  { vendor: "tarteaucitron", kind: "placeholder", cls: "tac_activate", classPrefix: true },
  // Didomi.
  { vendor: "didomi", kind: "banner", id: "didomi-host" },
  { vendor: "didomi", kind: "banner", id: "didomi-notice" },
  { vendor: "didomi", kind: "placeholder", cls: "didomi-content-placeholder", classPrefix: true },
  // Axeptio.
  { vendor: "axeptio", kind: "banner", id: "axeptio_overlay" },
  { vendor: "axeptio", kind: "banner", cls: "axeptio_mount" },
  { vendor: "axeptio", kind: "placeholder", cls: "axeptio-placeholder", classPrefix: true }
];
var GENERIC_PLACEHOLDER = /consent.*(?:placeholder|blocked|disabled|fallback)|(?:placeholder|blocked).*consent/i;
var GENERIC_BANNER = /(?:cookie|consent).*(?:banner|popup|notice|modal|overlay|bar)$|^(?:cookie-?)?consent-?(?:banner|popup|notice|modal|overlay|bar)/i;
var CONSENT_MATCH = `
  const MARKERS = ${JSON.stringify(CONSENT_MARKERS)};
  const GP = ${GENERIC_PLACEHOLDER.toString()};
  const GB = ${GENERIC_BANNER.toString()};
  const match = (id, classes) => {
    for (const m of MARKERS) {
      if (m.id !== undefined && id && (m.idPrefix ? id.indexOf(m.id) === 0 : id === m.id)) return m;
      if (m.cls !== undefined && classes.some((c) => (m.classPrefix ? c.indexOf(m.cls) === 0 : c === m.cls))) return m;
    }
    for (const c of classes) {
      if (!/consent/i.test(c)) continue;
      if (GP.test(c)) return { vendor: 'generic', kind: 'placeholder' };
      if (GB.test(c)) return { vendor: 'generic', kind: 'banner' };
    }
    return null;
  };
  const classesOf = (e) => (typeof e.className === 'string' ? e.className.split(/\\s+/).filter(Boolean) : Array.from(e.classList || []));`;
var CONSENT_STATE = `(() => {${CONSENT_MATCH}
  const out = [];
  const seen = new Set();
  for (const e of Array.from(document.querySelectorAll('[id],[class]'))) {
    const classes = classesOf(e);
    const m = match(e.id || '', classes);
    if (!m) continue;
    // The outermost container only: the children of a banner are the banner.
    // Asked of Node itself: a form answers with its own fields, and one named parentElement never ends.
    const inner = Array.from(seen).some((box) => Node.prototype.contains.call(box, e));
    seen.add(e);
    if (inner) continue;
    const sel = e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (classes[0] ? '.' + classes[0] : '');
    out.push(m.kind + ' ' + m.vendor + ' ' + sel);
    if (out.length >= 10) break;
  }
  return out;
})()`;

// src/collector.ts
var COLLECTED_CSS = [
  "color",
  "backgroundColor",
  "backgroundImage",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "textDecorationLine",
  "textTransform",
  "lineHeight",
  "letterSpacing",
  "wordSpacing",
  "whiteSpace",
  "display",
  "visibility",
  "opacity",
  "position",
  "overflowX",
  "overflowY",
  "outlineStyle",
  "outlineWidth",
  "outlineColor",
  // All four borders + the box shadow: WCAG 1.4.11 asks whether a control's BOUNDARY is
  // perceivable, and a boundary can be drawn by any side, by the fill, by an outline or by a
  // shadow. Collecting only one side would manufacture non-conformities on the other three.
  "borderTopStyle",
  "borderRightStyle",
  "borderBottomStyle",
  "borderLeftStyle",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "borderTopColor",
  "borderRightColor",
  "borderBottomColor",
  "borderLeftColor",
  "boxShadow",
  "cursor",
  // What a contrast is measured through (#264): what paints behind what, what alters the colours
  // once painted, the colour of an SVG text, and whether the browser or the author draws a control.
  "zIndex",
  "filter",
  "mixBlendMode",
  "textShadow",
  "fill",
  "appearance",
  "colorScheme",
  "accentColor",
  // What tells two elements apart besides colour (#265): the shape of the box, the typeface, and
  // the lines of a chart.
  "borderRadius",
  "transform",
  "clipPath",
  "maskImage",
  "fontFamily",
  "stroke",
  "strokeWidth",
  "strokeDasharray"
];
var COLLECT_MAX_ELEMENTS = 5e3;
var LOADING_STATE = `(() => {
  const out = [];
  const shown = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) return false;
    const s = getComputedStyle(e);
    return s.display !== 'none' && s.visibility !== 'hidden';
  };
  const name = (e) => e.localName + (e.id ? '#' + e.id : '');
  for (const e of Array.from(document.querySelectorAll('[aria-busy="true"]'))) if (shown(e)) out.push('aria-busy="true" ' + name(e));
  for (const e of Array.from(document.querySelectorAll('[role="progressbar"]:not([aria-valuenow]), progress:not([value])'))) if (shown(e)) out.push('indeterminate progress ' + name(e));
  const PHRASE = /^(chargement( en cours)?|veuillez patienter|loading|please wait)\\s*(\\.{1,3}|\u2026)?$/i;
  const text = (e) => (e.textContent || '').replace(/\\s+/g, ' ').trim();
  if (document.body) for (const e of Array.from(document.body.querySelectorAll('p,span,div,li,h1,h2,h3,h4,h5,h6,strong,em,output,[role="status"]'))) {
    const t = text(e);
    if (t.length > 40 || !PHRASE.test(t)) continue;
    if (Array.from(e.children).some((c) => PHRASE.test(text(c)))) continue;
    if (shown(e)) out.push('text "' + t + '" ' + name(e));
  }
  return out.slice(0, 10);
})()`;
async function waitForLoaded(page, timeoutMs, intervalMs = 150) {
  const started = Date.now();
  for (; ; ) {
    let markers = [];
    try {
      const r = await page.evaluate(LOADING_STATE);
      markers = Array.isArray(r) ? r.filter((m) => typeof m === "string") : [];
    } catch {
      return { markers: [], waitedMs: Date.now() - started };
    }
    const waitedMs = Date.now() - started;
    if (!markers.length || waitedMs >= timeoutMs) return { markers, waitedMs };
    await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, Math.max(1, timeoutMs - waitedMs))));
  }
}
var LOADING_TIMEOUT_MS = 1e4;
var FULL_SCREENSHOT_MAX_HEIGHT = 8e3;
var ELEMENT_WALK = `(root) => {
  const RAW_TEXT = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes']);
  const els = [];
  const walkElements = (parent) => {
    for (const child of parent.children) {
      els.push(child);
      const name = child.localName;
      if (RAW_TEXT.has(name)) continue;
      // With scripting on, a <noscript>'s content is raw TEXT to the browser, while the reparse
      // reads it as elements (#112). Parse that text with the page's own parser and count what
      // it yields, in place, so every later ordinal still lines up. The inert parsed nodes have
      // no computed style and an empty box, which the rules read as \xAB nothing measured \xBB.
      if (name === 'noscript' && child.children.length === 0 && (child.textContent || '').includes('<')) {
        const parsed = document.createElement('template');
        parsed.innerHTML = child.textContent || '';
        walkElements(parsed.content);
        continue;
      }
      walkElements(name === 'template' && child.content ? child.content : child);
    }
  };
  walkElements(root);
  return els;
}`;
var COLLECT_SNAPSHOT = `(() => {
  const PROPS = ${JSON.stringify(COLLECTED_CSS)};
  const MAX = ${COLLECT_MAX_ELEMENTS};
  const els = (${ELEMENT_WALK})(document);
  const styles = [];
  const boxes = [];
  const n = Math.min(els.length, MAX);
  for (let i = 0; i < n; i++) {
    const el = els[i];
    const tag = el.tagName.toLowerCase();
    const cs = getComputedStyle(el);
    const css = {};
    for (const p of PROPS) {
      const v = cs[p];
      if (v !== undefined && v !== null && v !== '') css[p] = String(v);
    }
    styles.push({ i: i, tag: tag, css: css });
    const r = el.getBoundingClientRect();
    boxes.push({ i: i, tag: tag, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  }
  // The page's own stylesheets. Some criteria are properties of the STYLESHEET rather than of
  // any element's computed style \u2014 focus styling removed with no replacement (2.4.7), a media
  // query that locks the orientation (1.3.4) \u2014 and this is the only place they exist.
  // A cross-origin sheet throws on .cssRules: COUNT those instead of ignoring them, so a rule
  // reading this digest can tell "nothing there" apart from "I could not look".
  // The cap is on the ORDINARY pool only, and the traversal never stops early.
  //
  // It used to return the moment the pool filled, which abandoned every remaining sheet \u2014
  // and on a design-system app the pool fills long before the end. Measured on a real capture
  // of 38 pages: all 38 came back truncated, so rendered-focus-not-visible declined on every
  // one of them and 2.4.7 could never be decided by any number of scans. The rule was right to
  // decline (a :focus rule might have been among the dropped ones); the collector was wrong to
  // make that unavoidable.
  //
  // So the rules a rendered criterion actually READS \u2014 :focus styling, orientation locks,
  // pinned positioning, animation \u2014 are kept whatever the pool is doing, and truncated now
  // means "some ordinary rule was dropped", which is a much weaker statement. A rule can then
  // ask for what it needs instead of refusing on a cap that never concerned it.
  const cssRules = [];
  let unreadable = 0;
  let dropped = 0;
  const MAXR = 4000;
  const camel = (p) => p.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  const KEEP_SELECTOR = /:focus|:target|:active/i;
  const KEEP_PROP = /^(?:outline|position|animation|transition|transform)/;
  const walk = (list, media) => {
    for (const r of list) {
      if (typeof r.selectorText === 'string' && r.style) {
        const decls = {};
        for (let i = 0; i < r.style.length; i++) {
          const prop = r.style[i];
          decls[camel(prop)] = r.style.getPropertyValue(prop);
        }
        const keep = KEEP_SELECTOR.test(r.selectorText) || Object.keys(decls).some((k) => KEEP_PROP.test(k));
        if (cssRules.length >= MAXR && !keep) { dropped++; continue; }
        cssRules.push(media ? { selector: r.selectorText, media: media, decls: decls } : { selector: r.selectorText, decls: decls });
      } else if (r.cssRules) {
        const cond = r.conditionText || (r.media && r.media.mediaText) || media;
        walk(r.cssRules, cond);
      }
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      walk(sheet.cssRules, undefined);
    } catch (e) {
      unreadable++;
    }
  }

  // Which open <dialog>s are MODAL: showModal() makes the rest of the page inert, show() and the
  // open attribute do not, and the serialised DOM is the same either way. By ordinal, like the
  // digests; left out when there is no open dialog, or when the browser cannot say.
  let modals;
  try {
    const opened = els.map((e, i) => (e.localName === 'dialog' && e.hasAttribute('open') ? i : -1)).filter((i) => i >= 0);
    if (opened.length) modals = opened.filter((i) => els[i].matches(':modal'));
  } catch (e) {}

  const truncated = els.length > MAX;
  return {
    dom: document.documentElement.outerHTML,
    modals: modals,
    css: { v: 1, rules: cssRules, unreadable: unreadable, truncated: dropped > 0, dropped: dropped },
    title: document.title,
    // The doctype is NOT part of documentElement.outerHTML, so a capture that records only
    // the DOM drops it \u2014 and RGAA 8.1 (is a doctype present, valid, and before <html>?) then
    // has nothing to look at. Recorded as its own field for that reason.
    doctype: document.doctype ? '<!DOCTYPE ' + document.doctype.name + (document.doctype.publicId ? ' PUBLIC "' + document.doctype.publicId + '"' : '') + (document.doctype.systemId ? ' "' + document.doctype.systemId + '"' : '') + '>' : '',
    lang: document.documentElement.getAttribute('lang') || '',
    url: location.href,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    // The document's full height, so the producer knows whether a full-page screenshot adds
    // anything to the viewport one.
    docHeight: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
    // Still loading at the instant of collection: the markers, or none. Every producer runs
    // this same collector, so every producer can say so \u2014 see LOADING_STATE.
    loading: ${LOADING_STATE},
    // The consent placeholders and banners on the page (#184): a headless capture never
    // accepts cookies, so what they show is \xAB \xE9tat sans consentement \xBB, not content.
    consent: ${CONSENT_STATE},
    styles: { v: 1, entries: styles, truncated: truncated },
    boxes: { v: 1, entries: boxes, truncated: truncated }
  };
})()`;

// src/behaviour.ts
var SCRIPTS_VERSION = 2;
var BEHAVIOUR_WINDOW_MS = 2e3;
var BEHAVIOUR_CAPS = {
  listeners: 200,
  inline: 200,
  ariaMutations: 100,
  liveRegions: 50,
  updates: 50,
  motion: 30,
  animations: 30,
  resources: 100,
  intervals: 50
};
var ACTIVATION_EVENTS = ["click", "dblclick", "auxclick", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend"];
var HOVER_EVENTS = ["mouseover", "mouseenter", "mouseout", "mouseleave", "pointerover", "pointerenter", "pointerout", "pointerleave"];
var MOVE_EVENTS = ["mousemove", "pointermove"];
var KEY_EVENTS = ["keydown", "keyup", "keypress"];
var FOCUS_EVENTS = ["focus", "blur", "focusin", "focusout"];
var VALUE_EVENTS = ["change", "input", "beforeinput", "search"];
var WATCHED = /* @__PURE__ */ new Set([...ACTIVATION_EVENTS, ...HOVER_EVENTS, ...MOVE_EVENTS, ...KEY_EVENTS, ...FOCUS_EVENTS, ...VALUE_EVENTS]);
var TIMER_HOOK_BODY = (since) => `
  if (!window.__ultra11yTimers) {
    const t = { since: '${since}', intervals: new Map(), timeouts: 0, long: [], paused: false, orig: { si: window.setInterval, ci: window.clearInterval, st: window.setTimeout } };
    window.setInterval = function (fn, delay, ...rest) {
      const id = t.orig.si.call(this, fn, delay, ...rest);
      if (t.intervals.size < 500) t.intervals.set(id, Number(delay) || 0);
      return id;
    };
    window.clearInterval = function (id) {
      t.intervals.delete(id);
      return t.orig.ci.call(this, id);
    };
    window.setTimeout = function (fn, delay, ...rest) {
      if (!t.paused) {
        t.timeouts++;
        const d = Number(delay) || 0;
        if (d >= 20000 && t.long.length < 20) t.long.push(d);
      }
      return t.orig.st.call(this, fn, delay, ...rest);
    };
    Object.defineProperty(window, '__ultra11yTimers', { value: t, configurable: true, enumerable: false, writable: true });
  }`;
var TIMER_HOOK = `(() => {${TIMER_HOOK_BODY("init")}
})()`;
var BEHAVIOUR_START = `(() => {
  if (window.__ultra11yBehaviour) return true;
  const els = (${ELEMENT_WALK})(document);
  const idx = new Map();
  for (let i = 0; i < els.length; i++) idx.set(els[i], i);
  const installedTimers = !window.__ultra11yTimers;
  ${TIMER_HOOK_BODY("window")}
  // A window counts the page's timers: a hook an earlier window left paused (its close never
  // ran) counts again from here.
  window.__ultra11yTimers.paused = false;
  const B = { idx: idx, els: els, phase: 'idle', t0: performance.now(), idleMs: undefined, changed: new Map(), aria: new Map(), installedTimers: installedTimers, overflow: { changed: 0, aria: 0 }, batch: 0 };
  const inHead = (n) => !!(document.head && (n === document.head || document.head.contains(n)));
  const OWN = /^(STYLE|SCRIPT|LINK)$/;
  const track = (el, kind) => {
    if (!el || el.nodeType !== 1 || inHead(el)) return;
    let r = B.changed.get(el);
    if (!r) {
      if (B.changed.size >= 500) { B.overflow.changed++; return; }
      r = { idle: new Set(), interaction: 0, kinds: new Set() };
      B.changed.set(el, r);
    }
    if (B.phase === 'idle') r.idle.add(B.batch);
    else r.interaction++;
    r.kinds.add(kind);
  };
  // WHAT A LIVE REGION EXPOSES, read as the window opens and again when something moves in it or around
  // it. A class, a style or an attribute that changes there says nothing; a text that was not exposed
  // before does, and so does the value of a progress.
  const REGION = '[aria-live],[role~="status"],[role~="alert"],[role~="log"],[role~="marquee"],[role~="timer"],output';
  const BAR = 'progress,[role~="progressbar"]';
  const seen = (e) => (e.checkVisibility ? e.checkVisibility({ visibilityProperty: true }) : e.getClientRects().length > 0);
  const told = (r) => {
    const value = (b) => b.getAttribute('aria-valuetext') || b.getAttribute('aria-valuenow') || (b.localName === 'progress' && b.hasAttribute('value') ? Math.round(b.position * 100) + ' %' : '');
    const bars = (r.matches(BAR) ? [r] : []).concat(Array.from(r.querySelectorAll(BAR)).slice(0, 5));
    const heard = (e) => !e.closest('[aria-hidden="true"],[inert]') && seen(e);
    let text = '';
    const walker = document.createTreeWalker(r, NodeFilter.SHOW_TEXT);
    let n = 0;
    for (let t = walker.nextNode(); t && n < 200; t = walker.nextNode()) {
      const p = t.parentElement;
      if (!t.data.trim() || !p || /^(script|style|template|noscript|textarea|select|option)$/.test(p.localName)) { if (text && t.data) text += ' '; continue; }
      n++;
      if (heard(p)) text += (/^inline/.test(getComputedStyle(p).display) || p === r ? '' : ' ') + t.data;
    }
    return { raw: (r.textContent || '').slice(0, 4000) + '|' + bars.map(value).join('|'), text: text.replace(/\\s+/g, ' ').trim().slice(0, 160), value: bars.filter(heard).map(value).filter(Boolean).join(' ') };
  };
  const whole = (now) => (now.text + ' ' + now.value).trim();
  B.regions = new Map();
  B.width = window.innerWidth;
  const hear = (r, now) => {
    const all = whole(now);
    B.regions.set(r, { raw: now.raw, value: now.value, last: all, seen: all ? [all] : [], said: [], changed: false });
  };
  for (const r of Array.from(document.querySelectorAll(REGION)).slice(0, 50)) hear(r, told(r));
  const listen = (r) => {
    // One that came with its content: it held nothing before. One that was no region yet: what it holds
    // already was there.
    if (!B.regions.has(r)) {
      if (B.regions.size >= 100) return;
      hear(r, B.idx.has(r) ? told(r) : { raw: '|', text: '', value: '' });
    }
    const rec = B.regions.get(r);
    const now = told(r), all = whole(now);
    const same = now.raw === rec.raw, moved = now.value !== rec.value;
    rec.raw = now.raw;
    rec.value = now.value;
    if (all === rec.last) return;
    rec.last = all;
    // The same content, shown again or cut by a narrower window, is no message.
    const again = same && (window.innerWidth !== B.width || rec.seen.some((t) => t.indexOf(all) >= 0));
    if (all && rec.seen.length < 20) rec.seen.push(all);
    if (again) return;
    rec.changed = true;
    if (!all) return;
    const one = { text: all.slice(0, 160), ...(moved && now.value ? { progress: true } : {}), phase: B.phase };
    if (rec.said.length < 6) rec.said.push(one);
    else rec.said[5] = one; // the last word counts more than the ones before it
  };
  const around = (records) => {
    const targets = new Set();
    for (const m of records) {
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (t && targets.size < 500 && !(m.attributeName || '').startsWith('data-u11y')) targets.add(t);
    }
    const touched = new Set();
    for (const t of targets) {
      const own = t.closest(REGION);
      if (own) touched.add(own);
      for (const r of B.regions.keys()) if (r.contains(t) || t.contains(r)) touched.add(r);
    }
    for (const m of records) for (const a of Array.from(m.addedNodes || []).slice(0, 50)) {
      if (a.nodeType !== 1 || !a.isConnected) continue;
      for (const r of (a.matches(REGION) ? [a] : []).concat(Array.from(a.querySelectorAll(REGION)).slice(0, 20))) touched.add(r);
    }
    for (const r of touched) if (r.isConnected) listen(r);
  };
  B.mo = new MutationObserver((records) => {
    B.batch++;
    try { around(records); } catch (e) {}
    for (const m of records) {
      if (m.type === 'attributes') {
        const n = m.attributeName || '';
        // The probes tag what they measure; their own marks are not the page's behaviour.
        if (n.indexOf('data-u11y') === 0) continue;
        const el = m.target;
        if (n.indexOf('aria-') === 0 || n === 'role') {
          let a = B.aria.get(el);
          if (!a) {
            if (B.aria.size >= 300) { B.overflow.aria++; continue; }
            a = new Map();
            B.aria.set(el, a);
          }
          let rec = a.get(n);
          if (!rec) { rec = { from: m.oldValue, values: [], count: 0, phases: new Set() }; a.set(n, rec); }
          rec.count++;
          rec.phases.add(B.phase);
          if (rec.values.length < 6) rec.values.push(el.getAttribute(n));
        }
        track(el, 'attr:' + n);
      } else if (m.type === 'childList') {
        let real = false;
        for (const a of m.addedNodes) if (!(a.nodeType === 1 && OWN.test(a.nodeName))) real = true;
        for (const a of m.removedNodes) if (!(a.nodeType === 1 && OWN.test(a.nodeName))) real = true;
        if (real) track(m.target, 'children');
      } else if (m.type === 'characterData') {
        track(m.target.parentElement, 'text');
      }
    }
  });
  B.mo.observe(document.documentElement, { subtree: true, attributes: true, attributeOldValue: true, childList: true, characterData: true });
  const NATIVE = new Set(['button', 'select', 'textarea', 'summary', 'option', 'label', 'iframe']);
  B.native = (el) => {
    const t = el.localName;
    if (t === 'a' || t === 'area') return el.hasAttribute('href');
    if (t === 'input') return (el.getAttribute('type') || '').toLowerCase() !== 'hidden';
    if (t === 'video' || t === 'audio') return el.hasAttribute('controls');
    return NATIVE.has(t) || el.isContentEditable === true;
  };
  B.selector = (el) => {
    if (el.id) return el.localName + '#' + el.id;
    const parts = [];
    let e = el;
    for (let depth = 0; e && e.nodeType === 1 && depth < 4; depth++) {
      if (e.id) { parts.unshift(e.localName + '#' + e.id); break; }
      let p = e.localName;
      const cls = (e.getAttribute('class') || '').trim().split(/\\s+/)[0];
      if (cls) p += '.' + cls;
      const parent = e.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.localName === e.localName);
        if (same.length > 1) p += ':nth-of-type(' + (same.indexOf(e) + 1) + ')';
      }
      parts.unshift(p);
      e = parent;
    }
    return parts.join(' > ');
  };
  B.openTag = (el) => {
    let s = '<' + el.localName;
    for (const a of Array.from(el.attributes)) {
      if (a.name.indexOf('data-u11y') === 0) continue;
      s += ' ' + a.name + (a.value === '' ? '' : '="' + a.value.slice(0, 60) + '"');
      if (s.length > 160) break;
    }
    return (s + '>').slice(0, 160);
  };
  B.describe = (el) => {
    if (!el) return null;
    if (el.nodeType === 9) return { i: -1, tag: '#document', selector: 'document', root: true };
    if (el.nodeType !== 1) return null;
    const i = B.idx.has(el) ? B.idx.get(el) : -1;
    const role = el.getAttribute('role');
    const tabindex = el.getAttribute('tabindex');
    return {
      i: i,
      tag: el.localName,
      selector: B.selector(el),
      html: B.openTag(el),
      native: B.native(el),
      ...(role !== null ? { role: role } : {}),
      ...(tabindex !== null ? { tabindex: tabindex } : {}),
      root: el === document.documentElement || el === document.body,
    };
  };
  Object.defineProperty(window, '__ultra11yBehaviour', { value: B, configurable: true, enumerable: false, writable: true });
  return true;
})()`;
var BEHAVIOUR_MARK = `(() => {
  const B = window.__ultra11yBehaviour;
  if (!B) return false;
  B.phase = 'interaction';
  B.idleMs = Math.round(performance.now() - B.t0);
  // axe and the probes schedule timeouts of their own once the page is in their hands: the count
  // is taken here and the hook paused until the window closes, so the page's are never mixed
  // with ours \u2014 not in this window, and not in a later one the same hook serves.
  const T = window.__ultra11yTimers;
  B.timeoutsAtMark = T ? T.timeouts : 0;
  B.longAtMark = T ? T.long.length : 0;
  if (T) T.paused = true;
  return true;
})()`;
var behaviourFinishExpr = (domListeners) => `(() => {
  const B = window.__ultra11yBehaviour;
  if (!B) return null;
  try { B.mo.disconnect(); } catch (e) {}
  const CAPS = ${JSON.stringify(BEHAVIOUR_CAPS)};
  const truncated = {};
  const cap = (name, list) => {
    if (list.length > CAPS[name]) { truncated[name] = list.length; return list.slice(0, CAPS[name]); }
    return list;
  };
  const el$ = (el) => { const d = B.describe(el); return { i: d.i, tag: d.tag, selector: d.selector, html: d.html }; };
  const byI = (a, b) => (a.i - b.i) || (a.selector < b.selector ? -1 : a.selector > b.selector ? 1 : 0);
  const live = Array.from(B.els).filter((e) => e.isConnected);
  // Inline handlers, on what was serialized.
  const inline = [];
  for (const e of live) {
    const attrs = Array.from(e.attributes).map((a) => a.name.toLowerCase()).filter((n) => n.indexOf('on') === 0 && n.length > 2).sort();
    if (attrs.length) inline.push({ ...el$(e), attrs: attrs });
  }
  // The listeners the DOM alone can show.
  let domL = null;
  if (${domListeners ? "true" : "false"}) {
    const EVENTS = ${JSON.stringify([...WATCHED])};
    domL = [];
    const read = (target) => {
      const ev = new Set();
      if (target.attributes) for (const a of Array.from(target.attributes)) {
        const n = a.name.toLowerCase();
        if (n.indexOf('on') === 0 && EVENTS.indexOf(n.slice(2)) >= 0) ev.add(n.slice(2));
      }
      for (const t of EVENTS) { try { if (typeof target['on' + t] === 'function') ev.add(t); } catch (e) {} }
      return Array.from(ev).sort();
    };
    for (const e of live) {
      const events = read(e);
      if (events.length) domL.push({ facts: B.describe(e), events: events });
    }
    const de = read(document);
    if (de.length) domL.push({ facts: B.describe(document), events: de });
    const we = [];
    for (const t of EVENTS) { try { if (typeof window['on' + t] === 'function') we.push(t); } catch (e) {} }
    if (we.length) domL.push({ facts: { i: -1, tag: '#window', selector: 'window', root: true }, events: we });
  }
  // ARIA mutations.
  const ariaMutations = [];
  for (const [el, attrs] of B.aria) {
    for (const [name, rec] of attrs) {
      const phase = rec.phases.size > 1 ? 'both' : rec.phases.has('idle') ? 'idle' : 'interaction';
      ariaMutations.push({ ...el$(el), attr: name, from: rec.from === undefined ? null : rec.from, values: rec.values, count: rec.count, phase: phase });
    }
  }
  ariaMutations.sort((a, b) => byI(a, b) || (a.attr < b.attr ? -1 : 1));
  // Live regions, and whether what they hold changed.
  const REGION = '[aria-live],[role~="status"],[role~="alert"],[role~="log"],[role~="marquee"],[role~="timer"],output';
  const liveRegions = [];
  for (const r of Array.from(document.querySelectorAll(REGION))) {
    const rec = B.regions.get(r) || { changed: false, said: [] };
    const lv = r.getAttribute('aria-live');
    const role = r.getAttribute('role');
    const atomic = r.getAttribute('aria-atomic');
    liveRegions.push({ ...el$(r), ...(lv !== null ? { live: lv } : {}), ...(role !== null ? { role: role } : {}), ...(atomic !== null ? { atomic: atomic } : {}), changed: rec.changed, ...(rec.said.length ? { said: rec.said } : {}) });
  }
  liveRegions.sort(byI);
  // Content updated on interaction outside any live region, and what moved on its own.
  const updates = [];
  const motion = [];
  for (const [el, r] of B.changed) {
    if (!el.isConnected) continue;
    const kinds = Array.from(r.kinds).sort();
    if (r.interaction > 0 && (r.kinds.has('children') || r.kinds.has('text')) && !el.closest(REGION)) updates.push({ ...el$(el), kinds: kinds });
    if (r.idle.size >= 2) motion.push({ ...el$(el), changes: r.idle.size, kinds: kinds });
  }
  updates.sort(byI);
  motion.sort(byI);
  // Long CSS animations \u2014 moving content by the stylesheet's own declaration.
  const animations = [];
  try {
    for (const a of document.getAnimations ? document.getAnimations() : []) {
      const target = a.effect && a.effect.target;
      if (!target || target.nodeType !== 1) continue;
      const t = a.effect.getComputedTiming ? a.effect.getComputedTiming() : {};
      const iterations = t.iterations === Infinity ? 'infinite' : Number(t.iterations) || 1;
      const durationMs = Math.round(Number(t.duration) || 0);
      if (iterations !== 'infinite' && durationMs * iterations <= 5000) continue;
      animations.push({ ...el$(target), name: String(a.animationName || a.transitionProperty || a.id || 'animation'), iterations: iterations, durationMs: durationMs });
    }
  } catch (e) {}
  animations.sort(byI);
  // Timers.
  const T = window.__ultra11yTimers;
  const inlineText = Array.from(document.scripts).filter((s) => !s.src).map((s) => s.textContent || '').join('\\n');
  const count = (re) => (inlineText.match(re) || []).length;
  const refresh = document.querySelector('meta[http-equiv="refresh" i]');
  const timers = {
    source: T ? T.since : 'none',
    intervals: T ? cap('intervals', Array.from(T.intervals.values()).sort((a, b) => a - b)) : [],
    timeouts: T ? (B.timeoutsAtMark !== undefined ? B.timeoutsAtMark : T.timeouts) : 0,
    longTimeouts: T ? T.long.slice(0, B.longAtMark !== undefined ? B.longAtMark : T.long.length).sort((a, b) => a - b) : [],
    inlineSetInterval: count(/\\bsetInterval\\s*\\(/g),
    inlineSetTimeout: count(/\\bsetTimeout\\s*\\(/g),
    ...(refresh ? { metaRefresh: refresh.getAttribute('content') || '' } : {}),
  };
  if (T && B.installedTimers) {
    window.setInterval = T.orig.si;
    window.clearInterval = T.orig.ci;
    window.setTimeout = T.orig.st;
    try { delete window.__ultra11yTimers; } catch (e) {}
  } else if (T) {
    // The hook outlives this window (installed at navigation): the page is the page's again.
    T.paused = false;
  }
  // The scripts and stylesheets loaded \u2014 the ones the page had when the window opened.
  const sizeOf = (url) => {
    try {
      const e = performance.getEntriesByName(url)[0];
      const n = e ? (e.encodedBodySize || e.transferSize || e.decodedBodySize || 0) : 0;
      return n > 0 ? { size: n } : {};
    } catch (e) { return {}; }
  };
  const originOf = (url) => { try { return new URL(url, location.href).origin === location.origin ? 'same-origin' : 'cross-origin'; } catch (e) { return 'cross-origin'; } };
  const resources = [];
  for (const e of live) {
    const t = e.localName;
    if (t === 'script') {
      const src = e.getAttribute('src');
      if (src) resources.push({ kind: 'script', origin: originOf(e.src), url: e.src, ...sizeOf(e.src) });
      else if ((e.textContent || '').trim()) resources.push({ kind: 'script', origin: 'inline', size: (e.textContent || '').length });
    } else if (t === 'link' && /(^|\\s)stylesheet(\\s|$)/i.test(e.getAttribute('rel') || '') && e.getAttribute('href')) {
      resources.push({ kind: 'stylesheet', origin: originOf(e.href), url: e.href, ...sizeOf(e.href) });
    } else if (t === 'style' && (e.textContent || '').trim()) {
      resources.push({ kind: 'stylesheet', origin: 'inline', size: (e.textContent || '').length });
    }
  }
  const idleMs = B.idleMs !== undefined ? B.idleMs : Math.round(performance.now() - B.t0);
  const windowMs = Math.round(performance.now() - B.t0);
  if (B.overflow.changed) truncated.changed = B.changed.size + B.overflow.changed;
  if (B.overflow.aria) truncated.ariaElements = B.aria.size + B.overflow.aria;
  try { delete window.__ultra11yBehaviour; } catch (e) {}
  return {
    windowMs: windowMs,
    idleMs: idleMs,
    inline: cap('inline', inline),
    domListeners: domL,
    ariaMutations: cap('ariaMutations', ariaMutations),
    liveRegions: cap('liveRegions', liveRegions),
    updates: cap('updates', updates),
    motion: cap('motion', motion),
    animations: cap('animations', animations),
    timers: timers,
    resources: cap('resources', resources),
    truncated: truncated,
  };
})()`;
function classifyListener(facts, events) {
  const has = (list) => events.some((e) => list.includes(e));
  const activation = has(ACTIVATION_EVENTS);
  const hover = has(HOVER_EVENTS);
  const key = has(KEY_EVENTS);
  const focus = has(FOCUS_EVENTS);
  const native = facts.native === true;
  const role = facts.role !== void 0 && facts.role.trim() !== "" ? facts.role : void 0;
  const tabindex = facts.tabindex !== void 0 ? facts.tabindex : void 0;
  return {
    i: facts.i,
    tag: facts.tag,
    selector: facts.selector,
    ...facts.html ? { html: facts.html } : {},
    events: [...events].sort(),
    native,
    ...role !== void 0 ? { role } : {},
    ...tabindex !== void 0 ? { tabindex } : {},
    flagged: activation && !native && role === void 0 && tabindex === void 0,
    // An activation a keyboard cannot fire (a native control's click IS keyboard-fired), or a
    // hover reaction with neither a focus nor a key counterpart.
    mouseOnly: activation && !native && !key || hover && !focus && !key
  };
}
function assembleDigest(raw, targets, collected, why) {
  if (!raw) return noDigest("the capture window closed before it could be read (the page navigated or reloaded during it)");
  const listeners = [];
  const delegated = [];
  for (const t of targets ?? []) {
    const events = [...new Set(t.events.filter((e) => WATCHED.has(e)))].sort();
    if (!events.length) continue;
    if (t.facts.root) delegated.push({ target: t.facts.selector === "window" || t.facts.selector === "document" ? t.facts.selector : t.facts.tag, events });
    else listeners.push(classifyListener(t.facts, events));
  }
  listeners.sort((a, b) => a.i - b.i || a.selector.localeCompare(b.selector));
  delegated.sort((a, b) => a.target.localeCompare(b.target));
  const truncated = { ...raw.truncated ?? {} };
  const capped = (name, list) => {
    if (list.length <= BEHAVIOUR_CAPS[name]) return list;
    truncated[name] = list.length;
    return list.slice(0, BEHAVIOUR_CAPS[name]);
  };
  const ranked = [...listeners.filter((l) => l.flagged || l.mouseOnly), ...listeners.filter((l) => !l.flagged && !l.mouseOnly)];
  const kept = capped("listeners", ranked).sort((a, b) => a.i - b.i || a.selector.localeCompare(b.selector));
  return {
    v: SCRIPTS_VERSION,
    collected,
    ...why ? { why } : {},
    ...typeof raw.windowMs === "number" ? { windowMs: raw.windowMs } : {},
    ...typeof raw.idleMs === "number" ? { idleMs: raw.idleMs } : {},
    listeners: kept,
    delegated,
    inline: raw.inline ?? [],
    ariaMutations: raw.ariaMutations ?? [],
    liveRegions: raw.liveRegions ?? [],
    updates: raw.updates ?? [],
    motion: raw.motion ?? [],
    animations: raw.animations ?? [],
    ...raw.timers ? { timers: raw.timers } : {},
    resources: raw.resources ?? [],
    caps: { ...BEHAVIOUR_CAPS },
    ...Object.keys(truncated).length ? { truncated } : {}
  };
}
function noDigest(why) {
  return { v: SCRIPTS_VERSION, collected: "none", why, caps: { ...BEHAVIOUR_CAPS } };
}
var DESCRIBE_THIS = `function () { const B = window.__ultra11yBehaviour; return B ? B.describe(this) : null; }`;
var sleep = (page, ms) => page.waitForTimeout ? page.waitForTimeout(ms) : new Promise((resolve) => setTimeout(resolve, ms));
var firstLine = (e) => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 200);
function pageListeners(list) {
  const instrumentation = new Set(list.filter((l) => l.type.startsWith("__playwright")).map((l) => l.scriptId));
  return list.filter((l) => !(l.scriptId !== void 0 && instrumentation.has(l.scriptId)));
}
async function cdpListeners(s) {
  const group = "ultra11y-behaviour";
  const evaluate = async (expression) => (await s.send("Runtime.evaluate", { expression, objectGroup: group })).result?.objectId;
  try {
    await s.send("DOM.getDocument", { depth: 0 });
    const docId = await evaluate("document");
    if (!docId) throw new Error("no document object");
    const all = pageListeners(
      (await s.send("DOMDebugger.getEventListeners", { objectId: docId, depth: -1, pierce: false })).listeners ?? []
    );
    const byNode = /* @__PURE__ */ new Map();
    for (const l of all) {
      if (l.backendNodeId === void 0 || !WATCHED.has(l.type)) continue;
      const set = byNode.get(l.backendNodeId) ?? /* @__PURE__ */ new Set();
      set.add(l.type);
      byNode.set(l.backendNodeId, set);
    }
    const out = [];
    const nodes = [...byNode.entries()].slice(0, BEHAVIOUR_CAPS.listeners * 3);
    for (const [backendNodeId, events] of nodes) {
      try {
        const resolved = await s.send("DOM.resolveNode", { backendNodeId, objectGroup: group });
        const objectId = resolved.object?.objectId;
        if (!objectId) continue;
        const r = await s.send("Runtime.callFunctionOn", { objectId, functionDeclaration: DESCRIBE_THIS, returnByValue: true });
        const facts = r.result?.value;
        if (facts) out.push({ facts, events: [...events] });
      } catch {
      }
    }
    const winId = await evaluate("window");
    if (winId) {
      const w = pageListeners((await s.send("DOMDebugger.getEventListeners", { objectId: winId })).listeners ?? []);
      const events = [...new Set(w.map((l) => l.type).filter((t) => WATCHED.has(t)))];
      if (events.length) out.push({ facts: { i: -1, tag: "#window", selector: "window", root: true }, events });
    }
    return out;
  } finally {
    await s.send("Runtime.releaseObjectGroup", { objectGroup: group }).catch(() => {
    });
  }
}
async function startBehaviour(page, opts = {}) {
  let opened = false;
  let why = "";
  try {
    opened = await page.evaluate(BEHAVIOUR_START) === true;
    if (!opened) why = "the page refused the capture script";
  } catch (e) {
    why = `the capture script failed: ${firstLine(e)}`;
  }
  let marked = false;
  let targets;
  let fallback = "";
  const readListeners = async () => {
    const ctx = opts.cdp === false ? void 0 : page.context?.();
    const newSession = ctx?.newCDPSession;
    if (!ctx || !newSession) {
      targets = null;
      fallback = opts.cdp === false ? "CDP disabled by the producer" : "no CDP session on this page object";
      return;
    }
    let session;
    try {
      session = await newSession.call(ctx, page);
      targets = await cdpListeners(session);
    } catch (e) {
      targets = null;
      fallback = `CDP unavailable: ${firstLine(e)}`;
    } finally {
      await session?.detach?.().catch(() => {
      });
    }
  };
  return {
    async idle(ms = BEHAVIOUR_WINDOW_MS) {
      if (!opened || marked) return;
      await sleep(page, ms);
      marked = true;
      await page.evaluate(BEHAVIOUR_MARK).catch(() => {
      });
      await readListeners();
    },
    async finish() {
      if (!opened) return noDigest(why);
      if (!marked) {
        marked = true;
        await page.evaluate(BEHAVIOUR_MARK).catch(() => {
        });
      }
      if (targets === void 0) await readListeners();
      const found = targets ?? null;
      let raw;
      try {
        raw = await page.evaluate(behaviourFinishExpr(found === null));
      } catch (e) {
        return noDigest(`the capture window could not be read: ${firstLine(e)}`);
      }
      if (found !== null) return assembleDigest(raw, found, "cdp");
      return assembleDigest(raw, raw?.domListeners ?? [], "dom", `${fallback} \u2014 listeners attached with addEventListener are invisible to the DOM`);
    }
  };
}

// src/document-store.ts
import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
var DOCUMENTS_DIR = ".ultra11y/documents";
var DOCUMENT_MAX_COUNT = 20;
var DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
var DOCUMENT_TIMEOUT_MS = 2e4;
var PDF_WORD = /(?:^|[^\p{L}\p{N}])pdf(?:$|[^\p{L}\p{N}])/iu;
function namesPdf(s) {
  return !!s && PDF_WORD.test(s);
}
function urlNamesPdf(u) {
  let s = `${u.pathname}${u.search}`;
  try {
    s = decodeURIComponent(s);
  } catch {
  }
  return s.split(/[^\p{L}\p{N}]+/u).some((tok) => tok.toLowerCase() === "pdf");
}
function documentCandidate(link, page, base = page) {
  const href = (link.href ?? "").trim();
  if (!href || href.startsWith("#") || /^(?:javascript|mailto|tel|data|blob):/i.test(href)) return void 0;
  let u;
  try {
    u = new URL(href, base);
  } catch {
    return void 0;
  }
  if (u.protocol !== page.protocol) return void 0;
  if (u.protocol !== "http:" && u.protocol !== "https:" && u.protocol !== "file:") return void 0;
  if ((u.protocol === "http:" || u.protocol === "https:") && u.host !== page.host) return void 0;
  const candidate = /\.pdf$/i.test(u.pathname) || (link.type ?? "").trim().toLowerCase() === "application/pdf" || link.download === true || namesPdf(link.text) || namesPdf(link.ariaLabel) || namesPdf(link.title) || urlNamesPdf(u);
  if (!candidate) return void 0;
  u.hash = "";
  return u.href;
}
function hasPdfHeader(bytes) {
  return bytes.toString("latin1", 0, Math.min(bytes.length, 1024)).includes("%PDF-");
}
function looksLikePdf(contentType, bytes) {
  const ct = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return ct === "application/pdf" || hasPdfHeader(bytes);
}
function sameOriginHop(start, next) {
  if (next.protocol !== "http:" && next.protocol !== "https:") return false;
  if (next.origin === start.origin) return true;
  return start.protocol === "http:" && next.protocol === "https:" && next.hostname === start.hostname;
}
async function fetchDocument(url, fetcher, opts = {}) {
  const maxBytes = opts.maxBytes ?? DOCUMENT_MAX_BYTES;
  const maxRedirects = opts.maxRedirects ?? 5;
  let start;
  try {
    start = new URL(url);
  } catch {
    return { reason: `unreadable URL ${url}` };
  }
  let current = url;
  for (let hop = 0; ; hop++) {
    let res;
    try {
      res = await fetcher(current);
    } catch (e) {
      return { reason: `request failed: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (res.status >= 300 && res.status < 400 && res.header("location")) {
      await res.discard?.().catch(() => void 0);
      if (hop >= maxRedirects) return { reason: `more than ${maxRedirects} redirects` };
      let next;
      try {
        next = new URL(res.header("location"), current);
      } catch {
        return { reason: `unreadable redirect to ${res.header("location")}` };
      }
      if (!sameOriginHop(start, next)) return { reason: `redirected off-origin to ${next.href}` };
      current = next.href;
      continue;
    }
    if (res.status < 200 || res.status >= 300) {
      await res.discard?.().catch(() => void 0);
      return { reason: `HTTP ${res.status}` };
    }
    const declared = Number(res.header("content-length") ?? "");
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.discard?.().catch(() => void 0);
      return { reason: `larger than ${maxBytes} bytes` };
    }
    let bytes;
    try {
      bytes = await res.body(maxBytes);
    } catch (e) {
      return { reason: `request failed: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (!bytes) return { reason: `larger than ${maxBytes} bytes` };
    const type = res.header("content-type");
    if (!looksLikePdf(type, bytes))
      return { reason: `not a PDF \u2014 the response is ${type ? type.split(";")[0].trim() : "untyped"} with no %PDF- header (a login page, an error page?)` };
    return { bytes, url: current };
  }
}
var SIDECAR_KIND = "ultra11y-document";
var SIDECAR_VERSION = 1;
function readDocumentOrigin(pdfPath) {
  const side = pdfPath.replace(/\.pdf$/i, ".json");
  if (side === pdfPath || !existsSync(side)) return void 0;
  try {
    const raw = JSON.parse(readFileSync(side, "utf8"));
    if (!raw || typeof raw !== "object" || raw.v !== SIDECAR_VERSION) return void 0;
    if (raw.kind !== SIDECAR_KIND && !(raw.kind === void 0 && /(?:^|[\\/])[0-9a-f]{64}\.pdf$/i.test(pdfPath))) return void 0;
    const url = typeof raw.url === "string" ? raw.url : void 0;
    const pages = Array.isArray(raw.pages) ? raw.pages.filter((p) => typeof p === "string") : void 0;
    return { ...url ? { url } : {}, ...pages?.length ? { pages: [...new Set(pages)].sort() } : {} };
  } catch {
    return void 0;
  }
}
function recordDocumentPages(file, url, pageIds) {
  const prev = readDocumentOrigin(file);
  const pages = [.../* @__PURE__ */ new Set([...prev?.pages ?? [], ...pageIds])].sort();
  writeFileSync(file.replace(/\.pdf$/i, ".json"), `${JSON.stringify({ kind: SIDECAR_KIND, v: SIDECAR_VERSION, url: prev?.url ?? url, pages }, null, 2)}
`);
}
function documentDigest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
function storeDocument(root, url, bytes, pageIds) {
  const dir = join(root, DOCUMENTS_DIR);
  const sha = documentDigest(bytes);
  const file = join(dir, `${sha}.pdf`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, bytes);
  recordDocumentPages(file, url, pageIds);
  return file;
}

// src/axe-engine.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "fs";
import { createRequire } from "module";
import { dirname, join as join2 } from "path";
import { fileURLToPath } from "url";
var AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
var AXE_CORE_PIN = "4.13.0";
var BUILDER_SPEC = "@axe-core/playwright";
var SOURCE_SPEC = "axe-core/axe.min.js";
var PACKAGE_SPEC = "axe-core/package.json";
var sourceCache = /* @__PURE__ */ new Map();
var localizedCache = /* @__PURE__ */ new Map();
function readAxeLocale(sourcePath, lang) {
  if (lang !== "fr") return void 0;
  try {
    const data = JSON.parse(readFileSync2(join2(dirname(sourcePath), "locales", `${lang}.json`), "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : void 0;
  } catch {
    return void 0;
  }
}
function withLocale(source, locale) {
  return `${source}
;try{axe.configure({locale:${JSON.stringify(locale)}})}catch(e){}
`;
}
function locateSource(anchor) {
  const tryFrom = (from) => {
    try {
      const req = createRequire(from);
      const path = req.resolve(SOURCE_SPEC);
      const version = req(PACKAGE_SPEC).version ?? "unknown";
      return { path, version };
    } catch {
      return void 0;
    }
  };
  const direct = tryFrom(anchor);
  if (direct) return direct;
  try {
    return tryFrom(createRequire(anchor).resolve(BUILDER_SPEC));
  } catch {
    return void 0;
  }
}
function loadBuilder(anchor) {
  try {
    const mod = createRequire(anchor)(BUILDER_SPEC);
    const B = mod.default ?? mod.AxeBuilder ?? mod;
    return typeof B === "function" ? B : void 0;
  } catch {
    return void 0;
  }
}
function insideUltra11y(anchor) {
  let dir;
  try {
    dir = dirname(anchor.startsWith("file:") ? fileURLToPath(anchor) : anchor);
  } catch {
    return false;
  }
  for (; ; ) {
    const manifest = join2(dir, "package.json");
    if (existsSync2(manifest)) {
      try {
        return JSON.parse(readFileSync2(manifest, "utf8")).name === "ultra11y";
      } catch {
        return false;
      }
    }
    const up = dirname(dir);
    if (up === dir) return false;
    dir = up;
  }
}
function axeFallbackNote(origin, version, path, lang) {
  const fr = lang === "fr";
  if (origin === "project")
    return fr ? `ultra11y : l\u2019axe-core \xE9pingl\xE9 d\u2019ultra11y (${AXE_CORE_PIN}) n\u2019est pas r\xE9solvable ici \u2014 c\u2019est l\u2019axe-core du projet audit\xE9 qui tourne, en version ${version} (${path}). Cette version est consign\xE9e dans chaque r\xE9sultat et dans l\u2019annexe du rapport ; elle ne compte que si elle s\u2019\xE9carte de ${AXE_CORE_PIN} (r\xE8gles ajout\xE9es ou modifi\xE9es d\u2019une version \xE0 l\u2019autre). Quand la version \xE9pingl\xE9e est exig\xE9e, lancez l\u2019audit avec \`npx -y ultra11y\`, qui apporte ses d\xE9pendances.` : `ultra11y: its own axe-core ${AXE_CORE_PIN} is not resolvable here \u2014 running the audited project's axe-core ${version} (${path}). That version is recorded with every result and in the report annex; it matters only when it drifts from ${AXE_CORE_PIN} (rules added or changed between versions). When the pinned version is required, run the audit with \`npx -y ultra11y\`, which brings its dependencies.`;
  if (origin === "unpinned")
    return fr ? `ultra11y : l\u2019axe-core r\xE9solu depuis le package d\u2019ultra11y est en version ${version}, pas la version \xE9pingl\xE9e ${AXE_CORE_PIN} (${path}). Cette version est consign\xE9e dans chaque r\xE9sultat ; r\xE9installez les d\xE9pendances d\u2019ultra11y pour ex\xE9cuter la version \xE9pingl\xE9e.` : `ultra11y: the axe-core resolved from ultra11y's own package is ${version}, not the pinned ${AXE_CORE_PIN} (${path}). Results are recorded with that version; reinstall ultra11y's dependencies to run the pinned one.`;
  return void 0;
}
function resolveAxeEngine(opts) {
  const self = opts.self ?? import.meta.url;
  const project = join2(opts.cwd, "package.json");
  const AxeBuilder = loadBuilder(self) ?? loadBuilder(project);
  if (!AxeBuilder) {
    throw new Error(`${BUILDER_SPEC} resolves neither from ultra11y itself nor from ${opts.cwd}.`);
  }
  const own = locateSource(self);
  const located = own ?? locateSource(project);
  if (!located) throw new Error(`axe-core resolves neither from ultra11y itself nor from ${opts.cwd}.`);
  let source = sourceCache.get(located.path);
  if (source === void 0) {
    source = readFileSync2(located.path, "utf8");
    sourceCache.set(located.path, source);
  }
  const origin = own && insideUltra11y(self) ? located.version === AXE_CORE_PIN ? "ultra11y" : "unpinned" : "project";
  const note = axeFallbackNote(origin, located.version, located.path, opts.lang ?? "fr");
  let locale;
  if (opts.lang === "fr") {
    const key = `${located.path}
${opts.lang}`;
    let localized = localizedCache.get(key);
    if (localized === void 0) {
      const data = readAxeLocale(located.path, opts.lang);
      if (data) {
        localized = withLocale(source, data);
        localizedCache.set(key, localized);
      }
    }
    if (localized !== void 0) {
      source = localized;
      locale = opts.lang;
    }
  }
  return {
    AxeBuilder,
    source,
    ...locale ? { locale } : {},
    sourcePath: located.path,
    version: located.version,
    origin,
    ...note ? { note } : {}
  };
}
var AXE_CONTRAST_MAX = 200;
function axeContrasts(results, result) {
  const rule = results?.find((r) => r?.id === "color-contrast");
  return (rule?.nodes ?? []).slice(0, AXE_CONTRAST_MAX).map((n) => {
    const data = n.any?.[0]?.data;
    return {
      result,
      target: (n.target ?? []).map(String),
      html: String(n.html ?? "").slice(0, 200),
      ...typeof data?.contrastRatio === "number" ? { ratio: data.contrastRatio } : {},
      ...typeof data?.messageKey === "string" ? { reason: data.messageKey } : {}
    };
  });
}
async function runAxe(engine, page, runner) {
  const res = await new engine.AxeBuilder({ page, axeSource: engine.source }).withTags([...AXE_TAGS]).analyze();
  const contrast = [...axeContrasts(res.violations, "fail"), ...axeContrasts(res.incomplete, "undecided")];
  return {
    violations: res.violations ?? [],
    ...contrast.length ? { contrast } : {},
    engine: { version: res.testEngine?.version ?? engine.version, origin: engine.origin, ...runner ? { runner } : {} }
  };
}

// src/messages.ts
var BUTTON_KIND = {
  submit: { fr: "Bouton d'envoi d'un formulaire", en: "Submit button of a form" },
  reset: { fr: "Bouton de r\xE9initialisation d'un formulaire", en: "Reset button of a form" },
  "form-script": { fr: "Commande script\xE9e plac\xE9e dans un formulaire", en: "Scripted control placed in a form" },
  script: { fr: "Commande hors formulaire", en: "Control outside any form" }
};
var buttonKind = (p, lang) => BUTTON_KIND[p.fn ?? ""]?.[lang] ?? (lang === "fr" ? "Bouton" : "Button");
var buttonTest = (p, lang) => {
  if (!BUTTON_KIND[p.fn ?? ""]) return "";
  const test2 = p.fn === "submit" || p.fn === "reset" ? "11.9.1" : "7.1.1";
  return lang === "fr" ? ` (test RGAA ${test2})` : ` (RGAA test ${test2})`;
};
var twinNote = (p, lang) => {
  if (p.twin === void 0) return "";
  return lang === "fr" ? ` Un autre composant de la page, \xAB ${p.twin} \xBB (${p.twinSelector}, ligne ${p.twinLine}), d\xE9clare la m\xEAme action : s'il est accessible, il satisfait le test 7.1.1 pour ce composant, ce qui reste \xE0 v\xE9rifier.` : ` Another control of the page, "${p.twin}" (${p.twinSelector}, line ${p.twinLine}), declares the same action: if it is accessible, it meets test 7.1.1 for this one, which remains to be checked.`;
};
var STRESSED = {
  reflow: { fr: "Dans une fen\xEAtre de 320 px de large", en: "In a window 320px wide" },
  vertical: { fr: "Dans une fen\xEAtre de 256 px de haut", en: "In a window 256px high" },
  "zoom-text": { fr: "Avec le texte agrandi \xE0 200 %", en: "With the text enlarged to 200 %" },
  "zoom-page": { fr: "Avec la page zoom\xE9e \xE0 200 %", en: "With the page zoomed to 200 %" },
  spacing: {
    fr: "Avec l'espacement du texte augment\xE9 (lignes 1,5, paragraphes 2, lettres 0,12, mots 0,16)",
    en: "With the text spacing raised (lines 1.5, paragraphs 2, letters 0.12, words 0.16)"
  }
};
var axName = (p) => p.ax === void 0 ? { fr: "", en: "" } : p.ax === "" ? { fr: " L'arbre d'accessibilit\xE9 du navigateur ne lui donne aucun nom.", en: " The browser's accessibility tree gives it no name." } : {
  fr: ` L'arbre d'accessibilit\xE9 du navigateur ne lui donne pour nom que son placeholder (\xAB ${p.ax} \xBB).`,
  en: ` The browser's accessibility tree gives it no name but its placeholder ("${p.ax}").`
};
var SPECIAL_CASE = {
  inactive: { fr: "composant inactif", en: "inactive component" },
  "text-identified": {
    fr: "composant identifi\xE9 par son texte, dont la limite n'est pas n\xE9cessaire",
    en: "component identified by its text, whose boundary is not needed"
  },
  "browser-default": { fr: "apparence par d\xE9faut du navigateur, non modifi\xE9e", en: "browser default rendering, left unchanged" },
  decorative: { fr: "texte d\xE9coratif", en: "decorative text" },
  logo: { fr: "texte d'un logo", en: "text of a logo" },
  mechanism: { fr: "m\xE9canisme de la page donnant un contraste suffisant", en: "page mechanism giving a sufficient contrast" },
  "large-bold": {
    fr: "texte en gras entre 18,5px et 18,66px, agrandi pour le RGAA seulement",
    en: "bold text between 18.5px and 18.66px, large for RGAA only"
  },
  "same-colour": { fr: "texte de la couleur m\xEAme de son fond, donc non visible", en: "text of the very colour of its background, hence not visible" },
  "text-shadow": { fr: "ombre port\xE9e autour du texte", en: "shadow around the text" },
  glyph: { fr: "ic\xF4ne dont la couleur n'est pas prouv\xE9e", en: "icon whose colour is not proven" },
  frame: { fr: "limite dessin\xE9e par un autre \xE9l\xE9ment", en: "boundary drawn by another element" }
};
var DIFFERS = {
  "other-colours": { fr: "les couleurs calcul\xE9es ici atteignent le seuil", en: "the colours computed here reach the threshold" },
  "special-case": { fr: "un cas particulier du crit\xE8re s'applique", en: "a special case of the criterion applies" },
  "background-settled": { fr: "le fond n'a pas pu \xEAtre \xE9tabli ici", en: "the background could not be settled here" },
  "not-reported": { fr: "axe-core n'a rien signal\xE9", en: "axe-core reported nothing" }
};
var PART = {
  text: { fr: "texte", en: "text" },
  fill: { fr: "fond du composant", en: "component fill" },
  border: { fr: "bordure", en: "border" },
  outline: { fr: "contour", en: "outline" },
  shadow: { fr: "ombre", en: "shadow" },
  glyph: { fr: "ic\xF4ne", en: "icon" },
  frame: { fr: "cadre d'un autre \xE9l\xE9ment", en: "frame of another element" }
};
var RESOLVED = {
  opaque: { fr: "fond opaque", en: "opaque background" },
  composited: { fr: "couleurs compos\xE9es avec les transparences", en: "colours composited through the transparencies" },
  screenshot: { fr: "fond lu sur la capture d'\xE9cran", en: "background read on the screenshot" }
};
var values = (p, lang) => {
  const size = p.size === void 0 ? "" : lang === "fr" ? `, ${p.size}px, graisse ${p.weight}` : `, ${p.size}px, weight ${p.weight}`;
  const how = RESOLVED[String(p.resolved)]?.[lang];
  return `${PART[String(p.part)]?.[lang] ?? p.part} ${p.fg} ${lang === "fr" ? "sur" : "on"} ${p.bg}${size}${how ? `, ${how}` : ""}`;
};
var confronted = (p, lang) => {
  if (p.axeUndecided !== void 0) return lang === "fr" ? `axe-core n'a pas pu trancher (${p.axeUndecided})` : `axe-core could not decide (${p.axeUndecided})`;
  if (p.axe === void 0) return "";
  return p.axe === "not-reported" ? DIFFERS["not-reported"][lang] : `${lang === "fr" ? "axe-core rel\xE8ve un \xE9chec" : "axe-core reports a failure"}: ${DIFFERS[String(p.axe)]?.[lang] ?? p.axe}`;
};
function contrastDetail(p, lang) {
  if (p.fg === void 0) return "";
  const doubt = p.exception === void 0 ? "" : SPECIAL_CASE[p.exception]?.[lang];
  const axe = confronted(p, lang);
  return [
    ` ${lang === "fr" ? "Mesur\xE9" : "Measured"}: ${values(p, lang)}.`,
    doubt ? lang === "fr" ? ` \xC0 v\xE9rifier, un cas particulier peut s'appliquer : ${doubt}.` : ` To check, a special case may apply: ${doubt}.` : "",
    axe ? ` ${axe[0].toUpperCase()}${axe.slice(1)}.` : ""
  ].join("").replace(/(Mesuré|échec):/g, "$1 :");
}
function missingCue(missing, lang) {
  if (!missing)
    return lang === "fr" ? " \u2014 invisible pour qui ne per\xE7oit pas cette diff\xE9rence de couleur" : " \u2014 invisible to anyone who does not perceive that colour difference";
  const states = String(missing).split("+");
  return lang === "fr" ? ` \u2014 et rien d'autre qu'une couleur ne le signale ${states.map((s) => s === "hover" ? "au survol" : "au focus").join(" ni ")}` : ` \u2014 and nothing but a colour signals it on ${states.join(" or ")}`;
}
var UNKNOWN_DOCTYPE = {
  fr: " \xC0 v\xE9rifier : rien n'\xE9tablit ici que le type de document de la page est HTML, et HTML 4 ou XHTML peuvent l'accepter.",
  en: " To check: nothing here establishes that the document type of the page is HTML, and HTML 4 or XHTML may accept it."
};
var OWN_NAMES = {
  fr: " Chaque champ porte toutefois un intitul\xE9 ou un attribut (title, aria-label, aria-labelledby, aria-describedby) qui peut suffire \xE0 dire \xE0 quel groupe il appartient : \xE0 juger.",
  en: " Each field does carry a label or an attribute (title, aria-label, aria-labelledby, aria-describedby) that may be enough to tell which group it belongs to: to be judged."
};
var MSG_CATALOG = {
  // ---- Document rules (src/rules/pdf.ts) ----
  "pdf-untagged": {
    message: {
      fr: (p) => `Document PDF non balis\xE9 (PDF ${p.version}) \u2014 ${p.marked === "yes" ? "/MarkInfo d\xE9clare le balisage" : "pas de /MarkInfo << /Marked true >>"}, ${p.structTree === "yes" ? "un arbre de structure existe" : "pas d'arbre de structure (/StructTreeRoot)"} : une technologie d'assistance lit un flux de texte sans titres, listes ni tableaux.`,
      en: (p) => `Untagged PDF document (PDF ${p.version}) \u2014 ${p.marked === "yes" ? "/MarkInfo declares it marked" : "no /MarkInfo << /Marked true >>"}, ${p.structTree === "yes" ? "a structure tree exists" : "no structure tree (/StructTreeRoot)"}: assistive technology reads a flat stream of text with no headings, lists or tables.`
    },
    remediation: {
      fr: () => `Produisez un PDF balis\xE9 (PDF/UA-1) depuis l'outil source, ou proposez une version alternative accessible (HTML ou document balis\xE9) ; v\xE9rifiez le r\xE9sultat avec veraPDF ou PAC. En JavaScript, utilisez PDFKit (https://github.com/foliojs/pdfkit) : options \`subset: 'PDF/UA'\`, \`tagged: true\`, \`displayTitle: true\`, \`lang\`, un titre dans \`info\`, des polices TrueType ou OpenType incorpor\xE9es, et tout le contenu balis\xE9 ou marqu\xE9 comme artefact. PDFKit ne balise ni les annotations (dont les liens) ni les formulaires : pour ces contenus, pr\xE9voyez une version alternative accessible.`,
      en: () => `Produce a tagged PDF (PDF/UA-1) from the source tool, or offer an accessible alternative version (HTML or a tagged document); check the result with veraPDF or PAC. In JavaScript, use PDFKit (https://github.com/foliojs/pdfkit): options \`subset: 'PDF/UA'\`, \`tagged: true\`, \`displayTitle: true\`, \`lang\`, a title in \`info\`, embedded TrueType or OpenType fonts, and all content tagged or marked as an artifact. PDFKit does not tag annotations (links included) or forms: for those, provide an accessible alternative version.`
    }
  },
  "pdf-lang-missing": {
    message: {
      fr: () => `Le document PDF ne d\xE9clare pas de langue (/Lang absent du catalogue) \u2014 la synth\xE8se vocale ne sait pas dans quelle langue le lire.`,
      en: () => `The PDF document declares no language (no /Lang in the catalog) \u2014 speech synthesis cannot tell which language to read it in.`
    },
    remediation: {
      fr: () => `D\xE9clarez la langue du document (ex. /Lang (fr-FR)) dans l'outil qui produit le PDF.`,
      en: () => `Declare the document language (e.g. /Lang (en-GB)) in the tool that produces the PDF.`
    }
  },
  "pdf-title-missing": {
    message: {
      fr: (p) => p.titleState === "not-displayed" ? `Le document PDF a un titre (\xAB ${p.title} \xBB) mais /ViewerPreferences /DisplayDocTitle n'est pas vrai \u2014 le lecteur affiche le nom du fichier \xE0 la place.` : `Le document PDF n'a pas de titre (ni /Title dans les m\xE9tadonn\xE9es, ni dc:title XMP).`,
      en: (p) => p.titleState === "not-displayed" ? `The PDF document has a title ("${p.title}") but /ViewerPreferences /DisplayDocTitle is not true \u2014 the viewer shows the file name instead.` : `The PDF document has no title (no /Title in its metadata, no XMP dc:title).`
    },
    remediation: {
      fr: () => `Renseignez un titre pertinent dans les m\xE9tadonn\xE9es du document et activez l'affichage du titre (DisplayDocTitle).`,
      en: () => `Set a relevant title in the document metadata and turn on title display (DisplayDocTitle).`
    }
  },
  "pdf-no-text": {
    message: {
      fr: (p) => `Document PDF sans texte extractible (${p.pages} page(s), ${p.images} image(s), aucune police ni op\xE9rateur de texte) \u2014 un document num\xE9ris\xE9 dont le contenu est inaccessible \xE0 une technologie d'assistance.`,
      en: (p) => `PDF document with no extractable text (${p.pages} page(s), ${p.images} image(s), no font and no text operator) \u2014 a scanned document whose content assistive technology cannot reach.`
    },
    remediation: {
      fr: () => `Fournissez le document source en texte r\xE9el (ou passez-le en reconnaissance de caract\xE8res puis balisez-le), ou proposez une version alternative accessible.`,
      en: () => `Provide the source document as real text (or OCR it and then tag it), or offer an accessible alternative version.`
    }
  },
  "pdf-structure-shallow": {
    message: {
      fr: (p) => p.gap === "table-no-th" ? `Le document PDF est balis\xE9, mais ${p.without} tableau(x) sur ${p.tables} n'a(ont) aucune cellule d'en-t\xEAte (TH).` : `Le document PDF est balis\xE9, mais son arbre de structure (${p.elements} \xE9l\xE9ment(s)) ne contient aucun titre (H, H1\u2013H6).`,
      en: (p) => p.gap === "table-no-th" ? `The PDF document is tagged, but ${p.without} of its ${p.tables} table(s) have no header cell (TH).` : `The PDF document is tagged, but its structure tree (${p.elements} element(s)) holds no heading (H, H1\u2013H6).`
    },
    remediation: {
      fr: (p) => p.gap === "table-no-th" ? `Balisez les cellules d'en-t\xEAte des tableaux de donn\xE9es en TH (avec /Scope), si le tableau en a.` : `Balisez les intertitres du document en titres (H1\u2013H6), s'il en comporte.`,
      en: (p) => p.gap === "table-no-th" ? `Tag data-table header cells as TH (with /Scope), where the table has them.` : `Tag the document's headings as H1\u2013H6, where it has any.`
    }
  },
  "document-language-missing": {
    message: {
      fr: () => `La page n'a pas de langue par d\xE9faut sur <html> et au moins un texte visible n'h\xE9rite d'aucun attribut lang/xml:lang.`,
      en: () => `The page has no default language on <html>, and at least one visible text node inherits no lang/xml:lang attribute.`
    },
    remediation: {
      fr: () => `D\xE9clarez lang sur <html>, ou sur chaque texte (ou l'un de ses anc\xEAtres) conform\xE9ment au test RGAA 8.3.1.`,
      en: () => `Declare lang on <html>, or on every text node (or one of its ancestors) as allowed by RGAA test 8.3.1.`
    }
  },
  "html-lang-xml-lang-mismatch": {
    message: {
      fr: (p) => `lang="${p.lang}" et xml:lang="${p.xmlLang}" se contredisent sur <html>.`,
      en: (p) => `lang="${p.lang}" and xml:lang="${p.xmlLang}" conflict on <html>.`
    },
    remediation: {
      fr: () => `Utilisez le m\xEAme code de langue valide et pertinent dans les deux attributs, ou conservez seulement lang en HTML5.`,
      en: () => `Use the same valid and relevant language tag in both attributes, or keep only lang in HTML5.`
    }
  },
  "duplicate-attribute": {
    message: {
      fr: (p) => `L'attribut ${p.attr} est d\xE9clar\xE9 plusieurs fois sur la m\xEAme balise \u2014 le code g\xE9n\xE9r\xE9 est invalide.`,
      en: (p) => `The ${p.attr} attribute is declared more than once on the same tag \u2014 the generated markup is invalid.`
    },
    remediation: {
      fr: (p) => `Conservez une seule d\xE9claration de ${p.attr}.`,
      en: (p) => `Keep a single ${p.attr} declaration.`
    }
  },
  "presentational-children-focusable": {
    message: {
      fr: (p) => `Un descendant focalisable est plac\xE9 dans role="${p.role}", dont les enfants sont pr\xE9sentatifs \u2014 l'arbre d'accessibilit\xE9 est contradictoire.`,
      en: (p) => `A focusable descendant sits inside role="${p.role}", whose children are presentational \u2014 the accessibility tree conflicts.`
    },
    remediation: {
      fr: () => `Placez l'\xE9l\xE9ment interactif hors du composant, ou impl\xE9mentez l'interaction sur le composant ARIA lui-m\xEAme.`,
      en: () => `Move the interactive element outside the component, or implement the interaction on the ARIA component itself.`
    }
  },
  "decorative-marked-exposed": {
    message: {
      fr: (p) => `Ce <${p.tag}> est explicitement d\xE9coratif mais reste expos\xE9 par son nom ou sa pr\xE9sence dans l'ordre de tabulation.`,
      en: (p) => `This <${p.tag}> is explicitly decorative but remains exposed by its name or sequential focusability.`
    },
    remediation: {
      fr: () => `Retirez le nom et la focalisation de l'\xE9l\xE9ment d\xE9coratif, ou retirez son marquage d\xE9coratif s'il porte r\xE9ellement une fonction.`,
      en: () => `Remove the decorative element's name and focusability, or remove the decorative marking if it actually has a function.`
    }
  },
  "menuitem-empty-name": {
    message: {
      fr: () => `Cet \xE9l\xE9ment de menu n'a aucun nom accessible.`,
      en: () => `This menu item has no accessible name.`
    },
    remediation: {
      fr: () => `Fournissez un texte visible ou un nom accessible pertinent \xE0 l'\xE9l\xE9ment de menu.`,
      en: () => `Give the menu item visible text or a relevant accessible name.`
    }
  },
  "text-spacing-important": {
    message: {
      fr: (p) => `${p.property}: ${p.value} !important emp\xEAche l'espacement RGAA requis (minimum ${p.minimum}).`,
      en: (p) => `${p.property}: ${p.value} !important prevents the required RGAA spacing override (minimum ${p.minimum}).`
    },
    remediation: {
      fr: (p) => `Retirez !important de ${p.property}, ou utilisez une valeur au moins \xE9gale au seuil requis.`,
      en: (p) => `Remove !important from ${p.property}, or use a value at least equal to the required threshold.`
    }
  },
  "table-scope-invalid": {
    message: {
      fr: (p) => `scope="${p.scope}" n'est pas une valeur d'association d'en-t\xEAte valide.`,
      en: (p) => `scope="${p.scope}" is not a valid header-association value.`
    },
    remediation: {
      fr: () => `Utilisez scope="row", "col", "rowgroup" ou "colgroup" selon la port\xE9e r\xE9elle de l'en-t\xEAte.`,
      en: () => `Use scope="row", "col", "rowgroup", or "colgroup" according to the header's actual reach.`
    }
  },
  // ---- Theme 1 — Images (src/rules/images.ts) ---------------------------------
  "img-alt-missing": {
    message: {
      fr: (p) => `<${p.tag}> sans attribut alt ni nom accessible \u2014 alternative textuelle manquante.`,
      en: (p) => `<${p.tag}> has no alt attribute or accessible name \u2014 missing text alternative.`
    },
    remediation: {
      fr: () => `Ajoutez alt="\u2026" (description si l'image porte de l'information, alt="" si elle est d\xE9corative).`,
      en: () => `Add alt="\u2026" (a description if the image conveys information, alt="" if it is decorative).`
    }
  },
  "area-alt-missing": {
    message: {
      fr: () => `Zone cliquable d'une image r\xE9active (<area href>) sans alternative textuelle : rien n'indique o\xF9 elle m\xE8ne.`,
      en: () => `Clickable zone of an image map (<area href>) with no text alternative: nothing says where it leads.`
    },
    remediation: {
      fr: () => `Donnez \xE0 la zone un alt qui indique sa destination ; c'est aussi le nom que le lien aura pour les technologies d'assistance.`,
      en: () => `Give the zone an alt that states its destination; it is also the name the link will have for assistive technologies.`
    }
  },
  "img-alt-missing-link": {
    message: {
      fr: (p) => `<${p.tag}> sans alternative textuelle dans un lien sans intitul\xE9 \u2014 c'est l'intitul\xE9 du lien qui manque.`,
      en: (p) => `<${p.tag}> has no text alternative inside a link with no name \u2014 what is missing is the link's name.`
    },
    remediation: {
      fr: () => `Intitulez le lien, pas l'image : si elle est son seul contenu, son alt indique la destination du lien ; si un lien voisin m\xE8ne au m\xEAme endroit, r\xE9unissez les deux en un seul lien contenant le texte et l'image avec alt="".`,
      en: () => `Name the link, not the picture: if the image is its only content, its alt states where the link goes; if a neighbouring link leads to the same place, merge the two into one link holding the text and the image with alt="".`
    }
  },
  "img-alt-missing-button": {
    message: {
      fr: (p) => `<${p.tag}> sans alternative textuelle dans un bouton sans intitul\xE9 \u2014 c'est l'intitul\xE9 du bouton qui manque.`,
      en: (p) => `<${p.tag}> has no text alternative inside a button with no name \u2014 what is missing is the button's name.`
    },
    remediation: {
      fr: () => `Intitulez le bouton par l'action qu'il d\xE9clenche : un alt sur l'image si elle est son seul contenu, ou un texte dans le bouton et alt="" sur l'image.`,
      en: () => `Name the button after the action it triggers: an alt on the image if it is the only content, or text in the button and alt="" on the image.`
    }
  },
  "img-alt-missing-decorative": {
    message: {
      fr: (p) => `<${p.tag}> sans attribut alt dans un lien ou un bouton qui a d\xE9j\xE0 un intitul\xE9 (texte, aria-label, aria-labelledby ou title) \u2014 l'image n'y ajoute rien, elle est d\xE9corative et doit \xEAtre ignor\xE9e.`,
      en: (p) => `<${p.tag}> has no alt attribute inside a link or button that already has a name (text, aria-label, aria-labelledby or title) \u2014 the image adds nothing to it, so it is decorative and must be ignored.`
    },
    remediation: {
      fr: () => `Ajoutez alt="" (ou aria-hidden="true") ; si l'image apporte une information que l'intitul\xE9 n'a pas, d\xE9crivez-la dans alt="\u2026".`,
      en: () => `Add alt="" (or aria-hidden="true"); if the image carries information the name does not, describe it in alt="\u2026".`
    }
  },
  "autocomplete-token-invalid": {
    message: {
      fr: (p) => `autocomplete="${p.value}" n'appartient pas au vocabulaire HTML \u2014 la finalit\xE9 du champ n'est pas identifiable.`,
      en: (p) => `autocomplete="${p.value}" is not in the HTML autofill vocabulary \u2014 the field's purpose is not identifiable.`
    },
    remediation: {
      fr: () => `Utilisez un token de la liste WCAG \xAB Input Purposes \xBB (par ex. given-name, email, tel, postal-code, current-password).`,
      en: () => `Use a token from the WCAG "Input Purposes" list (e.g. given-name, email, tel, postal-code, current-password).`
    }
  },
  "credential-entry-blocked.paste": {
    message: {
      fr: (p) => `Le collage est bloqu\xE9 sur ce champ <input type="${p.type}"> \u2014 la saisie du secret devient un test de m\xE9moire.`,
      en: (p) => `Paste is blocked on this <input type="${p.type}"> \u2014 entering the secret becomes a memory test.`
    },
    remediation: {
      fr: () => `Retirez le gestionnaire qui annule l'\xE9v\xE9nement paste : les gestionnaires de mots de passe doivent pouvoir remplir le champ.`,
      en: () => `Remove the handler cancelling the paste event: password managers must be able to fill the field.`
    }
  },
  "credential-entry-blocked.autocomplete": {
    message: {
      fr: (p) => `autocomplete="off" sur un champ d'identification (<input type="${p.type}">) \u2014 le remplissage automatique est d\xE9sactiv\xE9.`,
      en: (p) => `autocomplete="off" on a credential field (<input type="${p.type}">) \u2014 automatic filling is disabled.`
    },
    remediation: {
      fr: () => `D\xE9clarez la finalit\xE9 r\xE9elle (autocomplete="username" / "current-password" / "one-time-code") au lieu de "off".`,
      en: () => `Declare the real purpose (autocomplete="username" / "current-password" / "one-time-code") instead of "off".`
    }
  },
  "on-input-context-change": {
    message: {
      fr: (p) => `Changer la valeur de ce <${p.tag}> d\xE9clenche seul un changement de contexte (envoi/navigation).`,
      en: (p) => `Changing this <${p.tag}>'s value alone triggers a change of context (submit/navigation).`
    },
    remediation: {
      fr: () => `Attendez une action explicite (bouton \xAB Valider \xBB), ou annoncez le changement avant qu'il ne survienne.`,
      en: () => `Wait for an explicit action (a "Submit" button), or announce the change before it happens.`
    }
  },
  "label-in-name-mismatch": {
    message: {
      fr: (p) => `Le libell\xE9 visible \xAB ${p.visible} \xBB n'est pas contenu dans le nom accessible \xAB ${p.name} \xBB \u2014 la commande vocale \xE9choue.`,
      en: (p) => `The visible label "${p.visible}" is not contained in the accessible name "${p.name}" \u2014 voice control fails.`
    },
    remediation: {
      fr: (p) => `Faites commencer aria-label par le texte visible (\xAB ${p.visible} \u2026 \xBB), ou retirez aria-label et laissez le texte nommer le contr\xF4le.`,
      en: (p) => `Start aria-label with the visible text ("${p.visible} \u2026"), or drop aria-label and let the text name the control.`
    }
  },
  "field-label-in-name-mismatch": {
    message: {
      fr: (p) => `L'\xE9tiquette visible du champ \xAB ${p.visible} \xBB n'est pas contenue dans son nom accessible \xAB ${p.name} \xBB : l'aria-label la remplace (test RGAA 11.2.5).`,
      en: (p) => `The field's visible label "${p.visible}" is not contained in its accessible name "${p.name}": the aria-label replaces it.`
    },
    remediation: {
      fr: () => `Retirez l'aria-label pour que le <label> nomme le champ, ou faites-le contenir l'\xE9tiquette visible.`,
      en: () => `Drop the aria-label so the <label> names the field, or make it contain the visible label.`
    }
  },
  "headers-attr-dangling": {
    message: {
      fr: (p) => `headers="${p.ids}" ne d\xE9signe aucune cellule d'en-t\xEAte de ce tableau \u2014 l'association n'existe pas.`,
      en: (p) => `headers="${p.ids}" points at no header cell of this table \u2014 the association does not exist.`
    },
    remediation: {
      fr: () => `Faites pointer headers vers les id de <th> du M\xCAME tableau, ou utilisez scope="col"/"row".`,
      en: () => `Point headers at the ids of <th> cells in the SAME table, or use scope="col"/"row".`
    }
  },
  "th-no-data-cells": {
    message: {
      fr: () => `Cet en-t\xEAte n'est r\xE9f\xE9renc\xE9 par aucune cellule de donn\xE9es alors que le tableau utilise headers \u2014 il n'en-t\xEAte rien.`,
      en: () => `This header is referenced by no data cell although the table uses headers \u2014 it heads nothing.`
    },
    remediation: {
      fr: () => `Ajoutez son id au headers des cellules qu'il en-t\xEAte, ou retirez-le s'il ne sert qu'\xE0 la mise en forme.`,
      en: () => `Add its id to the headers of the cells it heads, or remove it if it is purely presentational.`
    }
  },
  "dl-structure.foreign-child": {
    message: {
      fr: (p) => `<${p.tag}> comme enfant direct de <dl> \u2014 seuls <dt>, <dd> (et <div> les groupant) sont admis.`,
      en: (p) => `<${p.tag}> as a direct child of <dl> \u2014 only <dt>, <dd> (and a grouping <div>) are allowed.`
    },
    remediation: {
      fr: () => `D\xE9placez le contenu dans un <dd>, ou sortez-le de la liste de d\xE9finitions.`,
      en: () => `Move the content into a <dd>, or take it out of the description list.`
    }
  },
  "dl-structure.orphan": {
    message: {
      fr: (p) => `<${p.tag}> hors de tout <dl> \u2014 la relation terme/description n'est pas expos\xE9e.`,
      en: (p) => `<${p.tag}> outside any <dl> \u2014 the term/description relationship is not exposed.`
    },
    remediation: {
      fr: (p) => `Enveloppez les paires <dt>/<dd> dans un <dl> (le <${p.tag}> seul n'a aucune s\xE9mantique).`,
      en: (p) => `Wrap the <dt>/<dd> pairs in a <dl> (a lone <${p.tag}> carries no semantics).`
    }
  },
  "invalid-aria-attr": {
    message: {
      fr: (p) => `Attribut ${p.attr} inconnu de WAI-ARIA \u2014 il est ignor\xE9 par les navigateurs et n'expose rien.`,
      en: (p) => `${p.attr} is not a WAI-ARIA attribute \u2014 browsers ignore it, so it exposes nothing.`
    },
    remediation: {
      fr: (p) => `Corrigez l'orthographe de ${p.attr} (par ex. aria-labelledby, aria-describedby) ou retirez l'attribut.`,
      en: (p) => `Fix the spelling of ${p.attr} (e.g. aria-labelledby, aria-describedby) or remove the attribute.`
    }
  },
  "invalid-aria-value": {
    message: {
      fr: (p) => `${p.attr}="${p.value}" n'est pas une valeur admise \u2014 l'\xE9tat est trait\xE9 comme absent.`,
      en: (p) => `${p.attr}="${p.value}" is not an allowed value \u2014 the state is treated as absent.`
    },
    remediation: {
      fr: (p) => `Utilisez une valeur d\xE9finie par WAI-ARIA pour ${p.attr} (par ex. true/false, ou un entier pour aria-level).`,
      en: (p) => `Use a value WAI-ARIA defines for ${p.attr} (e.g. true/false, or an integer for aria-level).`
    }
  },
  "invalid-aria-value.dangling-required": {
    message: {
      fr: (p) => `role="${p.role}" exige ${p.attr}, mais ${p.attr}="${p.value}" ne d\xE9signe aucun \xE9l\xE9ment de la page \u2014 la relation requise n'existe pas.`,
      en: (p) => `role="${p.role}" requires ${p.attr}, but ${p.attr}="${p.value}" names no element of the page \u2014 the required relationship does not exist.`
    },
    remediation: {
      fr: (p) => `Faites pointer ${p.attr} vers l'id d'un \xE9l\xE9ment pr\xE9sent dans la page.`,
      en: (p) => `Point ${p.attr} at the id of an element present in the page.`
    }
  },
  "aria-prohibited-attr.unsupported": {
    message: {
      fr: (p) => `${p.attrs} n'est pas pris en charge par le r\xF4le ${p.role} \u2014 la propri\xE9t\xE9 est ignor\xE9e et l'\xE9tat voulu n'est pas restitu\xE9.`,
      en: (p) => `${p.attrs} is not supported by the ${p.role} role \u2014 the property is dropped and the intended state never reaches the user.`
    },
    remediation: {
      fr: (p) => `Retirez ${p.attrs}, ou donnez \xE0 l'\xE9l\xE9ment le r\xF4le qui porte cette propri\xE9t\xE9.`,
      en: (p) => `Remove ${p.attrs}, or give the element the role that carries this property.`
    }
  },
  "aria-required-attr": {
    message: {
      fr: (p) => `role="${p.role}" sans ${p.attrs} \u2014 l'\xE9tat requis par ce r\xF4le n'est pas expos\xE9.`,
      en: (p) => `role="${p.role}" without ${p.attrs} \u2014 the state this role requires is not exposed.`
    },
    remediation: {
      fr: (p) => `Ajoutez ${p.attrs} et tenez la valeur \xE0 jour, ou utilisez l'\xE9l\xE9ment natif \xE9quivalent qui g\xE8re l'\xE9tat seul.`,
      en: (p) => `Add ${p.attrs} and keep it in sync, or use the native element, which manages the state on its own.`
    }
  },
  "aria-required-parent": {
    message: {
      fr: (p) => `role="${p.role}" hors de son conteneur requis (${p.parents}) \u2014 le r\xF4le n'est pas expos\xE9.`,
      en: (p) => `role="${p.role}" outside its required container (${p.parents}) \u2014 the role is not exposed.`
    },
    remediation: {
      fr: (p) => `Placez l'\xE9l\xE9ment dans un conteneur ${p.parents}, ou reliez-le via aria-owns.`,
      en: (p) => `Put the element inside a ${p.parents} container, or wire it up with aria-owns.`
    }
  },
  "aria-prohibited-attr": {
    message: {
      fr: (p) => `role="${p.role}" interdit un nom d'auteur, mais ${p.attrs} en fournit un \u2014 restitution impr\xE9visible.`,
      en: (p) => `role="${p.role}" prohibits an author-provided name, yet ${p.attrs} supplies one \u2014 restitution is unpredictable.`
    },
    remediation: {
      fr: (p) => `Retirez ${p.attrs}, ou donnez \xE0 l'\xE9l\xE9ment un r\xF4le qui accepte d'\xEAtre nomm\xE9.`,
      en: (p) => `Remove ${p.attrs}, or give the element a role that accepts a name.`
    }
  },
  "img-alt-missing.title-only": {
    message: {
      fr: (p) => `<${p.tag}> sans alt : le nom accessible vient du seul title, restitu\xE9 de fa\xE7on peu fiable (survol uniquement).`,
      en: (p) => `<${p.tag}> has no alt: its accessible name comes from title alone, which is restituted unreliably (hover only).`
    },
    remediation: {
      fr: () => `Recommandation : d\xE9placez le texte du title vers alt="\u2026" (alt="" si l'image est d\xE9corative).`,
      en: () => `Recommendation: move the title text into alt="\u2026" (alt="" if the image is decorative).`
    }
  },
  "decorative-alt-misuse.empty-but-named": {
    message: {
      fr: () => `Image d\xE9corative (alt="") mais nomm\xE9e par aria-label/title \u2014 incoh\xE9rence d\xE9coratif/informatif.`,
      en: () => `Decorative image (alt="") but named via aria-label/title \u2014 decorative/informative inconsistency.`
    },
    remediation: {
      fr: () => `Si l'image est d\xE9corative, retirez aria-label/title ; sinon donnez un alt descriptif.`,
      en: () => `If the image is decorative, remove aria-label/title; otherwise give it a descriptive alt.`
    }
  },
  "decorative-alt-misuse.role-but-alt": {
    message: {
      fr: (p) => `Image en role="${p.role}" mais porteuse d'un alt non vide \u2014 d\xE9clar\xE9e d\xE9corative pourtant nomm\xE9e.`,
      en: (p) => `Image with role="${p.role}" but carrying a non-empty alt \u2014 declared decorative yet named.`
    },
    remediation: {
      fr: (p) => `Retirez role="${p.role}" si l'image est informative, ou videz l'alt si elle est d\xE9corative.`,
      en: (p) => `Remove role="${p.role}" if the image is informative, or empty the alt if it is decorative.`
    }
  },
  "canvas-fallback-missing": {
    message: {
      fr: () => `<canvas> sans contenu alternatif ni nom accessible.`,
      en: () => `<canvas> has no fallback content or accessible name.`
    },
    remediation: {
      fr: () => `Placez un contenu de repli entre <canvas>\u2026</canvas> ou ajoutez role="img" + aria-label.`,
      en: () => `Place fallback content between <canvas>\u2026</canvas>, or add role="img" + aria-label.`
    }
  },
  "input-image-alt-missing": {
    message: {
      fr: () => `<input type="image"> sans alt ni nom accessible \u2014 le bouton image n'a pas d'alternative textuelle.`,
      en: () => `<input type="image"> has no alt or accessible name \u2014 the image button has no text alternative.`
    },
    remediation: {
      fr: () => `Ajoutez alt="\u2026" d\xE9crivant l'action du bouton (ex. alt="Rechercher").`,
      en: () => `Add alt="\u2026" describing the button's action (e.g. alt="Search").`
    }
  },
  "object-embed-no-name": {
    message: {
      fr: (p) => `<${p.tag}> sans nom accessible ni contenu de repli \u2014 m\xE9dia embarqu\xE9 sans alternative textuelle.`,
      en: (p) => `<${p.tag}> has no accessible name or fallback content \u2014 embedded media with no text alternative.`
    },
    remediation: {
      fr: () => `Ajoutez aria-label/title d\xE9crivant le contenu (et un contenu de repli textuel dans <object>\u2026</object>), ou aria-hidden="true" si d\xE9coratif.`,
      en: () => `Add aria-label/title describing the content (and text fallback content inside <object>\u2026</object>), or aria-hidden="true" if decorative.`
    }
  },
  "figure-caption-unassociated": {
    message: {
      fr: (p) => {
        const m = String(p.missing).split(",");
        const parts = [
          m.includes("role") ? `pas de role="figure" ou "group"` : "",
          m.includes("aria-label") ? "pas d'aria-label" : "",
          m.includes("aria-label-mismatch") ? "un aria-label diff\xE9rent de la l\xE9gende" : ""
        ].filter(Boolean);
        return `<figure> l\xE9gend\xE9e (\xAB ${p.caption} \xBB) : ${parts.join(", ")} \u2014 la l\xE9gende n'est pas reli\xE9e \xE0 l'image (test RGAA 1.9.1).`;
      },
      en: (p) => {
        const m = String(p.missing).split(",");
        const parts = [
          m.includes("role") ? `no role="figure" or "group"` : "",
          m.includes("aria-label") ? "no aria-label" : "",
          m.includes("aria-label-mismatch") ? "an aria-label that differs from the caption" : ""
        ].filter(Boolean);
        return `Captioned <figure> ("${p.caption}"): ${parts.join(", ")} \u2014 the caption is not tied to the image.`;
      }
    },
    remediation: {
      fr: (p) => `Ajoutez role="figure" et aria-label="${p.caption}" sur la balise <figure>, identique au contenu du <figcaption>.`,
      en: (p) => `Add role="figure" and aria-label="${p.caption}" to the <figure>, identical to the <figcaption> content.`
    }
  },
  "chart-no-accessible-name": {
    message: {
      fr: (p) => `Graphique (<${p.tag}> ${p.cls}) sans nom accessible \u2014 alternative textuelle manquante.`,
      en: (p) => `Chart (<${p.tag}> ${p.cls}) has no accessible name \u2014 missing text alternative.`
    },
    remediation: {
      fr: () => `Enveloppez le graphique dans <div role="img" aria-label="\u2026"> d\xE9crivant la tendance (ou ajoutez un <title>/aria-label).`,
      en: () => `Wrap the chart in <div role="img" aria-label="\u2026"> describing the trend (or add a <title>/aria-label).`
    }
  },
  // ---- Theme 2 — Frames (src/rules/frames.ts) ---------------------------------
  "iframe-title-missing": {
    message: {
      fr: () => `<iframe> sans attribut title \u2014 le cadre n'a pas de titre.`,
      en: () => `<iframe> has no title attribute \u2014 the frame has no title.`
    },
    remediation: {
      fr: () => `Ajoutez un title d\xE9crivant le contenu du cadre, ex. title="Carte de localisation".`,
      en: () => `Add a title describing the frame's content, e.g. title="Location map".`
    }
  },
  // ---- Theme 3 — Colours (src/rules/colors.ts) --------------------------------
  "contrast-literal": {
    message: {
      fr: (p) => `Contraste insuffisant : ratio ${p.ratio}:1 entre le texte et son fond (minimum ${p.min}:1 pour du texte ${p.textSize === "large" ? "large" : "normal"}).`,
      en: (p) => `Insufficient contrast: ${p.ratio}:1 ratio between the text and its background (minimum ${p.min}:1 for ${p.textSize === "large" ? "large" : "normal"} text).`
    },
    remediation: {
      fr: (p) => `Assombrissez le texte ou \xE9claircissez le fond pour atteindre au moins ${p.min}:1 (contraste calcul\xE9 sur des couleurs inline litt\xE9rales).`,
      en: (p) => `Darken the text or lighten the background to reach at least ${p.min}:1 (contrast computed from literal inline colours).`
    }
  },
  // ---- Rendered tier (src/rules/rendered.ts) — decided from a page snapshot's signals -----
  // These say WHERE the measurement came from, because that is what makes them auditable: a
  // computed style, or a region of the screenshot. An auditor can go and re-check either.
  "rendered-contrast": {
    message: {
      fr: (p) => `Contraste insuffisant au rendu : ratio ${p.ratio}:1 entre le texte et son fond effectif (minimum ${p.min}:1 pour du texte ${p.textSize === "large" ? "large" : "normal"}).${contrastDetail(p, "fr")}`,
      en: (p) => `Insufficient contrast at render: ${p.ratio}:1 between the text and its effective background (minimum ${p.min}:1 for ${p.textSize === "large" ? "large" : "normal"} text).${contrastDetail(p, "en")}`
    },
    remediation: {
      fr: (p) => `Assombrissez le texte ou \xE9claircissez le fond pour atteindre au moins ${p.min}:1 (mesur\xE9 sur les styles calcul\xE9s de la page rendue).`,
      en: (p) => `Darken the text or lighten the background to reach at least ${p.min}:1 (measured from the rendered page's computed styles).`
    }
  },
  "rendered-contrast-pixel": {
    message: {
      fr: (p) => `Contraste insuffisant mesur\xE9 sur la capture d'\xE9cran : ratio ${p.ratio}:1 (minimum ${p.min}:1 pour du texte ${p.textSize === "large" ? "large" : "normal"}). Le fond vient d'une image, d'un d\xE9grad\xE9 ou d'un autre \xE9l\xE9ment, invisible aux styles calcul\xE9s.${contrastDetail(p, "fr")}`,
      en: (p) => `Insufficient contrast measured on the screenshot: ${p.ratio}:1 (minimum ${p.min}:1 for ${p.textSize === "large" ? "large" : "normal"} text). The background comes from an image, a gradient or another element, which computed styles cannot express.${contrastDetail(p, "en")}`
    },
    remediation: {
      fr: (p) => `Garantissez au moins ${p.min}:1 sur toute la zone : ajoutez un fond opaque sous le texte, un voile, ou une ombre port\xE9e. Le fond a \xE9t\xE9 mesur\xE9 sur les pixels de la zone occup\xE9e par le texte.`,
      en: (p) => `Guarantee at least ${p.min}:1 across the whole area: add an opaque backing behind the text, a scrim, or a text shadow. The background was measured on the pixels of the text's own box.`
    }
  },
  "axe-contrast-disagreement": {
    message: {
      fr: (p) => `${p.help} (axe : color-contrast). ultra11y ne conclut pas comme axe-core sur cet \xE9l\xE9ment : ${DIFFERS[String(p.why)]?.fr ?? p.why}.`,
      en: (p) => `${p.help} (axe: color-contrast). ultra11y does not conclude like axe-core on this element: ${DIFFERS[String(p.why)]?.en ?? p.why}.`
    },
    remediation: {
      fr: () => `Relevez les deux couleurs r\xE9ellement affich\xE9es sur l'\xE9l\xE9ment, puis corrigez-les si leur contraste est sous le seuil.`,
      en: () => `Read the two colours actually displayed on the element, then fix them if their contrast is below the threshold.`
    }
  },
  "rendered-link-colour-only": {
    message: {
      fr: (p) => `Lien dans un bloc de texte distingu\xE9 par la COULEUR SEULE (\xE9cart de ${p.ratio}:1 avec le texte environnant, sans soulignement, bordure, fond ni ic\xF4ne)${missingCue(p.missing, "fr")}.`,
      en: (p) => `Link inside a text block distinguished by COLOUR ALONE (${p.ratio}:1 apart from the surrounding text, with no underline, border, background or icon)${missingCue(p.missing, "en")}.`
    },
    remediation: {
      fr: () => `Ajoutez un indice non chromatique : text-decoration: underline (le plus simple), une bordure basse, ou une graisse nettement sup\xE9rieure. \xC0 d\xE9faut, un contraste d'au moins 3:1 avec le texte environnant ET un indice au survol/focus.`,
      en: () => `Add a non-colour cue: text-decoration: underline (simplest), a bottom border, or a distinctly heavier weight. Failing that, at least 3:1 contrast with the surrounding text AND a cue on hover/focus.`
    }
  },
  "rendered-nontext-contrast": {
    message: {
      fr: (p) => `Limite du composant <${p.control}> non perceptible : rien de ce qu'il dessine (fond, bordure, contour, ic\xF4ne) n'atteint 3:1 ; le mieux contrast\xE9 est \xE0 ${p.ratio}:1.${contrastDetail(p, "fr")}`,
      en: (p) => `The <${p.control}> boundary is not perceivable: nothing it draws (fill, border, outline, icon) reaches 3:1; the best contrasted part is at ${p.ratio}:1.${contrastDetail(p, "en")}`
    },
    remediation: {
      fr: () => `Donnez au composant une bordure visible contrastant \xE0 3:1 avec le fond environnant, ou un fond distinct du fond environnant \xE0 3:1. Un box-shadow ou un outline visible conviennent aussi.`,
      en: () => `Give the control a visible border at 3:1 against the surrounding background, or a fill distinct from it at 3:1. A visible box-shadow or outline also qualifies.`
    }
  },
  "rendered-focus-not-visible": {
    message: {
      fr: (p) => `La feuille de styles supprime l'indicateur de focus (\`${p.selector}\`) et aucune r\xE8gle \`:focus\` ne le remplace \u2014 un utilisateur au clavier ne peut plus savoir o\xF9 il se trouve.`,
      en: (p) => `The stylesheet removes the focus indicator (\`${p.selector}\`) and no \`:focus\` rule puts one back \u2014 a keyboard user can no longer tell where they are.`
    },
    remediation: {
      fr: () => `Ne supprimez jamais outline sans remplacement. Si le style par d\xE9faut ne convient pas, remplacez-le : \`:focus-visible { outline: 2px solid <couleur contrast\xE9e>; outline-offset: 2px }\`.`,
      en: () => `Never remove outline without a replacement. If the default does not fit, replace it: \`:focus-visible { outline: 2px solid <contrasting colour>; outline-offset: 2px }\`.`
    }
  },
  "rendered-orientation-lock": {
    message: {
      fr: (p) => `Le contenu est verrouill\xE9 dans une seule orientation : \`@media ${p.media}\` applique \`transform: ${p.transform}\` au document \u2014 l'utilisateur ne peut pas consulter la page dans l'orientation de son choix.`,
      en: (p) => `Content is locked to a single orientation: \`@media ${p.media}\` applies \`transform: ${p.transform}\` to the document \u2014 the user cannot view the page in the orientation they need.`
    },
    remediation: {
      fr: () => `Supprimez la rotation et rendez la mise en page responsive dans les deux orientations. Un verrouillage n'est admis que si l'orientation est essentielle (piano, ch\xE8que bancaire).`,
      en: () => `Remove the rotation and make the layout work in both orientations. Locking is only acceptable where the orientation is essential (a piano keyboard, a bank cheque).`
    }
  },
  // ---- Theme 5 — Data tables (src/rules/tables.ts) ----------------------------
  "data-table-no-headers.no-th": {
    message: {
      fr: () => `Tableau de donn\xE9es sans <th> \u2014 en-t\xEAtes de colonne/ligne non d\xE9clar\xE9s.`,
      en: () => `Data table with no <th> \u2014 column/row headers are not declared.`
    },
    remediation: {
      fr: () => `D\xE9clarez les en-t\xEAtes avec <th>, et associez-les via scope="col"/"row" (ou headers/id).`,
      en: () => `Declare headers with <th>, and associate them via scope="col"/"row" (or headers/id).`
    }
  },
  "data-table-no-headers.no-assoc": {
    message: {
      fr: () => `Tableau de donn\xE9es avec <th> mais sans scope/headers \u2014 association cellule\u2194en-t\xEAte absente.`,
      en: () => `Data table with <th> but no scope/headers \u2014 the cell\u2194header association is missing.`
    },
    remediation: {
      fr: () => `Ajoutez scope="col"/"row" sur les <th> (ou headers="\u2026"/id sur cellules complexes).`,
      en: () => `Add scope="col"/"row" on the <th> elements (or headers="\u2026"/id for complex cells).`
    }
  },
  "table-caption-missing": {
    message: {
      fr: () => `Tableau de donn\xE9es sans <caption> ni nom accessible \u2014 titre du tableau absent.`,
      en: () => `Data table with no <caption> or accessible name \u2014 the table has no title.`
    },
    remediation: {
      fr: () => `Ajoutez un <caption> en premi\xE8re position du <table> (ou aria-label/aria-labelledby).`,
      en: () => `Add a <caption> as the first child of the <table> (or aria-label/aria-labelledby).`
    }
  },
  "layout-table-data-markup": {
    message: {
      fr: (p) => `Tableau de mise en forme (role="${p.role}") utilisant du balisage de donn\xE9es (th/caption/scope).`,
      en: (p) => `Layout table (role="${p.role}") using data markup (th/caption/scope).`
    },
    remediation: {
      fr: () => `Retirez th/caption/scope/headers d'un tableau de pr\xE9sentation, ou faites-en un vrai tableau de donn\xE9es.`,
      en: () => `Remove th/caption/scope/headers from a presentation table, or turn it into a real data table.`
    }
  },
  "sortable-header-no-aria-sort": {
    message: {
      fr: () => `En-t\xEAte de colonne triable sans aria-sort \u2014 l'\xE9tat de tri (croissant/d\xE9croissant) n'est pas restitu\xE9.`,
      en: () => `Sortable column header with no aria-sort \u2014 the sort state (ascending/descending) is not conveyed.`
    },
    remediation: {
      fr: () => `Ajoutez aria-sort="none|ascending|descending" sur le <th> tri\xE9, et masquez le glyphe de tri (aria-hidden="true").`,
      en: () => `Add aria-sort="none|ascending|descending" on the sorted <th>, and hide the sort glyph (aria-hidden="true").`
    }
  },
  "table-empty-data-cell": {
    message: {
      fr: () => `Cellule de donn\xE9es vide (ou r\xE9duite \xE0 \xAB - \xBB) : restitu\xE9e \xAB vide \xBB par les lecteurs d'\xE9cran.`,
      en: () => `Empty data cell (or reduced to "-"): announced as "blank" by screen readers.`
    },
    remediation: {
      fr: () => `Ajoutez un texte masqu\xE9 (classe sr-only) pr\xE9cisant l'absence de valeur, ex. \xAB Non renseign\xE9 \xBB.`,
      en: () => `Insert hidden text (an sr-only class) stating the absence of a value, e.g. "Not provided".`
    }
  },
  // ---- Theme 6/7 — Links & buttons (src/rules/links.ts) -----------------------
  "link-empty-name": {
    message: {
      fr: () => `Lien sans intitul\xE9 \u2014 aucun nom accessible.`,
      en: () => `Link with no label \u2014 no accessible name.`
    },
    remediation: {
      fr: () => `Donnez un intitul\xE9 textuel au lien (texte visible, ou aria-label si vraiment n\xE9cessaire).`,
      en: () => `Give the link a text label (visible text, or aria-label if truly necessary).`
    }
  },
  "button-empty-name": {
    message: {
      fr: (p) => `${buttonKind(p, "fr")} sans intitul\xE9 \u2014 aucun nom accessible${buttonTest(p, "fr")}.${twinNote(p, "fr")}`,
      en: (p) => `${buttonKind(p, "en")} with no label \u2014 no accessible name${buttonTest(p, "en")}.${twinNote(p, "en")}`
    },
    remediation: {
      fr: () => `Donnez un intitul\xE9 au bouton (texte, value, ou aria-label).`,
      en: () => `Give the button a label (text, value, or aria-label).`
    }
  },
  "icon-only-control-unnamed": {
    message: {
      fr: (p) => `${p.kind === "link" ? "Lien" : buttonKind(p, "fr")} avec une ic\xF4ne seule (img/svg/i) sans nom accessible${buttonTest(p, "fr")}.${twinNote(p, "fr")}`,
      en: (p) => `${p.kind === "link" ? "Link" : buttonKind(p, "en")} with an icon only (img/svg/i) and no accessible name${buttonTest(p, "en")}.${twinNote(p, "en")}`
    },
    remediation: {
      fr: (p) => p.kind === "link" ? `Donnez un intitul\xE9 au lien : un texte (visible ou masqu\xE9 visuellement), ou une alternative de l'ic\xF4ne qui indique la destination. Si un lien voisin m\xE8ne au m\xEAme endroit, r\xE9unissez les deux en un seul lien et gardez alt="" sur l'image : ne r\xE9p\xE9tez pas le texte voisin dans alt.` : `Ajoutez un alt/aria-label sur l'ic\xF4ne ou un texte masqu\xE9 visuellement (classe visually-hidden).`,
      en: (p) => p.kind === "link" ? `Give the link a name: text (visible or visually hidden), or an alternative on the icon that states the destination. If a neighbouring link leads to the same place, merge the two into one link and keep alt="" on the image: do not repeat the neighbouring text in alt.` : `Add an alt/aria-label on the icon, or a visually-hidden text (visually-hidden class).`
    }
  },
  "control-name-title-only": {
    message: {
      fr: (p) => `${p.kind === "link" ? "Lien" : p.kind === "field" ? "Champ de formulaire" : "Bouton"} dont le seul nom accessible vient de l'attribut title \u2014 title n'est pas restitu\xE9 de fa\xE7on fiable (survol uniquement).`,
      en: (p) => `${p.kind === "link" ? "Link" : p.kind === "field" ? "Form field" : "Button"} whose only accessible name comes from the title attribute \u2014 title is not reliably conveyed (hover only).`
    },
    remediation: {
      fr: () => `Donnez un intitul\xE9 via texte visible ou aria-label ; r\xE9servez title \xE0 une information compl\xE9mentaire.`,
      en: () => `Give it a label via visible text or aria-label; reserve title for supplementary information.`
    }
  },
  // ---- Theme 7 — Scripts / ARIA (src/rules/scripts-aria.ts) -------------------
  "invalid-aria-role": {
    message: {
      fr: (p) => `R\xF4le ARIA invalide : "${p.roles}" n'est pas un r\xF4le WAI-ARIA valide.`,
      en: (p) => `Invalid ARIA role: "${p.roles}" is not a valid WAI-ARIA role.`
    },
    remediation: {
      fr: () => `Utilisez un r\xF4le ARIA valide ou un \xE9l\xE9ment HTML natif \xE9quivalent.`,
      en: () => `Use a valid ARIA role, or an equivalent native HTML element.`
    }
  },
  "aria-ref-missing-id": {
    message: {
      fr: (p) => `${p.attr} r\xE9f\xE9rence un id inexistant : ${p.ids}.`,
      en: (p) => `${p.attr} references a non-existent id: ${p.ids}.`
    },
    remediation: {
      fr: () => `Corrigez la r\xE9f\xE9rence ou ajoutez l'\xE9l\xE9ment cible avec l'id attendu.`,
      en: () => `Fix the reference, or add the target element with the expected id.`
    }
  },
  "aria-ref-missing-id.duplicate-id": {
    message: {
      fr: (p) => `${p.attr} d\xE9signe id="${p.id}", port\xE9 par plusieurs \xE9l\xE9ments : la r\xE9f\xE9rence atteint le premier et restitue ${p.got ? `\xAB ${p.got} \xBB` : "un texte vide"} au lieu de \xAB ${p.meant} \xBB.`,
      en: (p) => `${p.attr} points at id="${p.id}", carried by several elements: the reference reaches the first one and conveys ${p.got ? `"${p.got}"` : "no text"} instead of "${p.meant}".`
    },
    remediation: {
      fr: (p) => `Donnez un id unique \xE0 l'\xE9l\xE9ment qui contient \xAB ${p.meant} \xBB et faites pointer ${p.attr} vers lui.`,
      en: (p) => `Give the element containing "${p.meant}" a unique id and point ${p.attr} at it.`
    }
  },
  "redundant-aria": {
    message: {
      fr: (p) => `role="${p.role}" est redondant : <${p.tag}> a d\xE9j\xE0 ce r\xF4le implicite.`,
      en: (p) => `role="${p.role}" is redundant: <${p.tag}> already has this implicit role.`
    },
    remediation: {
      fr: () => `Retirez l'attribut role redondant et laissez la s\xE9mantique native.`,
      en: () => `Remove the redundant role attribute and let the native semantics apply.`
    }
  },
  "clickable-noninteractive": {
    message: {
      fr: (p) => `<${p.tag}> avec onClick mais ${p.focusIssue === "no-tabindex" ? "non focalisable (tabindex absent)" : "sans r\xF4le interactif"} \u2014 contr\xF4le non accessible au clavier/AT.`,
      en: (p) => `<${p.tag}> has onClick but ${p.focusIssue === "no-tabindex" ? "is not focusable (no tabindex)" : "has no interactive role"} \u2014 control not accessible via keyboard/AT.`
    },
    remediation: {
      fr: () => `Utilisez <button>/<a> natif, ou ajoutez role + tabindex="0" + gestion clavier (Enter/Espace).`,
      en: () => `Use a native <button>/<a>, or add role + tabindex="0" + keyboard handling (Enter/Space).`
    }
  },
  "aria-required-children": {
    message: {
      fr: (p) => `role="${p.role}" sans enfant requis (${p.req}) \u2014 structure ARIA incompl\xE8te.`,
      en: (p) => `role="${p.role}" with no required child (${p.req}) \u2014 incomplete ARIA structure.`
    },
    remediation: {
      fr: () => `Ajoutez les \xE9l\xE9ments enfants au r\xF4le appropri\xE9, ou utilisez les \xE9l\xE9ments HTML natifs.`,
      en: () => `Add child elements with the appropriate role, or use native HTML elements.`
    }
  },
  "aria-required-children.forbidden-child": {
    message: {
      fr: (p) => `role="${p.role}" poss\xE8de un \xE9l\xE9ment de r\xF4le ${p.child}, qu'il n'admet pas (attendus : ${p.req}) \u2014 structure ARIA invalide.`,
      en: (p) => `role="${p.role}" owns an element with role ${p.child}, which it does not allow (expected: ${p.req}) \u2014 invalid ARIA structure.`
    },
    remediation: {
      fr: () => `Sortez cet \xE9l\xE9ment du conteneur, ou donnez-lui un r\xF4le que le conteneur admet.`,
      en: () => `Move that element out of the container, or give it a role the container allows.`
    }
  },
  "aria-hidden-focusable": {
    message: {
      fr: () => `aria-hidden="true" sur (ou contenant) un \xE9l\xE9ment focalisable \u2014 pi\xE8ge pour les technologies d'assistance.`,
      en: () => `aria-hidden="true" on (or containing) a focusable element \u2014 a trap for assistive technology.`
    },
    remediation: {
      fr: () => `Retirez aria-hidden, ou rendez l'\xE9l\xE9ment non focalisable (tabindex="-1", disabled).`,
      en: () => `Remove aria-hidden, or make the element non-focusable (tabindex="-1", disabled).`
    }
  },
  "nested-interactive": {
    message: {
      fr: (p) => `\xC9l\xE9ment interactif <${p.tag}> imbriqu\xE9 dans un autre \xE9l\xE9ment interactif \u2014 non restitu\xE9 correctement.`,
      en: (p) => `Interactive element <${p.tag}> nested inside another interactive element \u2014 not conveyed correctly.`
    },
    remediation: {
      fr: () => `Ne pas imbriquer des contr\xF4les interactifs (lien/bouton) ; mettez-les c\xF4te \xE0 c\xF4te.`,
      en: () => `Do not nest interactive controls (link/button); place them side by side instead.`
    }
  },
  "live-region-conflict.invalid-value": {
    message: {
      fr: (p) => `aria-live="${p.value}" invalide \u2014 seules les valeurs off, polite, assertive sont restitu\xE9es.`,
      en: (p) => `aria-live="${p.value}" is invalid \u2014 only the values off, polite, assertive are honoured.`
    },
    remediation: {
      fr: () => `Utilisez aria-live="polite" (associ\xE9 \xE0 aria-atomic="true") \u2014 ou role="alert" pour une erreur ; toute autre valeur est ignor\xE9e.`,
      en: () => `Use aria-live="polite" (paired with aria-atomic="true") \u2014 or role="alert" for an error; any other value is ignored.`
    }
  },
  "live-region-conflict.mismatch": {
    message: {
      fr: (p) => `role="${p.role}" implique aria-live="${p.want}" mais aria-live="${p.live}" \u2014 message de statut restitu\xE9 de fa\xE7on incoh\xE9rente.`,
      en: (p) => `role="${p.role}" implies aria-live="${p.want}" but aria-live="${p.live}" \u2014 status message conveyed inconsistently.`
    },
    remediation: {
      fr: (p) => p.want === "assertive" ? `Laissez role="${p.role}" g\xE9rer la restitution (retirez aria-live) ou utilisez aria-live="assertive".` : `Alignez aria-live sur "${p.want}" (avec aria-atomic="true"), coh\xE9rent avec role="${p.role}", ou retirez-le.`,
      en: (p) => p.want === "assertive" ? `Let role="${p.role}" drive the announcement (remove aria-live), or use aria-live="assertive".` : `Align aria-live with "${p.want}" (with aria-atomic="true"), consistent with role="${p.role}", or remove it.`
    }
  },
  "status-message-not-assertive": {
    message: {
      fr: () => `Conteneur d'erreur/alerte en aria-live="polite" \u2014 un message d'erreur doit \xEAtre restitu\xE9 de fa\xE7on assertive.`,
      en: () => `Error/alert container with aria-live="polite" \u2014 an error message must be conveyed assertively.`
    },
    remediation: {
      fr: () => `Utilisez role="alert" seul (restitution assertive imm\xE9diate) plut\xF4t qu'aria-live="polite" ; ne d\xE9placez pas aussi le focus vers ce conteneur \u2014 soit un m\xE9canisme aria-live/role="alert", soit un d\xE9placement du focus, jamais les deux.`,
      en: () => `Use role="alert" alone (immediate assertive restitution) rather than aria-live="polite"; do not also move focus to that container \u2014 a live region OR a focus move, never both.`
    }
  },
  // ---- Theme 8 — Mandatory elements (src/rules/mandatory.ts) ------------------
  "html-lang-missing": {
    message: {
      fr: () => `<html> sans attribut lang \u2014 la langue par d\xE9faut de la page n'est pas d\xE9clar\xE9e.`,
      en: () => `<html> has no lang attribute \u2014 the page's default language is not declared.`
    },
    remediation: {
      fr: () => `Ajoutez lang sur <html>, ex. <html lang="fr">.`,
      en: () => `Add lang on <html>, e.g. <html lang="en">.`
    }
  },
  "title-missing-empty": {
    message: {
      fr: (p) => p.titleState === "empty" ? `<title> vide \u2014 le titre de la page est absent de contenu.` : `<title> absent \u2014 la page n'a pas de titre.`,
      en: (p) => p.titleState === "empty" ? `<title> is empty \u2014 the page title has no content.` : `<title> is missing \u2014 the page has no title.`
    },
    remediation: {
      fr: () => `Ajoutez un <title> non vide et pertinent dans <head>.`,
      en: () => `Add a non-empty, relevant <title> in <head>.`
    }
  },
  "duplicate-id": {
    message: {
      fr: (p) => `id="${p.id}" dupliqu\xE9 \u2014 un id doit \xEAtre unique dans la page (HTML invalide).`,
      en: (p) => `id="${p.id}" duplicated \u2014 an id must be unique in the page (invalid HTML).`
    },
    remediation: {
      fr: () => `Donnez un id unique \xE0 chaque \xE9l\xE9ment ; ajustez les r\xE9f\xE9rences (label[for], aria-*).`,
      en: () => `Give each element a unique id; adjust references accordingly (label[for], aria-*).`
    }
  },
  "inline-lang-change-missing": {
    message: {
      fr: (p) => `Attribut lang vide sur <${p.tag}> \u2014 changement de langue mal indiqu\xE9.`,
      en: (p) => `Empty lang attribute on <${p.tag}> \u2014 the language change is not properly indicated.`
    },
    remediation: {
      fr: () => `Renseignez un code de langue valide (ex. lang="en") ou retirez l'attribut.`,
      en: () => `Provide a valid language code (e.g. lang="en") or remove the attribute.`
    }
  },
  "lang-invalid": {
    message: {
      fr: (p) => `Code de langue invalide lang="${p.lang}" sur <${p.tag}> \u2014 n'est pas un code BCP 47 valide.${p.doubt ? " C'est un code ISO 639-2 d'une langue qui en a un de deux lettres : HTML attend ce dernier, le test 8.4.1 du RGAA accepte les deux. Reste \xE0 dire s'il est pertinent." : ""}`,
      en: (p) => `Invalid language code lang="${p.lang}" on <${p.tag}> \u2014 not a valid BCP 47 code.${p.doubt ? " It is the ISO 639-2 code of a language that has a two-letter one: HTML expects the latter, RGAA test 8.4.1 accepts both. Whether it is relevant is still to be told." : ""}`
    },
    remediation: {
      fr: () => `Utilisez un code de langue valide (ex. "fr", "en", "fr-CA").`,
      en: () => `Use a valid language code (e.g. "en", "fr", "en-US").`
    }
  },
  // ---- Theme 9 — Headings (src/rules/headings.ts) -----------------------------
  "heading-order-skip": {
    message: {
      fr: (p) => `Saut de niveau de titre : <h${p.level}> apr\xE8s <h${p.prev}> (niveau h${p.expected} attendu).`,
      en: (p) => `Heading level skip: <h${p.level}> after <h${p.prev}> (level h${p.expected} expected).`
    },
    remediation: {
      fr: () => `Ne sautez pas de niveau : encha\xEEnez les titres sans omettre de palier.`,
      en: () => `Do not skip a level: chain heading levels without omitting a step.`
    }
  },
  // ADVISORY (non-normative): "start the page at h1" is not required by HTML, WCAG, or
  // SEO — a single, well-structured heading hierarchy (covered normatively by
  // heading-order-skip) is what matters. Worded as a recommendation, not a constat.
  "h1-missing": {
    message: {
      fr: () => `Recommandation : la page ne commence par aucun <h1>. Un <h1> d\xE9crivant le contenu principal aide au rep\xE9rage, mais d\xE9marrer \xE0 h1 n'est requis ni par HTML, ni par l'accessibilit\xE9, ni par le SEO.`,
      en: () => `Recommendation: the page starts with no <h1>. An <h1> naming the main content aids orientation, but starting at h1 is not required by HTML, accessibility, or SEO.`
    },
    remediation: {
      fr: () => `Envisagez d'ajouter un <h1> d\xE9crivant le contenu principal ; la hi\xE9rarchie des titres (sans saut de niveau) reste l'exigence normative.`,
      en: () => `Consider adding an <h1> describing the page's main content; a heading hierarchy with no level skip stays the normative requirement.`
    }
  },
  // ADVISORY (non-normative): "a single h1 per page" is not a rule in HTML, accessibility,
  // or SEO. Multiple h1 are valid (HTML5 sectioning) — worded as a recommendation.
  "h1-multiple": {
    message: {
      fr: (p) => `Recommandation : plusieurs <h1> dans la page (${p.count}). Un titre de niveau 1 unique clarifie souvent la structure, mais \xAB un seul <h1> par page \xBB n'est une r\xE8gle ni en HTML, ni en accessibilit\xE9, ni en SEO.`,
      en: (p) => `Recommendation: multiple <h1> in the page (${p.count}). A single level-1 heading often clarifies structure, but "one h1 per page" is not a rule in HTML, accessibility, or SEO.`
    },
    remediation: {
      fr: () => `Envisagez de conserver un unique <h1> et de hi\xE9rarchiser le reste avec h2\u2026h6 ; ce n'est pas une non-conformit\xE9.`,
      en: () => `Consider keeping a single <h1> and structuring the rest with h2\u2026h6; this is not a non-conformity.`
    }
  },
  "list-structure.invalid-child": {
    message: {
      fr: (p) => `<${p.childTag}> enfant direct de <${p.parentTag}> \u2014 une liste ne doit contenir que des <li>.`,
      en: (p) => `<${p.childTag}> is a direct child of <${p.parentTag}> \u2014 a list must only contain <li>.`
    },
    remediation: {
      fr: (p) => `Enveloppez le contenu dans des <li>, ou utilisez un autre \xE9l\xE9ment que <${p.parentTag}>.`,
      en: (p) => `Wrap the content in <li> elements, or use a different element than <${p.parentTag}>.`
    }
  },
  "list-structure.li-outside-list": {
    message: {
      fr: (p) => `<li> hors d'une liste (<${p.parentTag}> parent) \u2014 structure de liste invalide.`,
      en: (p) => `<li> outside a list (<${p.parentTag}> parent) \u2014 invalid list structure.`
    },
    remediation: {
      fr: () => `Placez chaque <li> directement dans un <ul>, <ol> ou <menu>.`,
      en: () => `Place each <li> directly inside a <ul>, <ol> or <menu>.`
    }
  },
  "empty-heading": {
    message: {
      fr: (p) => `Titre <${p.tag}> de niveau ${p.level} vide \u2014 un titre sans intitul\xE9 d\xE9soriente la navigation au clavier/lecteur d'\xE9cran.`,
      en: (p) => `Empty level-${p.level} <${p.tag}> heading \u2014 a heading with no label disorients keyboard/screen-reader navigation.`
    },
    remediation: {
      fr: () => `Donnez un intitul\xE9 textuel au titre, ou retirez-le s'il est purement d\xE9coratif.`,
      en: () => `Give the heading a text label, or remove it if it is purely decorative.`
    }
  },
  // ---- Theme 10 — Presentation / zoom (src/rules/presentation.ts) -------------
  "meta-viewport-zoom-block": {
    message: {
      fr: (p) => `<meta viewport> bloque le zoom (${p.blockedBy === "user-scalable" ? "user-scalable=no" : `maximum-scale=${p.maxScale}`}) \u2014 agrandissement \xE0 200% emp\xEAch\xE9.`,
      en: (p) => `<meta viewport> blocks zoom (${p.blockedBy === "user-scalable" ? "user-scalable=no" : `maximum-scale=${p.maxScale}`}) \u2014 200% zoom is prevented.`
    },
    remediation: {
      fr: () => `Retirez user-scalable=no et maximum-scale (ou maximum-scale \u2265 2) du content du viewport.`,
      en: () => `Remove user-scalable=no and maximum-scale (or set maximum-scale \u2265 2) from the viewport content.`
    }
  },
  "presentational-element": {
    message: {
      fr: (p) => `<${p.tag}> est une balise de pr\xE9sentation \u2014 la mise en forme doit passer par CSS (test RGAA 10.1.1).`,
      en: (p) => `<${p.tag}> is a presentational element \u2014 styling belongs in CSS (RGAA test 10.1.1).`
    },
    remediation: {
      fr: (p) => `Remplacez <${p.tag}> par un \xE9l\xE9ment porteur de sens (ou un <span>/<div> neutre) et d\xE9placez la mise en forme dans la feuille de styles.`,
      en: (p) => `Replace <${p.tag}> with a meaningful element (or a neutral <span>/<div>) and move the styling to the stylesheet.`
    }
  },
  "presentational-attribute": {
    message: {
      fr: (p) => `Attribut de pr\xE9sentation ${p.attr} sur <${p.tag}> \u2014 la mise en forme doit passer par CSS (test RGAA 10.1.2).`,
      en: (p) => `Presentational attribute ${p.attr} on <${p.tag}> \u2014 styling belongs in CSS (RGAA test 10.1.2).`
    },
    remediation: {
      fr: (p) => `Retirez ${p.attr} de <${p.tag}> et exprimez la m\xEAme mise en forme dans la feuille de styles.`,
      en: (p) => `Remove ${p.attr} from <${p.tag}> and express the same styling in the stylesheet.`
    }
  },
  // src/rules/obsolete-markup.ts — the document type of the page decides (RGAA 8.2.1).
  "obsolete-markup.element": {
    message: {
      fr: (p) => `<${p.tag}> n'est plus une balise de HTML (test RGAA 8.2.1).${p.doubt ? UNKNOWN_DOCTYPE.fr : ""}`,
      en: (p) => `<${p.tag}> is no longer an element of HTML (RGAA test 8.2.1).${p.doubt ? UNKNOWN_DOCTYPE.en : ""}`
    },
    remediation: {
      fr: (p) => `Remplacez <${p.tag}> par un \xE9l\xE9ment que HTML pr\xE9voit pour ce contenu ; la mise en forme rel\xE8ve de CSS.`,
      en: (p) => `Replace <${p.tag}> with an element HTML has for this content; styling belongs in CSS.`
    }
  },
  "obsolete-markup.attribute": {
    message: {
      fr: (p) => `Attribut que HTML n'accepte plus sur <${p.tag}> : ${p.attrs} (test RGAA 8.2.1).${p.doubt ? UNKNOWN_DOCTYPE.fr : ""}`,
      en: (p) => `Attribute HTML no longer accepts on <${p.tag}>: ${p.attrs} (RGAA test 8.2.1).${p.doubt ? UNKNOWN_DOCTYPE.en : ""}`
    },
    remediation: {
      fr: (p) => `Retirez de <${p.tag}> : ${p.attrs}. S'il s'agit de mise en forme, exprimez-la dans la feuille de styles.`,
      en: (p) => `Remove from <${p.tag}>: ${p.attrs}. If it is styling, express it in the stylesheet.`
    }
  },
  "presentational-spacing": {
    message: {
      fr: (p) => p.how === "spelled-out" ? `Mot dont les lettres sont s\xE9par\xE9es par des espaces \u2014 restitu\xE9 lettre \xE0 lettre par un lecteur d'\xE9cran (test RGAA 10.1.3).` : `Suite d'espaces ins\xE9cables utilis\xE9e comme mise en page (test RGAA 10.1.3).`,
      en: (p) => p.how === "spelled-out" ? `A word whose letters are separated by spaces \u2014 a screen reader reads it out letter by letter (RGAA test 10.1.3).` : `A run of non-breaking spaces used as layout (RGAA test 10.1.3).`
    },
    remediation: {
      fr: (p) => p.how === "spelled-out" ? `\xC9crivez le mot normalement et obtenez l'espacement avec letter-spacing en CSS.` : `Remplacez les espaces ins\xE9cables par une mise en page CSS (grille, colonnes, marges).`,
      en: (p) => p.how === "spelled-out" ? `Write the word normally and get the spacing from CSS letter-spacing.` : `Replace the non-breaking spaces with CSS layout (grid, columns, margins).`
    }
  },
  "css-generated-content-informative": {
    message: {
      fr: (p) => `Contenu g\xE9n\xE9r\xE9 en CSS porteur de texte (content: "${p.text}") : invisible pour les technologies d'assistance.`,
      en: (p) => `CSS generated content carrying text (content: "${p.text}"): invisible to assistive technologies.`
    },
    remediation: {
      fr: () => `D\xE9placez ce texte informatif dans le DOM ; r\xE9servez content aux \xE9l\xE9ments purement d\xE9coratifs.`,
      en: () => `Move this informative text into the DOM; keep content for purely decorative elements.`
    }
  },
  // ---- Theme 11 — Forms (src/rules/forms.ts) ----------------------------------
  "control-label-missing": {
    message: {
      fr: (p) => `Champ de formulaire <${p.tag}> sans \xE9tiquette \u2014 aucun label associ\xE9.${axName(p).fr}`,
      en: (p) => `Form field <${p.tag}> has no label \u2014 no associated label.${axName(p).en}`
    },
    remediation: {
      fr: () => `Associez un <label for="\u2026"> (ou enveloppez le champ d'un <label>, ou aria-label/aria-labelledby).`,
      en: () => `Associate a <label for="\u2026"> (or wrap the field in a <label>, or use aria-label/aria-labelledby).`
    }
  },
  "control-label-missing.duplicate-id": {
    message: {
      fr: (p) => `Champ <${p.tag}> sans \xE9tiquette : id="${p.id}" est dupliqu\xE9, et l'\xE9tiquette \xAB ${p.label} \xBB est associ\xE9e au premier \xE9l\xE9ment qui le porte (<${p.owner}>), pas \xE0 ce champ.${axName(p).fr}`,
      en: (p) => `Field <${p.tag}> has no label: id="${p.id}" is duplicated, and the label "${p.label}" is associated with the first element carrying it (<${p.owner}>), not with this field.${axName(p).en}`
    },
    remediation: {
      fr: () => `Donnez \xE0 ce champ un id unique et sa propre \xE9tiquette <label for="\u2026">.`,
      en: () => `Give this field a unique id and its own <label for="\u2026">.`
    }
  },
  "control-label-missing.silent-label": {
    message: {
      fr: (p) => `Champ <${p.tag}> sans \xE9tiquette : la balise <label> qui lui est associ\xE9e ${p.label ? `est masqu\xE9e aux technologies d'assistance (\xAB ${p.label} \xBB)` : "est vide"}.${axName(p).fr}`,
      en: (p) => `Field <${p.tag}> has no label: the <label> associated with it is ${p.label ? `hidden from assistive technologies ("${p.label}")` : "empty"}.${axName(p).en}`
    },
    remediation: {
      fr: (p) => p.label ? `Affichez cette \xE9tiquette, ou masquez-la visuellement seulement (classe sr-only), sans display:none, visibility:hidden ni aria-hidden.` : `\xC9crivez dans ce <label> un texte qui indique la saisie attendue.`,
      en: (p) => p.label ? `Show this label, or hide it visually only (an sr-only class), without display:none, visibility:hidden or aria-hidden.` : `Write in this <label> a text that says what to enter.`
    }
  },
  "control-label-missing.label-elsewhere": {
    message: {
      fr: (p) => `Champ <${p.tag}> sans \xE9tiquette : le <label> qui l'entoure (\xAB ${p.label} \xBB) ${p.id ? `d\xE9signe for="${p.id}", ${p.owner ? `l'id d'un autre \xE9l\xE9ment (<${p.owner}>)` : "qu'aucun \xE9l\xE9ment ne porte"}` : p.owner ? `est associ\xE9 au premier champ qu'il contient (<${p.owner}>), pas \xE0 celui-ci` : "a un attribut for vide"}.${axName(p).fr}`,
      en: (p) => `Field <${p.tag}> has no label: the <label> around it ("${p.label}") ${p.id ? `points at for="${p.id}", ${p.owner ? `the id of another element (<${p.owner}>)` : "which no element carries"}` : p.owner ? `is associated with the first field it contains (<${p.owner}>), not with this one` : "has an empty for attribute"}.${axName(p).en}`
    },
    remediation: {
      fr: () => `Donnez \xE0 ce champ un id unique et une \xE9tiquette dont l'attribut for porte cet id.`,
      en: () => `Give this field a unique id and a label whose for attribute holds that id.`
    }
  },
  "control-label-missing.dangling-for": {
    message: {
      fr: (p) => `Champ <${p.tag}> sans \xE9tiquette : le <label> voisin (\xAB ${p.label} \xBB) porte for="${p.id}", qui n'est l'id d'aucun \xE9l\xE9ment.${axName(p).fr}`,
      en: (p) => `Field <${p.tag}> has no label: the <label> beside it ("${p.label}") has for="${p.id}", which is the id of no element.${axName(p).en}`
    },
    remediation: {
      fr: () => `Si cette \xE9tiquette est la sienne, donnez \xE0 l'attribut for la valeur de l'id du champ ; sinon, ajoutez au champ sa propre \xE9tiquette.`,
      en: () => `If this label is meant for it, set its for attribute to the field's id; otherwise, give the field its own label.`
    }
  },
  "control-label-missing.duplicate-reference": {
    message: {
      fr: (p) => `Champ <${p.tag}> sans \xE9tiquette : aria-labelledby d\xE9signe id="${p.id}", dupliqu\xE9, et atteint le premier \xE9l\xE9ment qui le porte, vide, au lieu de \xAB ${p.meant} \xBB.${axName(p).fr}`,
      en: (p) => `Field <${p.tag}> has no label: aria-labelledby points at id="${p.id}", which is duplicated, and reaches the first element carrying it, which is empty, instead of "${p.meant}".${axName(p).en}`
    },
    remediation: {
      fr: (p) => `Donnez un id unique \xE0 l'\xE9l\xE9ment qui contient \xAB ${p.meant} \xBB et faites pointer aria-labelledby vers lui.`,
      en: (p) => `Give the element containing "${p.meant}" a unique id and point aria-labelledby at it.`
    }
  },
  "placeholder-as-label": {
    message: {
      fr: (p) => `placeholder="${p.value}" utilis\xE9 comme seule \xE9tiquette \u2014 le placeholder n'est pas un label.`,
      en: (p) => `placeholder="${p.value}" used as the only label \u2014 a placeholder is not a label.`
    },
    remediation: {
      fr: () => `Ajoutez un <label> r\xE9el ; le placeholder ne doit que compl\xE9ter, pas remplacer l'\xE9tiquette.`,
      en: () => `Add a real <label>; the placeholder should only supplement, not replace, the label.`
    }
  },
  "fieldset-legend-missing": {
    message: {
      fr: (p) => `<fieldset> sans <legend> (ou l\xE9gende vide) \u2014 regroupement de champs sans l\xE9gende.${p.doubt ? OWN_NAMES.fr : ""}`,
      en: (p) => `<fieldset> has no <legend> (or an empty one) \u2014 a field group with no legend.${p.doubt ? OWN_NAMES.en : ""}`
    },
    remediation: {
      fr: () => `Ajoutez un <legend> non vide en premier enfant du <fieldset>.`,
      en: () => `Add a non-empty <legend> as the first child of the <fieldset>.`
    }
  },
  "form-field-multiple-labels": {
    message: {
      fr: (p) => `Champ <${p.tag}> r\xE9f\xE9renc\xE9 par ${p.count} <label for="${p.id}"> \u2014 \xE9tiquettes multiples ambigu\xEBs.`,
      en: (p) => `Field <${p.tag}> referenced by ${p.count} <label for="${p.id}"> \u2014 ambiguous multiple labels.`
    },
    remediation: {
      fr: () => `Un seul <label> doit cibler le champ ; fusionnez ou retirez les \xE9tiquettes superflues.`,
      en: () => `A single <label> should target the field; merge or remove the superfluous labels.`
    }
  },
  "select-has-option": {
    message: {
      fr: () => `<select> sans aucune <option> \u2014 liste de choix vide.`,
      en: () => `<select> has no <option> at all \u2014 empty choice list.`
    },
    remediation: {
      fr: () => `Ajoutez des <option> (et un <optgroup>/option par d\xE9faut si pertinent).`,
      en: () => `Add <option> elements (and an <optgroup>/default option if relevant).`
    }
  },
  "label-for-dangling": {
    message: {
      fr: (p) => `<label for="${p.id}"> ne cible aucun \xE9l\xE9ment \u2014 aucun champ n'a id="${p.id}".`,
      en: (p) => `<label for="${p.id}"> targets no element \u2014 no field has id="${p.id}".`
    },
    remediation: {
      fr: (p) => `Donnez au champ id="${p.id}", corrigez l'attribut for, ou enveloppez le champ dans le <label>.`,
      en: (p) => `Give the field id="${p.id}", fix the for attribute, or wrap the field inside the <label>.`
    }
  },
  "label-for-invalid": {
    message: {
      fr: (p) => `Code source invalide : <label for="${p.id}"> ne d\xE9signe aucun champ de la page (l'attribut for doit porter l'id d'un champ).`,
      en: (p) => `Invalid source code: <label for="${p.id}"> designates no field of the page (the for attribute must hold the id of a field).`
    },
    remediation: {
      fr: () => `Donnez \xE0 l'attribut for l'id du champ \xE9tiquet\xE9, ou retirez-le si l'\xE9tiquette entoure son champ.`,
      en: () => `Set the for attribute to the id of the labelled field, or remove it if the label wraps its field.`
    }
  },
  "aria-invalid-no-description": {
    message: {
      fr: (p) => `<${p.tag}> a aria-invalid="true" mais aucun aria-describedby/aria-errormessage \u2014 l'erreur est signal\xE9e sans \xEAtre reli\xE9e \xE0 son message.`,
      en: (p) => `<${p.tag}> has aria-invalid="true" but no aria-describedby/aria-errormessage \u2014 the error is signalled without being linked to its message.`
    },
    remediation: {
      fr: () => `Reliez le message d'erreur au champ via aria-describedby (ou aria-errormessage) pointant vers le texte d'erreur.`,
      en: () => `Link the error message to the field via aria-describedby (or aria-errormessage) pointing at the error text.`
    }
  },
  "error-not-associated": {
    message: {
      fr: (p) => `Message d'erreur (id="${p.id}") reli\xE9 \xE0 aucun champ \u2014 aucun aria-describedby/aria-errormessage ne le r\xE9f\xE9rence.`,
      en: (p) => `Error message (id="${p.id}") linked to no field \u2014 no aria-describedby/aria-errormessage references it.`
    },
    remediation: {
      fr: (p) => `Sur le champ concern\xE9, ajoutez aria-describedby="${p.id}" (ou aria-errormessage) et aria-invalid="true" ; restituez l'erreur via role="alert" (pas aria-live="polite"), sans \xE0 la fois d\xE9placer le focus et recourir \xE0 aria-live/role="alert".`,
      en: (p) => `On the relevant field, add aria-describedby="${p.id}" (or aria-errormessage) and aria-invalid="true"; announce the error via role="alert" (not aria-live="polite"), without both moving focus and using a live region.`
    }
  },
  "field-purpose-incomplete.autocomplete": {
    message: {
      fr: (p) => `Champ d'identification (${p.type === "email" || p.type === "tel" ? `type="${p.type}"` : "name/id"}) sans autocomplete \u2014 objet du champ non expos\xE9.`,
      en: (p) => `Identification field (${p.type === "email" || p.type === "tel" ? `type="${p.type}"` : "name/id"}) with no autocomplete \u2014 the field's purpose is not exposed.`
    },
    remediation: {
      // No trailing criterion reference: every rendering already states the criterion this
      // remediation belongs to, and under a country standard the hard-coded « WCAG 1.3.5 »
      // named a referential the rest of the deliverable no longer mentions.
      fr: () => `Ajoutez un autocomplete appropri\xE9 (ex. email, tel, name, postal-code, street-address).`,
      en: () => `Add an appropriate autocomplete (e.g. email, tel, name, postal-code, street-address).`
    }
  },
  "field-purpose-incomplete.aria-required": {
    message: {
      fr: (p) => `Widget personnalis\xE9 (role="${p.role}") requis sans aria-required \u2014 l'\xE9tat requis n'est pas restitu\xE9.`,
      en: (p) => `Custom widget (role="${p.role}") is required but has no aria-required \u2014 the required state is not conveyed.`
    },
    remediation: {
      fr: () => `Ajoutez aria-required="true" sur le widget personnalis\xE9 requis.`,
      en: () => `Add aria-required="true" on the required custom widget.`
    }
  },
  "disabled-context-content.fieldset": {
    message: {
      fr: () => `<fieldset disabled> encapsulant des champs en lecture seule \u2014 le contenu risque d'\xEAtre ignor\xE9 par les technologies d'assistance.`,
      en: () => `<fieldset disabled> wrapping read-only fields \u2014 the content may be ignored by assistive technologies.`
    },
    remediation: {
      fr: () => `Remplacez le conteneur d\xE9sactiv\xE9 par un <div> (ou aria-disabled="true" + gestion clavier en JS) afin que le contenu reste restitu\xE9.`,
      en: () => `Replace the disabled container with a <div> (or aria-disabled="true" + JS keyboard handling) so the content stays exposed.`
    }
  },
  "disabled-context-content.inert": {
    message: {
      fr: () => `Conteneur [inert] encapsulant des champs de formulaire \u2014 leur contenu est retir\xE9 de l'arbre d'accessibilit\xE9.`,
      en: () => `[inert] container wrapping form fields \u2014 their content is taken out of the accessibility tree.`
    },
    remediation: {
      fr: () => `Retirez [inert] du conteneur en lecture seule (ou aria-disabled="true" + JS) pour que le contenu reste restitu\xE9.`,
      en: () => `Take [inert] off the read-only container (or use aria-disabled="true" + JS) so the content stays exposed.`
    }
  },
  "radio-checkbox-group-ungrouped": {
    message: {
      fr: (p) => `${p.count} champs ${p.type} partageant name="${p.name}" hors de tout <fieldset>/role="radiogroup"/role="group" \u2014 regroupement absent.${p.doubt ? OWN_NAMES.fr : ""}`,
      en: (p) => `${p.count} ${p.type} fields sharing name="${p.name}" outside any <fieldset>/role="radiogroup"/role="group" \u2014 grouping is missing.${p.doubt ? OWN_NAMES.en : ""}`
    },
    remediation: {
      fr: () => `Regroupez ces champs de m\xEAme nature dans un <fieldset> avec <legend> (ou un role="radiogroup"/role="group" nomm\xE9).`,
      en: () => `Group these same-nature fields in a <fieldset> with a <legend> (or a named role="radiogroup"/role="group").`
    }
  },
  "date-fields-ungrouped": {
    message: {
      fr: (p) => `${p.count} champs de date adjacents hors de tout <fieldset>/role="group" \u2014 champs de m\xEAme nature non regroup\xE9s.`,
      en: (p) => `${p.count} adjacent date fields outside any <fieldset>/role="group" \u2014 same-nature fields left ungrouped.`
    },
    remediation: {
      fr: () => `Regroupez les champs de date (jour/mois/ann\xE9e, d\xE9but/fin) dans un <fieldset> avec une <legend> d\xE9crivant la p\xE9riode.`,
      en: () => `Group the date fields (day/month/year, start/end) in a <fieldset> with a <legend> describing the period.`
    }
  },
  // ---- Theme 12 — Navigation & landmarks (src/rules/navigation.ts) ------------
  "bypass-blocks-missing": {
    message: {
      fr: () => `La page r\xE9p\xE8te un bloc de navigation avant son contenu sans aucun moyen de le contourner : ni titre hors de la navigation, ni r\xE9gion (main, aside, section\u2026) autour du contenu, ni lien d'\xE9vitement.`,
      en: () => `The page repeats a navigation block before its content with no way to bypass it: no heading outside the navigation, no landmark (main, aside, section\u2026) around the content, and no skip link.`
    },
    remediation: {
      fr: () => `Placez le contenu principal dans <main>, ouvrez-le par un titre, et/ou ajoutez en t\xEAte de page un lien d'\xE9vitement vers lui.`,
      en: () => `Wrap the main content in <main>, start it with a heading, and/or add a skip link to it at the top of the page.`
    }
  },
  "skip-link-target-missing": {
    message: {
      fr: (p) => `Lien interne href="${p.href}" \u2014 la cible #${p.id} n'existe pas dans la page (lien d'\xE9vitement/ancre cass\xE9).`,
      en: (p) => `Internal link href="${p.href}" \u2014 target #${p.id} does not exist in the page (broken skip link/anchor).`
    },
    remediation: {
      fr: (p) => `Ajoutez un \xE9l\xE9ment avec id="${p.id}" (ex. <main id="${p.id}">) ou corrigez l'ancre.`,
      en: (p) => `Add an element with id="${p.id}" (e.g. <main id="${p.id}">) or fix the anchor.`
    }
  },
  "positive-tabindex": {
    message: {
      fr: (p) => `tabindex="${p.value}" positif \u2014 force un ordre de tabulation incoh\xE9rent avec l'ordre du DOM.`,
      en: (p) => `Positive tabindex="${p.value}" \u2014 forces a tab order inconsistent with DOM order.`
    },
    remediation: {
      fr: () => `Utilisez tabindex="0" (ou pas de tabindex) et ordonnez via le DOM ; r\xE9servez les valeurs >0.`,
      en: () => `Use tabindex="0" (or no tabindex) and order via the DOM; reserve values >0.`
    }
  },
  "missing-main-landmark": {
    message: {
      fr: () => `Aucun rep\xE8re <main> dans la page \u2014 le contenu principal n'est pas identifi\xE9 (et la cible d'un lien d'\xE9vitement manque).`,
      en: () => `No <main> landmark in the page \u2014 the main content is not identified (and a skip link's target is missing).`
    },
    remediation: {
      fr: () => `Enveloppez le contenu principal dans un <main id="content"> (unique par page).`,
      en: () => `Wrap the main content in a <main id="content"> (unique per page).`
    }
  },
  "multiple-main-landmark": {
    message: {
      fr: (p) => `Plusieurs balises <main> dans la page (${p.count}) \u2014 une seule doit \xEAtre visible.`,
      en: (p) => `Multiple <main> tags in the page (${p.count}) \u2014 only one may be visible.`
    },
    remediation: {
      fr: () => `Conservez un unique <main> visible : attribut \`hidden\` sur les autres, ou <section>/<aside> \xE0 leur place.`,
      en: () => `Keep a single visible <main>: the \`hidden\` attribute on the others, or <section>/<aside> instead.`
    }
  },
  "rendered-multiple-main": {
    message: {
      fr: (p) => `${p.count} balises <main> visibles en m\xEAme temps dans la page \u2014 une seule doit l'\xEAtre.`,
      en: (p) => `${p.count} <main> tags are visible at the same time in the page \u2014 only one may be.`
    },
    remediation: {
      fr: () => `Conservez un unique <main> visible : attribut \`hidden\` sur les autres, ou <section>/<aside> \xE0 leur place.`,
      en: () => `Keep a single visible <main>: the \`hidden\` attribute on the others, or <section>/<aside> instead.`
    }
  },
  "landmark-redundant.nested": {
    message: {
      fr: (p) => `La m\xEAme zone est expos\xE9e deux fois avec le r\xF4le \xAB ${p.role} \xBB : ${p.zone} entoure ${p.twin} (ligne ${p.line}). Redondant, pas non conforme : un seul rep\xE8re suffit.`,
      en: (p) => `The same zone is exposed twice with the role "${p.role}": ${p.zone} wraps ${p.twin} (line ${p.line}). Redundant, not a failure: one landmark is enough.`
    },
    remediation: {
      fr: () => `Ne gardez le r\xF4le que sur un des deux \xE9l\xE9ments.`,
      en: () => `Keep the role on one of the two elements only.`
    }
  },
  "landmark-redundant.repeated": {
    message: {
      fr: (p) => `Deux zones expos\xE9es avec le r\xF4le \xAB ${p.role} \xBB que rien ne distingue : ${p.zone} et ${p.twin} (ligne ${p.line}). Redondant, pas non conforme en soi.`,
      en: (p) => `Two zones exposed with the role "${p.role}" and nothing to tell them apart: ${p.zone} and ${p.twin} (line ${p.line}). Redundant, not a failure by itself.`
    },
    remediation: {
      fr: () => `N'exposez qu'une seule des deux zones \xE0 la fois, ou donnez \xE0 chacune un nom distinct (aria-label ou aria-labelledby) si leur fonction diff\xE8re.`,
      en: () => `Expose only one of the two at a time, or give each a distinct name (aria-label or aria-labelledby) when their purpose differs.`
    }
  },
  "nav-landmark-missing": {
    message: {
      fr: (p) => `Groupe de ${p.count} liens de navigation dans <${p.region}> sans rep\xE8re de navigation (<nav> ou role="navigation") dans la page.`,
      en: (p) => `A cluster of ${p.count} navigation links in <${p.region}> with no navigation landmark (<nav> or role="navigation") in the page.`
    },
    remediation: {
      fr: () => `Encapsulez les liens de navigation dans un <nav> (ou role="navigation") pour exposer un rep\xE8re de navigation.`,
      en: () => `Wrap the navigation links in a <nav> (or role="navigation") to expose a navigation landmark.`
    }
  },
  "nav-landmark-unnamed": {
    message: {
      fr: () => `Plusieurs rep\xE8res de navigation dans la page ; celui-ci n'a ni aria-label ni aria-labelledby pour le distinguer.`,
      en: () => `Several navigation landmarks in the page; this one has neither aria-label nor aria-labelledby to tell them apart.`
    },
    remediation: {
      fr: () => `Donnez \xE0 chaque <nav> un aria-label (ou aria-labelledby) distinct, ex. \xAB Menu principal \xBB / \xAB Fil d'Ariane \xBB.`,
      en: () => `Give each <nav> a distinct aria-label (or aria-labelledby), e.g. "Primary" / "Breadcrumb".`
    }
  },
  // ---- Theme 4/13 — Multimedia (src/rules/multimedia.ts) ----------------------
  "autoplay-media.muted-video": {
    message: {
      fr: () => `<video autoplay> d\xE9marre automatiquement \u2014 contenu en mouvement non contr\xF4l\xE9.`,
      en: () => `<video autoplay> starts automatically \u2014 uncontrolled moving content.`
    },
    remediation: {
      fr: () => `\xC9vitez l'autoplay ou fournissez un contr\xF4le pause/stop accessible (et controls).`,
      en: () => `Avoid autoplay, or provide an accessible pause/stop control (and controls).`
    }
  },
  "autoplay-media.audible": {
    message: {
      fr: (p) => `<${p.tag} autoplay> d\xE9marre automatiquement ${p.tag === "audio" ? "du son" : "une vid\xE9o sonore"} \u2014 non contr\xF4lable par l'utilisateur.`,
      en: (p) => `<${p.tag} autoplay> automatically starts ${p.tag === "audio" ? "sound" : "a video with sound"} \u2014 not controllable by the user.`
    },
    remediation: {
      fr: () => `Retirez autoplay, ou ajoutez un contr\xF4le de lecture (controls + pause/stop) facilement accessible.`,
      en: () => `Remove autoplay, or add an easily accessible playback control (controls + pause/stop).`
    }
  },
  "media-no-track": {
    message: {
      fr: () => `<video> sans \xE9l\xE9ment <track> \u2014 aucune piste de sous-titres/l\xE9gendes synchronis\xE9es.`,
      en: () => `<video> has no <track> element \u2014 no synchronized captions/subtitles track.`
    },
    remediation: {
      fr: () => `Ajoutez <track kind="captions" src="\u2026" srclang="fr" label="Fran\xE7ais"> (ou subtitles) pour le m\xE9dia synchronis\xE9.`,
      en: () => `Add <track kind="captions" src="\u2026" srclang="en" label="English"> (or subtitles) for the synchronized media.`
    }
  },
  // ---- Theme 13 — Timing & moving content (src/rules/timing.ts) ---------------
  "meta-refresh-redirect": {
    message: {
      fr: (p) => `<meta http-equiv="refresh" content="${p.content}"> impose un d\xE9lai de ${p.seconds}s \u2014 rafra\xEEchissement/redirection temporis\xE9 non contr\xF4lable.`,
      en: (p) => `<meta http-equiv="refresh" content="${p.content}"> imposes a ${p.seconds}s delay \u2014 an uncontrollable timed refresh/redirect.`
    },
    remediation: {
      fr: () => `Supprimez le meta refresh temporis\xE9, ou laissez l'utilisateur contr\xF4ler/d\xE9sactiver/prolonger le d\xE9lai.`,
      en: () => `Remove the timed meta refresh, or let the user control/disable/extend the delay.`
    }
  },
  "blink-marquee": {
    message: {
      fr: (p) => `<${p.tag}> \u2014 contenu en mouvement/clignotant automatique sans m\xE9canisme de pause.`,
      en: (p) => `<${p.tag}> \u2014 automatic moving/blinking content with no pause mechanism.`
    },
    remediation: {
      fr: (p) => `Remplacez <${p.tag}> par du contenu statique, ou fournissez un contr\xF4le pause/stop/masquer.`,
      en: (p) => `Replace <${p.tag}> with static content, or provide a pause/stop/hide control.`
    }
  },
  // ---- Cross-file rules (src/rules/cross-registry.ts) -------------------------
  "cross-icon-only-unnamed": {
    message: {
      fr: (p) => `<${p.tag}> rend un contr\xF4le \xE0 ic\xF4ne seule mais est utilis\xE9 sans nom accessible (aucun aria-label/title/texte pass\xE9).`,
      en: (p) => `<${p.tag}> renders an icon-only control but is used with no accessible name (no aria-label/title/text passed).`
    },
    remediation: {
      fr: (p) => `Passez un nom au composant \xE0 cet endroit, p. ex. <${p.tag} aria-label="\u2026" /> (le composant ${p.defName} rend une ic\xF4ne sans texte).`,
      en: (p) => `Pass a name to the component at this usage, e.g. <${p.tag} aria-label="\u2026" /> (the component ${p.defName} renders an icon with no text).`
    }
  },
  "cross-prop-drilled-name-lost": {
    message: {
      fr: (p) => `<${p.tag} ${p.passed}="\u2026"> mais ${p.defName} ne transmet pas ce nom au contr\xF4le rendu \u2014 le nom accessible est perdu.`,
      en: (p) => `<${p.tag} ${p.passed}="\u2026"> but ${p.defName} does not forward this name to the rendered control \u2014 the accessible name is lost.`
    },
    remediation: {
      fr: (p) => `Dans ${p.defName}, transmettez ${p.passed} (ou {...props}) au <button>/<a> rendu, ou nommez le contr\xF4le directement.`,
      en: (p) => `In ${p.defName}, forward ${p.passed} (or {...props}) to the rendered <button>/<a>, or name the control directly.`
    }
  },
  // ---- Dynamic tier (src/scan.ts mergeDynamic) ---------------------------------
  // `scan --merge` folds axe-core/probe findings into a static AuditResult. Their
  // MESSAGE is either ultra11y's own authored prose (the 320px reflow check) or the
  // rendering engine's own text (axe-core's English violation help, or a probe's own
  // detail string) — never ultra11y prose in the latter case. Only the REMEDIATION
  // is always ultra11y-authored. Both entries below give these findings a `msg.id`
  // (set in mergeDynamic) so a LATER `report`/`prd --lang` re-render can still
  // resolve the OTHER language, instead of staying stuck in whatever language was
  // baked at merge/scan time.
  // `widening` — the selectors of the boxes the probe found wider than the viewport. Absent on a
  // finding recorded before the probe named causes, or by a producer that did not look: the sentence then states
  // the scroll and nothing else, never a cause nobody measured.
  "dyn-reflow": {
    message: {
      fr: (p) => `D\xE9filement horizontal \xE0 320px de large${p.widening ? ` \u2014 la page est \xE9largie par ${String(p.widening)}` : ""}${p.clippedText === void 0 ? "" : p.clippedCapped !== void 0 ? ` ; mesure du contenu hors viewport INCOMPL\xC8TE (arr\xEAt\xE9e apr\xE8s ${String(p.clippedCapped)} n\u0153uds de texte) : au moins ${String(p.clippedText)} bloc(s) de texte et ${String(p.clippedControls)} contr\xF4le(s) ou \xE9l\xE9ment(s) remplac\xE9(s) pos\xE9s au-del\xE0 du viewport` : p.clippedText === "0" && p.clippedControls === "0" ? " ; aucun texte ni contr\xF4le n'est pos\xE9 au-del\xE0 du viewport : seules des bo\xEEtes d\xE9bordent" : ` ; ${String(p.clippedText)} bloc(s) de texte et ${String(p.clippedControls)} contr\xF4le(s) ou \xE9l\xE9ment(s) remplac\xE9(s) pos\xE9s au-del\xE0 du viewport`}.`,
      en: (p) => `Horizontal scrolling at 320px width${p.widening ? ` \u2014 the page is widened by ${String(p.widening)}` : ""}${p.clippedText === void 0 ? "" : p.clippedCapped !== void 0 ? `; the measure of content beyond the viewport is INCOMPLETE (stopped after ${String(p.clippedCapped)} text nodes): at least ${String(p.clippedText)} text block(s) and ${String(p.clippedControls)} control(s) or replaced element(s) lie beyond the viewport` : p.clippedText === "0" && p.clippedControls === "0" ? "; no text or control lies beyond the viewport: only boxes overflow" : `; ${String(p.clippedText)} text block(s) and ${String(p.clippedControls)} control(s) or replaced element(s) lie beyond the viewport`}.`
    },
    remediation: {
      fr: (p) => `Retirez ce qui impose une largeur${p.widening ? ` \xE0 ${String(p.widening)}` : ""} (largeur fixe, min-width, texte ins\xE9cable) pour que la page tienne dans 320px ; seuls un tableau de donn\xE9es, une carte ou un sch\xE9ma gardent leur propre d\xE9filement horizontal.`,
      en: (p) => `Remove what forces a width${p.widening ? ` on ${String(p.widening)}` : ""} (fixed width, min-width, unbreakable text) so the page fits in 320px; only a data table, a map or a diagram keeps a horizontal scroll of its own.`
    }
  },
  // What a stress takes away (src/probes.ts `lossExpr`): content that was whole, is cut under it,
  // and that no scrolling leads to. `before` is "false" when the page was already that narrow.
  "dyn-content-lost": {
    message: {
      fr: (p) => `${STRESSED[String(p.stress)]?.fr ?? ""}, ${p.items}${Number(p.more) ? ` et ${p.more} autre(s)` : ""} ${Number(p.more) || String(p.items).includes("\xBB, \xAB") ? "sont coup\xE9s" : "est coup\xE9"} de ${p.px} px ${p.axis === "x" ? "en largeur" : "en hauteur"} par ${p.by} (${p.box} px en ${p.at}, fen\xEAtre de ${p.win} px), et aucun d\xE9filement n'y m\xE8ne.${p.before === "true" ? " Tout y \xE9tait enti\xE8rement visible au rendu normal." : ""}${p.zoomed ? ` La page zoom\xE9e \xE0 200 % (fen\xEAtre de ${p.zoomed} px) ne perd rien.` : ""}`,
      en: (p) => `${STRESSED[String(p.stress)]?.en ?? ""}, ${p.items}${Number(p.more) ? ` and ${p.more} more` : ""} ${Number(p.more) || String(p.items).includes("\xBB, \xAB") ? "are" : "is"} cut by ${p.px}px ${p.axis === "x" ? "in width" : "in height"} by ${p.by} (${p.box}px at ${p.at}, window ${p.win}px), and no scrolling leads to it.${p.before === "true" ? " All of it was visible in the normal rendering." : ""}${p.zoomed ? ` The page zoomed to 200 % (window ${p.zoomed}px) loses nothing.` : ""}`
    },
    remediation: {
      fr: () => `Laissez la bo\xEEte suivre la taille de la fen\xEAtre et de son texte : max-width: 100%, hauteur libre (min-height plut\xF4t que height), overflow: auto plut\xF4t que hidden.`,
      en: () => `Let the box follow the size of the window and of its text: max-width: 100%, a free height (min-height, not height), overflow: auto, not hidden.`
    }
  },
  // The same measure, where it cannot tell a loss from a design: evidence for a person, never a
  // finding.
  "dyn-content-unsure": {
    message: {
      fr: (p) => {
        const what = `${p.items}${Number(p.more) ? ` et ${p.more} autre(s)` : ""}`;
        if (p.kind === "overhang")
          return `La page d\xE9file horizontalement \xE0 cause de ${p.items}, sans que du texte ou un contr\xF4le hors tableau de donn\xE9es soit perdu.`;
        if (p.kind === "one-zoom")
          return `Avec la page zoom\xE9e \xE0 200 % (fen\xEAtre de ${p.win} px), ${what} est coup\xE9 par ${p.by}, mais le texte agrandi seul ne perd rien${Number(p.fixed) ? ` ; ${p.fixed} texte(s) en pixels n'ont pas grandi` : ", et il suffit d'une fa\xE7on d'agrandir"}.`;
        const where = `${p.by}, ${STRESSED[String(p.stress)]?.fr.toLowerCase() ?? ""}`;
        if (p.kind === "vertical") return `Texte vertical plus haut que la fen\xEAtre de ${p.win} px (256px de haut) : ${what}.`;
        if (p.kind === "sideways") return `Il faut faire d\xE9filer ${where}, horizontalement pour atteindre ${what}.`;
        if (p.kind === "slide") return `${what} sort enti\xE8rement de ${where} : une commande y m\xE8ne-t-elle ?`;
        return `${what}, absent du rendu normal, est coup\xE9 par ${where}.`;
      },
      en: (p) => {
        const what = `${p.items}${Number(p.more) ? ` and ${p.more} more` : ""}`;
        if (p.kind === "overhang") return `The page scrolls sideways because of ${p.items}, with no text or control lost outside a data table.`;
        if (p.kind === "one-zoom")
          return `With the page zoomed to 200 % (window ${p.win}px), ${what} is cut by ${p.by}, but the text enlarged alone loses nothing${Number(p.fixed) ? `; ${p.fixed} text(s) in pixels did not grow` : ", and one way to enlarge is enough"}.`;
        const where = `${p.by} ${STRESSED[String(p.stress)]?.en.toLowerCase() ?? ""}`;
        if (p.kind === "vertical") return `Vertical text taller than the ${p.win}px window (256px high): ${what}.`;
        if (p.kind === "sideways") return `${where} has to be scrolled sideways to reach ${what}.`;
        if (p.kind === "slide") return `${what} is wholly out of ${where}: does a control lead to it?`;
        return `${what}, not shown by the normal rendering, is cut by ${where}.`;
      }
    },
    remediation: {
      fr: () => `V\xE9rifiez sur la page affich\xE9e que ce contenu reste consultable.`,
      en: () => `Check on the displayed page that this content can still be read.`
    }
  },
  // The control with the focus, compared with itself at rest (src/probes.ts FOCUS_PAINT).
  "dyn-focus-no-indicator": {
    message: {
      fr: (p) => `Le focus clavier ne produit aucun changement visible (outline/box-shadow/bordure/fond) \u2014 focus non visible. Arr\xEAt de Tab n\xB0 ${p.stop}, dessin\xE9 de la m\xEAme fa\xE7on avant et pendant le focus${p.look ? ` : ${p.look}` : ""}, sans rien de plus sur ses voisins ni sur ce qui le contient.`,
      en: (p) => `Keyboard focus produces no visible change (outline/box-shadow/border/background): the focus cannot be seen. Tab stop ${p.stop}, drawn the same way before and under focus${p.look ? `: ${p.look}` : ""}, with nothing more on its neighbours or on what holds it.`
    },
    remediation: {
      fr: () => `Laissez l'outline du navigateur, ou dessinez un indicateur au focus (:focus-visible) d'un contraste d'au moins 3:1.`,
      en: () => `Keep the outline of the browser, or draw an indicator on focus (:focus-visible) with a contrast of at least 3:1.`
    }
  },
  "dyn-focus-clipped": {
    message: {
      fr: (p) => `Arr\xEAt de Tab n\xB0 ${p.stop} : l'indicateur de focus est dessin\xE9 autour du contr\xF4le, et ${p.by}, qui a la m\xEAme taille, semble le couper des quatre c\xF4t\xE9s.`,
      en: (p) => `Tab stop ${p.stop}: the focus indicator is drawn around the control, and ${p.by}, of the same size, seems to cut it on all four sides.`
    },
    remediation: {
      fr: () => `V\xE9rifiez sur la page affich\xE9e que l'indicateur de focus se voit ; sinon, dessinez-le \xE0 l'int\xE9rieur (outline-offset n\xE9gatif).`,
      en: () => `Check on the displayed page that the focus indicator can be seen; if not, draw it inside (a negative outline-offset).`
    }
  },
  "dyn-focus-unseen": {
    message: {
      fr: (p) => `Arr\xEAt de Tab n\xB0 ${p.stop} : rien n'affiche cet \xE9l\xE9ment pendant qu'il a le focus, son indicateur n'a donc pas pu \xEAtre jug\xE9 (l'ordre de tabulation est en cause, pas le style du focus).`,
      en: (p) => `Tab stop ${p.stop}: nothing shows this element while it has the focus, so its indicator could not be judged (the focus order is at fault, not the focus style).`
    },
    remediation: {
      fr: () => `Retirez cet \xE9l\xE9ment de la tabulation tant qu'il n'est pas affich\xE9, ou affichez-le quand il prend le focus.`,
      en: () => `Take this element out of the tab order while it is not shown, or show it when it takes the focus.`
    }
  },
  "dyn-focus-far": {
    message: {
      fr: (p) => `Arr\xEAt de Tab n\xB0 ${p.stop} : ni le contr\xF4le ni ce qui l'entoure de pr\xE8s ne change au focus, mais ${p.by}, bien plus large, est dessin\xE9 autrement : est-ce l'indicateur de focus, et le voit-on ?`,
      en: (p) => `Tab stop ${p.stop}: neither the control nor what is close around it changes on focus, but ${p.by}, much further out, is drawn differently: is it the focus indicator, and can it be seen?`
    },
    remediation: {
      fr: () => `V\xE9rifiez sur la page affich\xE9e que l'on voit quel contr\xF4le a le focus ; sinon, dessinez l'indicateur sur le contr\xF4le lui-m\xEAme.`,
      en: () => `Check on the displayed page that one can see which control has the focus; if not, draw the indicator on the control itself.`
    }
  },
  // Where Tab stopped while nothing showed it (src/probes.ts FOCUS_STOP_PROBE).
  "dyn-focus-hidden": {
    message: {
      fr: (p) => `La touche Tab donne le focus \xE0 un \xE9l\xE9ment que rien n'affiche, m\xEAme pendant qu'il a le focus (arr\xEAt n\xB0 ${p.position} : ${p.sequence}).${p.item ? ` Il se trouve dans ${p.item}, hors de vue, alors que ${p.beside} est affich\xE9.` : ""}${p.ariaHidden ? ` ${p.ariaHidden} le retire aussi aux technologies d'assistance (aria-hidden="true").` : ""}`,
      en: (p) => `Tab moves focus to an element that nothing shows, even while it has the focus (stop ${p.position}: ${p.sequence}).${p.item ? ` It sits in ${p.item}, out of sight, while ${p.beside} is shown.` : ""}${p.ariaHidden ? ` ${p.ariaHidden} also removes it from assistive technology (aria-hidden="true").` : ""}`
    },
    remediation: {
      fr: () => `Retirez le contenu inactif de la tabulation et des technologies d'assistance tant qu'il n'est pas affich\xE9 (attribut inert ou hidden, visibility: hidden), puis rendez-le \xE0 l'affichage.`,
      en: () => `Take the inactive content out of the tab order and of assistive technology while it is not shown (the inert or hidden attribute, visibility: hidden), and bring it back when it is.`
    }
  },
  // ---- Journey observations (`journey run`, src/journey-run.ts) ----
  // Worded once, in the run's language, into the probe hit's `detail` — the same channel the
  // live probes use — so a snapshot re-audited offline carries the sentence the replay wrote.
  "journey-keyboard-unreachable": {
    message: {
      fr: (p) => `${p.control} n'a jamais re\xE7u le focus : ${p.tabs} appui(s) sur Tab ont parcouru tout l'ordre de tabulation sans l'atteindre. L'\xE9tape \xAB ${p.step} \xBB n'est pas r\xE9alisable au clavier seul (elle a \xE9t\xE9 jou\xE9e au pointeur pour poursuivre le parcours).`,
      en: (p) => `${p.control} never received focus: ${p.tabs} Tab press(es) walked the whole tab order without reaching it. The step "${p.step}" cannot be performed with the keyboard alone (it was played with the pointer so the journey could go on).`
    },
    remediation: {
      fr: () => `Utilisez un \xE9l\xE9ment natif (<button>, <a href>) ou donnez au composant tabindex="0", un r\xF4le et la gestion des touches Entr\xE9e et Espace.`,
      en: () => `Use a native element (<button>, <a href>), or give the component tabindex="0", a role and Enter/Space key handling.`
    }
  },
  "journey-keyboard-trap": {
    message: {
      fr: (p) => `Pi\xE8ge clavier : le focus reste sur ${p.region} (${p.count} \xE9l\xE9ment(s)) \u2014 ni Tab ni Maj+Tab ne permettent d'en sortir, alors que la page compte ${p.total} \xE9l\xE9ment(s) focalisable(s).`,
      en: (p) => `Keyboard trap: focus stays within ${p.region} (${p.count} element(s)) \u2014 neither Tab nor Shift+Tab moves it out, while the page has ${p.total} focusable element(s).`
    },
    remediation: {
      fr: () => `Laissez Tab et Maj+Tab sortir du composant, ou annoncez une touche standard (\xC9chap) qui rend le focus \xE0 la page.`,
      en: () => `Let Tab and Shift+Tab leave the component, or announce a standard key (Escape) that hands focus back to the page.`
    }
  },
  "journey-dialog-focus-in": {
    message: {
      fr: (p) => `La bo\xEEte de dialogue ${p.dialog} s'est ouverte (\xAB ${p.action} \xBB), mais le focus est rest\xE9 sur ${p.focus} : il n'a pas \xE9t\xE9 d\xE9plac\xE9 dans la bo\xEEte.`,
      en: (p) => `The dialog ${p.dialog} opened ("${p.action}"), but focus stayed on ${p.focus}: it was not moved into the dialog.`
    },
    remediation: {
      fr: () => `\xC0 l'ouverture, d\xE9placez le focus sur le premier \xE9l\xE9ment pertinent de la bo\xEEte de dialogue (ou sur la bo\xEEte elle-m\xEAme, tabindex="-1").`,
      en: () => `On opening, move focus to the first relevant element of the dialog (or to the dialog itself, tabindex="-1").`
    }
  },
  "journey-dialog-focus-out": {
    message: {
      fr: (p) => `La bo\xEEte de dialogue modale ${p.dialog} est ouverte, mais ${p.key === "Tab" ? "Tab" : "Maj+Tab"} en sort : le focus atteint ${p.to}, dans la page situ\xE9e derri\xE8re. L'ordre de tabulation d'une fen\xEAtre modale ne doit consid\xE9rer que ses propres \xE9l\xE9ments.`,
      en: (p) => `The modal dialog ${p.dialog} is open, but ${p.key} walks out of it: focus reaches ${p.to}, in the page behind. The tab order of a modal window should only go through its own elements.`
    },
    remediation: {
      fr: () => `Ouvrez la bo\xEEte avec showModal(), ou rendez le reste de la page inerte (attribut inert) tant qu'elle est ouverte. Si elle n'est pas modale, retirez aria-modal.`,
      en: () => `Open the dialog with showModal(), or make the rest of the page inert (inert attribute) while it is open. If it is not modal, remove aria-modal.`
    }
  },
  "journey-dialog-focus-return": {
    message: {
      fr: (p) => `La bo\xEEte de dialogue ${p.dialog} s'est ferm\xE9e (\xAB ${p.action} \xBB), mais le focus n'est pas revenu sur ${p.trigger} qui l'avait ouverte : il \xE9tait sur ${p.from}, il est sur ${p.focus}.`,
      en: (p) => `The dialog ${p.dialog} closed ("${p.action}"), but focus did not return to ${p.trigger}, which opened it: it was on ${p.from}, it is on ${p.focus}.`
    },
    remediation: {
      fr: () => `\xC0 la fermeture, rendez le focus \xE0 l'\xE9l\xE9ment qui a ouvert la bo\xEEte de dialogue.`,
      en: () => `On closing, return focus to the element that opened the dialog.`
    }
  },
  "journey-context-change": {
    message: {
      fr: (p) => {
        const what = p.change === "page" ? `une autre page s'affiche` : p.change === "window" ? `une fen\xEAtre s'ouvre (${p.to})` : `un script d\xE9place le focus sur ${p.focus}`;
        const on = p.on === "focus" ? "La prise de focus" : p.on === "input" ? "La saisie" : "Le choix d'une valeur";
        const states = p.change === "page" ? ` Avant : \xAB ${p.title} \xBB (${p.from}). Apr\xE8s : \xAB ${p.now} \xBB (${p.to}).` : "";
        return `${on} dans ${p.control} suffit (\xAB ${p.action} \xBB) : ${what}, sans bouton ni lien, et aucun texte proche ne l'annonce.${states}`;
      },
      en: (p) => {
        const what = p.change === "page" ? `another page is shown` : p.change === "window" ? `a window opens (${p.to})` : `a script moves the focus to ${p.focus}`;
        const on = p.on === "focus" ? "Taking the focus" : p.on === "input" ? "Typing" : "Choosing a value";
        const states = p.change === "page" ? ` Before: "${p.title}" (${p.from}). After: "${p.now}" (${p.to}).` : "";
        return `${on} in ${p.control} is enough ("${p.action}"): ${what}, with no button or link, and no text near it says so.${states}`;
      }
    },
    remediation: {
      fr: () => `Confiez ce changement \xE0 un bouton explicite, ou annoncez-le par un texte plac\xE9 avant le champ.`,
      en: () => `Leave that change to an explicit button, or announce it in a text placed before the field.`
    }
  },
  "journey-error-unassociated": {
    message: {
      fr: (p) => `Message d'erreur affich\xE9 apr\xE8s l'action \xAB ${p.step} \xBB (\xAB ${p.text} \xBB) sans lien programmatique avec ${p.field} : ni aria-describedby, ni aria-errormessage, ni <label> ne le relient au champ.`,
      en: (p) => `Error message shown after the action "${p.step}" ("${p.text}") with no programmatic link to ${p.field}: no aria-describedby, aria-errormessage or <label> ties it to the field.`
    },
    remediation: {
      fr: () => `Reliez le message au champ par aria-describedby (ou aria-errormessage avec aria-invalid="true"), ou placez-le dans son <label>.`,
      en: () => `Tie the message to its field with aria-describedby (or aria-errormessage with aria-invalid="true"), or put it inside its <label>.`
    }
  },
  "journey-status-message": {
    message: {
      fr: (p) => `Apr\xE8s l'action \xAB ${p.step} \xBB, le texte \xAB ${p.text} \xBB est apparu hors de tout conteneur aria-live (ou role=status|alert|log) \u2014 probablement non restitu\xE9 aux technologies d'assistance.`,
      en: (p) => `After the action "${p.step}", the text "${p.text}" appeared outside any live region (aria-live / role=status|alert|log) \u2014 likely not announced to assistive technology.`
    },
    remediation: {
      fr: () => `Si ce texte est un message de statut, placez-le dans un conteneur role="status" (ou aria-live="polite") pr\xE9sent avant la mise \xE0 jour.`,
      en: () => `If this text is a status message, render it inside a role="status" (or aria-live="polite") container that exists before the update.`
    }
  },
  "dyn-remediation": {
    // Covers axe-core findings and the residual-criteria probes (focus-visible,
    // text-spacing, hover, reflow-zoom). Their message is authored by the engine
    // itself, not by ultra11y — it passes through UNCHANGED in both languages (never
    // translated; axe-core only ever speaks English), carried verbatim via `params.
    // message`. This is the documented "axe's own English messages stay as-is".
    message: {
      fr: (p) => String(p.message ?? ""),
      en: (p) => String(p.message ?? "")
    },
    remediation: {
      fr: () => `V\xE9rifi\xE9 au rendu par axe-core ; corrigez l'\xE9l\xE9ment cit\xE9.`,
      en: () => `Verified at render time by axe-core; fix the cited element.`
    }
  }
};
function entryFor(id) {
  return id === void 0 ? void 0 : MSG_CATALOG[id];
}
function resolveMessage(f, lang) {
  const localized = f.i18n?.message?.[lang];
  if (localized) return localized;
  const entry = entryFor(f.msg?.id);
  return entry ? entry.message[lang](f.msg?.params ?? {}) : f.message;
}

// src/probes.ts
var PROBES_VERSION = 2;
function scrollsForNothing(reflow) {
  const c = reflow.clipped;
  return c?.harmless !== void 0 && !c.capped && c.harmless === c.textCount + c.controlCount;
}
var DEV_TOOL_HOSTS = ["nextjs-portal", "vite-error-overlay", "astro-dev-toolbar", "nuxt-devtools-container", "nuxt-devtools"];
var TREE = `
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
var OPEN_ROOTS = `${TREE}
const __roots = (from) => {
  const roots = new Set([from || document]);
  if (from && from.nodeType === 1 && __shadow(from)) roots.add(__shadow(from));
  for (const root of roots) for (const e of Array.from(root.querySelectorAll('*'))) { const inner = __shadow(e); if (inner && ${JSON.stringify(DEV_TOOL_HOSTS)}.indexOf(e.localName) < 0) roots.add(inner); }
  return Array.from(roots);
};
`;
var PRELUDE = `${OPEN_ROOTS}
// Unique in the tree the element is in. Inside a component, that of its host comes first:
// x-card#a >>> button.
const __sel = (e) => {
  if (!e || !e.tagName) return '\u2014';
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
  // visually-hidden "screen-reader-only" pattern (clip rect / clip-path inset) \u2014 present in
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
var PROBE_DEFAULTS = {
  reflowWidth: 320,
  maxFocusables: 120,
  maxHits: 20,
  maxTriggers: 60,
  actionTimeoutMs: 1e3,
  budgetMs: 2e4
};
function probeDeadline(budgetMs, now = Date.now) {
  const end = now() + budgetMs;
  return { out: () => now() >= end, left: () => Math.max(0, end - now()) };
}
function actionTimeout(limits, deadline) {
  const left = deadline ? deadline.left() : limits.actionTimeoutMs;
  return Math.max(1, Math.min(limits.actionTimeoutMs, left || limits.actionTimeoutMs));
}
var FRAMES = `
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
var END_PROBE_STEP = `(() => {
  window.__u11yRun = (window.__u11yRun || 0) + 1;
  if (window.__u11yBack) window.__u11yBack();
  const left = window.__u11yLeft;
  delete window.__u11yLeft;
  return (left && left()) || true;
})()`;
var DOUBLE_TEXT = `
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
var REFLOW_TEXT_CAP = 5e3;
var REACH_LIB = `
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
var LOSS_BASELINE_STEP = `(() => { ${PRELUDE} ${REACH_LIB}
  const base = window.__u11yLossBase = __measure();
  return { vertical: base.vertical, capped: base.capped };
})()`;
var LOSS_STATE_STEP = `(async () => { ${PRELUDE} ${FRAMES} ${REACH_LIB}
  // A window put back to its size is told to the page a frame later, and what closes then is closed.
  await __frames();
  const base = window.__u11yLossBase;
  return (base ? base.dialogs : []).filter((d) => !d.isConnected || !__shown(d)).map((d) => __sel(d));
})()`;
var LOSS_UNDO_STEP = `(async () => { ${FRAMES}
  await __frames();
  const base = window.__u11yLossBase;
  delete window.__u11yLossBase;
  if (base) window.scrollTo({ left: base.x, top: base.y, behavior: 'instant' });
  return true;
})()`;
function lossExpr(opts = {}) {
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
      return { kind: g.kind, selector: __sel(e), html: __html(e), items: names.slice(0, 3).map((n) => '\xAB ' + n + ' \xBB').join(', '), more: Math.max(0, names.length - 3), px: Math.round(g.px), axis: g.axis,
        by: __sel(g.by), box: Math.round(r.width) + '\xD7' + Math.round(r.height), at: Math.round(r.left) + ',' + Math.round(r.top), win: seen.now.width + '\xD7' + seen.now.height, before: !narrow };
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
var REFLOW_PROBE = `(async () => { ${PRELUDE} ${FRAMES}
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
      if (top) outer.push([e, 'd\xE9borde de ' + Math.round(boxOver) + 'px \xE0 droite (largeur ' + Math.round(r.width) + 'px)']);
    } else {
      content.push([e, 'son contenu (texte ou pseudo-\xE9l\xE9ment) d\xE9borde de ' + Math.round(contentOver) + 'px \xE0 droite de la bo\xEEte']);
    }
  }
  // A box wider than the viewport is the cause; failing one, the DEEPEST element whose own
  // content (a long word, a ::before/::after) spills out \u2014 its ancestors only carry the spill.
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
  // so it must never read as \xAB no text beyond the viewport \xBB: capped travels with the counts.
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
    text: textHits.slice(0, 5).map(([e, v]) => ({ selector: __sel(e), html: __html(e), detail: 'texte \xAB ' + v.text + ' \xBB pos\xE9 ' + Math.round(v.over) + 'px au-del\xE0 du bord droit du viewport' })),
    textCount: textHits.length,
    controls: controlHits.slice(0, 5).map(([e, over, w, kind]) => ({ selector: __sel(e), html: __html(e), detail: (kind === 'replaced' ? '\xE9l\xE9ment remplac\xE9' : 'contr\xF4le') + ' pos\xE9 ' + Math.round(over) + 'px au-del\xE0 du bord droit du viewport (largeur ' + Math.round(w) + 'px)' })),
    controlCount: controlHits.length,
    // What scrolling sideways for is no failure, or takes nothing away: a data table, a picture,
    // a control whose words are in view and that still shows most of itself.
    harmless: textHits.filter(([e]) => dataTable(e)).length
      + controlHits.filter(([e, over, w, kind]) => dataTable(e) || kind === 'replaced' || (over < w / 2 && !textHits.some(([t]) => e.contains(t) || t === e))).length,
    ...(capped ? { capped: true, textNodesWalked: seenText } : {}),
  };
  return { horizontalScroll, widening, clipped };
})()`;
var STRESS_LIB = `${FRAMES}
const __pause = (ms) => new Promise((res) => setTimeout(res, ms)).then(__mine);
const __CONTROLS = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=switch],[tabindex]:not([tabindex="-1"])';
// How far the element's CONTENT \u2014 its text and its child boxes, as laid out \u2014 reaches past the
// padding box its overflow clips at. Not \`scrollWidth\`: that counts a child's margin too, and
// the spacing override gives every paragraph a 2em bottom margin, so a panel sized to its text
// would read as \xAB clipped \xBB by a margin nobody can see. And not one Range over the whole
// subtree either: an sr-only label is a 1px clipped box whose text is still laid out at full
// width, and counting that text would call every icon-only button \xAB clipped \xBB. A descendant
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
        // box that clips counts by its box; any other element only through what it holds \u2014 its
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
    // size, never a box's overflow \u2014 so the rest of the page is not measured at all.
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
  // content \u2014 a box sized in rem that hides a sliver at 100 % hides the same share at 200 %.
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
var REFLOW_ZOOM_PROBE = `(async () => { ${PRELUDE} ${STRESS_LIB} ${DOUBLE_TEXT}
  const sx = window.scrollX, sy = window.scrollY;
  const base = { clip: __clipBase('p,li,h1,h2,h3,h4,h5,h6,td,th,button,a,label,span,div'), hit: __hitBase() };
  window.scrollTo({ left: sx, top: sy, behavior: 'instant' });
  const undoText = __double();
  const back = __putBack(() => { undoText(); window.scrollTo({ left: sx, top: sy, behavior: 'instant' }); });
  try {
    return await __compare(base, 6,
      'Texte tronqu\xE9/masqu\xE9 \xE0 200 % alors qu\\'il \xE9tait enti\xE8rement visible au rendu normal \u2014 perte de contenu au zoom.',
      'Contr\xF4le recouvert par {by} \xE0 200 % alors qu\\'il ne l\\'\xE9tait pas au rendu normal \u2014 chevauchement, le contr\xF4le n\\'est plus atteignable \xE0 cet endroit.',
      12);
  } finally {
    back();
  }
})()`;
var ZOOM_TEXT_STEP = `(async () => { ${PRELUDE} ${FRAMES} ${REACH_LIB} ${DOUBLE_TEXT}
  const base = window.__u11yLossBase;
  const before = new Map();
  for (const m of base.found.values()) if (!m.control && !m.away) before.set(m.e, parseFloat(getComputedStyle(m.e).fontSize));
  base.undoText = __double();
  await __frames();
  let fixed = 0;
  for (const [e, size] of before) if (parseFloat(getComputedStyle(e).fontSize) < size * 1.5) fixed++;
  return fixed;
})()`;
var ZOOM_TEXT_UNDO_STEP = `(() => {
  const base = window.__u11yLossBase;
  if (base && base.undoText) base.undoText();
  return true;
})()`;
var TEXT_SPACING_CSS = "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }";
var TEXT_SPACING_BASELINE_STEP = `(() => { ${PRELUDE} ${STRESS_LIB}
  const sx = window.scrollX, sy = window.scrollY;
  window.__u11ySpacingBase = { clip: __clipBase('p,li,span,a,button,h1,h2,h3,h4,h5,h6,td,th,label,div'), hit: __hitBase() };
  window.scrollTo({ left: sx, top: sy, behavior: 'instant' });
  return true;
})()`;
var TEXT_SPACING_PROBE = `(async () => { ${PRELUDE} ${STRESS_LIB}
  const base = window.__u11ySpacingBase;
  delete window.__u11ySpacingBase;
  if (!base) throw new Error('ultra11y: the text-spacing baseline was not recorded before the override, so nothing can be compared');
  const sx = window.scrollX, sy = window.scrollY;
  const back = __putBack(() => window.scrollTo({ left: sx, top: sy, behavior: 'instant' }));
  try {
    // No criterion id in the text: every rendering already names the criterion this finding
    // belongs to, and a hard-coded \xAB 1.4.12 \xBB is a WCAG number appearing inside a deliverable
    // that may be keyed on another standard entirely.
    return await __compare(base, 2,
      'Texte tronqu\xE9/masqu\xE9 sous l\\'espacement de texte impos\xE9 alors qu\\'il \xE9tait enti\xE8rement visible au rendu normal \u2014 perte de contenu.',
      'Contr\xF4le recouvert par {by} sous l\\'espacement de texte impos\xE9 alors qu\\'il ne l\\'\xE9tait pas au rendu normal \u2014 chevauchement, le contr\xF4le n\\'est plus atteignable \xE0 cet endroit.',
      20);
  } finally {
    back();
  }
})()`;
var FOCUS_PAINT = `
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
  // An inline box says \xAB auto \xBB, and has the width of its text.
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
// \xAB read \xBB: what was already read at this same instant. Most controls of a page are held by the same boxes.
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
function focusSetupExpr(scope = "", maxFocusables = PROBE_DEFAULTS.maxFocusables) {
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
  // Visually-hidden radio/checkbox \u2192 measure its visible label/proxy, not the input.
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
  // so the comparison after Tab saw no change and reported a decisive \xAB focus not visible \xBB on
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
var FOCUS_CHECK_PROBE = `(() => { ${PRELUDE} ${FOCUS_PAINT}
  // What the setup laid down went with its document.
  if (!window.__u11yF) return { gone: true };
  const e = __active();
  // FOCUS LEFT THE DOCUMENT \u2014 the normal end of a tab ring, and nothing to measure.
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
    // (the page pulled focus back, or the pass ran inside an opened dialog), so its \xAB rest \xBB is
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
var FOCUS_OBSCURED_PROBE = `(() => { ${PRELUDE}
  const e = __active();
  if (!e || e === document.body || e === document.documentElement) return null;
  const key = e.getAttribute && e.getAttribute('data-u11y-f');
  if (!key) return null;
  const r = e.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;         // nothing to obscure
  const vw = window.innerWidth, vh = window.innerHeight;
  // Sample a 5\xD75 grid inset by a pixel, keeping only points inside the viewport. A component
  // scrolled off-screen leaves no sampleable point and is NOT reported: out of view is not
  // obscured, and the criterion is about content laid over it.
  const xs = [0.02, 0.25, 0.5, 0.75, 0.98], pts = [];
  for (const fx of xs) for (const fy of xs) {
    const x = r.left + r.width * fx, y = r.top + r.height * fy;
    if (x >= 0 && y >= 0 && x < vw && y < vh) pts.push([x, y]);
  }
  if (!pts.length) return null;
  // The topmost element over a point, for each sampled point. The focused element counts as
  // visible when it \u2014 or anything inside it \u2014 is on top: an icon inside a button is the button
  // being visible, and reading that as occlusion would fail every well-built page.
  let occluder = null;
  for (const [x, y] of pts) {
    const top = __over(x, y);
    if (!top) continue;
    if (__within(top, e)) return null;      // some part of it is on top \u2192 pass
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
var FOCUS_STOP_PROBE = `(async () => { ${PRELUDE} ${FRAMES}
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
var HOVER_SETUP_PROBE = `(() => { ${PRELUDE}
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
function hoverVisibleExpr(id, wantHidden = false) {
  const j = JSON.stringify(id);
  return `(() => { const t = document.getElementById(${j}); if (!t) return ${wantHidden ? "true" : "false"}; const s = getComputedStyle(t); const shown = s.display !== 'none' && s.visibility !== 'hidden' && t.getBoundingClientRect().height > 0; return ${wantHidden ? "!shown" : "shown"}; })()`;
}
function readSetup(raw, limits) {
  if (typeof raw === "number") return { count: raw, capped: raw >= limits.maxFocusables };
  const o = raw ?? {};
  const count = o.n ?? 0;
  return { count, capped: (o.total ?? count) > count, ...o.total !== void 0 ? { total: o.total } : {} };
}
function cappedRing(capped, limits, total) {
  return capped ? `the setup pass stopped tagging at ${limits.maxFocusables} focusable elements (probes.maxFocusables)${total ? ` of the ${total} this page shows` : ""}, so everything past that was never focused and never measured` : void 0;
}
var unvisitedExpr = (seen) => `(() => { ${PRELUDE}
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
async function unreached(page, seen) {
  const left = await page.evaluate(unvisitedExpr(seen));
  if (!Array.isArray(left) || !left.length) return void 0;
  return `Tab came back to where it had been while ${left.length} control(s) it should stop on were never reached (first: ${left[0]}), so nothing was measured of them`;
}
var REPLACED_UNDER_TAB = "another page took the place of this one while Tab went through it, so the rest of it was never reached";
var againLimit = (seen) => seen.size * 2 + 2;
async function probeFocusRing(page, scope = "", limits = PROBE_DEFAULTS, deadline, lang = "fr") {
  const { count, capped, total } = readSetup(await page.evaluate(focusSetupExpr(scope, limits.maxFocusables)), limits);
  if (!count && scope) return { visible: [], obscured: [], unsure: [], tabStops: [], complete: true };
  const hits = [];
  const unsure = [];
  const obscured = [];
  const tabStops = /* @__PURE__ */ new Map();
  const seen = /* @__PURE__ */ new Set();
  const limit = tabPressBudget(count, limits);
  let prevKey = null;
  let cutShort = `the walk spent its ${limit} Tab presses without the ring ever closing, so the tail of it was never reached`;
  let untagged = 0;
  let again = 0;
  let outside = "";
  const unmeasured = { held: 0, moving: 0 };
  for (let i = 0; i < limit; i++) {
    if (deadline?.out()) {
      cutShort = `the probe budget of ${limits.budgetMs}ms ran out after ${seen.size} of the ${count} focusable elements \u2014 the rest of the ring was never focused`;
      break;
    }
    await page.keyboard.press("Tab");
    const r = await page.evaluate(FOCUS_CHECK_PROBE);
    if (r?.gone) return { visible: hits, obscured, unsure, tabStops: [...tabStops.values()], complete: false, why: REPLACED_UNDER_TAB };
    if (typeof r?.key !== "string") {
      if (!count) {
        cutShort = void 0;
        break;
      }
      continue;
    }
    if (r.devTools) continue;
    let hidden = false;
    if (!deadline?.out()) {
      const { id, ...stop } = await page.evaluate(FOCUS_STOP_PROBE).catch(() => null) ?? {};
      if (typeof id === "number" && stop.selector) tabStops.set(id, stop);
      hidden = stop.shown === "no";
    }
    if (r.untagged) {
      untagged++;
      outside ||= r.selector;
      if (!count) {
        cutShort = void 0;
        break;
      }
      continue;
    }
    if (r.key === prevKey) {
      if (r.blank) {
        untagged++;
        outside ||= r.selector;
      }
      continue;
    }
    if (seen.has(r.key)) {
      cutShort = seen.size < count ? await unreached(page, seen) : void 0;
      if (!cutShort || ++again > againLimit(seen)) break;
      prevKey = r.key;
      continue;
    }
    again = 0;
    seen.add(r.key);
    prevKey = r.key;
    if (r.unmeasured) unmeasured[r.unmeasured]++;
    const { selector, html } = r;
    const say = (id, params) => {
      const msg = { id, params: { ...params, stop: seen.size } };
      return { selector, html, detail: resolveMessage({ message: "", msg }, lang), msg };
    };
    if (hidden) unsure.push({ sc: "2.4.7", ...say("dyn-focus-unseen", {}) });
    else if (!r.changed && r.far) unsure.push({ sc: "2.4.7", ...say("dyn-focus-far", { by: r.far }) });
    else if (!r.changed) hits.push(say("dyn-focus-no-indicator", { look: r.look ?? "" }));
    else if (r.clippedBy) unsure.push({ sc: "2.4.7", ...say("dyn-focus-clipped", { by: r.clippedBy }) });
    if (obscured.length < 20 && !deadline?.out()) {
      const o = await page.evaluate(FOCUS_OBSCURED_PROBE);
      if (o) {
        obscured.push({
          selector: o.selector,
          html: o.html,
          detail: `Le composant qui re\xE7oit le focus clavier est enti\xE8rement masqu\xE9 par un contenu ajout\xE9 par l'auteur (${o.overlay}) \u2014 il est impossible de voir o\xF9 l'on se trouve au clavier.`
        });
      }
    }
    if (hits.length >= 20 && obscured.length >= 20) {
      cutShort = `both recording caps filled at ${seen.size} of the ${count} focusable elements \u2014 enough was found to fail the page, not enough to clear the rest of it`;
      break;
    }
  }
  if (cutShort && seen.size >= count) cutShort = void 0;
  const why = cappedRing(capped, limits, total) ?? cutShort ?? (untagged > 0 ? `Tab crossed ${untagged} element(s) the tagging pass never matched${outside ? ` (first: ${outside})` : ""} \u2014 what a frame or a closed shadow root holds, or a control focusable in the browser but not by this selector (a skip link revealed on focus, a widget moving focus into an untagged node). They were never compared, so this page is not cleared` : unmeasured.held > 0 ? `${unmeasured.held} element(s) held focus from page load and could not be photographed unfocused (the page pulled focus straight back), so their focus indicator was never compared and this page is not cleared` : unmeasured.moving > 0 ? `${unmeasured.moving} element(s) are drawn by an animation that follows the scroll, which cannot be held still, and nothing else in them changed with the focus: whether they show it was not measured` : void 0);
  return { visible: hits, obscured, unsure, tabStops: [...tabStops.values()], complete: !why, ...why ? { why } : {} };
}
var NATIVE_SEGMENT_STOPS = {
  date: 5,
  time: 5,
  "datetime-local": 8,
  month: 4,
  week: 4
};
function tabPressBudget(count, limits) {
  return Math.min(count * 2 + 20, limits.maxFocusables * 2 + 20);
}
var FOCUS_WHERE_PROBE = `(() => { ${PRELUDE}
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
async function probeKeyboardTrapRing(page, limits = PROBE_DEFAULTS, deadline) {
  const { count, capped } = readSetup(await page.evaluate(focusSetupExpr("", limits.maxFocusables)), limits);
  const hits = [];
  const seen = /* @__PURE__ */ new Set();
  const reached = /* @__PURE__ */ new Set();
  const confirmPresses = 2;
  const limit = tabPressBudget(count, limits);
  let prev = null;
  let again = 0;
  let cutShort = `the walk spent its ${limit} Tab presses without the ring ever closing, so the tail of it was never reached`;
  for (let i = 0; i < limit; i++) {
    if (deadline?.out()) {
      cutShort = `the probe budget of ${limits.budgetMs}ms ran out after ${reached.size} of the ${count} focusable elements \u2014 the rest of the ring was never walked`;
      break;
    }
    await page.keyboard.press("Tab");
    const at = await page.evaluate(FOCUS_WHERE_PROBE);
    if (at?.gone) return { hits, complete: false, why: REPLACED_UNDER_TAB };
    const now = typeof at?.key === "string" ? at : null;
    if (!now) {
      cutShort = reached.size < count ? await unreached(page, reached) : void 0;
      if (!cutShort || ++again > againLimit(seen)) break;
      prev = null;
      continue;
    }
    if (prev?.tagged && now.tagged && now.key === prev.key) {
      if (now.alone || count < 2 && seen.size < 2) {
        cutShort = void 0;
        break;
      }
      const budget = Math.max(confirmPresses, (now.segments ?? 1) - 1);
      let stuck = true;
      let confirmed = true;
      for (let k = 0; k < budget && stuck; k++) {
        if (deadline?.out()) {
          confirmed = false;
          break;
        }
        await page.keyboard.press("Tab");
        const again2 = await page.evaluate(FOCUS_WHERE_PROBE);
        if (again2?.gone) return { hits, complete: false, why: REPLACED_UNDER_TAB };
        stuck = again2 !== null && again2.tagged === true && again2.key === now.key;
      }
      if (!confirmed) {
        cutShort = `the probe budget of ${limits.budgetMs}ms ran out while confirming whether focus could leave ${now.selector} \u2014 an unconfirmed suspicion is not a non-conformity`;
        break;
      }
      if (stuck) {
        hits.push({
          selector: now.selector,
          html: now.html,
          detail: `Le focus reste sur cet \xE9l\xE9ment apr\xE8s ${1 + budget} appuis sur Tab, alors que la page compte ${count} \xE9l\xE9ments focalisables \u2014 pi\xE8ge au clavier (2.1.2).`
        });
        cutShort = void 0;
        break;
      }
    }
    if (now.key !== prev?.key) {
      if (seen.has(now.key)) {
        cutShort = reached.size < count ? await unreached(page, reached) : void 0;
        if (!cutShort || ++again > againLimit(seen)) break;
      } else {
        again = 0;
        seen.add(now.key);
        if (now.tagged) reached.add(now.key);
      }
    }
    prev = now;
  }
  if (cutShort && prev && !prev.tagged) cutShort = `${cutShort} \u2014 the focus was last seen in ${prev.selector}, which cannot be looked into`;
  const why = cappedRing(capped, limits) ?? cutShort;
  return { hits, complete: !why, ...why ? { why } : {} };
}
async function probeHoverWalk(page, limits = PROBE_DEFAULTS, deadline) {
  const setup = await page.evaluate(HOVER_SETUP_PROBE);
  const triggers = setup;
  const hits = [];
  let cutShort;
  let unreachable = 0;
  const tried = triggers.slice(0, Math.max(1, limits.maxTriggers));
  if (tried.length < triggers.length) {
    cutShort = `only ${tried.length} of the ${triggers.length} hover triggers on this page were opened (probes.maxTriggers) \u2014 the rest were never asked whether Escape dismisses them`;
  }
  for (const tr of tried) {
    if (deadline?.out()) {
      cutShort = `the probe budget of ${limits.budgetMs}ms ran out with triggers left unopened`;
      break;
    }
    try {
      await page.hover(`[data-u11y-h="${tr.key}"]`, { timeout: actionTimeout(limits, deadline) });
    } catch {
      unreachable++;
      continue;
    }
    await page.waitForTimeout(150);
    const shown = await page.evaluate(hoverVisibleExpr(tr.target));
    if (!shown) continue;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    const dismissed = await page.evaluate(hoverVisibleExpr(tr.target, true));
    await page.mouse.move(2, 2).catch(() => {
    });
    if (!dismissed) {
      hits.push({
        selector: tr.selector,
        html: "",
        detail: `Le contenu r\xE9v\xE9l\xE9 au survol (aria-describedby #${tr.target}) ne se masque pas avec \xC9chap \u2014 Contenu au survol ou au focus (1.4.13).`
      });
    }
    if (hits.length >= Math.min(limits.maxHits, 8)) {
      cutShort = "the recording cap filled with triggers left unopened \u2014 enough was found to fail the page, not enough to clear the rest of it";
      break;
    }
  }
  const capped = setup[0]?.total;
  const why = cutShort ?? (typeof capped === "number" && capped > triggers.length ? `only ${triggers.length} of the ${capped} hover triggers on this page were tagged \u2014 the rest were never opened` : void 0) ?? (unreachable > 0 ? `${unreachable} hover trigger(s) never became actionable, so their content was never opened or dismissed` : void 0);
  return { hits, complete: !why, ...why ? { why } : {} };
}
async function readLosses(page, sc, stress, expr, opts) {
  const lang = opts.lang ?? "fr";
  const word = ({ selector, html, ...raw2 }, id) => {
    const params = Object.fromEntries(Object.entries({ ...raw2, stress }).map(([k, v]) => [k, typeof v === "boolean" ? String(v) : v]));
    const msg = { id, params };
    return { selector, html, detail: resolveMessage({ message: "", msg }, lang), msg };
  };
  const why = await keepState(page, stress, opts) ?? (sc === "1.4.12" ? await holdTextSpacing(page) : void 0);
  const raw = await page.evaluate(expr);
  return {
    lost: (raw?.lost ?? []).map((r) => word(r, "dyn-content-lost")),
    unsure: (raw?.unsure ?? []).map((r) => ({ sc, ...word(r, "dyn-content-unsure") })),
    ...why ? { why } : raw?.capped ? { why: `the walk stopped after ${REFLOW_TEXT_CAP} texts: what comes after them was not measured` } : {}
  };
}
async function keepState(page, stress, opts) {
  const closed = async () => {
    const gone2 = await page.evaluate(LOSS_STATE_STEP);
    return Array.isArray(gone2) ? gone2 : [];
  };
  const gone = await closed();
  if (!gone.length || !opts.deadline?.out() && await opts.reopen?.(page)) return void 0;
  return `${gone.join(", ")} closed under the stress (${stress}) and could not be opened again: what it holds was not measured`;
}
async function probeReflow(page, size, opts = {}) {
  const { width, restore } = size;
  await opts.reopen?.(page).catch(() => void 0);
  const base = await page.evaluate(LOSS_BASELINE_STEP);
  try {
    await page.setViewportSize({ width, height: restore.height });
    const reflow = await page.evaluate(REFLOW_PROBE);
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
      for (const { msg: _, ...hit } of [...upright.lost, ...upright.unsure]) found.unsure.push({ sc: "1.4.10", ...hit });
      found.why ??= upright.why;
    }
    return { reflow: { ...reflow, vertical: base?.vertical ?? 0 }, ...found };
  } finally {
    await page.setViewportSize(restore).catch(() => {
    });
    await page.evaluate(LOSS_UNDO_STEP).catch(() => {
    });
  }
}
function mergeLosses(hits, lost) {
  const same = (l, h) => h.selector === l.selector || h.selector === l.msg?.params.by;
  return [
    ...hits.map((h) => h.msg ? h : { ...lost.find((l) => same(l, h)) ?? h, selector: h.selector, html: h.html }),
    ...lost.filter((l) => !hits.some((h) => same(l, h)))
  ];
}
async function probeZoom(page, restore, opts = {}) {
  await page.evaluate(LOSS_BASELINE_STEP);
  let text;
  let fixed = 0;
  try {
    const hits = await page.evaluate(REFLOW_ZOOM_PROBE) ?? [];
    fixed = Number(await page.evaluate(ZOOM_TEXT_STEP)) || 0;
    const found = await readLosses(page, "1.4.4", "zoom-text", lossExpr({ values: true }), opts);
    text = { ...found, lost: mergeLosses(hits, found.lost) };
    if (text.lost.length) await opts.shot?.("screen-zoom.png");
  } finally {
    await page.evaluate(ZOOM_TEXT_UNDO_STEP).catch(() => {
    });
    await page.evaluate(LOSS_UNDO_STEP).catch(() => {
    });
  }
  const zoom = { text: { factor: 2, lost: text.lost.length, fixed } };
  const doubts = (found) => found.unsure.filter((u) => u.msg?.params.kind !== "sideways");
  if (!restore) return { ...text, unsure: doubts(text), zoom };
  const width = Math.round(restore.width / 2);
  const height = Math.round(restore.height / 2);
  let whole;
  await page.evaluate(LOSS_BASELINE_STEP);
  if (opts.deadline?.out()) throw new Error("the probe budget ran out before the page was zoomed");
  try {
    await page.setViewportSize({ width, height });
    whole = await readLosses(page, "1.4.4", "zoom-page", lossExpr({ values: true }), opts);
    if (whole.lost.length && !text.lost.length) await opts.shot?.("screen-zoom.png");
  } finally {
    await page.setViewportSize(restore).catch(() => {
    });
    await page.evaluate(LOSS_UNDO_STEP).catch(() => {
    });
  }
  if (!whole.why) zoom.page = { factor: 2, lost: whole.lost.length, width, height };
  const why = text.why ?? whole.why;
  const told = (h, params, id = h.msg?.id) => {
    if (!id) return h;
    const msg = { id, params: { ...h.msg?.params, ...params } };
    return { selector: h.selector, html: h.html, detail: resolveMessage({ message: "", msg }, opts.lang ?? "fr"), msg };
  };
  let lost = mergeLosses(text.lost, whole.lost);
  let unsure = [];
  if (!whole.lost.length) {
    if (!whole.why) lost = text.lost.map((h) => told(h, { zoomed: `${width}\xD7${height}` }));
    if (!lost.length && doubts(text).length) unsure = doubts(whole);
  } else if (!text.lost.length) {
    lost = [];
    unsure = whole.lost.slice(0, 5).map((h) => ({ sc: "1.4.4", ...told(h, { kind: "one-zoom", fixed }, "dyn-content-unsure") }));
  }
  return { lost, unsure, ...why ? { why } : {}, zoom };
}
async function probeTextSpacing(page, opts = {}) {
  await page.evaluate(TEXT_SPACING_BASELINE_STEP);
  await page.evaluate(LOSS_BASELINE_STEP);
  if (opts.deadline?.out()) throw new Error("the probe budget ran out before the spacing was raised");
  try {
    await page.addStyleTag({ content: TEXT_SPACING_CSS });
    await page.evaluate(SPACE_SHADOWS_STEP);
    await holdTextSpacing(page);
    const hits = await page.evaluate(TEXT_SPACING_PROBE) ?? [];
    const found = await readLosses(page, "1.4.12", "spacing", lossExpr(), opts);
    const lost = mergeLosses(hits, found.lost);
    if (lost.length) await opts.shot?.("screen-spacing.png");
    return { ...found, lost };
  } finally {
    await page.evaluate(REMOVE_TEXT_SPACING_STEP).catch(() => {
    });
    await page.evaluate(LOSS_UNDO_STEP).catch(() => {
    });
  }
}
var VERTICAL_HEIGHT = 256;
var PUT_BACK_MS = 1e3;
var UNDO_MS = 500;
function lend(page, live, asked) {
  return new Proxy(page, {
    get(target, name) {
      const value = Reflect.get(target, name, target);
      if (typeof value === "function") {
        return (...args) => {
          if (!live()) return Promise.reject(new Error("this measure had run out of time"));
          const result = value.apply(target, args);
          if (asked && CHANGES.has(String(name)) && typeof result?.then === "function") {
            const over = () => void asked.delete(result);
            asked.set(result, String(name));
            result.then(over, over);
          }
          return result;
        };
      }
      return (name === "keyboard" || name === "mouse") && value ? lend(value, live, asked) : value;
    }
  });
}
var CHANGES = /* @__PURE__ */ new Set(["setViewportSize", "addStyleTag", "hover", "press", "move"]);
async function ends(work, ms) {
  let timer;
  const over = await Promise.race([
    work.then(
      () => true,
      () => true
    ),
    new Promise((resolve) => timer = setTimeout(() => resolve(false), Math.max(1, ms)))
  ]);
  clearTimeout(timer);
  return over;
}
async function runLiveProbes(page, opts = {}) {
  const limits = { ...PROBE_DEFAULTS, ...opts.limits };
  const only = opts.only?.length ? new Set(opts.only) : null;
  const want = (id) => only === null || only.has(id);
  const deadline = probeDeadline(limits.budgetMs);
  const canResize = typeof page.setViewportSize === "function" && typeof page.viewportSize === "function";
  const canType = !!page.keyboard && typeof page.keyboard.press === "function";
  const canHover = typeof page.hover === "function" && typeof page.waitForTimeout === "function";
  const canStyle = typeof page.addStyleTag === "function";
  const size = canResize ? page.viewportSize() ?? null : null;
  const restore = size ?? { width: 1280, height: 900 };
  const out = {
    v: PROBES_VERSION,
    focusVisible: [],
    hover: [],
    keyboardTrap: [],
    reflowZoom: [],
    textSpacing: [],
    reflow: { horizontalScroll: false },
    probed: [],
    skipped: []
  };
  const skip = (sc, why) => {
    out.skipped?.push({ sc, why });
  };
  const asked = /* @__PURE__ */ new Map();
  const notBack = (sc, why) => {
    out.unrestored ??= `the page was not put back as it was after the measure of ${sc}: ${why}`;
  };
  const putBack = async (sc) => {
    const landed = !asked.size || await ends(Promise.allSettled([...asked.keys()]), PUT_BACK_MS);
    const late = [...new Set(asked.values())].join(", ");
    let live = true;
    const lent = lend(page, () => live);
    const steps = [END_PROBE_STEP];
    if (sc === "1.4.4") steps.push(ZOOM_TEXT_UNDO_STEP);
    if (sc === "1.4.12") steps.push(REMOVE_TEXT_SPACING_STEP);
    if (["1.4.4", "1.4.10", "1.4.12"].includes(sc)) steps.push(LOSS_UNDO_STEP);
    let kept;
    const work = (async () => {
      if (canResize && (sc === "1.4.4" || sc === "1.4.10")) await lent.setViewportSize(restore).catch(() => {
      });
      for (const step of steps) {
        const said = await lent.evaluate(step).catch(() => {
        });
        if (step === END_PROBE_STEP && typeof said === "string") kept = said;
      }
    })().catch(() => {
    });
    const undone = await ends(work, UNDO_MS);
    live = false;
    const at = canResize && size ? page.viewportSize() : null;
    const why = !landed ? `${late} had not ended ${PUT_BACK_MS}ms after the probes stopped, and may still change the page` : !undone ? `the page did not answer within ${UNDO_MS}ms when it was put back` : at && (at.width !== size.width || at.height !== size.height) ? `its window stayed at ${at.width}x${at.height} instead of ${size.width}x${size.height}` : kept;
    if (why) notBack(sc, why);
  };
  const gone = async () => {
    let is;
    await ends(
      page.evaluate("(() => { const gone = !window.__u11yLent; delete window.__u11yLent; return gone; })()").then((r) => is = r === true),
      UNDO_MS
    );
    return is;
  };
  let replaced;
  const staying = async (sc, run) => {
    await page.evaluate("window.__u11yLent = true").catch(() => {
    });
    const r = await bounded(sc, run);
    if (!replaced && await gone() === true) replaced = `another page took the place of this one during the measure of ${sc}`;
    return r;
  };
  const bounded = async (sc, run) => {
    const over = out.unrestored ?? replaced;
    if (over) {
      skip(sc, over);
      return null;
    }
    if (deadline.out()) {
      skip(sc, `the probe budget of ${limits.budgetMs}ms was already spent when this criterion came up`);
      return null;
    }
    let timer;
    const CUT = /* @__PURE__ */ Symbol("cut");
    const started = Date.now();
    let live = true;
    const lent = lend(page, () => live, asked);
    const shot = opts.shot;
    const work = run(lent, { lang: opts.lang, deadline, reopen: opts.reopen, ...shot ? { shot: async (file) => live ? shot(file) : void 0 } : {} });
    work.catch(() => {
    });
    try {
      const raced = await Promise.race([
        work,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(CUT), Math.max(1, deadline.left()));
        })
      ]);
      if (raced === CUT) {
        live = false;
        await putBack(sc);
        skip(sc, `the probe budget of ${limits.budgetMs}ms ran out after ${Date.now() - started}ms \u2014 this measurement did not complete`);
        return null;
      }
      return raced;
    } catch (e) {
      live = false;
      await putBack(sc);
      skip(sc, String(e?.message ?? e).slice(0, 160));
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
  if (want("1.4.4")) {
    const r = await bounded("1.4.4", (lent, stress) => probeZoom(lent, canResize ? restore : null, stress));
    if (r) {
      out.reflowZoom = r.lost;
      out.zoom = r.zoom;
      if (r.unsure.length) out.unsure = [...out.unsure ?? [], ...r.unsure];
      if (r.why) skip("1.4.4", r.why);
      else out.probed.push("1.4.4");
    }
  }
  if (want("1.4.10") && canResize) {
    const r = await bounded("1.4.10", (lent, stress) => probeReflow(lent, { width: limits.reflowWidth, restore }, stress));
    if (r) {
      out.reflow = limits.reflowWidth === PROBE_DEFAULTS.reflowWidth ? r.reflow : { ...r.reflow, width: limits.reflowWidth };
      if (r.lost.length) out.reflowLost = r.lost;
      if (r.unsure.length) out.unsure = [...out.unsure ?? [], ...r.unsure];
      if (r.why) skip("1.4.10", r.why);
      else out.probed.push("1.4.10");
    }
  }
  if (want("1.4.12") && canStyle) {
    const r = await bounded("1.4.12", (lent, stress) => probeTextSpacing(lent, stress));
    if (r) {
      out.textSpacing = r.lost;
      if (r.unsure.length) out.unsure = [...out.unsure ?? [], ...r.unsure];
      if (r.why) skip("1.4.12", r.why);
      else out.probed.push("1.4.12");
    }
  }
  if ((want("2.4.7") || want("2.4.11")) && canType) {
    const r = await staying("2.4.7", (lent) => probeFocusRing(lent, "", limits, deadline, opts.lang));
    if (r) {
      out.focusVisible = r.visible;
      out.focusObscured = r.obscured;
      if (r.unsure.length) out.unsure = [...out.unsure ?? [], ...r.unsure];
      if (r.tabStops.length) out.tabStops = r.tabStops;
      for (const sc of ["2.4.7", "2.4.11"]) {
        if (!want(sc)) continue;
        if (r.complete) out.probed.push(sc);
        else skip(sc, r.why ?? "the walk of the tab ring did not cross the whole of it");
      }
    }
  }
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
  if (want("4.1.3") && opts.liveRegion) {
    const clicks = typeof opts.liveRegion === "object" && opts.liveRegion.clicks === true;
    await page.evaluate("window.__u11yLent = true").catch(() => {
    });
    const r = await bounded("4.1.3", (lent) => probeLiveRegion(lent, opts.lang ?? "fr", clicks));
    if (r?.unrestored) notBack("4.1.3", r.unrestored);
    if (await gone() !== false) notBack("4.1.3", "another page took its place");
    if (r) {
      out.liveRegion = r.hits;
      if (r.complete) out.probed.push("4.1.3");
      else skip("4.1.3", r.why ?? "the live-region pass did not exercise the whole page");
    }
  }
  for (const [bucket, sc] of UNREADABLE_BY_OLDER) {
    if (out[bucket]?.length) {
      const at = out.probed.indexOf(sc);
      if (at >= 0) out.probed.splice(at, 1);
    }
  }
  return out;
}
var DESTRUCTIVE_NAME_RE = "\\b(supprim|retir|effac|envoy|valid|confirm|pay|achet|command|delete|remove|eras|clear|send|submit|buy|order)";
function liveRegionExpr(detail, allowClicks) {
  const d = JSON.stringify(detail);
  const clickLoop = allowClicks ? `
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
    // Icon-only buttons: the name lives in img[alt] (an attribute \u2014 invisible to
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
  }` : `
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
var LIVE_REGION_DETAIL = {
  fr: "Mise \xE0 jour de contenu d\xE9clench\xE9e par une interaction hors d'une r\xE9gion live (aria-live / role=status|alert|log) \u2014 probablement non restitu\xE9e aux technologies d'assistance.",
  en: "Content update triggered by an interaction outside any live region (aria-live / role=status|alert|log) \u2014 likely not announced to assistive technology."
};
async function probeLiveRegion(page, lang, allowClicks) {
  const detail = LIVE_REGION_DETAIL[lang] ?? LIVE_REGION_DETAIL.en;
  const r = await page.evaluate(liveRegionExpr(detail, allowClicks));
  const hits = r?.hits ?? [];
  const unrestored = r?.unrestored ? { unrestored: r.unrestored } : {};
  if (r?.navigated) {
    return {
      hits,
      complete: false,
      navigated: true,
      ...unrestored,
      why: "an interaction navigated away mid-pass \u2014 everything after it happened on another page, and this one was not finished"
    };
  }
  if (r?.untried > 0) {
    return {
      hits,
      complete: false,
      ...unrestored,
      why: `${r.untried} interactive element(s) were never exercised (clicks disabled, a destructive-sounding name, or a cap) \u2014 a status message that only appears after one of them would not have been seen`
    };
  }
  return { hits, complete: true, ...unrestored };
}
var SPACE_SHADOWS_STEP = `(() => { ${OPEN_ROOTS}
  for (const root of __roots()) {
    if (root === document) continue;
    const sheet = document.createElement('style');
    sheet.textContent = ${JSON.stringify(TEXT_SPACING_CSS)};
    root.appendChild(sheet);
  }
  return true;
})()`;
var HOLD_TEXT_SPACING_STEP = `(() => { ${PRELUDE}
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
async function holdTextSpacing(page) {
  const { kept = 0, first = "" } = await page.evaluate(HOLD_TEXT_SPACING_STEP) ?? {};
  return kept ? `the spacing asked for did not take effect on ${kept} text(s) (first: ${first}), so what it takes away there was not measured` : void 0;
}
var REMOVE_TEXT_SPACING_STEP = `(() => { ${OPEN_ROOTS}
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
var UNREADABLE_BY_OLDER = [
  ["focusObscured", "2.4.11"],
  ["keyboardTrap", "2.1.2"],
  ["liveRegion", "4.1.3"],
  ["reflowLost", "1.4.10"]
];

// src/integrations/core.ts
import { spawnSync } from "child_process";
import { createRequire as createRequire2 } from "module";

// src/integrations/payload.ts
var RANK = { bloquant: 0, majeur: 1, mineur: 2 };
var THRESHOLD = { blocking: 0, bloquant: 0, major: 1, majeur: 1, minor: 2, mineur: 2 };
function failingFindings(result, failOn) {
  const max = THRESHOLD[failOn];
  if (max === void 0) throw new Error(`ultra11y: failOn must be blocking|major|minor (got "${failOn}")`);
  return (result.findings ?? []).filter((f) => !f.advisory && (RANK[f.severity] ?? 99) <= max);
}
var FAILURE = {
  fr: {
    head: (n, page) => `ultra11y : ${n} non-conformit\xE9(s) d'accessibilit\xE9 sur \xAB ${page} \xBB :`,
    more: (n) => `  \u2026 et ${n} de plus.`,
    detail: "D\xE9tail complet : .ultra11y/pages/ \u2014 r\xE9-auditez hors ligne avec `ultra11y audit`."
  },
  en: {
    head: (n, page) => `ultra11y: ${n} accessibility non-conformity(ies) on "${page}":`,
    more: (n) => `  \u2026 and ${n} more.`,
    detail: "Full detail: .ultra11y/pages/ \u2014 re-audit offline with `ultra11y audit`."
  }
};
function formatFailure(pageName, failing, lang = "fr", message = (f, l) => f.i18n?.message?.[l] ?? f.message) {
  const t = FAILURE[lang];
  const lines = [t.head(failing.length, pageName)];
  for (const f of failing.slice(0, 20)) {
    lines.push(`  [${f.severity}] ${f.ruleId} (WCAG ${f.criteriaId}) \u2014 ${f.origin?.sourceFile ?? f.file} \u2014 ${message(f, lang)}`);
  }
  if (failing.length > 20) lines.push(t.more(failing.length - 20));
  lines.push(t.detail);
  return lines.join("\n");
}
function slugify(url) {
  let path = url;
  try {
    path = new URL(url).pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
    }
  } catch {
  }
  const slug = path.normalize("NFD").replace(new RegExp("\\p{Diacritic}", "gu"), "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || (path === "/" || path === "" ? "accueil" : "page");
}
function checkLang(result, lang) {
  if (lang === "fr" || lang === "en") return lang;
  const top = result.scope?.langs?.[0];
  return top === "en" ? "en" : "fr";
}
function reportOpts(report, lang) {
  const r = typeof report === "object" ? report : {};
  return r.lang || !lang ? r : { ...r, lang };
}
function stayedOnPage(expected, actual) {
  if (!expected || !actual) return true;
  const path = (u) => {
    try {
      return new URL(u, "http://x.invalid").pathname.replace(/\/+$/, "");
    } catch {
      return void 0;
    }
  };
  const a = path(expected);
  const b = path(actual);
  if (a === void 0 || b === void 0) return true;
  return a === b;
}
function buildPayload(collected, url, runner, opts, screenshot, probes, axe, screenshotFull) {
  const id = opts.as || slugify(url);
  return {
    ...opts.as ? {} : { unnamed: true },
    meta: {
      v: 1,
      id,
      name: opts.name || collected.title || id,
      url,
      runner,
      viewport: collected.viewport,
      capturedAt: (/* @__PURE__ */ new Date()).toISOString(),
      // `documentElement.outerHTML` starts at `<html>`, so the DOM alone drops the doctype and
      // RGAA 8.1 — « chaque page web est-elle définie par un type de document ? » — has nothing
      // to look at. The collector captures it separately; this is where it was being thrown
      // away one step later. Measured: 105 of 106 criteria decided, and the one left was 8.1,
      // whose brief read « this capture predates doctype recording ».
      //
      // `!== undefined`, never a truthiness test: an EMPTY doctype is a page that genuinely has
      // none, which is the non-conformity itself. Collapsing it into "not recorded" would hide
      // a failing page behind « à évaluer ».
      ...collected.doctype !== void 0 ? { doctype: collected.doctype } : {},
      ...collected.modals ? { modals: collected.modals } : {},
      ...opts.auth !== void 0 ? { auth: opts.auth } : {},
      ...opts.sources ? { sources: opts.sources } : {},
      ...opts.notes ? { notes: opts.notes } : {},
      // Still loading when collected: named, so the report can say so and the audit concludes
      // nothing from this page's silence.
      ...collected.loading?.length ? { loading: collected.loading } : {},
      // Captured without consent (#184): a test browser never accepts cookies either, so the
      // consent placeholders it showed are named and their content tagged in the briefs.
      ...collected.consent?.length ? { consent: "none", consentMarkers: collected.consent } : {}
    },
    dom: collected.dom,
    styles: collected.styles,
    boxes: collected.boxes,
    css: collected.css,
    ...screenshot ? { screenshot } : {},
    ...screenshotFull ? { screenshotFull } : {},
    // What the live probes measured, when the caller asked for them. It rides in the payload
    // because `snapshot write` persists it beside the DOM — the audit that folds it runs later
    // and in another process, so a measurement kept in memory decides nothing.
    ...probes ? { probes } : {},
    // Same contract as the probes: it rides in the payload and `snapshot write` persists it
    // beside the DOM, so the offline re-audit sees what the browser saw.
    ...axe ? { axe } : {},
    // The behaviour digest, when the runner opened a capture window (src/behaviour.ts).
    ...collected.scripts ? { scripts: collected.scripts } : {}
  };
}
function gate(result, pageName, failOn, lang, message) {
  const threshold = failOn === void 0 ? "blocking" : failOn;
  if (threshold === false) return;
  const failing = failingFindings(result, threshold);
  if (failing.length) throw new Error(formatFailure(pageName, failing, checkLang(result, lang), message));
}

// src/integrations/core.ts
function enginePath() {
  if (process.env.ULTRA11Y) return process.env.ULTRA11Y;
  try {
    return createRequire2(import.meta.url).resolve("ultra11y/scripts/ultra11y.mjs");
  } catch {
    return new URL("../scripts/ultra11y.mjs", import.meta.url).pathname;
  }
}
function localizedMessage(f, lang) {
  return resolveMessage(f, lang);
}
function auditSnapshot(payload, engine = enginePath()) {
  const res = spawnSync(process.execPath, [engine, "snapshot", "write", "--json"], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    maxBuffer: 192 * 1024 * 1024
  });
  if (res.error) throw new Error(`ultra11y: could not run the engine at ${engine} \u2014 ${res.error.message}`);
  if (!res.stdout) throw new Error(`ultra11y: the engine produced no output (exit ${res.status})
${res.stderr || ""}`);
  try {
    const result = JSON.parse(res.stdout);
    const id = result.scope?.pagesAudited?.[0];
    if (payload.unnamed && id && id !== payload.meta.id)
      console.warn(`ultra11y: ${payload.meta.url} is recorded as "${id}": "${payload.meta.id}" is the name of another page. Pass \`as\` to name it yourself.`);
    return result;
  } catch {
    throw new Error(`ultra11y: could not parse the engine output
${res.stdout.slice(0, 500)}`);
  }
}
function writePagesReport(opts = {}, engine = enginePath()) {
  const args = [engine, "pages", "--in", "-", "--format", "report"];
  if (opts.split !== false) args.push("--split", "page");
  args.push("--out", opts.out ?? "audits/pages");
  if (opts.standard) args.push("--standard", opts.standard);
  if (opts.lang) args.push("--lang", opts.lang);
  const audit = spawnSync(process.execPath, [engine, "audit", ".ultra11y/pages", "--json"], { encoding: "utf8", maxBuffer: 192 * 1024 * 1024 });
  if (audit.error || !audit.stdout) return void 0;
  const res = spawnSync(process.execPath, args, { input: audit.stdout, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.error || res.status !== 0) return void 0;
  return res.stdout.trim() || void 0;
}

// src/integrations/playwright.ts
var LINKS_SCRIPT = `(() => Array.from(document.querySelectorAll("a[href]"), (a) => ({
  href: a.href,
  download: a.hasAttribute("download"),
  type: a.getAttribute("type") || "",
  text: (a.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 500),
  ariaLabel: a.getAttribute("aria-label") || "",
  title: a.getAttribute("title") || "",
})))()`;
var storedDocuments = /* @__PURE__ */ new Map();
function requestFetcher(request) {
  return async (url) => {
    const res = await request.get(url, { timeout: DOCUMENT_TIMEOUT_MS, maxRedirects: 0, failOnStatusCode: false });
    const headers = res.headers();
    return {
      status: res.status(),
      header: (name) => headers[name.toLowerCase()],
      discard: async () => {
        await res.dispose?.();
      },
      // The request context buffers the whole body; the declared length is checked first, and a
      // body over the bound is still never kept.
      body: async (maxBytes) => {
        const bytes = await res.body();
        await res.dispose?.();
        return bytes.length > maxBytes ? void 0 : bytes;
      }
    };
  };
}
async function downloadPageDocuments(page, pageId, opts = {}) {
  const request = page.context?.()?.request;
  if (!request) return [];
  const root = opts.root ?? process.cwd();
  const max = opts.maxPdf ?? DOCUMENT_MAX_COUNT;
  let pageUrl;
  try {
    pageUrl = new URL(page.url());
  } catch {
    return [];
  }
  if (pageUrl.protocol !== "http:" && pageUrl.protocol !== "https:") return [];
  const links = await page.evaluate(LINKS_SCRIPT) ?? [];
  const candidates = [...new Set(links.map((l) => documentCandidate(l, pageUrl)).filter((u) => !!u))].sort();
  const files = [];
  const inRoot = (url) => `${root}
${url}`;
  let attempts = 0;
  for (const url of candidates) {
    const known = storedDocuments.get(inRoot(url));
    if (known && existsSync3(known)) {
      recordDocumentPages(known, url, [pageId]);
      files.push(known);
      continue;
    }
    const held = [...storedDocuments.keys()].filter((k) => k.startsWith(`${root}
`)).length;
    if (held >= max || attempts >= max) {
      console.warn(`ultra11y: document not downloaded \u2014 ${url}: document cap reached (${max}).`);
      continue;
    }
    attempts++;
    try {
      const r = await fetchDocument(url, requestFetcher(request), { maxBytes: DOCUMENT_MAX_BYTES });
      if ("reason" in r) {
        console.warn(`ultra11y: document not downloaded \u2014 ${url}: ${r.reason}.`);
        continue;
      }
      const file = storeDocument(root, url, r.bytes, [pageId]);
      storedDocuments.set(inRoot(url), file);
      files.push(file);
    } catch (e) {
      console.warn(`ultra11y: document not downloaded \u2014 ${url}: failed: ${e instanceof Error ? e.message : String(e)}.`);
    }
  }
  return files;
}
function probeOptions(p) {
  if (p === true || p === void 0) return fromConfig();
  if (p === false) return {};
  if (Array.isArray(p)) return { only: p, ...fromConfig() };
  const { only, ...limits } = p;
  return { ...only ? { only } : {}, limits };
}
function fromConfig() {
  try {
    const cfg = JSON.parse(readFileSync3(join3(process.cwd(), ".ultra11yrc.json"), "utf8"));
    if (!cfg.probes) return {};
    const { only, ...limits } = cfg.probes;
    return { ...only ? { only } : {}, limits };
  } catch {
    return {};
  }
}
var notedAxe = /* @__PURE__ */ new Set();
function resolveIntegrationAxe(cwd = process.cwd(), lang) {
  const engine = resolveAxeEngine({ cwd, ...lang ? { lang } : {} });
  if (engine.note && !notedAxe.has(engine.sourcePath)) {
    notedAxe.add(engine.sourcePath);
    console.warn(engine.note);
  }
  return engine;
}
async function runAxePass(page, mode, lang) {
  if (mode === false) return void 0;
  const demanded = mode === true;
  let engine;
  try {
    engine = resolveIntegrationAxe(process.cwd(), lang);
  } catch (e) {
    if (demanded) {
      console.warn(
        `ultra11y: axe was requested but could not be resolved \u2014 ${e instanceof Error ? e.message : String(e)} Install ultra11y with its dependencies, or set \`axe: false\`. The criteria axe decides stay to assess.`
      );
    }
    return void 0;
  }
  try {
    const res = await runAxe(engine, page, "playwright");
    return { ran: true, violations: res.violations, engine: res.engine, ...res.contrast ? { contrast: res.contrast } : {} };
  } catch (e) {
    console.warn(
      `ultra11y: the axe pass failed on this page \u2014 ${e instanceof Error ? e.message : String(e)}. The snapshot was still recorded; the criteria axe decides stay to assess.`
    );
    return void 0;
  }
}
async function fullPageShot(page, collected) {
  const vp = collected.viewport;
  const height = Math.min(collected.docHeight ?? 0, FULL_SCREENSHOT_MAX_HEIGHT);
  if (!vp?.width || !vp.height || height <= vp.height) return void 0;
  try {
    return (await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: vp.width, height } })).toString("base64");
  } catch {
    return void 0;
  }
}
async function checkA11y(page, opts = {}) {
  const settled = await waitForLoaded(page, opts.loadingTimeoutMs ?? LOADING_TIMEOUT_MS);
  const collected = await page.evaluate(COLLECT_SNAPSHOT);
  if (collected.loading?.length) {
    console.warn(
      `ultra11y: capture en \xE9tat de chargement \u2014 "${opts.as ?? opts.name ?? collected.url ?? page.url()}" still showed ${collected.loading.join(", ")} after ${settled.waitedMs} ms. Recorded and marked: its findings count, its silence does not. Wait for the content in the test, or raise \`loadingTimeoutMs\`.`
    );
  }
  let shot;
  let fullShot;
  if (opts.screenshot !== false) {
    try {
      shot = (await page.screenshot({ fullPage: false })).toString("base64");
    } catch {
    }
    fullShot = await fullPageShot(page, collected);
  }
  const url = collected.url || page.url();
  if (opts.expectPath && !stayedOnPage(opts.expectPath, url)) {
    throw new Error(
      `ultra11y: ${opts.expectPath} landed on ${url} \u2014 not recording it as "${opts.as ?? opts.name ?? "this page"}". The state that opens this route is not the one the test built; seed it first, or drop the page from the sample.`
    );
  }
  const behaviour = opts.behaviour === false ? void 0 : await startBehaviour(page);
  await behaviour?.idle(typeof opts.behaviour === "object" && opts.behaviour.windowMs !== void 0 ? opts.behaviour.windowMs : BEHAVIOUR_WINDOW_MS);
  let probes;
  let unrestored;
  if (opts.probes || opts.liveRegion) {
    try {
      ({ unrestored, ...probes } = await runLiveProbes(page, {
        ...probeOptions(opts.probes),
        ...opts.probes ? {} : { only: ["4.1.3"] },
        ...opts.liveRegion ? { liveRegion: opts.liveRegion } : {}
      }));
      if (unrestored) console.warn(`ultra11y: ${unrestored}. Open it again before your next assertion. axe did not run on it.`);
    } catch (e) {
      console.warn(
        `ultra11y: the live probes failed on this page \u2014 ${e instanceof Error ? e.message : String(e)}. The snapshot was still recorded; the criteria they decide stay to assess.`
      );
    }
  }
  const scripts = behaviour ? await behaviour.finish() : void 0;
  if (scripts) collected.scripts = scripts;
  const axeLang = opts.lang ?? (/^en\b/i.test(String(collected.lang ?? "")) ? "en" : "fr");
  const axe = unrestored ? void 0 : await runAxePass(page, opts.axe ?? "auto", axeLang);
  const payload = buildPayload(collected, url, "playwright", opts, shot, probes, axe, fullShot);
  const result = auditSnapshot(payload);
  if (opts.pdf !== false) {
    try {
      await downloadPageDocuments(page, result.scope?.pagesAudited?.[0] ?? String(payload.meta.id), {
        ...opts.maxPdf !== void 0 ? { maxPdf: opts.maxPdf } : {}
      });
    } catch (e) {
      console.warn(`ultra11y: the document download failed on this page \u2014 ${e instanceof Error ? e.message : String(e)}. The snapshot was still recorded.`);
    }
  }
  if (opts.report) writePagesReport(reportOpts(opts.report, opts.lang));
  gate(result, String(payload.meta.name), opts.failOn, opts.lang, localizedMessage);
  return unrestored ? { ...result, unrestored } : result;
}
var test = (() => {
  const load = (from) => createRequire3(from)("@playwright/test");
  for (const from of [`${process.cwd()}/package.json`, import.meta.url]) {
    try {
      const base = load(from).test;
      if (!base?.extend) continue;
      return base.extend({
        // `any` for the same reason.
        ultra11y: async ({ page }, use) => {
          await use((opts) => checkA11y(page, opts));
        }
      });
    } catch {
    }
  }
  return void 0;
})();
function samplePagesFor(opts = {}) {
  const cwd = opts.cwd ?? process.cwd();
  let declared;
  try {
    const raw = readFileSync3(join3(cwd, ".ultra11yrc.json"), "utf8");
    declared = JSON.parse(raw).sample?.pages ?? [];
  } catch {
    throw new Error(`ultra11y: no readable .ultra11yrc.json in ${cwd} \u2014 sweepSample reads the page sample from it.`);
  }
  return declared.filter((p) => opts.only?.(p) ?? true);
}
function sweepTarget(url) {
  try {
    return new URL(url).pathname || url;
  } catch {
    return url;
  }
}
function sweepCheckOptions(check) {
  return { failOn: false, probes: true, ...check };
}
function sweepSample(opts = {}) {
  const pages = samplePagesFor(opts);
  const t = test;
  if (!t) throw new Error("ultra11y: @playwright/test could not be resolved \u2014 sweepSample needs it.");
  if (!pages.length) return;
  for (const p of pages) {
    const target = sweepTarget(p.url);
    t(`a11y \u2014 ${p.name}`, async ({ page }) => {
      const response = await page.goto(target);
      if (opts.settle) await opts.settle(page);
      const landed = page.url();
      t.skip(!stayedOnPage(target, landed), `${target} landed on ${landed} \u2014 the current state does not open this screen; nothing to record as "${p.name}"`);
      const status = response?.status();
      t.skip(
        status !== void 0 && status >= 400,
        `${target} answered HTTP ${status} \u2014 an error page at the requested address; nothing to record as "${p.name}"`
      );
      await checkA11y(page, {
        ...sweepCheckOptions(opts.check),
        as: p.id,
        name: p.name,
        ...p.auth !== void 0 ? { auth: p.auth } : {},
        ...p.notes ? { notes: p.notes } : {},
        ...p.sources ? { sources: p.sources } : {},
        expectPath: target
      });
    });
  }
}
export {
  checkA11y,
  downloadPageDocuments,
  resolveIntegrationAxe,
  samplePagesFor,
  sweepCheckOptions,
  sweepSample,
  sweepTarget,
  test
};
