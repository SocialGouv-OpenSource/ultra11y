// What each captured STATE really exposes (#252), through the real audit path: snapshots on disk,
// their signals verified and attached, the rules run, the judge's brief harvested.
//
// The fixture is the ticket's: one page holding a desktop form whose field has no label and a
// labelled mobile copy of it, the media query choosing which one shows, and a search dialog that
// is closed until a button opens it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { harvestSubjects } from "../src/adjudicate-subjects.js";
import { runAudit } from "../src/audit.js";
import { type Doc, type El, attr, parseHtml } from "../src/parse/html.js";
import { PAGES_DIR, SNAPSHOT_VERSION, attachSignals, writeSnapshot } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/derive.js";
import type { AuditResult } from "../src/types.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-exposure-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

type Css = Record<string, string>;
type Box = { x: number; y: number; w: number; h: number };
const SHOWN: Css = { display: "block", visibility: "visible", opacity: "1", color: "rgb(0, 0, 0)", backgroundColor: "rgb(255, 255, 255)" };
const NONE: Css = { display: "none" };

interface State {
  url?: string;
  /** Computed style of an element, over the visible default. */
  css?: (el: El) => Css | undefined;
  box?: (el: El) => Box | undefined;
}
/** Record one state as a producer would, and return its directory. */
function record(id: string, body: string, { url = "https://site.example/", css = () => undefined, box = () => undefined }: State = {}): string {
  const dom = `<html lang="fr"><head><title>Accueil</title></head><body><main>${body}</main></body></html>`;
  const els = parseHtml(dom, "dom.html").elements;
  return writeSnapshot(root, {
    meta: { v: SNAPSHOT_VERSION, id, name: id, url, doctype: "<!DOCTYPE html>" },
    dom,
    styles: {
      v: 1,
      entries: els.map((el, i) => ({ i, tag: el.tag, css: { ...SHOWN, ...(el.tag === "dialog" && attr(el, "open") === undefined ? NONE : {}), ...css(el) } })),
    },
    boxes: { v: 1, entries: els.map((el, i) => ({ i, tag: el.tag, ...(box(el) ?? { x: 0, y: 10, w: 200, h: 20 }) })) },
    css: { v: 1, rules: [], unreadable: 0 },
    // Axe ran and, as it should, looked at the exposed content alone.
    axe: { ran: true, violations: [] },
  });
}
const audit = (...ids: string[]): AuditResult => runAudit({ inputs: ids.length ? ids.map((id) => join(root, PAGES_DIR, id)) : [join(root, PAGES_DIR)] });
const rgaa = (r: AuditResult, id: string) => derivePackResults(r, "rgaa").find((c) => c.id === id)!;
const sc = (r: AuditResult, id: string) => r.criteria.find((c) => c.id === id)!;
const hits = (r: AuditResult, rule: string) => r.findings.filter((f) => f.ruleId === rule).map((f) => `${f.page} ${f.selectorHint}`);

const VARIANTS = `
  <form id="desktop"><p>Courriel</p><input type="text" id="mail-desktop" name="mail"></form>
  <form id="mobile"><label for="mail-mobile">Courriel</label><input type="text" id="mail-mobile" name="mail"></form>`;
const hide =
  (...ids: string[]) =>
  (el: El): Css | undefined =>
    ids.includes(attr(el, "id") ?? "") ? NONE : undefined;

describe("responsive variants", () => {
  it("reports the visible field without a name in spite of its labelled hidden copy, and only where it is visible", () => {
    record("desktop", VARIANTS, { css: hide("mobile") });
    record("mobile", VARIANTS, { css: hide("desktop") });
    expect(hits(audit(), "control-label-missing")).toEqual(["desktop input#mail-desktop"]);
    expect(rgaa(audit("desktop"), "11.1").status).toBe("NC");
    expect(rgaa(audit("mobile"), "11.1").status).toBe("manual");
  });

  it("the same page with the media query inverted accuses nobody at the width where the labelled copy shows", () => {
    record("desktop", VARIANTS, { css: hide("desktop") });
    expect(hits(audit(), "control-label-missing")).toEqual([]);
    expect(sc(audit(), "4.1.2").justification).toMatch(/mail-desktop/);
  });

  it("shows both fields to the judge, each with what its state exposes, never one for the other", () => {
    record("desktop", VARIANTS.replaceAll('for="mail-mobile"', 'for="mail-mobile" class="c"'), { css: hide("mobile") });
    const notes = harvest("desktop", "controls");
    expect(notes).toHaveLength(2);
    expect(notes.find((n) => n.includes('label=""'))).not.toMatch(/not visible/);
    expect(notes.find((n) => n.includes('label="Courriel"'))).toMatch(/not visible.*not exposed to assistive technology.*not reachable by Tab/);
  });
});

