// What the audit makes of a change of context a journey provoked (#256), without a browser: the
// measure itself is tests/journey.e2e.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { actionOf, changedSomething, imposedChange, isAnotherPage, reactiveFields } from "../src/context-change.js";
import type { JourneyStep } from "../src/journey.js";
import { parseHtml } from "../src/parse/html.js";
import { PAGES_DIR, type SnapshotProbes, readSnapshot } from "../src/snapshot.js";
import type { ContextObservation, ScriptsDigest } from "../src/types.js";
import { evidenceBase, verdictRefusals } from "../src/verdict-support.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";

const HOME = { url: "https://example.test/documents", title: "Documents", focus: 'combobox "Type"' };
const seen = (over: Partial<ContextObservation> = {}): ContextObservation => ({
  journey: "recherche",
  step: 1,
  action: "selection",
  by: 'select label "Type" = "film"',
  selector: "select#type",
  name: 'combobox "Type"',
  before: HOME,
  after: HOME,
  ...over,
});
const FILMS = { url: "https://example.test/films", title: "Films", focus: "<body>" };

describe("what a step asks of a control", () => {
  const kind = (action: JourneyStep["action"], role: string, key?: string, command = false) => actionOf({ action, ...(key ? { key } : {}) }, { role, command });
  it("typing, choosing, focusing, or asking for something", () => {
    expect(kind("fill", "textbox")).toBe("input");
    expect(kind("select", "combobox")).toBe("selection");
    expect(kind("click", "radio")).toBe("selection");
    expect(kind("click", "textbox")).toBe("focus");
    expect(kind("press", "textbox", "Tab")).toBe("focus");
    expect(kind("press", "combobox", "ArrowDown")).toBe("input");
    expect(kind("click", "button", undefined, true)).toBe("activation");
    // Enter sends a form: the user asks for it, wherever the focus is. Space chooses, on a radio.
    expect(kind("press", "textbox", "Enter")).toBe("activation");
    expect(kind("press", "radio", "Space")).toBe("selection");
    expect(kind("press", "button", "Space", true)).toBe("activation");
  });
});

describe("a change of context nobody asked for", () => {
  it("is a page, a window or a focus, after a focus, a value or a choice", () => {
    for (const action of ["focus", "input", "selection"] as const) {
      expect(imposedChange(seen({ action, loaded: true, after: FILMS }))).toBe("page");
      expect(imposedChange(seen({ action, opened: FILMS.url }))).toBe("window");
      expect(imposedChange(seen({ action, moved: true }))).toBe("focus");
    }
  });
  it("is none when a button, a link or Enter asked for it, or when a text near the control announces it", () => {
    expect(imposedChange(seen({ action: "activation", loaded: true, after: FILMS }))).toBeUndefined();
    expect(imposedChange(seen({ loaded: true, after: FILMS, warning: "La page se recharge." }))).toBeUndefined();
  });
  it("is none when a list is updated in place, whatever the address says", () => {
    const filtered = seen({ action: "input", content: "ul#resultats", after: { ...HOME, url: `${HOME.url}?mot=atlas` } });
    expect(isAnotherPage(filtered)).toBe(false);
    expect(imposedChange(filtered)).toBeUndefined();
    expect(changedSomething(filtered)).toBe(true);
  });
  it("is one when a script shows another page without loading it: another address and another title", () => {
    expect(imposedChange(seen({ after: FILMS }))).toBe("page");
    expect(imposedChange(seen({ after: { ...FILMS, title: HOME.title } }))).toBeUndefined();
  });
});

const DOM = `<html lang="fr"><head><title>Documents</title></head><body><main><h1>Documents</h1>
<form><label for="type">Type</label><select id="type"><option>Tous</option><option value="film">Films</option></select>
<label for="mot">Mot</label><input id="mot"><label><input type="checkbox" id="muet" disabled>Archives</label></form>
<button id="envoyer">Rechercher</button></main><script>init()</script></body></html>`;

describe("the fields a script may react to", () => {
  const { elements } = parseHtml(DOM, "dom.html");
  const ids = (scripts?: Partial<ScriptsDigest>, els = elements) =>
    reactiveFields(els, scripts && ({ v: 2, collected: "cdp", caps: {}, ...scripts } as ScriptsDigest)).map((e) => e.attribs.id);
  const at = (id: string) => {
    const i = elements.findIndex((e) => e.attribs.id === id);
    return { i, tag: elements[i]!.tag, selector: `#${id}`, native: true, flagged: false, mouseOnly: false };
  };
  it("are all of them, until every listener was read and none can hear them", () => {
    expect(ids()).toEqual(["type", "mot"]);
    expect(ids({ v: 1 })).toEqual(["type", "mot"]);
    expect(ids({ collected: "dom" })).toEqual(["type", "mot"]);
    expect(ids({ truncated: { listeners: 400 } })).toEqual(["type", "mot"]);
    expect(ids({})).toEqual([]);
  });
  it("are the one that is listened to, or every one under a listener set higher", () => {
    expect(ids({ listeners: [{ ...at("type"), events: ["change"] }] })).toEqual(["type"]);
    expect(ids({ listeners: [{ ...at("envoyer"), events: ["click"] }] })).toEqual([]);
    expect(ids({ delegated: [{ target: "document", events: ["input"] }] })).toEqual(["type", "mot"]);
  });
  it("are none of those a disabled fieldset disables, its first legend excepted", () => {
    const wrapped = DOM.replace("<form>", '<form><fieldset disabled><legend><input id="autre"></legend>').replace("</form>", "</fieldset></form>");
    expect(ids(undefined, parseHtml(wrapped, "dom.html").elements)).toEqual(["autre"]);
  });
  it("are none on a page without a script", () => {
    expect(ids(undefined, parseHtml(DOM.replace("<script>init()</script>", ""), "dom.html").elements)).toEqual([]);
  });
});

