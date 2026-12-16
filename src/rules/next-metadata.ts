// The Next.js App Router metadata API, shared by the single-file title rule, the graph
// extraction and the audit's no-graph fallback.
//
// App Router sets the document <title> via `export const metadata = { title }` or
// `generateMetadata`, not a literal <title> in JSX, so source analysis never sees it. The
// export usually sits in a route file (`app/**/layout.tsx`, `app/**/page.tsx`) while the
// `<html><head>` it fills is often rendered by a component that file imports.
import { type AstNode, asNode, asNodes, parseJsxAst, walkAst } from "../parse/jsx-ast.js";

/** What a module's metadata says of the title: a text whatever the page, a value only the rendered page
 *  knows, an empty one (which also cancels the one of a layout above), or nothing at all. */
export type MetadataTitle = "written" | "unresolved" | "empty" | "none";

type Names = ReadonlyMap<string, AstNode | undefined>;

/** What each name of the module stands for: a function, or the value of a `const` declared once and
 *  written into nowhere. Undefined for every other: imported, reassigned, declared in two scopes. */
function namesOf(program: AstNode): Map<string, AstNode | undefined> {
  const out = new Map<string, AstNode | undefined>();
  const declare = (id: AstNode | undefined, value: AstNode | undefined): void => {
    if (id?.type === "Identifier") out.set(id.name as string, out.has(id.name as string) ? undefined : value);
    else forget(id, out);
  };
  walkAst(program, (n) => {
    if (n.type === "VariableDeclaration") for (const d of asNodes(n.declarations)) declare(asNode(d.id), n.kind === "const" ? asNode(d.init) : undefined);
    else if (n.type === "FunctionDeclaration") declare(asNode(n.id), n);
    else if (n.type === "ImportDeclaration") for (const i of asNodes(n.specifiers)) declare(asNode(i.local), undefined);
    else if (n.type === "AssignmentExpression") {
      let left = asNode(n.left);
      while (left?.type === "MemberExpression") left = asNode(left.object);
      forget(left, out);
    }
  });
  return out;
}

/** Every name a pattern or a parameter binds is one nothing is known of. */
function forget(pattern: unknown, names: Map<string, AstNode | undefined>): void {
  walkAst(pattern, (n) => {
    if (n.type === "Identifier") names.set(n.name as string, undefined);
  });
}

const WRAPPERS = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "ParenthesizedExpression"]);
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ObjectMethod", "ClassMethod"]);

/** The expression a value comes down to, through casts and the names of the module. */
function resolved(node: AstNode | undefined, names: Names): AstNode | undefined {
  let at = node;
  for (let hops = 0; at && hops < 10; hops++) {
    if (WRAPPERS.has(at.type)) at = asNode(at.expression);
    else if (at.type === "Identifier" && at.name !== "undefined") at = names.get(at.name as string);
    else return at;
  }
  return undefined;
}

/** One answer for several values of which the page takes one. */
const oneOf = (states: MetadataTitle[]): MetadataTitle => (states.length && states.every((s) => s === states[0]) ? states[0]! : "unresolved");
const said = (text: unknown): boolean => typeof text === "string" && text.trim() !== "";

/** What an object literal gives to a key: the last property that may set it has the last word. */
function keyState(object: AstNode, key: string, names: Names): MetadataTitle {
  let state: MetadataTitle = "none";
  for (const p of asNodes(object.properties)) {
    if (p.type === "SpreadElement") {
      const from = resolved(asNode(p.argument), names);
      const given = from?.type === "ObjectExpression" ? keyState(from, key, names) : "unresolved";
      if (given !== "none") state = given;
      continue;
    }
    const k = asNode(p.key);
    if (k?.type !== "StringLiteral" && p.computed) state = "unresolved";
    else if ((k?.type === "StringLiteral" ? k.value : k?.name) === key) state = p.type === "ObjectProperty" ? titleState(asNode(p.value), names) : "unresolved";
  }
  return state;
}

function titleState(node: AstNode | undefined, names: Names): MetadataTitle {
  const n = resolved(node, names);
  switch (n?.type) {
    case "StringLiteral":
      return said(n.value) ? "written" : "empty";
    case "TemplateLiteral":
      if (asNodes(n.quasis).some((q) => said((q.value as { cooked?: unknown } | undefined)?.cooked))) return "written";
      return asNodes(n.expressions).length ? "unresolved" : "empty";
    case "NullLiteral":
    case "Identifier": // `undefined`, the one name left as it is
      return "empty";
    case "ConditionalExpression":
      return oneOf([titleState(asNode(n.consequent), names), titleState(asNode(n.alternate), names)]);
    case "ObjectExpression": {
      // `{ default, template, absolute }`: a template alone is for the titles of the pages below.
      const own = [keyState(n, "absolute", names), keyState(n, "default", names)];
      return (["written", "unresolved", "empty"] as const).find((s) => own.includes(s)) ?? "unresolved";
    }
    default:
      return "unresolved";
  }
}

