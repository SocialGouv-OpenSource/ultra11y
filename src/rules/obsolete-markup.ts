// RGAA 8.2.1: the markup the grammar of HTML no longer has.
//
// « Les balises, attributs et valeurs d'attributs respectent les règles d'écriture » of the declared
// document type. For HTML, the HTML standard closes the list of what authors must not use any more
// (https://html.spec.whatwg.org/multipage/obsolete.html#non-conforming-features), and the W3C Nu
// checker, which the methodology of 8.2.1 runs, reports it as an error.
//
// NOT THE LIST OF 10.1 (./presentation.ts). 10.1 asks whether CSS does the presentation: <s>,
// <input size> and <svg width> are about that and are valid HTML, <acronym> and <img name> are not
// valid and present nothing. One element can fail both tests, each for its own reason.
//
// ADVISORY FOR WCAG, NORMATIVE FOR RGAA, as in ./presentation.ts: WCAG dropped its parsing criterion.
//
// ONLY WHERE THE PAGE IS HTML. <font> and `align` are valid under HTML 4.01 or XHTML Transitional:
// another document type gets no finding. A page that declares none, and a source that does not say which
// page it ends in (a component, a fragment, a template of another language), get one that a pack hands
// to the judge.
import { declaresHtml, doctypeOf, inTemplate, isRendered } from "../document-identity.js";
import type { Doc, El } from "../parse/html.js";
import { intrinsic } from "./presentation.js";
import type { Rule, RuleFinding } from "./rule.js";

// Left out, because the standard and the checker do not agree on them, or changed their mind: <param>,
// <rb>, <rtc>. A list that is too short misses a defect, one that is too long invents it.
const TAGS = new Set(
  (
    "acronym applet basefont bgsound big blink center dir font frame frameset isindex keygen listing marquee menuitem multicol " +
    "nextid nobr noembed noframes plaintext spacer strike tt xmp"
  ).split(" "),
);

// Attribute by attribute, the elements on which it is obsolete: `align` has no element left, `width`
// and `type` still have theirs. Left out, because the standard only advises against them, for some
// values at least (« Obsolete but conforming features »): `name` on <a>, `type` on <style> and <script>,
// `language` and `charset` on <script>.
const CELLS = "td th";
const ROWS = "thead tbody tfoot tr";
const ATTRS: Record<string, string> = {
  abbr: "td",
  accept: "form",
  align: `caption col div embed h1 h2 h3 h4 h5 h6 hr iframe img input legend object p table ${ROWS} ${CELLS}`,
  alink: "body",
  allowtransparency: "iframe",
  archive: "object",
  axis: CELLS,
  background: `body table ${ROWS} ${CELLS}`,
  bgcolor: `body table tr ${CELLS}`,
  border: "img input object table",
  bordercolor: "table",
  bottommargin: "body",
  cellpadding: "table",
  cellspacing: "table",
  char: `col ${ROWS} ${CELLS}`,
  charoff: `col ${ROWS} ${CELLS}`,
  charset: "a link",
  classid: "object",
  clear: "br",
  code: "object",
  codebase: "object",
  codetype: "object",
  color: "hr",
  compact: "dl menu ol ul",
  coords: "a",
  datapagesize: "table",
  declare: "object",
  event: "script",
  for: "script",
  frame: "table",
  frameborder: "iframe",
  framespacing: "iframe",
  height: `table ${ROWS} ${CELLS}`,
  hreflang: "area",
  hspace: "embed iframe img input object",
  ismap: "input",
  label: "menu",
  leftmargin: "body",
  link: "body",
  longdesc: "iframe img",
  lowsrc: "img",
  manifest: "html",
  marginheight: "body iframe",
  marginwidth: "body iframe",
  methods: "a link",
  name: "embed img option",
  nohref: "area",
  noshade: "hr",
  nowrap: CELLS,
  profile: "head",
  rev: "a link",
  rightmargin: "body",
  rules: "table",
  scheme: "meta",
  scope: "td",
  scrolling: "iframe",
  shape: "a",
  size: "hr",
  standby: "object",
  summary: "table",
  target: "link",
  text: "body",
  topmargin: "body",
  type: "area li menu ul",
  typemustmatch: "object",
  urn: "a link",
  usemap: "input",
  valign: `col ${ROWS} ${CELLS}`,
  version: "html",
  vlink: "body",
  vspace: "embed iframe img input object",
  width: `col hr pre table ${CELLS}`,
};
const OBSOLETE_ON = new Map(Object.entries(ATTRS).map(([name, tags]) => [name, new Set(tags.split(" "))]));

