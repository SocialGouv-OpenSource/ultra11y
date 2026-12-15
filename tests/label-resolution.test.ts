// THE LABEL OF A FIELD, RESOLVED ONCE (#261): the same answer for the rules and for the judge's
// evidence, and the one a browser gives. Each expectation below was checked against the name
// Chromium computes; the official tests are 11.1.1 (is there a label?), 11.1.2 (does its `for`
// hold the id of the field?) and 8.2.1 (is the `for` a valid value?).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { harvestSubjects } from "../src/adjudicate-subjects.js";
import { runAudit } from "../src/audit.js";
import { browserNameOf, controlLabel, labelFailure, labelsOf } from "../src/name.js";
import { type El, attr, parseHtml } from "../src/parse/html.js";
import { parseSource } from "../src/parse/source.js";
import { runRules } from "../src/rules/registry.js";
import { PAGES_DIR, SNAPSHOT_VERSION, attachSignals, writeSnapshot } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/derive.js";
import type { AuditResult } from "../src/types.js";
import { findOf, page } from "./rules/helpers.js";

const resolve = (body: string) => {
  const doc = parseHtml(page(body), "p.html");
  const el = doc.elements.find((e) => attr(e, "data-f") !== undefined)!;
  return { via: controlLabel(el, doc).via, failure: labelFailure(el, doc)?.kind };
};
const missing = (body: string) => findOf(page(body), "control-label-missing").map((f) => f.msg!.id);

describe("which element a <label> labels", () => {
  it.each([
    ["the first holder of the id", '<label for="q">Nom</label><input id="q" data-f><input id="q">', "for", undefined],
    ["not the second holder", '<label for="q">Nom</label><input id="q"><input id="q" data-f>', null, "duplicate-id"],
    ["not a field whose id another kind of element holds first", '<label for="q">Nom</label><div id="q"></div><input id="q" data-f>', null, "duplicate-id"],
    ["a <template> holds no id of the page", '<template><input id="q"></template><label for="q">Nom</label><input id="q" data-f>', "for", undefined],
    ["the field it wraps", "<label>Nom <input data-f></label>", "wrapping", undefined],
    ["the first field it wraps, not the second", '<label>Choix <input type="checkbox"><input data-f></label>', null, "label-elsewhere"],
    ["a hidden input takes no label", '<label>Nom <input type="hidden"><input data-f></label>', "wrapping", undefined],
    ["its `for` wins over the field it wraps", '<label for="autre">Nom <input data-f></label><input id="autre">', null, "label-elsewhere"],
    ["a wrapping label whose `for` leads nowhere", '<label for="perdu">Nom <input data-f></label>', null, "label-elsewhere"],
    ["a wrapping label with an empty `for`", '<label for="">Nom <input data-f></label>', null, "label-elsewhere"],
    ["a text beside the field is no label", "<p>Nom</p><input data-f>", null, undefined],
    ["a label beside it whose `for` leads nowhere", '<label for="perdu">Nom</label><input id="q" data-f>', null, "dangling-for"],
    ["a label beside it that is the one of another field", '<label for="a">Nom</label><input data-f><input id="a">', null, undefined],
  ])("%s", (_name, body, via, failure) => {
    expect(resolve(body)).toEqual({ via, failure });
  });
});

