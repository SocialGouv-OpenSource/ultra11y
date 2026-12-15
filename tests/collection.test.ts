// #275 — THE PRESENCE OF A FILE NEVER PROVED THAT A COLLECTION SUCCEEDED.
//
// Nothing told a deleted capture, a DOM cut short, another state's screenshot, a probe that ran out
// of time or a dialog the journey never opened apart from a page with nothing wrong. Every case
// here is a snapshot on disk, read without a browser and without a model.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { buildCollection, collectionFor, collectionLines, collectionModel, recheckCollection, requiredEvidence } from "../src/collection.js";
import { JOURNEYS_DIR, writeJourneyRuns } from "../src/journey.js";
import { checkReport } from "../src/check.js";
import { conformityStatus } from "../src/conformity.js";
import { compositeDoc } from "../src/html-report.js";
import { jsonRates, renderPackReport, renderReport } from "../src/report.js";
import { summarize } from "../src/serve-history.js";
import { humanGrid } from "./validated-audit.js";
import { PAGES_DIR, type Snapshot, type SnapshotManifest, type SnapshotProbes, readSnapshot, writeSnapshot } from "../src/snapshot.js";
import type { AuditResult, CollectionEntry, JourneyRecord } from "../src/types.js";
import { unwrapAudit } from "../src/standards/document.js";
import { allCriteria, loadPack } from "../src/standards/index.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const OTHER_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const DOM = '<html lang="fr"><head><title>Contact</title></head><body><main><h1>Contact</h1><p>Bonjour</p></main></body></html>';
const ALL_SCS = ["1.4.4", "1.4.10", "1.4.12", "1.4.13", "2.1.2", "2.4.7", "2.4.11"];
const entries = ["html", "head", "title", "body", "main", "h1", "p"].map((tag, i) => ({ i, tag }));

const probes = (over: Partial<SnapshotProbes> = {}): SnapshotProbes => ({ v: 2, reflow: { horizontalScroll: false }, probed: ALL_SCS, ...over });

/** A capture holding everything `scan` records. */
const whole = (id = "contact", over: Partial<Snapshot> = {}, meta: Partial<Snapshot["meta"]> = {}): Snapshot => ({
  meta: {
    v: 1,
    id,
    name: id,
    url: `https://example.test/${id}`,
    viewport: { width: 1280, height: 900 },
    capturedAt: "2026-01-01T10:00:00.000Z",
    runner: "scan",
    doctype: "<!DOCTYPE html>",
    ...meta,
  },
  dom: DOM,
  styles: { v: 1, entries: entries.map((e) => ({ ...e, css: {} })) },
  boxes: { v: 1, entries: entries.map((e) => ({ ...e, x: 0, y: 0, w: 10, h: 10 })) },
  css: { v: 1, rules: [], unreadable: 0 },
  axtree: { role: "RootWebArea", name: "Contact", children: [] },
  media: {
    v: 1,
    items: [],
    flash: { frames: 45, durationMs: 1500, fps: 30, maxFlashesPerSecond: 0, flashingArea: 0, areaThreshold: 1, outcome: "none" },
  },
  probes: probes(),
  axe: { violations: [], ran: true },
  scripts: { v: 1, collected: "cdp", caps: {} },
  screenshotBase64: PNG,
  ...over,
});

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-collection-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const dir = (id = "contact") => join(root, PAGES_DIR, id);
const audit = (scope: Partial<AuditResult["scope"]> = {}) => ({ scope: { inputs: [], files: 0, ...scope } }) as unknown as AuditResult;
/** An audit carrying the diagnostic of what is on disk. */
const audited = (scope: Partial<AuditResult["scope"]> = {}): AuditResult => {
  const a = audit(scope);
  a.scope.collection = buildCollection(a, root);
  return a;
};
const entryOf = (a: AuditResult, page = "contact"): CollectionEntry => a.scope.collection!.entries.find((e) => e.page === page)!;
const codes = (e: CollectionEntry) => e.reasons.map((r) => (r.artefact ? `${r.code} ${r.artefact}` : r.code));
const ask = (a: AuditResult, test: string, over: { page?: string; state?: string; viewport?: number } = {}) =>
  collectionFor(a, { standard: "rgaa", test, page: "contact", ...over });

