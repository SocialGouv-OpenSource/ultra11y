// Theme 1 — Images.
import type { Doc, El } from "../parse/html.js";
import { attr, hasBoundAttr, boundAttr, hasDynamicSpread, visibleText, textContent, ancestors, descendants } from "../parse/html.js";
import { accessibleName, isNameExempt, labelledbyResolvesEmpty, mayInjectContent, visibleLabelText } from "../name.js";
import { wordsOf } from "../exposure.js";
import { isUnnamedButton, isUnnamedLink, unnamedAreas } from "./links.js";
import type { Rule, RuleFinding } from "./rule.js";

// Not exposed to assistive tech (aria-hidden / [hidden] / an inline display:none or
// visibility:hidden, on the element or an ancestor), or explicitly presentational —
// either way there is no accessible name to demand. Shared with the other rule families
// via src/name.ts so the whole engine agrees on what "not exposed" means.
const isHidden = isNameExempt;
// A dynamically-bound name (`:aria-label`, `v-bind:aria-labelledby`) names the element
// even though we cannot resolve its value — treat it as present, not missing.
// A literal aria-labelledby that provably resolves to nothing (an empty target, or an id
// the page does not contain) names nothing — accname falls through to the next step.
const named = (el: El, doc: Doc): boolean =>
  !!(boundAttr(el, "aria-label") ?? "").trim() || (hasBoundAttr(el, "aria-labelledby") && !labelledbyResolvesEmpty(el, doc));

const INTERACTIVE_ROLES = new Set(["link", "button"]);
// The link or button an image sits in, if any.
export const enclosingControl = (el: El): El | undefined =>
  ancestors(el).find((a) => (a.tag === "a" && attr(a, "href") !== undefined) || a.tag === "button" || INTERACTIVE_ROLES.has((attr(a, "role") ?? "").trim()));

// Does the control carry a name of its own, whatever its images say: text, aria-label,
// aria-labelledby, or a title nothing else overrides? A name that only comes from a SIBLING
// image is not one: it says nothing about what this image shows.
export const namesItself = (control: El, doc: Doc): boolean => {
  if (visibleLabelText(control, doc) !== "" || named(control, doc)) return true;
  const title = (attr(control, "title") ?? "").trim();
  return title !== "" && accessibleName(control, doc) === title;
};

// RGAA 1.2.1 covers decorative images « sans légende », and the technical note of 1.2 makes the
// criterion not applicable to a captioned one: an image with a <figcaption> needs its alternative.
const isCaptioned = (el: El): boolean => {
  const figure = ancestors(el).find((a) => a.tag === "figure");
  return !!figure && descendants(figure).some((d) => d.tag === "figcaption" && visibleText(d).trim() !== "");
};

