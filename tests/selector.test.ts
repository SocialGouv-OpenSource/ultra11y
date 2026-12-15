// The small selector matcher behind two questions about a capture: which element axe names, and
// whether a `::before` rule may draw on an element. What it does not know it says (`undefined`).
import { describe, expect, it } from "vitest";
import { matchesSelector, parseSelectors } from "../src/parse/selector.js";
import { parseSource } from "../src/parse/source.js";

const doc = parseSource(
  `<html><body><main id="m"><ul class="nav main"><li><a href="/a" data-x="one two">A</a></li><li class="on"><a href="/b.html">B</a></li></ul><p>t</p></main></body></html>`,
  "p.html",
);
/** The text of every element the selector surely matches, and of those it may match. */
const hits = (selector: string) => {
  const parsed = parseSelectors(selector);
  const by = (want: boolean | undefined) =>
    doc.elements.filter((e) => {
      const all = parsed!.map((s) => matchesSelector(e, s));
      return want === true ? all.includes(true) : !all.includes(true) && all.includes(undefined);
    });
  return { yes: by(true).map((e) => e.tag), maybe: by(undefined).map((e) => e.tag) };
};

describe("matchesSelector", () => {
  it.each([
    ["#m", ["main"]],
    ["ul.nav.main", ["ul"]],
    ["ul > li > a", ["a", "a"]],
    ["main a", ["a", "a"]],
    ["main > a", []],
    ["li:nth-child(2) > a", ["a"]],
    ["li:first-child", ["li"]],
    ["li + li", ["li"]],
    ["ul ~ p", ["p"]],
    ['a[href$="b.html"]', ["a"]],
    ['a[data-x~="two"]', ["a"]],
    ["a[href='/a']", ["a"]],
    ["p, main", ["main", "p"]],
  ])("%s", (selector, tags) => {
    expect(hits(selector)).toEqual({ yes: tags, maybe: [] });
  });

  it("says it does not know, instead of yes or no, on what a static tree does not settle", () => {
    expect(hits("a:hover")).toEqual({ yes: [], maybe: ["a", "a"] });
    expect(hits("p:not(.x)").maybe).toEqual(["p"]);
  });

  it("settles a no even beside something it does not know", () => {
    expect(hits("table:hover")).toEqual({ yes: [], maybe: [] });
  });

  it("keeps the pseudo-element apart from its subject", () => {
    expect(parseSelectors("a.x::before")![0]!.pseudoElement).toBe("before");
    expect(parseSelectors("a:after")![0]!.pseudoElement).toBe("after");
    expect(parseSelectors("a:hover")![0]!.pseudoElement).toBeUndefined();
  });

  it("gives up on a syntax it cannot read", () => {
    expect(parseSelectors("a { color: red }")).toBeUndefined();
  });
});
