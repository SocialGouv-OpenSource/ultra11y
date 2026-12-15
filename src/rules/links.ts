// Theme 6 / 7 — Links & buttons: accessible-name presence (empty-name + icon-only).
import type { Doc, El } from "../parse/html.js";
import { attr, boundAttr, hasAttr, hasBoundAttr, hasDynamicSpread, ancestors, descendants, visibleText } from "../parse/html.js";
import { isIntrinsic } from "../parse/jsx-bridge.js";
import { buttonFunction, isButton, isFormButton, isImageButton, roleOf } from "../buttons.js";
import { isLink } from "../links.js";
import {
  accessibleName,
  mayInjectContent,
  isFormField,
  controlLabel,
  labelsOf,
  isHiddenFromAT,
  isNameExempt,
  primaryLabelText,
  visibleLabelText,
} from "../name.js";
import { hiddenInSource } from "../exposure.js";
import type { Rule, RuleFinding } from "./rule.js";

function hasIconChild(el: El): boolean {
  return descendants(el).some((d) => {
    if (d.tag === "img") {
      const a = attr(d, "alt");
      return a === undefined || a.trim() === "";
    }
    if (d.tag === "svg") {
      const titled = descendants(d).some((x) => x.tag === "title" && visibleText(x));
      return !titled && !(attr(d, "aria-label") ?? "").trim();
    }
    if (d.tag === "i") return /(^|\s|-)(icon|fa|glyphicon|material-icons)/.test((attr(d, "class") ?? "").toLowerCase());
    return false;
  });
}

/** Is the `<map>` of an area wired to an image? An area in a map no `<img usemap>` references
 *  renders nothing and is in no focus order. */
function isLiveArea(el: El, doc: Doc): boolean {
  const map = ancestors(el).find((a) => a.tag === "map");
  const name = (attr(map ?? el, "name") ?? "").trim();
  if (!map || !name || name.includes("{")) return false;
  return doc.elements.some((e) => e.tag === "img" && (attr(e, "usemap") ?? "").trim() === `#${name}`);
}

/** HTML lets one area of a map leave its alt empty when another leads to the same address with a
 *  text: a shape drawn in two parts is one destination. */
function isSecondPart(el: El): boolean {
  const map = ancestors(el).find((a) => a.tag === "map");
  return (
    attr(el, "alt") === "" &&
    !!map &&
    descendants(map).some((o) => o !== el && o.tag === "area" && attr(o, "href") === attr(el, "href") && (attr(o, "alt") ?? "").trim() !== "")
  );
}

/** The clickable zones of an image map (`<area href>`) with no text alternative. Test 1.1.2 names
 *  them, and 6.2.1 asks about « l'élément <a> (ou d'un élément pourvu d'un attribut WAI-ARIA
 *  role=link) »: RGAA charges the missing alternative once, under 1.1. A neutral zone (no `href`)
 *  needs one only if it informs, which is for the judge. `titleOnly`: the browser names it from its
 *  title, which 1.1.2 does not list. */
export function unnamedAreas(doc: Doc): { el: El; live: boolean; titleOnly: boolean }[] {
  return doc.elements
    .filter((el) => el.tag === "area" && hasAttr(el, "href") && accessibleName(el, doc) === "" && !hasDynamicSpread(el) && !isSecondPart(el))
    .map((el) => ({ el, live: isLiveArea(el, doc), titleOnly: (attr(el, "title") ?? "").trim() !== "" }));
}

/** An exposed link that provably has no accessible name: the failure RGAA 6.2.1 describes, whose
 *  method reads « l'élément <a> (ou un élément pourvu d'un attribut WAI-ARIA role=link) ». Shared
 *  with images.ts, so an image is only ever left to its link when a rule below really reports that
 *  link. A custom element may draw its name in a shadow tree the DOM does not hold. */
export function isUnnamedLink(el: El, doc: Doc): boolean {
  return isLink(el) && !el.tag.includes("-") && isUnnamed(el, doc);
}

/** The same for a button, `<input type="image">` excepted: the link and the button are the two
 *  controls whose only image gives them their name. A `<button role="link">` is a link. */
