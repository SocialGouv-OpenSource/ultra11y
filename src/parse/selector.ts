// A SMALL CSS SELECTOR MATCHER over the parsed tree, for the two questions a capture raises: which
// element is this axe target, and can this `::before` rule draw something on this element?
//
// Three-valued on purpose. `true` and `false` are answers; `undefined` is « this selector uses
// something a static tree does not settle » (`:hover`, `:not(…)`, `:has(…)`), and the caller
// decides what the doubt is worth. Never a full CSS engine: nothing here parses a stylesheet.
import { type El, attr } from "./html.js";

type Test = (el: El) => boolean | undefined;
interface Step {
  tests: Test[];
  /** How this compound relates to the one on its LEFT. */
  combinator?: " " | ">" | "+" | "~";
}
export interface Selector {
  steps: Step[];
  /** `before`, `after`… when the selector draws a pseudo-element of its subject. */
  pseudoElement?: string;
}

const IDENT = "(?:\\\\.|[\\w-]|[^\\x00-\\x7f])+";
const TOKEN = new RegExp(
  [
    "(?<comma>\\s*,\\s*)",
    "\\s*(?<comb>[>+~])\\s*",
    "(?<space>\\s+)",
    "(?<any>\\*)",
    `#(?<id>${IDENT})`,
    `\\.(?<cls>${IDENT})`,
    `\\[\\s*(?<name>${IDENT})\\s*(?:(?<op>[~^$*|]?=)\\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|(?<bare>[^\\]\\s]+))\\s*(?<flag>[iIsS])?\\s*)?\\]`,
    `(?<colons>::?)(?<pseudo>${IDENT})(?:\\((?<arg>(?:[^()]|\\([^()]*\\))*)\\))?`,
    `(?<tag>${IDENT})`,
  ].join("|"),
  "y",
);
const unescapeIdent = (s: string): string => s.replace(/\\(.)/g, "$1");
const PSEUDO_ELEMENT = new Set(["before", "after"]);

function attributeTest(name: string, op: string | undefined, value: string, insensitive: boolean): Test {
  const fold = (s: string): string => (insensitive ? s.toLowerCase() : s);
  const want = fold(value);
  return (el) => {
    const raw = attr(el, name.toLowerCase()) ?? attr(el, name);
    if (raw === undefined) return false;
    const have = fold(raw);
    switch (op) {
      case undefined:
        return true;
      case "=":
        return have === want;
      case "~=":
        return want !== "" && have.split(/\s+/).includes(want);
      case "|=":
        return have === want || have.startsWith(`${want}-`);
      case "^=":
        return want !== "" && have.startsWith(want);
      case "$=":
        return want !== "" && have.endsWith(want);
      default:
        return want !== "" && have.includes(want);
    }
  };
}

const siblings = (el: El): El[] => (el.parent ? el.parent.children.filter((c): c is El => c.type === "element") : [el]);

/** The rank of an element among its siblings, and among those of its tag, both from 1. Read once per
 *  parent: a capture of thousands of rows is asked about thousands of them. */
const ranks = new WeakMap<El, Map<El, { child: number; type: number }>>();
function rankOf(el: El): { child: number; type: number } {
  if (!el.parent) return { child: 1, type: 1 };
  let row = ranks.get(el.parent);
  if (!row) {
    const perTag = new Map<string, number>();
    row = new Map(
      siblings(el).map((s, i) => {
        const type = (perTag.get(s.tag) ?? 0) + 1;
        perTag.set(s.tag, type);
        return [s, { child: i + 1, type }];
      }),
    );
    ranks.set(el.parent, row);
  }
  return row.get(el) ?? { child: 0, type: 0 };
}

/** Parse a selector list, or undefined when its syntax is beyond this matcher. */
export function parseSelectors(text: string): Selector[] | undefined {
  const out: Selector[] = [];
  let current: Selector = { steps: [{ tests: [] }] };
  const last = (): Step => current.steps[current.steps.length - 1]!;
  const source = text.trim();
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const g = TOKEN.exec(source)?.groups;
    if (!g) return undefined;
    if (g.comma !== undefined) {
      out.push(current);
      current = { steps: [{ tests: [] }] };
    } else if (g.comb !== undefined || g.space !== undefined) {
      current.steps.push({ tests: [], combinator: (g.comb ?? " ") as Step["combinator"] });
    } else if (g.id !== undefined) {
      const id = unescapeIdent(g.id);
      last().tests.push((el) => attr(el, "id") === id);
    } else if (g.cls !== undefined) {
      const cls = unescapeIdent(g.cls);
      last().tests.push((el) => (attr(el, "class") ?? "").split(/\s+/).includes(cls));
    } else if (g.name !== undefined) {
      last().tests.push(attributeTest(unescapeIdent(g.name), g.op, g.dq ?? g.sq ?? unescapeIdent(g.bare ?? ""), g.flag?.toLowerCase() === "i"));
    } else if (g.pseudo !== undefined) {
      const name = g.pseudo.toLowerCase();
      const nth = name === "nth-child" ? /^\s*(\d+)\s*$/.exec(g.arg ?? "")?.[1] : name === "first-child" ? "1" : undefined;
      if (PSEUDO_ELEMENT.has(name)) current.pseudoElement = name;
      // `::marker`, `::placeholder`… style something else than the element itself.
      else if (g.colons === "::") current.pseudoElement = name;
      else if (nth !== undefined) last().tests.push((el) => rankOf(el).child === Number(nth));
      else if (name === "nth-of-type" && /^\s*\d+\s*$/.test(g.arg ?? "")) last().tests.push((el) => rankOf(el).type === Number(g.arg));
      else if (name === "last-child") last().tests.push((el) => siblings(el).at(-1) === el);
      else if (name === "root") last().tests.push((el) => el.tag === "html");
      else last().tests.push(() => undefined);
    } else if (g.tag !== undefined) {
      const tag = unescapeIdent(g.tag).toLowerCase();
      last().tests.push((el) => el.tag.toLowerCase() === tag);
    }
  }
  return [...out, current];
}

/** Kleene « and »: one `false` settles it, a doubt survives everything else. */
function all(values: Iterable<boolean | undefined>): boolean | undefined {
  let doubt = false;
  for (const v of values) {
    if (v === false) return false;
    if (v === undefined) doubt = true;
  }
  return doubt ? undefined : true;
}

function matchesFrom(el: El, steps: Step[], at: number): boolean | undefined {
  const step = steps[at]!;
  const here = all(step.tests.map((t) => t(el)));
  if (here === false || at === 0) return here;
  const before: El[] = [];
  if (step.combinator === " " || step.combinator === ">") {
    for (let p = el.parent; p; p = p.parent) {
      before.push(p);
      if (step.combinator === ">") break;
    }
  } else {
    const row = siblings(el);
    const i = row.indexOf(el);
    before.push(...(step.combinator === "+" ? row.slice(Math.max(0, i - 1), i) : row.slice(0, i)));
  }
  let left: boolean | undefined = false;
  for (const candidate of before) {
    const v = matchesFrom(candidate, steps, at - 1);
    if (v === true) {
      left = true;
      break;
    }
    if (v === undefined) left = undefined;
  }
  return all([here, left]);
}

/** Does the element match? The pseudo-element, if any, is the caller's business. */
export const matchesSelector = (el: El, selector: Selector): boolean | undefined => matchesFrom(el, selector.steps, selector.steps.length - 1);
