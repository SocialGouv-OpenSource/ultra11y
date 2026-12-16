// #286 — A PAGE GIVEN TWICE IS ONE PAGE.
//
// Everything goes through the real `audit` command, on captures written to a temporary project.
// Two slightly different captures of one page used to double every occurrence, part of it on no page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { main } from "../src/cli.js";
import { duplicatesModel, reportMergedCaptures } from "../src/duplicates.js";
import { occurrencesByPage, pageResolver, pagesOf, samplePages } from "../src/pages.js";
import { type Snapshot, type SnapshotMeta, PAGES_DIR, writeSnapshot } from "../src/snapshot.js";
import { unwrapAudit } from "../src/standards/document.js";
import type { AuditResult, Finding } from "../src/types.js";

const HOME = "https://example.test/";
const CONTACT = "https://example.test/contact";
const defects = '<img src="a.png"><img src="b.png"><a href="/x"></a>';
const page = (token: string, over: { title?: string; body?: string } = {}): string =>
  `<html lang="fr"><head><title>${over.title ?? "Contact"}</title></head><body><main><h1>Contact</h1>${over.body ?? defects}<p>${token}</p></main></body></html>`;
const savedAs = (url: string, html: string): string => `<!DOCTYPE html>\n<!-- saved from url=(${String(url.length).padStart(4, "0")})${url} -->\n${html}`;
const dom = (id: string): string => `${PAGES_DIR}/${id}/dom.html`;

let dir: string;
let cwd: string;
beforeEach(() => {
  cwd = process.cwd();
  dir = realpathSync(mkdtempSync(join(tmpdir(), "u11y-dup-")));
  process.chdir(dir);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  process.chdir(cwd);
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const put = (file: string, content: string): void => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), content);
};
const snapshot = (id: string, url: string, meta: Partial<SnapshotMeta> = {}, over: Partial<Snapshot> = {}): void => {
  writeSnapshot(dir, { meta: { v: 1, id, name: id, url, ...meta }, dom: page(`token-${id}`), ...over });
};
const sample = (...pages: { id: string; url: string }[]): void =>
  put(".ultra11yrc.json", JSON.stringify({ sample: { pages: pages.map((p) => ({ name: p.id, ...p })) } }));
async function audit(...args: string[]): Promise<AuditResult> {
  expect(await main(["audit", ...args, "--out", "out"])).toBe(0);
  return unwrapAudit(JSON.parse(readFileSync(join(dir, "out/audit-latest.json"), "utf8"))) as AuditResult;
}
const images = (a: AuditResult): Finding[] => a.findings.filter((f) => f.ruleId === "img-alt-missing");
const asideOf = (a: AuditResult) => a.scope.duplicates?.setAside.map((d) => [d.file, d.kept, d.by, d.why]) ?? [];
const unprovenOf = (a: AuditResult) => a.scope.duplicates?.unproven.map((u) => [u.cause, ...u.files]) ?? [];