export function isUnnamedButton(el: El, doc: Doc): boolean {
  return isButton(el) && !isImageButton(el) && roleOf(el) !== "link" && isUnnamed(el, doc);
}

function isUnnamed(el: El, doc: Doc): boolean {
  if (isNameExempt(el, doc)) return false; // not exposed, or explicitly presentational
  if (accessibleName(el, doc) !== "") return false;
  return !mayInjectContent(el); // name supplied by a <slot>/child component
}

const linkEmptyName: Rule = {
  id: "link-empty-name",
  criteria: ["2.4.4"],
  severity: "bloquant",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      if (!isUnnamedLink(el, doc)) continue;
      if (hasIconChild(el)) continue; // handled by icon-only-control-unnamed
      out.push({
        criteriaId: "2.4.4",
        el,
        msgId: "link-empty-name",
      });
    }
    return out;
  },
};

// The WCAG half of an image-map zone with no alternative: 2.4.4 here, beside its 1.1.1 in images.ts.
// The pack maps this id to no criterion, since 1.1.2 already charges the zone.
const areaLinkEmptyName: Rule = {
  id: "area-link-empty-name",
  criteria: ["2.4.4"],
  severity: "bloquant",
  exposure: "at",
  run: (doc) =>
    unnamedAreas(doc)
      .filter((a) => a.live && !a.titleOnly && !isNameExempt(a.el, doc))
      .map(({ el }) => ({ criteriaId: "2.4.4", el, msgId: "area-alt-missing" })),
};

// Which criterion owns the name is buttonFunction()'s answer, never the tag's or the icon's: a
// button the form acts on is RGAA 11.9's, one a script drives is 7.1's (src/buttons.ts). The two
// rules below and the icon-only one partition the unnamed buttons, so one missing name is one
// finding.
const buttonEmptyName: Rule = {
  id: "button-empty-name",
  criteria: ["4.1.2"],
  severity: "bloquant",
  exposure: "at",
  run: (doc) =>
    doc.elements
      .filter((el) => isUnnamedButton(el, doc) && !isFormButton(el, doc) && !hasIconChild(el)) // icon: icon-only-control-unnamed
      .map((el) => ({ criteriaId: "4.1.2", el, msgId: "button-empty-name", params: { fn: buttonFunction(el, doc) } })),
};

const formButtonEmptyName: Rule = {
  id: "form-button-empty-name",
  criteria: ["4.1.2"],
  severity: "bloquant",
  exposure: "at",
  run: (doc) =>
    doc.elements
      .filter((el) => isUnnamedButton(el, doc) && isFormButton(el, doc))
      .map((el) => ({
        criteriaId: "4.1.2",
        el,
        msgId: hasIconChild(el) ? "icon-only-control-unnamed" : "button-empty-name",
        params: { kind: "button", fn: buttonFunction(el, doc) },
      })),
};

// An <input type="image"> with no name fails WCAG twice, like the image of an unnamed link: 1.1.1
// (input-image-alt-missing) and 4.1.2 here. RGAA charges it once: test 1.1.3 asks whether « chaque
// bouton de type image » HAS an alternative, where 11.9.1 only reads the alt « s'il est présent ».
// So the pack maps this id to no criterion.
const imageButtonEmptyName: Rule = {
  id: "image-button-empty-name",
  criteria: ["4.1.2"],
  severity: "bloquant",
  exposure: "at",
  run: (doc) =>
    doc.elements.filter((el) => isImageButton(el) && isUnnamed(el, doc)).map((el) => ({ criteriaId: "4.1.2", el, msgId: "input-image-alt-missing" })),
};

const iconOnlyControlUnnamed: Rule = {
  id: "icon-only-control-unnamed",
  criteria: ["2.4.4", "4.1.2"],
  severity: "bloquant",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      const link = isUnnamedLink(el, doc);
      if (!link && !(isUnnamedButton(el, doc) && !isFormButton(el, doc))) continue; // a form button: form-button-empty-name
      if (!hasIconChild(el)) continue;
      out.push({
        criteriaId: link ? "2.4.4" : "4.1.2",
        el,
        msgId: "icon-only-control-unnamed",
        params: link ? { kind: "link" } : { kind: "button", fn: buttonFunction(el, doc) },
      });
    }
    return out;
  },
};