const objectState = (node: AstNode | undefined, names: Names): MetadataTitle => {
  const n = resolved(node, names);
  return n?.type === "ObjectExpression" ? keyState(n, "title", names) : "unresolved";
};

/** What the exported object, or each one the exported function returns, gives to `title`. */
function exportedState(node: AstNode | undefined, names: Names): MetadataTitle {
  const n = resolved(node, names);
  if (!n || !FUNCTIONS.has(n.type)) return objectState(n, names);
  const inside = new Map(names);
  forget(n.params, inside);
  const body = asNode(n.body);
  if (body?.type !== "BlockStatement") return objectState(body, inside);
  const returns: AstNode[] = [];
  const nested: AstNode[] = [];
  walkAst(body, (x) => {
    if (x.type === "ReturnStatement") returns.push(x);
    else if (FUNCTIONS.has(x.type)) nested.push(x);
  });
  return oneOf(returns.filter((r) => !nested.some((f) => f.start! < r.start! && r.end! <= f.end!)).map((r) => objectState(asNode(r.argument), inside)));
}

const EXPORTED = new Set(["metadata", "generateMetadata"]);
const nameOf = (n: AstNode | undefined): unknown => (n?.type === "StringLiteral" ? n.value : n?.name);

function readTitle(source: string): MetadataTitle {
  // Most modules say nothing of it, and are parsed once already.
  if (!/\bexport\b/.test(source) || !/\b(?:metadata|generateMetadata)\b/.test(source)) return "none";
  const ast = parseJsxAst(source);
  if (!ast) return "unresolved";
  const names = namesOf(ast.program);
  const states: MetadataTitle[] = [];
  for (const stmt of asNodes(ast.program.body)) {
    if (stmt.type !== "ExportNamedDeclaration" || stmt.exportKind === "type") continue;
    const declared = asNode(stmt.declaration);
    const own = declared?.type === "VariableDeclaration" ? asNodes(declared.declarations).map((d) => asNode(d.id)) : [asNode(declared?.id)];
    for (const id of own) if (EXPORTED.has(nameOf(id) as string)) states.push(exportedState(id, names));
    for (const s of asNodes(stmt.specifiers))
      if (EXPORTED.has(nameOf(asNode(s.exported)) as string)) states.push(stmt.source ? "unresolved" : exportedState(asNode(s.local), names));
  }
  return states.length ? oneOf(states) : "none";
}

/** The title rule, the audit and the graph ask of the same file in a row. */
let last: { source: string; state: MetadataTitle } | undefined;

/** What the Next.js metadata this module exports (`metadata` or `generateMetadata`) says of the
 *  document title. Read on the exported object alone: a `title:` elsewhere in the file is another
 *  thing's. What it proves is that the framework, not the markup, owns the title of the pages the
 *  module wraps. */
export function metadataTitle(source: string): MetadataTitle {
  if (last?.source !== source) last = { source, state: readTitle(source) };
  return last.state;
}

// `app/**/layout.*` / `app/**/page.*`, at any depth (`src/app/**`, `apps/web/app/**`).
const APP_ROUTE_FILE = /(?:^|\/)app\/(?:.+\/)?(?:layout|page)\.(?:tsx|jsx|ts|js)$/;
const APP_LAYOUT_FILE = /(?:^|\/)app\/(?:.+\/)?layout\.(?:tsx|jsx|ts|js)$/;

const posix = (file: string): string => file.replace(/\\/g, "/");

/** An App Router route file whose metadata export Next.js applies: a `layout` or a `page`. */
export function isAppRouteFile(file: string): boolean {
  return APP_ROUTE_FILE.test(posix(file));
}

/** An App Router `layout`: it wraps every page below it. */
export function isAppLayoutFile(file: string): boolean {
  return APP_LAYOUT_FILE.test(posix(file));
}

// ---- the pages of a layout -----------------------------------------------------------------

/** What one route file gives to the <title>: through the metadata it exports, and through a <title> it
 *  renders, which React puts in the <head>. */
export interface RouteTitle {
  exported: MetadataTitle;
  rendered: Exclude<MetadataTitle, "empty">;
  /** A page that draws nothing: all it does is send elsewhere. */
  leaves: boolean;
}

/** The App Router route files of a scope. */
export interface AppRoutes {
  layouts: string[];
  pages: string[];
  titleOf(file: string): RouteTitle | undefined;
}