/** The journey `contact`: opened, then the form is sent, then its errors are waited for. */
const journey = (over: Partial<JourneyRecord> = {}): JourneyRecord => ({
  name: "form",
  file: `${JOURNEYS_DIR}/form.json`,
  keyboard: false,
  status: "done",
  steps: [
    { n: 0, action: "goto", label: "goto /contact", status: "done", page: "form-00-start" },
    { n: 1, action: "click", label: "click send", status: "done", page: "form-01-click" },
  ],
  ...over,
});
const state = (n: number, id: string, over: Partial<Snapshot> = {}) =>
  whole(id, over, {
    url: "https://example.test/contact",
    runner: "journey",
    journey: { name: "form", step: n, action: n ? "click" : "goto", keyboard: false },
  });

describe("a complete collection", () => {
  it("is complete, carries its identity, and its id is stable for the same capture only", () => {
    writeSnapshot(root, whole());
    const first = entryOf(audited());
    expect(first.reasons).toEqual([]);
    expect(first).toMatchObject({ status: "complete", state: "initial", viewport: { width: 1280, height: 900 }, capturedAt: "2026-01-01T10:00:00.000Z" });
    expect(first.evidence).toMatch(/^sha256:[0-9a-f]{64}$/);
    const manifest = JSON.parse(readFileSync(join(dir(), "manifest.json"), "utf8")) as SnapshotManifest;
    expect(Object.keys(manifest.artefacts)).toContain("screen.png");

    writeSnapshot(root, whole());
    expect(entryOf(audited()).evidence).toBe(first.evidence);
    writeSnapshot(root, whole("contact", {}, { capturedAt: "2026-01-02T10:00:00.000Z" }));
    expect(entryOf(audited()).evidence).not.toBe(first.evidence);
  });

  it("makes a test judgeable without saying it passed, and never covers an interaction", () => {
    writeSnapshot(root, whole("contact", { probes: probes({ reflow: { horizontalScroll: true } }) }));
    const a = audited();
    expect(ask(a, "10.11.1")).toMatchObject({ sufficient: true, missing: [], required: ["dom.html", "probe:1.4.10"] });
    expect(ask(a, "11.10.5")).toMatchObject({ sufficient: false, status: "complete", missing: ["interaction"] });
  });

  it("knows what each viewport was measured at", () => {
    writeSnapshot(root, whole());
    const a = audited();
    expect(ask(a, "10.11", { viewport: 320 }).sufficient).toBe(true);
    expect(ask(a, "10.12", { viewport: 1280 }).sufficient).toBe(true);
    // A desktop capture is no evidence of the mobile state.
    expect(ask(a, "10.12", { viewport: 320 })).toMatchObject({ sufficient: false, missing: ["probe:1.4.12"] });
    expect(ask(a, "9.1", { viewport: 320 })).toMatchObject({ sufficient: false, missing: ["dom.html"] });
  });
});

