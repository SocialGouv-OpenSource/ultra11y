// RGAA 9.1 — the headings of a state, and the passages drawn as titles with no heading markup (#263).
//
// The judge used to receive the list of <hx> and role="heading", which can answer neither « is this
// title the right one for its section? » nor « is there a title nobody marked up? ». What is pinned
// here is what it receives now, and that none of it decides anything. Pages are synthetic; their
// measures are written in `data-t` (size/weight) and `data-box` (x y w h) as a browser would give.
// The same on real measures: tests/headings.e2e.test.ts.
import { describe, expect, it } from "vitest";

import { SUBJECTS } from "../src/adjudicate-subjects.js";
import { attr, parseHtml } from "../src/parse/html.js";
import { runRules } from "../src/rules/registry.js";
import type { BoxEntry, SrEntry, StyleEntry } from "../src/types.js";

const INLINE = new Set(["a", "b", "strong", "em", "span", "small", "button", "label", "img"]);
const page = (body: string) => `<!doctype html><html lang="en"><head><title>T</title></head><body>${body}</body></html>`;

/** The page as a capture: computed type inherited from the nearest `data-t`, every block on a line
 *  of its own unless `data-box` places it. */
function captured(body: string, sr?: SrEntry[]) {
  const doc = parseHtml(page(body), "p.html");
  const styles = new Map<number, StyleEntry>();
  const boxes = new Map<number, BoxEntry>();
  const type = new Map<unknown, string>();
  doc.elements.forEach((el, i) => {
    const t = attr(el, "data-t") ?? type.get(el.parent) ?? "16/400";
    type.set(el, t);
    const [size, weight] = t.split("/");
    const css = attr(el, "data-css") ?? (INLINE.has(el.tag) ? "inline" : "block");
    styles.set(i, {
      i,
      tag: el.tag,
      css: { display: css, visibility: "visible", fontSize: `${size}px`, fontWeight: weight!, backgroundColor: attr(el, "data-bg") ?? "rgba(0, 0, 0, 0)" },
    });
    const [x, y, w, h] = (attr(el, "data-box") ?? `0 ${i * 30} 600 24`).split(" ").map(Number);
    boxes.set(i, { i, x: x!, y: y!, w: w!, h: h! } as BoxEntry);
  });
  doc.signals = { styles, boxes, ...(sr ? { sr: { v: 1, entries: sr } } : {}) };
  return doc;
}
const notes = (doc: ReturnType<typeof captured>) => SUBJECTS.headingOutline!([doc]).map((x) => x.ev.note ?? "");
const leads = (body: string) =>
  notes(captured(`<h1 data-t="32/700">Garden</h1><p>${"The plots are tended all year round. ".repeat(6)}</p>${body}`))
    .filter((n) => n.startsWith("visual title"))
    .map((n) => /text="([^"]*)"/.exec(n)![1]);
const TEXT = "<p>The garden is open every day from dawn to dusk.</p>";

