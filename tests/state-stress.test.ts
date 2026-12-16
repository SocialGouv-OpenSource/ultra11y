// #258, #259, #267, #260 — what the audit makes of a page measured under a stress, browser-free: the losses the probe
// named, what it could not settle, and the dialog no state has opened.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { collectionFor } from "../src/collection.js";
import { resolveMessage } from "../src/messages.js";
import { scrollsForNothing } from "../src/probes.js";
import { toDynamicResult } from "../src/scan.js";
import type { SnapshotProbes } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/derive.js";
import type { AuditResult } from "../src/types.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";

const params = { stress: "reflow", items: "« Fermer »", more: 0, px: 96, axis: "x", by: "div#m", box: "500×120", at: "0,20", win: "320×800", before: "true" };
const lost = { selector: "button#x", html: '<button id="x">', detail: "", msg: { id: "dyn-content-lost", params } };
const doubt = { sc: "1.4.10", selector: "p.long", html: "<p>", detail: "", msg: { id: "dyn-content-unsure", params: { ...params, kind: "sideways" } } };

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-stress-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const dom = (body: string): string => `<html lang="fr"><head><title>T</title></head><body><main><h1>H</h1>${body}</main></body></html>`;
const dialog = (open: boolean): string => `<dialog id="m"${open ? " open" : ""}><p>Contenu</p></dialog>`;
const page = (id: string, body: string, probes: Partial<SnapshotProbes> = {}, url = id): void =>
  void writeSnapshot(root, wholeCapture(id, dom(body), { probes: wholeProbes(probes) }, { url: `https://example.test/${url}` }));
const core = (a: AuditResult, sc = "1.4.10") => a.criteria.find((c) => c.id === sc)!;
const asked = (a: AuditResult, of: string, test = "10.11.1") => collectionFor(a, { standard: "rgaa", test, page: of });
const brief = (a: AuditResult, id: string): string =>
  (buildAdjudicationWorklist(a, { standard: "rgaa" }).find((i) => i.criteriaId === id)?.evidence ?? []).map((e) => e.note).join("\n");

describe("a loss the probe named", () => {
  it("is a finding of its own, worded in both languages and anchored on the control", () => {
    page("home", "<p>x</p>", { reflowLost: [lost], probed: ["1.4.4"] });
    const f = auditCaptures(root).findings.find((x) => x.ruleId === "dyn-reflow-lost")!;
    expect(f).toMatchObject({ criteriaId: "1.4.10", selectorHint: "button#x", severity: "majeur" });
    expect(resolveMessage(f, "en")).toBe(
      "In a window 320px wide, « Fermer » is cut by 96px in width by div#m (500×120px at 0,20, window 320×800px), and no scrolling leads to it. All of it was visible in the normal rendering.",
    );
    expect(resolveMessage(f, "fr")).toContain("Dans une fenêtre de 320 px de large, « Fermer » est coupé de 96 px en largeur par div#m");
    expect(brief(auditCaptures(root), "10.11")).toContain("live probe for WCAG 1.4.10 RAN");
  });

  it("is told the same way by a scan", () => {
    const out = { url: "https://example.test/", violations: [], reflow: { horizontalScroll: false }, reflowLost: [lost] };
    expect(toDynamicResult(out, out.url, "fr").findings).toMatchObject([{ engine: "reflow-lost", criteriaId: "1.4.10", msg: lost.msg }]);
  });
});

describe("a page that scrolls sideways for what may", () => {
  const clipped = (harmless?: number) => ({ text: [], textCount: 2, controls: [], controlCount: 1, ...(harmless === undefined ? {} : { harmless }) });

  it("is not a finding, unless something else is beyond the edge, the walk was cut or nobody counted", () => {
    expect(scrollsForNothing({ horizontalScroll: true, clipped: clipped(3) })).toBe(true);
    expect(scrollsForNothing({ horizontalScroll: true, clipped: clipped(2) })).toBe(false);
    expect(scrollsForNothing({ horizontalScroll: true, clipped: { ...clipped(3), capped: true } })).toBe(false);
    expect(scrollsForNothing({ horizontalScroll: true, clipped: clipped() })).toBe(false);
    page("home", "<p>x</p>", { reflow: { horizontalScroll: true, clipped: clipped(3) } });
    expect(auditCaptures(root).findings.filter((f) => f.ruleId === "dyn-reflow")).toEqual([]);
  });

  it("stays open, its evidence in the brief, when the probe asks for somebody to look", () => {
    page("home", "<p>x</p>", { unsure: [doubt] });
    const a = auditCaptures(root);
    expect(core(a)).toMatchObject({ status: "manual", justification: expect.stringContaining("p.long (home)") });
    expect(brief(a, "10.11")).toContain("TO BE JUDGED, the probe cannot: div#m in a window 320px wide has to be scrolled sideways to reach « Fermer »");
    // The evidence is there: whoever looks may rule.
    expect(asked(a, "home").sufficient).toBe(true);
  });
});