describe("what is missing, cut short, inconsistent or out of date is named", () => {
  it("a file deleted from the capture, and the whole capture deleted since the audit", () => {
    writeSnapshot(root, whole());
    writeSnapshot(root, whole("autre"));
    const before = audited();
    rmSync(join(dir(), "probes.json"));
    const a = audited();
    expect(codes(entryOf(a))).toEqual(["absent probes.json"]);
    expect(ask(a, "10.11")).toMatchObject({ sufficient: false, status: "partial", missing: ["probe:1.4.10"] });
    expect(ask(a, "9.1").sufficient).toBe(true); // the DOM is intact, and it is all 9.1 asks for

    rmSync(dir(), { recursive: true });
    before.scope.collection = recheckCollection(before, root);
    expect(entryOf(before)).toMatchObject({ status: "missing" });
    expect(ask(before, "9.1").sufficient).toBe(false);
    expect(entryOf(before, "autre").status).toBe("complete");
  });

  it("a screenshot that belongs to another state, and says whose it is", () => {
    writeSnapshot(root, whole("contact", { screenshotBase64: PNG }));
    writeSnapshot(root, whole("autre", { screenshotBase64: OTHER_PNG }));
    cpSync(join(dir("autre"), "screen.png"), join(dir(), "screen.png"));
    const a = audited();
    expect(entryOf(a).reasons).toEqual([{ code: "mismatch", artefact: "screen.png", detail: "collected for autre" }]);
    expect(ask(a, "4.8")).toMatchObject({ sufficient: false, missing: ["screen.png"] });
  });

  it("a DOM cut short, an empty one, and one taken from another page", () => {
    writeSnapshot(root, whole("contact", { dom: DOM.slice(0, 90) }));
    writeSnapshot(root, whole("vide", { dom: "<html><head><title>x</title></head><body><script>var a = 1;</script></body></html>" }));
    writeSnapshot(root, whole("autre"));
    writeSnapshot(root, whole("copie"));
    cpSync(join(dir("autre"), "dom.html"), join(dir("copie"), "dom.html"));
    const a = audited();
    expect(codes(entryOf(a))).toContain("truncated dom.html");
    expect(codes(entryOf(a, "vide"))).toContain("empty dom.html");
    expect(entryOf(a, "copie").status).toBe("error");
    expect(codes(entryOf(a, "copie"))).toContain("mismatch dom.html");
    for (const page of ["contact", "vide", "copie"]) expect(ask(a, "8.3", { page }).sufficient, page).toBe(false);
  });

  it("digests measured on another DOM, unreadable JSON and a half-written image", () => {
    writeSnapshot(root, whole("contact", { styles: { v: 1, entries: [{ i: 0, tag: "svg", css: {} }] } }));
    writeFileSync(join(dir(), "axe.json"), "{ nope");
    const png = readFileSync(join(dir(), "screen.png"));
    writeFileSync(join(dir(), "screen.png"), png.subarray(0, 40));
    const e = entryOf(audited());
    expect(codes(e)).toEqual(expect.arrayContaining(["mismatch styles.json", "corrupt axe.json", "truncated screen.png"]));
    expect(e.present).not.toContain("axe.json");
  });

  it("an older format reads as incomplete, without crashing", () => {
    mkdirSync(dir(), { recursive: true });
    writeFileSync(join(dir(), "meta.json"), JSON.stringify({ v: 1, id: "contact", name: "Contact", url: "https://example.test/contact" }));
    writeFileSync(join(dir(), "dom.html"), DOM);
    mkdirSync(dir("casse"), { recursive: true });
    writeFileSync(join(dir("casse"), "meta.json"), "{");
    const a = audited();
    expect(entryOf(a).status).toBe("partial");
    expect(codes(entryOf(a))).toEqual(expect.arrayContaining(["no-manifest", "not-collected probes.json"]));
    expect(ask(a, "8.3").sufficient).toBe(false);
    expect(entryOf(a, "casse").status).toBe("error");
    // And a walk recorded under the previous probe contract is not credited.
    writeSnapshot(root, whole("contact", { probes: probes({ v: 1 }) }));
    expect(codes(entryOf(audited()))).toContain("legacy-format probe:2.4.7");
  });

  it("a probe that ran out of time, one that was skipped, and one measured at the wrong width", () => {
    const skipped = [
      { sc: "2.4.7", why: "the probe budget of 20000ms ran out after 3 of the 40 focusable elements" },
      { sc: "1.4.12", why: "the page object cannot inject a stylesheet" },
    ];
    writeSnapshot(
      root,
      whole("contact", {
        probes: probes({ probed: ["1.4.4", "1.4.10", "1.4.13", "2.1.2", "2.4.11"], skipped, reflow: { horizontalScroll: false, width: 400 } }),
      }),
    );
    const a = audited();
    expect(codes(entryOf(a))).toEqual(["mismatch probe:1.4.10", "timeout probe:2.4.7", "probe-skipped probe:1.4.12"]);
    for (const t of ["10.7", "10.11", "10.12"]) expect(ask(a, t).sufficient, t).toBe(false);
    expect(ask(a, "10.7").reasons[0]!.detail).toContain("ran out after 3 of the 40");
  });

  it("a pass limited to some probes leaves the others open, and only those", () => {
    writeSnapshot(root, whole("contact", { probes: probes({ probed: ALL_SCS.filter((sc) => sc !== "1.4.12" && sc !== "2.4.7") }) }));
    const a = audited();
    expect(codes(entryOf(a))).toEqual(["not-collected probe:1.4.12", "not-collected probe:2.4.7"]);
    expect(ask(a, "10.11").sufficient).toBe(true);
    expect(ask(a, "10.12").sufficient).toBe(false);
  });

  it("a failure the browser measured is evidence even when its walk was cut short", () => {
    const hit = { selector: "a", html: "<a>", detail: "no visible focus" };
    writeSnapshot(root, whole("contact", { probes: probes({ probed: [], focusVisible: [hit], skipped: [{ sc: "2.4.7", why: "budget of 1ms" }] }) }));
    const a = audited();
    expect(entryOf(a).present).toContain("probe:2.4.7");
    expect(ask(a, "10.7").sufficient).toBe(false);
  });

  it("a page still loading, and third-party content behind its consent placeholder", () => {
    writeSnapshot(root, whole("contact", {}, { loading: ['text "Chargement" p'] }));
    writeSnapshot(root, whole("video", {}, { consent: "none", consentMarkers: ["placeholder dsfr div.fr-consent-placeholder", "banner dsfr div"] }));
    const a = audited();
    expect(codes(entryOf(a))).toEqual(["loading"]);
    expect(ask(a, "8.3").sufficient).toBe(false);
    expect(codes(entryOf(a, "video"))).toEqual(["consent media.json"]);
    expect(ask(a, "4.1", { page: "video" }).sufficient).toBe(false);
    expect(ask(a, "8.3", { page: "video" }).sufficient).toBe(true);
  });
});

