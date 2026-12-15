// One carousel makes five criteria fail on every page that shows it. The grid keeps its five
// entries; the report and the tickets start with the carousel (#268).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runAudit } from "../src/audit.js";
import { findingId } from "../src/baseline.js";
import { causeCorrections, causePlan, rootCauses, type RootCause } from "../src/causes.js";
import { finalVerdicts } from "../src/standards/index.js";
import { resolveRemediation } from "../src/messages.js";
import type { AuditResult, GroupingDecision } from "../src/types.js";
import { auditPages, CAROUSEL, FAULTY, FIXED, LOGO } from "./carousel-recipe.js";

const causesOf = (audit: AuditResult) => rootCauses(audit, "rgaa").causes;
const only = (causes: RootCause[], kind: RootCause["kind"]): RootCause => {
  const found = causes.filter((c) => c.kind === kind);
  expect(found, kind).toHaveLength(1);
  return found[0]!;
};
const entry = (e: RootCause["defects"][number]): string => `${e.criteriaId} ${findingId(e.finding)}`;
const charged = (audit: AuditResult): string[] =>
  finalVerdicts(audit, "rgaa").flatMap((v) => v.occurrences.map((finding) => entry({ criteriaId: v.id, finding })));

describe("the carousel of two pages is one cause", () => {
  const audit = auditPages(FAULTY, { axe: true }).audit();
  const causes = causesOf(audit);
  const carousel = only(causes, "carousel");

  it("names it, with the pages, the criteria and every occurrence", () => {
    expect(carousel.locator).toBe("section#news");
    expect(carousel.label).toBe("À la une");
    expect(carousel.pages.map((p) => p.id).sort()).toEqual(["agenda", "home"]);
    expect(carousel.criteria).toContain("7.1");
    expect(carousel.criteria.length).toBeGreaterThan(1);
    expect(carousel.defects.filter((e) => e.criteriaId === "7.1" && e.finding.ruleId === "button-empty-name")).toHaveLength(6);
    for (const { finding } of carousel.defects) {
      const own = audit.scope.components![finding.file]!.find((r) => r.kind === "carousel")!;
      const at = finding.element?.start ?? finding.sourceStart!;
      expect(own.start <= at && at < own.end, finding.snippet).toBe(true);
    }
  });

  it("keeps what only raises a doubt apart, and counts none of it", () => {
    const signals = carousel.signals.map(entry);
    expect(signals.some((s) => s.includes("tabindex"))).toBe(true);
    for (const s of signals) expect(charged(audit)).not.toContain(s);
  });

  it("proposes the whole plan: structure, names, states, focus, inactive slides, playing", () => {
    const plan = causePlan(carousel, "rgaa", "en");
    expect(plan.map((s) => s.text.split(":")[0])).toEqual(["Structure", "Names", "States", "Focus", "Inactive slides", "Playing"]);
    expect(plan[0]!.text).toContain("3 card(s) out of 3 hold several links to one address");
    expect(plan[0]!.text).toContain("where its use justifies it");
    expect(plan[1]!.text).toContain("in the language of the page");
    expect(plan[1]!.criteria).toContain("7.1");
    for (const s of plan) expect(s.check.length).toBeGreaterThan(20);
    const fr = causePlan(carousel, "rgaa", "fr");
    expect(fr).toHaveLength(plan.length);
    expect(fr[0]!.text).toContain("si son usage le justifie");
  });

  it("repeats the correction of each defect under its criterion", () => {
    const own = causeCorrections(carousel, "en");
    expect(own.map((c) => c.criteriaId)).toEqual(carousel.criteria);
    for (const e of carousel.defects) expect(own.find((c) => c.criteriaId === e.criteriaId)!.fixes).toContain(resolveRemediation(e.finding, "en"));
  });

  it("absorbs neither the empty link of the logo, nor the dialog, nor the form", () => {
    const logo = only(causes, "element");
    expect(logo.locator).toBe("a#logo");
    expect(logo.criteria).toEqual(["6.2"]);
    expect(logo.pages).toHaveLength(2);
    const dialog = only(causes, "dialog");
    const form = only(causes, "form");
    expect(dialog.pages.map((p) => p.id)).toEqual(["home"]);
    expect(form.pages.map((p) => p.id)).toEqual(["agenda"]);
    expect(form.locator).toBe("form#contact");
    const held = causes.flatMap((c) => c.defects.map((e) => e.finding.snippet));
    expect(held).not.toContain('<button type="button"></button>');
    expect(dialog.defects.every((e) => /name="q"|submit/.test(e.finding.snippet))).toBe(true);
  });

  it("puts a defect in one group at most, and changes nothing of the grid", () => {
    const held = causes.flatMap((c) => c.defects.map(entry));
    expect(new Set(held).size).toBe(held.length);
    for (const h of held) expect(charged(audit)).toContain(h);
    const before = JSON.stringify(finalVerdicts(audit, "rgaa"));
    rootCauses(audit, "rgaa");
    expect(JSON.stringify(finalVerdicts(audit, "rgaa"))).toBe(before);
  });

  it("finds no cause on the corrected pages", () => {
    const fixed = auditPages(FIXED).audit();
    expect(
      fixed.scope.components &&
        Object.values(fixed.scope.components)
          .flat()
          .some((r) => r.kind === "carousel"),
    ).toBe(true);
    expect(causesOf(fixed)).toEqual([]);
  });
});

