// The headings of a page and the titles it only draws (#263), measured in a real browser, before
// and after a panel opens, against the corrected twin of the same page.
//
// Runs in the browser tier (`pnpm test:browser`) and SKIPS where no Chromium can launch — unless
// ULTRA11Y_REQUIRE_BROWSER=1, where a skip would be a green lie.
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { runJourneys } from "../src/journey-run.js";
import { PAGES_DIR } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/derive.js";

let available = false;
let server: Server | undefined;
const root = mkdtempSync(join(tmpdir(), "u11y-headings-"));
const states: Record<string, string> = {};

beforeAll(async () => {
  try {
    const { chromium } = await import("@playwright/test");
    await (await chromium.launch()).close();
    available = true;
  } catch {
    if (process.env.ULTRA11Y_REQUIRE_BROWSER === "1") throw new Error("ultra11y: ULTRA11Y_REQUIRE_BROWSER=1 but no Chromium could be launched.");
    return;
  }
  server = createServer((req, res) => {
    const file = req.url === "/corrected" ? "corrected.html" : "index.html";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(readFileSync(join(import.meta.dirname, "fixtures", "headings", file)));
  });
  await new Promise<void>((ok) => server!.listen(0, "127.0.0.1", ok));
  const address = server.address();
  const baseUrl = typeof address === "object" && address ? `http://127.0.0.1:${address.port}` : "";
  for (const [name, startUrl] of [
    ["drawn", "/"],
    ["corrected", "/corrected"],
  ] as const) {
    const journey = { name, startUrl, steps: [{ action: "click", target: { css: "#open" } } as const] };
    const run = await runJourneys([{ journey, file: "journey.json" }], { root, cwd: process.cwd(), lang: "en", keyboard: false, baseUrl });
    for (const s of run.records[0]!.steps) {
      expect(s.status, s.reason).toBe("done");
      states[`${name} ${s.n}`] = join(root, PAGES_DIR, s.page!);
    }
  }
}, 300_000);

afterAll(async () => {
  await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
  rmSync(root, { recursive: true, force: true });
});

const bit = (name: string, fn: () => unknown) =>
  it(name, async (ctx) => {
    if (!available) ctx.skip();
    await fn();
  }, 60_000);

const evidence = (...names: string[]) =>
  buildAdjudicationWorklist(runAudit({ inputs: names.map((n) => states[n]!) }), { standard: "rgaa" }).find((i) => i.criteriaId === "9.1")!.evidence;
const note = (state: string, selector: string): string => evidence(state).find((e) => e.selector === selector)?.note ?? "";
const titles = (state: string): (string | undefined)[] =>
  evidence(state)
    .filter((e) => e.note?.startsWith("visual title"))
    .map((e) => /text="([^"]*)"/.exec(e.note!)?.[1]);
const verdict = (state: string) => derivePackResults(runAudit({ inputs: [states[state]!] }), "rgaa").find((r) => r.id === "9.1")!;

describe("9.1 on a real page", () => {
  bit("measures the titles that are only drawn, and none of the texts that look like one", () => {
    expect(titles("drawn 0")).toEqual(["Opening hours", "Shared tools", "Workshops"]);
    expect(note("drawn 0", "div#hours.title")).toMatch(
      /24px, weight 400, alone on its line, before "The garden is open every day.*\(16px, weight 400\); text of the page: 16px, weight 400/,
    );
  });

  bit("finds none on the corrected twin, where the same look-alikes remain", () => {
    expect(titles("corrected 0")).toEqual([]);
    expect(titles("corrected 1")).toEqual([]);
  });

  bit("shows each heading with its level, what it opens and whether this state shows it", () => {
    expect(note("drawn 0", "h2#vague")).toMatch(/level 2 text="Section 3" opens="Write to the office/);
    expect(note("drawn 0", "div#aria")).toMatch(/role="heading"> level 2 text="Composting" opens="Bring your peelings/);
    expect(note("drawn 0", "h2#empty")).toMatch(/EMPTY: no text and no accessible name opens="Water is cut off/);
    expect(note("drawn 0", "h2#sr.sr-only")).toMatch(/not visible; still exposed to assistive technology/);
    expect(note("drawn 0", "h2#rules")).toMatch(/opens="No chemicals.*not visible, not exposed to assistive technology/);
    expect(note("drawn 0", "body")).toMatch(/h2 "Garden rules" \(hidden in this state\)/);
    expect(note("drawn 0", "body")).toMatch(/h1 "Community garden" > \[no level\] "Opening hours" > \[no level\] "Shared tools" > h2 "Section 3"/);
  });

  bit("compares the outline with the accessibility tree", () => {
    expect(note("drawn 0", "body")).toMatch(/accessibility tree: same levels/);
  });

  bit("gives the opened panel an outline of its own", () => {
    expect(titles("drawn 1")).toEqual(["Opening hours", "Shared tools", "Workshops", "Dogs"]);
    expect(note("drawn 1", "h2#rules")).not.toMatch(/in this state/);
    const both = evidence("drawn 0", "drawn 1");
    expect(both.filter((e) => e.selector === "h2#rules")).toHaveLength(2);
    expect(both.filter((e) => e.selector === "h2#access")).toHaveLength(1);
    expect(both.filter((e) => e.selector === "body")).toHaveLength(2);
  });

  bit("decides nothing: the empty heading stays a candidate, and neither page is cleared", () => {
    for (const s of ["drawn 0", "drawn 1", "corrected 0", "corrected 1"]) {
      expect(verdict(s).status, s).toBe("manual");
      expect(verdict(s).findings, s).toEqual([]);
    }
    const candidates = (s: string) => (verdict(s).candidateFindings ?? []).map((f) => f.ruleId);
    expect(candidates("drawn 0")).toContain("empty-heading");
    expect(candidates("corrected 0")).not.toContain("empty-heading");
  });
});