describe("7.4 on a captured journey", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "u11y-context-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const step = (n: number, probes: Partial<SnapshotProbes> = {}) =>
    writeSnapshot(
      root,
      wholeCapture(
        `recherche-0${n}`,
        DOM,
        { probes: wholeProbes(probes) },
        { runner: "journey", url: HOME.url, journey: { name: "recherche", step: n, action: n ? "click" : "goto", keyboard: true } },
      ),
    );
  const notes = (id: string) =>
    (buildAdjudicationWorklist(auditCaptures(root), { cwd: root, standard: "rgaa" }).find((i) => i.criteriaId === id)?.evidence ?? []).map(
      (e) => `${e.selector} ${e.note}`,
    );
  const refusals = (criterion = "7.4") => {
    const citations = [{ file: join(root, PAGES_DIR, "recherche-01/dom.html"), line: 2, selector: "select#type", tests: [`${criterion}.1`] }];
    return verdictRefusals(evidenceBase(auditCaptures(root), root), "rgaa", { criterion, verdict: "C", citations })
      .filter((r) => r.detail?.startsWith("never exercised"))
      .map((r) => r.detail);
  };
  const TYPED = seen({ step: 2, action: "input", by: 'fill label "Mot" = "atlas"', selector: "input#mot", name: 'textbox "Mot"', content: "ul#liste" });

  it("keeps the observation whole on disk", () => {
    step(1, { contexts: [TYPED] });
    expect(readSnapshot(join(root, PAGES_DIR, "recherche-01"))?.probes?.contexts).toEqual([TYPED]);
  });

  it("tells each control apart: the action, where it led, what announces it", () => {
    step(1, { contexts: [seen({ loaded: true, after: FILMS })] });
    step(2, { contexts: [TYPED] });
    const told = notes("7.4").filter((n) => n.includes('journey "recherche"'));
    expect(told).toHaveLength(2);
    expect(told[0]).toMatch(
      /^select#type .*selection, "select label.*ANOTHER PAGE, "Documents" \(\/documents\) → "Films" \(\/films\) \| no text near it announces a change/,
    );
    expect(told[1]).toMatch(/^input#mot .*text updated in place in ul#liste/);
    // Whether the list that follows the typing is announced is the question of 7.5, not of 7.4.
    expect(notes("7.5").join("\n")).not.toMatch(/ANOTHER PAGE/);
  });

  it("is not cleared by a form nobody used, nor by one field of two", () => {
    step(0);
    step(1);
    expect(refusals()).toContain("never exercised: select#type, input#mot");
    expect(notes("7.4").join("\n")).toMatch(/input#mot NOT exercised/);
    step(1, { contexts: [seen()] });
    expect(new Set(refusals())).toEqual(new Set(["never exercised: input#mot"]));
    // Taking the focus is not giving a value.
    step(1, { contexts: [seen(), { ...TYPED, action: "focus", content: undefined }] });
    expect(new Set(refusals())).toEqual(new Set(["never exercised: input#mot"]));
    step(1, { contexts: [seen(), TYPED] });
    expect(refusals()).toEqual([]);
  });

  it("is not cleared by what a journey did after it left the page of the form", () => {
    step(0);
    const away = wholeCapture(
      "recherche-01",
      '<html lang="fr"><head><title>Films</title></head><body><main><h1>Films</h1></main></body></html>',
      {},
      { runner: "journey", url: FILMS.url, journey: { name: "recherche", step: 1, action: "fill", keyboard: true } },
    );
    writeSnapshot(root, away);
    const steps = [
      { n: 0, action: "goto", label: "goto /documents", status: "done" as const, page: "recherche-00" },
      { n: 1, action: "fill", label: 'fill label "Mot" = "atlas"', status: "failed" as const, page: "recherche-01" },
    ];
    const audit = auditCaptures(root, [{ name: "recherche", file: "recherche.json", keyboard: true, status: "failed", steps }]);
    const harvested = new Set(["recherche-00"]);
    const refused = verdictRefusals(evidenceBase(audit, root), "rgaa", { criterion: "7.4", verdict: "C", citations: [], harvested });
    expect(refused).toContainEqual(expect.objectContaining({ page: "recherche-00", detail: "never exercised: select#type, input#mot" }));
  });

  it("asks it of 7.4 alone: 7.5 has its own question", () => {
    step(0);
    step(1);
    expect(refusals("7.5")).toEqual([]);
  });
});