describe("a group is the same on every page and in every state", () => {
  it("keeps its id when another slide is shown, and lists the state apart", () => {
    const moved = FAULTY.home
      .replace("dot is-active", "dot")
      .replace('class="dot" style="background:#ccc"></button>\n</div>', 'class="dot is-active"></button>\n</div>');
    expect(moved).not.toBe(FAULTY.home);
    const alone = only(causesOf(auditPages({ home: FAULTY.home }).audit()), "carousel");
    const both = only(causesOf(auditPages({ home: FAULTY.home }, { states: { "home-slide-2": { of: "home", html: moved } } }).audit()), "carousel");
    expect(both.id).toBe(alone.id);
    expect(both.pages.map((p) => p.id)).toEqual(["home"]);
    expect(both.states.map((p) => p.id)).toEqual(["home-slide-2"]);
    expect(both.defects).toHaveLength(alone.defects.length * 2);
  });

  it("does not depend on the standard, nor on the order of the files", () => {
    const { audit } = auditPages(FAULTY);
    expect(only(rootCauses(audit(), "wcag").causes, "carousel").id).toBe(only(causesOf(audit()), "carousel").id);
  });
});

describe("what the grouping rests on is said", () => {
  const confidenceOf = (html: string): RootCause => only(causesOf(auditPages({ home: FAULTY.home.replace(CAROUSEL, html) }).audit()), "carousel");

  it("medium when the author declares the component, low when only its class or its shape does", () => {
    const declared = confidenceOf(CAROUSEL.replace('class="news-carousel"', 'aria-roledescription="carousel"'));
    expect([declared.basis, declared.confidence]).toEqual(["declared", "medium"]);
    const named = confidenceOf(CAROUSEL);
    expect([named.basis, named.confidence]).toEqual(["class", "low"]);
    const shape = confidenceOf(CAROUSEL.replace(' class="news-carousel"', ""));
    expect([shape.basis, shape.confidence]).toEqual(["structure", "low"]);
  });

  it("a list of cards beside as many icon buttons in a menu is no carousel", () => {
    const nav = `<nav><ul><li><a href="/a">Agenda</a></li><li><a href="/b">Contact</a></li></ul><div><button type="button"></button><button type="button"></button></div></nav>`;
    const audit = auditPages({ home: FAULTY.home.replace(CAROUSEL, nav) }).audit();
    expect(causesOf(audit).filter((c) => c.kind === "carousel")).toEqual([]);
  });

  it("high when the defects are in one component file", () => {
    const root = mkdtempSync(join(tmpdir(), "u11y-source-"));
    const jsx = (name: string) =>
      `export default function ${name}() {\n  return (\n    <div>\n      <img src="/a.png" />\n      <a href="/x"></a>\n    </div>\n  );\n}\n`;
    mkdirSync(join(root, "app"));
    writeFileSync(join(root, "Teaser.tsx"), jsx("Teaser"));
    writeFileSync(join(root, "app/page.tsx"), jsx("Home"));
    const { causes } = rootCauses(runAudit({ inputs: [root] }), "rgaa", { baseDir: root });
    // The page file holds the same two defects: nothing says that they have anything in common.
    expect(causes.map((c) => [c.kind, c.confidence, c.locator, c.defects.length])).toEqual([["source", "high", "Teaser.tsx", 2]]);
  });
});

