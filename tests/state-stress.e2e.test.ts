// #258 — what a narrow window takes away from the state a journey opened. The probes are asked the
// way a caller asks them (`runLiveProbes` on a page already in its state), then through `journey
// run`, on synthetic pages and on the two variants of the reference site.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadReference, serveReference } from "../scripts/reference-corpus.mjs";
import { runAudit } from "../src/audit.js";
import type { Journey } from "../src/journey.js";
import { runJourneys } from "../src/journey-run.js";
import { type LiveProbeResult, runLiveProbes } from "../src/probes.js";
import { PAGES_DIR, readSnapshot } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/derive.js";

type Any = any;

const LAYER = `position:fixed;top:20px;left:0;background:#fff;border:1px solid`;
const PAGES: Record<string, string> = {
  // A window 500px wide, its close button at the right: whole at 1280, cut at 320.
  cut: `<button id="open" onclick="m.hidden=false;x.focus()">Ouvrir la fiche</button>
    <div id="m" role="dialog" aria-modal="true" aria-label="Fiche" hidden style="${LAYER};width:500px">
      <p style="display:flex;justify-content:space-between"><span>Titre</span><button id="x" onclick="m.hidden=true">Fermer</button></p>
      <p>Lorem</p></div>`,
  // The same window, as wide as it can be, its content scrolled from top to bottom.
  fluid: `<button id="open" onclick="m.hidden=false;x.focus()">Ouvrir la fiche</button>
    <div id="m" role="dialog" aria-modal="true" aria-label="Fiche" hidden style="${LAYER};width:500px;max-width:100%;max-height:60vh;overflow-y:auto;box-sizing:border-box">
      <button id="x" onclick="m.hidden=true">Fermer</button><label>Rechercher <input style="width:100%;box-sizing:border-box"></label>
      ${"<p>Un paragraphe assez long pour passer à la ligne dans une fenêtre étroite.</p>".repeat(20)}</div>`,
  // A decorative logo sticks out of the page, and out of the window, by a few pixels.
  logo: `<main><p>Un texte court.</p><img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="display:block;width:340px;height:20px"></main>
    <div role="dialog" aria-label="Fiche" style="${LAYER};width:100%;overflow:hidden"><p>Contenu entier</p>
      <svg width="20" height="20" aria-hidden="true" style="position:absolute;right:-8px;top:0"><rect width="20" height="20"/></svg></div>`,
  // Two dimensions are the meaning of a data table: it may widen the page, or scroll in its box.
  table: `<table><caption>Horaires</caption><tr>${"<th scope=col>Une colonne</th>".repeat(8)}</tr><tr>${"<td>12h30</td>".repeat(8)}</tr></table>`,
  // Text a reader has to scroll sideways to finish, where nothing requires two dimensions.
  sideways: `<div style="overflow-x:auto"><p style="width:600px">Une phrase posée sur une ligne plus large que la fenêtre de trois cent vingt pixels.</p></div>`,
  // Cut at every width: a design, not something the narrow window did.
  designed: `<p style="width:200px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Un titre coupé à toutes les largeurs par une ellipse</p>`,
  vertical: `<p style="writing-mode:vertical-rl;height:600px">縦書きの文章がここにあります。縦書きの文章がここにあります。縦書きの文章がここにあります。</p>`,
  // The window closes as soon as the screen narrows; what opens it is still there.
  closing: `<button id="open" onclick="m.hidden=false;x.focus()">Ouvrir la fiche</button>
    <div id="m" role="dialog" aria-modal="true" aria-label="Fiche" hidden style="${LAYER};width:500px">
      <p style="display:flex;justify-content:space-between"><span>Titre</span><button id="x" onclick="m.hidden=true">Fermer</button></p></div>
    <script>addEventListener('resize', () => { m.hidden = true; });</script>`,
};
const html = (body: string): string => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Essai</title></head><body>${body}</body></html>`;

let browser: Any;
let server: Server | undefined;
let origin = "";
let reference: { origin: string; close: () => Promise<void> } | undefined;
const root = mkdtempSync(join(tmpdir(), "u11y-stress-"));

beforeAll(async () => {
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch();
  } catch {
    if (process.env.ULTRA11Y_REQUIRE_BROWSER === "1") throw new Error("ultra11y: ULTRA11Y_REQUIRE_BROWSER=1 but no Chromium could be launched.");
    return;
  }
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html(PAGES[(req.url ?? "/").slice(1)] ?? ""));
  });
  await new Promise<void>((ok) => server!.listen(0, "127.0.0.1", ok));
  const address = server.address();
  origin = typeof address === "object" && address ? `http://127.0.0.1:${address.port}` : "";
  reference = await serveReference();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
  await reference?.close();
  rmSync(root, { recursive: true, force: true });
});

