// WHICH CONTROLS A FORM OWNS, AND WHETHER IT IS A SEARCH: one answer, for what a journey lets leave
// (src/held-writes.ts), what it reads of a form (src/journey-run.ts) and the forms that still have to be
// made to fail (src/form-errors.ts). A form let go as a search by one and asked to fail by another would
// be both.
//
// A FORM OWNS the native controls the browser gives it: those that stand in it, and those that name it
// with `form=`, wherever they are. One that stands in it and names another form is not its own. A
// component drawn with ARIA has no such attribute: it belongs to the form around it.
//
// A SEARCH has an entry of its own, and says what it is: it stands in a search zone, or all it asks to be
// written is of type `search`. Only what the form owns can say so. What merely stands in it, in a
// component or tied to another form, can only say that it asks for something else. In doubt, no search.
//
// The page describes its form (`FORM_SHAPE`), a capture is read for the same facts (`shapeIn`), and
// `isSearchForm` answers for both.
import { formOwner } from "./buttons.js";
import { type Doc, type El, ancestors, attr, descendants } from "./parse/html.js";

/** A control, as far as these questions go. `type` in lower case, empty when there is none. */
interface FormControl {
  tag: string;
  type: string;
}
export interface FormShape {
  /** A search zone holds the form. */
  zone: boolean;
  owned: FormControl[];
  /** What can be written in the form and is not its own. */
  others: FormControl[];
  /** The controls of the form that stand in a search zone inside it. */
  zoned: FormControl[];
}

const NATIVE = ["button", "fieldset", "input", "object", "output", "select", "textarea"];
const COMMANDS = new Set(["submit", "button", "reset", "image"]);
/** Is something entered or chosen in it? */
export const isEntry = ({ tag, type }: FormControl): boolean =>
  tag === "input" ? type !== "hidden" && !COMMANDS.has(type) : !["button", "fieldset", "object", "output"].includes(tag);
const CHOSEN = new Set(["search", "checkbox", "radio", "hidden", ...COMMANDS]);
/** Nothing is to be written in it, but the words of a search. */
const isPlain = ({ tag, type }: FormControl): boolean => (tag === "input" ? CHOSEN.has(type) : NATIVE.includes(tag) && tag !== "textarea");

export function isSearchForm({ zone, owned, others, zoned }: FormShape): boolean {
  if (!owned.some(isEntry)) return false;
  if (zone) return true;
  return (zoned.some(isEntry) || owned.some((c) => c.tag === "input" && c.type === "search")) && [...owned, ...others].every(isPlain);
}

const ZONE = "[role=search],search";
/** What can be written in, native or not. */
const WRITTEN = "input,textarea,select,[role=textbox],[contenteditable]:not([contenteditable=false])";

/** In the page: `__controls(form)`, the controls a form owns, and `__formShape(form)`. The form answers
 *  for its fields before it answers for itself, hence the native accessor (PRELUDE, src/probes.ts). A block
 *  with no form around it is given what stands in it: there a script does the sending. */
export const FORM_SHAPE = `
const __elements = __native('HTMLFormElement', 'elements');
const __controls = (f) => {
  const own = f.tagName === 'FORM' ? Array.from(__elements(f)) : [];
  const written = Array.from(f.querySelectorAll(${JSON.stringify(WRITTEN)})).filter((e) => !own.includes(e));
  return own.concat(written.filter((e) => !f.matches('form,[role=form]') || (${JSON.stringify(NATIVE)}.includes(e.localName) ? f.tagName !== 'FORM' && !e.form : e.parentElement.closest('form,[role=form]') === f)));
};
const __formShape = (f) => {
  const own = __controls(f);
  const as = (list) => list.map((e) => ({ tag: e.localName, type: (e.getAttribute('type') || '').trim().toLowerCase() }));
  return {
    zone: !!f.closest(${JSON.stringify(ZONE)}),
    owned: as(own),
    others: as(__roots(f).flatMap((tree) => Array.from(tree.querySelectorAll(${JSON.stringify(WRITTEN)}))).filter((e) => !own.includes(e))),
    zoned: as(own.filter((e) => { const z = e.closest(${JSON.stringify(ZONE)}); return !!z && f.contains(z); })),
  };
};
`;

const isZone = (e: El): boolean => e.tag === "search" || attr(e, "role") === "search";
export const isForm = (e: El): boolean => e.tag === "form" || attr(e, "role") === "form";
const isWidget = (e: El): boolean =>
  !NATIVE.includes(e.tag) && (attr(e, "role") === "textbox" || (attr(e, "contenteditable") !== undefined && attr(e, "contenteditable") !== "false"));
const asControl = (e: El): FormControl => ({ tag: e.tag, type: (attr(e, "type") ?? "").trim().toLowerCase() });

/** The form that owns a control of a document; undefined when none does. */
export function formOf(e: El, doc: Pick<Doc, "byId">): El | undefined {
  if (!NATIVE.includes(e.tag)) return ancestors(e).find(isForm);
  return formOwner(e, doc) ?? (attr(e, "form") === undefined ? ancestors(e).find((a) => attr(a, "role") === "form") : undefined);
}

/** The controls of a document, by the form that owns them, in document order. */
export function controlsByForm(elements: readonly El[], doc: Pick<Doc, "byId">): Map<El, El[]> {
  const out = new Map<El, El[]>();
  for (const e of elements) {
    if (!NATIVE.includes(e.tag) && !isWidget(e)) continue;
    const form = formOf(e, doc);
    if (form) out.set(form, [...(out.get(form) ?? []), e]);
  }
  return out;
}

export function shapeIn(form: El, own: readonly El[]): FormShape {
  const written = descendants(form).filter((e) => ["input", "textarea", "select"].includes(e.tag) || isWidget(e));
  return {
    zone: [form, ...ancestors(form)].some(isZone),
    owned: own.map(asControl),
    others: written.filter((e) => !own.includes(e)).map(asControl),
    zoned: own
      .filter((e) => {
        const up = ancestors(e);
        return up.includes(form) && up.slice(0, up.indexOf(form)).some(isZone);
      })
      .map(asControl),
  };
}