/** The answer for a document, and the route file it comes from when one settles it. */
export interface TitleAnswer {
  title: MetadataTitle;
  file?: string;
}

/** The route files of `files`, in the order of their paths. A folder `_x` has no address. */
export function appRoutes(files: Iterable<string>, titleOf: AppRoutes["titleOf"]): AppRoutes {
  const routes = [...files].filter((f) => isAppRouteFile(f) && !/\/_[^/]*\//.test(posix(f).replace(/^.*?(?:^|\/)app\//, "/"))).sort();
  const memo = new Map<string, RouteTitle | undefined>();
  return {
    layouts: routes.filter(isAppLayoutFile),
    pages: routes.filter((f) => !isAppLayoutFile(f)),
    titleOf(file) {
      if (!memo.has(file)) memo.set(file, titleOf(file));
      return memo.get(file);
    },
  };
}

const ROUTE_SCRIPT_EXTS = ["tsx", "jsx", "ts", "js"];

/** What Next.js gives one route file for a <title>. Metadata merges from the root layout down: its own
 *  export has the last word, then the nearest `layout` above it that says anything of a title. */
function ownTitle(route: string, routes: AppRoutes): MetadataTitle {
  const segs = route.split("/");
  const files = [route];
  // Up to the first `app`: a segment below it may have that name too.
  for (let end = segs.length - 1; end > segs.indexOf("app"); end--) files.push(...ROUTE_SCRIPT_EXTS.map((e) => `${segs.slice(0, end).join("/")}/layout.${e}`));
  const said = files.map((f) => routes.titleOf(f)).filter((t) => t !== undefined);
  const exported = said.map((t) => t.exported).find((t) => t !== "none") ?? "none";
  if (said.some((t) => t.rendered === "written")) return "written";
  return exported !== "written" && said.some((t) => t.rendered === "unresolved") ? "unresolved" : exported;
}

const untitled = (title: MetadataTitle): boolean => title === "none" || title === "empty";

/** Drawn beside another page: in a parallel slot (`@x`), or over the page it was opened from (`(.)x`). */
const isBeside = (page: string): boolean => page.split("/").some((s) => s.startsWith("@") || /^\(\.{1,3}\)/.test(s));
/** The address of a page: a slot and a group `(x)` are no part of it. */
const addressOf = (page: string): string =>
  page
    .split("/")
    .slice(0, -1)
    .filter((s) => !s.startsWith("@") && !/^\([^.)][^)]*\)$/.test(s))
    .join("/");

/** The title of the documents whose <head> the route file `route` renders. A `page`, or a layout that
 *  gets one, answers for itself. Any other layout is as good as the pages below it: one that nothing
 *  gives a title is a page without a title, and one nobody can read, or none at all, settles nothing. */
export function routeTitle(route: string, routes: AppRoutes): TitleAnswer {
  const own = ownTitle(route, routes);
  if (own === "written" || !isAppLayoutFile(route)) return { title: own, file: route };
  const dir = route.slice(0, route.lastIndexOf("/") + 1);
  const pages = routes.pages.filter((p) => p.startsWith(dir) && !routes.titleOf(p)?.leaves);
  if (!pages.length) return { title: "unresolved" };
  // The metadata of a slot is merged with the one of the page at the same address.
  const beside = new Map<string, string[]>();
  for (const p of pages) if (isBeside(p)) beside.set(addressOf(p), [...(beside.get(addressOf(p)) ?? []), p]);
  let open: TitleAnswer | undefined;
  for (const page of pages.filter((p) => !isBeside(p))) {
    const given = ownTitle(page, routes);
    const slots = untitled(given) ? (beside.get(addressOf(page)) ?? []).map((p) => ownTitle(p, routes)) : [];
    beside.delete(addressOf(page));
    if (given === "written" || (given === "none" && slots.includes("written"))) continue;
    if (untitled(given) && slots.every(untitled)) return { title: given, file: page };
    open ??= { title: "unresolved", file: page };
  }
  // Alone at its address, a slot is drawn beside something this does not read.
  for (const page of [...beside.values()].flat()) if (ownTitle(page, routes) !== "written") open ??= { title: "unresolved", file: page };
  return open ?? { title: "written" };
}

/** Why the title of a <head> that `file` renders is left to assess. */
export function openTitleReason(file: string, answer: TitleAnswer): string {
  const why =
    answer.title === "written"
      ? "writes an empty <title> beside the one of the Next.js metadata, and only the page shows which one is kept"
      : answer.file
        ? `has no <title>, and the one ${answer.file} gives through Next.js is not a text the source resolves`
        : "has no <title>, and no page.* file that could give one is in the audited scope";
  return `The <head> rendered by ${file} ${why}. Check the rendered title before deciding conformity.`;
}