// `border`: the two values the checker only warns about on a table, and the one the standard still
// accepts on an image. A component writes them `{0}` too.
const BORDER_LEFT = new Map([
  ["table", new Set(["", "1"])],
  ["img", new Set(["0"])],
]);

/** A component that computes a value may write no attribute at all: `align={x}` with nothing in x. */
const COMPUTED = /^\{(?!\s*["'`\d])/;

const obsoleteAttributes = (doc: Doc, el: El): string[] =>
  Object.keys(el.attribs).filter((name) => {
    if (!OBSOLETE_ON.get(name)?.has(el.tag) || (doc.kind !== "html" && COMPUTED.test(el.attribs[name] ?? ""))) return false;
    const value = (el.attribs[name] ?? "").replace(/^\{\s*["']?|["']?\s*\}$/g, "").trim();
    return name !== "border" || !BORDER_LEFT.get(el.tag)?.has(value);
  });

/** SVG and MathML have a grammar of their own, where <font>, `align` and `width` exist. */
const inForeignContent = (el: El): boolean => {
  for (let p: El | null = el; p; p = p.parent) if (p.tag === "svg" || p.tag === "math") return true;
  return false;
};

// What another language writes into a page: {{ }}, {% %}, <% %>, <?php ?>, Razor. Not the `%name%` of
// INJECT_MARKER, which an encoded URL holds too (`%C3%A9`).
const TEMPLATE_CODE = /\{\{[\s\S]*?\}\}|\{%|<%|<\?(?:php|=)|@RenderBody\b/;
const WRITTEN_BY_CODE = /\{\{|\{%|%\}|<%|<\?/;
const SCRIPTS = /<(script|style)\b[\s\S]*?<\/\1\s*>/gi;

/** Is the page this source ends in HTML? A source that does not say is « unknown ». */
function pageIsHtml(doc: Doc): "yes" | "no" | "unknown" {
  if (doc.lossy || doc.kind === "jsx-ast") return "unknown";
  const doctype = doctypeOf(doc);
  if (!doctype) return "unknown";
  if (!declaresHtml(doctype)) return "no";
  return !isRendered(doc) && TEMPLATE_CODE.test(doc.source.replace(SCRIPTS, "")) ? "unknown" : "yes";
}

const obsoleteMarkup: Rule = {
  id: "obsolete-markup",
  criteria: ["4.1.2"],
  severity: "mineur",
  advisory: true,
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      if (!intrinsic(el)) continue;
      const tag = TAGS.has(el.tag);
      // The language that writes part of a tag decides which attributes it gets.
      const attrs = tag || Object.keys(el.attribs).some((name) => WRITTEN_BY_CODE.test(name)) ? [] : obsoleteAttributes(doc, el);
      if ((!tag && !attrs.length) || inForeignContent(el) || inTemplate(doc, el)) continue;
      out.push({
        criteriaId: "4.1.2",
        el,
        ...(tag
          ? { msgId: "obsolete-markup.element", params: { tag: el.tag } }
          : { msgId: "obsolete-markup.attribute", params: { tag: el.tag, attrs: attrs.join(", ") } }),
      });
    }
    if (!out.length) return out;
    const html = pageIsHtml(doc);
    if (html === "no") return [];
    return html === "yes" ? out : out.map((f) => ({ ...f, doubt: "document-type" as const, params: { ...f.params, doubt: "document-type" } }));
  },
};

export const obsoleteMarkupRules: Rule[] = [obsoleteMarkup];