describe("an earlier run never passes for this one", () => {
  it("a new capture leaves nothing of the previous one behind", () => {
    writeSnapshot(root, whole());
    writeSnapshot(root, { meta: whole().meta, dom: DOM });
    for (const f of ["probes.json", "axe.json", "screen.png", "sr.json"]) expect(existsSync(join(dir(), f)), f).toBe(false);
    expect(readSnapshot(dir())?.probes).toBeUndefined();
  });

  it("a file another producer left beside the capture is stale", () => {
    const { probes: _, ...rest } = whole();
    writeSnapshot(root, rest);
    writeFileSync(join(dir(), "probes.json"), JSON.stringify(probes()));
    const a = audited();
    expect(codes(entryOf(a))).toEqual(["stale probes.json"]);
    expect(ask(a, "10.11").sufficient).toBe(false);
  });

  it("a page the last scan was refused, and one this audit never read", () => {
    writeSnapshot(root, whole());
    writeSnapshot(root, whole("autre"));
    const refused = { id: "contact", name: "Contact", requested: "/contact", landed: "/login", reason: "redirect" as const };
    const a = audited({ redirected: [refused], pagesAudited: ["contact"] });
    expect(entryOf(a).reasons).toEqual([{ code: "stale", detail: "the last scan did not reach this page: redirected to /login" }]);
    expect(codes(entryOf(a, "autre"))).toEqual(["not-read"]);
  });

  it("a capture collected again after the audit no longer supports it", () => {
    writeSnapshot(root, whole());
    const a = audited();
    writeSnapshot(root, whole("contact", {}, { capturedAt: "2026-02-01T10:00:00.000Z" }));
    a.scope.collection = recheckCollection(a, root);
    expect(codes(entryOf(a))).toEqual(["changed"]);
    expect(ask(a, "8.3").sufficient).toBe(false);
  });
});

