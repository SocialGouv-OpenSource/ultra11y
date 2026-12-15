// RGAA 9.2 COUNTS STRUCTURE TAGS, 12.6 ASKS WHAT REACHES OR SKIPS A ZONE (#250).
//
// One rule counted <main> and role="main" together and fed both criteria, so an ARIA wrapper
// around the only <main> read as a second one on 9.2, two redundant search landmarks raised
// nothing, and the judge of 12.6 got a list of roles where the test asks for any one of five
// mechanisms. Synthetic pages throughout; the expected verdicts come from the official tests
// 9.2.1 and 12.6.1.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { SUBJECTS } from "../src/adjudicate-subjects.js";
import { runAudit } from "../src/audit.js";
import { parseHtml } from "../src/parse/html.js";
import { renderPackReport } from "../src/report.js";
import { runRules } from "../src/rules/registry.js";
import { PAGES_DIR, SNAPSHOT_VERSION, writeSnapshot } from "../src/snapshot.js";
import { derivePackResults, loadPack } from "../src/standards/index.js";
import type { StyleEntry } from "../src/types.js";
import { page } from "./rules/helpers.js";

const STRUCTURE = /main|landmark/;

/** Audit a page as a browser would have captured it: every element displayed, except those whose
 *  `data-css` says otherwise (the computed value of a stylesheet the markup does not show). */
function capture(html: string, doctype = "<!DOCTYPE html>") {
  const root = mkdtempSync(join(tmpdir(), "u11y-250-"));
  const dom = html.replace(/^<!doctype html>/i, "");
  const entries: StyleEntry[] = parseHtml(dom, "dom.html").elements.map((el, i) => ({
    i,
    tag: el.tag,
    css: { display: el.attribs["data-css"] ?? ("hidden" in el.attribs ? "none" : "block"), visibility: "visible" },
  }));
  writeSnapshot(root, {
    meta: { v: SNAPSHOT_VERSION, id: "p", name: "P", url: "https://example.test/", doctype },
    dom,
    styles: { v: 1, entries },
  } as Parameters<typeof writeSnapshot>[1]);
  return runAudit({ inputs: [join(root, PAGES_DIR)] });
}
const row = (audit: ReturnType<typeof runAudit>, id: string) => derivePackResults(audit, "rgaa").find((r) => r.id === id)!;
const raised = (audit: ReturnType<typeof runAudit>) => audit.findings.filter((f) => STRUCTURE.test(f.ruleId)).map((f) => f.ruleId);
const inSource = (body: string) => runRules(parseHtml(page(body), "p.html")).filter((f) => STRUCTURE.test(f.ruleId));
const notes = (subject: string, body: string) => SUBJECTS[subject]!([parseHtml(page(body), "p.html")]).map((x) => x.ev.note ?? "");

const NAV = `<header><nav aria-label="Main"><a href="/a">A</a></nav></header>`;
const FIELD = `<label for="q">Find</label><input id="q" type="search"><button>Go</button>`;
const WRAPPED = `${NAV}<div role="search"><form role="search">${FIELD}</form></div><div role="main"><main><h1>T</h1><p>Text</p></main></div><footer>F</footer>`;