describe("a label that says nothing is no label (11.1.1)", () => {
  it.each([
    ["empty", '<label for="q"></label><input id="q" data-f>', null],
    ["hidden with display: none", '<label for="q" style="display: none">Nom</label><input id="q" data-f>', null],
    ["inside a hidden container", '<div hidden><label for="q">Nom</label></div><input id="q" data-f>', null],
    ["aria-hidden", '<label for="q" aria-hidden="true">Nom</label><input id="q" data-f>', null],
    ["whose only text is hidden", '<label for="q"><span hidden>Nom</span></label><input id="q" data-f>', null],
    ["wrapping, with no text but the options of its own field", "<label><select data-f><option>Paris</option></select></label>", null],
    ["empty, beside one that speaks", '<label for="q"></label><label for="q">Nom</label><input id="q" data-f>', "for"],
    ["named by an image", '<label for="q"><img src="x" alt="Nom"></label><input id="q" data-f>', "for"],
    ["named by aria-label", '<label for="q" aria-label="Nom"></label><input id="q" data-f>', "for"],
    ["whose text a custom element may render", '<label for="q"><app-texte cle="nom"></app-texte></label><input id="q" data-f>', "for"],
  ])("%s", (_name, body, via) => {
    expect(resolve(body)).toEqual({ via, failure: via ? undefined : "silent-label" });
  });

  it("the order of the glossary: aria-labelledby, aria-label, <label>, title", () => {
    const label = '<label for="q">Nom</label>';
    expect(resolve(`<p id="t" hidden>Texte</p>${label}<input id="q" aria-labelledby="t" aria-label="A" title="T" data-f>`).via).toBe("aria-labelledby");
    expect(resolve(`${label}<input id="q" aria-labelledby="absent" aria-label="A" title="T" data-f>`).via).toBe("aria-label");
    expect(resolve(`${label}<input id="q" title="T" data-f>`).via).toBe("for");
    expect(resolve('<label for="q"></label><input id="q" title="T" data-f>').via).toBe("title");
  });

  it("reports one defect for the field, placeholder or not, and leaves relevance to 11.2", () => {
    const silent = '<label for="q"></label><input id="q" placeholder="Nom">';
    expect(missing(silent)).toEqual(["control-label-missing.silent-label"]);
    expect(findOf(page(silent), "placeholder-as-label")).toEqual([]);
    expect(missing('<label for="q">*</label><input id="q">')).toEqual([]);
    expect(findOf(page('<input placeholder="Nom">'), "placeholder-as-label")).toHaveLength(1);
  });

  it("counts several labels only where several reach the field", () => {
    const many = (body: string) => findOf(page(body), "form-field-multiple-labels").length;
    expect(many('<label for="q">A</label><label for="q">B</label><input id="q">')).toBe(1);
    expect(many('<label for="q">A</label><label for="q"></label><input id="q">')).toBe(0);
    expect(many('<label for="q">A</label><label for="q">B</label><input id="q"><input id="q">')).toBe(1);
  });

  it("compares an aria-label with the label of that very field", () => {
    const body = '<label for="q">Rechercher</label><input id="q"><input id="q" aria-label="Filtrer">';
    expect(findOf(page(body), "field-label-in-name-mismatch")).toEqual([]);
    expect(findOf(page('<label for="q">Rechercher</label><input id="q" aria-label="Filtrer">'), "field-label-in-name-mismatch")).toHaveLength(1);
  });
});

describe("source files keep their caution", () => {
  it.each([
    ["a label whose text is a component", "F.tsx", 'export const F = () => <><label htmlFor="q"><Texte id="nom" /></label><input id="q" /></>;'],
    ["an empty label a directive fills", "F.vue", '<template><div><label for="q" v-text="nom"></label><input id="q"></div></template>'],
    [
      "two exclusive copies of a field",
      "F.tsx",
      'export const F = ({a}) => <><label htmlFor="q">Nom</label>{a ? <input id="q" /> : <select id="q"><option>x</option></select>}</>;',
    ],
    ["a field after a component in its label", "F.tsx", "export const F = () => <label>Nom <Aide /><input /></label>;"],
    ["a snippet in the label", "F.svelte", '<label for="q">{@render children()}</label><input id="q">'],
    ["a template parsed as HTML", "f.html", '<label for="q" [innerText]="nom"></label><input id="q">'],
    ["exclusive fields of a template parsed as HTML", "f.html", '<label>Nom <input *ngIf="court"><textarea *ngIf="!court"></textarea></label>'],
    ["a server-side template", "f.html", "<label>Nom {% if court %}<input>{% else %}<textarea></textarea>{% endif %}</label>"],
  ])("%s", (_name, file, src) => {
    const found = runRules(parseSource(src, file)).filter((f) => /^(?:control-label-missing|label-for-invalid)$/.test(f.ruleId));
    expect(found).toEqual([]);
  });

  it("a `for` is held against the page only when the whole page is there", () => {
    expect(findOf('<label for="q">Nom</label>', "label-for-invalid", "fragment.html")).toEqual([]);
    expect(findOf('export const F = () => <label htmlFor="q">Nom</label>;', "label-for-invalid", "F.tsx")).toEqual([]);
    expect(findOf(page('<div id="app"></div><label for="q">Nom</label>'), "label-for-invalid")).toEqual([]);
  });
});

