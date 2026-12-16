// Interactive graphics (#254), without a browser: which drawing is one, what stands beside it, and what
// 4.8, 4.12 and 4.13 make of one nobody explored. The measure is tests/graphics.e2e.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SUBJECTS, graphicsOf } from "../src/adjudicate-subjects.js";
import { actionOf, imposedChange } from "../src/context-change.js";
import { GRAPHIC_HOSTS, isEmbeddedGraphic } from "../src/graphics.js";
import { type Doc, parseHtml } from "../src/parse/html.js";
import { PAGES_DIR, type Snapshot } from "../src/snapshot.js";
import type { ContextObservation, JourneyRecord, ScriptsDigest } from "../src/types.js";
import { evidenceBase, verdictRefusals } from "../src/verdict-support.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";

const read = (scripts: Partial<ScriptsDigest> = {}): ScriptsDigest => ({ v: 2, collected: "cdp", caps: {}, ...scripts });
const doc = (body: string, scripts?: ScriptsDigest): Doc => {
  const d = parseHtml(`<html lang="fr"><body><main>${body}</main></body></html>`, "p.html");
  if (scripts) d.signals = { scripts };
  return d;
};
/** A listener on the first element of a tag, as the digest records it. */
const on = (d: Doc, tag: string, events: string[]) => ({
  i: d.elements.findIndex((e) => e.tag === tag),
  tag,
  selector: tag,
  events,
  native: false,
  flagged: false,
  mouseOnly: false,
});
const uses = (d: Doc) => graphicsOf(d).map((g) => g.use);

describe("the use of a drawing", () => {
  it("an ornament is no subject, an image that does nothing is theme 1's", () => {
    expect(uses(doc('<svg aria-hidden="true"><path/></svg>', read()))).toEqual([]);
    const d = doc('<svg role="img" aria-label="Plan"><path/></svg>', read());
    expect(uses(d)).toEqual(["static"]);
    expect(SUBJECTS.nonTemporalMediaControls!([d])[0]!.ev.note).toMatch(/STATIC IMAGE.*theme 1/);
  });
  it("says nothing of a drawing whose scripts were not read", () => {
    expect(uses(doc('<svg role="img" aria-label="Plan"><path/></svg>'))).toEqual(["unknown"]);
    expect(uses(doc('<svg role="img" aria-label="Plan"><path/></svg>', read({ truncated: { listeners: 3 } })))).toEqual(["unknown"]);
    // A framework listens from the root of the page for what it drew.
    const react = '<div id="root"><svg role="img" aria-label="Plan"><path/></svg></div>';
    expect(uses(doc(react, read({ delegated: [{ target: "document", events: ["click"] }] })))).toEqual(["unknown"]);
    expect(uses(doc(react, read({ delegated: [{ target: "window", events: ["focusin"] }] })))).toEqual(["static"]);
    const far = doc(`<div id="app"><section><div>${react}</div></section></div>`);
    far.signals = { scripts: read({ listeners: [{ ...on(far, "div", ["pointermove"]), selector: "div#app" }] }) };
    expect(uses(far)).toEqual(["unknown"]);
  });
  it("a listener, a focusable part, a tooltip or a charting library make it interactive", () => {
    expect(uses(doc('<svg><g tabindex="0"><path/></g></svg>', read()))).toEqual(["interactive"]);
    expect(uses(doc("<svg><g><title>120 prêts</title><path/></g></svg>", read()))).toEqual(["interactive"]);
    expect(uses(doc('<div class="highcharts-container"><svg><path/></svg></div>'))).toEqual(["interactive"]);
    const body = '<canvas aria-label="Prêts"></canvas>';
    expect(uses(doc(body, read({ listeners: [on(doc(body), "canvas", ["mousemove"])] })))).toEqual(["interactive"]);
    // A click anywhere in the page is not shown to be a function of the drawing.
    expect(uses(doc(body, read({ listeners: [on(doc(body), "main", ["click"])] })))).toEqual(["unknown"]);
  });
});

describe("a chart or a map drawn by another page", () => {
  const frame = (attrs: string) => isEmbeddedGraphic(doc(`<iframe ${attrs}></iframe>`).elements.find((e) => e.tag === "iframe")!);
  it("is known by its service, or by its name", () => {
    expect(GRAPHIC_HOSTS.every((h) => frame(`src="https://${h.startsWith("/") ? `docs.example.test${h}` : h}/x"`))).toBe(true);
    for (const name of ["Graphique des prêts", "Carte des médiathèques", "Interactive map", "Évolution, courbe annuelle"])
      expect(frame(`title="${name}"`), name).toBe(true);
  });
  it("and a payment card, a style guide, a site map or a plain page are not", () => {
    for (const name of ["Carte bancaire", "Carte de fidélité", "Charte graphique", "Site map", "Formulaire de contact", ""])
      expect(frame(`title="${name}"`), name).toBe(false);
  });
});