describe("9.1.3 — the visual titles are leads built from measures", () => {
  it("a short text set larger, or bolder, than what follows it", () => {
    expect(leads(`<div data-t="24/400">Opening hours</div>${TEXT}`)).toEqual(["Opening hours"]);
    expect(leads(`<p data-t="16/700">Opening hours</p>${TEXT}`)).toEqual(["Opening hours"]);
    expect(leads(`<p><strong data-t="16/700">Opening hours</strong></p>${TEXT}`)).toEqual(["Opening hours"]);
    expect(leads(`<p><strong data-t="16/700">Opening hours</strong><br>Every day from dawn to dusk.</p>`)).toEqual(["Opening hours"]);
  });

  it("says what was measured, and that it is no verdict", () => {
    const doc = captured(`<div class="t" data-t="24/700">Opening hours</div>${TEXT}`);
    const lead = notes(doc).find((n) => n.startsWith("visual title"));
    expect(lead).toMatch(
      /: 24px, weight 700, alone on its line, before "The garden is open.*" \(16px, weight 400\); text of the page: 16px, weight 400; box 600×24px/,
    );
    expect(lead).toMatch(/a lead: does it title/);
  });

  it("none when the same passage is a heading, by tag or by role", () => {
    expect(leads(`<h2 data-t="24/400">Opening hours</h2>${TEXT}`)).toEqual([]);
    expect(leads(`<div role="heading" aria-level="2" data-t="24/400">Opening hours</div>${TEXT}`)).toEqual([]);
  });

  it.each([
    ["a caption", `<table><caption data-t="20/700">Plots</caption><tr><td>10 m²</td></tr></table>`],
    ["a label", `<label data-css="block" data-t="20/700">Your name</label>${TEXT}`],
    ["a text that names a field", `<div data-t="20/700">Your name</div><input name="n">`],
    ["the name of a group of fields", `<p id="g" data-t="20/700">Delivery</p><div role="group" aria-labelledby="g">${TEXT}</div>`],
    ["a legend", `<fieldset><legend data-t="20/700">Delivery</legend>${TEXT}</fieldset>`],
    ["a table header", `<table><tr><th data-t="20/700">Size</th><td>10 m²</td></tr></table>`],
    ["the caption of a figure", `<figure><figcaption data-t="20/700">The gate</figcaption></figure>${TEXT}`],
    ["a quotation", `<blockquote><p data-t="24/400">The best hour of my week</p></blockquote>${TEXT}`],
    ["a text in quotation marks", `<p data-t="24/400">« The best hour of my week »</p>${TEXT}`],
    ["a price", `<p data-t="28/700">From 12 € / month</p>${TEXT}`],
    ["a figure", `<p data-t="40/700">1 250</p>${TEXT}`],
    ["a button", `<button data-t="20/700" data-css="block">Join the garden</button>${TEXT}`],
    ["a link drawn as a button", `<p><a href="/j" data-t="20/700" data-bg="rgb(0, 51, 68)">Join the garden</a></p>${TEXT}`],
    ["a menu", `<nav><p data-t="20/700">Browse</p>${TEXT}</nav>`],
    ["a hidden text", `<p data-t="24/700" data-css="none">Opening hours</p>${TEXT}`],
    ["a visually hidden text", `<p data-t="24/700" data-box="-9999 0 100 20">Opening hours</p>${TEXT}`],
    ["a sentence", `<p data-t="16/700">Please close the gate behind you.</p>${TEXT}`],
    ["a bold word in a sentence", `<p><strong data-t="16/700">Deer</strong> come down at night</p>${TEXT}`],
    ["a label beside its value", `<div data-t="16/700" data-box="0 900 80 24">Status</div><div data-box="100 900 80 24">Open</div>`],
    ["a bold list item", `<ul><li data-t="16/700">Spades</li><li>Forks</li></ul>`],
    ["a text with nothing after it", `<p data-t="24/700">See you soon</p>`],
    ["the stand-in of a blocked video", `<div class="fr-consent-placeholder"><p data-t="20/700">Video is disabled</p>${TEXT}</div>`],
  ])("not %s", (_what, body) => {
    expect(leads(body)).toEqual([]);
  });

  it("a title with a figure in it, or on a card that is a link, stays one", () => {
    expect(leads(`<p data-t="24/400">Plots under 50 € a year</p>${TEXT}`)).toEqual(["Plots under 50 € a year"]);
    expect(leads(`<a href="/w" data-css="block" data-bg="rgb(238, 238, 255)"><div data-t="24/400">Workshops</div>${TEXT}</a>`)).toEqual(["Workshops"]);
  });

  it("the drawn copy of a visually hidden heading says that the heading exists", () => {
    const found = notes(captured(`<h2 data-box="-9999 0 100 20">Opening hours</h2><p aria-hidden="true" data-t="24/700">Opening hours</p>${TEXT}`));
    expect(found.find((n) => n.startsWith("visual title"))).toMatch(/an exposed heading of this state has the same text/);
  });

  it("a source file is not measured, and the outline says so", () => {
    const found = notes(parseHtml(page(`<h1>A</h1><h2>B</h2><div class="title">C</div>${TEXT}`), "p.html"));
    expect(found.some((n) => n.startsWith("visual title"))).toBe(false);
    expect(found.at(-1)).toMatch(/visual titles: NOT looked for \(no computed styles\)/);
  });
});

