// CHANGES OF CONTEXT (#256): what an action on a control did to the page, and which of it RGAA 7.4.1
// asks the user to be warned about, or to have asked for.
//
// The test accepts three things: « L'utilisateur est averti par un texte de l'action du script et du
// type de changement avant son déclenchement », an explicit button, an explicit link. The glossary
// lists what a change of context is: « l'ouverture d'une nouvelle fenêtre, le déplacement du focus
// sur un composant différent, le déplacement vers une nouvelle page (y compris tout ce qui, pour
// l'utilisateur, aurait l'air d'un déplacement vers une autre page) ou la réorganisation
// significative du contenu d'une page », and adds that « un changement de contenu n'est pas toujours
// un changement de contexte ».
//
// PROVED HERE: a page, a window or a focus that changed although the user only took the focus,
// typed or chose. It stays a candidate, since the warning may be written where nobody looked.
// LEFT TO JUDGE: whether a text that warns says enough, whether a button is explicit, whether
// content rearranged in place is « significative ». A list updated in place is recorded as that and
// nothing more, and whether it is announced is 7.5's question.
import type { JourneyStep } from "./journey.js";
import { isDisabled } from "./exposure.js";
import { type El, ancestors, attr } from "./parse/html.js";
import type { ContextAction, ContextObservation, RenderSignals } from "./types.js";

/** Roles whose activation chooses a value. */
export const TOGGLE_ROLES = new Set(["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio", "option"]);
const ENTRY_ROLES = new Set(["textbox", "searchbox", "combobox", "listbox", "spinbutton", "slider"]);
/** Keys that type, or go through the values of a field. */
const VALUE_KEYS = /^(?:.|Space|Backspace|Delete|Home|End|PageUp|PageDown|Arrow\w+)$/;

/** What a step asks of the control it acts on. `command`: a button or a link by its element. */
export function actionOf(def: Pick<JourneyStep, "action" | "key">, control: { role: string; command: boolean }): ContextAction {
  const { role, command } = control;
  if (def.action === "hover") return "hover";
  if (def.action === "fill") return "input";
  if (def.action === "select" || def.action === "check") return "selection";
  if (def.key === "Tab" || def.key === "Shift+Tab") return "focus";
  if (command) return "activation";
  if (def.action === "click") return TOGGLE_ROLES.has(role) ? "selection" : ENTRY_ROLES.has(role) ? "focus" : "activation";
  if (!def.key || !VALUE_KEYS.test(def.key)) return "activation";
  return TOGGLE_ROLES.has(role) ? "selection" : ENTRY_ROLES.has(role) ? "input" : "activation";
}

/** The part of an address that names a page: not its query, which a search rewrites as it filters. */
const place = (url: string): string => {
  try {
    const u = new URL(url);
    return u.origin + u.pathname + (/^#!?\//.test(u.hash) ? u.hash.split("?")[0] : "");
  } catch {
    return url;
  }
};

/** Is it another page now? Loaded anew, or shown as one: another address AND another title. */
export const isAnotherPage = (o: Pick<ContextObservation, "loaded" | "before" | "after">): boolean =>
  !!o.loaded || (place(o.before.url) !== place(o.after.url) && o.before.title !== o.after.title);

/** The change of context nobody asked for and no text near the control announces; undefined when
 *  there is none. Pressing a button, following a link and Enter are asking for it. */
export function imposedChange(o: ContextObservation): "page" | "window" | "focus" | undefined {
  if (o.action === "activation" || o.action === "hover" || o.warning) return undefined;
  return isAnotherPage(o) ? "page" : o.opened !== undefined ? "window" : o.moved ? "focus" : undefined;
}

/** Was the control used? Taking its focus, or passing over it, is looking at it. */
export const isOperated = (o: Pick<ContextObservation, "action">): boolean => o.action !== "focus" && o.action !== "hover";

/** Did anything at all change? */
export const changedSomething = (o: ContextObservation): boolean =>
  isAnotherPage(o) || o.opened !== undefined || !!o.moved || o.dialog !== undefined || o.content !== undefined || o.before.url !== o.after.url;

// ---- which fields still have to be tried ------------------------------------------------------

const NO_VALUE = new Set(["hidden", "submit", "button", "reset", "image"]);

/** The controls that hold a value, in document order. A disabled one cannot be acted on. */
function valueFields(elements: readonly El[]): El[] {
  return elements.filter((e) => {
    if (attr(e, "disabled") !== undefined || isDisabled(e) || attr(e, "aria-disabled") === "true") return false;
    if (e.tag === "input") return !NO_VALUE.has((attr(e, "type") ?? "").toLowerCase());
    if (e.tag === "select" || e.tag === "textarea") return true;
    const role = attr(e, "role")?.trim().split(/\s+/)[0] ?? "";
    return /^(?:true|plaintext-only|)$/.test(attr(e, "contenteditable") ?? "false") || ENTRY_ROLES.has(role) || /^(?:checkbox|radio|switch)$/.test(role);
  });
}

/** Version of `scripts.json` from which `change` and `input` listeners are recorded. */
const VALUE_EVENTS_SINCE = 2;
/** What a user does to a field that a script can listen to. */
const FIELD_EVENT = /^(?:change|input|beforeinput|search|focus(?:in|out)?|blur|key\w+|(?:dbl|aux)?click|(?:mouse|pointer)(?:down|up)|touch(?:start|end))$/;

/** Is it PROVED that no script listens to this field? Every listener has to have been read (CDP), and
 *  none may sit on the field, on what holds it, or on the document. */
function isUnheard(field: El, elements: readonly El[], scripts: RenderSignals["scripts"]): boolean {
  if (scripts?.collected !== "cdp" || scripts.v < VALUE_EVENTS_SINCE || scripts.truncated || scripts.invalid) return false;
  const reacts = (events: readonly string[]): boolean => events.some((e) => FIELD_EVENT.test(e));
  const heard = [...(scripts.listeners ?? []), ...(scripts.inline ?? []).map((l) => ({ ...l, events: l.attrs.map((a) => a.slice(2)) }))].filter((l) =>
    reacts(l.events),
  );
  if (scripts.delegated?.some((d) => reacts(d.events))) return false;
  const around = new Set([field, ...ancestors(field)]);
  // A listener on an element that is not in this document, or not the one recorded, proves nothing.
  return heard.every((l) => elements[l.i]?.tag === l.tag && !around.has(elements[l.i]!));
}

/** The fields whose value a script may act on: what each of them does has to be tried to be known. */
export function reactiveFields(elements: readonly El[], scripts: RenderSignals["scripts"]): El[] {
  const runs = elements.some((e) => e.tag === "script" || Object.keys(e.attribs).some((a) => /^on/i.test(a)));
  return runs ? valueFields(elements).filter((e) => !isUnheard(e, elements, scripts)) : [];
}