// A link/button whose ONLY accessible name comes from the title attribute. `title` is
// restituted unreliably (hover only — not on touch, often not by keyboard/AT), so a control
// named solely by it is effectively unlabeled in practice. (link-empty-name/button-empty-name
// skip these because title technically yields a name, so this rule covers the gap.)
const controlNameTitleOnly: Rule = {
  id: "control-name-title-only",
  criteria: ["4.1.2"],
  severity: "mineur",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      const link = el.tag === "a" && hasAttr(el, "href");
      const field = !link && !isButton(el) && isFormField(el);
      if (!link && !isButton(el) && !field) continue;
      if (isNameExempt(el, doc)) continue; // not exposed, or explicitly presentational
      const title = (attr(el, "title") ?? "").trim();
      if (!title || title.includes("{")) continue; // no title, or dynamic value
      if (hasAttr(el, "aria-label") || hasAttr(el, "aria-labelledby")) continue; // named by ARIA, title is supplementary
      if (mayInjectContent(el)) continue; // name may come from a <slot>/child component
      if (el.tag === "input" && (attr(el, "type") ?? "").trim().toLowerCase() === "image" && (boundAttr(el, "alt") ?? "").trim()) continue;
      if (el.tag === "input" && (attr(el, "value") ?? "").trim()) continue; // value names the button
      if (el.tag === "input" && ["submit", "reset"].includes((attr(el, "type") ?? "").trim().toLowerCase())) continue; // UA default name
      // A form field is title-only precisely when its resolved label comes from title (a
      // for=/wrapping/aria label wins over title in controlLabel, so via!=="title" means it
      // is otherwise named or unlabeled — control-label-missing's job, not this rule's).
      if (field && controlLabel(el, doc).via !== "title") continue;
      const hasContentName =
        visibleText(el).trim() !== "" ||
        descendants(el).some(
          (d) =>
            (d.tag === "img" && (attr(d, "alt") ?? "").trim() !== "") ||
            (d.tag === "svg" && descendants(d).some((x) => x.tag === "title" && visibleText(x).trim() !== "")),
        );
      if (!field && hasContentName) continue; // visible text / named image already provides the name (fields have no content name)
      out.push({
        criteriaId: "4.1.2",
        el,
        msgId: "control-name-title-only",
        params: { kind: link ? "link" : field ? "field" : "button" },
      });
    }
    return out;
  },
};

/** Normalise for the label-in-name comparison: case, punctuation and whitespace are not
 *  what voice control matches on. */
const normalizeName = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// WCAG 2.5.3 Label in Name: when a control shows a visible text label, that text must be
// CONTAINED in its accessible name. A voice-control user says what they see ("click Send");
// if the accessible name is "Submit", the command silently does nothing. Only reported when
// both halves are literal text — a dynamic name proves nothing either way.
// Three populations, three rule ids, because three different RGAA tests own them: a LINK's
// name is 6.1.5 (« le nom accessible du lien contient-il au moins l'intitulé visible ? »), a
// form button's 11.9.2, and a scripted component's 7.1.3. One id for links and widgets alike
// made a plain link's mismatch a decisive NC of 7.1, a criterion about scripts.
type LabelInNameScope = "control" | "form" | "link";
function labelInNameMismatchFindings(doc: Doc, scope: LabelInNameScope): RuleFinding[] {
  const out: RuleFinding[] = [];
  for (const el of doc.elements) {
    if (!isIntrinsic(el.tag)) continue;
    const role = (attr(el, "role") ?? "").trim().toLowerCase();
    // An explicit widget role overrides the link semantics of the element carrying it.
    const link = (el.tag === "a" && hasAttr(el, "href") && (!role || role === "link")) || role === "link";
    if (!link && !isButton(el) && !["button", "menuitem", "tab", "checkbox", "radio", "switch"].includes(role)) continue;
    if (link !== (scope === "link")) continue;
    if (!link && isFormButton(el, doc) !== (scope === "form")) continue;
    if (isNameExempt(el, doc)) continue;
    // The override must be a LITERAL aria-label: aria-labelledby points at text elsewhere
    // in the page, which the visible label may legitimately extend rather than contradict.
    const ariaLabel = (attr(el, "aria-label") ?? "").trim();
    if (!ariaLabel || ariaLabel.includes("{")) continue;
    if (hasAttr(el, "aria-labelledby")) continue; // labelledby wins over aria-label; different question
    const visible = visibleLabelText(el, doc);
    if (!visible || visible.includes("{")) continue;
    // A one- or two-character run ("X", "OK", "→") is a glyph, not a label a voice-control
    // user would speak — 2.5.3 is about VISIBLE LABEL TEXT, and comparing glyphs to names
    // manufactures noise.
    if (visible.length < 3) continue;
    if (mayInjectContent(el)) continue; // the visible text may come from a slot/component
    const name = normalizeName(ariaLabel);
    const label = normalizeName(visible);
    if (!label || !name || name.includes(label)) continue;
    out.push({
      criteriaId: "2.5.3",
      el,
      msgId: "label-in-name-mismatch",
      params: { visible, name: ariaLabel },
    });
  }
  return out;
}

