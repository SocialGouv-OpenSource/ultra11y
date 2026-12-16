// `journey run` — replay the journeys the agent wrote (src/journey.ts) in a real browser.
//
// The same instruments as `scan`, on states `scan` can never reach: the local Playwright and
// its Chromium (src/scan-local.ts), ultra11y's pinned axe-core (src/axe-engine.ts) and the live
// probes (src/probes.ts `runLiveProbes`, which measure and put everything back), run after
// every step on the page the journey built, and recorded as a page-state snapshot in
// `.ultra11y/pages/<journey>-<nn>-<slug>/` — the format every other producer writes.
//
// On top of them, what only a journey can observe, because it needs an action and a before and
// an after:
//   - the focus order Tab walks through to reach each control (keyboard mode);
//   - a control Tab never reaches (2.1.1), and a region Tab and Shift+Tab cannot leave (2.1.2);
//   - what the keyboard does with a dialog (#255): where the focus goes when it opens, what Tab and
//     Shift+Tab then go through, which key or button closes it, where the focus goes after that.
//     All of it is recorded (`dialogs`); three things are findings (2.4.3): focus left behind when
//     it opens, focus that walks out of a modal one, focus not given back when it closes. Escape
//     doing nothing is not one: no RGAA test asks for that key;
//   - where each action leaves the user (#256): the page, its title, the focus, the windows and the
//     text before and after taking the focus, typing, choosing, pressing a button (`contexts`). A
//     page, a window or a focus nobody asked for and no text announces is a finding (3.2.1, 3.2.2);
//     what RGAA 7.4.1 accepts and what stays to judge are in src/context-change.ts;
//   - an error shown after an action and tied to no field (3.3.1);
//   - what the page says after an action (#257): each text that appears, the live region around it and
//     whether that region was there before, where the focus went (`contexts[].messages`). One that
//     nothing announces is a finding (4.1.3); what RGAA 7.5 makes of the rest is in
//     src/status-messages.ts;
//   - what the form around the control says of each field once it was made to refuse an entry (#262):
//     a field left empty, a wrong format, an error of the server (`contexts[].form`). What RGAA 11.10
//     and 11.11 make of it is in src/form-errors.ts.
//
// NOTHING IS SUBMITTED unless the journey says so: the requests by which a form would write are held
// back, or answered here in the server's place.
//
// HONESTY: a step that fails — its locator matched nothing, the navigation threw or landed
// elsewhere, a timeout — stops its journey, with the reason, and every later step is recorded
// `not-run`. A control the keyboard cannot reach is a FINDING, not a failure: the step is then
// performed with the pointer so the rest of the journey is still measured, and the record says so.
// A dialog that closes while the probes run leaves them measuring another state: nothing they
// covered is then claimed. The same goes for a page that is replaced under them.
//
// Browser-context code is passed to page.evaluate as STRINGS, as in src/scan-local.ts: the
// engine's tsconfig ships no DOM lib.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type AxeEngine, runAxe } from "./axe-engine.js";
import { gateWrites, LEAVING_HOOK, type Purpose, type WriteGate } from "./held-writes.js";
import { type Journey, type JourneyStep, type JourneyTarget, notRunRecord, stepPageId, targetLabel, veil } from "./journey.js";
import { TOGGLE_ROLES, actionOf, changedSomething, imposedChange } from "./context-change.js";
import { CONSENT_MATCH, type ConsentState } from "./consent.js";
import { resolveMessage } from "./messages.js";
import { isMessage, isUnannounced } from "./status-messages.js";
import { FORM_SHAPE, type FormShape, isSearchForm } from "./forms.js";
import { farErrors, isRefused, isServiceFailure, leftNames, refusesEntry } from "./form-errors.js";
import { type BehaviourCapture, TIMER_HOOK, noDigest, ofRecordedPage, startBehaviour } from "./behaviour.js";
import { MARK_PAGE, moment, sameDocument, samePage } from "./same-page.js";
import { type LiveProbeResult, NATIVE_SEGMENT_STOPS, PRELUDE, type StressOptions, runLiveProbes } from "./probes.js";
import { pageIds } from "./page-ids.js";
import { type ProbeHit, type RunnerOutput, toDynamicResult, writeRunnerSnapshot } from "./scan.js";
import { landedOnRequestedPage, launchChromium, resolveLocalDeps } from "./scan-local.js";
import { AX_MAX_NODES, captureAxTree } from "./screen-reader.js";
import { probeMedia } from "./media.js";
import { COLLECT_SNAPSHOT, type CollectedPage, FULL_SCREENSHOT_MAX_HEIGHT, PAGES_DIR, removeSnapshot, waitForLoaded } from "./snapshot.js";
import type {
  ActionMessage,
  AxNode,
  AxeEngineInfo,
  ContextAction,
  ContextObservation,
  ContextState,
  DialogObservation,
  DialogWalk,
  DynamicFinding,
  FormObservation,
  JourneyRecord,
  JourneyStepRecord,
  Lang,
} from "./types.js";

export const JOURNEY_ENGINE = "axe-core@playwright (journey)";

// Playwright is resolved at runtime and crosses the boundary untyped (see src/scan-local.ts).
type Any = any;

const DEFAULT_TIMEOUT = 5000;
/** Most Tab presses spent reaching one control. A page with more focusables than this is not
 *  proven unreachable when the bound runs out — the step says the bound was reached instead. */
const MAX_TABS = 250;
/** Consecutive presses that leave focus on the same element before it counts as stuck. */
const STUCK_AFTER = 3;
const MAX_FOCUS_LABELS = 40;
/** How long a dialog may take to close after the key or the button meant to close it. */
const CLOSING_MS = 1000;
/** How long a script has to react to a focus taken or lost before what it did is read. */
const REACTION_MS = 100;
/** How long what an action asked the server for may take to come back, and how long the page has to
 *  stay without asking for anything before the action is over. */
const ANSWER_MS = 3000;
const QUIET_MS = 300;
/** Most messages kept of one action. */
const MAX_MESSAGES = 12;
/** How the page tells the runner which control just took the focus: a page replaced at once has no
 *  other way to say what it was. */
const FOCUS_BINDING = "__u11yFocused";

/** The in-page half: identity of elements across calls, labels, and the before/after
 *  observation of an action. Installed once per document; a full navigation drops it, which
 *  is how the Node side knows a step navigated. */