describe("the alternative beside it", () => {
  const POINTS = '<svg aria-label="Prêts"><g tabindex="0" aria-label="T1 : 120 prêts"/><g tabindex="0" aria-label="T2 : 180 prêts"/></svg>';
  const table = (a: number, b: number) => `<table id="t"><caption>Prêts</caption><tr><th>T1</th><td>${a}</td></tr><tr><th>T2</th><td>${b}</td></tr></table>`;
  const found = (body: string) => graphicsOf(doc(body, read()))[0]!.alternatives;
  it("is what a link or a button right beside it leads to, with the figures they share", () => {
    expect(found(`${POINTS}<p><a href="#t">Données</a></p><p>Un mot.</p><p>Un autre.</p>${table(120, 180)}`)).toMatchObject([
      { where: "beside", target: { tag: "table" }, figures: { held: 2, of: 2 } },
    ]);
    expect(found(`${POINTS}<p><a href="/donnees">Données</a></p>`)).toMatchObject([{ where: "beside", page: "/donnees" }]);
  });
  it("says when a table holds other figures, or when nothing leads to it", () => {
    expect(found(`${POINTS}${table(7, 8)}`)).toMatchObject([{ where: "beside", figures: { held: 0, of: 2 } }]);
    const far = found(`${POINTS}<p>Un.</p><p>Deux.</p><p>Trois.</p>${table(120, 180)}`);
    expect(far).toMatchObject([{ where: "elsewhere" }]);
    expect(far[0]!.via).toBeUndefined();
    expect(found(`${POINTS}<p>Rien.</p>`)).toEqual([]);
  });
});

describe("passing the pointer over something", () => {
  it("is recorded as that, and is never a change of context", () => {
    expect(actionOf({ action: "hover" }, { role: "button", command: true })).toBe("hover");
    const at = { url: "https://example.test/a", title: "A", focus: "<body>" };
    const o: ContextObservation = {
      journey: "j",
      step: 1,
      action: "hover",
      by: "",
      selector: "a",
      name: "",
      before: at,
      after: { ...at, url: "https://example.test/b", title: "B" },
    };
    expect(imposedChange(o)).toBeUndefined();
  });
});