function harvest(id: string, ...subjects: string[]): string[] {
  const file = join(root, PAGES_DIR, id, "dom.html");
  return harvestSubjects(subjects, [load(file)]).map((x) => x.ev.note ?? "");
}
function load(file: string): Doc {
  const doc = parseHtml(readFileSync(file, "utf8"), file);
  attachSignals(doc);
  return doc;
}

const dialog = (open: boolean, label = "") => `
  <p>Bienvenue sur le site de la ville</p><button type="button" id="ouvrir">Ouvrir la recherche</button>
  <dialog id="fenetre"${open ? " open" : ""}>${label}<input type="search" id="q-fenetre"><p id="aide">Saisir un mot</p></dialog>`;

describe("a dialog, closed then open", () => {
  it("is out of the closed state's tests, stays a state to explore, and is judged once open", () => {
    record("closed", dialog(false));
    const closed = audit("closed");
    expect(hits(closed, "control-label-missing")).toEqual([]);
    expect(rgaa(closed, "11.1").status).toBe("manual");
    expect(sc(closed, "4.1.2").status).toBe("manual");
    expect(sc(closed, "4.1.2").justification).toMatch(/input#q-fenetre.*closed/);
    expect(harvest("closed", "controls")[0]).toMatch(/not visible/);

    record("open", dialog(true));
    const both = audit();
    expect(hits(both, "control-label-missing")).toEqual(["open input#q-fenetre"]);
    expect(rgaa(both, "11.1").status).toBe("NC");
    expect(harvest("open", "controls")[0]).not.toMatch(/not visible|not exposed/);
  });

  it("does not let a clean measurement conclude over text no state has shown, and lets it once one has", () => {
    const grey = (el: El): Css | undefined => (attr(el, "id") === "aide" ? { color: "rgb(200, 200, 200)" } : undefined);
    record("closed", dialog(false, "<label for='q-fenetre'>Mot</label>"), { css: grey });
    const closed = audit();
    expect(hits(closed, "rendered-contrast")).toEqual([]);
    expect(sc(closed, "1.4.3")).toMatchObject({ status: "manual" });
    expect(sc(closed, "1.4.3").justification).toMatch(/p#aide/);
    expect(closed.scope.pageCoverage?.closed?.unexplored).toContain("rendered-contrast");

    // Opened, the same help text is drawn in a colour that passes: the state was explored.
    record("open", dialog(true, "<label for='q-fenetre'>Mot</label>"));
    expect(sc(audit(), "1.4.3")).toMatchObject({ status: "C", decidedBy: "scan" });
    // Another page showing a look-alike proves nothing about this one.
    record("open", dialog(true, "<label for='q-fenetre'>Mot</label>"), { url: "https://site.example/autre" });
    expect(sc(audit(), "1.4.3").status).toBe("manual");
  });

  it("takes a route written in the fragment for another page, and an anchor for a place in this one", () => {
    const grey = (el: El): Css | undefined => (attr(el, "id") === "aide" ? { color: "rgb(200, 200, 200)" } : undefined);
    const at = (fragment: string) => `https://site.example/app${fragment}`;
    const label = "<label for='q-fenetre'>Mot</label>";
    for (const [first, second, status] of [
      ["#/un", "#/deux", "manual"],
      ["#!/un", "#!/deux", "manual"],
      ["#/un", "#/un", "C"],
      ["", "#aide", "C"],
    ] as const) {
      record("closed", dialog(false, label), { css: grey, url: at(first) });
      record("open", dialog(true, label), { url: at(second) });
      expect(sc(audit(), "1.4.3").status, `${first} then ${second}`).toBe(status);
    }
  });
});

// A browser lays out nothing under `display: none`: the boxes of what a closed dialog holds are 0×0.
describe("a closed dialog with the boxes a browser records", () => {
  const CLOSED = { x: 0, y: 0, w: 0, h: 0 };
  const inDialog = (el: El): boolean => el.tag === "dialog" || (!!el.parent && inDialog(el.parent));
  const box = (el: El): Box | undefined => (inDialog(el) ? CLOSED : undefined);
  const GREY = { color: "rgb(200, 200, 200)" };
  const by = (decls: Record<string, Css>) => (el: El) => decls[attr(el, "id") ?? ""];
  const SR = { position: "absolute", overflowX: "hidden", overflowY: "hidden" };

  it("a failing text and a field with no visible limit stay states to explore", () => {
    const body = '<p>Bienvenue</p><dialog><p id="aide">Aide</p><input type="text" id="champ" aria-label="Mot"></dialog>';
    record("closed", body, { box, css: by({ aide: GREY, champ: { backgroundColor: "rgb(255, 255, 255)" } }) });
    const closed = audit();
    expect(hits(closed, "rendered-contrast")).toEqual([]);
    expect(sc(closed, "1.4.3").status).toBe("manual");
    expect(sc(closed, "1.4.3").justification).toMatch(/p#aide/);
    expect(sc(closed, "1.4.11").status).not.toBe("C");
    expect(closed.scope.pageCoverage?.closed?.unexplored).toEqual(expect.arrayContaining(["rendered-contrast", "rendered-nontext-contrast"]));
    record("open", body.replace("<dialog>", "<dialog open>"), {
      css: by({ champ: { borderTopStyle: "solid", borderTopWidth: "1px", borderTopColor: "rgb(0, 0, 0)" } }),
    });
    expect(sc(audit(), "1.4.3").status).toBe("C");
  });

  it("holds nothing open for a dialog whose colours pass, nor for a text nobody will ever see", () => {
    record("plain", "<p>Bienvenue</p><dialog><p>Aide</p></dialog>", { box });
    expect(sc(audit("plain"), "1.4.3").status).toBe("C");
    const hidden = '<p>Bienvenue</p><dialog><p class="sr-only" id="a">Aide</p><p id="b">Fermer</p></dialog><datalist><option id="c">Nord</option></datalist>';
    const none = (el: El): Box | undefined => (inDialog(el) || el.tag === "datalist" || el.parent?.tag === "datalist" ? CLOSED : undefined);
    const css = (el: El): Css | undefined => (el.tag === "datalist" ? NONE : by({ a: GREY, b: { ...GREY, ...SR }, c: GREY })(el));
    record("never", hidden, { box: none, css });
    expect(sc(audit("never"), "1.4.3").status).toBe("C");
  });
});

describe("identity of an element across states", () => {
  it("two copies no attribute tells apart are never settled by each other", () => {
    // The hidden copy has no name, the visible one does; neither has an id.
    const copies = `<form id="desktop"><input type="text" name="mail" aria-label="Courriel"></form><form id="mobile"><input type="text" name="mail"></form>`;
    record("desktop", copies, { css: hide("mobile") });
    const r = audit();
    expect(hits(r, "control-label-missing")).toEqual([]);
    expect(r.scope.pageCoverage?.desktop?.unexplored).toContain("control-label-missing");
    expect(sc(r, "4.1.2").justification).toMatch(/exposed by no captured state/);
  });

  it("a link is not read under the heading of a closed dialog", () => {
    record("page", `<h2>Actualités</h2><dialog><h2>Recherche</h2></dialog><a href="/a">Lire</a>`);
    expect(harvest("page", "links")[0]).toContain('under="Actualités"');
  });
});

describe("what a hidden text still does", () => {
  it("an sr-only label and an aria-labelledby target under display:none keep naming their field", () => {
    record(
      "page",
      `<label for="a" id="sr">Nom</label><input type="text" id="a">
       <span id="cible">Prénom</span><input type="text" id="b" aria-labelledby="cible">`,
      {
        css: (el) => ({ sr: { position: "absolute", overflowX: "hidden", overflowY: "hidden" }, cible: NONE })[attr(el, "id") ?? ""],
        box: (el) => (attr(el, "id") === "sr" ? { x: 0, y: 0, w: 1, h: 1 } : undefined),
      },
    );
    expect(hits(audit(), "control-label-missing")).toEqual([]);
    expect(sc(audit(), "4.1.2").justification).toBeUndefined();
  });

  it("exposure defects stay detected: a focusable element under aria-hidden, a button whose only text is hidden", () => {
    record(
      "page",
      `<div aria-hidden="true"><button type="button" id="x">Fermer</button></div><button type="button" id="menu"><span class="t">Menu</span></button>`,
      {
        css: (el) => (attr(el, "class") === "t" ? NONE : undefined),
      },
    );
    const r = audit();
    expect(hits(r, "aria-hidden-focusable")).toEqual(["page div"]);
    expect(hits(r, "button-empty-name")).toEqual(["page button#menu"]);
    expect(harvest("page", "hiddenContent").join()).toMatch(/aria-hidden="true"/);
  });
});