const JOURNEY_LIB = `(() => { ${PRELUDE} ${FORM_SHAPE}
  if (window.__u11yJ) return true;
  const inConsent = (() => { ${CONSENT_MATCH} return (e) => { for (const n of __climb(e, __parent)) if (match(n.id || '', classesOf(n))) return true; return false; }; })();
  const ids = new WeakMap(); const byKey = new Map(); let next = 1;
  const key = (e) => { if (!e || e.nodeType !== 1) return 0; let k = ids.get(e); if (!k) { k = next++; ids.set(e, k); byKey.set(k, e); } return k; };
  const deep = __active;
  const isBody = (a) => !a || a === document.body || a === document.documentElement;
  const squash = (t) => String(t || '').replace(/\\s+/g, ' ').trim();
  const nameOf = (e) => {
    const al = e.getAttribute('aria-label'); if (al && al.trim()) return squash(al);
    const lb = e.getAttribute('aria-labelledby');
    if (lb) { const t = lb.split(/\\s+/).map((id) => document.getElementById(id)).filter(Boolean).map(__words).join(' '); if (squash(t)) return squash(t); }
    if (e.labels && e.labels.length) return squash(Array.from(e.labels).map(__words).join(' '));
    const t = squash(e.innerText || e.textContent); if (t) return t.slice(0, 60);
    return squash(e.getAttribute('title') || e.getAttribute('placeholder') || e.getAttribute('alt') || '');
  };
  const roleOf = (e) => {
    const r = e.getAttribute('role'); if (r) return r.split(/\\s+/)[0];
    const t = e.tagName.toLowerCase();
    if (t === 'a' && e.hasAttribute('href')) return 'link';
    if (t === 'button' || t === 'summary') return 'button';
    if (t === 'select') return 'combobox';
    if (t === 'textarea') return 'textbox';
    if (t === 'input') { const ty = (e.getAttribute('type') || 'text').toLowerCase(); return ty === 'checkbox' ? 'checkbox' : ty === 'radio' ? 'radio' : (ty === 'submit' || ty === 'button' || ty === 'reset' || ty === 'image') ? 'button' : ty === 'range' ? 'slider' : 'textbox'; }
    return t;
  };
  const SEGMENTS = ${JSON.stringify(NATIVE_SEGMENT_STOPS)};
  const stopsIn = (e) => (e.tagName === 'INPUT' && SEGMENTS[(e.getAttribute('type') || '').toLowerCase()]) || 1;
  const label = (e) => { if (isBody(e)) return '<body>'; const n = nameOf(e); return roleOf(e) + (n ? ' "' + n.slice(0, 60) + '"' : ''); };
  const within = (d, e) => { for (const n of __climb(e, __held)) if (n === d) return true; return false; };
  const openDialogs = () => Array.from(document.querySelectorAll('dialog, [role=dialog], [role=alertdialog]')).filter((d) => (d.tagName !== 'DIALOG' || d.open) && __vis(d));
  const ERR = '[role=alert],[class*="error" i],[class*="erreur" i],[class*="invalid" i],[id*="error" i],[id*="erreur" i]';
  const errorCandidates = () => Array.from(document.querySelectorAll(ERR)).filter((e) => {
    if (/^(input|select|textarea|button|form|fieldset|label|option|body|html)$/i.test(e.tagName)) return false;
    if (e.querySelector('input,select,textarea,button')) return false;
    const t = squash(e.innerText || e.textContent);
    return t.length > 0 && t.length <= 300 && __vis(e);
  });
  // What can speak for a text that appears: the nearest live region around it.
  const LIVE = '[aria-live],[role=status],[role=alert],[role=log],[role=progressbar],output,progress';
  const PROGRESS = 'progress,[role=progressbar]';
  const drawn = (e) => (e.checkVisibility ? e.checkVisibility({ visibilityProperty: true }) : e.getClientRects().length > 0);
  const unheard = (e) => !!e.closest('[aria-hidden=true],[inert]') || !drawn(e);
  const regionOf = (n) => {
    const r = n.closest(LIVE);
    if (!r) return null;
    const of = { selector: __sel(r), tag: r.tagName.toLowerCase(), before: S.regions.has(r) };
    for (const [k, a] of [['role', 'role'], ['live', 'aria-live'], ['atomic', 'aria-atomic']]) if (r.getAttribute(a)) of[k] = r.getAttribute(a).trim().toLowerCase();
    if (unheard(r)) of.hidden = true;
    return of;
  };
  const REST = new Set(Array.from(document.querySelectorAll(LIVE)).slice(0, 300).filter((e) => !unheard(e)));
  const isLive = (n) => { const r = regionOf(n); return !!r && !r.hidden && r.live !== 'off'; };
  // A region may speak a text nobody sees; without one, only what is seen can be a message.
  const rendered = (e) => (e.closest(LIVE) ? drawn(e) : __vis(e));
  const says = (e) => squash(e.matches(PROGRESS) ? nameOf(e) + ' ' + (e.getAttribute('aria-valuetext') || e.getAttribute('aria-valuenow') || e.getAttribute('value') || '') : e.innerText);
  const anchor = (e) => ({ selector: __sel(e), html: __html(e), region: regionOf(e), texts: [] });
  // What the page says WHILE it changes: « loading » is gone once the results are there. Bounded, for
  // a page that never stops moving: at most 80 elements, 400 readings, 4 texts each (the first three
  // and the last).
  const sample = (recs) => {
    const at = Math.round(performance.now() - S.start);
    const done = new Set();
    for (const r of recs) {
      const meter = /^(?:aria-valuenow|aria-valuetext|value)$/.test(r.attributeName || '');
      for (const n of r.type === 'childList' ? r.addedNodes : [r.target]) {
        const e = n.nodeType === 1 ? n : n.parentElement;
        if (!e || !e.isConnected || done.has(e) || S.reads >= 400 || (meter && !e.matches(PROGRESS)) || (!S.said.has(e) && S.said.size >= 80)) continue;
        done.add(e);
        S.reads++;
        if (!rendered(e)) continue;
        const seen = S.said.get(e) || anchor(e);
        S.said.set(e, seen);
        const text = (e.textContent || '').length > 4000 ? '' : says(e);
        if (text && text !== (seen.texts[seen.texts.length - 1] || {}).text) seen.texts.splice(Math.min(seen.texts.length, 3), 1, { text: text, at: at, again: r.type === 'attributes' && S.text.includes(text) });
      }
    }
  };
  const CONTROLS = 'a[href],button,input,select,textarea,label,option';
  const LEAF = 'p,div,span,strong,em,b,output,li,td,small';
  const messages = (opened, ids, errs) => {
    const out = []; const taken = [];
    const a = deep(); const t = S.trigger;
    // The panel a disclosure or a tab shows is its content, not what the page says about it.
    const panel = !!t && (t.hasAttribute('aria-expanded') || t.getAttribute('role') === 'tab');
    const shows = t && t.getAttribute('aria-controls') ? document.getElementById(t.getAttribute('aria-controls')) : null;
    const add = (e, seen, said, unsure) => {
      if (out.length >= 40 || taken.some((x) => x.text === said.text && (x.e === e || x.e.contains(e) || e.contains(x.e)))) return;
      taken.push({ e: e, text: said.text });
      const m = { selector: seen.selector, html: seen.html, text: said.text.length > 160 ? said.text.slice(0, 159) + '…' : said.text, at: said.at };
      if (seen.region) m.region = seen.region;
      if (e.matches(PROGRESS)) m.progress = true;
      if (errs.some((x) => x === e || x.contains(e) || e.contains(x))) m.error = true;
      const f = fieldOf(e, ids); if (f) m.field = label(f);
      if (a !== S.was && !isBody(a) && within(e, a)) m.focused = true;
      if (!e.isConnected || !rendered(e) || says(e) !== said.text) m.gone = true;
      if (unsure) m.unsure = true;
      out.push(m);
    };
    for (const [e, seen] of S.said) {
      if (opened.some((d) => d.contains(e)) || (t && t.contains(e)) || (panel && shows && shows.contains(e))) continue;
      const block = (!!t && e.contains(t)) || e.matches(CONTROLS) || !!e.querySelector(CONTROLS + ',h1,h2,h3,h4,h5,h6,[tabindex]');
      for (const said of seen.texts)
        if (!said.again && (seen.region || (!block && said.text.length <= 200))) add(e, seen, said, !seen.region && !!shows && shows.contains(e));
      if (seen.region || !e.isConnected || !(block || (e.textContent || '').length > 200)) continue;
      // A whole block was put in: the short texts in it, those of its links and fields left out.
      let n = 0;
      for (const leaf of Array.from(e.querySelectorAll(LEAF)).slice(0, 200)) {
        if (n >= 10) break;
        if (leaf.querySelector(LEAF) || leaf.closest(CONTROLS + ',nav') || (t && t.contains(leaf)) || !rendered(leaf)) continue;
        const text = squash(leaf.innerText);
        if (!text || text.length > 120 || S.text.includes(text)) continue;
        n++;
        add(leaf, anchor(leaf), { text: text, at: (seen.texts[0] || { at: 0 }).at }, true);
      }
    }
    // Or onto the box that holds it and little else: half of its text at least is what the action made the
    // page say. Never a form, nor the main region: the user is taken to those for what they hold.
    const box = a !== S.was && !isBody(a) && !a.matches(FORM + ',main,[role=main]') && !a.querySelector(ENTRY) ? squash(a.innerText) : '';
    const inside = taken.map((x) => !!box && x.e !== a && within(a, x.e) && box.includes(x.text));
    const said = taken.filter((x, i) => inside[i]).map((x) => x.text).sort((x, y) => y.length - x.length);
    if (said.length && squash(said.reduce((rest, t) => rest.split(t).join(' '), box)).length * 2 <= box.length) out.forEach((m, i) => { if (inside[i]) m.focused = true; });
    return out;
  };
  const referenced = () => {
    const s = new Set();
    for (const el of Array.from(document.querySelectorAll('[aria-describedby],[aria-errormessage]')))
      for (const a of ['aria-describedby', 'aria-errormessage']) for (const id of (el.getAttribute(a) || '').split(/\\s+/)) if (id) s.add(id);
    return s;
  };
  const associated = (e, ids) => {
    for (const n of __climb(e, __parent)) { if (n === document.body) break; if (n.id && ids.has(n.id)) return true; if (n.tagName === 'LABEL') return true; }
    for (const d of Array.from(e.querySelectorAll('[id]'))) if (ids.has(d.id)) return true;
    return false;
  };
  // The field a text is tied to: its label, or what names it as a description or an error.
  const fieldOf = (e, ids) => {
    for (const n of __climb(e, __parent)) {
      if (n === document.body) break;
      if (n.tagName === 'LABEL') return n.control;
      if (n.id && ids.has(n.id)) return Array.from(document.querySelectorAll('[aria-describedby],[aria-errormessage]')).find((f) => ((f.getAttribute('aria-describedby') || '') + ' ' + (f.getAttribute('aria-errormessage') || '')).split(/\\s+/).includes(n.id)) || null;
    }
    return null;
  };
  const fieldNear = (e) => {
    for (let n = e.parentElement, i = 0; n && i < 3 && n !== document.body; n = n.parentElement, i++) {
      const f = n.querySelector('input:not([type=hidden]):not([type=submit]):not([type=button]),select,textarea'); if (f) return f;
    }
    return document.querySelector('[aria-invalid="true"]');
  };
  // A dialog as a record names it, read while it is open: once closed it is no longer modal, and
  // a framework may have removed it.
  const known = new WeakMap();
  const describe = (d) => {
    known.set(d, { key: key(d), selector: __sel(d), html: __html(d), name: label(d), modal: __modal(d) !== d ? 'no' : d.tagName === 'DIALOG' && d.matches(':modal') ? 'native' : 'aria' });
    return known.get(d);
  };
  // Reached with the arrow keys once Tab is on the component: not a control Tab has to stop on.
  const COMPOSITE = 'input[type=radio],[role=radio],[role=tab],[role=option],[role^=menuitem]';
  const picked = (e) => (e.matches('input') ? e.checked : e.getAttribute('aria-checked') === 'true');
  const FIELD = 'input,select,textarea,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=searchbox],[role=combobox],[role=listbox],[role=spinbutton],[role=slider],[role=checkbox],[role=radio],[role=switch],[role=option]';
  const COMMAND = 'a[href],area[href],button,summary,input[type=submit],input[type=button],input[type=image],input[type=reset]';
  // A sentence that says the page is about to change, in French or in English.
  const WARNS = /automati|recharg|rafra[iî]ch|redirig|nouvelle (?:page|fen[êe]tre)|nouvel onglet|autre page|s['’]ouvr|passe(?:ra)? (?:au|à)|met(?:tra)? à jour|(?:sera|seront|est|sont) mise?s? à jour|d[èe]s (?:que|votre|le |la )|reload|refresh|redirect|(?:new|another) (?:page|window|tab)|will (?:open|load|submit|move|take|update)|as soon as|moves? to the next/i;
  // What warns the user about a control, read while it is still there: its label, its description,
  // its title, its legend, then the texts of the form or group it belongs to.
  const warning = (e) => {
    if (!e.matches(FIELD) || e.matches(COMMAND)) return '';
    const own = (e.getAttribute('aria-describedby') || '').split(/\\s+/).map((id) => id && document.getElementById(id)).concat(Array.from(e.labels || []));
    const box = e.closest('form,fieldset,[role=search],[role=form],[role=group],dialog,[role=dialog]') || (e.parentElement && e.parentElement.parentElement);
    const near = box && box !== document.documentElement ? Array.from(box.querySelectorAll('p,span,small,strong,em,li,legend,label,div')).slice(0, 200).filter(__vis) : [];
    const texts = [e.getAttribute('aria-label'), e.getAttribute('title')].concat(own.concat(near).map((n) => (n && (n.textContent || '').length <= 2000 ? __words(n) : ''))).map(squash);
    return (texts.filter((t) => t.length <= 300 && WARNS.test(t)).sort((a, b) => a.length - b.length)[0] || '').slice(0, 160);
  };
  const about = (e) => {
    const on = isBody(e) ? document.body : e;
    return { selector: __sel(on), html: __html(on), name: label(e), role: isBody(e) ? '' : roleOf(on), command: on.matches(COMMAND), warning: warning(on), consent: inConsent(on) };
  };
  const here = () => ({ url: location.href, title: document.title, focus: label(deep()) });
  const shown = () => squash(document.body.innerText);
  const lines = () => (document.body.innerText || '').split(/[\\n\\t]+/).map(squash).filter(Boolean);
  // The lines that were not there before: what a tooltip says. What is about a field just left is its error.
  const revealed = () => {
    const had = new Set(S.lines);
    const other = Array.from(S.left).filter((e) => e.matches(ENTRY) && hasLeft(e)).flatMap((e) => textsOf(e, fieldsOf(formOf(e) || document.body)).map((t) => t.text));
    return Array.from(new Set(lines().filter((l) => !had.has(l) && !other.some((t) => t.includes(l))))).slice(0, 3).map((l) => l.slice(0, 120));
  };
  // One component, whatever holds the focus inside it: a list and its options, a field and what it controls.
  const oneWidget = (a, b) => {
    if (within(a, b) || within(b, a)) return true;
    const ids = ((a.getAttribute('aria-controls') || '') + ' ' + (a.getAttribute('aria-owns') || '')).split(/\\s+/).filter(Boolean);
    if (ids.some((id) => { const n = document.getElementById(id); return n && within(n, b); })) return true;
    const w = a.closest('[role=combobox],[role=listbox],[role=grid],[role=radiogroup],[role=menu],[role=menubar],[role=tablist],[role=tree],[role=toolbar]');
    return !!w && within(w, b);
  };
  // Did a script take the focus from this control to another component?
  const movedOff = (e) => { const a = deep(); return !!e && e.isConnected && __vis(e) && !isBody(a) && a !== e && !oneWidget(e, a); };
  // Where the text of the page changed: what holds every element that was touched.
  const changedIn = (recs) => {
    const hosts = (list) => list.map((r) => (r.target.nodeType === 1 ? r.target : r.target.parentElement)).filter((n) => n && n.isConnected && !(S.trigger && within(S.trigger, n)));
    const written = hosts(recs.filter((r) => r.type !== 'attributes'));
    const all = written.length ? written : hosts(recs);
    let top = all[0];
    if (top) top = Array.from(__climb(top, __parent)).find((box) => all.every((n) => box.contains(n)));
    return __sel(top || document.body);
  };
  const S = { target: null, trigger: null, dialogs: new Set(), errors: new Set(), records: [], obs: null, stack: [], saved: null, from: '<body>', text: '', was: null, entered: null, last: '', said: new Map(), reads: 0, start: 0, regions: new Set(), form: null, lines: [], formAt: '', entries: [], there: new Set(), native: null, submits: false, left: new Set(), told: new Map(), focusing: false, page: null, far: new Set(), asking: false };
  // The state before each focus handler runs, and the control that took the focus.
  const onFocus = (ev) => {
    const e = ev.composedPath()[0];
    if (!e || e.nodeType !== 1) return;
    const t = S.entered;
    if (t && t.on !== e && t.on === S.target) return;
    S.entered = { on: e, before: Object.assign(here(), { focus: S.last }) };
    S.last = label(e);
    if (window.${FOCUS_BINDING}) window.${FOCUS_BINDING}({ control: about(e), before: S.entered.before });
  };
  // A field says its value changed when the focus leaves it: what follows is its doing.
  const onChange = (ev) => {
    const e = ev.composedPath()[0];
    if (e && e.nodeType === 1 && window.${FOCUS_BINDING}) window.${FOCUS_BINDING}({ control: about(e), before: here(), changed: true });
  };
  // THE FIELDS A STEP LEAVES. Between two steps the probes go through every field as well: an error that
  // shows as a field is left is then on the page before the journey leaves it. 'told' holds what a step
  // recorded of each field, so that the first step to leave it still answers for its error.
  const onLeave = (ev) => { const e = ev.composedPath()[0]; if (e && e.nodeType === 1) S.left.add(e); };
  const hasLeft = (e) => !within(e, deep()) && Array.from(S.left).some((x) => within(e, x) || (e.type === 'radio' && __grouped(x, e)));
  const tell = (form) => {
    for (const x of form.fields) if (!x.kept) S.told.set(x.selector, refusal(x));
    if (S.asking || form.fields.some((x) => x.left)) for (const x of form.errors || []) S.far.add(x.text);
    return form;
  };
  // On the page only while the focus is being followed: the behaviour digest reads every listener.
  const follow = (on) => { for (const [type, fn] of [['focusin', onFocus], ['change', onChange]]) window[on ? 'addEventListener' : 'removeEventListener'](type, fn, true); };
  // THE FORM AROUND A CONTROL (#262). At most 30 fields, 5 forms read at rest, 3 texts per field and moment.
  const ENTRY = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),select,textarea,[role=textbox],[role=searchbox],[role=combobox],[role=listbox],[role=spinbutton],[role=checkbox],[role=switch],[role=radiogroup]';
  const FORM = 'form,[role=form]';
  const MANDATORY = /\\*|obligatoire|\\brequis|\\brequired\\b|mandatory/i;
  const formOf = (e) => {
    if (!e || isBody(e) || inConsent(e)) return null;
    const f = e.form || e.closest(FORM);
    if (f) return entriesOf(f).length ? f : null;
    if (e.matches('a[href]:not([role=button])')) return null;
    // A form that no <form> holds: the nearest block with a field.
    for (let n = e.parentElement, i = 0; n && i < 6 && n !== document.body && n.tagName !== 'MAIN'; n = n.parentElement, i++) if (n.querySelector(ENTRY)) return n;
    return null;
  };
  // The fields a form answers for: those it owns, then the components in it. A field that stands in it
  // and names another form is not one of them (src/forms.ts).
  const entriesOf = (f) => Array.from(new Set(__controls(f).concat(Array.from(f.querySelectorAll(ENTRY))))).filter((e) => e.matches(ENTRY) && (f.tagName !== 'FORM' || !e.form || e.form === f));
  const fieldsOf = (f) => {
    const groups = new Set();
    return entriesOf(f).filter((e) => {
      if (e.disabled || !(__vis(e) || (e.labels && Array.from(e.labels).some(__vis)))) return false;
      if (e.parentElement && e.parentElement.closest('[role=radiogroup],[role=combobox]')) return false;
      if (e.type !== 'radio' || !e.name) return true;
      if (groups.has(e.name)) return false;
      groups.add(e.name); return true;
    });
  };
  // Where the form around a control sends its entries, when it sends them with POST. What a button says
  // instead (formaction) is another request. In a consent banner, the banner's own form only.
  const postsTo = (e) => {
    const f = e && !isBody(e) && (e.form || e.closest('form'));
    if (!f || (f.getAttribute('method') || '').toLowerCase() !== 'post' || (inConsent(e) && !inConsent(f))) return null;
    const to = f.getAttribute('action') || '';
    try { return { to: to ? new URL(to, document.baseURI).href : location.href, stated: !!to }; } catch (_) { return null; }
  };
  const words = (n) => squash(n.innerText || n.textContent).slice(0, 200);
  const refs = (e, a) => (e.getAttribute(a) || '').split(/\\s+/).map((id) => id && document.getElementById(id)).filter(Boolean);
  // Every text about a field: what is tied to it, then what stands beside it and is tied to nothing.
  // 'unseen' asks for what stands beside it hidden as well.
  const textsOf = (e, all, unseen) => {
    const out = []; const held = [];
    const put = (n, how) => {
      if (!n || n === e || held.includes(n)) return;
      held.push(n);
      const t = words(n); if (t) out.push(Object.assign({ text: t, in: how }, __vis(n) ? {} : { hidden: true }));
    };
    for (const l of Array.from(e.labels || [])) put(l, 'label');
    for (const n of refs(e, 'aria-labelledby')) put(n, 'labelledby');
    for (const n of refs(e, 'aria-describedby')) put(n, 'description');
    for (const n of refs(e, 'aria-errormessage')) put(n, 'errormessage');
    const set = e.closest('fieldset'); const legend = set && set.querySelector('legend');
    if (legend) put(legend, 'legend');
    let box = null;
    for (let n = e.parentElement, i = 0; n && i < 4 && n !== document.body && !n.matches(FORM); n = n.parentElement, i++) {
      if (all.some((x) => x !== e && x.name !== (e.name || 0) && n.contains(x))) break;
      box = n;
    }
    if (box)
      for (const n of Array.from(box.querySelectorAll(LEAF)).slice(0, 40))
        if (!n.querySelector(LEAF) && !n.closest(CONTROLS) && !held.some((h) => h.contains(n) || n.contains(h)) && (unseen || __vis(n))) put(n, 'beside');
    return out;
  };
  const look = (e) => { const s = getComputedStyle(e); const l = e.labels && e.labels[0]; return { 'border-color': s.borderTopColor + ' ' + s.borderBottomColor, 'background-color': s.backgroundColor, color: s.color, 'box-shadow': s.boxShadow, outline: s.outlineStyle === 'none' ? 'none' : s.outlineColor, 'label color': l ? getComputedStyle(l).color : '' }; };
  // A form as it was before anything was refused in it, read the first time it is met.
  const rests = new WeakMap();
  const atRest = (f) => {
    if (!rests.has(f)) rests.set(f, { page: shown(), fields: new Map(), again: new Map() });
    const rest = rests.get(f);
    const all = fieldsOf(f);
    for (const e of all.slice(0, 30)) if (!rest.fields.has(e)) rest.fields.set(e, { name: nameOf(e) || __sel(e), texts: textsOf(e, all), hidden: textsOf(e, all, true).filter((t) => t.hidden).map((t) => t.text), look: look(e), cls: e.className, focused: deep() === e });
    for (const [e, was] of rest.fields) if (e.isConnected && !rest.again.has(__sel(e))) rest.again.set(__sel(e), was);
    return rest;
  };
  const CONSTRAINTS = ['valueMissing', 'typeMismatch', 'patternMismatch', 'tooShort', 'tooLong', 'rangeUnderflow', 'rangeOverflow', 'stepMismatch', 'badInput', 'customError'];
  const isEmpty = (e) => {
    if (e.type === 'radio') return !__group(e).some((x) => x.checked);
    if (e.type === 'checkbox') return !e.checked;
    if (e.matches('[role=checkbox],[role=switch]')) return e.getAttribute('aria-checked') !== 'true';
    if (e.matches('[role=radiogroup],[role=listbox]')) return !e.querySelector('[aria-checked=true],[aria-selected=true],:checked');
    return !squash('value' in e ? e.value : e.textContent);
  };
  const formatOf = (e) => {
    const out = [];
    const t = (e.getAttribute('type') || '').toLowerCase();
    if (/^(?:email|url|number|date|month|week|time|datetime-local)$/.test(t)) out.push('type="' + t + '"');
    for (const a of ['pattern', 'minlength', 'min', 'max']) if (e.hasAttribute(a)) out.push(a + '="' + e.getAttribute(a).slice(0, 60) + '"');
    return out.join(' ');
  };
  const brokenBy = (e) => (e.validity && !e.validity.valid && CONSTRAINTS.find((k) => e.validity[k])) || '';
  // WHAT WAS SENT, of a field the page may have drawn again since: by its node, or by the one of its form
  // that had the same name, or the same id, when there was only one and there still is. A field that
  // cannot be told so holds what the page put there, which says nothing of what was sent: null.
  const keyOf = (e) => {
    const tag = e.localName + '|' + (/^(?:radio|checkbox)$/.test(e.type) ? e.type + '=' + e.value : '') + '|';
    return e.getAttribute('name') ? tag + 'name=' + e.getAttribute('name') : e.id ? tag + 'id=' + e.id : tag + 'at=' + __sel(e);
  };
  const stateOf = (e) => ({ empty: isEmpty(e), breaks: brokenBy(e) });
  const entriesNow = (f) => fieldsOf(f).slice(0, 30).map((e) => Object.assign({ e: e, key: keyOf(e) }, stateOf(e)));
  const sentOf = (e, all) => {
    // The field being filled in is judged on what it holds now. The one an activation was made from (Enter
    // sends the form around it) is judged as the others: on what was sent.
    const sent = (x) => (x.e && x.e === S.trigger && !S.asking ? stateOf(x.e) : x);
    const own = S.entries.find((x) => x.e === e);
    if (own) return sent(own);
    // There already, and not shown: the action opened what holds it, and sent nothing of it.
    if (S.there.has(e)) return stateOf(e);
    const same = S.entries.filter((x) => x.key === keyOf(e));
    if (same.length !== 1 || all.filter((x) => keyOf(x) === same[0].key).length !== 1 || (same[0].e && same[0].e.isConnected)) return null;
    return sent(same[0]);
  };
  const refusal = (x) => JSON.stringify([x.invalid, x.said && x.said.map((t) => t.text)]);
  // A message that repeats a value says so without it: a capture keeps no entry.
  const veiled = (e, t) => { const v = e.matches('input:not([type=checkbox]):not([type=radio]),textarea') ? squash(e.value) : ''; return v.length > 2 ? t.split(v).join('…') : t; };
  // The blocks of text that were not there at rest, wherever they stand: the probes may have brought them
  // before the step, and a toast with a button to close it is no single text. At most 20 lines.
  const blocks = (rest) => {
    const fresh = (e) => { const t = String(e.innerText || ''); return t.length <= 400 && t.split(/[\\n\\t]+/).map(squash).filter(Boolean).every((l) => !rest.page.includes(l)); };
    const out = [];
    for (const line of lines().filter((l) => l.length <= 300 && !rest.page.includes(l)).slice(0, 20)) {
      if (out.some((e) => squash(e.innerText).includes(line))) continue;
      let at = document.body;
      for (let next = at; next; ) { at = next; next = Array.from(at.children).find((c) => (c.textContent || '').length && drawn(c) && squash(c.innerText).includes(line)); }
      if (at === document.body || at.closest(CONTROLS) || !__vis(at)) continue;
      for (let p = at.parentElement; p && p !== document.body && !p.matches(FORM + ',main') && !p.querySelector(ENTRY) && fresh(p); p = p.parentElement) at = p;
      out.push(at);
    }
    return out;
  };
  const formNow = (f, fresh) => {
    const rest = rests.get(f) || atRest(f);
    const all = fieldsOf(f);
    const held = [];
    const fields = all.slice(0, 30).map((e) => {
      const was = rest.fields.get(e) || rest.again.get(__sel(e)) || { name: nameOf(e) || __sel(e), texts: [], hidden: [], look: look(e), cls: e.className, focused: false };
      const out = { selector: __sel(e), name: was.name.slice(0, 80), kind: e.tagName === 'INPUT' ? (e.getAttribute('type') || 'text').toLowerCase() : e.tagName === 'SELECT' || e.tagName === 'TEXTAREA' ? e.tagName.toLowerCase() : roleOf(e) };
      const own = was.texts.filter((t) => t.in === 'label' || t.in === 'legend' || t.in === 'labelledby');
      if (e.required || e.getAttribute('aria-required') === 'true') out.required = 'attribute';
      else if (own.concat([{ text: was.name }]).some((t) => MANDATORY.test(t.text))) out.required = 'text';
      const format = formatOf(e); if (format) out.format = format;
      const told = was.texts.filter((t) => t.in !== 'label' && !t.hidden && t.text !== was.name).slice(0, 3); if (told.length) out.told = told;
      // As it was sent: a page that accepts a form may empty it.
      const sent = sentOf(e, all) || { unmatched: true };
      if (sent.unmatched) out.unmatched = true;
      if (sent.empty) out.empty = true;
      if (e.getAttribute('aria-invalid') === 'true') out.invalid = true;
      const breaks = sent.breaks || (e.validity && e.validity.customError ? 'customError' : '');
      if (breaks) out.breaks = breaks;
      if (S.native && S.native.e === e) out.native = veiled(e, S.native.text);
      if (deep() === e) out.focused = true;
      if (!S.asking && hasLeft(e)) out.left = true; // the answer to a button is about no field just left
      const said = [];
      for (const t of textsOf(e, all)) {
        held.push(t.text);
        // A text the page already held and still hides tells nobody anything: it is said once it is
        // shown, or once the field is marked invalid, when what the mark points at has to be read.
        const before = was.texts.filter((x) => x.in === t.in && (!x.hidden || (t.hidden && !out.invalid)) && t.text.includes(x.text)).sort((a, b) => b.text.length - a.text.length)[0];
        // An error written into the label is what the label did not say before.
        const text = before ? squash(t.text.replace(before.text, ' ')) : t.text;
        if (text && said.length < 3 && !said.some((x) => x.text === veiled(e, text))) said.push(Object.assign({}, t, { text: veiled(e, text) }, !S.submits && !t.hidden && (was.hidden.includes(t.text) || (S.focusing && within(e, deep()))) ? { revealed: true } : {}));
      }
      if (said.length) out.said = said;
      const tokens = String(e.className).split(/\\s+/).filter((c) => !String(was.cls).split(/\\s+/).includes(c) && /err|invalid|fail/i.test(c));
      const now = look(e);
      const changed = !was.focused === !out.focused && (breaks || (out.empty && out.required)) ? Object.keys(now).filter((k) => now[k] !== was.look[k]) : [];
      const marked = tokens.map((c) => 'class ' + c).concat(changed.slice(0, 2).map((k) => k + ' ' + was.look[k] + ' → ' + now[k]));
      if (marked.length) out.marked = marked.join(', ').slice(0, 200);
      const old = S.refused && S.refused.fields.find((x) => x.selector === out.selector);
      if (old && refusal(old) === refusal(out) && !out.native && (old.said || old.invalid || old.marked) && !(out.marked && !old.marked)) {
        if (!hasLeft(e) || S.told.get(out.selector) === refusal(out)) out.kept = true;
        // It may as well be a help that stayed: its words, or the state of the field, tell.
        else for (const t of said) if (!t.hidden) t.revealed = true;
      }
      return out;
    });
    // What was written away from the fields, and the fields whose label it holds.
    const bare = (n) => squash(n.replace(/\\*|\\((?:[^)]*)\\)|:/g, ' ')).toLowerCase();
    const errors = [];
    const left = fields.some((x) => x.left);
    for (const e of fresh) {
      const t = words(e);
      if (!t || errors.length >= 5 || rest.page.includes(t) || held.some((h) => h.includes(t) || t === h) || errors.some((x) => x.text.includes(t)) || all.some((x) => e.contains(x)) || inConsent(e)) continue;
      // Already there before the action: the error of an earlier one, unless nobody has answered for it.
      const before = S.page !== null && S.page.includes(t);
      const old = !!S.refused && (S.refused.errors || []).some((x) => x.text === t);
      if ((old || (left && before)) && (!left || S.far.has(t))) continue;
      const names = fields.filter((x) => { const n = bare(x.name); return n.length > 2 && t.toLowerCase().includes(n); }).map((x) => x.selector);
      const region = left && regionOf(e);
      if (region) region.before = region.before || REST.has(e.closest(LIVE));
      errors.push(Object.assign({ selector: __sel(e), text: t }, names.length ? { names: names } : {}, left && (e.matches(ERR) || e.closest(ERR) || e.querySelector(ERR)) ? { error: true } : {}, left && before ? { before: true } : {}, region ? { region: region } : {}));
    }
    return Object.assign({ selector: __sel(f), fields: fields }, all.length > 30 ? { more: all.length - 30 } : {}, errors.length ? { errors: errors } : {});
  };
  // What the browser itself says of the first field it refuses, when the page lets it.
  const onSubmit = () => { S.submits = true; };
  const onInvalid = (ev) => {
    const e = ev.target; const t = S.trigger;
    if (S.native || !e.form || e.form.noValidate || !t || !(t.type === 'submit' || t.type === 'image' || t.matches(ENTRY))) return;
    const said = { e: e, text: String(e.validationMessage).slice(0, 160) };
    S.native = said;
    setTimeout(() => { if (ev.defaultPrevented && S.native === said) S.native = null; }, 0);
  };
  window.__u11yJ = {
    // The control a step is about, held itself: a selector finds nothing inside a component.
    aim(e) { S.target = e; return true; },
    target() { const t = S.target; return t ? { selector: __sel(t), html: __html(t) } : null; },
    // Drawn again by the page, it is another element: what Tab reaches since says nothing of this one.
    lost() { return !S.target || !S.target.isConnected; },
    active() {
      const a = deep(); const body = isBody(a);
      const t = S.target;
      return { key: body ? 0 : key(a), label: label(a), body: body, frame: !!(a && a.tagName === 'IFRAME'), stops: body ? 1 : stopsIn(a),
        role: body ? '' : roleOf(a), onTarget: !!(t && a && !body && (__within(a, t) || __within(t, a))), modal: !!(a && !body && __modal(a)) };
    },
    // How many controls Tab can stop on, and how many more presses their own stops take.
    tabbables() { const all = __stops(document); return { count: all.length, more: all.reduce((n, e) => n + stopsIn(e) - 1, 0) }; },
    // The modal dialog that holds the focus: how many stops it has, and whether the target is one
    // of the controls Tab should have reached in there.
    modal() {
      const m = __modal(deep()); const t = S.target;
      return { stops: m ? __stops(m).length : 0, owns: !!(m && t && within(m, t) && !t.matches(COMPOSITE)) };
    },
    // The group the target belongs to, when Tab stops on one member and the arrows do the rest: is
    // the focus on a member, and is it a kind every arrow key moves through? Of radio buttons, where an
    // arrow chooses as it moves: is the target the next one, and not chosen yet?
    group() {
      const t = S.target; const a = deep();
      if (!t || !t.matches(COMPOSITE)) return null;
      const native = t.matches('input[type=radio]');
      const of = native ? null : t.closest('[role=radiogroup],[role=tablist],[role=listbox],[role=menu],[role=menubar]');
      const member = !!a && a !== t && (native ? __grouped(a, t) : !!of && of.contains(a) && a.matches(COMPOSITE));
      const radios = native ? __group(t) : of && t.matches('[role=radio]') ? Array.from(of.querySelectorAll('[role=radio]')) : [];
      const row = radios.filter((x) => !x.matches(':disabled') && drawn(x));
      return { member: member, sure: native || t.matches('[role=radio],[role=tab]'), next: member && !picked(t) && row.includes(a) && row[(row.indexOf(a) + 1) % row.length] === t };
    },
    picked() { return !!S.target && picked(S.target); },
    // The dialogs open now; and where the focus is with regard to one of them.
    dialogs() { return openDialogs().map((d) => describe(d)); },
    inDialog(k) {
      const d = byKey.get(k); const a = deep(); const body = isBody(a);
      return { open: openDialogs().includes(d), stops: __stops(d).length, key: body ? 0 : key(a), label: label(a), body: body, inside: !body && within(d, a) };
    },
    region(keys) {
      const els = keys.map((k) => byKey.get(k)).filter((e) => e && e.isConnected);
      if (!els.length) return null;
      let anc = Array.from(__climb(els[0], __parent)).find((box) => els.every((e) => box.contains(e)));
      if (!anc || anc === document.body || anc === document.documentElement) anc = els[0];
      return { selector: __sel(anc), html: __html(anc), label: els.length === 1 ? label(els[0]) : __sel(anc) };
    },
    // Open again, the way the journey did, the dialogs something closed. Never through a control that
    // sends a form or leaves the page: the journey asked for that once.
    async reopen() {
      for (const x of S.stack) {
        if (openDialogs().includes(x.dialog)) continue;
        const t = x.trigger;
        if (!t || !t.isConnected || !__vis(t) || (t.form && t.type !== 'button' && t.matches('button,input')) || (t.hasAttribute('href') && !/^#/.test(t.getAttribute('href')))) return false;
        const before = openDialogs();
        t.click();
        await new Promise((ok) => setTimeout(ok, 300));
        const now = openDialogs();
        const again = now.includes(x.dialog) ? x.dialog : now.find((d) => !before.includes(d));
        if (!again) return false;
        // A framework rebuilds its dialog: the new one goes on under the same key.
        if (again !== x.dialog) { ids.set(again, key(x.dialog)); byKey.set(key(x.dialog), again); describe(again); S.dialogs.add(again); x.dialog = again; }
      }
      return true;
    },
    save() { S.saved = deep(); return true; },
    restore() {
      const a = S.saved; S.saved = null;
      try {
        if (a && !isBody(a) && a.isConnected) a.focus({ preventScroll: true });
        else {
          // blur() alone leaves the browser's sequential-navigation starting point where the
          // probe walk ended, so the next Tab would resume from there: focus the body itself.
          const had = document.body.hasAttribute('tabindex');
          if (!had) document.body.setAttribute('tabindex', '-1');
          document.body.focus({ preventScroll: true });
          if (!had) document.body.removeAttribute('tabindex');
        }
      } catch (_) {}
      return true;
    },
    here: here,
    watch() { S.entered = null; S.page = shown(); S.lines = lines(); S.last = label(deep()); follow(true); window.addEventListener('focusout', onLeave, true); return true; },
    // What taking the focus did; null when the control of the step did not take it just now.
    entered(any) {
      const t = S.entered; follow(false); S.entered = null;
      if (!t || !(any || t.on === S.target)) return null;
      return { control: about(t.on), before: t.before, after: here(), moved: !any && movedOff(t.on), reveals: revealed() };
    },
    // Leaving a field is what makes a browser say that its value changed.
    leave() { const a = deep(); const was = { control: about(a), before: here() }; if (!isBody(a)) a.blur(); return was; },
    // 'arriving': the key about to be pressed chooses the target as it gives it the focus.
    before(arriving) {
      const t = S.target; const a = arriving ? t : deep();
      S.trigger = t || (isBody(a) ? null : a);
      S.dialogs = new Set(openDialogs());
      S.dialogs.forEach(describe);
      S.from = label(a);
      S.errors = new Set(errorCandidates());
      S.records = [];
      S.text = shown();
      if (S.page === null) S.page = S.text;
      S.lines = lines();
      S.was = a;
      S.said = new Map();
      S.reads = 0;
      S.regions = new Set(Array.from(document.querySelectorAll(LIVE)).slice(0, 300).filter((e) => !unheard(e)));
      S.start = performance.now();
      S.form = formOf(S.trigger); S.native = null;
      // A form that validates by script never sends the event: its button of submission says it as well.
      S.submits = /^(?:submit|image)$/.test((S.trigger && S.trigger.type) || '');
      S.formAt = S.form ? __sel(S.form) : '';
      if (S.form) atRest(S.form);
      S.entries = S.form ? entriesNow(S.form) : [];
      S.there = new Set(S.form ? entriesOf(S.form) : []);
      // Typing in a field does not validate it: the error already there is the one of the last attempt.
      S.refused = null; S.focusing = false;
      if (S.form) S.refused = formNow(S.form, errorCandidates());
      window.addEventListener('focusout', onLeave, true);
      window.addEventListener('invalid', onInvalid, true);
      window.addEventListener('submit', onSubmit, true);
      const was = { control: about(S.trigger), before: here(), posts: postsTo(S.trigger), form: S.form ? { at: S.formAt, page: rests.get(S.form).page, rest: Array.from(rests.get(S.form).again), entries: S.entries.map((x) => ({ key: x.key, empty: x.empty, breaks: x.breaks })), shape: __formShape(S.form) } : null };
      if (S.obs) S.obs.disconnect();
      S.seen = (m) => { for (const r of m) S.records.push(r); sample(m); };
      S.obs = new MutationObserver((m) => S.seen(m));
      S.obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'open', 'class', 'style', 'value', 'aria-valuenow', 'aria-valuetext'] });
      return was;
    },
    // The form in the page a server sent back, with what it was when it was sent.
    landed(sent) {
      const f = document.querySelector(sent.at); if (!f || !entriesOf(f).length) return null;
      rests.set(f, { page: sent.page, fields: new Map(), again: new Map(sent.rest) });
      S.trigger = null; S.native = null; S.refused = null; S.submits = S.asking = true;
      S.entries = sent.entries; S.there = new Set();
      return tell(formNow(f, errorCandidates()));
    },
    // 'focusing': the step asked for nothing but to move the focus. 'asking': it activated a control, whose
    // answer is no error of a field just left.
    after(focusing, asking) {
      const out = { dialogs: [], errors: [], messages: [], context: null, form: null };
      if (S.obs) { S.seen(S.obs.takeRecords()); S.obs.disconnect(); S.obs = null; }
      const recs = S.records.splice(0);
      const a = deep();
      const now = openDialogs();
      out.context = { after: here(), moved: a !== S.was && movedOff(S.trigger) && S.trigger.matches(FIELD), content: shown() === S.text ? '' : changedIn(recs) };
      const saw = (d, event, more) => out.dialogs.push(Object.assign({}, event === 'closed' ? known.get(d) : describe(d), { event: event, from: S.from, focus: label(a) }, more));
      const opened = now.filter((x) => !S.dialogs.has(x)).slice(0, 3);
      for (const d of opened) {
        S.stack.push({ dialog: d, trigger: S.trigger });
        saw(d, 'opened', { kept: within(d, a) });
      }
      for (const d of Array.from(S.dialogs)) {
        if (now.includes(d)) {
          saw(d, 'open', { kept: within(d, a), own: !!S.trigger && within(d, S.trigger) });
          continue;
        }
        const i = S.stack.findIndex((x) => x.dialog === d);
        const tr = i < 0 ? null : S.stack.splice(i, 1)[0].trigger;
        // What opened it is gone, or the next dialog has the focus already: no return to expect.
        if (!tr || !tr.isConnected || !__vis(tr) || opened.some((x) => within(x, a))) { saw(d, 'closed', {}); continue; }
        const back = a === tr || (!isBody(a) && (within(tr, a) || within(a, tr)));
        saw(d, 'closed', { kept: back, trigger: { selector: __sel(tr), html: __html(tr), label: label(tr) } });
      }
      const ids = referenced();
      const errsNow = errorCandidates();
      const fresh = errsNow.filter((e) => !S.errors.has(e) && !errsNow.some((o) => o !== e && e.contains(o)));
      for (const e of fresh.slice(0, 10)) {
        if (associated(e, ids) || isLive(e)) continue;
        const f = fieldNear(e);
        out.errors.push({ selector: __sel(e), html: __html(e), text: squash(e.innerText || e.textContent), field: f ? label(f) : '' });
      }
      out.messages = messages(opened, ids, errsNow);
      out.reveals = revealed();
      window.removeEventListener('focusout', onLeave, true);
      S.focusing = focusing; S.asking = asking;
      if (!focusing && S.trigger && !S.trigger.matches(ENTRY)) S.refused = null;
      window.removeEventListener('invalid', onInvalid, true);
      window.removeEventListener('submit', onSubmit, true);
      // A framework may have drawn the form again: it is the one at the same place.
      if (S.form && !S.form.isConnected) { const n = S.formAt ? document.querySelector(S.formAt) : null; if (n && entriesOf(n).length) rests.set(n, rests.get(S.form)); S.form = n && rests.has(n) ? n : null; }
      if (S.form) out.form = tell(formNow(S.form, (!asking && Array.from(S.left).some((e) => e.matches(ENTRY) && hasLeft(e)) ? blocks(rests.get(S.form)) : []).concat(errsNow, Array.from(S.said.keys()).filter((e) => e.isConnected && rendered(e) && !e.querySelector(CONTROLS)))));
      S.left = new Set(); S.page = null;
      S.dialogs = new Set(now);
      return out;
    },
  };
  for (const f of Array.from(document.querySelectorAll(FORM)).slice(0, 5)) atRest(f);
  return true;
})()`;