describe("a `for` that designates no field is invalid code (8.2.1)", () => {
  const flagged = (body: string) => findOf(page(body), "label-for-invalid").length;
  it.each([
    ["an id nobody holds", '<label for="q">Nom</label>', 1],
    ["the id of a paragraph", '<label for="q">Nom</label><p id="q">x</p>', 1],
    ["the id of a hidden input", '<label for="q">Nom</label><input type="hidden" id="q">', 1],
    ["the id of a field", '<label for="q">Nom</label><textarea id="q"></textarea>', 0],
    ["the id of a field, held first by something else", '<label for="q">Nom</label><p id="q"></p><input id="q">', 0],
    ["the id of a custom element", '<label for="q">Nom</label><app-champ id="q"></app-champ>', 0],
    ["no `for`", "<label>Nom <input></label>", 0],
  ])("%s", (_name, body, n) => {
    expect(flagged(body)).toBe(n);
  });
});

// ---- on captures, with what the browser computed ------------------------------------------------

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-label-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Record one state. `gone` hides elements by id; `names` is the accessibility tree: the name of
 *  each exposed field, by its data-f. */
function record(id: string, body: string, { gone = [], names }: { gone?: string[]; names?: Record<string, string> } = {}): void {
  const dom = `<html lang="fr"><head><title>Accueil</title></head><body><main>${body}</main></body></html>`;
  const els = parseHtml(dom, "dom.html").elements;
  const display = (el: El) => (gone.includes(attr(el, "id") ?? "") || (el.tag === "dialog" && attr(el, "open") === undefined) ? "none" : "block");
  writeSnapshot(root, {
    meta: { v: SNAPSHOT_VERSION, id, name: id, url: "https://site.example/", doctype: "<!DOCTYPE html>" },
    dom,
    styles: { v: 1, entries: els.map((el, i) => ({ i, tag: el.tag, css: { display: display(el), visibility: "visible", opacity: "1" } })) },
    boxes: { v: 1, entries: els.map((el, i) => ({ i, tag: el.tag, x: 0, y: 10, w: 200, h: 20 })) },
    ...(names
      ? {
          axtree: {
            role: "RootWebArea",
            children: els.flatMap((el, i) => {
              const name = names[attr(el, "data-f") ?? ""];
              return name === undefined ? [] : [{ role: "textbox", ...(name ? { name } : {}), i, tag: el.tag }];
            }),
          },
        }
      : {}),
  });
}
const audit = (...ids: string[]): AuditResult => runAudit({ inputs: ids.map((id) => join(root, PAGES_DIR, id)) });
const rgaa = (r: AuditResult, id: string) => derivePackResults(r, "rgaa").find((c) => c.id === id)!;
const load = (id: string) => {
  const file = join(root, PAGES_DIR, id, "dom.html");
  const doc = parseHtml(readFileSync(file, "utf8"), file);
  attachSignals(doc);
  return doc;
};
const notes = (id: string) => harvestSubjects(["controls"], [load(id)]).map((x) => x.ev.note!);

const COPIES = `
  <form id="etroit"><label for="q">Rechercher</label><input type="search" id="q" data-f="copie"></form>
  <form id="large"><input type="search" id="q" data-f="visible"></form>`;