describe("the declared scope: sample pages and journey states", () => {
  it("lists a declared page nobody captured", () => {
    writeFileSync(join(root, ".ultra11yrc.json"), JSON.stringify({ sample: { pages: [{ id: "aide", name: "Aide", url: "https://example.test/aide" }] } }));
    const a = audited();
    expect(a.scope.collection).toMatchObject({ status: "missing", entries: [{ page: "aide", status: "missing", reasons: [{ code: "not-collected" }] }] });
    expect(ask(a, "8.3", { page: "aide" }).sufficient).toBe(false);
  });

  it("is absent when nothing declares a page", () => {
    expect(buildCollection(audit(), root)).toBeUndefined();
  });

  it("covers the interaction tests once every declared state was reached", () => {
    writeSnapshot(root, whole());
    writeSnapshot(root, state(0, "form-00-start"));
    writeSnapshot(root, state(1, "form-01-click"));
    const a = audited({ journeys: { manifest: "", journeys: [journey()] } });
    expect(entryOf(a, "form-01-click")).toMatchObject({ state: "form#1", parent: "contact", interacted: true });
    for (const t of ["4.12", "7.4", "7.5", "11.10", "11.11"]) expect(ask(a, t).sufficient, t).toBe(true);
    expect(ask(a, "11.10", { state: "form#1" }).sufficient).toBe(true);
    expect(ask(a, "11.10", { state: "form#0" }).sufficient).toBe(false); // the form as it opened
    expect(ask(a, "11.10", { state: "form#7" }).sufficient).toBe(false); // nobody declared it
  });

  it("reports a state that was never reached, with the reason, and keeps its tests open", () => {
    writeSnapshot(root, whole());
    writeSnapshot(root, state(0, "form-00-start"));
    writeSnapshot(root, state(1, "form-01-click"));
    const steps = [
      ...journey().steps,
      { n: 2, action: "waitFor", label: "waitFor dialog", status: "failed" as const, reason: "timed out: dialog not visible within 5000 ms" },
      { n: 3, action: "click", label: "click close", status: "not-run" as const },
    ];
    const a = audited({ journeys: { manifest: "", journeys: [journey({ status: "failed", reason: "step 2: timed out", steps })] } });
    expect(a.scope.collection!.entries.filter((e) => e.status === "missing")).toMatchObject([
      { page: "form-02", state: "form#2", parent: "contact", reasons: [{ code: "timeout", detail: "timed out: dialog not visible within 5000 ms" }] },
      { page: "form-03", state: "form#3", reasons: [{ code: "not-reached" }] },
    ]);
    expect(ask(a, "4.12")).toMatchObject({ sufficient: false, missing: ["interaction"] });
    expect(ask(a, "4.12", { state: "form#2" })).toMatchObject({ sufficient: false, status: "missing" });
    expect(ask(a, "10.11").sufficient).toBe(true); // reflow asks nothing of that dialog
  });

  it("keeps apart a state the last replay did not record, and one filed under another step", () => {
    writeSnapshot(root, state(0, "form-00-start"));
    writeSnapshot(root, state(4, "form-04-click"));
    writeSnapshot(root, state(3, "form-01-click"));
    const a = audited({ journeys: { manifest: "", journeys: [journey()] } });
    expect(codes(entryOf(a, "form-04-click"))).toEqual(["stale"]);
    expect(entryOf(a, "form-01-click").status).toBe("error");
  });
});