const HAS_LIB = "!!window.__u11yJ";
/** The DOM, and the identity of its page in the same evaluation (src/same-page.ts). */
const COLLECT_MARKED = `(() => { const page = ${COLLECT_SNAPSHOT}; ${MARK_PAGE}; return page; })()`;
/** The page a step begins on, and the one it has left once its action was read (src/same-page.ts): what was
 *  observed then is about that page, and the one recorded may be another. */
const LEFT = moment("left");
const ACTED = moment("acted");
const STAYED = `[${LEFT.same}, ${ACTED.same}]`;
/** What a user does next may lead there as well: the steps go on from it. */
const MOVED_ON = "the page went on to another one once the control was left: what is on screen since is not the state recorded";
const REPLACED = "another page replaced the one recorded while it was being measured";
/** What a target resolves to: its nearest focusable or interactive ancestor (itself included). */
export const CONTROL_SELECTOR =
  'a[href],area[href],button,input,select,textarea,summary,[tabindex]:not([tabindex^="-"]),[contenteditable=""],[contenteditable="true"],' +
  "[role=button],[role=link],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=tab],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox]";
/** Every `data-u11y-*` attribute a probe or the replay left on the page, removed before the
 *  next snapshot is collected: the recorded DOM must be the application's, not our tagging. */
