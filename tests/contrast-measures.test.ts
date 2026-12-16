// ONE MEASURE, ONE RECORD (#264). RGAA 3.2 (texts) and 3.3 (components) are measured by a single
// function, from the capture alone, and the finding, the judge's brief and the report read its
// record. These are the cases the record has to hold: what fails, what a special case exempts,
// what cannot be measured — and that the last one is said, never guessed and never a conformity.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { checkDecided } from "../src/check.js";
import { contrastRatio, parseColor } from "../src/color.js";
import { contrastLine } from "../src/messages.js";
import { parseSource } from "../src/parse/source.js";
import { contrastMeasures } from "../src/rules/rendered.js";
import { renderReport } from "../src/report.js";
import { attachSignals, PAGES_DIR, SNAPSHOT_VERSION, writeSnapshot } from "../src/snapshot.js";
import { derivePackResults, finalVerdicts } from "../src/standards/derive.js";
import { testRecord } from "../src/test-record.js";
import type { AuditResult, ContrastMeasure } from "../src/types.js";
import { mergeSnapshotAudit } from "../src/scan.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-contrast-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

type Css = Record<string, string>;
type Box = [x: number, y: number, w: number, h: number];
interface Page {
  body: string;
  /** Computed styles by element id; `body` is white unless it says otherwise. */
  css?: Record<string, Css>;
  boxes?: Record<string, Box>;
  /** Stylesheet rules; `null` for a digest with an unreadable sheet. */
  rules?: { selector: string; decls: Css }[] | null;
  axe?: Record<string, unknown>;
}
const TEXT: Css = { color: "rgb(0, 0, 0)", fontSize: "16px", fontWeight: "400" };
const line = (colour: string): Css =>
  Object.fromEntries(
    ["Top", "Right", "Bottom", "Left"].flatMap((s) => [
      [`border${s}Style`, "solid"],
      [`border${s}Width`, "1px"],
      [`border${s}Color`, colour],
    ]),
  );

function capture(page: Page, id = "p"): string {
  const dom = `<!doctype html><html lang="fr"><head><title>T</title></head><body id="body">${page.body}</body></html>`;
  const doc = parseSource(dom, "p.html");
  const css: Record<string, Css> = { ...page.css, body: { backgroundColor: "rgb(255, 255, 255)", ...page.css?.body } };
  const key = (i: number): string => doc.elements[i]!.attribs.id ?? "";
  const entries = doc.elements.map((e, i) => ({ i, tag: e.tag, css: css[key(i)] ?? {} }));
  const boxes = doc.elements.map((e, i) => {
    const [x, y, w, h] = page.boxes?.[key(i)] ?? [0, 0, 0, 0];
    return { i, tag: e.tag, x, y, w, h };
  });
  writeSnapshot(root, {
    meta: { v: SNAPSHOT_VERSION, id, name: id, url: `https://x.example/${id}` },
    dom,
    styles: { v: 1, entries },
    ...(page.boxes ? { boxes: { v: 1, entries: boxes.filter((_, i) => page.boxes?.[key(i)]) } } : {}),
    css: { v: 1, rules: page.rules ?? [], unreadable: page.rules === null ? 1 : 0 },
    ...(page.axe ? { axe: page.axe } : {}),
  } as unknown as Parameters<typeof writeSnapshot>[1]);
  return join(root, PAGES_DIR, id, "dom.html");
}
import { readFileSync } from "node:fs";
function measures(page: Page, subject: ContrastMeasure["subject"]): ContrastMeasure[] {
  const file = capture(page);
  const doc = parseSource(readFileSync(file, "utf8"), file);
  attachSignals(doc);
  return contrastMeasures(doc)
    .map((x) => x.m)
    .filter((m) => m.subject === subject);
}
const text = (page: Page) => measures(page, "text");
const component = (page: Page) => measures(page, "component");
const run = (page: Page): AuditResult => runAudit({ inputs: [capture(page)] });
const rgaa = (audit: AuditResult, id: string) => derivePackResults(audit, "rgaa").find((r) => r.id === id)!;
const p = (css: Css, body = '<p id="t">Un texte</p>', more: Record<string, Css> = {}): Page => ({ body, css: { t: { ...TEXT, ...css }, ...more } });

