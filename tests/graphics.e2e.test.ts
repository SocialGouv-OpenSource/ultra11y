// Interactive graphics (#254), over a real browser: which drawing of tests/fixtures/graphics is one,
// what its parts answer, what stands beside it, and what a journey saw when it tried.
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import type { JourneyStep } from "../src/journey.js";
import { type JourneyRunResult, runJourneys } from "../src/journey-run.js";
import { PAGES_DIR } from "../src/snapshot.js";
import type { AuditResult, ContextObservation } from "../src/types.js";
import { evidenceBase, refusalText, verdictRefusals } from "../src/verdict-support.js";
import { auditCaptures } from "./complete-capture.js";

const PAGE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "graphics", "index.html");
const POINT = { css: '.point[data-valeur="180"]' };
const JOURNEYS: Record<string, { path?: string; steps: JourneyStep[] }> = {
  pixels: { steps: [{ action: "hover", target: { css: "#courbe" } }] },
  souris: {
    steps: [
      { action: "hover", target: POINT },
      { action: "click", target: POINT },
    ],
  },
  tableau: {
    steps: [
      { action: "click", target: POINT },
      { action: "click", target: { role: "button", name: "Afficher les données du graphique" } },
    ],
  },
  // The same graphic, and nobody goes near it.
  vu: { path: "tableau", steps: [{ action: "waitFor", target: { css: "#nuage" } }] },
  images: { steps: [{ action: "click", target: { css: "#aide" } }] },
  cadres: { steps: [{ action: "waitFor", target: { css: "#graphe" } }] },
};

let available = false;
let site: Server | undefined;
let root = "";
let run: JourneyRunResult;
/** One audit per path: a graphic explored on one page says nothing of the same one on another. */
const audits: Record<string, { audit: AuditResult; dir: string }> = {};

beforeAll(async () => {
  try {
    const { chromium } = await import("@playwright/test");
    await (await chromium.launch()).close();
    available = true;
  } catch {
    if (process.env.ULTRA11Y_REQUIRE_BROWSER === "1") throw new Error("ULTRA11Y_REQUIRE_BROWSER=1 but no Chromium could be launched");
    return;
  }
  site = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      req.url?.startsWith("/cadre?") || req.url === "/cadre"
        ? '<!doctype html><html lang="fr"><head><title>Cadre</title></head><body><p>Cadre</p></body></html>'
        : readFileSync(PAGE),
    );
  });
  await new Promise<void>((resolve) => site!.listen(0, "127.0.0.1", resolve));
  const at = site.address();
  const baseUrl = typeof at === "object" && at ? `http://127.0.0.1:${at.port}/` : "";
  root = mkdtempSync(join(tmpdir(), "u11y-graphics-"));
  for (const [name, { path, steps }] of Object.entries(JOURNEYS)) {
    const dir = join(root, name);
    run = await runJourneys([{ journey: { name, startUrl: `/${path ?? name}`, steps }, file: name }], {
      root: dir,
      cwd: process.cwd(),
      lang: "fr",
      keyboard: true,
      baseUrl,
    });
    expect(
      run.records[0]!.steps.map((s) => s.status),
      `${name}: ${run.records[0]!.reason}`,
    ).not.toContain("failed");
    audits[name] = { audit: auditCaptures(dir, run.records), dir };
  }
}, 600_000);
afterAll(() => {
  site?.close();
});
const bit = (name: string, fn: () => unknown) =>
  it(name, async (ctx) => {
    if (!available) ctx.skip();
    await fn();
  });

const journey = (name: string) => audits[name]!.audit.scope.journeys!.journeys[0]!;
const contexts = (name: string): ContextObservation[] => {
  const { dir } = audits[name]!;
  return journey(name).steps.flatMap(
    (s) => (JSON.parse(readFileSync(join(dir, PAGES_DIR, s.page!, "probes.json"), "utf8")).contexts ?? []) as ContextObservation[],
  );
};
const brief = (name: string, id: string) =>
  (buildAdjudicationWorklist(audits[name]!.audit, { cwd: audits[name]!.dir, standard: "rgaa" }).find((i) => i.criteriaId === id)?.evidence ?? [])
    .map((e) => `${e.selector} ${e.note}`)
    .join("\n");
const refused = (name: string, criterion: string) => {
  const { audit, dir } = audits[name]!;
  const page = journey(name).steps.at(-1)!.page!;
  return verdictRefusals(evidenceBase(audit, dir), "rgaa", {
    criterion,
    verdict: "C",
    citations: [{ file: join(dir, PAGES_DIR, page, "dom.html"), line: 1, selector: "svg#nuage", tests: [`${criterion}.1`, `${criterion}.2`] }],
  });
};
const THREE = ["4.8", "4.12", "4.13"];

