// What the audit makes of a dialog a journey drove (#255), without a browser: the measure itself is
// tests/journey.e2e.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { collectionFor } from "../src/collection.js";
import { parseHtml } from "../src/parse/html.js";
import { readSnapshot, validateSnapshotMeta, type SnapshotProbes } from "../src/snapshot.js";
import { evidenceBase, verdictRefusals } from "../src/verdict-support.js";
import type { DialogObservation } from "../src/types.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-dialog-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const DOM = `<html lang="fr"><head><title>Catalogue</title></head><body><main><button id="ouvrir">Rechercher</button>
  <dialog id="fenetre" class="fenetre" open><input id="mot" aria-label="Mot"><button id="fermer">Fermer</button></dialog></main></body></html>`;
const OPENED: DialogObservation = {
  journey: "recherche",
  step: 1,
  selector: "dialog#fenetre",
  name: 'dialog "Recherche"',
  modal: "native",
  event: "opened",
  by: 'click button "Rechercher"',
  from: 'button "Rechercher"',
  focus: 'textbox "Mot"',
  kept: true,
  tab: { forward: ['button "Fermer"', 'textbox "Mot"'], backward: ['button "Fermer"', 'textbox "Mot"'] },
};
const step = (n: number, probes: Partial<SnapshotProbes> = {}, meta = {}) =>
  writeSnapshot(
    root,
    wholeCapture(
      `recherche-0${n}`,
      DOM,
      { probes: wholeProbes(probes) },
      { runner: "journey", url: "https://example.test/", journey: { name: "recherche", step: n, action: n ? "click" : "goto", keyboard: true }, ...meta },
    ),
  );
const notes = (id: string) =>
  (buildAdjudicationWorklist(auditCaptures(root), { cwd: root, standard: "rgaa" }).find((i) => i.criteriaId === id)?.evidence ?? []).map(
    (e) => `${e.selector} ${e.note}`,
  );
const told = (id: string) => notes(id).filter((n) => n.includes('journey "recherche"'));

describe("the steps of one dialog, spread over the captures of a journey", () => {
  it("reach 7.3, 12.8 and 12.9 as one account, in order", () => {
    const { tab: _tab, ...rest } = OPENED;
    step(1, { dialogs: [OPENED] });
    step(2, { dialogs: [{ ...rest, step: 2, event: "open", by: "press Escape" }] });
    step(3, { dialogs: [{ ...rest, step: 3, event: "closed", by: 'click button "Fermer"', from: 'button "Fermer"', focus: "<body>", kept: false }] });
    for (const id of ["7.3", "12.8", "12.9"]) {
      expect(told(id), id).toHaveLength(1);
      expect(told(id)[0]).toMatch(
        /^dialog#fenetre\.fenetre .*showModal\(\).*1\. .*opened, focus on textbox "Mot" \(inside\); Tab: .*goes round inside it \| 2\. "press Escape": still open.* \| 3\. .*closed, focus NOT back on what opened it: it was on button "Fermer", it is on <body>/,
      );
      expect(told(id)[0]).not.toMatch(/NOT measured/);
    }
    expect(notes("12.8").join("\n")).not.toMatch(/no journey in these captures opens it/);
  });

  it("say what was never tried, and a dialog no journey opened says that too", () => {
    step(1, { dialogs: [OPENED] });
    expect(told("12.8")[0]).toMatch(/no captured step closes it.*NOT measured/);
    rmSync(join(root, ".ultra11y"), { recursive: true });
    step(0);
    expect(told("12.8")).toEqual([]);
    expect(notes("12.8").find((n) => n.startsWith("dialog#fenetre"))).toMatch(/NOT measured: no journey in these captures opens it/);
  });
});

describe("a walk through the dialog that could not be finished", () => {
  const WHY = 'dialog "Recherche": the dialog closed while Tab went through it';
  const refusals = () => {
    const audit = auditCaptures(root);
    const citations = [{ file: join(root, ".ultra11y/pages/recherche-01/dom.html"), line: 2, selector: "button#ouvrir", tests: ["12.8.1", "12.8.2"] }];
    return verdictRefusals(evidenceBase(audit, root), "rgaa", { criterion: "12.8", verdict: "C", citations }).map((r) => [r.artefact, r.detail]);
  };
  it("holds back a conformity of 12.8, on that state, and nothing else", () => {
    step(1, { skipped: [{ sc: "2.4.3", why: WHY }] });
    expect(refusals()).toEqual([["probe:2.4.3", WHY]]);
    const ask = (test: string) => collectionFor(auditCaptures(root), { standard: "rgaa", test, page: "recherche-01" }).sufficient;
    expect([ask("12.8.1"), ask("12.8.2"), ask("12.9.1"), ask("10.7.1")]).toEqual([false, false, true, true]);
  });
  it("is asked of no capture that had nothing to walk", () => {
    step(1);
    expect(refusals()).toEqual([]);
  });
});

describe("the modality in meta.json", () => {
  const meta = { v: 1, id: "a", name: "a", url: "https://example.test/" };
  it("is read back from disk, an empty list included; a capture without it stays valid", () => {
    const at = parseHtml(DOM, "dom.html").elements.findIndex((e) => e.tag === "dialog");
    expect(readSnapshot(step(1, {}, { modals: [at] }))!.meta.modals).toEqual([at]);
    expect(readSnapshot(step(1, {}, { modals: [] }))!.meta.modals).toEqual([]);
    expect(readSnapshot(step(1))!.meta).not.toHaveProperty("modals");
    expect(validateSnapshotMeta({ ...meta, modals: ["dialog"] }).ok).toBe(false);
  });
});

describe("the order of the stops, for 12.8", () => {
  const LIST = `<html lang="fr"><head><title>Liste</title></head><body><main><ul><li id="a"><a href="/a">A</a></li><li id="b"><a href="/b">B</a></li><li id="c"><a href="/c">C</a></li></ul></main></body></html>`;
  /** The three items one under the other, at these heights. */
  const list = (tops: Record<string, number>, probes: Partial<SnapshotProbes> = {}) => {
    const els = parseHtml(LIST, "dom.html").elements;
    const top = (el: (typeof els)[number]): number => tops[el.attribs.id ?? el.attribs.href?.slice(1) ?? ""] ?? 0;
    writeSnapshot(
      root,
      wholeCapture("liste", LIST, {
        styles: { v: 1, entries: els.map((el, i) => ({ i, tag: el.tag, css: { display: "block", visibility: "visible", opacity: "1", position: "static" } })) },
        boxes: { v: 1, entries: els.map((el, i) => ({ i, tag: el.tag, x: 0, y: top(el), w: 100, h: 20 })) },
        probes: wholeProbes(probes),
      }),
    );
    return notes("12.8");
  };
  it("hands over the item drawn first and reached last, and nothing when the source order is the drawn one", () => {
    expect(list({ a: 120, b: 150, c: 90 }).filter((n) => /drawn before/.test(n))).toEqual([
      expect.stringMatching(/^li#c .*before 2 sibling\(s\) that Tab reaches first.*3 of 3/),
    ]);
    expect(list({ a: 90, b: 120, c: 150 }).filter((n) => /drawn before/.test(n))).toEqual([]);
  });
  it("is the order Tab really took when that is not the source's, wherever the walk started", () => {
    const stop = (id: string) => ({ selector: `li#${id} > a`, name: id.toUpperCase(), shown: "yes" as const });
    expect(list({ a: 90, b: 120, c: 150 }, { tabStops: [stop("c"), stop("b"), stop("a")] }).join("\n")).toMatch(
      /tab order \(MEASURED, from where the focus was\): a "C" → a "B" → a "A"/,
    );
    // The same ring, entered at its last stop: a journey step leaves the focus there.
    expect(list({ a: 90, b: 120, c: 150 }, { tabStops: [stop("c"), stop("a"), stop("b")] }).join("\n")).toMatch(/tab order \(DOM\): a "A" → a "B" → a "C"/);
    expect(list({ a: 90, b: 120, c: 150 }).join("\n")).toMatch(/tab order \(DOM\)/);
  });
});
