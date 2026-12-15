// What Tab reaches although this state shows nothing of it (#253), measured in a real browser, state
// by state: the slides a carousel put aside without taking them out of the tab order, their fixed
// twin, and the sound ways of hiding that must never be confused with them.
//
// Runs in the browser tier (`pnpm test:browser`) and SKIPS where no Chromium can launch — unless
// ULTRA11Y_REQUIRE_BROWSER=1, where a skip would be a green lie.
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadReference, serveReference } from "../scripts/reference-corpus.mjs";
import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import type { Journey } from "../src/journey.js";
import { runJourneys } from "../src/journey-run.js";
import { PAGES_DIR, readSnapshot } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/derive.js";
import type { Finding, TabStop } from "../src/types.js";

let available = false;
let server: Server | undefined;
let reference: { origin: string; close: () => Promise<void> } | undefined;
const root = mkdtempSync(join(tmpdir(), "u11y-inactive-"));
const pages: Record<string, string> = {};

async function replay(journey: Journey, baseUrl: string): Promise<void> {
  const run = await runJourneys([{ journey, file: "journey.json" }], { root, cwd: process.cwd(), lang: "en", keyboard: true, baseUrl });
  for (const s of run.records[0]!.steps) {
    expect(s.status, s.reason).toBe("done");
    pages[`${journey.name} ${s.n}`] = join(root, PAGES_DIR, s.page!);
  }
}

beforeAll(async () => {
  try {
    const { chromium } = await import("@playwright/test");
    await (await chromium.launch()).close();
    available = true;
  } catch {
    if (process.env.ULTRA11Y_REQUIRE_BROWSER === "1") throw new Error("ultra11y: ULTRA11Y_REQUIRE_BROWSER=1 but no Chromium could be launched.");
    return;
  }
  const html = readFileSync(join(import.meta.dirname, "fixtures", "inactive-focus", "index.html"));
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise<void>((ok) => server!.listen(0, "127.0.0.1", ok));
  const address = server.address();
  const origin = typeof address === "object" && address ? `http://127.0.0.1:${address.port}` : "";
  const next = { action: "click", target: { css: "#suivante" } } as const;
  await replay({ name: "defaut", startUrl: "/", steps: [next] }, origin);
  await replay({ name: "corrige", startUrl: "/corrige", steps: [next] }, origin);
  const site = loadReference();
  reference = await serveReference();
  const accueil = JSON.parse(readFileSync(join(site.dir, "site", ".ultra11y", "journeys", "accueil.json"), "utf8")) as Journey;
  for (const variant of ["a", "b"]) await replay({ ...accueil, name: `site-${variant}`, steps: accueil.steps.slice(0, 2) }, `${reference.origin}/${variant}/`);
}, 300_000);

afterAll(async () => {
  await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
  await reference?.close();
  rmSync(root, { recursive: true, force: true });
});

const bit = (name: string, fn: () => unknown) =>
  it(name, async (ctx) => {
    if (!available) ctx.skip();
    await fn();
  }, 60_000);

const stops = (state: string): TabStop[] => readSnapshot(pages[state]!)!.probes!.tabStops!;
const stop = (state: string, name: string): TabStop | undefined => stops(state).find((s) => s.name === name);
const hidden = (state: string): Finding[] => runAudit({ inputs: [pages[state]!] }).findings.filter((f) => f.ruleId === "dyn-focus-hidden");
const named = (state: string): string[] => hidden(state).map((f) => /^<a href="([^"]+)"/.exec(f.snippet)?.[1] ?? f.snippet);
const rgaa = (state: string, id: string) => derivePackResults(runAudit({ inputs: [pages[state]!] }), "rgaa").find((r) => r.id === id)!;
const brief = (state: string, id: string): string =>
  (buildAdjudicationWorklist(runAudit({ inputs: [pages[state]!] }), { standard: "rgaa" }).find((i) => i.criteriaId === id)?.evidence ?? [])
    .map((e) => `${e.selector} ${e.note}`)
    .join("\n");