const bit = (name: string, fn: () => unknown) =>
  it(name, async (ctx) => {
    if (!browser) ctx.skip();
    await fn();
  }, 120_000);

/** The probe alone, on one of the pages above, in the state `act` leaves it in. */
async function probe(page: string, opts: { width?: number; act?: string; only?: string[]; live?: Any } = {}): Promise<{ r: LiveProbeResult; after: Any }> {
  const tab = await browser.newPage({ viewport: { width: opts.width ?? 1280, height: 800 } });
  try {
    await tab.goto(`${origin}/${page}`);
    if (opts.act) await tab.click(opts.act);
    const r = await runLiveProbes(tab, { only: opts.only ?? ["1.4.10"], lang: "en", ...opts.live });
    const after = await tab.evaluate("({ width: innerWidth, open: !!document.querySelector('[role=dialog]:not([hidden])'), y: scrollY })");
    return { r, after };
  } finally {
    await tab.close();
  }
}

async function replay(journey: Journey, baseUrl: string): Promise<Record<number, string>> {
  const run = await runJourneys([{ journey, file: "journey.json" }], { root, cwd: process.cwd(), lang: "en", keyboard: true, baseUrl });
  const at: Record<number, string> = {};
  for (const s of run.records[0]!.steps) {
    expect(s.status, s.reason).toBe("done");
    at[s.n] = join(root, PAGES_DIR, s.page!);
  }
  return at;
}
const open = (name: string): Journey => ({ name, startUrl: `/${name}`, steps: [{ action: "click", target: { css: "#open" } }] }) as Journey;
const rgaa = (inputs: string[], id: string) => derivePackResults(runAudit({ inputs }), "rgaa").find((r) => r.id === id)!;