describe("3.2: the texts", () => {
  it("fails a normal text under 4.5:1, with everything needed to check it", () => {
    const [m] = text(p({ color: "rgb(138, 138, 138)" }));
    expect(m).toMatchObject({
      v: 1,
      subject: "text",
      outcome: "fail",
      selector: "p#t",
      state: "p",
      foreground: { r: 138, g: 138, b: 138 },
      background: { r: 255, g: 255, b: 255 },
      fontSize: 16,
      fontWeight: 400,
      threshold: 4.5,
      resolved: "opaque",
    });
    expect(m!.exception).toBeUndefined();
    expect(m!.ratio).toBe(contrastRatio(m!.foreground as never, m!.background as never));
  });

  it("compares before rounding: 4.499:1 fails, and is not written 4.50:1", () => {
    // 4.49905… : two decimals would say 4.50.
    const page = p({ color: "rgb(90, 124, 135)" });
    const ratio = contrastRatio(parseColor("rgb(90, 124, 135)")!, parseColor("white")!);
    expect(ratio).toBeLessThan(4.5);
    expect(ratio.toFixed(2)).toBe("4.50");
    expect(text(page)[0]).toMatchObject({ outcome: "fail", ratio });
    expect(run(page).findings.find((f) => f.ruleId === "rendered-contrast")!.message).toContain("4.49:1");
  });

  it.each([
    ["24px normal", { fontSize: "24px" }, 3],
    ["23.9px normal", { fontSize: "23.9px" }, 4.5],
    ["18.66px bold", { fontSize: "18.66px", fontWeight: "700" }, 3],
    ["18px bold", { fontSize: "18px", fontWeight: "700" }, 4.5],
  ])("applies the threshold of the displayed size: %s", (_name, css, threshold) => {
    expect(text(p({ color: "rgb(138, 138, 138)", ...css }))[0]).toMatchObject({ threshold, outcome: threshold === 3 ? "pass" : "fail" });
  });

  it("composites the transparencies of the text and of every background under it", () => {
    const [m] = text(
      p({ color: "rgba(0, 0, 0, 0.5)" }, '<div id="a"><div id="b"><p id="t">Un texte</p></div></div>', {
        a: { backgroundColor: "rgb(0, 0, 0)" },
        b: { backgroundColor: "rgba(255, 255, 255, 0.5)" },
      }),
    );
    expect(m).toMatchObject({ resolved: "composited", outcome: "fail" });
    expect(m!.background!.r).toBeCloseTo(127.5, 6);
    expect(m!.foreground!.r).toBeCloseTo(63.75, 6);
  });

  it("composites an opacity group with what is under it", () => {
    const [m] = text(p({ color: "rgb(0, 0, 0)" }, '<div id="a"><p id="t">Un texte</p></div>', { a: { opacity: "0.4" } }));
    expect(m!.foreground!.r).toBeCloseTo(153, 6);
    expect(m).toMatchObject({ outcome: "fail", resolved: "composited" });
  });

  it.each([
    ["a background image", { backgroundImage: 'url("x.png")' }, "background-image"],
    ["a gradient", { backgroundImage: "linear-gradient(red, blue)" }, "gradient"],
    ["a filter", { filter: "brightness(0.5)" }, "effect"],
    ["a colour syntax it does not read", { backgroundColor: "color(display-p3 1 0 0)" }, "colour-syntax"],
    ["no opaque background", { backgroundColor: "rgba(0, 0, 0, 0)" }, "no-opaque-background"],
  ])("states %s as unmeasured, with no value at all", (_name, body, unresolved) => {
    const page = p({ color: "rgb(200, 200, 200)" }, undefined, { body });
    const [m] = text(page);
    expect(m).toMatchObject({ outcome: "unmeasured", unresolved });
    expect(m!.ratio).toBeUndefined();
    expect(m!.background).toBeUndefined();
  });

  it("does measure over an image that an opaque colour hides, and on the white canvas of a light scheme", () => {
    expect(
      text(p({}, '<div id="a"><p id="t">Un texte</p></div>', { body: { backgroundImage: 'url("x.png")' }, a: { backgroundColor: "rgb(255, 255, 255)" } }))[0],
    ).toMatchObject({ outcome: "pass" });
    const bare = { backgroundColor: "rgba(0, 0, 0, 0)" };
    const page = (colorScheme: string): Page => ({ body: '<p id="t">Un texte</p>', css: { body: bare, t: TEXT, html: { colorScheme } } });
    const withRoot = (scheme: string): ContrastMeasure => {
      const file = capture(page(scheme));
      writeFileSync(file, readFileSync(file, "utf8").replace("<html ", '<html id="html" '));
      const doc = parseSource(readFileSync(file, "utf8"), file);
      attachSignals(doc);
      doc.signals!.styles!.get(0)!.css = { colorScheme: scheme };
      return contrastMeasures(doc).find((x) => x.m.subject === "text")!.m;
    };
    expect(withRoot("normal")).toMatchObject({ outcome: "pass", background: { r: 255, g: 255, b: 255 } });
    expect(withRoot("light dark")).toMatchObject({ outcome: "unmeasured", unresolved: "no-opaque-background" });
  });

  it("does not take the ancestor's colour for the background when another element is painted behind", () => {
    const body = '<div id="hero"><img id="img" src="x.jpg" alt=""><p id="t">Un texte</p></div>';
    const boxes: Record<string, Box> = { img: [0, 0, 800, 400], t: [20, 20, 300, 40] };
    const over = (t: Css): Page => ({ body, boxes, css: { t: { ...TEXT, ...t } } });
    expect(text(over({ position: "absolute", zIndex: "auto" }))[0]).toMatchObject({ outcome: "unmeasured", unresolved: "overlap" });
    // A background of its own hides the picture: there is nothing left to doubt.
    expect(text(over({ position: "absolute", zIndex: "auto", backgroundColor: "rgb(255, 255, 255)" }))[0]).toMatchObject({ outcome: "pass" });
  });

  it("is not disturbed by what is painted in front: a sticky header changes no background", () => {
    const page: Page = {
      body: '<header id="h"><img id="logo" src="x.png" alt=""></header><p id="t">Un texte</p>',
      boxes: { h: [0, 0, 800, 80], logo: [0, 0, 80, 80], t: [0, 60, 300, 40] },
      css: { h: { position: "sticky", zIndex: "10", backgroundColor: "rgb(0, 0, 0)" }, t: TEXT },
    };
    expect(text(page)[0]).toMatchObject({ outcome: "pass" });
  });

  it("sees the pseudo-element stretched behind a text", () => {
    const page = p({ color: "rgb(255, 255, 255)" }, '<div id="a"><p id="t">Un texte</p></div>');
    const veil = { content: '""', position: "absolute", top: "0px", right: "0px", bottom: "0px", left: "0px", backgroundColor: "rgb(0, 0, 0)" };
    expect(text({ ...page, rules: [{ selector: "#a::before", decls: veil }] })[0]).toMatchObject({ outcome: "unmeasured", unresolved: "pseudo-element" });
    expect(text({ ...page, rules: [{ selector: "#other::before", decls: veil }] })[0]).toMatchObject({ outcome: "fail" });
  });

  it("leaves the text of a disabled control, and of its label, outside the criterion", () => {
    const grey = { ...TEXT, color: "rgb(200, 200, 200)" };
    const page: Page = {
      body: '<label id="l" for="c">Nom</label><input id="c" disabled><button id="b" disabled>Envoyer</button><fieldset disabled><button id="d">Ok</button></fieldset>',
      css: { l: grey, b: grey, c: grey, d: grey },
    };
    expect(text(page).map((m) => [m.selector, m.outcome, m.exception])).toEqual([
      ["label#l", "exempt", "inactive"],
      ["button#b", "exempt", "inactive"],
      ["button#d", "exempt", "inactive"],
    ]);
    expect(rgaa(run(page), "3.2").status).not.toBe("NC");
  });

  it("measures the label of a control that its place in the first legend leaves active", () => {
    const page = (legend: string): Page => ({
      body: `<fieldset disabled><legend>${legend}</legend><label id="r" for="i">Rue</label><input id="i"></fieldset>`,
      css: { l: { ...TEXT, color: "rgb(200, 200, 200)" }, r: { ...TEXT, color: "rgb(200, 200, 200)" } },
    });
    const outcomes = (legend: string) => text(page(legend)).map((m) => [m.selector, m.outcome]);
    expect(outcomes('<label id="l"><input id="c" type="checkbox"> Autre adresse</label>')).toEqual([
      ["label#l", "fail"],
      ["label#r", "exempt"],
    ]);
    // The legend of a group in which nothing is active.
    expect(outcomes('<span id="l">Autre adresse</span>')).toEqual([
      ["span#l", "exempt"],
      ["label#r", "exempt"],
    ]);
  });

  it.each([
    ["decorative", '<p id="t" aria-hidden="true">Un texte</p>', {}],
    ["logo", '<p id="t" class="site-logo">Un texte</p>', {}],
    ["mechanism", '<button id="m">Contraste renforcé</button><p id="t">Un texte</p>', { m: TEXT }],
    ["text-shadow", '<p id="t">Un texte</p>', {}],
  ])("a failure that may be a special case (%s) is measured, and left to the judge", (exception, body, more) => {
    const page = p({ color: "rgb(200, 200, 200)", ...(exception === "text-shadow" ? { textShadow: "rgb(0, 0, 0) 0px 0px 4px" } : {}) }, body, more);
    const audit = run(page);
    const f = audit.findings.find((x) => x.ruleId === "rendered-contrast")!;
    expect(f.contrast).toMatchObject({ outcome: "fail", exception });
    const row = rgaa(audit, "3.2");
    expect(row.status).not.toBe("NC");
    expect(row.candidateFindings?.map((x) => x.ruleId)).toContain("rendered-contrast");
  });

  it("knows the 18.5px limit of RGAA 3.2.4, which WCAG writes 18.66px", () => {
    const page = p({ color: "rgb(138, 138, 138)", fontSize: "18.5px", fontWeight: "700" });
    expect(text(page)[0]).toMatchObject({ outcome: "fail", exception: "large-bold" });
    expect(rgaa(run(page), "3.2").status).not.toBe("NC");
  });
});

