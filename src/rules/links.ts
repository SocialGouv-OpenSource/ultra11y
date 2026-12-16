// Theme 6 / 7 — Links & buttons: accessible-name presence (empty-name + icon-only).
import type { Doc, El } from "../parse/html.js";
import { attr, boundAttr, hasAttr, hasBoundAttr, hasDynamicSpread, ancestors, descendants, textContent, visibleText } from "../parse/html.js";
import { isIntrinsic } from "../parse/jsx-bridge.js";
import { buttonFunction, isButton, roleOf } from "../buttons.js";
import { controlOwner, equivalentControl, isLink } from "../links.js";
import {
  accessibleName,
  mayInjectContent,
  isFormField,
  controlLabel,
  labelsOf,
  isHiddenFromAT,
  isNameExempt,
  type LabelRun,
  primaryLabelRuns,
  visibleLabelRuns,
} from "../name.js";
import { hiddenInSource } from "../exposure.js";
import { type Rule, type RuleFinding, selectorOf } from "./rule.js";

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
  return controlOwner(el, doc) === "link" && !el.tag.includes("-") && isUnnamed(el, doc);
}

/** The same for a button, `<input type="image">` excepted: the link and the button are the two
 *  controls whose only image gives them their name. Which of the two a control is, and what it is
 *  charged to, is `controlOwner`'s answer: an `<a href role="button">` is one of these. */
export function isUnnamedButton(el: El, doc: Doc): boolean {
  const owner = controlOwner(el, doc);
  return (owner === "form" || (owner === "script" && (isButton(el) || isLink(el)))) && isUnnamed(el, doc);
}
/** An unnamed button a script drives, which the two rules below share. A menu item has its own rule. */
const isUnnamedScriptButton = (el: El, doc: Doc): boolean =>
  controlOwner(el, doc) === "script" && !roleOf(el).startsWith("menuitem") && isUnnamedButton(el, doc);

