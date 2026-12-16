// src/exposure.ts alone: three independent properties of one element in one capture, and
// « unknown » wherever the capture does not say (#252).
import { describe, expect, it } from "vitest";

import { awaitsAnotherState, exposureOf, hidesSubtree, isDisplayHidden, wordsOf } from "../src/exposure.js";
import { accessibleName } from "../src/name.js";
import { type Doc, type El, attr, parseHtml } from "../src/parse/html.js";

type Css = Record<string, string>;
/** One element per line of the table: its own styles and box by id, visible and 100×20 otherwise. */
function captured(body: string, css: Record<string, Css> = {}, boxes: Record<string, [number, number, number, number]> = {}): Doc {
  const doc = parseHtml(`<html><body>${body}</body></html>`, "dom.html");
  const id = (el: El) => attr(el, "id") ?? el.tag;
  doc.signals = {
    styles: new Map(doc.elements.map((el, i) => [i, { i, tag: el.tag, css: { display: "block", visibility: "visible", opacity: "1", ...css[id(el)] } }])),
    boxes: new Map(
      doc.elements.map((el, i) => {
        const [x, y, w, h] = boxes[id(el)] ?? [0, 10, 100, 20];
        return [i, { i, tag: el.tag, x, y, w, h }];
      }),
    ),
  };
  return doc;
}
const of = (doc: Doc, id = "t"): string => {
  const { visual, at, tab } = exposureOf(doc.byId.get(id)!, doc);
  return `${visual} ${at} ${tab}`;
};
const BTN = '<button id="t">Envoyer</button>';

describe("exposureOf, on a capture: visual, assistive technology, Tab", () => {
  const cases: [string, string, Doc][] = [
    ["a plain control", "yes yes yes", captured(BTN)],
    ["text", "yes yes no", captured('<p id="t">x</p>')],
    ["display: none", "no no no", captured(BTN, { t: { display: "none" } })],
    ["an ancestor under display: none, its own display untouched", "no no no", captured(`<div id="a"><div>${BTN}</div></div>`, { a: { display: "none" } })],
    ["visibility: hidden", "no no no", captured(BTN, { t: { visibility: "hidden" } })],
    ["visibility taken back by the descendant", "yes yes yes", captured(`<div id="a">${BTN}</div>`, { a: { visibility: "hidden" } })],
    ["`hidden` overridden by the author's stylesheet", "yes yes yes", captured('<button id="t" hidden>x</button>')],
    ["opacity: 0 on an ancestor", "no yes yes", captured(`<div id="a">${BTN}</div>`, { a: { opacity: "0" } })],
    ["aria-hidden on an ancestor", "yes no yes", captured(`<div aria-hidden="true">${BTN}</div>`)],
    ["inert on an ancestor", "yes no no", captured(`<div inert>${BTN}</div>`)],
    ["off-screen to the left", "no yes yes", captured(BTN, {}, { t: [-9999, 10, 100, 20] })],
    ["scrolled past when the state was captured", "yes yes yes", captured(BTN, {}, { t: [0, -300, 100, 20], html: [0, -400, 100, 2000] })],
    ["pinned above the viewport", "no yes yes", captured(BTN, { t: { position: "fixed" } }, { t: [0, -50, 100, 20], html: [0, -400, 100, 2000] })],
    ["below the fold", "yes yes yes", captured(BTN, {}, { t: [0, 5000, 100, 20] })],
    [
      "clipped to a point for screen readers, through its wrapper",
      "no yes no",
      captured('<span id="a"><b id="t">x</b></span>', { a: { overflowX: "hidden", overflowY: "hidden" } }, { a: [0, 0, 1, 1] }),
    ],
    [
      "a slide outside its frame",
      "no yes yes",
      captured(`<div id="a">${BTN}</div>`, { a: { overflowX: "hidden", overflowY: "hidden" } }, { a: [0, 0, 300, 100], t: [300, 10, 300, 20] }),
    ],
    [
      "absolutely positioned outside a frame that does not contain it",
      "yes yes yes",
      captured(
        `<div id="a">${BTN}</div>`,
        { a: { overflowX: "hidden", overflowY: "hidden" }, t: { position: "absolute" } },
        { a: [0, 0, 300, 100], t: [300, 10, 300, 20] },
      ),
    ],
    ["a closed <details>", "no no no", captured(`<details><summary>S</summary>${BTN}</details>`)],
    ["the <summary> of a closed <details>", "yes yes yes", captured("<details><summary id='t'>S</summary>x</details>")],
    ["an open <details>", "yes yes yes", captured(`<details open><summary>S</summary>${BTN}</details>`)],
    ["a closed <dialog>", "no no no", captured(`<dialog id="d">${BTN}</dialog>`, { d: { display: "none" } })],
    ["an open <dialog>", "yes yes yes", captured(`<dialog id="d" open>${BTN}</dialog>`)],
    ["the page behind an open <dialog>: modal or not, the capture does not say", "yes unknown unknown", captured(`${BTN}<dialog open>x</dialog>`)],
    ["a disabled control", "yes yes no", captured('<button id="t" disabled>x</button>')],
    ["a control of a disabled <fieldset>", "yes yes no", captured(`<fieldset disabled>${BTN}</fieldset>`)],
    ["a control of its first <legend>", "yes yes yes", captured(`<fieldset disabled><legend>${BTN}</legend></fieldset>`)],
    [
      "a control of the first <legend> of two disabled <fieldset>",
      "yes yes no",
      captured(`<fieldset disabled><fieldset disabled><legend>${BTN}</legend></fieldset></fieldset>`),
    ],
    ["tabindex=-1", "yes yes no", captured('<button id="t" tabindex="-1">x</button>')],
    ["an unchecked radio button: one per group is a stop", "yes yes unknown", captured('<input type="radio" name="r" id="t">')],
  ];
  it.each(cases)("%s: %s", (_name, expected, doc) => expect(of(doc)).toBe(expected));

  it("says « unknown » for an element past the collector's cap, or with no box", () => {
    const doc = captured(BTN);
    doc.signals = { ...doc.signals, boxes: new Map() };
    expect(of(doc)).toBe("unknown yes yes");
    doc.signals = { ...doc.signals, styles: new Map() };
    expect(of(doc)).toBe("unknown unknown unknown");
  });
});