describe("4.8, 4.12 and 4.13 on a graphic", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "u11y-graphics-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const HERE = { url: "https://example.test/prets", title: "Prêts", focus: "<body>" };
  const BODY =
    '<svg id="g" role="group" aria-label="Prêts"><g id="p" role="button" tabindex="0" aria-label="T1 : 120 prêts"></g></svg><button id="b" aria-controls="t">Données</button><table id="t"><tr><th>T1</th><td>120</td></tr></table>';
  const page = (body: string) => `<html lang="fr"><head><title>Prêts</title></head><body><main><h1>Prêts</h1>${body}</main></body></html>`;
  /** The computed styles `scan` records: without them, nothing says that an element is displayed. */
  const drawn = (body: string) => ({
    styles: {
      v: 1 as const,
      entries: parseHtml(page(body), "p.html").elements.map((e, i) => ({
        i,
        tag: e.tag,
        css: { display: e.attribs.hidden === undefined ? "block" : "none", visibility: "visible", opacity: "1" },
      })),
    },
  });
  const refusals = (
    criterion: string,
    tried: (Pick<ContextObservation, "action" | "selector"> & Partial<ContextObservation>)[],
    body = BODY,
    measured: Partial<Snapshot> = drawn(body),
  ) => {
    const contexts = tried.map((o): ContextObservation => ({ journey: "prets", step: 1, by: "", name: "", before: HERE, after: HERE, ...o }));
    writeSnapshot(
      root,
      wholeCapture(
        "prets-01",
        page(body),
        { probes: wholeProbes({ contexts }), ...measured },
        { runner: "journey", url: HERE.url, journey: { name: "prets", step: 1, action: "click", keyboard: true } },
      ),
    );
    const journey: JourneyRecord = {
      name: "prets",
      file: "prets.json",
      keyboard: true,
      status: "done",
      steps: [{ n: 1, action: "click", label: "", status: "done", page: "prets-01" }],
    };
    return verdictRefusals(evidenceBase(auditCaptures(root, [journey]), root), "rgaa", {
      criterion,
      verdict: "C",
      citations: [{ file: join(root, PAGES_DIR, "prets-01/dom.html"), line: 1, selector: "svg#g", tests: [`${criterion}.1`, `${criterion}.2`] }],
    }).map((r) => r.detail ?? r.cause);
  };
  it("never three C on the DOM alone", () => {
    for (const id of ["4.8", "4.12", "4.13"]) {
      expect(refusals(id, []), id).toEqual(["never exercised: svg#g"]);
      expect(
        refusals(id, [
          { action: "hover", selector: "g#p" },
          { action: "focus", selector: "g#p" },
        ]),
        id,
      ).toEqual(["never exercised: svg#g"]);
    }
  });
  it("each on what it is about: the alternative opened answers 4.8, not the functions", () => {
    const opened = [{ action: "activation" as const, selector: "button#b" }];
    expect(refusals("4.8", opened)).toEqual([]);
    expect(refusals("4.12", opened)).toEqual(["never exercised: svg#g"]);
    expect(refusals("4.12", [{ action: "activation", selector: "g#p" }])).toEqual([]);
    expect(refusals("4.13", [{ action: "activation", selector: "g#p" }])).toEqual([]);
  });
  const POINT = [{ action: "activation" as const, selector: "g#p" }];
  it("a drawing operated says nothing of the alternative nobody opened, nor does another command beside it", () => {
    expect(refusals("4.8", POINT)).toEqual(["never exercised: svg#g"]);
    const zoom = BODY.replace("</svg>", '</svg><button id="z">Zoom</button>');
    expect(refusals("4.8", [{ action: "activation", selector: "button#z" }], zoom)).toEqual(["never exercised: svg#g"]);
    // Nothing leads anywhere: there is nothing to open, and the drawing was used.
    expect(refusals("4.8", POINT, BODY.replace(/<button.*/, "<p>Source : les médiathèques</p>"))).toEqual([]);
  });
  it("an alternative on another page is seen once that page is captured", () => {
    const away = BODY.replace(/<button.*/, '<p><a id="d" href="/donnees">Données</a></p>');
    expect(refusals("4.8", POINT, away)).toEqual(["never exercised: svg#g"]);
    writeSnapshot(
      root,
      wholeCapture(
        "donnees",
        '<html lang="fr"><head><title>Données</title></head><body><main><h1>Données</h1></main></body></html>',
        {},
        {
          url: "https://example.test/donnees",
        },
      ),
    );
    expect(refusals("4.8", POINT, away)).toEqual([]);
  });
  const CLOSED = BODY.replace('<table id="t"', '<table id="t" hidden');
  const OPENED = [{ action: "activation" as const, selector: "button#b" }];
  it("a button that opened nothing has not shown the alternative behind it", () => {
    expect(refusals("4.8", OPENED, CLOSED)).toEqual(["never exercised: svg#g"]);
    expect(refusals("4.8", [...OPENED, ...POINT], CLOSED)).toEqual(["never exercised: svg#g"]);
    // Another state of the page shows it, and that one is captured.
    const other = { url: HERE.url, runner: "journey" as const, journey: { name: "prets", step: 2, action: "click" as const, keyboard: true } };
    writeSnapshot(root, wholeCapture("prets-02", page(BODY), drawn(BODY), other));
    expect(refusals("4.8", OPENED, CLOSED)).not.toContain("never exercised: svg#g");
    // The same id on another page shows nothing of this one.
    writeSnapshot(root, wholeCapture("prets-02", page(BODY), drawn(BODY), { ...other, url: "https://example.test/autre" }));
    expect(refusals("4.8", OPENED, CLOSED)).toContain("never exercised: svg#g");
  });
  it("nor has a table that stands beside it hidden, a closed <details>, or a capture with no computed style", () => {
    const beside = (hidden: string) => BODY.replace(/<button.*/, `<table ${hidden}><tr><th>T1</th><td>120</td></tr></table>`);
    expect(refusals("4.8", POINT, beside("hidden"))).toEqual(["never exercised: svg#g"]);
    expect(refusals("4.8", [], beside(""))).toEqual([]);
    expect(refusals("4.8", OPENED, BODY, {})).toEqual(["never exercised: svg#g"]);
    const folded = (open: string) => BODY.replace(/<button.*/, `<details ${open}><summary id="s">Données</summary><p>T1 : 120</p></details>`);
    const unfold = [{ action: "activation" as const, selector: "summary#s" }];
    expect(refusals("4.8", unfold, folded(""))).toEqual(["never exercised: svg#g"]);
    expect(refusals("4.8", unfold, folded("open"))).toEqual([]);
  });
  it("a description given with the drawing is its own evidence, displayed or not", () => {
    const told = BODY.replace('<svg id="g"', '<svg id="g" aria-describedby="d"').replace(
      /<button.*/,
      '<p>Un.</p><p>Deux.</p><p id="d" hidden>T1 : 120 prêts</p>',
    );
    expect(refusals("4.8", POINT, told)).toEqual([]);
    expect(refusals("4.8", POINT, told.replace("aria-describedby", "aria-details"))).toEqual(["never exercised: svg#g"]);
  });
  it("a link followed to a page nobody captured shows nothing, and one that led to a captured page does", () => {
    const away = BODY.replace(/<button.*/, '<p><a id="d" href="/donnees">Données</a></p>');
    const followed = [{ action: "activation" as const, selector: "a#d", after: { ...HERE, url: "https://example.test/donnees/2026" } }];
    expect(refusals("4.8", followed, away)).toEqual(["never exercised: svg#g"]);
    writeSnapshot(root, wholeCapture("donnees", page("<p>T1 : 120</p>"), {}, { url: "https://example.test/donnees/2026" }));
    expect(refusals("4.8", followed, away)).toEqual([]);
  });
});