describe("3.3: the components", () => {
  const field = (css: Css, more: Partial<Page> = {}): Page => ({
    body: '<input id="c" type="text" aria-label="Nom">',
    css: { c: css },
    boxes: { c: [0, 0, 200, 30] },
    ...more,
  });
  const WHITE = { backgroundColor: "rgb(255, 255, 255)" };

  it("fails a field whose only boundary is under 3:1, and passes it at 3:1", () => {
    expect(component(field({ ...WHITE, ...line("rgb(230, 230, 230)") }))[0]).toMatchObject({
      outcome: "fail",
      part: "border",
      threshold: 3,
      selector: "input#c",
    });
    expect(component(field({ ...WHITE, ...line("rgb(118, 118, 118)") }))[0]).toMatchObject({ outcome: "pass", part: "border" });
    expect(rgaa(run(field({ ...WHITE, ...line("rgb(230, 230, 230)") })), "3.3").status).toBe("NC");
  });

  it("composites a translucent border before measuring it", () => {
    const [m] = component(field({ ...WHITE, ...line("rgba(0, 0, 0, 0.1)") }));
    expect(m).toMatchObject({ outcome: "fail", resolved: "composited" });
    expect(m!.foreground!.r).toBeCloseTo(229.5, 6);
  });

  it("needs no visible border on a button identified by its text", () => {
    const page: Page = { body: '<button id="c">Envoyer</button>', css: { c: { ...TEXT, ...WHITE, ...line("rgb(230, 230, 230)") } } };
    expect(component(page)[0]).toMatchObject({ outcome: "exempt", exception: "text-identified" });
    expect(rgaa(run(page), "3.3").status).not.toBe("NC");
  });

  it("asks nothing of a disabled field", () => {
    expect(component(field({ ...WHITE, ...line("rgb(230, 230, 230)") }, { body: '<input id="c" disabled>' }))[0]).toMatchObject({
      outcome: "exempt",
      exception: "inactive",
    });
  });

  // HTML disables what a disabled fieldset holds, except what is in its first legend.
  it.each<[string, string, string]>([
    ["a checkbox in the first legend of a disabled fieldset is active", "<fieldset disabled><legend>@</legend></fieldset>", "fail"],
    ["the rest of that fieldset is not", "<fieldset disabled><legend>L</legend>@</fieldset>", "exempt"],
    ["a second legend gives no exception", "<fieldset disabled><legend>L</legend><legend>@</legend></fieldset>", "exempt"],
    ["nor does a legend that is not its child", "<fieldset disabled><div><legend>@</legend></div></fieldset>", "exempt"],
    [
      "an outer disabled fieldset still disables it",
      "<fieldset disabled><legend>L</legend><fieldset disabled><legend>@</legend></fieldset></fieldset>",
      "exempt",
    ],
    ["the legend of an outer one spares what it holds", "<fieldset disabled><legend><fieldset>@</fieldset></legend></fieldset>", "fail"],
    ["aria-disabled holds in a legend too", '<fieldset disabled><legend aria-disabled="true">@</legend></fieldset>', "exempt"],
  ])("%s", (_what, around, outcome) => {
    const page: Page = {
      body: around.replace("@", '<input id="c" type="checkbox" aria-label="Livrer">'),
      css: { c: { ...WHITE, appearance: "none", ...line("rgb(235, 235, 235)") } },
      boxes: { c: [0, 0, 20, 20] },
    };
    expect(component(page)[0]).toMatchObject({ outcome, ...(outcome === "exempt" ? { exception: "inactive" } : {}) });
    expect(rgaa(run(page), "3.3").status === "NC").toBe(outcome === "fail");
  });

  it("exempts the browser's own rendering only when the capture shows the author changed nothing", () => {
    const box = (css: Css) =>
      component({ body: '<input id="c" type="checkbox">', css: { c: { backgroundColor: "rgba(0, 0, 0, 0)", ...css } }, boxes: { c: [0, 0, 13, 13] } })[0];
    expect(box({ appearance: "auto", accentColor: "auto" })).toMatchObject({ outcome: "exempt", exception: "browser-default" });
    expect(box({ appearance: "auto", accentColor: "rgb(250, 250, 250)" })).toMatchObject({ outcome: "unmeasured", unresolved: "native-rendering" });
    expect(box({})).toMatchObject({ outcome: "unmeasured", unresolved: "native-rendering" });
    expect(box({ appearance: "none", accentColor: "auto", ...line("rgb(230, 230, 230)") })).toMatchObject({ outcome: "fail" });
  });

  // `input { background: #fff; border: 1px solid #e6e6e6 }`, on a white page.
  describe("a declaration the browser does not paint is no measure, and one it paints still is", () => {
    const AUTHOR = { ...WHITE, ...line("rgb(230, 230, 230)"), color: "rgb(0, 0, 0)", accentColor: "auto" };
    const control = (body: string, css: Css): ContrastMeasure => {
      const page: Page = { body: body.replace(" ", ' id="c" '), css: { c: { ...AUTHOR, ...css } }, boxes: { c: [0, 0, 120, 20] } };
      const [m] = component(page);
      expect(rgaa(run(page), "3.3").status === "NC").toBe(m!.outcome === "fail");
      return m!;
    };
    const drawn = { outcome: "unmeasured", unresolved: "native-rendering" };
    const input = (type: string): string => `<input type="${type}">`;

    it.each(["radio", "checkbox", "range"])("a native %s paints neither its background nor its border", (type) => {
      expect(control(input(type), { appearance: "auto" })).toMatchObject(drawn);
      expect(control(input(type), {}), "a capture that does not record the appearance").toMatchObject(drawn);
      // A dark border is no more painted than a pale one.
      expect(control(input(type), { appearance: "auto", ...line("rgb(0, 0, 0)") })).toMatchObject(drawn);
    });

    it.each(["radio", "checkbox"])("`appearance: none` gives the drawing of a %s back to the author", (type) => {
      expect(control(input(type), { appearance: "none" })).toMatchObject({ outcome: "fail", part: "border" });
      expect(control(input(type), { appearance: "none", ...line("rgb(89, 89, 89)") })).toMatchObject({ outcome: "pass", part: "border" });
    });

    it.each(["range", "file", "color", "date", "time", "month"])("a %s keeps what the browser draws inside its box", (type) => {
      expect(control(input(type), { appearance: "none" })).toMatchObject(drawn);
      expect(control(input(type), { appearance: "none", ...line("rgb(89, 89, 89)") })).toMatchObject({ outcome: "pass", part: "border" });
    });

    it("a drop-down keeps its arrow, in the colour of its text, unless `appearance: none`", () => {
      const select = "<select ><option>Un</option></select>";
      expect(control(select, { appearance: "auto" })).toMatchObject(drawn);
      expect(control(select, { appearance: "auto", color: "rgb(230, 230, 230)" })).toMatchObject({ outcome: "fail" });
      expect(control(select, { appearance: "none" })).toMatchObject({ outcome: "fail", part: "border" });
      expect(control(select.replace(" ", " multiple "), { appearance: "auto" }), "a list box has none").toMatchObject({ outcome: "fail" });
    });

    it.each(["text", "search", "number", "email"])("a %s field paints what its stylesheet says", (type) => {
      for (const appearance of ["auto", "none"]) expect(control(input(type), { appearance })).toMatchObject({ outcome: "fail", part: "border" });
    });

    it("a text area and a button without text do too", () => {
      for (const body of ["<textarea ></textarea>", "<button ></button>"])
        expect(control(body, { appearance: "auto" })).toMatchObject({ outcome: "fail", part: "border" });
    });
  });

  it("measures each dot of a carousel in its own state, selected or not", () => {
    const dot = (colour: string): Css => ({ backgroundColor: colour, color: "rgb(0, 0, 0)" });
    const page = (off: string): Page => ({
      body: '<button id="d1" aria-current="true" aria-label="1"></button><button id="d2" aria-label="2"></button><a id="d3" href="#3" aria-label="3"></a>',
      css: { d1: dot("rgb(176, 0, 32)"), d2: dot(off), d3: dot(off) },
      boxes: { d1: [0, 0, 12, 12], d2: [20, 0, 12, 12], d3: [40, 0, 12, 12] },
    });
    const bad = component(page("rgb(217, 217, 217)"));
    expect(bad.map((m) => [m.selector, m.elementState, m.outcome])).toEqual([
      ["button#d1", 'aria-current="true"', "pass"],
      ["button#d2", undefined, "fail"],
      ["a#d3", undefined, "fail"],
    ]);
    expect(rgaa(run(page("rgb(217, 217, 217)")), "3.3").status).toBe("NC");
    expect(component(page("rgb(89, 89, 89)")).every((m) => m.outcome === "pass")).toBe(true);
  });

  it("does not prove a failure where an icon or a frame may identify the control", () => {
    const icon: Page = { body: '<button id="c" aria-label="Menu"></button>', css: { c: { ...WHITE, color: "rgb(0, 0, 145)" } }, boxes: { c: [0, 0, 40, 40] } };
    const before = [{ selector: "button::before", decls: { content: '"\\e900"' } }];
    expect(component({ ...icon, rules: before })[0]).toMatchObject({ outcome: "unmeasured", unresolved: "glyph" });
    expect(component({ ...icon, rules: null })[0]).toMatchObject({ outcome: "unmeasured", unresolved: "glyph" });
    expect(component(icon)[0]).toMatchObject({ outcome: "fail" });

    const framed = field(WHITE, {
      body: '<div id="w"><input id="c" type="text"></div>',
      css: { c: WHITE, w: line("rgb(89, 89, 89)") },
      boxes: { w: [0, 0, 220, 40], c: [10, 5, 200, 30] },
    });
    expect(component(framed)[0]).toMatchObject({ outcome: "pass", part: "frame" });
  });

  it("measures the boundary a focused field draws, without judging the focus indicator itself", () => {
    const focused = field({ ...WHITE, ...line("rgb(230, 230, 230)"), outlineStyle: "solid", outlineWidth: "2px", outlineColor: "rgb(10, 118, 246)" });
    expect(component(focused)[0]).toMatchObject({ outcome: "pass", part: "outline" });
  });

  it("states a blurred shadow and a gradient as unmeasured", () => {
    expect(component(field({ ...WHITE, boxShadow: "rgba(0, 0, 0, 0.3) 0px 2px 6px 0px" }))[0]).toMatchObject({ outcome: "unmeasured", unresolved: "shadow" });
    expect(component(field({ ...WHITE, backgroundImage: "linear-gradient(red, blue)" }))[0]).toMatchObject({ outcome: "unmeasured", unresolved: "gradient" });
  });
});