const STRIP_TAGS = `(() => {
  for (const e of Array.from(document.querySelectorAll('*'))) {
    for (const a of Array.from(e.attributes)) if (a.name.indexOf('data-u11y-') === 0) e.removeAttribute(a.name);
  }
  return true;
})()`;

/** Every browser-side string this module evaluates, for the syntax gate (tests/journey.test.ts). */
export function journeySources(): Record<string, string> {
  return { JOURNEY_LIB, HAS_LIB, STRIP_TAGS, COLLECT_MARKED, LEAVING_HOOK, LEFT: LEFT.mark, ACTED: ACTED.mark, STAYED };
}

interface Active {
  key: number;
  label: string;
  body: boolean;
  frame: boolean;
  /** How many presses in a row may leave the focus here (NATIVE_SEGMENT_STOPS, src/probes.ts). */
  stops: number;
  role: string;
  onTarget: boolean;
  modal: boolean;
}

/** A Playwright locator for a journey target. Accessible locators first (role, label, text). */
export function locatorFor(page: Any, t: JourneyTarget): Any {
  if ("role" in t) return page.getByRole(t.role, { ...(t.name ? { name: t.name } : {}), ...(t.exact ? { exact: true } : {}) });
  if ("label" in t) return page.getByLabel(t.label, t.exact ? { exact: true } : {});
  if ("text" in t) return page.getByText(t.text, t.exact ? { exact: true } : {});
  return page.locator(t.css);
}

const firstLine = (e: unknown): string =>
  String((e as Error)?.message ?? e)
    .split("\n")[0]!
    .slice(0, 200);

/** Resolve a step's target to exactly one element, or say why not. */
async function resolveTarget(page: Any, step: JourneyStep, timeout: number): Promise<{ loc: Any } | { reason: string }> {
  const loc = locatorFor(page, step.target!);
  try {
    await loc.first().waitFor({ state: "visible", timeout });
  } catch {
    const n = await loc.count().catch(() => 0);
    return {
      reason: n
        ? `${targetLabel(step.target)} matched ${n} element(s), none visible within ${timeout} ms`
        : `no element matches ${targetLabel(step.target)} within ${timeout} ms (locator not found)`,
    };
  }
  const n = await loc.count().catch(() => 1);
  if (n > 1) return { reason: `${targetLabel(step.target)} matched ${n} elements — make the target exact ("exact": true) or narrower` };
  return { loc: loc.first() };
}

interface Walk {
  reached: boolean;
  seq: Active[];
  stuck: boolean;
  /** Index in `seq` where focus came back to an element already visited: a whole loop. */
  cycleFrom: number;
  exhausted: boolean;
}

const active = async (page: Any): Promise<Active> => (await page.evaluate("window.__u11yJ.active()")) as Active;

/** Press `key` until focus lands on the target, comes back where it has already been,
 *  stays put, or the bound runs out. `leave`: stop as soon as focus is outside these keys.
 *  `total`: how many controls there are to stop on. Come back before it has been to all of them, the walk
 *  goes on for a whole lap: a page may send Tab back once. What that lap adds nothing to is left out. */
async function walk(page: Any, key: "Tab" | "Shift+Tab", max: number, leave?: Set<number>, total = 0): Promise<Walk & { left: boolean }> {
  const start = await active(page);
  const seq: Active[] = [];
  const seen = new Map<number, number>();
  if (!start.body) seen.set(start.key, -1);
  let prev = start.key;
  let same = 0;
  let back: { at: number; from: number; laps: number } | undefined;
  const round = (whole = false) => ({
    reached: false,
    seq: whole ? seq : seq.slice(0, back!.at),
    stuck: false,
    cycleFrom: back!.from,
    exhausted: false,
    left: false,
  });
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(key);
    const a = await active(page);
    seq.push(a);
    if (leave && (a.body || !leave.has(a.key))) return { reached: a.onTarget, seq, stuck: false, cycleFrom: -1, exhausted: false, left: true };
    if (!leave && a.onTarget) return { reached: true, seq, stuck: false, cycleFrom: -1, exhausted: false, left: false };
    // An iframe holds focus while Tab walks its own document: not a trap of the page.
    if (!a.body && !a.frame && a.key === prev) {
      same++;
      // A date field holds several stops of its own: going through them is neither a loop nor a trap.
      if (same < a.stops) continue;
      if (same >= STUCK_AFTER - 1) return { reached: false, seq, stuck: true, cycleFrom: Math.max(0, seq.length - 1), exhausted: false, left: false };
    } else same = 0;
    prev = a.key;
    if (!a.body && !a.frame) {
      const at = seen.get(a.key);
      if (at === undefined) {
        back = undefined;
        seen.set(a.key, i);
      } else {
        back ??= { at: i + 1, from: at + 1, laps: 0 };
        // Out of the page and in again: that is the whole tab order.
        if (seq.slice(back.from).some((x) => x.body)) return round(true);
        if (seen.size >= total || ++back.laps > seen.size) return round();
      }
    }
  }
  if (back) return round();
  return { reached: false, seq, stuck: false, cycleFrom: -1, exhausted: true, left: false };
}

type KeyboardOutcome =
  | { kind: "focus"; focus: string[]; chosen?: true }
  | { kind: "unreachable"; focus: string[]; tabs: number }
  | { kind: "trap"; focus: string[]; region: { selector: string; html: string; label: string }; count: number; total: number }
  | { kind: "confined" | "bound" | "group" | "lost"; focus: string[] };

/** Tab stops once on a group of radio buttons, of tabs, of menu items; the arrow keys go through the
 *  rest (#260). Undefined when Tab never stops on the target's group: there is nothing to enter.
 *
 *  AN ARROW CHOOSES THE RADIO BUTTON IT GOES TO, so the last one may do all that the step asks: `choosing`
 *  is called right before it, for what comes of it to be observed. The options crossed on the way are
 *  chosen for a moment as well; what they set off is no answer to the step, and `choosing` lets it end. */
async function reachInGroup(
  page: Any,
  round: number,
  choosing?: (crossed: boolean) => Promise<void>,
): Promise<{ kind: "focus" | "unreachable" | "group"; seq: Active[]; chosen?: true } | undefined> {
  type Group = { member: boolean; sure: boolean; next: boolean } | null;
  const at = async (): Promise<Group> => (await page.evaluate("window.__u11yJ.group()")) as Group;
  const seq: Active[] = [];
  let here = await at();
  if (!here) return undefined;
  for (let i = 0; here && !here.member && i <= round; i++) {
    await page.keyboard.press("Tab");
    here = await at();
  }
  if (!here?.member) return undefined;
  for (const key of ["ArrowDown", "ArrowRight"]) {
    const seen = new Set<number>([(await active(page)).key]);
    for (let i = 0; i < MAX_TABS; i++) {
      const last = !!choosing && !!(await at())?.next;
      if (last) await choosing(seq.length > 0);
      await page.keyboard.press(key);
      const a = await active(page);
      seq.push(a);
      if (a.onTarget) return { kind: "focus", seq, ...(last && (await page.evaluate("window.__u11yJ.picked()")) === true ? { chosen: true as const } : {}) };
      if (a.body || seen.has(a.key)) break;
      seen.add(a.key);
    }
  }
  // A menu or a list may move its own selection without moving the focus: nothing to accuse there.
  return { kind: here.sure ? "unreachable" : "group", seq };
}

/** Move focus onto the target with the keyboard alone, the way a user would. */
async function reachByKeyboard(page: Any, choosing?: (crossed: boolean) => Promise<void>): Promise<KeyboardOutcome> {
  const k = await tabToTarget(page, choosing);
  return k.kind === "unreachable" && (await page.evaluate("window.__u11yJ.lost()")) === true ? { kind: "lost", focus: k.focus } : k;
}