describe("9.1.1 and 9.1.2 — each heading with its level and what it opens", () => {
  it("tells a valid heading, an empty one and one that names nothing apart", () => {
    const found = notes(
      captured(`<h1>Garden</h1><h2>Opening hours</h2><p>Every day.</p><h2>Section 3</h2><p>Ask the office.</p><h2></h2><p>No water in winter.</p>`),
    );
    expect(found).toContain(`<h1> level 1 text="Garden" opens nothing`);
    expect(found).toContain(`<h2> level 2 text="Opening hours" opens="Every day."`);
    expect(found).toContain(`<h2> level 2 text="Section 3" opens="Ask the office."`);
    expect(found).toContain(`<h2> level 2 text="" EMPTY: no text and no accessible name opens="No water in winter."`);
    expect(found.at(-1)).toMatch(/outline, 4 headings: h1 "Garden" > h2 "Opening hours" > h2 "Section 3" > h2 "EMPTY"/);
  });

  it("reads the level ARIA gives, and says when a role gives none", () => {
    const found = notes(captured(`<h2 aria-level="3">A</h2><div role="heading">B</div><h2><img src="l.svg" alt="Logo"></h2>`));
    expect(found[0]).toMatch(/^<h2> level 3 text="A"/);
    expect(found[1]).toMatch(/role="heading"> no aria-level \(9\.1\.3 asks for one\) text="B"/);
    expect(found[2]).toMatch(/text="" name="Logo"/);
  });

  it("the heading of a closed panel opens neither the text after it, nor another panel", () => {
    const closed = `<h2>News</h2><div data-css="none"><h2>Filters</h2><p>By date</p></div><div data-css="none"><p>Other panel</p></div><p>The fair is in October.</p>`;
    const found = notes(captured(closed));
    expect(found[0]).toBe(`<h2> level 2 text="News" opens="The fair is in October."`);
    expect(found[1]).toMatch(/text="Filters" opens="By date" \[in this state: not visible, not exposed/);
    expect(found.at(-1)).toMatch(/h2 "Filters" \(hidden in this state\)/);
  });

  it("the last heading of the content does not open the footer", () => {
    const found = notes(captured(`<main><h1>Garden</h1><p>Sixty plots.</p></main><footer><p>Legal notice</p></footer>`));
    expect(found[0]).toBe(`<h1> level 1 text="Garden" opens="Sixty plots."`);
  });

  it("two states of a page are one class where they agree, two where they differ", () => {
    const at = (panel: string, results: string) =>
      captured(
        `<h1>Catalogue</h1><h2>Results</h2><p>${results}</p><h2>Contact</h2><p>Call us.</p><div data-css="${panel}"><h2>Rules</h2><p>No bonfires.</p></div>`,
      );
    const classes = (text: string, other: string) =>
      new Set(
        SUBJECTS.headingOutline!([at("none", "None yet."), at("block", other)])
          .filter((x) => x.ev.note?.includes(`text="${text}"`))
          .map((x) => x.cls),
      ).size;
    expect(classes("Contact", "Two books.")).toBe(1);
    expect(classes("Rules", "Two books.")).toBe(2);
    expect(classes("Results", "Two books.")).toBe(2);
  });

  it("states where the accessibility tree disagrees with the markup", () => {
    const body = `<h1>Garden</h1><h2>Hours</h2>`;
    const entry = (i: number, tag: string, level: number): SrEntry => ({ role: "heading", name: "x", states: [], text: `heading level ${level} "x"`, i, tag });
    const agree = notes(captured(body, [entry(4, "h1", 1), entry(5, "h2", 2)]));
    expect(agree.at(-1)).toMatch(/accessibility tree: same levels/);
    const differ = notes(captured(body, [entry(4, "h1", 1)]));
    expect(differ[1]).toMatch(/accessibility tree of this state: NOT a heading/);
    expect(differ.at(-1)).toMatch(/accessibility tree: differs on 1 exposed heading/);
  });
});

describe("nothing here decides 9.1", () => {
  it("a visual title raises no finding, and the empty heading still does", () => {
    const ids = (body: string) => runRules(captured(body)).map((f) => f.ruleId);
    const title = ids(`<main><h1>Garden</h1><div data-t="24/700">Opening hours</div>${TEXT}</main>`);
    const marked = ids(`<main><h1>Garden</h1><h2 data-t="24/700">Opening hours</h2>${TEXT}</main>`);
    expect(title).toEqual(marked);
    expect(ids(`<main><h1>Garden</h1><h2></h2>${TEXT}</main>`)).toContain("empty-heading");
    expect(ids(`<main><h1>Garden</h1><h4>Hours</h4>${TEXT}</main>`)).toContain("heading-order-skip");
  });
});