describe("exposureOf, on a source file: only what the markup itself says", () => {
  it.each([
    [BTN, "unknown unknown unknown"],
    [`<div hidden>${BTN}</div>`, "no no no"],
    [`<div style="display:none">${BTN}</div>`, "no no no"],
    [`<div aria-hidden="true">${BTN}</div>`, "unknown no unknown"],
    // A script opens these: the source cannot say in which state the page will be.
    [`<dialog>${BTN}</dialog>`, "unknown unknown unknown"],
    [`<div inert>${BTN}</div>`, "unknown unknown unknown"],
    ['<button id="t" class="sr-only">x</button>', "unknown unknown unknown"],
  ])("%s: %s", (html, expected) => expect(of(parseHtml(html, "a.html"))).toBe(expected));
});

describe("wordsOf: the text of an element, as it is quoted", () => {
  const words = (body: string, css: Record<string, Css> = {}): string => {
    const doc = captured(`<div id="t">${body}</div>`, css);
    return wordsOf(doc.byId.get("t")!, doc);
  };
  it("sets apart what a line break or a block sets apart, and nothing else", () => {
    expect(words("Réserver<br>le livre", { br: { display: "inline" } })).toBe("Réserver le livre");
    expect(words("<p>Réserver</p><p>le livre</p>")).toBe("Réserver le livre");
    expect(words('Réser<b id="b">ver</b>', { b: { display: "inline" } })).toBe("Réserver");
    expect(words('Réserver<b id="b">le livre</b>', { b: { display: "inline-block" } }), "no stylesheet says whether a space shows").toBe("Réserverle livre");
  });
  it("on a source file, the tag says it", () => {
    const doc = parseHtml('<ul id="t"><li>Un<br>deux</li><li>Tr<b>ois</b></li></ul>', "a.html");
    expect(wordsOf(doc.byId.get("t")!, doc)).toBe("Un deux Trois");
  });
});

describe("what is asked beside it", () => {
  it("a name is computed within its root, hidden or not, and leaves out what the stylesheet hides inside it", () => {
    const inner = '<button id="t"><span id="a">Fermer</span><span id="b"> la fenêtre</span></button>';
    const closed = captured(`<div id="d">${inner}</div>`, { d: { display: "none" }, b: { display: "none" } });
    const button = closed.byId.get("t")!;
    expect(isDisplayHidden(button, closed)).toBe(true);
    expect(hidesSubtree(button, closed)).toBe(false);
    expect(accessibleName(button, closed)).toBe("Fermer");
  });

  it("tells a state to explore from content no state will show", () => {
    const clip = { overflowX: "hidden", overflowY: "hidden" };
    const awaits = (doc: Doc) => awaitsAnotherState(doc.byId.get("t")!, doc);
    expect(awaits(captured(BTN, { t: { display: "none" } }))).toBe(true);
    expect(awaits(captured(`<div inert>${BTN}</div>`))).toBe(true);
    expect(awaits(captured(BTN, {}, { t: [-500, 10, 100, 20] }))).toBe(true);
    expect(awaits(captured(BTN, { t: clip }, { t: [0, 0, 1, 1] }))).toBe(false);
    expect(awaits(captured(`<div aria-hidden="true">${BTN}</div>`))).toBe(false);
    expect(awaits(captured(BTN))).toBe(false);
  });
});

describe("behind an open <dialog> whose modality was recorded (#255)", () => {
  const TWO = `${BTN}<dialog id="d" open><a id="lien" href="/x">x</a></dialog><dialog id="e" open><a id="autre" href="/y">y</a></dialog>`;
  const modal = (body: string, ...ids: string[]): Doc => {
    const doc = captured(body);
    doc.signals = { ...doc.signals, modals: ids.map((id) => doc.elements.indexOf(doc.byId.get(id)!)) };
    return doc;
  };
  it("is inert when the dialog is modal, and untouched when it is not", () => {
    const one = `${BTN}<dialog id="d" open><a id="lien" href="/x">x</a></dialog>`;
    expect([of(modal(one, "d")), of(modal(one, "d"), "lien")]).toEqual(["yes no no", "yes yes yes"]);
    expect([of(modal(one)), of(modal(one), "lien")]).toEqual(["yes yes yes", "yes yes yes"]);
    expect(of(modal(`<div inert><dialog id="d" open>${BTN}</dialog></div>`, "d")), "a modal dialog escapes the inertness around it").toBe("yes yes yes");
  });
  it("of several modal dialogs only one is live, and the capture does not say which", () => {
    const both = modal(TWO, "d", "e");
    expect([of(both), of(both, "lien"), of(both, "autre")]).toEqual(["yes no no", "yes unknown unknown", "yes unknown unknown"]);
    expect([of(modal(TWO, "e"), "lien"), of(modal(TWO, "e"), "autre")]).toEqual(["yes no no", "yes yes yes"]);
  });
  it("stays unknown when the record does not match the document", () => {
    const doc = captured(`${BTN}<dialog open>x</dialog>`);
    doc.signals = { ...doc.signals, modals: [0] };
    expect(of(doc)).toBe("yes unknown unknown");
  });
});