describe("one page identity gives one set of findings (#286)", () => {
  it("reads the snapshot, not the saved file of the same address beside it", async () => {
    snapshot("contact", CONTACT);
    put("saved/contact.html", savedAs(CONTACT, page("token-saved")));
    const a = await audit("saved");
    expect(images(a).map((f) => f.page)).toEqual(["contact", "contact"]);
    expect(asideOf(a)).toEqual([["saved/contact.html", dom("contact"), "url", "saved-file"]]);
    // The totals are the sum of the per-page occurrences: nothing is left on no page.
    const found = occurrencesByPage(a.findings, pageResolver(a));
    expect(found.orphans).toBe(0);
    expect(found.pages.reduce((n, p) => n + p.count, 0)).toBe(a.findings.length);
  });

  it("reads one of two snapshots of one URL, whose ids both name the page", async () => {
    sample({ id: "home", url: HOME });
    snapshot("home", HOME);
    snapshot("accueil", HOME);
    const a = await audit(".");
    expect(images(a).map((f) => f.page)).toEqual(["home", "home"]);
    expect(asideOf(a)).toEqual([[dom("accueil"), dom("home"), "url", "undeclared"]]);
    expect(a.scope.pagesAudited).toEqual(["home"]);
    expect(pagesOf(a).map((p) => p.id)).toEqual(["home"]);
    // Named as a duplicate, so not a gap of the collection as well.
    expect(a.scope.collection?.entries.map((e) => e.page)).toEqual(["home"]);
  });

  it("three pages supplied as six files count three pages", async () => {
    for (const id of ["a", "b", "c"]) {
      snapshot(id, `https://example.test/${id}`);
      put(`saved/${id}.html`, savedAs(`https://example.test/${id}`, page(`saved-${id}`)));
    }
    const a = await audit("saved");
    expect(images(a)).toHaveLength(6);
    expect(new Set(images(a).map((f) => f.page))).toEqual(new Set(["a", "b", "c"]));
  });

  it("knows the file a scan opened, the sample entry that declares it, and a copy of a capture", async () => {
    put("site/opened.html", page("source"));
    snapshot("opened", join(dir, "site/opened.html"));
    put("site/declared.html", page("other"));
    sample({ id: "entry", url: "site/declared.html" });
    snapshot("entry", "https://example.test/declared");
    snapshot("menu-open", CONTACT);
    put("site/copy.html", readFileSync(join(dir, dom("menu-open")), "utf8").replace("token-menu-open", "edited"));
    const a = await audit("site");
    expect(asideOf(a).sort()).toEqual([
      ["site/copy.html", dom("menu-open"), "page", "saved-file"],
      ["site/declared.html", dom("entry"), "sample", "saved-file"],
      ["site/opened.html", dom("opened"), "url", "saved-file"],
    ]);
  });

  it("prefers the more complete collection, then the more recent one", async () => {
    sample({ id: "home", url: HOME });
    snapshot("home", HOME, { capturedAt: "2026-02-01T00:00:00.000Z" });
    snapshot("accueil", HOME, { capturedAt: "2026-01-01T00:00:00.000Z" }, { axe: { violations: [], ran: true } });
    expect(asideOf(await audit("."))).toEqual([[dom("home"), dom("accueil"), "url", "less-complete"]]);
    snapshot("accueil", HOME, { capturedAt: "2026-01-01T00:00:00.000Z" });
    expect(asideOf(await audit("."))).toEqual([[dom("accueil"), dom("home"), "url", "older"]]);
    // A capture still loading holds more files, and not the page.
    snapshot("accueil", HOME, { loading: ["aria-busy main"] }, { axe: { violations: [], ran: true } });
    expect(asideOf(await audit("."))).toEqual([[dom("accueil"), dom("home"), "url", "less-complete"]]);
  });

  it("does not hand the judge what it set aside", async () => {
    snapshot("contact", CONTACT);
    put("saved/contact.html", savedAs(CONTACT, page("token-saved", { body: '<img src="c.png" alt="Plan">' })));
    const a = await audit("saved");
    expect(a.scope.duplicates?.setAside).toHaveLength(1);
    const harvested = JSON.stringify(buildAdjudicationWorklist(a));
    expect(harvested).toContain(dom("contact"));
    expect(harvested).not.toContain("saved/contact.html");
  });
});