describe("9.2.1 — one single visible <main> TAG", () => {
  it("two <main> shown at once are a proven 9.2 failure, charged once and not on 12.6", () => {
    const audit = capture(page(`${NAV}<main>One</main><main>Two</main>`));
    expect(raised(audit)).toEqual(["rendered-multiple-main"]);
    expect(row(audit, "9.2").status).toBe("NC");
    const zones = row(audit, "12.6");
    expect(zones.status).toBe("manual");
    expect([...zones.findings, ...(zones.candidateFindings ?? [])]).toEqual([]);
  });

  it('a role="main" wrapper around the only <main> is no second one', () => {
    const audit = capture(page(WRAPPED));
    expect(row(audit, "9.2").status).toBe("manual");
    expect(row(audit, "9.2").findings).toEqual([]);
    expect(row(audit, "9.2").candidateFindings ?? []).toEqual([]);
  });

  it("the other <main> may be hidden, by the attribute or by the stylesheet", () => {
    expect(raised(capture(page(`${NAV}<main>One</main><main hidden>Two</main>`)))).toEqual([]);
    expect(raised(capture(page(`${NAV}<main>One</main><main data-css="none">Two</main>`)))).toEqual([]);
    expect(raised(capture(page(`${NAV}<main>One</main><div data-css="none"><main>Two</main></div>`)))).toEqual([]);
    expect(inSource(`<main>One</main><main hidden>Two</main>`)).toEqual([]);
  });

  it("a source file, or a doctype 9.2 does not apply to, leaves the same fact to the judge", () => {
    const xhtml = '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">';
    const old = capture(page(`${NAV}<main>One</main><main>Two</main>`), xhtml);
    expect(raised(old)).toEqual(["multiple-main-landmark"]);
    expect(row(old, "9.2").status).toBe("manual");
    expect(row(old, "9.2").candidateFindings).toHaveLength(1);
    expect(inSource("<main>One</main><main>Two</main>").map((f) => f.ruleId)).toEqual(["multiple-main-landmark"]);
  });

  it("the judge of 9.2 is shown the tags, and the roles for what they are", () => {
    const found = notes("structureTags", WRAPPED).join("\n");
    expect(found).toMatch(/<main> tag, at page level/);
    expect(found).toMatch(/<div role="main"> — an ARIA role, not a <main> tag/);
    expect(found).toMatch(/<header> 1, <nav> 1, <main> 1, <footer> 1; <main> tags not hidden: 1; doctype: <!doctype html>/);
    expect(found).not.toMatch(/search/);
  });
});

describe("12.6.1 — redundant landmarks are shown, never an NC by themselves", () => {
  it("names the role and both elements of a zone exposed twice, main and search alike", () => {
    const audit = capture(page(WRAPPED));
    const zones = row(audit, "12.6");
    expect(zones.status).toBe("manual");
    expect(zones.findings.map((f) => [f.ruleId, f.advisory, f.msg?.params?.role])).toEqual([
      ["landmark-redundant", true, "search"],
      ["landmark-redundant", true, "main"],
    ]);
    expect(renderPackReport(audit, loadPack("rgaa"), "en")).toContain('The same zone is exposed twice with the role "search": div wraps form');
  });

  it("two search zones with nothing to tell them apart are reported, two named ones are not", () => {
    const search = (name: string) => `<form role="search"${name}><input type="search" aria-label="q"></form>`;
    const found = inSource(`<main>x</main>${search("")}<search><input type="search" aria-label="q"></search>`);
    expect(found.map((f) => [f.ruleId, f.msg?.id])).toEqual([["landmark-redundant", "landmark-redundant.repeated"]]);
    expect(inSource(`<main>x</main>${search(' aria-label="The site"')}${search(' aria-label="This list"')}`)).toEqual([]);
  });

  it("a search closed in this state is not a second one; opened, it is", () => {
    const at = (css: string) =>
      page(
        `<main>x</main><form role="search"><input type="search" aria-label="q"></form><div role="search" data-css="${css}">Find<input type="search" aria-label="q"></div>`,
      );
    expect(raised(capture(at("none")))).toEqual([]);
    expect(raised(capture(at("block")))).toEqual(["landmark-redundant"]);
  });

  it("several navigations are legitimate: named, hidden or wrapped ones raise nothing", () => {
    const nav = (attrs: string) => `<nav${attrs}><a href="/a">A</a></nav>`;
    expect(inSource(`<main>x</main>${nav(' aria-label="Main"')}${nav(' title="Secondary"')}`)).toEqual([]);
    expect(inSource(`<main>x</main>${nav("")}${nav(" hidden")}`)).toEqual([]);
    expect(inSource(`<main>x</main><div role="navigation">${nav("")}</div>`)).toEqual([]);
  });

  it("an unnamed navigation is reported for itself, and says nothing of the search", () => {
    const found = inSource(`<main>x</main><nav aria-label="Main"><a href="/a">A</a></nav><nav><a href="/b">B</a></nav><form role="search">${FIELD}</form>`);
    expect(found.map((f) => [f.ruleId, f.selectorHint])).toEqual([["nav-landmark-unnamed", "nav"]]);
  });
});