async function tabToTarget(page: Any, choosing?: (crossed: boolean) => Promise<void>): Promise<KeyboardOutcome> {
  const start = await active(page);
  const labels = (seq: Active[]): string[] => {
    const out: string[] = [];
    for (const a of seq) if (out[out.length - 1] !== a.label) out.push(a.label);
    return out.slice(0, MAX_FOCUS_LABELS);
  };
  if (start.onTarget) return { kind: "focus", focus: [] };
  const { count: total, more } = (await page.evaluate("window.__u11yJ.tabbables()")) as { count: number; more: number };
  const max = Math.min(MAX_TABS, total * 2 + 10 + more);
  const fwd = await walk(page, "Tab", max, undefined, total);
  if (fwd.reached) return { kind: "focus", focus: labels(fwd.seq) };
  if (fwd.exhausted) return { kind: "bound", focus: labels(fwd.seq) };
  const arrows = await reachInGroup(page, fwd.seq.length, choosing);
  if (arrows) return { ...arrows, focus: labels([...fwd.seq, ...arrows.seq]), tabs: fwd.seq.length };
  const loop = fwd.seq.slice(fwd.cycleFrom);
  const loopKeys = new Set(loop.filter((a) => !a.body).map((a) => a.key));
  // A loop that passed through the page itself (focus left the document) or covered every
  // focusable is the whole tab order: the target simply is not in it.
  const confined = !loop.some((a) => a.body) && loopKeys.size < total;
  if (confined) {
    // Focus held inside an open modal dialog is the dialog doing its job, not a trap. Two things
    // are still defects in there: one control that keeps Tab for itself while the dialog has
    // others, and a control of the dialog that Tab goes round without ever reaching.
    const modal = loop.every((a) => a.modal) ? ((await page.evaluate("window.__u11yJ.modal()")) as { stops: number; owns: boolean }) : undefined;
    const inside = (): KeyboardOutcome =>
      modal?.owns ? { kind: "unreachable", focus: labels(fwd.seq), tabs: fwd.seq.length } : { kind: "confined", focus: labels(fwd.seq) };
    if (modal && (loopKeys.size > 1 || modal.stops < 2)) return inside();
    const back = await walk(page, "Shift+Tab", loopKeys.size + STUCK_AFTER + 2 + more, loopKeys);
    if (!back.left) {
      const region = ((await page.evaluate(`window.__u11yJ.region(${JSON.stringify([...loopKeys])})`).catch(() => null)) as {
        selector: string;
        html: string;
        label: string;
      } | null) ?? { selector: "—", html: "", label: "—" };
      return { kind: "trap", focus: labels(fwd.seq), region, count: loopKeys.size, total };
    }
    if (back.reached) return { kind: "focus", focus: labels([...fwd.seq, ...back.seq]) };
    // Out of the loop backwards: keep going that way, the target may sit before it.
    const rest = await walk(page, "Shift+Tab", max);
    if (rest.reached) return { kind: "focus", focus: labels([...fwd.seq, ...back.seq, ...rest.seq]) };
    if (rest.exhausted) return { kind: "bound", focus: labels([...fwd.seq, ...back.seq, ...rest.seq]) };
    if (modal) return inside();
    return { kind: "unreachable", focus: labels([...fwd.seq, ...back.seq, ...rest.seq]), tabs: fwd.seq.length + back.seq.length + rest.seq.length };
  }
  return { kind: "unreachable", focus: labels(fwd.seq), tabs: fwd.seq.length };
}

/** A dialog as the page half describes it at one step (`after()` in JOURNEY_LIB). */
interface SeenDialog extends Pick<DialogObservation, "selector" | "name" | "modal" | "event" | "from" | "focus" | "kept"> {
  key: number;
  html: string;
  trigger?: { selector: string; html: string; label: string };
  /** `open` only: the control acted on is one of the dialog's. */
  own?: boolean;
}

/** What Tab, then Shift+Tab, go through from where the focus is in a dialog that has just opened.
 *  Each way goes on until it comes back to a stop it knows, or leaves the dialog for the page
 *  behind it. `<body>` is the browser's own interface: a native dialog lets Tab go there. */
async function walkDialog(page: Any, dialog: number): Promise<DialogWalk> {
  type Where = { open: boolean; stops: number; key: number; label: string; body: boolean; inside: boolean };
  const where = async (): Promise<Where> => (await page.evaluate(`window.__u11yJ.inDialog(${dialog})`)) as Where;
  const out: DialogWalk = { forward: [], backward: [] };
  for (const [key, stops] of [
    ["Tab", out.forward],
    ["Shift+Tab", out.backward],
  ] as const) {
    await page.evaluate("window.__u11yJ.save()");
    let at = await where();
    const seen = new Set<number>(at.body ? [] : [at.key]);
    // A date field holds up to seven stops of its own (NATIVE_SEGMENT_STOPS, src/probes.ts).
    const max = Math.min(MAX_TABS, at.stops * 2 + 10);
    let round = false;
    // Kept across <body>: out through the browser's interface, then onto the page, is out as well.
    let inside = at.inside;
    for (let i = 0; i < max && !round; i++) {
      const before = at;
      await page.keyboard.press(key);
      at = await where();
      if (!at.open) return { ...out, why: `the dialog closed while ${key} went through it` };
      if (stops.at(-1) !== at.label && stops.length < MAX_FOCUS_LABELS) stops.push(at.label);
      if (i === 0 && key === "Tab" && !inside && at.inside) out.enters = true;
      if (inside && !at.inside && !at.body) {
        out.left ??= { key, to: at.label };
        round = true;
      } else if (at.body) round = before.body;
      else if (at.key !== before.key) {
        round = seen.has(at.key);
        seen.add(at.key);
      }
      inside ||= at.inside;
    }
    // Focus that never moved has gone round too, when there is nowhere else to go or something holds
    // it: the second is the keyboard-trap probe's to report.
    if (!round && seen.size > 1) out.why ??= `${key} did not come back to where it started within ${max} presses`;
    await page.evaluate("window.__u11yJ.restore()");
  }
  return out;
}

/** A control as the page half describes it (`about()` in JOURNEY_LIB). */
interface Control {
  selector: string;
  html: string;
  name: string;
  role: string;
  command: boolean;
  warning: string;
  /** It belongs to a consent manager. */
  consent?: boolean;
}

/** What leaves the document under the replay: the pages it asks for and the windows it opens, with
 *  the control that had just taken the focus, or changed its value as it lost it, when one was. */
interface Leaving {
  asked: number;
  opened: Any[];
  /** The requests of the scripts that nothing answered yet. */
  pending: Set<Any>;
  /** What the current step sent, as far as a form goes. */
  sent?: Sent;
  focused?: { control: Control; before: ContextState; changed?: true };
  cause?: Leaving["focused"];
}

/** What became of the requests that write (src/held-writes.ts), as the form a step used sees it. */
interface Sent {
  as: NonNullable<FormObservation["sent"]>;
  status?: number;
  unanswered?: true;
}

async function watchLeaving(context: Any, page: Any): Promise<Leaving> {
  const leaving: Leaving = { asked: 0, opened: [], pending: new Set() };
  await page.exposeBinding(FOCUS_BINDING, (_source: unknown, focused: Leaving["focused"]) => {
    if (!leaving.focused?.changed) leaving.focused = focused;
  });
  for (const over of ["requestfinished", "requestfailed"]) page.on(over, (r: Any) => leaving.pending.delete(r));
  page.on("request", (r: Any) => {
    if (/^(?:fetch|xhr)$/.test(r.resourceType())) leaving.pending.add(r);
    try {
      if (!r.isNavigationRequest() || r.frame() !== page.mainFrame()) return;
    } catch {
      return; // a request no frame made
    }
    leaving.asked++;
    leaving.cause ??= leaving.focused;
  });
  context.on("page", (p: Any) => p !== page && leaving.opened.push(p));
  return leaving;
}

/** Let the scripts react. Waits for the page only when another one was asked for, or a window opened. */
async function react(page: Any, leaving: Leaving, since: { asked: number; opened: number }): Promise<void> {
  await page.waitForTimeout(REACTION_MS).catch(() => {});
  if (leaving.asked > since.asked || leaving.opened.length > since.opened) await settle(page);
}

/** Wait for what an action asked the server for: what the page says of it comes with the answer. One
 *  still awaited is said, since what it would have shown was not seen. */
async function answered(page: Any, leaving: Leaving, before: ReadonlySet<Any>): Promise<string | undefined> {
  const start = Date.now();
  let quiet = start;
  for (let now = start; now - start < ANSWER_MS; now = Date.now()) {
    if ([...leaving.pending].some((r) => !before.has(r))) quiet = now;
    else if (now - quiet >= QUIET_MS) return undefined;
    await page.waitForTimeout(50).catch(() => {});
  }
  return [...leaving.pending].some((r) => !before.has(r))
    ? `a request was not answered within ${ANSWER_MS} ms: what it would have shown is not recorded`
    : undefined;
}

const hasLib = async (page: Any): Promise<boolean> => (await page.evaluate(HAS_LIB).catch(() => false)) === true;

/** The page that replaced the one the replay was on. */
async function arrival(page: Any): Promise<ContextState> {
  await ensureLib(page);
  return ((await page.evaluate("window.__u11yJ.here()").catch(() => null)) as ContextState | null) ?? { url: page.url() as string, title: "", focus: "<body>" };
}

async function settle(page: Any): Promise<void> {
  await page.waitForLoadState("load", { timeout: 10_000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(200);
  await waitForLoaded(page, 5000);
}

async function ensureLib(page: Any): Promise<boolean> {
  return (await page.evaluate(JOURNEY_LIB).catch(() => false)) === true;
}

const openDialogs = async (page: Any): Promise<{ key: number; name: string }[]> =>
  ((await page.evaluate("window.__u11yJ ? window.__u11yJ.dialogs() : []").catch(() => [])) ?? []) as { key: number; name: string }[];

/** A beacon says nothing of what a form sent: the page never knows what became of it. */
function noteSent(leaving: Leaving, r: Any, as: Sent["as"], status?: number): void {
  if (!/^(?:document|fetch|xhr)$/.test(r.resourceType()) || (leaving.sent?.status !== undefined && status === undefined)) return;
  leaving.sent = { as, ...(status !== undefined ? { status } : as === "real" ? { unanswered: true } : {}) };
}

/** The page as a script alone can read it, then what is measured around it. `whole`: the same document
 *  was there from the first reading to the last. */
interface Reading {
  url: string;
  snapshot?: NonNullable<RunnerOutput["snapshot"]>;
  behaviour?: BehaviourCapture;
  axe?: Awaited<ReturnType<typeof runAxe>>;
  whole: boolean;
}

/** Read the state the page is in, up to the rule engine. The document is marked in the evaluation that
 *  reads its DOM: whatever was read after another one took its place is not about this DOM. */
async function readState(page: Any, axe: AxeEngine): Promise<Reading> {
  await page.evaluate(STRIP_TAGS).catch(() => {});
  let collected: CollectedPage | undefined;
  try {
    collected = (await page.evaluate(COLLECT_MARKED)) as CollectedPage;
  } catch {
    // No snapshot for this state: its findings still count, its silence does not.
    await page.evaluate(MARK_PAGE).catch(() => {});
  }
  const url = collected?.url ?? (page.url() as string);
  if (!collected) {
    const run = await runAxe(axe, page, "journey");
    const whole = await samePage(page);
    return { url, whole, ...(whole ? { axe: run } : {}) };
  }
  const snapshot: NonNullable<RunnerOutput["snapshot"]> = { ...collected };
  // What a screen reader is handed in THIS state (#208) — the tree after the step, so sr.json
  // says what is announced once the menu opened or the form refused the address.
  const axtree = await captureAxTree(page);
  if (axtree) snapshot.axtree = axtree;
  try {
    snapshot.screenshot = ((await page.screenshot({ fullPage: false })) as Buffer).toString("base64");
  } catch {
    /* pixel tier only */
  }
  const vp = snapshot.viewport;
  const height = Math.min(snapshot.docHeight ?? 0, FULL_SCREENSHOT_MAX_HEIGHT);
  if (vp && height > vp.height) {
    try {
      snapshot.screenshotFull = ((await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: vp.width, height } })) as Buffer).toString("base64");
    } catch {
      /* the report shows the viewport shot instead */
    }
  }
  // The media inventory of this state; the flash measure is `scan`'s, on the page as loaded.
  const media = await probeMedia(page, { flash: false });
  if (media) snapshot.media = media;
  // THE BEHAVIOUR WINDOW (#190), as `scan` opens it: on the DOM just serialized, idle first (what
  // changes then changed on its own), the probes below as its interaction half, closed after
  // them. Each step's snapshot then carries its own scripts.json — the state the journey built.
  const behaviour = await startBehaviour(page);
  await behaviour.idle();
  // Not caught while the page is still there: a state whose axe pass failed would be persisted as
  // « axe ran, found nothing ». The throw fails the step instead, with the reason.
  let axeRun: Reading["axe"];
  try {
    axeRun = await runAxe(axe, page, "journey");
  } catch (e) {
    if (await samePage(page)) throw e;
  }
  if (await samePage(page)) return { url, snapshot, behaviour, axe: axeRun, whole: true };
  return { url, snapshot: collected, whole: false };
}

/** The page state after a step, as a RunnerOutput — the shape `scan` persists and folds.
 *  `observe` is what the journey itself measures with the keyboard on that state: run once the
 *  state is recorded, and before the probes, which may change it. */