describe("the opened window at 320 pixels wide (#258)", () => {
  bit("names the control it takes away, how far and out of what", async () => {
    const { r, after } = await probe("cut", { act: "#open" });
    expect(r.reflowLost?.map((h) => h.selector)).toContain("button#x");
    expect(r.reflowLost![0]!.detail).toMatch(/Fermer.*div#m.*320×800/);
    // A criterion a new kind of hit belongs to is not claimed to an engine that cannot read it.
    expect(r.probed).not.toContain("1.4.10");
    expect(after).toEqual({ width: 1280, open: true, y: 0 });
  });

  bit("finds it as well when the window was opened on a narrow screen to begin with", async () => {
    const { r } = await probe("cut", { width: 320, act: "#open" });
    expect(r.reflowLost?.map((h) => h.selector)).toContain("button#x");
  });

  bit("has nothing to say of a window that follows the screen and scrolls from top to bottom", async () => {
    for (const width of [1280, 320]) {
      const { r } = await probe("fluid", { width, act: "#open" });
      expect(r.reflowLost ?? [], String(width)).toEqual([]);
      expect(r.unsure ?? [], String(width)).toEqual([]);
      expect(r.probed, String(width)).toEqual(["1.4.10"]);
    }
  });

  bit("does not take a decorative overhang, a data table or a design for a loss, and leaves the doubtful ones to be judged", async () => {
    const logo = await probe("logo");
    expect(logo.r.reflowLost ?? []).toEqual([]);
    expect(logo.r.reflow.horizontalScroll).toBe(true);
    expect(logo.r.reflow.clipped).toMatchObject({ textCount: 0, controlCount: 1, harmless: 1 });
    const table = await probe("table");
    expect(table.r.reflowLost ?? []).toEqual([]);
    expect(table.r.reflow.clipped!.harmless).toBe(table.r.reflow.clipped!.textCount + table.r.reflow.clipped!.controlCount);
    const designed = await probe("designed");
    expect(designed.r.reflowLost ?? []).toEqual([]);
    expect(designed.r.unsure ?? []).toEqual([]);
    const sideways = await probe("sideways");
    expect(sideways.r.reflowLost ?? []).toEqual([]);
    expect(sideways.r.unsure?.map((u) => u.sc)).toEqual(["1.4.10"]);
  });

  bit("measures vertical text in a window 256 pixels high, and says when there is none", async () => {
    const vertical = await probe("vertical");
    expect(vertical.r.reflow.vertical).toBe(1);
    expect(vertical.r.unsure?.map((u) => u.detail).join()).toContain("256px");
    expect(vertical.after).toMatchObject({ width: 1280 });
    expect((await probe("fluid")).r.reflow.vertical).toBe(0);
  });

  bit("does not answer for a window the narrow screen closed, unless it can open it again", async () => {
    const closed = await probe("closing", { act: "#open" });
    expect(closed.r.probed).not.toContain("1.4.10");
    expect(closed.r.skipped?.find((s) => s.sc === "1.4.10")?.why).toContain("closed");
    const at = await replay(open("closing"), origin);
    const snap = readSnapshot(at[1]!)!;
    expect(snap.probes!.reflowLost?.map((h) => h.selector)).toContain("button#x");
    expect(snap.probes!.probed, "found in the window opened again, which clears nothing").toEqual([]);
  });

  bit("a replayed journey keeps the proof: the finding, its test, and the picture of the state", async () => {
    const at = await replay(open("cut"), origin);
    const snap = readSnapshot(at[1]!)!;
    expect(snap.screenshot320).toBe("screen-320.png");
    const png = readFileSync(join(at[1]!, "screen-320.png"));
    expect(png.readUInt32BE(16)).toBe(320);
    const { findings } = runAudit({ inputs: [at[1]!] });
    expect(findings.find((f) => f.ruleId === "dyn-reflow-lost")).toMatchObject({ criteriaId: "1.4.10", selectorHint: "button#x" });
  });

  bit("the page at rest does not clear the window nobody opened; the state that opens it does", async () => {
    const at = await replay(open("fluid"), origin);
    const rest = runAudit({ inputs: [at[0]!] }).criteria.find((c) => c.id === "1.4.10")!;
    expect(rest.status).toBe("manual");
    expect(rest.justification).toContain("div#m");
    expect(runAudit({ inputs: [at[0]!, at[1]!] }).criteria.find((c) => c.id === "1.4.10")!.status).toBe("C");
  });
});

describe("the search window of the reference site", () => {
  bit("is cut in the variant that has the defect, whole in the other", async () => {
    const site = loadReference();
    const accueil = JSON.parse(readFileSync(join(site.dir, "site", ".ultra11y", "journeys", "accueil.json"), "utf8")) as Journey;
    for (const variant of ["a", "b"]) {
      const at = await replay({ ...accueil, name: `site-${variant}`, steps: accueil.steps.slice(0, 3) }, `${reference!.origin}/${variant}/`);
      const probes = readSnapshot(at[3]!)!.probes!;
      expect((probes.reflowLost ?? []).map((h) => h.selector).join(), variant).toMatch(variant === "b" ? /^button/ : /^$/);
      expect(rgaa([at[3]!], "10.11").status, variant).not.toBe("C");
    }
  });
});