describe("what paints nothing proves nothing", () => {
  const field = (boxShadow: string): Page => ({
    body: '<input id="c" type="text" aria-label="Nom">',
    css: { c: { backgroundColor: "rgb(255, 255, 255)", appearance: "none", boxShadow } },
    boxes: { c: [0, 0, 200, 30] },
  });

  it.each([
    ["of no extent", "rgb(0, 0, 0) 0px 0px 0px 0px"],
    ["of no extent, inset", "rgb(0, 0, 0) 0px 0px 0px 0px inset"],
    ["drawn back under the field", "rgb(0, 0, 0) 0px 2px 0px -2px"],
    ["blurred, and drawn back under the field", "rgb(0, 0, 0) 0px 0px 4px -6px"],
  ])("a shadow %s is no limit of the field", (_name, boxShadow) => {
    const [m] = component(field(boxShadow));
    expect(m).toMatchObject({ outcome: "fail" });
    expect(m!.part).not.toBe("shadow");
    expect(rgaa(run(field(boxShadow)), "3.3").status).toBe("NC");
  });

  it.each([
    ["spread around it", "rgb(0, 0, 0) 0px 0px 0px 1px"],
    ["moved under it", "rgb(0, 0, 0) 0px 2px 0px 0px"],
    ["spread inside it", "rgb(0, 0, 0) 0px 0px 0px 1px inset"],
    ["behind another one that does not show", "rgb(0, 0, 0) 0px 0px 0px 0px, rgb(0, 0, 0) 0px 0px 0px 2px"],
  ])("a sharp shadow %s is one", (_name, boxShadow) => {
    expect(component(field(boxShadow))[0]).toMatchObject({ outcome: "pass", part: "shadow" });
  });

  it("the background, the border and the opacity of a display: contents element are painted nowhere", () => {
    const salut = (css: Css, more: Record<string, Css> = {}) => p({ display: "contents", ...css }, '<p><span id="t">Salut</span></p>', more);
    const dark = salut({ backgroundColor: "rgb(51, 51, 51)", color: "rgb(0, 0, 0)" });
    expect(text(dark)[0]).toMatchObject({ outcome: "pass", background: { r: 255, g: 255, b: 255 } });
    expect(rgaa(run(dark), "3.2").status).not.toBe("NC");
    // The reverse: a grey text on white, whatever black the element declares.
    const pale = salut({ backgroundColor: "rgb(0, 0, 0)", color: "rgb(204, 204, 204)", opacity: "0.5", filter: "invert(1)" });
    expect(text(pale)[0]).toMatchObject({ outcome: "fail", background: { r: 255, g: 255, b: 255 }, foreground: { r: 204, g: 204, b: 204 } });
    expect(rgaa(run(pale), "3.2").status).toBe("NC");
    // An ancestor in display: contents still hands down its colour, through the computed style.
    const nested = p({ color: "rgb(0, 0, 0)" }, '<div id="w"><p id="t">Salut</p></div>', { w: { display: "contents", backgroundColor: "rgb(51, 51, 51)" } });
    expect(text(nested)[0]).toMatchObject({ outcome: "pass", background: { r: 255, g: 255, b: 255 } });
    const button: Page = { body: '<button id="c" aria-label="Menu"></button>', css: { c: { display: "contents", ...line("rgb(0, 0, 0)") } } };
    expect(component(button)).toEqual([]);
  });
});