// The candidate <img>/role=img elements that have no text alternative at all, with
// the title-only case flagged. Shared by the four rules below, which partition them: the
// image of an unnamed link, of an unnamed button, the decorative context, and the informative
// default.
function unnamedImages(doc: Doc): Array<{ el: El; titleOnly: boolean }> {
  const out: Array<{ el: El; titleOnly: boolean }> = [];
  for (const el of doc.elements) {
    const role = attr(el, "role") ?? "";
    const svgTree = el.tag === "svg" || ancestors(el).some((a) => a.tag === "svg");
    // The SVG graphics roles name a picture exactly as role=img does (Graphics-ARIA).
    const isImg = el.tag === "img" || role === "img" || (svgTree && (role === "graphics-document" || role === "graphics-symbol"));
    if (!isImg) continue;
    // aria-hidden="true" / role="presentation" on an <img> is exactly how RGAA 1.2.1 lets a
    // decorative image go without alt, so a hidden image is never reported here.
    if (isHidden(el, doc)) continue;
    // alt="" is the decorative opt-out (maps the image to presentation); a whitespace-only
    // alt is NOT — it provides no accessible name yet keeps the image in the a11y tree.
    const altLiteral = attr(el, "alt");
    const whitespaceAlt = altLiteral !== undefined && altLiteral !== "" && altLiteral.trim() === "";
    if ((hasBoundAttr(el, "alt") && !whitespaceAlt) || named(el, doc)) continue; // alt="" / :alt="x" / aria-* → present
    if (hasDynamicSpread(el)) continue; // {...props} / Svelte {alt} shorthand may carry alt
    // role="img" on a non-<img> element (e.g. <svg role="img"><title>…) is named by its
    // <title>/text content, not an alt attribute — accept that accessible name.
    // Inside SVG, an img/graphics role takes NO name from content (SVG-AAM): a <title> names
    // it, the drawn <text> does not — a screen reader announces "image", unnamed.
    if (svgTree && el.tag !== "img") {
      if (descendants(el).some((d) => d.tag === "title" && visibleText(d).trim() !== "")) continue;
      // a component / slot / {expression} child may render the <title> this parse cannot see
      if (doc.kind !== "html" && (mayInjectContent(el) || textContent(el).includes("{"))) continue;
    } else if (el.tag !== "img" && accessibleName(el, doc).trim() !== "") continue;
    out.push({ el, titleOnly: (attr(el, "title") ?? "").trim() !== "" });
  }
  return out;
}

// RGAA 1.1.2: an image-map zone that leads somewhere, with no text alternative. Its own id, because
// the contract of `img-alt-missing` cites test 1, which is about <img> and role="img".
const areaAltMissing: Rule = {
  id: "area-alt-missing",
  criteria: ["1.1.1"],
  severity: "bloquant",
  exposure: "at",
  run: (doc) =>
    unnamedAreas(doc)
      // In a component, the image that uses the map may be in another file.
      .filter((a) => a.live || doc.kind !== "html")
      .map(({ el, titleOnly }) => ({
        criteriaId: "1.1.1",
        el,
        ...(titleOnly
          ? { msgId: "img-alt-missing.title-only", params: { tag: el.tag }, advisory: true as const, severity: "mineur" as const }
          : { msgId: "area-alt-missing" }),
      })),
};

// An image in a link that has no name. RGAA glossary, « Image porteuse d'information », note 1:
// « lorsque l'image est le seul contenu d'un lien, son alternative est l'intitulé du lien », to be
// evaluated with the links theme. The missing alternative IS the missing link name (6.2.1), one
// defect reported on the link; whether the image is informative is not established by it.
// Note 2 says the same of a <button>: « l'alternative de l'image est l'intitulé du bouton », evaluated
// with the forms theme (11.9) or the scripts theme (7.1) according to what controls the button.
const unnamedControlOf = (el: El, doc: Doc): "link" | "button" | undefined => {
  const control = enclosingControl(el);
  // A {...spread} on the control may carry its name, and the cross-file pass then withdraws its
  // finding: the image keeps its own rather than leaving the defect charged nowhere.
  if (!control || hasDynamicSpread(control)) return undefined;
  return isUnnamedLink(control, doc) ? "link" : isUnnamedButton(control, doc) ? "button" : undefined;
};

// An <img> with no alt inside a link or button that already has a name of its own: the image adds
// nothing to it, so it is decorative and needed alt="". Evidence for RGAA 1.2.1 rather than
// 1.1.1 — either way the image fails (#203).
// A whitespace-only alt is not "no alt attribute": it stays with the informative rule, which
// has always owned it, rather than being read as a decorative intent gone wrong.
const decorativeContext = (el: El, doc: Doc): boolean => {
  if (el.tag !== "img" || attr(el, "alt") !== undefined || isCaptioned(el)) return false;
  const control = enclosingControl(el);
  return !!control && namesItself(control, doc);
};