describe("the page at 200 % (#267)", () => {
  it("tells the judge what each way of enlarging took away, and what the zoomed page does to what the text loses", () => {
    const hit = { ...lost, msg: { ...lost.msg, params: { ...params, stress: "zoom-text", zoomed: "640×400" } } };
    page("home", "<p>x</p>", { reflowZoom: [hit], zoom: { text: { factor: 2, lost: 1, fixed: 3 }, page: { factor: 2, lost: 0, width: 640, height: 400 } } });
    const a = auditCaptures(root);
    expect(brief(a, "10.4")).toContain(
      "text zoom 200% (root font size): 1 loss(es), 3 text(s) in px not enlarged; page zoom 200% (640×400px window): 0 loss(es);",
    );
    expect(resolveMessage(a.findings.find((f) => f.ruleId === "dyn-reflow-zoom")!, "fr")).toMatch(
      /Avec le texte agrandi à 200 %.*La page zoomée à 200 % \(fenêtre de 640×400 px\) ne perd rien\./,
    );
    // One way may be enough (RGAA 10.4.1): the pack leaves the criterion to whoever judges.
    expect(derivePackResults(a, "rgaa").find((r) => r.id === "10.4")!.status).not.toBe("NC");
  });
});

describe("a dialog no captured state has opened", () => {
  it("leaves the criterion open for the engine and for whoever judges, and says which one", () => {
    page("home", dialog(false));
    const a = auditCaptures(root);
    expect(core(a)).toMatchObject({ status: "manual", justification: expect.stringContaining("dialog#m (home)") });
    expect(asked(a, "home")).toMatchObject({ sufficient: false, missing: ["probe:1.4.10"] });
  });

  it("is settled by the state that opens it, of this page or of another one that has the same", () => {
    page("home", dialog(false));
    page("home-open", dialog(true), {}, "home");
    page("other", dialog(false));
    const a = auditCaptures(root);
    expect(core(a).status).toBe("C");
    expect(asked(a, "home").sufficient && asked(a, "other").sufficient).toBe(true);
  });

  it("is not settled by a dialog of another page that only has the same name", () => {
    page("home", dialog(false));
    page("other", '<dialog id="m" open><p>Autre chose</p></dialog>');
    expect(core(auditCaptures(root)).status).toBe("manual");
  });

  it("has nothing to hold when it is empty", () => {
    page("home", '<dialog id="m"></dialog>');
    expect(core(auditCaptures(root)).status).toBe("C");
  });
});

describe("a panel or a slide no captured state has shown (#259)", () => {
  const slide = (text: string, hidden: boolean): string => `<div aria-roledescription="slide" aria-label="1"${hidden ? " hidden" : ""}><p>${text}</p></div>`;

  it("leaves the spacing open for the engine and for whoever judges, until a state shows it", () => {
    page("home", '<div role="tabpanel" id="p" hidden><p>Texte</p></div>');
    const a = auditCaptures(root);
    expect(core(a, "1.4.12")).toMatchObject({ status: "manual", justification: expect.stringContaining("div#p (home)") });
    expect(asked(a, "home", "10.12.1").sufficient).toBe(false);
  });

  it("is not settled by the slide of another carousel that has the same number", () => {
    page("home", slide("Une", true) + slide("Autre", false));
    expect(core(auditCaptures(root), "1.4.12").status).toBe("manual");
  });
});

describe("the focus nobody can see (#260)", () => {
  const msg = (id: string, extra: Record<string, string>) => ({ id, params: { stop: 4, ...extra } });

  it("is one finding per control, with the stop of Tab and the look it keeps", () => {
    const hit = { selector: "button#b", html: "<button>", detail: "", msg: msg("dyn-focus-no-indicator", { look: "outline: none; box-shadow: none" }) };
    page("home", "<p>x</p>", { focusVisible: [hit] });
    const a = auditCaptures(root);
    const f = a.findings.find((x) => x.ruleId === "dyn-focus-visible")!;
    expect(f).toMatchObject({ criteriaId: "2.4.7", selectorHint: "button#b" });
    expect(resolveMessage(f, "fr")).toContain("Arrêt de Tab n° 4, dessiné de la même façon avant et pendant le focus : outline: none; box-shadow: none");
    expect(derivePackResults(a, "rgaa").find((r) => r.id === "10.7")!.status).toBe("NC");
  });

  it("stays open over a ring something may cut, a walk stopped early and a dialog nobody opened", () => {
    const at = { selector: "button#b", html: "<button>", detail: "" };
    page("cut", "<p>x</p>", { unsure: [{ sc: "2.4.7", ...at, msg: msg("dyn-focus-clipped", { by: "div.cadre" }) }] });
    page("capped", "<p>x</p>", { probed: ["1.4.4"], skipped: [{ sc: "2.4.7", why: "stopped at 2 of the 3 this page shows" }] });
    page("closed", dialog(false));
    page("whole", "<p>x</p>");
    const a = auditCaptures(root);
    expect(core(a, "2.4.7").status).toBe("manual");
    expect(brief(a, "10.7")).toMatch(/TO BE JUDGED.*Tab stop 4: the focus indicator is drawn around the control, and div\.cadre/);
    expect(["cut", "capped", "closed", "whole"].map((p) => asked(a, p, "10.7.1").sufficient)).toEqual([true, false, false, true]);
  });

  it("is settled when every control was crossed and drew something", () => {
    page("whole", "<p>x</p>");
    expect(core(auditCaptures(root), "2.4.7").status).toBe("C");
  });
});