/** The named control that does what this one does, as a finding records it. */
export function equivalentOf(el: El, doc: Doc): Required<RuleFinding>["equivalent"] | undefined {
  const twin = equivalentControl(el, doc);
  return twin && { selector: selectorOf(twin), line: twin.line, name: accessibleName(twin, doc).trim().slice(0, 80) };
}
/** The same, for what axe-core says of the same button. */
export const equivalentForAxe = (ruleId: string, el: El | undefined, doc: Doc | undefined): Pick<RuleFinding, "equivalent"> => {
  const equivalent = el && doc && /^axe:(input-)?button-name$/.test(ruleId) ? equivalentOf(el, doc) : undefined;
  return equivalent ? { equivalent } : {};
};
/** One unnamed button of 7.1, with the control that may stand in for it. */
function scriptButton(el: El, doc: Doc): Omit<RuleFinding, "msgId"> {
  const equivalent = equivalentOf(el, doc);
  return {
    criteriaId: "4.1.2",
    el,
    params: {
      kind: "button",
      fn: buttonFunction(el, doc),
      ...(equivalent ? { twin: equivalent.name, twinSelector: equivalent.selector, twinLine: equivalent.line } : {}),
    },
    ...(equivalent ? { equivalent } : {}),
  };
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

// Which criterion owns the name is controlOwner()'s answer, never the tag's or the icon's: a button
// the form acts on is RGAA 11.9's, one a script drives is 7.1's (src/links.ts). The two rules below,
// the icon-only one and menuitem-empty-name partition the unnamed buttons, so one missing name is
// one finding.
const buttonEmptyName: Rule = {
  id: "button-empty-name",
  criteria: ["4.1.2"],
  severity: "bloquant",
  exposure: "at",
  run: (doc) =>
    doc.elements
      .filter((el) => isUnnamedScriptButton(el, doc) && !hasIconChild(el)) // icon: icon-only-control-unnamed
      .map((el) => ({ msgId: "button-empty-name", ...scriptButton(el, doc) })),
};

const formButtonEmptyName: Rule = {
  id: "form-button-empty-name",
  criteria: ["4.1.2"],
  severity: "bloquant",
  exposure: "at",
  run: (doc) =>
    doc.elements
      .filter((el) => controlOwner(el, doc) === "form" && isUnnamed(el, doc))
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
    doc.elements
      .filter((el) => controlOwner(el, doc) === "image" && isUnnamed(el, doc))
      .map((el) => ({ criteriaId: "4.1.2", el, msgId: "input-image-alt-missing" })),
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
      if (!link && !isUnnamedScriptButton(el, doc)) continue; // a form button: form-button-empty-name
      if (!hasIconChild(el)) continue;
      out.push(
        link
          ? { criteriaId: "2.4.4", el, msgId: "icon-only-control-unnamed", params: { kind: "link" } }
          : { msgId: "icon-only-control-unnamed", ...scriptButton(el, doc) },
      );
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
        params: { kind: field ? "field" : controlOwner(el, doc) === "link" ? "link" : "button" },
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
/** More parts than this, and the readings of a label are too many to say that none is in the name. */
const MAX_UNSURE = 8;
const joined = (runs: LabelRun[]): string =>
  runs
    .map((r) => r.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();

/** Where two words of a label part is the layout's to say, a break or a box of its own, and a stylesheet
 *  moves both: the words are compared, never the spaces between them. */
const words = (s: string): string => normalizeName(s).replaceAll(" ", "");

/** May the name hold the whole label? Yes when some reading the page leaves open is in the name: on a
 *  source file, a stylesheet may keep from sight what a class or an id lets it select, and what is
 *  `aria-hidden` is a word of the label or the glyph of an icon. Each such part is read or left out. */
function nameHoldsLabel(runs: LabelRun[], ariaLabel: string): boolean {
  const name = words(ariaLabel);
  // What surely shows is in every reading.
  if (runs.some((r) => !r.unsure && !name.includes(words(r.text)))) return false;
  const parts = [...new Set(runs.flatMap((r) => r.unsure ?? []))];
  if (parts.length > MAX_UNSURE) return true;
  for (let kept = 0; kept < 2 ** parts.length; kept++) {
    const reading = words(joined(runs.filter((r) => !r.unsure || kept & (1 << parts.indexOf(r.unsure)))));
    if (reading && name.includes(reading)) return true;
  }
  return false;
}

/** The label to report as missing from the name, undefined where none can be proven to be. */
function labelOutOfName(runs: LabelRun[], ariaLabel: string, alone: boolean): string | undefined {
  if (runs.some((r) => r.text.includes("{"))) return undefined;
  const exposed = runs.filter((r) => !r.muted);
  const silent = !joined(exposed);
  // A LABEL THAT IS `aria-hidden` AS A WHOLE: several words the capture shows, with nothing beside them,
  // are what the user reads. One word may be the ligature of an icon font, and a picture the label.
  if (silent && !(alone && runs.some((r) => r.muted === "shown" && /\p{L}{2,}\s+\p{L}{2,}/u.test(r.text)))) return undefined;
  const visible = joined(silent ? runs : exposed);
  // A one- or two-character run ("X", "OK", "→") is a glyph, not a label a voice-control
  // user would speak — 2.5.3 is about VISIBLE LABEL TEXT, and comparing glyphs to names
  // manufactures noise.
  if (visible.length < 3) return undefined;
  return words(visible) && words(ariaLabel) && !nameHoldsLabel(runs, ariaLabel) ? visible : undefined;
}
/** Does the control hold text and nothing else: no picture, no element a stylesheet could draw on? */
const isTextAlone = (el: El): boolean => descendants(el).every((d) => d.tag !== "svg" && textContent(d).trim() !== "");

function labelInNameMismatchFindings(doc: Doc, scope: "script" | "form" | "link"): RuleFinding[] {
  const out: RuleFinding[] = [];
  for (const el of doc.elements) {
    if (!isIntrinsic(el.tag)) continue;
    if (controlOwner(el, doc) !== scope) continue;
    if (isNameExempt(el, doc)) continue;
    // The override must be a LITERAL aria-label: aria-labelledby points at text elsewhere
    // in the page, which the visible label may legitimately extend rather than contradict.
    const ariaLabel = (attr(el, "aria-label") ?? "").trim();
    if (!ariaLabel || ariaLabel.includes("{")) continue;
    if (hasAttr(el, "aria-labelledby")) continue; // labelledby wins over aria-label; different question
    if (mayInjectContent(el)) continue; // the visible text may come from a slot/component
    const visible = labelOutOfName(visibleLabelRuns(el, doc), ariaLabel, isTextAlone(el));
    if (visible === undefined) continue;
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
  run: (doc) => labelInNameMismatchFindings(doc, "script"),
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
      const visible = labelOutOfName(primaryLabelRuns(label, doc), ariaLabel, isTextAlone(label));
      if (visible === undefined) continue;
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