const labelInNameMismatch: Rule = {
  id: "label-in-name-mismatch",
  criteria: ["2.5.3"],
  severity: "majeur",
  exposure: "at",
  run: (doc) => labelInNameMismatchFindings(doc, "control"),
};

const formLabelInNameMismatch: Rule = {
  id: "form-label-in-name-mismatch",
  criteria: ["2.5.3"],
  severity: "majeur",
  exposure: "at",
  run: (doc) => labelInNameMismatchFindings(doc, "form"),
};

// RGAA 11.2.5 (condition 1) / WCAG 2.5.3 for FORM FIELDS. A field's visible label is not its own
// content but the <label> associated with it (by `for`, or by wrapping); when a literal
// aria-label replaces that label, the name must still contain it. egapro#4919 shipped exactly
// this: a file input named « Sélectionner des fichiers » under a label asking for the CSE
// opinion — a screen-reader user hears a generic control, a voice-control user cannot say what
// they see. Same conservatism as the three rules above: literal text on both sides, no
// aria-labelledby (which wins over aria-label and is a different question), no spread, labels
// of a glyph's length are symbols (a particular case of 11.2.5), hidden labels or fields prove
// nothing.
const fieldLabelInNameMismatch: Rule = {
  id: "field-label-in-name-mismatch",
  criteria: ["2.5.3"],
  severity: "majeur",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      if (!isFormField(el) || hiddenInSource(el, doc) || hasDynamicSpread(el)) continue;
      const ariaLabel = (attr(el, "aria-label") ?? "").trim();
      if (!ariaLabel || ariaLabel.includes("{") || hasAttr(el, "aria-labelledby") || hasBoundAttr(el, "aria-labelledby")) continue;
      // A computed id may be held by another element at runtime: no comparison is drawn from it.
      const label = labelsOf(el, doc).find((l) => !(attr(l, "for") ?? "").includes("{"));
      if (!label || isHiddenFromAT(label, doc)) continue;
      // A child component or slot may render more label text than the parse can see.
      if (descendants(label).some((d) => d.tag === "slot" || (d.tag !== "#fragment" && !isIntrinsic(d.tag)))) continue;
      const visible = primaryLabelText(label, doc);
      if (!visible || visible.includes("{") || visible.length < 3) continue;
      const name = normalizeName(ariaLabel);
      const intitule = normalizeName(visible);
      if (!intitule || !name || name.includes(intitule)) continue;
      out.push({ criteriaId: "2.5.3", el, msgId: "field-label-in-name-mismatch", params: { visible, name: ariaLabel } });
    }
    return out;
  },
};

const linkLabelInNameMismatch: Rule = {
  id: "link-label-in-name-mismatch",
  criteria: ["2.5.3"],
  severity: "majeur",
  exposure: "at",
  run: (doc) => labelInNameMismatchFindings(doc, "link"),
};

export const linksRules: Rule[] = [
  linkEmptyName,
  areaLinkEmptyName,
  buttonEmptyName,
  formButtonEmptyName,
  imageButtonEmptyName,
  iconOnlyControlUnnamed,
  controlNameTitleOnly,
  labelInNameMismatch,
  formLabelInNameMismatch,
  linkLabelInNameMismatch,
  fieldLabelInNameMismatch,
];