describe("a control that may give the page another contrast", () => {
  const beside = (control: string): Page => p({ color: "rgb(204, 204, 204)" }, `${control}<p id="t">Un texte</p>`);
  const exception = (control: string) => text(beside(control)).find((m) => m.selector === "p#t")!.exception;

  it.each([
    "<button>Mode lisible</button>",
    "<button>Mode sombre</button>",
    '<button aria-label="Activer le thème foncé"></button>',
    "<button>Changer de thème</button>",
    "<button>Paramètres d’affichage</button>",
    "<button>Outils d'accessibilité</button>",
    "<button>Améliorer la lisibilité</button>",
    "<button>Inverser les couleurs</button>",
    "<button>Dark mode</button>",
    "<button>Accessibility settings</button>",
    '<button><img src="a.png" alt="Theme switcher"></button>',
    '<div role="switch" tabindex="0" aria-checked="false">Night mode</div>',
    '<label for="s">Thème d’affichage</label><select id="s"><option>Système</option></select>',
    '<label><input type="checkbox"> Thème sombre</label>',
    '<a href="?style=sombre">Version sombre</a>',
    '<a href="/contraste">Contraste renforcé</a>',
  ])("leaves the failure to the judge: %s", (control) => {
    expect(exception(control)).toBe("mechanism");
    expect(rgaa(run(beside(control)), "3.2").status).not.toBe("NC");
  });

  it.each([
    "<button>Menu</button>",
    "<button>Affichage en grille</button>",
    '<a href="/accessibilite">Accessibilité : partiellement conforme</a>',
    '<a href="/guides/lisibilite">La lisibilité des textes officiels</a>',
    '<label for="s">Choisir un thème</label><select id="s"><option>Culture</option></select>',
    '<a href="/agenda">Mode nuit au musée</a>',
    "<p>Mode sombre</p>",
  ])("is not seen in %s: the failure stays proven", (control) => {
    expect(exception(control)).toBeUndefined();
    expect(rgaa(run(beside(control)), "3.2").status).toBe("NC");
  });
});