describe("two texts that read alike are two defects", () => {
  it("groups neither the same message on two buttons, nor one element on one page", () => {
    const body = (name: string) => FIXED.home.replace("</main>", `<p>${name}</p><button type="button"></button></main>`);
    expect(causesOf(auditPages({ home: body("a"), agenda: body("b") }).audit())).toEqual([]);
    expect(causesOf(auditPages({ home: FIXED.home.replace(/<header>.*<\/header>/, `<header>${LOGO}</header>`) }).audit())).toEqual([]);
  });

  it("two forms that share an id but not their fields stay two", () => {
    const form = (field: string) =>
      `<form id="f" action="/x"><input type="text" name="${field}"><input type="text" name="${field}2"><button>Envoyer</button></form>`;
    const at = (field: string) => FIXED.home.replace("</main>", `${form(field)}</main>`);
    const causes = causesOf(auditPages({ home: at("ville"), agenda: at("age") }).audit());
    expect(causes.map((c) => [c.kind, c.pages.length])).toEqual([
      ["form", 1],
      ["form", 1],
    ]);
  });
});

describe("a person decides", () => {
  const { audit } = auditPages(FAULTY);
  const decided = (...grouping: GroupingDecision[]) => {
    const a = audit();
    a.scope.grouping = grouping;
    return { a, ...rootCauses(a, "rgaa") };
  };
  const ids = Object.fromEntries(causesOf(audit()).map((c) => [c.kind, c.id]));
  const by = { by: "A. Auditor", reason: "Seen on the site" };

  it("confirms a group", () => {
    const { causes } = decided({ group: ids.carousel!, decision: "confirm", ...by });
    expect(only(causes, "carousel").confidence).toBe("confirmed");
  });

  it("splits one: its defects stay in the grid, and the report says who undid it", () => {
    const { a, causes, split } = decided({ group: ids.carousel!, decision: "split", ...by });
    expect(causes.some((c) => c.kind === "carousel")).toBe(false);
    expect(split.map((s) => s.id)).toEqual([ids.carousel]);
    expect(charged(a)).toEqual(charged(audit()));
  });

  it("merges one into another, losing no occurrence", () => {
    const before = causesOf(audit());
    const { causes } = decided({ group: ids.element!, decision: "merge", into: ids.form!, ...by });
    const form = only(causes, "form");
    expect(form.merged).toEqual([ids.element]);
    expect(form.defects).toHaveLength(only(before, "form").defects.length + only(before, "element").defects.length);
    expect(form.criteria).toContain("6.2");
  });

  it("tells a decision that applies to nothing", () => {
    const stray: GroupingDecision = { group: "carousel-gone-000000", decision: "confirm", ...by };
    const toNowhere: GroupingDecision = { group: ids.form!, decision: "merge", into: "form-gone-000000", ...by };
    const { causes, unknown } = decided(stray, toNowhere);
    expect(unknown).toEqual([stray, toNowhere]);
    expect(causes).toHaveLength(causesOf(audit()).length);
  });
});