describe("what is not proven to be one state is kept, and said (#286)", () => {
  it("a state a producer named by its own id stays evidence, and the page counts once", async () => {
    snapshot("contact", CONTACT);
    snapshot("contact-menu", CONTACT, {}, { dom: page("menu", { body: '<img src="menu.png">' }) });
    const a = await audit(".");
    expect(
      images(a)
        .map((f) => f.page)
        .sort(),
    ).toEqual(["contact", "contact", "contact-menu"]);
    expect(asideOf(a)).toEqual([]);
    expect(unprovenOf(a)).toEqual([["state", dom("contact-menu"), dom("contact")].sort((x, y) => (x === "state" ? -1 : y === "state" ? 1 : x < y ? -1 : 1))]);
    expect(samplePages(pagesOf(a)).map((p) => p.id)).toEqual(["contact"]);
    expect(pagesOf(a).find((p) => p.id === "contact-menu")).toMatchObject({ kind: "page-state", parent: "contact" });
  });

  it("keeps the saved file of a page whose only capture is a state of it, until something says they are one", async () => {
    put("saved.html", savedAs(CONTACT, page("saved")));
    snapshot("contact-menu", CONTACT, {}, { dom: page("menu", { body: '<img src="menu.png" alt="Plan">' }) });
    const a = await audit("saved.html");
    expect(images(a).map((f) => f.file)).toEqual(["saved.html", "saved.html"]);
    expect(asideOf(a)).toEqual([]);
    expect(unprovenOf(a)).toEqual([["state", dom("contact-menu"), "saved.html"]]);
    // The sample declares that very capture as the page: the two are one.
    sample({ id: "contact-menu", url: CONTACT });
    expect(asideOf(await audit("saved.html"))).toEqual([["saved.html", dom("contact-menu"), "url", "saved-file"]]);
    // So does the main capture of the address, beside the state or alone.
    rmSync(join(dir, ".ultra11yrc.json"));
    snapshot("contact", CONTACT);
    const both = await audit("saved.html");
    expect(asideOf(both)).toEqual([["saved.html", dom("contact"), "url", "saved-file"]]);
    expect(images(both).map((f) => f.page)).toEqual(["contact", "contact"]);
  });

  it("two viewports of one page are distinct evidence, without a doubt to report", async () => {
    sample({ id: "home", url: HOME });
    snapshot("home", HOME, { viewport: { width: 1280, height: 900 } });
    snapshot("accueil", HOME, { viewport: { width: 375, height: 800 } });
    const a = await audit(".");
    expect(a.scope.duplicates).toBeUndefined();
    expect(images(a)).toHaveLength(4);
    expect(samplePages(pagesOf(a)).map((p) => p.id)).toEqual(["home"]);
  });

  it("a window of another height is another layout too, and a height only one of them says proves nothing", async () => {
    sample({ id: "home", url: HOME });
    snapshot("home", HOME, { viewport: { width: 1280, height: 900 } }, { dom: page("clean", { body: '<img src="a.png" alt="Plan">' }) });
    snapshot("accueil", HOME, { viewport: { width: 1280, height: 500 } });
    const a = await audit(".");
    expect(a.scope.duplicates).toBeUndefined();
    expect(images(a).map((f) => f.page)).toEqual(["accueil", "accueil"]);

    snapshot("accueil", HOME);
    const unsaid = await audit(".");
    expect(asideOf(unsaid)).toEqual([]);
    expect(unprovenOf(unsaid)).toEqual([["state", dom("accueil"), dom("home")]]);

    snapshot("accueil", HOME, { viewport: { width: 1280, height: 900 } });
    expect(asideOf(await audit("."))).toEqual([[dom("accueil"), dom("home"), "url", "undeclared"]]);
  });

  it("keeps a journey state, a session, and two entries the sample declares at one URL", async () => {
    sample({ id: "home", url: HOME }, { id: "cart", url: CONTACT }, { id: "cart-full", url: CONTACT });
    snapshot("home", HOME, { auth: false });
    snapshot("accueil", HOME, { auth: true });
    snapshot("order-01-open", HOME, { journey: { name: "order", step: 1, action: "click", keyboard: false } });
    snapshot("cart", CONTACT);
    snapshot("cart-full", CONTACT);
    const a = await audit(".");
    expect(a.scope.duplicates).toBeUndefined();
    expect(a.scope.pagesAudited).toHaveLength(5);
    expect(pagesOf(a).map((p) => [p.id, p.kind])).toEqual(
      expect.arrayContaining([
        ["cart", undefined],
        ["cart-full", undefined],
        ["accueil", "page-state"],
      ]),
    );
  });

  it("never merges two addresses that hold the same content, even to the byte", async () => {
    const same = page("same");
    for (const id of ["a", "b"]) {
      // A producer that writes no provenance comment: the two DOM files are identical.
      put(`${PAGES_DIR}/${id}/meta.json`, JSON.stringify({ v: 1, id, name: id, url: `https://example.test/${id}` }));
      put(dom(id), same);
    }
    const a = await audit(".");
    expect(a.scope.pagesAudited).toEqual(["a", "b"]);
    expect(images(a)).toHaveLength(4);
    expect(a.scope.duplicates).toBeUndefined();
  });

  it("one snapshot named by two paths is read once", async () => {
    put(`${PAGES_DIR}/a/meta.json`, JSON.stringify({ v: 1, id: "a", name: "a", url: "https://example.test/a" }));
    put(dom("a"), page("a"));
    const a = await audit(PAGES_DIR, join(dir, dom("a")));
    expect(images(a)).toHaveLength(2);
    expect(unprovenOf(a)).toEqual([]);
  });

  it("a query string is another address", async () => {
    snapshot("contact", `${CONTACT}?step=1`);
    put("saved/contact.html", savedAs(`${CONTACT}?step=2`, page("saved")));
    expect((await audit("saved")).scope.duplicates).toBeUndefined();
  });

  it("a same title or canonical URL is told, never acted on", async () => {
    snapshot("contact", CONTACT);
    put("saved/titled.html", page("no address"));
    put("saved/canonical.html", page("x", { title: "Other" }).replace("</head>", `<link rel="canonical" href="${CONTACT}"></head>`));
    const a = await audit("saved");
    expect(asideOf(a)).toEqual([]);
    expect(unprovenOf(a)).toEqual([
      ["address", dom("contact"), "saved/titled.html"],
      ["address", dom("contact"), "saved/canonical.html"],
    ]);
    expect(images(a)).toHaveLength(6);
  });

  it("several files saved from one address may be several states", async () => {
    snapshot("contact", CONTACT);
    put("saved/contact.html", savedAs(CONTACT, page("one")));
    put("saved/contact-open.html", savedAs(CONTACT, page("two")));
    const a = await audit("saved");
    expect(asideOf(a)).toEqual([]);
    expect(unprovenOf(a)).toEqual([["state", dom("contact"), "saved/contact-open.html", "saved/contact.html"]]);
  });

  it("keeps the saved file when the snapshot was cut short or still loading", async () => {
    snapshot("contact", CONTACT, { loading: ["aria-busy main"] }, { dom: page("spinner", { body: "" }) });
    put("saved/contact.html", savedAs(CONTACT, page("whole")));
    const a = await audit("saved");
    expect(asideOf(a)).toEqual([]);
    expect(images(a)).toHaveLength(2);
    expect(unprovenOf(a)).toEqual([["state", dom("contact"), "saved/contact.html"]]);
  });
});

