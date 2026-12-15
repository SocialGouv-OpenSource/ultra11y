// What the engine makes of the stops of a Tab walk (#253), without a browser: the measure itself is
// tests/inactive-focus.e2e.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { resolveMessage, resolveRemediation } from "../src/messages.js";
import { attr, parseHtml } from "../src/parse/html.js";
import { hiddenStops, PROBES_VERSION, probeFocusRing } from "../src/probes.js";
import { mergeDynamic, toDynamicResult } from "../src/scan.js";
import { PAGES_DIR, SNAPSHOT_VERSION, writeSnapshot } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/derive.js";
import type { TabStop } from "../src/types.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-stops-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const SLIDES = `<ul id="cartes"><li id="un"><a href="/un">Un</a></li><li id="deux"><a href="/deux">Deux</a></li></ul>
  <a id="suite" href="/suite">Suite</a><div aria-hidden="true" id="tu"><button type="button" id="partager">Partager</button></div>`;
const at = (name: string, selector: string, more: Partial<TabStop> = {}): TabStop => ({ selector, name, shown: "yes", ...more });
const DEUX = at("Deux", "li#deux > a", { shown: "no", html: '<a href="/deux">Deux</a>', item: "li#deux", beside: "li#un" });

/** A state whose second slide is pushed out of the frame, with the walk the browser made of it. */
function record(tabStops?: TabStop[]): void {
  const dom = `<html lang="fr"><head><title>Accueil</title></head><body><main>${SLIDES}</main></body></html>`;
  const els = parseHtml(dom, "dom.html").elements;
  const out = (el: (typeof els)[number]): boolean => attr(el, "id") === "deux" || attr(el, "href") === "/deux";
  writeSnapshot(root, {
    meta: { v: SNAPSHOT_VERSION, id: "page", name: "page", url: "https://site.example/", doctype: "<!DOCTYPE html>" },
    dom,
    styles: {
      v: 1,
      entries: els.map((el, i) => ({
        i,
        tag: el.tag,
        css: {
          display: "block",
          visibility: "visible",
          opacity: "1",
          overflowX: attr(el, "id") === "cartes" ? "clip" : "visible",
          overflowY: "visible",
          position: "static",
        },
      })),
    },
    boxes: { v: 1, entries: els.map((el, i) => ({ i, tag: el.tag, x: out(el) ? 300 : 0, y: 10, w: 200, h: 20 })) },
    probes: { v: PROBES_VERSION, probed: ["2.4.7", "2.4.11", "2.1.2"], ...(tabStops ? { tabStops } : {}) },
  });
}
const audit = () => runAudit({ inputs: [join(root, PAGES_DIR)] });
const rgaa = (id: string) => derivePackResults(audit(), "rgaa").find((r) => r.id === id)!;
const brief = (id: string) =>
  (buildAdjudicationWorklist(audit(), { standard: "rgaa" }).find((i) => i.criteriaId === id)?.evidence ?? []).map((e) => `${e.selector} ${e.note}`).join("\n");

describe("a stop that nothing shows", () => {
  it("fails 12.8.1, on the element, with its sequence and the state of the slide, in both languages", () => {
    record([at("Un", "li#un > a"), DEUX, at("Suite", "a#suite")]);
    const r = rgaa("12.8");
    expect(r.status).toBe("NC");
    expect(r.findings.map((f) => [f.ruleId, f.selectorHint])).toEqual([["dyn-focus-hidden", "li#deux > a"]]);
    const f = r.findings[0]!;
    expect(resolveMessage(f, "fr")).toBe(
      "La touche Tab donne le focus à un élément que rien n'affiche, même pendant qu'il a le focus (arrêt n° 2 : « Un » → « Deux » → « Suite »). Il se trouve dans li#deux, hors de vue, alors que li#un est affiché.",
    );
    expect(resolveMessage(f, "en")).toMatch(/nothing shows.*stop 2: « Un » → « Deux » → « Suite ».*li#deux, out of sight, while li#un is shown/);
    expect(resolveRemediation(f, "fr")).toMatch(/inert/);
    expect(rgaa("10.8").status).not.toBe("NC");
  });

  it("says the same through `scan --merge`, and still translates afterwards", () => {
    const out = { url: "https://site.example/", violations: [], reflow: { horizontalScroll: false }, tabStops: [at("Un", "li#un > a"), DEUX] };
    const dynamic = toDynamicResult(out, out.url, "en");
    expect(dynamic.findings).toMatchObject([{ criteriaId: "2.4.3", engine: "focus-hidden", selector: "li#deux > a" }]);
    record([]);
    const f = mergeDynamic(audit(), dynamic, "en").findings.find((x) => x.ruleId === "dyn-focus-hidden")!;
    expect(resolveMessage(f, "fr")).toMatch(/^La touche Tab donne le focus/);
  });
});

describe("without that proof, 12.8 stays open", () => {
  it("a link out of the frame that no walk measured is a question for the judge", () => {
    record();
    expect(rgaa("12.8").status).toBe("manual");
    expect(brief("12.8")).toMatch(/the focus itself was NOT measured/);
    expect(brief("7.1")).toMatch(/button#partager .*NOT measured/);
  });

  it("the walk has the last word over the markup: a link it did not stop on is not questioned", () => {
    record([at("Un", "li#un > a"), at("Suite", "a#suite")]);
    expect(rgaa("12.8").status).toBe("manual");
    expect(brief("12.8")).not.toMatch(/NOT measured|Tab stopped here/);
  });

  it("an unsettled stop, a frame the browser scrolled and a stop under aria-hidden are handed over, each to its criterion", () => {
    record([
      at("Un", "li#un > a", { shown: "unknown" }),
      at("Deux", "li#deux > a", { scrolled: "ul#cartes" }),
      at("Partager", "button#partager", { ariaHidden: "div#tu" }),
    ]);
    expect(hiddenStops([at("Un", "a", { shown: "unknown" })])).toEqual([]);
    expect(rgaa("12.8").status).toBe("manual");
    expect(brief("12.8")).toMatch(/could not tell/);
    expect(brief("12.8")).toMatch(/only because the browser scrolled ul#cartes/);
    expect(brief("12.8")).not.toMatch(/button#partager .*Tab stopped here/);
    expect(brief("7.1")).toMatch(/button#partager .*Tab stopped here.*aria-hidden="true" on div#tu/);
  });
});

describe("the walk", () => {
  it("keeps each element once, in order, the ones the tagging pass left out included, and what it had when cut short", async () => {
    const ring = ["a", "?b", "c", "a"];
    let i = -1;
    const page = {
      keyboard: { press: async () => void i++ },
      evaluate: async (expr: string) => {
        const key = ring[i % ring.length]!;
        if (expr.includes("const focusables")) return { n: 2, total: 2 };
        if (expr.includes("__u11yStops ||")) return { id: key.charCodeAt(key.length - 1), selector: `#${key}`, name: key, shown: "yes" };
        if (expr.includes("changed:"))
          return key.startsWith("?") ? { untagged: true, key: "", changed: true } : { key, changed: true, selector: `#${key}`, html: "" };
        return null;
      },
    };
    const r = await probeFocusRing(page);
    expect(r.tabStops.map((s) => s.name)).toEqual(["a", "?b", "c"]);
    expect(r.tabStops[0]).not.toHaveProperty("id");
    expect(r.complete).toBe(false);
  });
});