describe("which drawings are graphics to consult", () => {
  bit("leaves the ornament out, and says the image that informs is another theme's", () => {
    for (const id of THREE) {
      expect(brief("images", id)).not.toMatch(/ornement/);
      expect(brief("images", id)).toMatch(/svg#schema .*STATIC IMAGE.*theme 1/);
      expect(
        refused("images", id).map((r) => r.detail ?? ""),
        id,
      ).not.toContainEqual(expect.stringMatching(/svg#schema/));
    }
  });
  bit("offers the chart another page draws, and neither the video nor the plain frame", () => {
    for (const id of THREE) {
      expect(brief("cadres", id)).toMatch(/iframe#graphe <iframe> name="Graphique : prêts par trimestre".*NOT in this capture/);
      expect(
        brief("cadres", id)
          .split("\n")
          .filter((l) => /iframe#(?:film|libre)/.test(l) && /non-temporal/.test(l)),
      ).toEqual([]);
    }
  });
});

describe("what its functions answer", () => {
  bit("points for the mouse alone: shown by the pointer, out of reach of the keyboard, named by nothing", () => {
    const seen = contexts("souris");
    expect(seen.find((o) => o.action === "hover")).toMatchObject({ selector: expect.stringMatching(/^g/), with: "pointer", reveals: ["180 prêts"] });
    expect(seen.find((o) => o.action === "activation")).toMatchObject({ with: "pointer" });
    expect(brief("souris", "4.12")).toMatch(
      /keyboard reaches it \(4\.12\.1\)\? NO.*keyboard activates it \(4\.12\.2\)\? NO key listener.*OBSERVED pointer over it .* → "180 prêts"/,
    );
    expect(brief("souris", "4.13")).toMatch(/exposed \(4\.13\.1\): name="" \(NONE\), role="" \(NONE\), state none exposed/);
    expect(brief("souris", "4.8")).toMatch(/no alternative found/);
  });
  bit("a canvas has no part to reach: its values are seen on hover and said to be in pixels", () => {
    expect(contexts("pixels")).toMatchObject([{ action: "hover", reveals: ["180 prêts"] }]);
    expect(brief("pixels", "4.12")).toMatch(/INTERACTIVE: <canvas> answers mousemove.*drawn in pixels/);
  });
  bit("does not take a tooltip for a message of status", () => {
    expect(
      contexts("pixels")
        .concat(contexts("souris"))
        .filter((o) => o.action === "hover" && o.messages),
    ).toEqual([]);
  });
  bit("points reached and activated with the keyboard, with their name, role and state", () => {
    expect(contexts("tableau").find((o) => o.action === "activation")).toMatchObject({ with: "keyboard", messages: [{ text: "180 prêts" }] });
    expect(brief("tableau", "4.12")).toMatch(
      /keyboard reaches it \(4\.12\.1\)\? yes; keyboard activates it \(4\.12\.2\)\? listens to keydown.*OBSERVED .*keyboard \(journey "tableau", 1\) → "180 prêts"/,
    );
    expect(brief("tableau", "4.13")).toMatch(/name="T2 : 180 prêts", role="button", state aria-pressed="true"/);
    expect(brief("tableau", "4.13")).toMatch(/NOT tested here: what a real screen reader says/);
  });
});

describe("the alternative, examined for its access, its content and its equivalence", () => {
  bit("what leads to it, whether it is displayed, and the figures it shares", () => {
    const closed = brief("vu", "4.8");
    expect(closed).toMatch(
      /button "Afficher les données du graphique" right beside it → <table> "Prêts par trimestre", 5 row\(s\), 2 header cell\(s\), NOT DISPLAYED in this state, holds 4 of the 4 figures/,
    );
    expect(closed).toMatch(/Nothing beside it was activated/);
    expect(brief("tableau", "4.8")).toMatch(/OBSERVED beside it: keyboard \(journey "tableau", 2\)/);
  });
});

describe("a graphic nobody explored is not conforming", () => {
  bit("is refused a C on each of the three criteria, on the same page", () => {
    for (const id of THREE) {
      const r = refused("vu", id);
      expect(
        r.map((x) => x.detail ?? ""),
        id,
      ).toContainEqual("never exercised: svg#nuage");
      expect(refusalText(r.find((x) => x.detail)!, "fr")).toMatch(/svg#nuage/);
    }
  });
  bit("one whose points and alternative were tried is not", () => {
    for (const id of THREE)
      expect(
        refused("tableau", id).map((x) => `${x.cause} ${x.artefact ?? ""} ${x.detail ?? ""}`),
        id,
      ).toEqual([]);
  });
  bit("nor is a frame, whose functions no journey can follow", () => {
    for (const id of THREE)
      expect(
        refused("cadres", id).map((x) => x.detail ?? ""),
        id,
      ).toContainEqual("never exercised: iframe#graphe");
  });
  bit("passing the pointer over it is not operating it", () => {
    expect(refused("pixels", "4.12").map((x) => x.detail ?? "")).toContainEqual("never exercised: canvas#courbe");
  });
});