async function capture(page: Any, axe: AxeEngine, lang: Lang, observe: () => Promise<void>): Promise<RunnerOutput> {
  let read = await readState(page, axe);
  if (!read.whole) {
    await settle(page);
    await ensureLib(page);
    read = await readState(page, axe);
  }
  const { url, snapshot, behaviour } = read;
  const violations = ((read.axe?.violations ?? []) as Any[]).map((v: Any) => ({
    id: v.id as string,
    impact: (v.impact ?? null) as string | null,
    help: v.help as string,
    tags: v.tags as string[],
    nodes: (v.nodes as Any[]).slice(0, 10).map((n: Any) => ({ target: (n.target as unknown[]).map(String), html: ((n.html as string) || "").slice(0, 200) })),
  }));
  await observe();
  const opened = await openDialogs(page);
  // The probes press Tab and hover: the journey's own focus is put back afterwards, so the next
  // keyboard step starts where the user left it, not where the probe walk ended.
  await page.evaluate("window.__u11yJ && window.__u11yJ.save()").catch(() => {});
  const noProbes = (why: string) => ({
    focusVisible: [] as ProbeHit[],
    hover: [] as ProbeHit[],
    keyboardTrap: [] as ProbeHit[],
    reflowZoom: [] as ProbeHit[],
    textSpacing: [] as ProbeHit[],
    reflow: { horizontalScroll: false },
    probed: [] as string[],
    skipped: ["1.4.4", "1.4.10", "1.4.12", "1.4.13", "2.1.2", "2.4.7", "2.4.11"].map((sc) => ({ sc, why })),
    focusObscured: undefined as ProbeHit[] | undefined,
    tabStops: undefined,
  });
  /** The page this state was read from is gone: nothing measured since is about it. */
  const gone = !read.whole || !(await sameDocument(page));
  const movedOn = !gone && !(await samePage(page));
  const stress: StressOptions = {
    reopen: async (lent) => (await lent.evaluate("window.__u11yJ ? window.__u11yJ.reopen() : false")) === true,
    shot: async (file) => {
      // The pixels of the measure, in the state it measured: what a stress cuts is seen there.
      const png = snapshot ? ((await page.screenshot({ fullPage: false }).catch(() => undefined)) as Buffer | undefined) : undefined;
      if (snapshot && png) snapshot.shots = { ...snapshot.shots, [file]: png.toString("base64") };
    },
  };
  let probes: LiveProbeResult =
    gone || movedOn
      ? noProbes(gone ? REPLACED : MOVED_ON)
      : await runLiveProbes(page, { lang, ...stress }).catch((e: unknown) => noProbes(`the live probes failed: ${firstLine(e)}`));
  await page.evaluate("window.__u11yJ && window.__u11yJ.restore()").catch(() => {});
  const still = new Set((await openDialogs(page)).map((d) => d.key));
  const closed = opened.find((d) => !still.has(d.key));
  const left = gone || movedOn || !(await samePage(page));
  if (left) {
    if (!movedOn) probes = { ...noProbes(REPLACED), ...(probes.unrestored ? { unrestored: probes.unrestored } : {}) };
    delete snapshot?.shots;
  } else if (closed) {
    const why = `${closed.name} closed while the probes ran: they measured another state than the one recorded`;
    probes.skipped = [...(probes.skipped ?? []), ...probes.probed.map((sc) => ({ sc, why }))];
    probes.probed = [];
  }
  // Never fatal: a window that could not be read is written `collected: "none"`, with the reason.
  if (snapshot) {
    const digest = behaviour ? await behaviour.finish() : noDigest(REPLACED);
    snapshot.scripts = left ? ofRecordedPage(digest, movedOn ? MOVED_ON : REPLACED) : digest;
  }
  await page.evaluate(STRIP_TAGS).catch(() => {});
  return {
    url,
    violations,
    ...(read.axe ? { axe: read.axe.engine, ...(read.axe.contrast ? { axeContrast: read.axe.contrast } : {}) } : { axeSkipped: REPLACED }),
    ...(probes.zoom ? { zoom: probes.zoom } : {}),
    reflow: probes.reflow,
    ...(probes.reflowLost ? { reflowLost: probes.reflowLost } : {}),
    ...(probes.unsure ? { unsure: probes.unsure } : {}),
    ...(probes.unrestored ? { unrestored: probes.unrestored } : {}),
    focusVisible: probes.focusVisible,
    ...(probes.focusObscured ? { focusObscured: probes.focusObscured } : {}),
    ...(probes.tabStops ? { tabStops: probes.tabStops } : {}),
    hover: probes.hover,
    keyboardTrap: probes.keyboardTrap,
    reflowZoom: probes.reflowZoom,
    textSpacing: probes.textSpacing,
    probed: [...probes.probed].sort(),
    ...(probes.skipped?.length ? { skipped: probes.skipped } : {}),
    ...(snapshot?.dom ? { snapshot } : {}),
  };
}

const say = (id: string, params: Record<string, string | number>, lang: Lang): string => resolveMessage({ message: "", msg: { id, params } }, lang);

export interface JourneyRunOptions {
  root: string;
  cwd: string;
  lang: Lang;
  keyboard: boolean;
  storageState?: string;
  baseUrl?: string;
  browserPath?: string;
  onStep?: (journey: string, step: JourneyStepRecord) => void;
  /** A journey is replayed once more, in a fresh context, after a transient browser close. */
  onRetry?: (journey: string, reason: string) => void;
}

export interface JourneyRunResult {
  records: JourneyRecord[];
  /** Every finding, as `scan` reports them. */
  findings: DynamicFinding[];
  /** The findings of steps whose snapshot could not be written: the snapshot audit cannot fold
   *  them, so `--merge` folds these directly. */
  unsnapshotted: DynamicFinding[];
  snapshots: string[];
  testedScs: string[];
  scanned: string[];
  axe?: AxeEngineInfo;
}

/** Remove the snapshots a previous replay of this journey wrote, so a journey that now has fewer steps
 *  leaves no stale state behind in the grid: those files alone (`removeSnapshot`). Answers how many there
 *  were, and the one that could not be removed. */
function clearJourneySnapshots(root: string, name: string): { cleared: number; stuck?: string } {
  const dir = join(root, PAGES_DIR);
  let cleared = 0;
  if (!existsSync(dir)) return { cleared };
  for (const id of readdirSync(dir)) {
    try {
      const meta = JSON.parse(readFileSync(join(dir, id, "meta.json"), "utf8")) as { runner?: string; journey?: { name?: string } };
      if (meta.runner !== "journey" || meta.journey?.name !== name) continue;
    } catch {
      continue; // not a snapshot, or not ours
    }
    try {
      removeSnapshot(join(dir, id));
      cleared++;
    } catch (e) {
      return { cleared, stuck: `${id}: ${firstLine(e)}` };
    }
  }
  return { cleared };
}

/** Playwright's error when the page, context or browser went away under a call — on a cold
 *  start it can hit the very first goto of a run and is gone on the next try (#233). */
const BROWSER_CLOSED = /Target (?:page, context or browser |page |context |browser )?(?:has been |is )?closed|Browser has been closed/i;

export function isBrowserClosedError(message: string | undefined): boolean {
  return !!message && BROWSER_CLOSED.test(message);
}

/** Run one journey; on a transient browser close — returned as the failure reason, or thrown —
 *  run it ONCE more from scratch, after `reset` undid the first attempt's partial output. A
 *  second close, or any other failure, is the journey's outcome. */
export async function withBrowserClosedRetry(
  attempt: () => Promise<JourneyRecord>,
  reset: () => Promise<void>,
  onRetry: (reason: string) => void,
): Promise<JourneyRecord> {
  let reason: string | undefined;
  try {
    const rec = await attempt();
    if (rec.status !== "failed" || !isBrowserClosedError(rec.reason)) return rec;
    reason = rec.reason!;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!isBrowserClosedError(msg)) throw e;
    reason = firstLine(e);
  }
  onRetry(reason);
  await reset();
  return attempt();
}

/** Replay journeys, one browser for all, one context per journey. */
export async function runJourneys(entries: { journey: Journey; file: string }[], opts: JourneyRunOptions): Promise<JourneyRunResult> {
  const { chromium, axe } = resolveLocalDeps(opts.cwd, opts.lang);
  const launch = () => launchChromium(chromium, opts.cwd, undefined, { browserPath: opts.browserPath });
  let browser = await launch();
  const result: JourneyRunResult = { records: [], findings: [], unsnapshotted: [], snapshots: [], testedScs: [], scanned: [] };
  const tested = new Set<string>();
  try {
    for (const { journey, file } of entries) {
      // What the first attempt may have added, so a retry starts from the same state.
      const mark = {
        findings: result.findings.length,
        unsnapshotted: result.unsnapshotted.length,
        snapshots: result.snapshots.length,
        scanned: result.scanned.length,
      };
      const testedBefore = new Set(tested);
      const rec = await withBrowserClosedRetry(
        () => runOne(browser, axe, journey, file, opts, result, tested),
        async () => {
          result.findings.length = mark.findings;
          result.unsnapshotted.length = mark.unsnapshotted;
          result.snapshots.length = mark.snapshots;
          result.scanned.length = mark.scanned;
          tested.clear();
          for (const sc of testedBefore) tested.add(sc);
          // runOne opens a fresh context; a browser that went away with it is launched again.
          if (typeof browser.isConnected === "function" && !browser.isConnected()) {
            await browser.close().catch(() => {});
            browser = await launch();
          }
        },
        (reason) => opts.onRetry?.(journey.name, reason),
      );
      result.records.push(rec);
    }
  } finally {
    await browser.close();
  }
  result.testedScs = [...tested].sort();
  return result;
}