const imgAltMissing: Rule = {
  id: "img-alt-missing",
  criteria: ["1.1.1"],
  severity: "bloquant",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const { el, titleOnly } of unnamedImages(doc)) {
      // `title` IS an accname fallback for an image, so 1.1.1 is technically satisfied and
      // asserting a non-conformity would be inventing one. It is still the wrong tool —
      // `title` is hover-only, absent on touch and unevenly announced — so this stays a
      // recommendation to move the text into `alt`, never a normative failure.
      if (titleOnly) {
        out.push({
          criteriaId: "1.1.1",
          el,
          msgId: "img-alt-missing.title-only",
          params: { tag: el.tag },
          advisory: true,
          severity: "mineur",
        });
        continue;
      }
      if (unnamedControlOf(el, doc) || decorativeContext(el, doc)) continue; // owned by the three rules below
      out.push({
        criteriaId: "1.1.1",
        el,
        msgId: "img-alt-missing",
        params: { tag: el.tag },
      });
    }
    return out;
  },
};

// The same missing alternative, on an image whose link has no name. WCAG fails twice on it:
// 1.1.1 here (F65) and 2.4.4 on the link (F89). RGAA charges it once, on the link (6.2.1, see
// unnamedControlOf), so the pack maps this id to no criterion.
const imgAltMissingLink: Rule = {
  id: "img-alt-missing-link",
  criteria: ["1.1.1"],
  severity: "bloquant",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const { el, titleOnly } of unnamedImages(doc)) {
      if (titleOnly || unnamedControlOf(el, doc) !== "link") continue;
      out.push({ criteriaId: "1.1.1", el, msgId: "img-alt-missing-link", params: { tag: el.tag } });
    }
    return out;
  },
};

// Its twin on a button with no name: 1.1.1 here, and the button's own 4.1.2, which RGAA charges once
// under 11.9 or 7.1.
const imgAltMissingButton: Rule = {
  id: "img-alt-missing-button",
  criteria: ["1.1.1"],
  severity: "bloquant",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const { el, titleOnly } of unnamedImages(doc)) {
      if (titleOnly || unnamedControlOf(el, doc) !== "button") continue;
      out.push({ criteriaId: "1.1.1", el, msgId: "img-alt-missing-button", params: { tag: el.tag } });
    }
    return out;
  },
};

// The same missing alt, on an <img> whose link or button already has a name of its own: the
// image adds nothing to it, so it is decorative and needed alt="" (RGAA 1.2.1). Under WCAG
// it is the same 1.1.1 failure; the separate id only lets a pack route it to its
// decorative-image criterion instead of the informative one.
const imgAltMissingDecorative: Rule = {
  id: "img-alt-missing-decorative",
  criteria: ["1.1.1"],
  severity: "majeur",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const { el, titleOnly } of unnamedImages(doc)) {
      if (titleOnly || !decorativeContext(el, doc)) continue;
      out.push({ criteriaId: "1.1.1", el, msgId: "img-alt-missing-decorative", params: { tag: el.tag } });
    }
    return out;
  },
};

const decorativeAltMisuse: Rule = {
  id: "decorative-alt-misuse",
  criteria: ["1.1.1"],
  severity: "majeur",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      if (el.tag !== "img") continue;
      const alt = attr(el, "alt");
      const role = (attr(el, "role") ?? "").trim();
      const ariaLabel = (attr(el, "aria-label") ?? "").trim();
      const title = (attr(el, "title") ?? "").trim();
      if (alt === "" && (ariaLabel || title)) {
        out.push({
          criteriaId: "1.1.1",
          el,
          msgId: "decorative-alt-misuse.empty-but-named",
        });
      } else if (["presentation", "none"].includes(role) && alt?.trim()) {
        out.push({
          criteriaId: "1.1.1",
          el,
          msgId: "decorative-alt-misuse.role-but-alt",
          params: { role },
        });
      }
    }
    return out;
  },
};