describe("collectionFor fails closed", () => {
  it("without a diagnostic, for an unknown test, for an unknown page", () => {
    expect(ask(audit(), "8.3")).toMatchObject({ sufficient: false, status: "missing" });
    writeSnapshot(root, whole());
    const a = audited();
    expect(ask(a, "99.1").sufficient).toBe(false);
    expect(ask(a, "8.3.9").sufficient).toBe(false);
    expect(ask(a, "8.3", { page: "nulle-part" }).sufficient).toBe(false);
    expect(collectionFor(a, { standard: "wcag", test: "1.4.10", page: "contact" }).sufficient).toBe(true);
  });

  it("asks every behavioural blind spot for more than the DOM", () => {
    for (const t of ["4.8", "4.12", "4.13", "7.4", "7.5", "10.7", "10.11", "10.12", "11.10", "11.11"])
      expect(requiredEvidence("rgaa", t)!.length, t).toBeGreaterThan(1);
    for (const c of allCriteria(loadPack("rgaa"))) expect(requiredEvidence("rgaa", c.id)?.[0], c.id).toBe("dom.html");
  });
});

describe("a validated rate and the evidence it rests on (#245)", () => {
  /** A complete human grid whose two sample pages, and one state of `contact`, are on disk. */
  const validatedOnDisk = (over: Partial<Snapshot> = {}, meta: Partial<Snapshot["meta"]> = {}): AuditResult => {
    writeSnapshot(root, whole("accueil"));
    writeSnapshot(root, whole("contact", over, meta));
    writeSnapshot(root, state(1, "form-01"));
    const a = humanGrid([{ id: "accueil", nc: ["1.1"] }, { id: "contact" }, { id: "form-01", stateOf: "contact" }]);
    for (const p of [...a.scope.pages!, ...a.scope.sample!.pages]) p.url = p.url.replace("exemple.fr", "example.test");
    a.scope.collection = buildCollection(a, root);
    return a;
  };
  const rechecked = (a: AuditResult): AuditResult => ({ ...a, scope: { ...a.scope, collection: recheckCollection(a, root) } });
  const stale = { status: "unavailable", validation: "not-validated", reason: "stale-evidence", humanDecided: 106, open: 0, pendingPages: ["contact"] };

  it("keeps the rate over an intact collection, and over one that was merely incomplete", () => {
    expect(conformityStatus(rechecked(validatedOnDisk()), "rgaa").status).toBe("available");
    const skipped = [{ sc: "1.4.12", why: "the page object cannot inject a stylesheet" }];
    const partial = validatedOnDisk({
      screenshotBase64: undefined,
      probes: probes({ probed: ALL_SCS.filter((sc) => sc !== "1.4.12"), skipped, reflow: { horizontalScroll: false, width: 400 } }),
    });
    expect(codes(entryOf(partial))).toEqual(expect.arrayContaining(["not-collected screen.png", "probe-skipped probe:1.4.12", "mismatch probe:1.4.10"]));
    expect(conformityStatus(rechecked(partial), "rgaa").status).toBe("available");
    for (const id of ["accueil", "contact"]) rmSync(join(dir(id), "manifest.json"));
    partial.scope.collection = buildCollection(partial, root);
    expect(codes(entryOf(partial))).toContain("no-manifest");
    expect(conformityStatus(rechecked(partial), "rgaa").status).toBe("available");
    // An audit written before the diagnostic existed says nothing about its evidence.
    delete partial.scope.collection;
    expect(conformityStatus(partial, "rgaa").status).toBe("available");
  });

  it.each<[string, () => void]>([
    ["edited", () => writeFileSync(join(dir(), "dom.html"), DOM.replace("Bonjour", "Bonsoir"))],
    ["deleted", () => rmSync(dir(), { recursive: true })],
    ["an artefact deleted", () => rmSync(join(dir(), "screen.png"))],
    ["another page's file", () => cpSync(join(dir("accueil"), "dom.html"), join(dir(), "dom.html"))],
    ["collected again", () => writeSnapshot(root, whole("contact", {}, { capturedAt: "2026-02-01T10:00:00.000Z" }))],
    ["a state of the page edited", () => writeFileSync(join(dir("form-01"), "dom.html"), DOM.replace("Bonjour", "Bonsoir"))],
  ])("has no rate once the evidence of a page is %s, in JSON, text and history", (_what, change) => {
    const before = validatedOnDisk();
    change();
    const a = rechecked(before);
    expect(conformityStatus(a, "rgaa")).toMatchObject(stale);
    expect(jsonRates(a, "rgaa")).toMatchObject({ conformanceRatePct: null, conformity: stale });
    const summary = summarize({ id: "x", file: "x", rel: "x", dir: "x", mtimeMs: 0, result: a }, "rgaa", "fr");
    expect(summary).toMatchObject({ conformity: stale });
    expect(summary.average).toBeUndefined();
    for (const [lang, words] of [
      ["fr", "preuves modifiées, remplacées ou supprimées depuis l'audit sur 1 page(s)"],
      ["en", "evidence edited, replaced or removed since the audit on 1 page(s)"],
    ] as const) {
      const md = renderPackReport(a, loadPack("rgaa"), lang);
      expect(md).toContain(words);
      expect(md).toContain(lang === "fr" ? "Recapturer les pages" : "Capture again the pages");
      expect(checkReport(md, "rgaa", lang, { audit: a }).issues).toEqual([]);
    }
    // A report published before the change claims a rate the audit no longer supports.
    const published = renderPackReport(before, loadPack("rgaa"), "fr");
    expect(checkReport(published, "rgaa", "fr", { audit: before }).issues).toEqual([]);
    expect(checkReport(published, "rgaa", "fr", { audit: a }).issues.join("\n")).toContain("sans validation humaine complète");
  });

  it("does not let a route outside the sample block it", () => {
    const a = validatedOnDisk();
    a.scope.collection!.entries.push({ ...entryOf(a), page: "archives", reasons: [{ code: "stale", artefact: "dom.html" }] });
    expect(conformityStatus(a, "rgaa").status).toBe("available");
  });

  it("the command line reads the disk: `report`, `pages` and `check` agree after an edit", async () => {
    const a = validatedOnDisk();
    // The auditor says what they observed beyond the captures: their verdicts stand (#242), so what
    // the edit takes away is the rate and nothing else.
    const observed = { complementaryEvidence: "Operated by hand, with a screen reader, on the day of the audit." };
    for (const c of a.packAdjudication!.criteria) for (const r of [c, ...Object.values(c.pages ?? {})]) Object.assign(r, observed);
    const cwd = process.cwd();
    process.chdir(root);
    try {
      writeFileSync("audit.json", JSON.stringify(a));
      const run = async (...argv: string[]) => {
        const out: string[] = [];
        const log = vi.spyOn(console, "log").mockImplementation((s = "") => void out.push(String(s)));
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const code = await main([...argv, "--in", "audit.json", "--standard", "rgaa", "--json"]);
        log.mockRestore();
        error.mockRestore();
        return { code, json: JSON.parse(out.join("\n")) };
      };
      const first = (await run("report", "--out", "before")).json;
      expect(first.conformity.status).toBe("available");
      expect((await run("check", "--report", first.path)).code).toBe(0);
      writeFileSync(join(PAGES_DIR, "contact", "dom.html"), DOM.replace("Bonjour", "Bonsoir"));
      const second = (await run("report", "--out", "after")).json;
      expect(second).toMatchObject({ conformanceRatePct: null, conformity: stale });
      expect((await run("pages")).json).toMatchObject({ conformity: stale, averageRate: { pct: null } });
      expect((await run("check", "--report", second.path)).code).toBe(0);
      expect((await run("check", "--report", first.path)).code).toBe(1);
    } finally {
      process.chdir(cwd);
    }
  });
});

