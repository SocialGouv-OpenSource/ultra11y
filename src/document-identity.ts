// WHAT A DOCUMENT SAYS OF ITSELF: its default language (RGAA 8.3, 8.4) and its title (8.5, 8.6).
//
// Read here once, for the rules (src/rules/mandatory.ts), the audit that decides from their silence
// (src/audit.ts) and the harvest handed to the judge (src/adjudicate-subjects.ts). Two readings of
// one population published a conformity over what the other had found.
import { type Doc, type El, type HNode, ancestors, attr, bindingOf, dynamicSpreadMayProvide, elementsByTag, hasBoundAttr } from "./parse/html.js";
import { isDisplayHidden } from "./exposure.js";
import { type AstNode, asNode, parseJsxAst, walkAst } from "./parse/jsx-ast.js";
import { alwaysRenders } from "./parse/jsx-always.js";
import { jsxAstToDoc } from "./parse/jsx-bridge.js";
import { exportedMetadata, metadataTitle, type RouteTitle } from "./rules/next-metadata.js";
import { INJECT_MARKER, isFullDocument, shellHeadInjected } from "./rules/rule.js";

/** What the source writes of a value: something, nothing (`{undefined}`, a comment), or an
 *  expression whose value only the rendered page knows. */
type Written = "something" | "nothing" | "unknown";