async function runOne(
  browser: Any,
  axe: AxeEngine,
  journey: Journey,
  file: string,
  opts: JourneyRunOptions,
  result: JourneyRunResult,
  tested: Set<string>,
): Promise<JourneyRecord> {
  const keyboard = opts.keyboard || journey.keyboardOnly === true;
  const record = notRunRecord(file, journey, journey.name);
  record.keyboard = keyboard;
  // The start is step 0: it is a navigation and a page state like any other.
  const start: JourneyStepRecord = { n: 0, action: "goto", label: `goto ${journey.startUrl}`, status: "not-run" };
  record.steps.unshift(start);
  /** The values typed so far: nothing that is recorded repeats one. */
  const typed: string[] = [];
  const clean = (text: string): string => veil(text, typed);
  let gate: WriteGate | undefined;
  /** The last word on a step: what the page was kept from sending is named. */
  const close = (step: JourneyStepRecord): void => {
    const what = gate?.taken() ?? [];
    const held = `${what.join(", ")} ${what.length > 1 ? "were" : "was"} HELD BACK: nothing is sent unless the step says so ("server": "real" in a test environment, or { "status", "body" } to answer it here)`;
    const note = clean([step.note, what.length ? held : ""].filter(Boolean).join(" — "));
    if (note) step.note = note;
  };
  const fail = (step: JourneyStepRecord, why: string): JourneyRecord => {
    const reason = clean(why);
    close(step);
    step.status = "failed";
    step.reason = reason;
    record.status = "failed";
    record.reason = `step ${step.n} (${step.label}): ${reason}`;
    opts.onStep?.(journey.name, step);
    return record;
  };
  // First, before anything can fail: a journey that stops before its first step must not leave
  // the previous replay's page states in the grid, contradicting its own annex row. The record of a
  // replay that could not start says where they went.
  const { cleared, stuck } = clearJourneySnapshots(opts.root, journey.name);
  if (stuck) return fail(start, `a state of the previous replay could not be removed, and would stand for this one: ${stuck}`);
  const unstarted = (why: string): JourneyRecord => {
    if (cleared) start.note = `the ${cleared} state(s) of the previous replay were removed: they are no longer those of this journey`;
    return fail(start, why);
  };
  const ids = pageIds(opts.root);
  // The journey's own session wins over the run-wide one, as a sample page's does in `scan`.
  const storageState = journey.storageState ? resolve(opts.root, journey.storageState) : opts.storageState;
  if (storageState && !existsSync(storageState)) return unstarted(`storageState not found: ${storageState}`);
  let startUrl: string;
  try {
    startUrl = new URL(journey.startUrl, opts.baseUrl).href;
  } catch {
    return unstarted(`startUrl "${journey.startUrl}" is not an absolute URL — pass --base-url <url> to resolve it`);
  }
  const context = await browser.newContext(storageState ? { storageState } : {});
  const page = await context.newPage();
  // The timer hook before the application's own scripts, so each step's behaviour digest counts
  // the intervals started at load (src/behaviour.ts), as `scan` does. One hook serves every step's
  // window: each window pauses it while axe and the probes hold the page (#198), so a later step
  // never counts an earlier step's tool timeouts as the application's.
  await page.addInitScript(TIMER_HOOK).catch(() => {});
  const leaving = await watchLeaving(context, page);
  gate = await gateWrites(context, page, { on: (r, as, status) => noteSent(leaving, r, as, status) });
  const guard = gate;
  const traps = new Set<string>();
  // NOBODY CONSENTS FOR THE USER. The answer is the one a step declares; a control of the banner used
  // by a step that does not say what it answers leaves the state unknown, and the annex says so.
  let consent: ConsentState | undefined;
  /** The state before the one a step leaves: an action that replaces the page is recorded there,
   *  where its control is. */
  let last: { out: RunnerOutput; write: (o: RunnerOutput) => string | undefined; sample: { id: string; name: string } } | undefined;
  try {
    const steps: { def: JourneyStep; rec: JourneyStepRecord }[] = [
      { def: { action: "goto", url: startUrl }, rec: start },
      ...journey.steps.map((def, i) => ({ def, rec: record.steps[i + 1]! })),
    ];
    for (const { def, rec } of steps) {
      const timeout = def.timeoutMs ?? DEFAULT_TIMEOUT;
      const hits = noHits();
      if (def.note) rec.note = def.note;
      if (def.action === "fill") typed.push(def.value!);
      let dialogs: SeenDialog[] = [];
      const contexts: SeenContext[] = [];
      let returned: SeenContext | undefined;
      /** What an action left behind, from what the page half read before and after it. */
      const observe = async (
        action: ContextAction,
        control: Control,
        before: ContextState,
        since: { asked: number; opened: number },
        now: { after: ContextState; moved?: boolean; content?: string; reveals?: string[] } | undefined,
        by?: ContextObservation["with"],
        dialog?: string,
        messages: ActionMessage[] = [],
        form?: FormObservation,
      ): Promise<void> => {
        const win = leaving.opened[since.opened];
        const o: ContextObservation = {
          journey: journey.name,
          step: rec.n,
          action,
          by: rec.label,
          selector: control.selector,
          name: control.name,
          ...(control.warning ? { warning: control.warning } : {}),
          before,
          after: now?.after ?? (await arrival(page)),
          ...(now ? {} : { loaded: true as const }),
          ...(win ? { opened: String(win.url()) } : {}),
          ...(now?.moved ? { moved: true as const } : {}),
          ...(dialog ? { dialog } : {}),
          ...(now?.content ? { content: now.content } : {}),
          ...((action === "focus" || action === "hover") && now?.reveals?.length ? { reveals: now.reveals } : {}),
          ...(by ? { with: by } : {}),
          ...(messages.length ? { messages } : {}),
          ...(form ? { form } : {}),
        };
        contexts.push({ o, html: control.html });
      };
      /** Why the step could not be performed although there is a state to record. */
      let stopped: string | undefined;
      let played = false;
      if (def.action === "goto") {
        let target: string;
        try {
          target = new URL(def.url!, page.url() && page.url() !== "about:blank" ? page.url() : startUrl).href;
        } catch {
          return fail(rec, `"${def.url}" is not a URL`);
        }
        let response: Any;
        await gate.leave();
        try {
          response = await page.goto(target, { waitUntil: "load", timeout: Math.max(timeout, 30_000) });
        } catch (e) {
          return fail(rec, `navigation failed: ${firstLine(e)}`);
        }
        await settle(page);
        const status = typeof response?.status === "function" ? (response.status() as number) : undefined;
        if (status !== undefined && status >= 400) return fail(rec, `HTTP ${status} at ${target}`);
        if (!landedOnRequestedPage(target, page.url())) return fail(rec, `redirected to ${page.url()}`);
        await ensureLib(page);
      } else {
        await ensureLib(page);
        await page.evaluate(LEFT.mark).catch(() => {});
        const mark = () => ({ asked: leaving.asked, opened: leaving.opened.length });
        /** Read what taking the focus did, before anything else is done to the control. */
        const focused = async (since: ReturnType<typeof mark>, any = false): Promise<boolean> => {
          await react(page, leaving, since);
          if (await hasLib(page)) {
            const seen = (await page.evaluate(`window.__u11yJ.entered(${any})`).catch(() => null)) as {
              control: Control;
              before: ContextState;
              after: ContextState;
              moved: boolean;
              reveals: string[];
            } | null;
            if (seen) await observe("focus", seen.control, seen.before, since, seen);
            return seen?.moved === true;
          }
          const cause = leaving.cause ?? leaving.focused;
          if (cause) await observe(cause.changed ? "input" : "focus", cause.control, cause.before, since, undefined);
          stopped = `the page was replaced when ${cause?.control.name ?? "a control"} took the focus, before the action`;
          return false;
        };
        const startFocus = async (): Promise<ReturnType<typeof mark>> => {
          leaving.focused = leaving.cause = undefined;
          await page.evaluate("window.__u11yJ.watch()").catch(() => {});
          return mark();
        };
        let loc: Any;
        const aim = (): Promise<void> =>
          loc.evaluate((el: Any, sel: string) => (globalThis as Any).__u11yJ.aim(el.closest(sel) ?? el), CONTROL_SELECTOR, { timeout }).catch(() => {});
        if (def.target && def.action !== "waitFor" && def.action !== "expect") {
          const r = await resolveTarget(page, def, timeout);
          if ("reason" in r) return fail(rec, r.reason);
          loc = r.loc;
          // THE CONTROL, not the node the locator landed on: `getByText` resolves to the deepest
          // match — the <span> inside a <button> — and focus lands on the button around it. Holding
          // the span made every focus check miss (a false 2.1.1, a false 2.4.3 on dialog close) and
          // read `aria-controls` off the wrong element (a false 4.1.3).
          await aim();
        }
        if (def.action !== "waitFor" && def.action !== "expect") await gate.act(def.server ?? "hold");
        if (def.action === "waitFor" || def.action === "expect") {
          const state = def.state ?? "visible";
          try {
            await locatorFor(page, def.target!).first().waitFor({ state, timeout });
          } catch {
            return fail(rec, `${def.action === "expect" ? "expectation not met" : "timed out"}: ${targetLabel(def.target)} not ${state} within ${timeout} ms`);
          }
        } else {
          // Keyboard mode: reach the control with Tab, as a keyboard user has to.
          let pointer = !keyboard;
          const tabbing = def.action === "press" && /^(?:Shift\+)?Tab$/.test(def.key!);
          /** From here on, what happens is what the action does. */
          const begin = async (arriving = false) => {
            const wasOpen = def.action === "click" || def.key === "Escape" ? await openDialogs(page) : [];
            const since = tabbing ? await startFocus() : mark();
            const asking = new Set(leaving.pending);
            if (loc && (await page.evaluate("window.__u11yJ.lost()").catch(() => false)) === true) await aim();
            const was = (await page.evaluate(`window.__u11yJ.before(${arriving})`).catch(() => null)) as {
              control: Control;
              before: ContextState;
              posts: Purpose["form"] | null;
              form: ({ shape: FormShape } & Record<string, unknown>) | null;
            } | null;
            // A search only reads, and an answer to the consent manager is given by the step itself: what
            // they send leaves, and the rest of what they set off does not.
            const purpose = def.server
              ? undefined
              : was?.form && isSearchForm(was.form.shape)
                ? "search"
                : was?.control.consent && def.consent
                  ? "consent"
                  : undefined;
            if (purpose) guard.admit({ for: purpose, ...(was?.posts ? { form: was.posts } : {}) });
            leaving.sent = undefined;
            guard.answerPages(true);
            return { wasOpen, since, asking, was };
          };
          /** The action, when the arrow key that led to a radio button did it (`reachInGroup`). */
          let chosen: Awaited<ReturnType<typeof begin>> | undefined;
          if (keyboard && loc && def.action !== "hover") {
            const since = await startFocus();
            await gate.arm();
            // A page replaced on the way throws under the walk: `focused` says which control did it.
            const pending = new Set(leaving.pending);
            const choosing = async (crossed: boolean): Promise<void> => {
              if (crossed) {
                await settle(page);
                await answered(page, leaving, pending);
              } else await react(page, leaving, since);
              guard.disarm();
              chosen = await begin(true);
            };
            const choice = def.action === "check" || def.action === "click" || def.key === "Space";
            const k = await reachByKeyboard(page, choice ? choosing : undefined).catch(async (e: unknown): Promise<KeyboardOutcome> => {
              await react(page, leaving, since);
              if (await hasLib(page)) throw e;
              // Choosing it may be what replaced the page.
              const by = leaving.focused;
              return by?.changed && by.control.selector === chosen?.was?.control.selector
                ? { kind: "focus", focus: [], chosen: true }
                : { kind: "bound", focus: [] };
            });
            gate.disarm();
            if (k.kind !== "focus" || !k.chosen) {
              if (chosen) gate.answerPages(false);
              chosen = undefined;
            }
            // One key gave it the focus and chose it: what followed is told once, of the choice.
            if (chosen) await page.evaluate("window.__u11yJ && window.__u11yJ.entered()").catch(() => {});
            const thrownOff = !chosen && (await focused(since));
            rec.focus = k.focus.map(clean);
            if (k.kind === "focus") rec.keyboard = "focus";
            else {
              pointer = true;
              if (k.kind === "trap") {
                rec.keyboard = "trap";
                if (!traps.has(k.region.selector)) {
                  traps.add(k.region.selector);
                  hits.keyboardTrap.push({
                    selector: k.region.selector,
                    html: k.region.html,
                    detail: say("journey-keyboard-trap", { region: k.region.label, count: k.count, total: k.total }, opts.lang),
                  });
                }
              } else if (stopped) {
                // Nothing to say of a control whose page is gone.
              } else if (k.kind === "unreachable" && thrownOff) {
                rec.note = [rec.note, "a script moved the focus on as soon as the control had it; performed with the pointer"].filter(Boolean).join(" — ");
              } else if (k.kind === "unreachable") {
                rec.keyboard = "unreachable";
                const el = ((await page.evaluate("window.__u11yJ.target()").catch(() => null)) as { selector: string; html: string } | null) ?? {
                  selector: targetLabel(def.target),
                  html: "",
                };
                hits.keyboardUnreachable.push({
                  selector: el.selector,
                  html: el.html,
                  detail: say("journey-keyboard-unreachable", { control: targetLabel(def.target), tabs: k.tabs, step: rec.label }, opts.lang),
                });
              } else if (k.kind === "lost") {
                rec.note = [
                  rec.note,
                  "the page drew the control again while Tab went to it, so whether Tab reaches it was not measured; performed with the pointer",
                ]
                  .filter(Boolean)
                  .join(" — ");
              } else if (k.kind === "group") {
                rec.note = [rec.note, "Tab reaches the group of the control, whose arrow keys did not move the focus to it; performed with the pointer"]
                  .filter(Boolean)
                  .join(" — ");
              } else if (k.kind === "confined") {
                rec.note = [rec.note, "focus is confined to the open modal dialog; performed with the pointer"].filter(Boolean).join(" — ");
              } else {
                rec.note = [rec.note, `Tab bound of ${MAX_TABS} reached before the control; performed with the pointer`].filter(Boolean).join(" — ");
              }
            }
          } else if (loc && (def.action === "fill" || def.action === "select" || def.action === "check")) {
            const since = await startFocus();
            await loc.focus({ timeout }).catch(() => {});
            await focused(since);
          }
          // Otherwise the state it landed on is recorded below, and the journey stops there.
          if (!stopped) {
            const { wasOpen, since, asking, was } = chosen ?? (await begin());
            const sends = was && !was.control.consent && actionOf(def, was.control) === "activation";
            let late: string | undefined;
            try {
              if (!chosen || def.action === "press") await perform(page, loc, def, pointer, timeout);
              await settle(page);
              late = tabbing ? undefined : await answered(page, leaving, asking);
            } catch (e) {
              return fail(rec, `${def.action} failed: ${firstLine(e)}`);
            } finally {
              gate.answerPages(false);
            }
            const sent = leaving.sent as Sent | undefined;
            if (late) rec.note = [rec.note, late].filter(Boolean).join(" — ");
            if (tabbing) await focused(since, true);
            stopped = undefined; // the key was pressed: the step is done, wherever it led
            if (def.consent) consent = def.consent;
            else if (was?.control.consent && was.control.command) {
              consent = "unknown";
              rec.note = [
                rec.note,
                `${was.control.name} belongs to the consent manager: say what the step answers ("consent": "accepted", "refused" or "partial")`,
              ]
                .filter(Boolean)
                .join(" — ");
            }
            const action = was && !tabbing ? actionOf(def, was.control) : undefined;
            // A closing animation is not a dialog that stays open.
            if (wasOpen.length)
              await page
                .waitForFunction(`!window.__u11yJ || window.__u11yJ.dialogs().length < ${wasOpen.length}`, undefined, { timeout: CLOSING_MS })
                .catch(() => {});
            // A full navigation dropped the in-page half: there is no « after » to compare.
            if (await hasLib(page)) {
              const read = `(() => { const out = window.__u11yJ.after(${tabbing || action === "focus"}, ${action === "activation"}); ${ACTED.mark}; return out; })()`;
              const obs = (await page.evaluate(read).catch(() => null)) as {
                dialogs: SeenDialog[];
                errors: { selector: string; html: string; text: string; field: string }[];
                messages: (ActionMessage & { html: string })[];
                reveals: string[];
                form: FormObservation | null;
                context: { after: ContextState; moved: boolean; content: string };
              } | null;
              if (obs) {
                const form: FormObservation | undefined = obs.form
                  ? {
                      ...obs.form,
                      ...(action === "activation" ? {} : { typed: true as const }),
                      ...(sent ? { sent: sent.as } : {}),
                      ...(sent?.status !== undefined ? { status: sent.status } : {}),
                      ...(sent?.unanswered || (sends && late) ? { unanswered: true as const } : {}),
                    }
                  : undefined;
                // Sending is not all a form answers to: an error may come as a field is left, far from it.
                const far = form?.typed && action !== "hover" ? farErrors(form) : [];
                // A help or a notice that came with it is no word of the form.
                if (form?.typed && form.errors) {
                  form.errors = form.errors.filter(refusesEntry);
                  if (!form.errors.length) delete form.errors;
                }
                const names = !!form?.typed && !!form.errors?.some((e) => e.names?.length);
                const said = withFar(
                  // A tooltip is no message of status.
                  (action === "hover" ? [] : obs.messages)
                    .filter(isMessage)
                    .slice(0, MAX_MESSAGES)
                    .map(({ html: _html, ...m }) => m),
                  far,
                  form ? leftNames(form) : "",
                );
                if (was && action) {
                  // The arrow keys of a component move the focus inside the page, and so they should.
                  const moved = obs.context.moved && def.action !== "press";
                  await observe(
                    action,
                    was.control,
                    was.before,
                    since,
                    { ...obs.context, moved, reveals: obs.reveals },
                    pointer || action === "hover" ? "pointer" : "keyboard",
                    obs.dialogs.find((d) => d.event === "opened")?.name,
                    said,
                    // Typing in a form says nothing of it until something is refused.
                    form && (action === "activation" || form.fields.some(isRefused) || names || far.length) ? form : undefined,
                  );
                }
                // Tab out of a field: what the form then refuses is about the field left, not the next one.
                if (was && tabbing && form && (form.fields.some((f) => isRefused(f) && !f.kept) || names || far.length))
                  await observe(
                    "focus",
                    was.control,
                    was.before,
                    mark(),
                    { after: obs.context.after },
                    "keyboard",
                    undefined,
                    said.filter((m) => m.left),
                    form,
                  );
                // Still open says something after Escape, or after a button of the dialog itself.
                dialogs = obs.dialogs.filter((d) => d.event !== "open" || def.key === "Escape" || (def.action === "click" && d.own));
                played = pointer && def.action !== "press";
                // What a server that fails, or that was kept from answering, makes the page say is no error of entry.
                for (const e of action === "hover" || sent?.as === "held" || (form && isServiceFailure(form)) ? [] : obs.errors)
                  hits.errorUnassociated.push({
                    selector: e.selector,
                    html: e.html,
                    detail: say(
                      "journey-error-unassociated",
                      { step: rec.label, text: clean(e.text).slice(0, 80), field: e.field || (opts.lang === "fr" ? "aucun champ" : "any field") },
                      opts.lang,
                    ),
                  });
                for (const s of (action === "hover" ? [] : obs.messages).filter((m) => isUnannounced(m, obs.messages)).slice(0, 5))
                  hits.liveRegion.push({
                    selector: s.selector,
                    html: s.html,
                    detail: say("journey-status-message", { step: rec.label, text: clean(s.text).slice(0, 80) }, opts.lang),
                  });
              }
            } else {
              if (was && action) await observe(action, was.control, was.before, since, undefined, pointer ? "pointer" : "keyboard");
              await ensureLib(page);
              // A server that checks the entry sends the form again: what it says is on the page that came.
              if (was?.form && action === "activation" && contexts.at(-1)) {
                const { o, html } = contexts.at(-1)!;
                const back = (await page.evaluate(`window.__u11yJ.landed(${JSON.stringify(was.form)})`).catch(() => null)) as FormObservation | null;
                const { loaded: _loaded, ...rest } = o;
                if (back) {
                  const form = { ...back, ...(sent ? { sent: sent.as, ...(sent.status !== undefined ? { status: sent.status } : {}) } : {}) };
                  returned = { o: { ...rest, before: o.after, form }, html };
                }
              }
              await page.evaluate(ACTED.mark).catch(() => {});
            }
          }
          await page.evaluate("window.__u11yJ && window.__u11yJ.aim(null)").catch(() => {});
        }
      }
      const cut: { sc: string; why: string }[] = [];
      // WHAT WAS OBSERVED BEFORE ANOTHER PAGE CAME is about the page it was observed on, and that one is the
      // state before: its control is there, and so is what it said. An action that replaced the page:
      const gone = {
        contexts: contexts.some(({ o }) => o.loaded) ? contexts.splice(0) : [],
        hits: noHits(),
        dialogs: [] as DialogObservation[],
        cut: [] as typeof cut,
      };
      if (returned) contexts.push(returned);
      /** One that came without a new document, or after the action was read, is only known of here: the page
       *  about to be recorded is neither the one the step began on, nor the one it had left. */
      const setApart = async (): Promise<void> => {
        const [began, acted] = ((await page.evaluate(STAYED).catch(() => undefined)) as [boolean, boolean] | undefined) ?? [false, false];
        if (!began || !acted) for (const k of KEYBOARD_HITS) gone.hits[k].push(...hits[k].splice(0));
        if (!acted) {
          for (const k of ["errorUnassociated", "liveRegion"] as const) gone.hits[k].push(...hits[k].splice(0));
          gone.contexts.push(...contexts.splice(0));
        } else if (!began)
          for (const { o, html } of contexts.splice(0)) {
            if (!imposedChange(o)) contexts.push({ o, html });
            else {
              const { messages, form, ...left } = o;
              gone.contexts.push({ o: left, html });
              const { moved: _moved, opened: _opened, ...here } = o;
              if (messages || form) contexts.push({ o: { ...here, before: o.after }, html });
            }
          }
        for (const { key: _key, html, trigger, own: _own, ...d } of acted ? [] : dialogs.splice(0)) {
          const why = "another page came before Tab could go through it";
          const o: DialogObservation = {
            journey: journey.name,
            step: rec.n,
            ...d,
            by: rec.label,
            ...(d.event === "opened" ? { tab: { forward: [], backward: [], why } } : {}),
          };
          if (o.tab) gone.cut.push({ sc: DIALOG_SC, why: `${d.name}: ${why}` });
          gone.dialogs.push(o);
          // Tab may lead into one that is not modal: nobody saw whether it does.
          if (!o.tab || o.modal !== "no") gone.hits.dialogFocus.push(...dialogHits(o, html, trigger, opts.lang));
        }
      };
      // The state this step left the page in: snapshot, axe, probes.
      const seen: DialogObservation[] = [];
      const out = await capture(page, axe, opts.lang, async () => {
        // Tab, the pointer and the probes use the page as well.
        await guard.arm();
        if (def.action !== "goto") await setApart();
        for (const { key, html, trigger, own: _own, ...d } of dialogs) {
          const o: DialogObservation = { journey: journey.name, step: rec.n, ...d, by: rec.label, ...(played && keyboard ? { pointer: true } : {}) };
          if (d.event === "opened") {
            o.tab = await walkDialog(page, key).catch((e: unknown) => ({ forward: [], backward: [], why: firstLine(e) }));
            if (o.tab.why) cut.push({ sc: DIALOG_SC, why: `${d.name}: ${o.tab.why}` });
          }
          seen.push(o);
          hits.dialogFocus.push(...dialogHits(o, html, trigger, opts.lang));
        }
        // Some fields only act once they are left. Not tried where typing already changed the page:
        // the list of suggestions it opened would close under the probes.
        const typed = contexts.at(-1)?.o;
        if (def.action !== "fill" || stopped || !typed || changedSomething(typed)) return;
        const since = { asked: leaving.asked, opened: leaving.opened.length };
        guard.disarm();
        await page.evaluate("window.__u11yJ.save()").catch(() => {});
        const was = (await page.evaluate("window.__u11yJ.leave()").catch(() => null)) as { control: Control; before: ContextState } | null;
        await react(page, leaving, since);
        const here = await hasLib(page);
        if (was && (!here || leaving.opened.length > since.opened))
          await observe("input", was.control, was.before, since, here ? { after: was.before } : undefined);
        if (!here) return;
        await page.evaluate("window.__u11yJ.restore()").catch(() => {});
        await guard.arm();
      });
      gate.disarm();
      const tree = exposedText(out.snapshot?.axtree);
      if (tree)
        for (const m of contexts.flatMap(({ o }) => o.messages ?? [])) {
          const there = m.gone ? undefined : tree.text.includes(squeezed(m.text.replace(/…$/, "")));
          if (there || (there === false && tree.whole)) m.exposed = there;
        }
      contexts.splice(0, contexts.length, ...contexts.map(({ o, html }) => ({ o: withoutEntries(o, clean), html: cleanMarkup(html, clean) })));
      for (const list of [hits, gone.hits].flatMap((x) => Object.values(x)))
        for (const h of list) {
          h.detail = clean(h.detail);
          h.html = cleanMarkup(h.html, clean);
        }
      if (out.tabStops) out.tabStops = withoutEntries(out.tabStops, clean);
      const digest = out.snapshot?.scripts;
      if (digest?.liveRegions) digest.liveRegions = withoutEntries(digest.liveRegions, clean);
      if (out.axeSkipped) rec.note = [rec.note, `${out.axeSkipped}, twice: this state is incomplete`].filter(Boolean).join(" — ");
      // The probes themselves take the focus: a page that leaves at that is opened again, and a state
      // built by the steps before cannot be.
      if (out.skipped?.some((x) => x.why === REPLACED) && !contexts.some(({ o }) => o.loaded)) {
        if (def.action === "goto") {
          await gate.leave();
          await page.goto(out.url, { waitUntil: "load" }).catch(() => {});
          await settle(page);
        } else if (rec !== record.steps.at(-1)) stopped ??= `${REPLACED}: the next steps have nothing to start from`;
      }
      if (out.unrestored && rec !== record.steps.at(-1)) stopped ??= out.unrestored;
      if (seen.length) out.dialogs = withoutEntries(seen, clean);
      const before = withoutEntries(gone.dialogs, clean);
      if (seen.length || before.length) rec.dialogs = [...before, ...(out.dialogs ?? [])];
      if (cut.length) out.skipped = [...(out.skipped ?? []), ...cut];
      if (out.skipped) out.skipped = withoutEntries(out.skipped, clean);
      // The ring probe and the replay can both walk into the same trap: one finding per region,
      // the replay's, which also tried Shift+Tab.
      const trapped = new Set(hits.keyboardTrap.map((h) => h.selector));
      out.keyboardTrap = [...(out.keyboardTrap ?? []).filter((h) => !trapped.has(h.selector)), ...hits.keyboardTrap];
      // Same rule as `runLiveProbes`: a trap on record withdraws the coverage claim an older
      // reader of this file would misread as conformity; the finding itself is kept.
      if (out.keyboardTrap.length) out.probed = (out.probed ?? []).filter((sc) => sc !== "2.1.2");
      if (hits.keyboardUnreachable.length) out.keyboardUnreachable = hits.keyboardUnreachable;
      if (hits.dialogFocus.length) out.dialogFocus = hits.dialogFocus;
      if (hits.errorUnassociated.length) out.errorUnassociated = hits.errorUnassociated;
      if (hits.liveRegion.length) out.liveRegion = hits.liveRegion;
      for (const sc of out.probed ?? []) tested.add(sc);
      if (out.axe && !result.axe) result.axe = out.axe;
      const id = ids.state(stepPageId(journey.name, rec.n, def, typed), journey.name, rec.n);
      const sample = { id, name: `${journey.name} — ${rec.n}. ${rec.label}` };
      const given = consent;
      const write = (o: RunnerOutput): string | undefined =>
        writeRunnerSnapshot(
          opts.root,
          o,
          o.url,
          { ...sample, url: o.url, ...(storageState ? { auth: true } : {}) },
          {
            runner: "journey",
            journey: { name: journey.name, step: rec.n, action: def.action, keyboard },
            ...(given ? { consent: given } : {}),
          },
        );
      /** Report what was measured on a state, under its own name. */
      const report = (o: RunnerOutput, of: typeof sample, written: string | undefined): void => {
        const findings = toDynamicResult(o, o.url, opts.lang, JOURNEY_ENGINE).findings;
        for (const f of findings) f.sample = of;
        result.findings.push(...findings);
        if (!written) result.unsnapshotted.push(...findings);
      };
      addContexts(out, contexts, opts.lang);
      const written = write(out);
      report(out, sample, written);
      if (written) {
        rec.page = written;
        result.snapshots.push(written);
      }
      const left = gone.contexts.map(({ o, html }) => ({ o: withoutEntries(o, clean), html: cleanMarkup(html, clean) }));
      if (last && (left.length || before.length || Object.values(gone.hits).some((list) => list.length))) {
        const was = last.out;
        const alone = addContexts({ url: was.url, violations: [], reflow: { horizontalScroll: false } }, left, opts.lang);
        addContexts(was, left, opts.lang);
        for (const k of Object.keys(gone.hits) as (keyof JourneyHits)[]) {
          // Reported once on that state, by an earlier step or by its own probes.
          const known = (h: ProbeHit): boolean => !!was[k]?.some((x) => x.selector === h.selector && (KEYBOARD_HITS.includes(k) || x.detail === h.detail));
          const fresh = gone.hits[k].filter((h) => !known(h));
          if (fresh.length) was[k] = [...(was[k] ?? []), ...(alone[k] = fresh)];
        }
        if (before.length) was.dialogs = [...(was.dialogs ?? []), ...before];
        if (gone.cut.length) was.skipped = [...(was.skipped ?? []), ...withoutEntries(gone.cut, clean)];
        if (was.keyboardTrap?.length) was.probed = was.probed?.filter((sc) => sc !== "2.1.2");
        report(alone, last.sample, last.write(was));
      }
      last = { out, write, sample };
      if (!result.scanned.includes(out.url)) result.scanned.push(out.url);
      const done = [...left, ...contexts].map(({ o }) => o);
      const changes = done.filter((o) => changedSomething(o) || o.messages || o.form || o.reveals);
      if (changes.length) rec.contexts = changes;
      const any = (k: keyof JourneyHits): boolean => hits[k].length + gone.hits[k].length > 0;
      const observed = [
        ...(any("keyboardTrap") ? ["keyboard-trap"] : []),
        ...(any("keyboardUnreachable") ? ["keyboard-unreachable"] : []),
        ...(any("dialogFocus") ? ["dialog-focus"] : []),
        ...(done.some((o) => o.action === "focus" && imposedChange(o)) ? ["context-on-focus"] : []),
        ...(done.some((o) => o.action !== "focus" && imposedChange(o)) ? ["context-on-input"] : []),
        ...(any("errorUnassociated") ? ["error-unassociated"] : []),
        ...(any("liveRegion") ? ["live-region"] : []),
      ];
      if (observed.length) rec.observed = observed;
      if (stopped) return fail(rec, stopped);
      rec.status = "done";
      close(rec);
      opts.onStep?.(journey.name, rec);
    }
    record.status = "done";
    return record;
  } catch (e) {
    const open = record.steps.find((s) => s.status === "not-run");
    return open ? fail(open, `the browser failed: ${firstLine(e)}`) : record;
  } finally {
    await context.close().catch(() => {});
  }
}