describe("nothing disappears silently (#286)", () => {
  it("names the inputs in the terminal, the report and the HTML, and `check` accepts it", async () => {
    snapshot("contact", CONTACT);
    put("saved/contact.html", savedAs(CONTACT, page("saved")));
    put("saved/unknown.html", page("no address"));
    await audit("saved");
    const printed = vi.mocked(console.log).mock.calls.flat().join("\n");
    expect(printed).toContain("Entrées en double");
    expect(printed).toContain("saved/contact.html");
    for (const lang of ["fr", "en"]) {
      expect(await main(["report", "--in", "out/audit-latest.json", "--out", `out-${lang}`, "--lang", lang, "--html"])).toBe(0);
      const files = readdirSync(`out-${lang}`).filter((f) => /\.(md|html)$/.test(f));
      const naming = files.filter((f) => readFileSync(join(`out-${lang}`, f), "utf8").includes("saved/contact.html"));
      expect(naming.some((f) => f.endsWith(".md"))).toBe(true);
      expect(naming.some((f) => f.endsWith(".html"))).toBe(true);
      const report = files.find((f) => /^rgaa-.*\.md$/.test(f))!;
      expect(await main(["check", "--report", `out-${lang}/${report}`])).toBe(0);
    }
  });

  it("names the identical files it skipped, as well as counting them", async () => {
    put("site/a.html", page("same"));
    put("site/b.html", page("same"));
    const a = await audit("site");
    expect(a.scope.dedup).toEqual({ canonicalFiles: 1, duplicateFiles: 1 });
    expect(asideOf(a)).toEqual([["site/b.html", "site/a.html", "content", "identical"]]);
  });

  it("reads everything under --dedup off", async () => {
    snapshot("contact", CONTACT);
    put("saved/contact.html", savedAs(CONTACT, page("saved")));
    const a = await audit("saved", "--dedup", "off");
    expect(a.scope.duplicates).toBeUndefined();
    expect(images(a)).toHaveLength(4);
  });

  it("a saved file alone is audited as it always was", async () => {
    put("saved/contact.html", savedAs(CONTACT, page("saved")));
    const a = await audit("saved/contact.html");
    expect(images(a)).toHaveLength(2);
    expect(a.scope.duplicates).toBeUndefined();
    expect(a.scope.dedup).toBeUndefined();
    expect(a.scope.files).toBe(1);
  });

  it("says so when two merged runs read one page twice", async () => {
    put("saved/contact.html", savedAs(CONTACT, page("saved")));
    const a = await audit("saved");
    snapshot("contact", CONTACT);
    reportMergedCaptures(a, ["saved/contact.html", dom("contact")]);
    expect(unprovenOf(a)).toEqual([["merged", dom("contact"), "saved/contact.html"]]);
    expect(duplicatesModel(a, "en")?.lines.join()).toContain("run `audit` again");
  });
});