function expressionValue(code: string): Written {
  const inner = code.replace(/\/\*[\s\S]*?\*\//g, "").trim();
  if (/^(?:undefined|null|true|false|void 0)?$/.test(inner)) return "nothing";
  if (inner.startsWith("{") && inner.endsWith("}")) return expressionValue(inner.slice(1, -1)); // Vue's {{ }}
  const literal = /^(["'`])((?:\\[\s\S]|(?!\1)[^\\])*)\1$/.exec(inner);
  if (!literal) return "unknown";
  const fixed = literal[1] === "`" ? literal[2]!.replace(/\$\{[^{}]*\}/g, "") : literal[2]!;
  if (fixed.includes("${") && literal[1] === "`") return "unknown";
  return fixed.trim() ? "something" : fixed === literal[2] ? "nothing" : "unknown";
}

/** What a browser or a server render recorded holds no placeholder: `{{ x }}` is then a text. */
export const isRendered = (doc: Doc): boolean => doc.capture !== undefined || doc.signals !== undefined;

// What another language writes into a page: {{ }}, {% %}, <% %>, <?php ?>, Razor. Not the `%name%` of
// INJECT_MARKER, which an encoded URL holds too (`%C3%A9`).
export const TEMPLATE_CODE = /\{\{[\s\S]*?\}\}|\{%|<%|<\?(?:php|=)|@RenderBody\b/;
/** The same, in what the parser takes for the name of an attribute. */
export const WRITTEN_BY_CODE = /\{\{|\{%|%\}|<%|<\?/;

/** Does the source leave part of this text or value to what renders the page? A component writes an
 *  expression between braces; an HTML file holds the code of a template language; a capture holds neither. */
export const isOpen = (doc: Doc, raw: string): boolean => !isRendered(doc) && (doc.kind === "html" ? TEMPLATE_CODE.test(raw) : raw.includes("{"));

/** AN ATTRIBUTE WHOSE VALUE THE SOURCE DOES NOT RESOLVE IS NEITHER ABSENT NOR INVALID. Its literal value,
 *  undefined where it has none, and `open` when the rendered page may have another one: an expression, a
 *  framework binding, a spread that comes after it, the code of a template language around it. */
export function attributeOf(doc: Doc, el: El, name: string): { value?: string; open: boolean } {
  const value = attr(el, name);
  const open =
    !isRendered(doc) &&
    (bindingOf(el, name) !== undefined ||
      dynamicSpreadMayProvide(el, [name]) ||
      Object.keys(el.attribs).some((k) => WRITTEN_BY_CODE.test(k)) ||
      (value !== undefined && isOpen(doc, value)));
  return { ...(value !== undefined ? { value } : {}), open };
}

/** A text or an attribute value as the source writes it. A component keeps its `{…}` raw
 *  (src/parse/jsx-bridge.ts); an HTML file has no expression, only a template's placeholders. */
export function written(doc: Doc, raw: string): Written {
  if (doc.kind === "html") {
    if (!raw.trim()) return "nothing";
    return isRendered(doc) || raw.replace(new RegExp(INJECT_MARKER.source, "g"), "").trim() ? "something" : "unknown";
  }
  const values: Written[] = [];
  let depth = 0;
  let from = 0;
  let outside = "";
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "{" && depth++ === 0) from = i + 1;
    else if (raw[i] === "}" && depth > 0 && --depth === 0) values.push(expressionValue(raw.slice(from, i)));
    else if (depth === 0) outside += raw[i];
  }
  if (outside.trim() || values.includes("something")) return "something";
  return depth > 0 || values.includes("unknown") ? "unknown" : "nothing";
}

/** Inert: the content of an HTML <template> belongs to no document. The one of a Vue component is
 *  what the component renders. */
export const inTemplate = (doc: Doc, el: El): boolean => doc.kind !== "sfc" && ancestors(el).some((a) => a.tag === "template");

// ---- the default language ------------------------------------------------------------------

/** The doctype this document declares: the capture records it beside the DOM, a source file
 *  carries it in its first lines. Empty when neither says. */
export function doctypeOf(doc: Doc): string {
  if (doc.signals?.doctype !== undefined) return doc.signals.doctype;
  // Before the first tag and outside a comment: anywhere else a browser ignores it.
  const ahead = doc.source.slice(0, Math.min(2000, (doc.lossy ? undefined : doc.elements[0]?.start) ?? 2000)).replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  return /<!doctype[^>]*>/i.exec(ahead)?.[0] ?? "";
}

/** HTML, and not HTML 4 or XHTML, whose doctypes name a public identifier. The capture writes
 *  about:legacy-compat without SYSTEM. */
export const declaresHtml = (doctype: string): boolean => /^\s*<!doctype\s+html\s*(?:(?:system\s+)?["']about:legacy-compat["']\s*)?>/i.test(doctype);

/** The attributes that give a text its language, per the RGAA 8.3.1 methodology: « l'attribut lang sur
 *  la balise html si le code est du HTML5 ou du HTML4 », « [les] attributs lang et xml:lang […] si le code
 *  est du XHTML 1.0 », « l'attribut xml:lang […] si le code est du XHTML 1.1 ». The glossary (« Langue par
 *  défaut ») says the other one is not supported: accepting it published 8.3 conforming by silence over a
 *  page with no usable default language. The ACT rule b5c3f8 fails an xml:lang alone in HTML too. */
function languageAttributes(doc: Doc): string[] {
  const version = /XHTML\s+1\.([01])/i.exec(doctypeOf(doc))?.[1];
  return version === "1" ? ["xml:lang"] : version === "0" ? ["lang", "xml:lang"] : ["lang"];
}

function declaredLanguage(doc: Doc, el: El, names: string[]): string {
  return names.map((name) => (attr(el, name) ?? "").trim()).find((code) => written(doc, code) !== "nothing") ?? "";
}

/** May the root get its language, or another one, from what the source does not resolve? A JSX
 *  spread can provide it unless later explicit attributes override it; HTML/SFC parsing
 *  carries no source order, so it stays conservative. */
function rootLanguageUnknown(doc: Doc, root: El, names: string[]): boolean {
  if (declaredLanguage(doc, root, names) === "" && names.some((n) => attr(root, n) === undefined && hasBoundAttr(root, n))) return true;
  return dynamicSpreadMayProvide(root, names) && !names.some((n) => (attr(root, n) ?? "").trim() !== "" && !dynamicSpreadMayProvide(root, [n]));
}

export interface DefaultLanguage {
  /** The elements whose declaration is the default language: the root, or failing that those every
   *  text inherits from. Empty when the page has no default language. */
  carriers: { el: El; code: string }[];
  /** A text in no declared language. */
  uncovered?: El;
  /** What keeps it from being settled: only the rendered page says what the language is (`value`), or
   *  the root of an XHTML 1.0 page has one attribute of the two its methodology asks for, where the
   *  test itself says « lang et/ou xml:lang » (`half`). */
  open?: "value" | "half";
}

const NOT_PAGE_TEXT = new Set(["script", "style", "title", "noscript", "template", "svg"]);

/** The default language of a page: « sur l'élément racine html ou sur chaque élément de la page
 *  concerné » (glossary). Undefined for a fragment, which has no page to speak for. */
export function defaultLanguage(doc: Doc): DefaultLanguage | undefined {
  const root = elementsByTag(doc, "html")[0];
  if (!root) return undefined;
  const names = languageAttributes(doc);
  const openIf = (value: boolean, half = false): Pick<DefaultLanguage, "open"> => (value ? { open: "value" } : half ? { open: "half" } : {});
  const code = declaredLanguage(doc, root, names);
  const unknown = rootLanguageUnknown(doc, root, names);
  if (code || unknown)
    return { carriers: [{ el: root, code }], ...openIf(unknown || written(doc, code) === "unknown", !names.every((n) => declaredLanguage(doc, root, [n]))) };
  const carriers = new Map<El, string>();
  for (const el of doc.elements) {
    if (NOT_PAGE_TEXT.has(el.tag) || !el.children.some((c) => c.type === "text" && written(doc, c.data) !== "nothing")) continue;
    if (isDisplayHidden(el, doc) || inTemplate(doc, el)) continue;
    const from = [el, ...ancestors(el)].find((n) => declaredLanguage(doc, n, names) !== "");
    if (!from) return { carriers: [], uncovered: el };
    carriers.set(from, declaredLanguage(doc, from, names));
  }
  return { carriers: [...carriers].map(([el, c]) => ({ el, code: c })), ...openIf([...carriers.values()].some((c) => written(doc, c) === "unknown")) };
}

// ---- the title -----------------------------------------------------------------------------

/** The <title> of the document: never the one of a graphic, nor of an inert template. In a plain
 *  HTML page it is the FIRST in tree order, and a stray one further down does not rescue it. A
 *  component may render alternatives in exclusive branches: all of them are given. */
export function documentTitles(doc: Doc): El[] {
  const own = elementsByTag(doc, "title").filter((t) => !inTemplate(doc, t) && !ancestors(t).some((a) => a.tag === "svg" || a.tag === "math"));
  return doc.kind === "html" ? own.slice(0, 1) : own;
}

function titleText(doc: Doc, title: El): Written {
  const values: Written[] = [];
  const walk = (n: HNode): void => {
    if (n.type === "text") values.push(written(doc, n.data));
    // A component inside it may render anything.
    else if (/[A-Z.]/.test(n.tag) || n.tag === "slot") values.push("unknown");
    else n.children.forEach(walk);
  };
  title.children.forEach(walk);
  return values.includes("something") ? "something" : values.includes("unknown") ? "unknown" : "nothing";
}

/** What the titles of a component give its page. ONE WRITTEN IN A BRANCH ONLY, `{query && <title>…</title>}`,
 *  is there or not as the page runs: only each branch having its own makes a title of the page. */
function titleGiven(program: AstNode | undefined, titles: { el: El; text: Written }[]): Written {
  const texts = titles.filter((t) => t.text === "something");
  if (texts.length) return !program || alwaysRenders(program, new Set(texts.map((t) => t.el.start)), SENDS_ELSEWHERE) ? "something" : "unknown";
  return titles.some((t) => t.text === "unknown") ? "unknown" : "nothing";
}

/** Does the document have a title? `unresolved`: only the rendered page says. A title set through the
 *  Next.js metadata API is written in this very file, outside any <title>. */
export function titleState(doc: Doc): "written" | "unresolved" | "empty" | "absent" {
  const titles = documentTitles(doc);
  const exported = doc.kind === "html" ? "none" : metadataTitle(doc.source);
  if (exported === "written") return "written";
  const program = titles.length && doc.kind === "jsx-ast" ? parseJsxAst(doc.source)?.program : undefined;
  const given = titleGiven(
    program,
    titles.map((el) => ({ el, text: titleText(doc, el) })),
  );
  if (given === "something") return "written";
  if (given === "unknown" || exported === "unresolved" || (!isRendered(doc) && isFullDocument(doc) && shellHeadInjected(doc))) return "unresolved";
  return titles.length ? "empty" : "absent";
}

const SENDS_ELSEWHERE = /\b(?:redirect|permanentRedirect|notFound)\s*\(/;

/** Does this page draw nothing, because all it does is send elsewhere? */
function onlySendsElsewhere(program: AstNode): boolean {
  let draws = false;
  walkAst(program, (n) => {
    const given = n.type === "ReturnStatement" ? asNode(n.argument) : undefined;
    const callee = given?.type === "CallExpression" ? asNode(given.callee)?.name : undefined;
    if (n.type === "JSXElement" || n.type === "JSXFragment" || (given && !SENDS_ELSEWHERE.test(`${callee}(`))) draws = true;
  });
  return !draws;
}

/** A component called for what goes in the <head>: `<Seo title={…} />`. React 19 hoists the <title> it
 *  renders, and the route file does not say whether it renders one. */
const HEAD_COMPONENT = /<(?:[A-Z]\w*)?(?:S(?:eo|EO)|Head|HeadTags|Meta(?:data|Tags)?|(?:Document|Page)Title)[\s/>]/;

/** What a Next.js route file says of the <title>, whether the audit reads its markup or not (`.js`). */
export function titleOfRoute(source: string, file: string): RouteTitle {
  const { title, template, at } = exportedMetadata(source);
  let exported = title;
  if (exported === "none" && /^\s*export\s*\*\s*from\b/m.test(source)) exported = "unresolved";
  const elsewhere = /\bdocument\.title\s*=(?!=)/.test(source) || HEAD_COMPONENT.test(source);
  const sends = SENDS_ELSEWHERE.test(source);
  const none: RouteTitle = { exported, rendered: elsewhere ? "unresolved" : "none", leaves: false, template, ...(at ? { at } : {}) };
  if (!sends && !/<title\b/.test(source)) return none;
  const ast = parseJsxAst(source);
  if (!ast) return { ...none, rendered: "unresolved" };
  const doc = jsxAstToDoc(ast, source, file);
  const titles = documentTitles(doc).map((el) => {
    const text = titleText(doc, el);
    // next/head does nothing in the App Router, and another component of that name may.
    return { el, text: text === "something" && ancestors(el).some((a) => a.tag === "Head") ? ("unknown" as const) : text };
  });
  const given = titleGiven(ast.program, titles);
  const rendered = given === "something" ? "written" : given === "unknown" ? "unresolved" : none.rendered;
  return { ...none, rendered, leaves: sends && onlySendsElsewhere(ast.program) };
}