describe("the diagnostic reaches the audit, the fold, check and the report", () => {
  let cwd: string;
  beforeEach(() => {
    cwd = process.cwd();
    process.chdir(root);
  });
  afterEach(() => process.chdir(cwd));

  const run = async (argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((s = "") => void out.push(String(s)));
    const error = vi.spyOn(console, "error").mockImplementation((s = "") => void err.push(String(s)));
    const code = await main(argv);
    log.mockRestore();
    error.mockRestore();
    return { code, out: out.join("\n"), err: err.join("\n") };
  };

  it("end to end, with one wording, no changed verdict and a proven NC kept", async () => {
    // A non-conformity on `contact`, beside a page whose DOM was cut short and a journey that failed.
    const dom = DOM.replace("<p>Bonjour</p>", '<img src="a.png">');
    const bad = whole("contact", { dom, styles: undefined, boxes: undefined });
    writeSnapshot(root, bad);
    writeSnapshot(root, whole("coupe", { dom: DOM.slice(0, 90) }));
    writeJourneyRuns(root, [
      journey({ status: "failed", reason: "start failed", steps: [{ n: 0, action: "goto", label: "goto /contact", status: "failed", reason: "HTTP 500" }] }),
    ]);

    await run(["audit", PAGES_DIR, "--standard", "rgaa", "--out", "audits", "--lang", "en"]);
    const file = join("audits", "audit-latest.json");
    const read = () => unwrapAudit(JSON.parse(readFileSync(file, "utf8"))) as AuditResult;
    const core = read();
    const diag = core.scope.collection!;
    expect(diag.status).toBe("partial");
    expect(diag.entries.map((e) => [e.page, e.status])).toEqual([
      ["contact", "partial"],
      ["coupe", "partial"],
      ["form-00", "missing"],
    ]);
    const nc = (a: AuditResult) => a.criteria.filter((c) => c.status === "NC").map((c) => c.id);
    expect(nc(core)).toContain("1.1.1");

    // check: the same object in JSON, the same sentence in text, and no gate of its own.
    const json = await run(["check", "--in", file, "--require-rendered", "--standard", "rgaa", "--json"]);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out).collection).toEqual(diag);
    const line = collectionLines(diag, "en")[0]!;
    expect((await run(["check", "--in", file, "--require-rendered", "--standard", "rgaa", "--lang", "en"])).out).toContain(line);

    // the fold: a capture deleted between the audit and the fold is noticed there.
    rmSync(dir(), { recursive: true });
    const adj = {
      kind: "adjudication",
      standard: "rgaa",
      items: [
        { criteriaId: "8.6", verdict: "manual", reason: "undecidable", justification: "The title cannot be judged from what was captured.", evidence: [] },
      ],
    };
    writeFileSync("adj.json", JSON.stringify(adj));
    const fold = await run(["verify", "--apply", "adj.json", "--in", file, "--out", "audits", "--standard", "rgaa", "--json"]);
    const folded = JSON.parse(fold.out).collection;
    expect(folded.entries[0]).toMatchObject({ page: "contact", status: "missing" });
    const after = read();
    expect(after.scope.collection).toEqual(folded);
    expect(nc(after)).toEqual(nc(core));
    // A failed collection makes nothing not applicable.
    expect(after.criteria.filter((c) => c.status === "NA")).toEqual([]);

    // the report: Markdown and HTML, both languages, from one model.
    for (const lang of ["en", "fr"] as const) {
      const said = collectionLines(after.scope.collection!, lang)[0]!;
      const model = collectionModel(after, "wcag", lang)!;
      const md = renderReport(after, lang);
      expect(md.split(said).length - 1).toBe(2); // the report's header, and the annex
      expect(md).toContain(`## ${model.title}`);
      const html = JSON.stringify(compositeDoc(after, { lang }).blocks);
      expect(html).toContain('"id":"collection"');
      for (const row of model.rows) expect(html).toContain(row[0]!);
    }
  });
});