/** The messages of a step, the errors shown far from the field it left among them, each with that field. One the
 *  page already showed is in none of the changes of the step. */
function withFar(messages: ActionMessage[], far: NonNullable<FormObservation["errors"]>, left: string): ActionMessage[] {
  const out = [...messages];
  for (const e of far) {
    const same = out.filter((m) => e.text.includes(m.text.replace(/…$/, "")) || m.text.includes(e.text));
    if (same.length) for (const m of same) m.left = left;
    else out.push({ selector: e.selector, text: e.text, at: 0, ...(e.region ? { region: e.region } : {}), ...(e.error ? { error: true } : {}), left });
  }
  return out;
}

/** What a record says in words. Everything else in it names a place or a kind. */
const WORDS = new Set([
  "name",
  "title",
  "focus",
  "from",
  "to",
  "why",
  "warning",
  "dialog",
  "text",
  "native",
  "reveals",
  "field",
  "left",
  "forward",
  "backward",
]);

/** A record without the values the journey typed. Addresses, selectors and raw captures are kept as the
 *  page has them. */
function withoutEntries<T>(record: T, clean: (text: string) => string, words = false): T {
  if (typeof record === "string") return (words ? clean(record) : record) as T;
  if (Array.isArray(record)) return record.map((x) => withoutEntries(x, clean, words)) as T;
  if (!record || typeof record !== "object") return record;
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, withoutEntries(v, clean, WORDS.has(k))])) as T;
}

/** The same for an excerpt of markup: its texts, never its tags. */
const cleanMarkup = (html: string, clean: (text: string) => string): string => html.replace(/(?<=>)[^<]+/g, clean);

const squeezed = (text: string): string => text.replace(/\s+/g, "");

/** Everything an accessibility tree names, in order. `whole`: what is not in it is not exposed. */
function exposedText(tree: AxNode | undefined): { text: string; whole: boolean } | undefined {
  if (!tree) return undefined;
  const names: string[] = [];
  let nodes = 0;
  const visit = (n: AxNode): void => {
    nodes++;
    names.push(n.name ?? "", n.value ?? "");
    n.children?.forEach(visit);
  };
  visit(tree);
  return { text: squeezed(names.join("")), whole: nodes < AX_MAX_NODES };
}

/** What only the replay finds, by the field it is recorded under. */
type JourneyHits = Record<"keyboardTrap" | "keyboardUnreachable" | "dialogFocus" | "errorUnassociated" | "liveRegion", ProbeHit[]>;
const noHits = (): JourneyHits => ({ keyboardTrap: [], keyboardUnreachable: [], dialogFocus: [], errorUnassociated: [], liveRegion: [] });
/** Found on the way to the control, before the action. */
const KEYBOARD_HITS: readonly (keyof JourneyHits)[] = ["keyboardTrap", "keyboardUnreachable"];

interface SeenContext {
  o: ContextObservation;
  html: string;
}

/** Record what a step did to a page on the state that holds its control, with what fails in it. */
function addContexts(out: RunnerOutput, seen: SeenContext[], lang: Lang): RunnerOutput {
  for (const { o, html } of seen) {
    out.contexts = [...(out.contexts ?? []), o];
    const change = imposedChange(o);
    if (!change) continue;
    const key = o.action === "focus" ? "contextOnFocus" : "contextOnInput";
    const detail = say(
      "journey-context-change",
      {
        control: o.name,
        on: o.action,
        change,
        action: o.by,
        from: o.before.url,
        title: o.before.title,
        to: o.opened ?? o.after.url,
        now: o.after.title,
        focus: o.after.focus,
      },
      lang,
    );
    out[key] = [...(out[key] ?? []), { selector: o.selector, html, detail }];
  }
  return out;
}

/** The success criterion the dialog observations are about; RGAA 12.8 is judged on it. */
const DIALOG_SC = "2.4.3";

/** What fails in one observation of a dialog. Escape doing nothing is not in there, and neither is
 *  a modal dialog that keeps the focus: RGAA 12.8.1 asks for exactly that. */
function dialogHits(o: DialogObservation, html: string, trigger: SeenDialog["trigger"], lang: Lang): ProbeHit[] {
  const out: ProbeHit[] = [];
  const at = { selector: o.selector, html };
  const params = { dialog: o.name, focus: o.focus, from: o.from, action: o.by };
  // A dialog that is not modal may leave the focus where it was, as long as Tab goes on into it.
  const next = o.modal === "no" && o.tab?.enters;
  if (o.event === "opened" && !o.kept && !next) out.push({ ...at, detail: say("journey-dialog-focus-in", params, lang) });
  if (o.modal !== "no" && o.tab?.left)
    out.push({ ...at, detail: say("journey-dialog-focus-out", { ...params, key: o.tab.left.key, to: o.tab.left.to }, lang) });
  if (o.event === "closed" && o.kept === false && trigger)
    out.push({ selector: trigger.selector, html: trigger.html, detail: say("journey-dialog-focus-return", { ...params, trigger: trigger.label }, lang) });
  return out;
}

/** Perform the step's action: with the keyboard on a focused target, else with the pointer. */
async function perform(page: Any, loc: Any, def: JourneyStep, pointer: boolean, timeout: number): Promise<void> {
  if (def.action === "press") {
    if (loc && pointer) await loc.press(def.key!, { timeout });
    else await page.keyboard.press(def.key!);
    return;
  }
  if (pointer && def.action !== "hover") {
    if (def.action === "click") await loc.click({ timeout });
    else if (def.action === "check") await loc.check({ timeout });
    else if (def.action === "fill") await loc.fill(def.value!, { timeout });
    else if (def.action === "select") await loc.selectOption(def.value!, { timeout });
    return;
  }
  if (def.action === "hover") {
    await loc.hover({ timeout });
    return;
  }
  const role = ((await active(page).catch(() => undefined))?.role ?? "") as string;
  if (def.action === "click") await page.keyboard.press(TOGGLE_ROLES.has(role) ? "Space" : "Enter");
  else if (def.action === "check") {
    if (!(await loc.isChecked().catch(() => false))) await page.keyboard.press("Space");
  } else if (def.action === "fill") {
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Delete");
    await page.keyboard.type(def.value!);
  }
  // A native <select> opens a popup the page cannot see; the option is chosen on the focused
  // control, which is what a keyboard user's arrow keys amount to.
  else if (def.action === "select") await loc.selectOption(def.value!, { timeout });
}
