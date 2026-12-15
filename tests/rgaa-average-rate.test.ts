// THE SECOND FIGURE THE RGAA METHOD ASKS OF A SAMPLE — « LE TAUX MOYEN DE CONFORMITÉ ».
//
// The method (accessibilite.numerique.gouv.fr/methode) publishes two rates for an audited
// sample: the GLOBAL rate, each criterion decided over the whole sample (`conformanceRate`),
// and the AVERAGE of the per-page rates, each page's rate being conforming ÷ (conforming +
// non-conforming) over that page alone (#156). The declaration of accessibility reproduces both. The
// engine already decides every criterion page by page, and printed only the first: a bot
// reading the report had to answer « non calculé » for the second.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { checkReport } from "../src/check.js";
import { conformityStatus } from "../src/conformity.js";
import { main } from "../src/cli.js";
import { derivePages } from "../src/pages.js";
import { pageCriterionRows, pageStanding } from "../src/pages-report.js";
import { conformanceRate, tallyRows } from "../src/rates.js";
import { averageConformanceRate, renderPackReport, renderReport } from "../src/report.js";
import { loadPack } from "../src/standards/index.js";
import { ruled, threePages } from "./validated-audit.js";

const diagnosis = threePages();
const audit = ruled(diagnosis);
const derived = derivePages(audit, audit.scope.pages ?? []);

describe("the average of the per-page rates", () => {
  const avg = averageConformanceRate(audit, derived, "rgaa", "fr");

  it("rates each page with the page formula — conforming ÷ (conforming + non-conforming) — over that page alone", () => {
    expect(avg.pages.map((p) => p.id)).toEqual(derived.map((p) => p.id));
    expect(avg.pages).toHaveLength(3);
    for (const p of avg.pages) {
      const page = derived.find((d) => d.id === p.id)!;
      const t = tallyRows(pageCriterionRows(audit, page, "rgaa", "fr"));
      const rate = conformanceRate(t);
      expect(p).toMatchObject({ pct: rate.pct, validated: rate.validated, applicable: rate.applicable, open: rate.open });
      // The criteria still to assess stay out of the denominator: they are counted beside it.
      expect(p.applicable).toBe(t.c - t.na + t.nc);
    }
    // The fixture is only useful if the pages really differ — and their RATES must, not only
    // their operands: the home page fails two criteria, the help page none.
    expect(new Set(avg.pages.map((p) => p.validated)).size).toBeGreaterThan(1);
    const pct = Object.fromEntries(avg.pages.map((p) => [p.id, p.pct]));
    expect(pct.accueil).toBeLessThan(pct.contact!);
    expect(pct.contact).toBeLessThan(pct.aide!);
  });

  it("is the mean of the exact per-page ratios, rounded once", () => {
    const mean = avg.pages.reduce((n, p) => n + p.validated / p.applicable, 0) / avg.pages.length;
    expect(avg.pct).toBe(Math.round(mean * 100));
  });

  it("has no mean, and no page rate, until the audit is validated — the operands stay", () => {
    const open = averageConformanceRate(diagnosis, derivePages(diagnosis, diagnosis.scope.pages ?? []), "rgaa", "fr");
    expect(open.pct).toBeNull();
    expect(open.pages.map((p) => p.pct)).toEqual([null, null, null]);
    expect(open.open).toBe(open.pages.reduce((n, p) => n + p.open, 0));
    expect(open.open).toBeGreaterThan(0);
    expect(avg.open).toBe(0);
  });

  it("has no mean, rather than 100 %, when no page has an applicable criterion", () => {
    const empty = averageConformanceRate(audit, [], "rgaa", "fr");
    expect(empty).toMatchObject({ pct: null, pages: [], excluded: [] });
  });
});

describe("the pack report prints it beside the global rate", () => {
  const md = renderPackReport(audit, loadPack("rgaa"), "fr");
  const avg = averageConformanceRate(audit, derived, "rgaa", "fr");

  it("right under the global rate in the header", () => {
    const lines = md.split("\n");
    const global = lines.findIndex((l) => l.startsWith("- **Taux de conformité RGAA"));
    expect(global).toBeGreaterThan(-1);
    expect(lines[global + 1]).toMatch(/^- \*\*Validation\*\* : /);
    expect(lines[global + 2]).toBe(
      `- **Taux moyen de conformité** : ${avg.pct}% — moyenne des taux de conformité (conformes ÷ décidés) des 3 pages de l'échantillon`,
    );
  });

  it("in the summary facts, which the HTML dashboard shares", () => {
    expect(md).toContain(`- **Taux moyen de conformité** : ${avg.pct} % — moyenne des taux de conformité (conformes ÷ décidés) des 3 pages de l'échantillon`);
  });

  it("with each page's own rate and operands in the per-page table — its sheet's very string", () => {
    for (const p of avg.pages) {
      const page = derived.find((d) => d.id === p.id)!;
      const cell = pageStanding(pageCriterionRows(audit, page, "rgaa", "fr"), conformityStatus(audit, "rgaa"), "fr");
      expect(cell).toBe(`${p.pct} % (${p.validated}/${p.applicable})`);
      const row = md.split("\n").find((l) => l.startsWith(`| ${p.id[0]!.toUpperCase()}${p.id.slice(1)} |`));
      expect(row, p.id).toContain(`| ${cell} |`);
    }
  });

  it("in English too", () => {
    const en = renderPackReport(audit, loadPack("rgaa"), "en");
    expect(en).toContain(`- **Average conformity rate** : ${avg.pct}% — mean of the per-page conformity rates (conforming ÷ decided) over the 3 sampled pages`);
  });

  it("keeps every gate passing", () => {
    expect(checkReport(md, "rgaa", "fr", { audit }).issues).toEqual([]);
  });

  it("leaves the core WCAG report alone — it publishes no conformity rate to average", () => {
    expect(renderReport(audit, "fr")).not.toContain("Taux moyen de conformité");
  });
});

describe("`pages`", () => {
  let dir = "";
  afterEach(() => {
    vi.restoreAllMocks();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  async function pages(...args: string[]): Promise<string> {
    dir = mkdtempSync(join(tmpdir(), "u11y-avg-"));
    const file = join(dir, "audit.json");
    writeFileSync(file, JSON.stringify(audit));
    const out: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["pages", "--in", file, "--standard", "rgaa", "--lang", "fr", ...args])).toBe(0);
    return out.join("\n");
  }

  it("--json carries averageRate with the per-page rates it averages", async () => {
    const doc = JSON.parse(await pages("--json"));
    const avg = averageConformanceRate(audit, derived, "rgaa", "fr");
    expect(doc.averageRate).toEqual(JSON.parse(JSON.stringify(avg)));
    expect(doc.averageRate.pages).toHaveLength(3);
  });

  it("the grid prints the average and the per-page rates under it", async () => {
    const avg = averageConformanceRate(audit, derived, "rgaa", "fr");
    const grid = await pages("--format", "grid");
    expect(grid).toContain(`**Taux moyen de conformité** : ${avg.pct}% — moyenne`);
    for (const p of avg.pages) expect(grid).toContain(`${p.pct} % (${p.validated}/${p.applicable})`);
  });
});
