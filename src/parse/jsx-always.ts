// WHAT A COMPONENT RENDERS WHATEVER HAPPENS, against what it renders in one branch only.
import { type AstNode, asNode, asNodes, walkAst } from "./jsx-ast.js";

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ClassMethod", "ObjectMethod"]);
/** What calls its function once for each item: never for an empty list. */
const PER_ITEM = new Set(["map", "flatMap", "filter", "forEach", "reduce"]);

const childrenOf = (n: AstNode): AstNode[] =>
  Object.values(n).flatMap((v) => (Array.isArray(v) ? v : [v]).filter((c): c is AstNode => typeof asNode(c)?.type === "string"));

/** What one function returns, the functions it holds left out. */
function returnsOf(n: AstNode): (AstNode | undefined)[] {
  if (n.type === "ReturnStatement") return [asNode(n.argument)];
  return childrenOf(n).flatMap((c) => (FUNCTIONS.has(c.type) || c.type.startsWith("Class") ? [] : returnsOf(c)));
}

/** Does the component this file exports render one of the elements `targets` names by their offset, on
 *  EVERY path? Each arm of a condition has to, and each return; a component or a constant of this file
 *  counts where it is used. `leaves`: the calls that end the render without drawing anything, `notFound()`.
 *  What a property is given is drawn when the component that gets it says so: it does not count. */
export function alwaysRenders(program: AstNode, targets: ReadonlySet<number>, leaves: RegExp): boolean {
  const bound = new Map<string, AstNode[]>();
  const bind = (id: AstNode | undefined, value: AstNode | undefined): void => {
    if (id?.type === "Identifier" && value) bound.set(String(id.name), [...(bound.get(String(id.name)) ?? []), value]);
  };
  walkAst(program, (n) => {
    if (n.type === "FunctionDeclaration" || n.type === "ClassDeclaration") bind(asNode(n.id), n);
    if (n.type === "VariableDeclaration" && n.kind === "const") for (const d of asNodes(n.declarations)) bind(asNode(d.id), asNode(d.init));
  });
  // A name two components give to two things is read as neither unless both answer.
  const named = (id: AstNode | undefined): boolean => bound.get(String(id?.name))?.every(always) ?? false;
  const isLeaving = (e: AstNode | undefined): boolean => e?.type === "CallExpression" && leaves.test(`${String(asNode(e.callee)?.name)}(`);
  /** Is the end of these statements out of reach, so that the returns say it all? */
  const ends = (s: AstNode | undefined): boolean => {
    if (s?.type === "BlockStatement") return ends(asNodes(s.body).at(-1));
    if (s?.type === "IfStatement") return ends(asNode(s.consequent)) && ends(asNode(s.alternate));
    return s !== undefined && (s.type !== "ExpressionStatement" || isLeaving(asNode(s.expression)));
  };

  const known = new Map<AstNode, boolean>();
  function always(n: AstNode | undefined): boolean {
    if (!n) return false;
    const before = known.get(n);
    if (before !== undefined) return before;
    known.set(n, false); // what renders itself
    const answer = compute(n);
    known.set(n, answer);
    return answer;
  }
  function compute(n: AstNode): boolean {
    if (FUNCTIONS.has(n.type)) {
      const body = asNode(n.body);
      if (body?.type !== "BlockStatement") return always(body);
      const given = returnsOf(body);
      return ends(body) && given.some(always) && given.every((g) => isLeaving(g) || always(g));
    }
    const callee = asNode(n.callee);
    switch (n.type) {
      case "JSXElement":
        return targets.has(n.start ?? -1) || asNodes(n.children).some(always) || named(asNode(asNode(n.openingElement)?.name));
      case "ConditionalExpression":
        return always(asNode(n.consequent)) && always(asNode(n.alternate));
      case "LogicalExpression":
        return always(asNode(n.left)) && always(asNode(n.right));
      case "Identifier":
        return named(n);
      case "CallExpression":
        return !PER_ITEM.has(String(asNode(callee?.property)?.name)) && (named(callee) || asNodes(n.arguments).some(always));
      case "VariableDeclarator":
        return always(asNode(n.init));
      case "MemberExpression":
      case "ObjectExpression":
        return false;
      default:
        return childrenOf(n).some(always);
    }
  }

  const body = asNodes(program.body);
  const main = body.flatMap((s) =>
    s.type === "ExportDefaultDeclaration"
      ? [asNode(s.declaration)]
      : asNodes(s.specifiers).flatMap((x) => (asNode(x.exported)?.name === "default" ? [asNode(x.local)] : [])),
  );
  const exported = body.flatMap((s) => (s.type === "ExportNamedDeclaration" && s.declaration ? [asNode(s.declaration)] : []));
  return [main, exported, body].find((all) => all.length)!.some(always);
}