const canvasFallbackMissing: Rule = {
  id: "canvas-fallback-missing",
  criteria: ["1.1.1"],
  severity: "majeur",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      if (el.tag !== "canvas") continue;
      if (attr(el, "aria-hidden") === "true") continue; // explicitly removed from the a11y tree (named on a role=img wrapper)
      const hasFallback = el.children.some((c) => (c.type === "element" ? true : c.data.trim().length > 0));
      if (hasFallback || named(el, doc) || visibleText(el)) continue;
      out.push({
        criteriaId: "1.1.1",
        el,
        msgId: "canvas-fallback-missing",
      });
    }
    return out;
  },
};

const inputImageAltMissing: Rule = {
  id: "input-image-alt-missing",
  criteria: ["1.1.1"],
  severity: "bloquant",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      if (el.tag !== "input" || (attr(el, "type") ?? "").toLowerCase() !== "image") continue;
      if (isHidden(el, doc)) continue;
      const alt = (boundAttr(el, "alt") ?? "").trim();
      if (alt || named(el, doc) || (attr(el, "title") ?? "").trim()) continue;
      out.push({
        criteriaId: "1.1.1",
        el,
        msgId: "input-image-alt-missing",
      });
    }
    return out;
  },
};

// <object>/<embed> embed non-text content (PDF, Flash-era media, SVG, video) and need an
// accessible name or text fallback, like <img>. (Decorative ones should be aria-hidden.)
const objectEmbedNoName: Rule = {
  id: "object-embed-no-name",
  criteria: ["1.1.1"],
  severity: "majeur",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      if (el.tag !== "object" && el.tag !== "embed") continue;
      if (isHidden(el, doc)) continue;
      if (hasDynamicSpread(el)) continue; // a spread may inject aria-label/title
      // named(el, doc) catches a dynamically-bound aria-label / :aria-labelledby / aria-labelledby={x}
      // (present name, value unknown) the same way chart-no-accessible-name does — without it,
      // a bound aria-labelledby re-fired as a false "no name" finding on <object>/<embed>.
      if (named(el, doc) || accessibleName(el, doc).trim() !== "") continue; // aria-label/labelledby, title, or fallback content
      out.push({
        criteriaId: "1.1.1",
        el,
        msgId: "object-embed-no-name",
        params: { tag: el.tag },
      });
    }
    return out;
  },
};

// A charting container (<svg>/<div> of a known charting library) with no accessible
// name — the data visualization carries information with no text alternative
// (WCAG 1.1.1). Distinct from canvas-fallback-missing (which owns <canvas>): charting
// libs (recharts/echarts/chart.js/…) render into <svg>/<div>. Only the OUTERMOST chart
// container is reported (inner chart nodes are skipped), and a class allowlist bounds FP.
// Right boundary (`([-_ ]|$)`) so a generic token matches a WHOLE class token only — else
// `graph` prefix-matches `graphics`/`typography-graphic` (decorative), a false positive.
const CHART_CLASS = /(^|[-_ ])(charts?|graphs?|recharts|highcharts|chart-?js|plotly|nivo|apexcharts|echarts|d3)([-_ ]|$)/i;

const chartNoAccessibleName: Rule = {
  id: "chart-no-accessible-name",
  criteria: ["1.1.1"],
  severity: "majeur",
  exposure: "at",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      if (el.tag !== "svg" && el.tag !== "div") continue;
      const cls = attr(el, "class") ?? "";
      if (!CHART_CLASS.test(cls)) continue;
      if (isHidden(el, doc)) continue;
      if (hasDynamicSpread(el)) continue;
      // report only the outermost chart container (skip nested chart nodes)
      if (ancestors(el).some((a) => CHART_CLASS.test(attr(a, "class") ?? ""))) continue;
      if (named(el, doc) || accessibleName(el, doc).trim() !== "") continue; // aria-label/labelledby, <svg><title>, text
      // named by a wrapping <figure><figcaption> or a role=img wrapper
      const fig = ancestors(el).find((a) => a.tag === "figure");
      if (fig && descendants(fig).some((d) => d.tag === "figcaption" && visibleText(d))) continue;
      if (ancestors(el).some((a) => (attr(a, "role") ?? "") === "img" && (named(a, doc) || (attr(a, "aria-label") ?? "").trim()))) continue;
      out.push({
        criteriaId: "1.1.1",
        el,
        msgId: "chart-no-accessible-name",
        params: { tag: el.tag, cls: cls.trim().split(/\s+/)[0] ?? "" },
      });
    }
    return out;
  },
};