describe("one failing text fails one numbered test", () => {
  it.each([
    ["16px", "400", "3.2.1"],
    ["23.9px", "600", "3.2.1"],
    ["16px", "700", "3.2.2"],
    ["18.4px", "700", "3.2.2"],
    ["24px", "400", "3.2.3"],
    ["18.7px", "700", "3.2.4"],
  ])("%s, weight %s: %s", (fontSize, fontWeight, test) => {
    const audit = run(p({ color: "rgb(204, 204, 204)", fontSize, fontWeight }));
    const [f] = rgaa(audit, "3.2").findings;
    expect(f!.normativeRef).toBe(test);
    const cells = testRecord(audit, "rgaa").cells.filter((c) => c.criterion === "3.2" && c.occurrences.length);
    expect(cells.map((c) => c.test)).toEqual([test]);
    expect(audit.findings.every((x) => x.normativeRef === undefined)).toBe(true); // the projection's, not the audit's
  });

  it("18.5px in bold is already the size of 3.2.4, and a measure with no size names no test", () => {
    const at = (css: Css) => rgaa(run(p({ color: "rgb(138, 138, 138)", ...css })), "3.2");
    expect(at({ fontSize: "18.5px", fontWeight: "700" }).candidateFindings?.map((f) => f.normativeRef)).toEqual(["3.2.4"]);
    expect(at({ fontSize: "" }).findings.map((f) => f.normativeRef)).toEqual([undefined]);
  });

  it("a possible failure reaches the judge under that one test", () => {
    const audit = run(p({ color: "rgb(138, 138, 138)", fontSize: "18.5px", fontWeight: "700" }));
    const item = buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((i) => i.criteriaId === "3.2")!;
    expect(item.signals?.map((s) => s.tests)).toEqual([["4"]]);
  });
});

describe("the two criteria are independent", () => {
  it("a failing text says nothing of the components, and the other way round", () => {
    const textOnly = run(p({ color: "rgb(200, 200, 200)" }));
    expect([rgaa(textOnly, "3.2").status, rgaa(textOnly, "3.3").status]).toEqual(["NC", expect.not.stringMatching(/^NC$/)]);
    const componentOnly = run({
      body: '<p id="t">Un texte</p><input id="c" type="text">',
      css: { t: TEXT, c: line("rgb(230, 230, 230)") },
      boxes: { c: [0, 0, 200, 30] },
    });
    expect([rgaa(componentOnly, "3.2").status, rgaa(componentOnly, "3.3").status]).toEqual([expect.not.stringMatching(/^NC$/), "NC"]);
  });
});

