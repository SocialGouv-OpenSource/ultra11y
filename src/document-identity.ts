// WHAT A DOCUMENT SAYS OF ITSELF: its default language (RGAA 8.3, 8.4) and its title (8.5, 8.6).
//
// Read here once, for the rules (src/rules/mandatory.ts), the audit that decides from their silence
// (src/audit.ts) and the harvest handed to the judge (src/adjudicate-subjects.ts). Two readings of
// one population published a conformity over what the other had found.
import { type Doc, type El, type HNode, ancestors, attr, dynamicSpreadMayProvide, elementsByTag, hasBoundAttr } from "./parse/html.js";
import { isDisplayHidden } from "./exposure.js";
import { exportsMetadataTitle } from "./rules/next-metadata.js";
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
const isRendered = (doc: Doc): boolean => doc.capture !== undefined || doc.signals !== undefined;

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
const inTemplate = (doc: Doc, el: El): boolean => doc.kind !== "sfc" && ancestors(el).some((a) => a.tag === "template");

// ---- the default language ------------------------------------------------------------------

/** The doctype this document declares: the capture records it beside the DOM, a source file
 *  carries it in its first lines. Empty when neither says. */
export function doctypeOf(doc: Doc): string {
  if (doc.signals?.doctype !== undefined) return doc.signals.doctype;
  return /<!doctype[^>]*>/i.exec(doc.source.slice(0, 2000))?.[0] ?? "";
}

/** The language a DEFAULT-language test may credit, per the RGAA 8.3.1 methodology: « l'attribut
 *  lang sur la balise html si le code est du HTML5 ou du HTML4 », `xml:lang` alone only « si le
 *  code est du XHTML 1.1 ». An `xml:lang` on an HTML5 page sets no language the browser exposes
 *  (it is inert in text/html); accepting it published 8.3 conforming by silence over a page with
 *  no usable default language. The ACT rule b5c3f8 fails it too. */
function declaredLanguage(doc: Doc, el: El): string {
  const value = (name: string): string => {
    const code = (attr(el, name) ?? "").trim();
    return written(doc, code) === "nothing" ? "" : code;
  };
  return value("lang") || (/XHTML\s+1\.1/i.test(doctypeOf(doc)) ? value("xml:lang") : "");
}

/** May the root get its language, or another one, from what the source does not resolve? A JSX
 *  spread can provide either spelling unless later explicit attributes override it; HTML/SFC parsing
 *  carries no source order, so it stays conservative. */
function rootLanguageUnknown(doc: Doc, root: El): boolean {
  const names = ["lang", "xml:lang"];
  if (declaredLanguage(doc, root) === "" && names.some((n) => attr(root, n) === undefined && hasBoundAttr(root, n))) return true;
  return dynamicSpreadMayProvide(root, names) && !names.some((n) => (attr(root, n) ?? "").trim() !== "" && !dynamicSpreadMayProvide(root, [n]));
}

export interface DefaultLanguage {
  /** The elements whose declaration is the default language: the root, or failing that those every
   *  text inherits from. Empty when the page has no default language. */
  carriers: { el: El; code: string }[];
  /** A text in no declared language. */
  uncovered?: El;
  /** Only the rendered page says what the language is. */
  unresolved: boolean;
}

const NOT_PAGE_TEXT = new Set(["script", "style", "title", "noscript", "template", "svg"]);

/** The default language of a page: « sur l'élément racine html ou sur chaque élément de la page
 *  concerné » (glossary). Undefined for a fragment, which has no page to speak for. */
export function defaultLanguage(doc: Doc): DefaultLanguage | undefined {
  const root = elementsByTag(doc, "html")[0];
  if (!root) return undefined;
  const code = declaredLanguage(doc, root);
  const open = rootLanguageUnknown(doc, root);
  if (code || open) return { carriers: [{ el: root, code }], unresolved: open || written(doc, code) === "unknown" };
  const carriers = new Map<El, string>();
  for (const el of doc.elements) {
    if (NOT_PAGE_TEXT.has(el.tag) || !el.children.some((c) => c.type === "text" && written(doc, c.data) !== "nothing")) continue;
    if (isDisplayHidden(el, doc) || inTemplate(doc, el)) continue;
    const from = [el, ...ancestors(el)].find((n) => declaredLanguage(doc, n) !== "");
    if (!from) return { carriers: [], uncovered: el, unresolved: false };
    carriers.set(from, declaredLanguage(doc, from));
  }
  return { carriers: [...carriers].map(([el, c]) => ({ el, code: c })), unresolved: [...carriers.values()].some((c) => written(doc, c) === "unknown") };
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

/** Does the document have a title? `unresolved`: only the rendered page says. A title set through the
 *  Next.js metadata API is written in this very file, outside any <title>. */
export function titleState(doc: Doc): "written" | "unresolved" | "empty" | "absent" {
  const titles = documentTitles(doc);
  const texts = titles.map((t) => titleText(doc, t));
  if (texts.includes("something") || (doc.kind !== "html" && exportsMetadataTitle(doc.source))) return "written";
  if (texts.includes("unknown") || (!isRendered(doc) && isFullDocument(doc) && shellHeadInjected(doc))) return "unresolved";
  return titles.length ? "empty" : "absent";
}
