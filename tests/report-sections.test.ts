// Splitting a rendered report back into its SECTIONS, so a surface with a byte budget can drop
// whole ones instead of slicing a document at an offset.
//
// Cutting a rendered document at a byte offset lands mid-table (GFM then renders a broken
// grid), or inside an unterminated fence, where everything after it is swallowed into code.
// The pull-request comment already refused to do that with rows; carrying the REPORT into a
// comment needs the same refusal one level up.
//
// The one thing this must not get wrong is a `##` that is not a heading. A report embeds
// snippets of the audited source, and a snippet inside a fenced block may legitimately start
// with `## ` — treating it as a section boundary would split a document in the middle of the
// evidence for a non-conformity.
import { describe, expect, it } from "vitest";

import { checkReport } from "../src/check.js";
import { rootCauses } from "../src/causes.js";
import { renderPackReport, renderPackReportDocuments, splitReportSections } from "../src/report.js";
import { loadPack } from "../src/standards/index.js";
import { buildWorklist } from "../src/verify.js";
import { auditPages, FAULTY, FIXED } from "./carousel-recipe.js";

describe("splitReportSections", () => {
  it("returns the preamble and one entry per `##` heading", () => {
    const md = ["# Title", "", "- **Date** : 2026-08-19", "", "## 1. One", "", "body one", "", "## 2. Two", "", "body two"].join("\n");
    const { preamble, sections } = splitReportSections(md);
    expect(preamble.join("\n")).toContain("**Date**");
    expect(sections.map((s) => s.heading)).toEqual(["## 1. One", "## 2. Two"]);
    expect(sections[0]!.lines.join("\n")).toContain("body one");
    expect(sections[1]!.lines.join("\n")).toContain("body two");
  });

  it("keeps each section's own heading inside it, so a block travels whole", () => {
    const { sections } = splitReportSections(["## A", "", "x"].join("\n"));
    expect(sections[0]!.text).toBe("## A\n\nx");
  });

  it("never splits on a `##` inside a fenced code block", () => {
    // The evidence for a non-conformity is the audited source, and the audited source is
    // allowed to contain anything at all.
    const md = ["## 2. Non-conformities", "", "```html", '<h2 class="x">## not a heading</h2>', "```", "", "after"].join("\n");
    const { sections } = splitReportSections(md);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.text).toContain("## not a heading");
    expect(sections[0]!.text).toContain("after");
  });

  it("handles a report with no heading at all", () => {
    const { preamble, sections } = splitReportSections("just prose\n");
    expect(sections).toEqual([]);
    expect(preamble.join("\n")).toContain("just prose");
  });

  it("round-trips: preamble plus every section is the document it was given", () => {
    // The property that makes dropping safe — what is kept is exactly what was rendered, never
    // a re-rendering that could disagree with the artifact a reader opens next.
    const md = ["# T", "", "intro", "", "## 1. A", "", "a", "", "## 2. B", "", "b", ""].join("\n");
    const { preamble, sections } = splitReportSections(md);
    expect([...preamble, ...sections.flatMap((s) => s.lines)].join("\n")).toBe(md);
  });
});

describe("the report opens on the components and their causes", () => {
  const pack = loadPack("rgaa");
  const { audit } = auditPages(FAULTY, { axe: true });
  const md = (lang: "fr" | "en" = "fr") => renderPackReportDocuments(audit(), pack, lang).report;

  it("before the synthesis and the detail per criterion, and first in the contents", () => {
    const headings = splitReportSections(md()).sections.map((s) => s.heading);
    const causes = headings.findIndex((h) => h.includes("Composants et causes"));
    expect(causes).toBeGreaterThan(0);
    expect(headings[causes + 1]).toMatch(/^## 1\. /);
    expect(md()).toMatch(/## Sommaire\n\n- \[[^\]]*Composants et causes[^\]]*\]\(#causes\)/);
  });

  it("links a group to its criteria and each criterion back to it, with no dead link", () => {
    const report = md();
    const anchors = new Set([...report.matchAll(/<a id="([^"]+)"><\/a>/g)].map((m) => m[1]!));
    const targets = [...report.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]!);
    for (const t of targets) expect(anchors.has(t), t).toBe(true);
    for (const cause of rootCauses(audit(), "rgaa").causes) {
      expect(targets.filter((t) => t === `cause-${cause.id}`)).toHaveLength(cause.criteria.length);
      for (const id of cause.criteria) expect(targets).toContain(`c-${id}`);
    }
  });

  it("says what the group rests on, its confidence, and both proofs of a defect", () => {
    expect(md()).toContain("reconnu à son nom de classe (confiance faible, à confirmer)");
    expect(md()).toContain("Aussi relevé par : axe-core, `button-name`");
    expect(md("en")).toContain("recognised by its class name (confidence low, to confirm)");
    expect(md("en")).not.toMatch(/Cause présumée|Vérifier/);
  });

  it("passes the gate, and adds no item to what verify adjudicates", () => {
    const whole = renderPackReport(audit(), pack, "fr");
    expect(checkReport(whole, "rgaa", "fr").issues).toEqual([]);
    const bare = audit();
    delete bare.scope.components;
    const items = (text: string) => buildWorklist(text, "rgaa", 9999).map((i) => `${i.criteriaId} ${i.file}:${i.line} ${i.claim}`);
    expect(items(whole)).toEqual(items(renderPackReport(bare, pack, "fr")));
  });

  it("takes nothing from a name the page gives its component for a criterion or a link", () => {
    const named = Object.fromEntries(Object.entries(FAULTY).map(([k, html]) => [k, html.replace('aria-label="À la une"', 'aria-label="Version 2.4 [bêta]"')]));
    const beta = Object.fromEntries(Object.entries(FAULTY).map(([k, html]) => [k, html.replace('aria-label="À la une"', 'aria-label="Vue [bêta]"')]));
    expect(checkReport(renderPackReport(auditPages(named).audit(), pack, "fr"), "rgaa", "fr").issues).toEqual([]);
    expect(renderPackReport(auditPages(beta).audit(), pack, "fr")).toContain("« Vue \\[bêta\\] »");
  });

  it("has no such section when nothing is shared", () => {
    expect(renderPackReportDocuments(auditPages(FIXED).audit(), pack, "fr").report).not.toContain("Composants et causes");
  });
});
