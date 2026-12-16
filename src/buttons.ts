// WHAT A BUTTON DOES, AND WHICH RGAA THEME OWNS ITS NAME (#249).
//
// Two official criteria ask about the name of a button: 11.9 « dans chaque formulaire, l'intitulé
// de chaque bouton est-il pertinent ? » and 7.1, the components a script drives. Both can read a
// <button> that sits in a <form>, so « is it in a form? » does not settle it. The glossary does:
//
//   • « Image porteuse d'information », note 2: a button « contrôlé par son type, par exemple, le
//     type submit ou reset, et fait partie d'un formulaire » goes to the forms theme; one
//     « contrôlé par un dispositif JavaScript » goes to the scripts theme;
//   • « Le nom, le rôle, la valeur… »: « les boutons (balises <button> ou <input type="button">)
//     lorsqu'ils sont contrôlés via JavaScript sont à évaluer avec le critère 7.1 ».
//
// So a form button is one the form itself acts on. A type="button" does nothing without a script,
// wherever it sits, and neither does a submit that no form owns.
//
// This is the ONE place that answers it, for every rule, the harvest and axe's findings.
import { isAxeCommandNode, isAxeLinkNode } from "./axe-map.js";
import type { Doc, El } from "./parse/html.js";
import { ancestors, attr, boundAttr, hasAttr, hasBoundAttr } from "./parse/html.js";
import { parseSource } from "./parse/source.js";

export const roleOf = (el: El): string => (attr(el, "role") ?? "").trim().toLowerCase().split(/\s+/)[0] ?? "";
const typeOf = (el: El): string => (attr(el, "type") ?? "").trim().toLowerCase();
const BUTTON_INPUT_TYPES = new Set(["submit", "reset", "button", "image"]);

/** « Bouton (formulaire) »: the three HTML button forms the glossary lists, and role="button". */
export function isButton(el: El): boolean {
  if (el.tag === "button" || roleOf(el) === "button") return true;
  return el.tag === "input" && BUTTON_INPUT_TYPES.has(typeOf(el));
}

/** `<input type="image">`: its missing name is a missing text alternative, which test 1.1.3 asks
 *  about by name, in a form or not. */
export const isImageButton = (el: El): boolean => el.tag === "input" && typeOf(el) === "image";

/** The HTML form owner of a control: the `form` attribute first (a dangling id means NO owner, even
 *  inside another form), then the closest `<form>`. `undefined` is deliberately undecidable: a
 *  dynamic `form={...}` / `:form="..."` binding names a form the parse cannot resolve. */
export function formOwner(el: El, doc: Pick<Doc, "byId">): El | null | undefined {
  const literal = attr(el, "form");
  if (literal === undefined && hasBoundAttr(el, "form")) return undefined;
  if (literal !== undefined) {
    const explicit = literal.trim();
    if (explicit.includes("{")) return undefined;
    if (!explicit) return null;
    const owner = doc.byId.get(explicit);
    return owner?.tag === "form" ? owner : null;
  }
  return ancestors(el).find((ancestor) => ancestor.tag === "form") ?? null;
}

/** Does it belong to a « formulaire » as the glossary defines one: `<form>`, or role="form"? In a
 *  component source, an EXPLICIT submit or reset does too: its form is in the file that uses it. */
function inForm(el: El, doc: Doc): boolean {
  if (formOwner(el, doc)) return true;
  if (hasAttr(el, "form") || hasBoundAttr(el, "form")) return false;
  return ancestors(el).some((a) => roleOf(a) === "form") || (doc.kind !== "html" && ["submit", "reset"].includes(typeOf(el)));
}

// States only a script can keep true: a submit that opens a menu is driven by that script,
// whatever default type it forgot to override. `aria-haspopup="false"` is the value of its absence:
// it declares that nothing opens, and takes nothing from the action of the type.
const SCRIPTED_STATES = ["aria-expanded", "aria-haspopup", "aria-pressed"];
const declaresScript = (el: El): boolean =>
  SCRIPTED_STATES.some((name) => {
    const value = boundAttr(el, name);
    return value !== undefined && !(name === "aria-haspopup" && /^\{?\s*["']?false["']?\s*\}?$/i.test(value.trim()));
  });

/** The action the element's own type gives it inside a form, or undefined when only a script can
 *  give it one (type="button", role="button", a menuitem/tab role, a scripted state). */
function nativeAction(el: El): "submit" | "reset" | undefined {
  if (el.tag !== "button" && el.tag !== "input") return undefined;
  const role = roleOf(el);
  if (role && role !== "button") return undefined;
  if (declaresScript(el)) return undefined;
  const type = typeOf(el);
  if (type === "reset") return "reset";
  if (el.tag === "input") return type === "submit" || type === "image" ? "submit" : undefined;
  return type === "button" ? undefined : "submit"; // HTML: a missing or invalid type is a submit
}

/** What activates the button: the form it submits or resets, a script inside a form, or a script
 *  with no form at all. */
export type ButtonFunction = "submit" | "reset" | "form-script" | "script";
export function buttonFunction(el: El, doc: Doc): ButtonFunction {
  const within = inForm(el, doc);
  return (within && nativeAction(el)) || (within ? "form-script" : "script");
}

/** A button whose name RGAA 11.9 owns. Every other button's is 7.1's. */
export function isFormButton(el: El, doc: Doc): boolean {
  if (!isButton(el)) return false;
  const fn = buttonFunction(el, doc);
  return fn === "submit" || fn === "reset";
}

const AXE_BUTTON_RULES = new Set(["button-name", "input-button-name"]);

/** The rule id an axe violation is recorded under. axe has one rule per TAG, the RGAA one criterion
 *  per FUNCTION: the same `button-name` is 11.9 on a submit and 7.1 on a menu button, so a form
 *  button gets its own id. The element is found again in `doc`, the DOM or the page axe read. When
 *  it cannot be (a served URL, a changed page), the node's own markup and selector answer. */
export function axeFindingRuleId(axeRule: string, html: string | undefined, selector: string, doc?: Doc): string {
  const id = `axe:${isAxeLinkNode(axeRule, html) ? "link-name" : isAxeCommandNode(axeRule, html) ? "button-name" : axeRule}`;
  const markup = (html ?? "").trim();
  const openTag = /^<[^>]*>/.exec(markup)?.[0];
  if (!AXE_BUTTON_RULES.has(axeRule) || !openTag) return id;
  const formId = "axe:form-button-name";
  if (doc) {
    const buttons = doc.elements.filter(isButton);
    // axe truncates a long outerHTML to its opening tag, so the whole markup is tried first.
    for (const needle of [markup, openTag]) {
      const found = new Set(buttons.filter((el) => doc.source.startsWith(needle, el.start)).map((el) => isFormButton(el, doc)));
      if (found.size === 1) return found.has(true) ? formId : id;
    }
  }
  const el = parseSource(markup, "node.html").elements[0];
  if (!el || !nativeAction(el)) return id;
  const tied = ["submit", "reset"].includes(typeOf(el)) || hasAttr(el, "form") || /(^|[\s>])form(?![\w-])/.test(selector);
  return tied ? formId : id;
}