describe("what is not measured stays said, on every surface", () => {
  const page = p({ color: "rgb(255, 255, 255)" }, '<div id="a"><p id="t">Un texte</p></div><p id="u">Autre</p>', {
    a: { backgroundImage: "linear-gradient(red, blue)" },
    u: TEXT,
  });

  it("keeps the criterion open, names the element and its cause, and never concludes C", () => {
    const audit = run({ ...page, axe: { violations: [], ran: true } });
    const row = audit.criteria.find((c) => c.id === "1.4.3")!;
    expect(row.status).toBe("manual");
    expect(row.justification).toContain("p#t (p: gradient)");
    expect(audit.scope.pageCoverage!.p!.unmeasured).toEqual(["rendered-contrast"]);
    expect(audit.scope.contrast!.states.p).toMatchObject({ text: { pass: 1, fail: 0, exempt: 0, unmeasured: 1 }, unmeasured: [{ selector: "p#t" }] });
    expect(["C", "NC"]).not.toContain(rgaa(audit, "3.2").status);
  });

  it("concludes as before once every text has a ratio", () => {
    const audit = run({ ...p({}), axe: { violations: [], ran: true } });
    expect(audit.criteria.find((c) => c.id === "1.4.3")!.status).toBe("C");
  });

  it("keeps open what no captured state shows and no measure settles", () => {
    const hidden = (image: string) =>
      run({
        ...p({}, '<p id="t">Un texte</p><dialog id="d"><p id="u">Caché</p></dialog>', { d: { display: "none", backgroundImage: image }, u: TEXT }),
        axe: { violations: [], ran: true },
      }).criteria.find((c) => c.id === "1.4.3")!;
    expect(hidden("none").status).toBe("C");
    expect(hidden("linear-gradient(red, blue)").status).toBe("manual");
    expect(hidden("linear-gradient(red, blue)").justification).toContain("p#u (p)");
  });

  it("lists them in the report, in both languages", () => {
    const audit = run(page);
    expect(renderReport(audit, "fr")).toMatch(/## Contrastes non mesurés[\s\S]*`p#t` \(texte\) : dégradé \(p\)/);
    expect(renderReport(audit, "en")).toMatch(/## Contrasts not measured[\s\S]*`p#t` \(text\) : gradient \(p\)/);
    expect(renderReport(run(p({})), "en")).not.toContain("Contrasts not measured");
  });

  it("hands the judge the same records: measured, failed, exempt and unmeasured", () => {
    const audit = run({
      ...page,
      body: `${page.body}<button id="b" disabled>Non</button><input id="c" type="text">`,
      css: { ...page.css, b: TEXT, c: line("rgb(230, 230, 230)") },
      boxes: { c: [0, 0, 200, 30] },
    });
    const notes = (id: string) =>
      buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root })
        .find((i) => i.criteriaId === id)
        ?.evidence.map((e) => e.note)
        .join("\n") ?? "";
    expect(notes("3.2")).toContain("NOT MEASURED, cause: gradient");
    expect(notes("3.2")).toContain("21.00:1 (threshold 4.5:1, sufficient)");
    expect(notes("3.2")).toContain("special case: inactive component");
    const f = audit.findings.find((x) => x.ruleId === "rendered-nontext-contrast")!;
    expect(contrastLine(f.contrast!, "en")).toContain(`${(f.msg!.params as { ratio: string }).ratio}:1`);
  });
});