describe("a hidden copy of the form that holds the label", () => {
  it("leaves the visible field non-conforming, on that very field, with the name the browser gave and the failing association", () => {
    record("page", COPIES, { gone: ["etroit"], names: { visible: "" } });
    const r = rgaa(audit("page"), "11.1");
    expect(r.status).toBe("NC");
    expect(r.findings).toHaveLength(1);
    const [f] = r.findings;
    expect(f!.selectorHint).toBe("form#large input#q");
    expect(f!.snippet).toContain('data-f="visible"');
    expect(f!.message).toMatch(/id="q" is duplicated.*"Rechercher".*accessibility tree gives it no name/);
  });

  it("is never the label of the visible field in the judge's evidence", () => {
    record("page", COPIES, { gone: ["etroit"], names: { visible: "" } });
    const [copy, visible] = [notes("page").find((n) => /not visible/.test(n))!, notes("page").find((n) => !/not visible/.test(n))!];
    expect(copy).toContain('label="Rechercher"');
    expect(visible).toContain('label=""');
    expect(visible).toContain('browser-name=""');
    expect(visible).toMatch(/goes to the first holder of that id/);
  });

  it("accuses nobody once each field has its own id and label", () => {
    const own = COPIES.replace(
      '<form id="large"><input type="search" id="q"',
      '<form id="large"><label for="q2">Rechercher</label><input type="search" id="q2"',
    );
    record("page", own, { gone: ["etroit"], names: { visible: "Rechercher" } });
    expect(rgaa(audit("page"), "11.1")).toMatchObject({ status: "manual", findings: [] });
  });
});

describe("a dialog that was never opened", () => {
  const dialog = (open: boolean, target: string) =>
    `<button type="button">Ouvrir</button><dialog id="d"${open ? " open" : ""}><label for="${target}">Éditeur</label><input id="editeur" data-f="editeur"></dialog>`;

  it("proves nothing either way: the criterion waits for the state, its label read as that state will show it", () => {
    for (const target of ["inconnu", "editeur"]) {
      record(target, dialog(false, target));
      expect(rgaa(audit(target), "11.1").status).toBe("manual");
      expect(audit(target).findings.map((f) => f.ruleId)).not.toContain("control-label-missing");
      expect(notes(target)[0]).toMatch(/judge it in a state that shows it/);
    }
    expect(audit("inconnu").scope.pageCoverage?.inconnu?.unexplored).toContain("control-label-missing");
    expect(audit("editeur").scope.pageCoverage?.editeur?.unexplored ?? []).not.toContain("control-label-missing");
  });

  it("is judged once open", () => {
    record("ouverte", dialog(true, "inconnu"), { names: { editeur: "" } });
    const r = rgaa(audit("ouverte"), "11.1");
    expect(r.status).toBe("NC");
    expect(r.findings[0]!.message).toContain('for="inconnu"');
  });

  it("the invalid `for` is a defect of the source, open or not", () => {
    record("fermee", dialog(false, "inconnu"));
    expect(rgaa(audit("fermee"), "8.2").findings.map((f) => f.ruleId)).toContain("label-for-invalid");
  });
});

describe("what the accessibility tree says", () => {
  const field = (attrs: string) => `<input id="q" data-f="q" ${attrs}>`;

  it("a name no label explains stops the accusation and reaches the judge as a disagreement", () => {
    record("page", `<label for="q"></label>${field("")}`, { names: { q: "Auteur" } });
    expect(audit("page").findings.map((f) => f.ruleId)).not.toContain("control-label-missing");
    expect(rgaa(audit("page"), "11.1").status).toBe("manual");
    expect(notes("page")[0]).toMatch(/browser-name="Auteur" — .*MARKUP AND TREE DISAGREE/);
  });

  it("a placeholder is no label, though the browser uses it as a name", () => {
    record("page", `<div id="cache"><label for="q">Nom</label></div>${field('placeholder="Nom"')}`, { gone: ["cache"], names: { q: "Nom" } });
    expect(audit("page").findings.filter((f) => f.ruleId === "control-label-missing")[0]!.message).toContain('its placeholder ("Nom")');
  });

  it("a label the browser does not turn into a name is told, not charged", () => {
    record("page", `<label for="q"></label>${field('title="Cote"')}`, { names: { q: "" } });
    expect(audit("page").findings.map((f) => f.ruleId)).not.toContain("control-label-missing");
    expect(notes("page")[0]).toMatch(/the markup labels this field and the browser exposes no name/);
  });

  it("no tree, no claim: neither the finding nor the evidence mentions it", () => {
    record("page", field(""));
    expect(audit("page").findings.find((f) => f.ruleId === "control-label-missing")!.message).not.toMatch(/tree/);
    expect(notes("page")[0]).not.toMatch(/browser-name/);
    const doc = load("page");
    expect(browserNameOf(doc.byId.get("q")!, doc)).toBeUndefined();
    expect(labelsOf(doc.byId.get("q")!, doc)).toEqual([]);
  });
});