// RGAA 1.9.1 — an image with a caption (`<img>`, `<input type="image">`, `role="img"`) sits in a
// `<figure>` that carries `role="figure"` or `role="group"` AND an `aria-label` identical to its
// `<figcaption>` (the criterion's technical note: assistive technologies still support
// <figure> poorly, so the association must be explicit). WCAG asks none of this, so the rule
// ships ADVISORY and the RGAA pack re-normativizes it through `overrides` — the
// presentational-* pattern. egapro#4921 shipped three charts in a bare <figure>.
// Conservative: literal role, label and caption only; a spread may carry both attributes.
const FIGURE_ROLES = new Set(["figure", "group"]);
const collapseWs = (s: string): string => s.replace(/\s+/g, " ").trim();
// `:role` / `v-bind:aria-label`… — a framework binding, as opposed to the literal attribute
// (`boundAttr` matches both, its prefix list starts with "").
const frameworkBound = (el: El, name: string): boolean => [":", "v-bind:", "x-bind:", "bind:"].some((p) => `${p}${name}` in el.attribs);
const isCaptionedImage = (d: El): boolean =>
  d.tag === "img" || (d.tag === "input" && (attr(d, "type") ?? "").trim().toLowerCase() === "image") || (attr(d, "role") ?? "").trim().toLowerCase() === "img";

const figureCaptionUnassociated: Rule = {
  id: "figure-caption-unassociated",
  criteria: ["1.1.1"],
  severity: "majeur",
  exposure: "at",
  advisory: true,
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      if (el.tag !== "figure" || isHidden(el, doc) || hasDynamicSpread(el)) continue;
      const desc = descendants(el);
      // Only this figure's own caption: a nested figure's <figcaption> belongs to that figure
      // (its nearest figure ancestor), never to the outer one (#115).
      const caption = desc.find((d) => d.tag === "figcaption" && ancestors(d).find((a) => a.tag === "figure") === el);
      if (!caption || !desc.some((d) => d !== caption && isCaptionedImage(d) && !ancestors(d).includes(caption))) continue;
      const captionText = wordsOf(caption, doc);
      if (!captionText || captionText.includes("{") || mayInjectContent(caption)) continue;
      const role = attr(el, "role");
      const label = attr(el, "aria-label");
      // A bound value we cannot read proves nothing either way.
      if ((role ?? "").includes("{") || (label ?? "").includes("{") || frameworkBound(el, "role") || frameworkBound(el, "aria-label")) continue;
      const missing: string[] = [];
      if (!FIGURE_ROLES.has((role ?? "").trim().toLowerCase())) missing.push("role");
      if (label === undefined || !label.trim()) missing.push("aria-label");
      else if (collapseWs(label) !== captionText) missing.push("aria-label-mismatch");
      if (!missing.length) continue;
      out.push({ criteriaId: "1.1.1", el, msgId: "figure-caption-unassociated", params: { caption: captionText, missing: missing.join(",") } });
    }
    return out;
  },
};

export const imagesRules: Rule[] = [
  figureCaptionUnassociated,
  imgAltMissing,
  areaAltMissing,
  imgAltMissingLink,
  imgAltMissingButton,
  imgAltMissingDecorative,
  decorativeAltMisuse,
  canvasFallbackMissing,
  inputImageAltMissing,
  objectEmbedNoName,
  chartNoAccessibleName,
];