describe("axe-core's color-contrast is reconciled, not counted twice", () => {
  const node = { target: ["#t"], html: '<p id="t">' };
  const axe = (contrast: unknown[]) => ({
    ran: true,
    violations: [{ id: "color-contrast", help: "Contrast", tags: ["wcag143"], impact: "serious", nodes: [node] }],
    contrast,
  });
  const failing = [{ result: "fail", ...node, ratio: 1.67 }];

  it("one failure both measured is one finding, whose record says axe agrees", () => {
    const audit = run({ ...p({ color: "rgb(200, 200, 200)" }), axe: axe(failing) });
    const found = audit.findings.filter((f) => f.criteriaId === "1.4.3");
    expect(found.map((f) => f.ruleId)).toEqual(["rendered-contrast"]);
    expect(found[0]!.contrast!.axe).toEqual({ verdict: "fail", ratio: 1.67 });
  });

  it("a failure only axe reports is kept, and says why the two differ", () => {
    const audit = run({ ...p({}), axe: axe(failing) });
    const found = audit.findings.filter((f) => f.criteriaId === "1.4.3");
    expect(found.map((f) => f.ruleId)).toEqual(["axe:color-contrast"]);
    expect(found[0]!.contrast).toMatchObject({ outcome: "pass", axe: { verdict: "fail", why: "other-colours" } });
    expect(found[0]!.message).toContain("the colours computed here reach the threshold");
  });

  it("a failure axe could not decide, or did not report, says so", () => {
    const of = (a: Record<string, unknown>) => run({ ...p({ color: "rgb(200, 200, 200)" }), axe: a }).findings.find((f) => f.ruleId === "rendered-contrast")!;
    expect(of({ ran: true, violations: [], contrast: [{ result: "undecided", ...node, reason: "shortTextContent" }] }).contrast!.axe).toEqual({
      verdict: "undecided",
      reason: "shortTextContent",
    });
    expect(of({ ran: true, violations: [] }).message).toContain("Axe-core reported nothing");
  });

  it("does not read a silence in a list that names an element it cannot find", () => {
    const audit = run({
      ...p({ color: "rgb(200, 200, 200)" }),
      axe: { ran: true, violations: [], contrast: [{ result: "fail", target: ["#gone"], html: "" }] },
    });
    expect(audit.findings.find((f) => f.ruleId === "rendered-contrast")!.contrast!.axe).toBeUndefined();
  });

  it("replaces the live scan's hit on the same page when its snapshot is audited", () => {
    const snap = run({ ...p({ color: "rgb(200, 200, 200)" }), axe: axe(failing) });
    const base = run(p({}));
    const live = {
      ...snap.findings.find((f) => f.criteriaId === "1.4.3")!,
      ruleId: "axe:color-contrast",
      file: "https://x.example/p",
      line: 0,
      contrast: undefined,
      page: undefined,
    };
    const elsewhere = { ...live, file: "https://x.example/autre" };
    base.findings.push(live, elsewhere);
    base.criteria.find((c) => c.id === "1.4.3")!.findings.push(live, elsewhere);
    const merged = mergeSnapshotAudit(base, snap);
    expect(merged.findings.filter((f) => f.criteriaId === "1.4.3").map((f) => [f.ruleId, f.file.startsWith("https") ? f.file : "snapshot"])).toEqual([
      ["axe:color-contrast", "https://x.example/autre"],
      ["rendered-contrast", "snapshot"],
    ]);
    expect(merged.scope.contrast!.states.p).toBeDefined();
  });

  it("keeps the criterion open where axe could not decide a text nobody else measured, the styles being cut short", () => {
    const undecided = { ran: true, violations: [], contrast: [{ result: "undecided", ...node, reason: "bgImage" }] };
    const cut = (page: Page): AuditResult => {
      const file = capture(page);
      const at = file.replace("dom.html", "styles.json");
      const styles = JSON.parse(readFileSync(at, "utf8"));
      writeFileSync(at, JSON.stringify({ ...styles, truncated: true, entries: styles.entries.slice(0, -1) }));
      return runAudit({ inputs: [file] });
    };
    const text = (audit: AuditResult) => finalVerdicts(audit, "wcag").find((v) => v.id === "1.4.3")!;
    const audit = cut({ ...p({}), axe: undecided });
    expect(text(audit).status).toBe("manual");
    expect(text(audit).justification).toContain("p#t");
    expect(checkDecided(audit, "wcag", "en").undecided).toContain("1.4.3");
    expect(audit.scope.contrast!.states.p!.text.unmeasured).toBe(1);
    // Measured here, or out of sight for good: axe's doubt leaves nothing open.
    expect(text(run({ ...p({}), axe: undecided })).status).toBe("C");
    expect(text(run({ ...p({ display: "none" }), axe: undecided })).status).toBe("C");
    expect(text(cut({ ...p({}), axe: { ran: true, violations: [], contrast: [] } })).status).toBe("C");
  });

  // axe-core writes one selector per document: `["#w", "#t"]` is #t in the frame #w. Inside a shadow
  // root the selectors are one level down, `[["x-carte", "#t"]]`, and a record that made strings of
  // them joins them with a comma, as no selector of axe's is.
  describe("a text of another document, or of a shadow root", () => {
    const undecided = (target: unknown[], html = '<p id="t">Tarif</p>') => ({
      ran: true,
      violations: [],
      contrast: [{ result: "undecided", target, html, reason: "bgImage" }],
    });
    const frame = '<iframe id="w" src="/embed" title="Billets"></iframe>';
    const sc = (audit: AuditResult) => audit.criteria.find((c) => c.id === "1.4.3")!;

    it.each([
      ["a frame", `${frame}<p id="u">Autre</p>`, ["#w", "#t"]],
      ["a frame whose text the page also writes", `${frame}<p id="t">Tarif</p>`, ["#w", "#t"]],
      ["a shadow root", '<x-carte></x-carte><p id="u">Autre</p>', [["x-carte", "#t"]]],
      ["a shadow root whose text the page also writes", '<x-carte></x-carte><p id="t">Tarif</p>', [["x-carte", "#t"]]],
      ["a shadow root, as a record of strings", '<x-carte>Autre</x-carte><p id="t">Tarif</p>', ["x-carte,#t"]],
      ["a shadow root of a frame", `${frame}<x-carte></x-carte><p id="t">Tarif</p>`, ["#w", ["x-carte", "#t"]]],
    ])("keeps the criterion open on the text of %s", (_, body, target) => {
      const audit = run({ ...p({}, body, { u: TEXT }), axe: undecided(target) });
      expect(sc(audit).status).toBe("manual");
      expect(sc(audit).justification).toContain("#t");
      expect(audit.scope.contrast!.states.p!.text.unmeasured).toBe(1);
      expect(["C", "NC"]).not.toContain(rgaa(audit, "3.2").status);
    });

    it("concludes on the one the capture really holds, since it is measured there", () => {
      const held = '<x-carte id="c"><template shadowrootmode="open"><p id="t">Tarif</p></template></x-carte>';
      for (const target of [[["x-carte", "#t"]], ["x-carte,#t"], [["#c", "p"]]])
        expect(sc(run({ ...p({}, held), axe: undecided(target) })).status, JSON.stringify(target)).toBe("C");
    });

    it("keeps the criterion open on a text the capture does not hold at all, and not on one of two that answer", () => {
      expect(sc(run({ ...p({}), axe: undecided(["#gone"], "") })).status).toBe("manual");
      const twins = { ...p({}, '<div id="t">Un</div><div id="t">Un</div>'), axe: undecided(["div"], "<div>") };
      expect(sc(run(twins)).status).toBe("C");
    });

    it("places a failure of a frame or of a shadow root on no element of the page", () => {
      for (const target of [["#w", "#t"], [["x-carte", "#t"]]]) {
        const nodes = [{ target, html: '<p id="t">Tarif</p>' }];
        const audit = run({
          ...p({}, `${frame}<x-carte></x-carte><p id="t">Tarif</p>`),
          axe: { ran: true, violations: [{ id: "color-contrast", help: "Contrast", tags: ["wcag143"], impact: "serious", nodes }] },
        });
        const [f] = audit.findings.filter((x) => x.ruleId === "axe:color-contrast");
        expect(f!.element).toBeUndefined();
        expect(f!.contrast).toBeUndefined();
        expect(sc(audit).status).toBe("NC");
      }
    });
  });

  it("keeps the criterion open where axe could not decide and no style was captured", () => {
    const file = capture({ ...p({}), axe: { ran: true, violations: [], contrast: [{ result: "undecided", ...node, reason: "bgImage" }] } });
    rmSync(file.replace("dom.html", "styles.json"));
    expect(runAudit({ inputs: [file] }).criteria.find((c) => c.id === "1.4.3")!.status).toBe("manual");
  });
});