describe("the link of an inactive slide that Tab still reaches", () => {
  bit("is reported whatever hides the slide, and the active one is not, before and after the change of slide", () => {
    expect(named("defaut 0")).toEqual(["/t2", "/d2", "/o2"]);
    expect(named("defaut 1")).toEqual(["/t1", "/d1", "/o1"]);
  });

  bit("carries the proof of focus, the Tab sequence and the state of the slide, under test 12.8.1 alone", () => {
    const [f] = hidden("defaut 0");
    expect(f!.message).toContain("« Translation un » → « Translation deux » → « Découpe un »");
    expect(f!.message).toMatch(/It sits in ul#translate > li:nth-of-type\(2\), out of sight, while ul#translate > li\S* is shown/);
    expect(rgaa("defaut 0", "12.8").status).toBe("NC");
    expect(rgaa("defaut 0", "10.8").status).not.toBe("NC");
  });

  bit("is left alone once the slide is inert, in both states", () => {
    for (const state of ["corrige 0", "corrige 1"]) {
      expect(named(state), state).toEqual([]);
      expect(rgaa(state, "12.8").status, state).toBe("manual");
      expect(stop(state, "Partager"), state).toBeUndefined();
    }
    expect(stops("corrige 0").map((s) => s.name)).toContain("Translation un");
    expect(stops("corrige 0").map((s) => s.name)).not.toContain("Translation deux");
    expect(stops("corrige 1").map((s) => s.name)).toContain("Translation deux");
  });
});

describe("what must not be taken for it", () => {
  bit("a skip link that comes back on focus, a carousel that follows the focus, a link further down", () => {
    for (const name of ["Aller au contenu", "Aller à la recherche", "Suiveur deux", "Lien en bas de page"])
      expect(stop("defaut 0", name), name).toMatchObject({ shown: "yes" });
  });

  bit("a text for screen readers alone and a panel under display:none take no focus at all", () => {
    expect(stops("defaut 0").map((s) => s.name)).not.toContain("Panneau fermé");
    expect(stops("defaut 0").every((s) => !s.name.startsWith("Utiliser"))).toBe(true);
  });

  bit("what the measure cannot settle is handed to the judge, not reported", () => {
    expect(stop("defaut 0", "Plan du site, jamais affiché")).toMatchObject({ shown: "unknown" });
    expect(stops("defaut 0").find((s) => s.selector === "input#alerte")).toMatchObject({ shown: "unknown" });
    // The browser scrolled the frame by itself: the link is seen, in a slide that is not the active one.
    expect(stop("defaut 0", "Cadre deux")).toMatchObject({ shown: "yes", scrolled: "ul#cadre" });
    expect(brief("corrige 0", "12.8")).toMatch(/a#plan .*could not tell/);
  });

  bit("a focusable element under aria-hidden is a 7.1 matter: shown, focused, and given to nobody", () => {
    expect(stop("defaut 0", "Partager")).toMatchObject({ shown: "yes", ariaHidden: "div#tu" });
    expect(brief("defaut 0", "7.1")).toMatch(/button#partager .*Tab stopped here.*aria-hidden="true" on div#tu/);
    expect(brief("corrige 0", "7.1")).not.toMatch(/Tab stopped here/);
  });
});

describe("the frozen reference, recorded again by this engine", () => {
  const links = (state: string) => hidden(state).map((f) => /href="([^"#]+)/.exec(f.snippet)?.[1]);
  bit("charges the links of the two slides out of the frame to 12.8, in each state, and nothing on the fixed variant", () => {
    expect(links("site-b 0")).toEqual(["donnees.html", "inscription.html"]);
    expect(links("site-b 1")).toEqual(["donnees.html", "inscription.html"]);
    expect(links("site-b 2")).toEqual(["resultats.html", "inscription.html"]);
    for (const n of [0, 1, 2]) {
      expect(rgaa(`site-b ${n}`, "12.8").status).toBe("NC");
      expect(links(`site-a ${n}`)).toEqual([]);
    }
  });
});