describe("12.6.1 — the judge is shown each zone with the five mechanisms", () => {
  const zones = (body: string) => notes("contentZones", body);

  it("a search with no landmark is a zone all the same, and says when nothing reaches it", () => {
    const found = zones(`<header><div id="search"><form action="/s">${FIELD}</form></div></header><main>x</main>`);
    const search = found.find((n) => n.startsWith("search zone"))!;
    expect(search).toMatch(/^search zone with no landmark: <div>/);
    expect(search).toMatch(/12\.6\.1: NONE of the five found/);
    expect(found.join("\n")).toMatch(/zones of the page: banner 1, navigation 0, main 1, contentinfo 0, search 1/);
  });

  it("a heading, a hide button, a skip link or a quick access link each count", () => {
    const search = (before: string, inside = "") =>
      zones(`${before}<form id="find" action="/s">${inside}${FIELD}</form><main id="content">x</main>`).find((n) => n.startsWith("search zone"))!;
    expect(search("", "<h2>Search the site</h2>")).toMatch(/12\.6\.1: heading "Search the site"/);
    expect(search('<button aria-expanded="true" aria-controls="find">Search</button>')).toMatch(
      /button just before it "Search" \(aria-controls points to the zone\)/,
    );
    expect(search('<a href="#content">Skip the search</a>')).toMatch(/skip link just before it "Skip the search"/);
    expect(search('<a href="#find">Go to search</a><p>Between</p>')).toMatch(/12\.6\.1: in-page link to it "Go to search"/);
    // Not directly before, and not towards the zone: neither mechanism.
    expect(search('<button>Menu</button><p>Between</p><a href="#nowhere">x</a><p>Again</p>')).toMatch(/NONE of the five found/);
  });

  it("the button that sends the form above, or that belongs to another zone, hides nothing here", () => {
    const main = (before: string) => zones(`${before}<main>x</main>`).find((n) => n.startsWith("main zone"))!;
    expect(main(`<form action="/s">${FIELD}</form>`)).toMatch(/12\.6\.1: landmark "main"$/);
    expect(main('<header><button type="button">Menu</button></header>')).toMatch(/12\.6\.1: landmark "main"$/);
  });

  it("counts a wrapped zone once, names its twin, and lists the one this state hides", () => {
    const found = zones(`${WRAPPED}<div role="search" hidden><input type="search" aria-label="q"></div>`);
    expect(found.join("\n")).toMatch(/main 1, contentinfo 1, search 1 \(\+1 hidden\)/);
    expect(found.find((n) => n.startsWith("search zone: <form>"))).toMatch(/also exposed by div \(redundant, not a failure\)/);
    expect(found.some((n) => /^search zone: <div>.*hidden in this state/.test(n))).toBe(true);
  });

  it("each criterion gets its own inventory in the worklist", () => {
    const items = buildAdjudicationWorklist(capture(page(WRAPPED)), { standard: "rgaa" });
    const evidence = (id: string) => items.find((i) => i.criteriaId === id)!.evidence.map((e) => e.note ?? "");
    expect(evidence("9.2").some((n) => n.startsWith("structure tags of the page"))).toBe(true);
    expect(evidence("12.6").some((n) => n.startsWith("zones of the page"))).toBe(true);
    expect(evidence("12.6").some((n) => /visible in this state/.test(n))).toBe(true);
  });
});
