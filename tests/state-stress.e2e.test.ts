// What a stress takes away from the state a journey opened: a narrow window (#258), the text
// spacing raised (#259), the text at 200 % (#267). The probes are asked the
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
  // The frame of the slides is as high as its text at rest, and cuts what comes out of it; the
  // second carousel lets its frame follow the text. Both change slide with a button.
  slides: carousel("height:3.4em;overflow:hidden"),
  flexible: carousel("min-height:3.4em"),
  // One line that cannot wrap, in a box as wide as the words, beside a purely decorative one.
  label: `<label for="f" style="display:block;width:17em;white-space:nowrap;overflow:hidden">Numéro de dossier de la demande</label><input id="f">
    <div aria-hidden="true" style="width:20px;height:10px;overflow:hidden"><span style="display:block;width:40px;height:20px;background:#ccc"></span></div>`,
  // The author's own spacing, held against the one the reader asks for: on a text that fits to the letter,
  // and on those of an ordinary page that lose nothing to it.
  held: `<style>#label{font:20px monospace;width:10.5ch;white-space:nowrap;overflow:hidden;letter-spacing:0 !important}</style><p id="label">ABCDEFGHIJ</p>`,
  heldlayer: `<style>@layer a{#label{font:20px monospace;width:10.5ch;white-space:nowrap;overflow:hidden;letter-spacing:0 !important}}</style><p id="label">ABCDEFGHIJ</p>`,
  heldinside: `<x-titre></x-titre><script>document.querySelector('x-titre').attachShadow({mode:'open'}).innerHTML='<style>p{font:20px monospace;width:10.5ch;white-space:nowrap;overflow:hidden;letter-spacing:0 !important}</style><p>ABCDEFGHIJ</p>'</script>`,
  heldharmless: `<style>h1{letter-spacing:0 !important;transition:all 1s}.mb-0{margin-bottom:0 !important}.cache{display:none;line-height:1 !important}</style><h1 style="color: rgb(1, 2, 3);">Un titre</h1><p class="mb-0" style="margin: 0px !important;">Un texte</p><p class="cache">Rien</p><label>Type <select><option>Livre</option><option>Film</option></select></label><select multiple aria-label="Genres"><option>Un</option></select><input aria-label="Nom" value="Zoé"><input type="date" aria-label="Jour"><input type="file" aria-label="Pièce"><textarea aria-label="Note">Un mot</textarea><button>Envoyer</button><details><summary>Aide</summary>Texte</details><meter value="1">1</meter>`,
  // What nothing written from outside can undo: a component that spaces its own host.
  heldhost: `<x-texte>Un texte</x-texte><script>document.querySelector('x-texte').attachShadow({mode:'open'}).innerHTML='<style>:host{display:block;letter-spacing:0 !important}</style><slot></slot>'</script>`,
  heldhidden: `<p>Un texte</p><x-texte style="visibility:hidden">Un texte</x-texte><script>document.querySelector('x-texte').attachShadow({mode:'open'}).innerHTML='<style>:host{display:block;letter-spacing:0 !important}</style><slot></slot>'</script>`,
  fiche: `<button id="open" onclick="m.hidden=false;x.focus()">Ouvrir la fiche</button>
    <div id="m" role="dialog" aria-modal="true" aria-label="Fiche" hidden style="${LAYER};width:300px;height:5.6em;overflow:hidden">
      <p style="margin:0">Un texte qui tient sur deux lignes à peine dans la fenêtre ouverte.</p><button id="x" onclick="m.hidden=true">Fermer</button></div>`,
  shadow: `<div id="h"></div><script>h.attachShadow({ mode: 'open' }).innerHTML = '<style>p{letter-spacing:0}</style><section style="width:300px;height:2.4em;overflow:hidden"><p style="margin:0">Un texte qui tient sur deux lignes à peine dans son cadre.</p></section>';</script>`,
  // One line at rest, two at 200 % however it is enlarged: the frame is as high as the line.
  zoomCut: `<div id="frame" style="width:70%;height:22px;overflow:hidden">Un avis assez long pour remplir presque toute la ligne de cette page, et qui passe à la ligne suivante quand le texte grandit.</div>`,
  // As wide as it is, whatever the window: only the enlarged text comes out of it, not the zoomed page.
  zoomOne: `<div id="frame" style="width:300px;height:40px;overflow:hidden">Un texte qui tient sur deux lignes à peine dans son cadre.</div>`,
  // The other way round: its text in pixels does not grow, and the narrower window wraps it.
  zoomPage: `<div id="frame" style="font-size:16px;width:70%;height:22px;overflow:hidden">Un avis assez long pour remplir presque toute la ligne de cette page, et qui passe à la ligne suivante.</div>`,
  zoomFree: `<div style="width:70%;min-height:22px">Un avis assez long pour remplir presque toute la ligne de cette page, et qui passe à la ligne suivante quand le texte grandit.</div><label>Nom <input value="Dupont" style="font-size:1rem;width:16em"></label>`,
  // Both ways of enlarging push the end of the value out of the field.
  zoomField: `<label>Adresse <input id="f" value="Résidence des Tilleuls, bâtiment C, escalier 4, 12 rue de la République" style="font-size:1rem;width:50vw;min-width:0"></label>`,
  // Narrow, the links give way to a button that holds them: another presentation, nothing lost.
  zoomNav: `<style>#menu{display:none}@media (max-width:700px){nav a{display:none}#menu{display:inline-block}}</style>
    <nav><button id="menu" onclick="for (const a of document.querySelectorAll('nav a')) a.style.display='inline'">Menu</button> <a href="#a">Accueil</a> <a href="#b">Contact</a></nav>`,
  zoomPx: `<p style="font-size:16px">Un texte en pixels.</p><p>Un texte en unités relatives.</p>`,
  zoomOpen: `<button id="open" onclick="m.hidden=false;x.focus()">Ouvrir la fiche</button>
    <div id="m" role="dialog" aria-modal="true" aria-label="Fiche" hidden style="${LAYER};width:50vw;height:60px;overflow:hidden">
      <p style="margin:0">Un texte qui remplit presque toute la ligne de la fenêtre ouverte, sans en sortir encore.</p><button id="x" onclick="m.hidden=true">Fermer</button></div>`,
  // The page spaces its own capitals by the very value of the override: that sheet is the page's.
  own: `<style>h2 { letter-spacing: 0.12em; }</style><h2>Titre</h2>`,
};
function carousel(frame: string): string {
  return `<section aria-roledescription="carousel" aria-label="Actualités" style="width:320px"><div id="frame" style="${frame}">
      <div class="s" role="group" aria-roledescription="slide" aria-label="1"><p style="margin:0">Une première actualité dont le texte occupe trois lignes au plus dans ce cadre, pas une de plus.</p></div>
      <div class="s" role="group" aria-roledescription="slide" aria-label="2" hidden><p style="margin:0">Une seconde actualité dont le texte occupe trois lignes au plus dans ce cadre, pas une de plus.</p></div>
    </div><button id="open" onclick="for (const s of document.querySelectorAll('.s')) s.hidden = !s.hidden">Suivante</button></section>`;
}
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

describe("the four spacing values at once (#259)", () => {
  const spacing = { only: ["1.4.12"] };

  bit("names the text a fixed frame cuts, and leaves the frame that follows its text alone", async () => {
    const cut = await probe("slides", spacing);
    expect(cut.r.textSpacing.map((h) => h.selector)).toEqual(["div#frame"]);
    const { r } = await probe("flexible", spacing);
    expect(r.textSpacing).toEqual([]);
    expect(r.unsure ?? []).toEqual([]);
    expect(r.probed).toEqual(["1.4.12"]);
  });

  bit("sees the label that no longer fits its line, and nothing in the decoration beside it", async () => {
    const { r } = await probe("label", spacing);
    expect(r.textSpacing.map((h) => h.selector)).toEqual(["label"]);
  });

  bit("measures the opened window, and the button it pushes out of reach", async () => {
    const { r, after } = await probe("fiche", { ...spacing, act: "#open" });
    expect(r.textSpacing.map((h) => h.detail).join()).toMatch(/Fermer/);
    expect(after).toMatchObject({ open: true });
  });

  bit("reaches the text of a component behind its shadow root", async () => {
    const { r } = await probe("shadow", spacing);
    expect(r.textSpacing.length).toBeGreaterThan(0);
  });

  bit("takes effect where the author's own declaration says otherwise, as the reader's does", async () => {
    for (const page of ["held", "heldlayer", "heldinside"]) {
      const { r } = await probe(page, spacing);
      expect(r.textSpacing.map((h) => h.selector).join(), page).toMatch(/label|p$/);
    }
  });

  bit("measures an ordinary page whose own declarations cost it nothing, and gives them back", async () => {
    const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await tab.goto(`${origin}/heldharmless`);
      const page = () =>
        tab.evaluate(
          "document.body.innerHTML + ['h1','p'].map((s) => { const c = getComputedStyle(document.querySelector(s)); return c.letterSpacing + c.lineHeight + c.marginBottom; })",
        );
      const before = await page();
      const r = await runLiveProbes(tab, { ...spacing, lang: "en" });
      expect([r.probed, r.textSpacing, r.skipped]).toEqual([["1.4.12"], [], []]);
      await tab.waitForTimeout(1100);
      expect(await page()).toBe(before);
    } finally {
      await tab.close();
    }
  });

  bit("clears nothing where a text shown never took it, and says which; one nobody sees costs nothing", async () => {
    const { r } = await probe("heldhost", spacing);
    expect(r.probed).toEqual([]);
    expect(r.skipped?.[0]?.why).toMatch(/did not take effect on 1 text.*x-texte/);
    expect((await probe("heldhidden", spacing)).r.probed).toEqual(["1.4.12"]);
  });

  bit("gives the page back as it was, its own stylesheet included, even when the measure fails", async () => {
    for (const fail of [false, true]) {
      const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        await tab.goto(`${origin}/own`);
        const styles = () =>
          tab.evaluate(
            "[document.querySelectorAll('style').length, getComputedStyle(document.body).letterSpacing, getComputedStyle(document.querySelector('h2')).letterSpacing].join()",
          );
        const before = await styles();
        const evaluate = tab.evaluate.bind(tab);
        if (fail) tab.evaluate = (s: string) => (s.includes("the text-spacing baseline was not recorded") ? Promise.reject(new Error("gone")) : evaluate(s));
        const r = await runLiveProbes(tab, { only: ["1.4.12"], lang: "en" });
        tab.evaluate = evaluate;
        expect(r.probed, String(fail)).toEqual(fail ? [] : ["1.4.12"]);
        expect(await styles(), String(fail)).toBe(before);
      } finally {
        await tab.close();
      }
    }
  });

  bit("a replayed journey measures each slide, and keeps the picture of the one that is cut", async () => {
    const at = await replay(open("slides"), origin);
    for (const n of [0, 1]) {
      const snap = readSnapshot(at[n]!)!;
      expect(snap.probes!.textSpacing!.length, String(n)).toBeGreaterThan(0);
      expect(readFileSync(join(at[n]!, "screen-spacing.png")).length, String(n)).toBeGreaterThan(1000);
    }
    const { findings } = runAudit({ inputs: [at[1]!] });
    expect(findings.some((f) => f.ruleId === "dyn-text-spacing" && f.criteriaId === "1.4.12")).toBe(true);
    const sound = await replay(open("flexible"), origin);
    expect(runAudit({ inputs: [sound[0]!] }).criteria.find((c) => c.id === "1.4.12")!.status, "its second slide was never shown").toBe("manual");
    expect(runAudit({ inputs: [sound[0]!, sound[1]!] }).criteria.find((c) => c.id === "1.4.12")!.status).toBe("C");
    expect(() => readFileSync(join(sound[1]!, "screen-spacing.png"))).toThrow();
  });
});

describe("the text at 200 % (#267)", () => {
  const zoom = { only: ["1.4.4"] };

  bit("names what both ways of enlarging cut, and says how each was done", async () => {
    const { r, after } = await probe("zoomCut", zoom);
    expect(r.reflowZoom.map((h) => h.selector)).toEqual(["div#frame"]);
    expect(r.reflowZoom[0]!.detail).toContain("enlarged to 200 %");
    expect(r.zoom).toEqual({ text: { factor: 2, lost: 1, fixed: 0 }, page: { factor: 2, lost: 1, width: 640, height: 400 } });
    expect(after.width).toBe(1280);
  });

  bit("finds the value that no longer fits its field", async () => {
    const { r } = await probe("zoomField", zoom);
    expect(r.reflowZoom.map((h) => h.selector)).toEqual(["input#f"]);
  });

  // RGAA 10.4.1 is met as soon as ONE way loses nothing: the finding has to say what the other did,
  // and what only the zoomed page cuts is no finding at all.
  bit("tells the two ways apart when one of them keeps it all", async () => {
    const text = await probe("zoomOne", zoom);
    expect(text.r.zoom).toMatchObject({ text: { lost: 1 }, page: { lost: 0 } });
    expect(text.r.reflowZoom).toMatchObject([
      { selector: "div#frame", detail: expect.stringMatching(/The page zoomed to 200 % \(window 640×400px\) loses nothing/) },
    ]);
    const page = await probe("zoomPage", zoom);
    expect(page.r.zoom).toMatchObject({ text: { lost: 0, fixed: 1 }, page: { lost: 1 } });
    expect(page.r.reflowZoom).toEqual([]);
    expect(page.r.unsure).toMatchObject([
      { sc: "1.4.4", selector: "div#frame", detail: expect.stringMatching(/enlarged alone loses nothing; 1 text\(s\) in pixels did not grow/) },
    ]);
  });

  bit("has nothing to say of a page that gives its text room, nor of a menu that takes another form", async () => {
    for (const page of ["zoomFree", "zoomNav"]) {
      const { r } = await probe(page, zoom);
      expect([r.reflowZoom, r.unsure ?? [], r.probed], page).toEqual([[], [], ["1.4.4"]]);
    }
  });

  bit("counts the texts in pixels the first way leaves as they were", async () => {
    expect((await probe("zoomPx", zoom)).r.zoom!.text.fixed).toBe(1);
  });

  bit("does not read the 320px window: what only that width cuts is none of its business, and the other way round", async () => {
    const narrow = await probe("cut", { act: "#open", only: ["1.4.4", "1.4.10"] });
    expect(narrow.r.reflowZoom).toEqual([]);
    expect(narrow.r.reflowLost!.length).toBeGreaterThan(0);
  });

  bit("gives the root element back to the attribute, even when the measure fails", async () => {
    for (const fail of [false, true]) {
      const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        await tab.goto(`${origin}/zoomPx`);
        await tab.evaluate("document.documentElement.setAttribute('style', 'color: rgb(1, 2, 3)')");
        const evaluate = tab.evaluate.bind(tab);
        if (fail) tab.evaluate = (s: string) => (s.includes("the page was not measured before the stress") ? Promise.reject(new Error("gone")) : evaluate(s));
        const r = await runLiveProbes(tab, { only: ["1.4.4"], lang: "en" });
        tab.evaluate = evaluate;
        expect(r.probed, String(fail)).toEqual(fail ? [] : ["1.4.4"]);
        expect(await tab.evaluate("[innerWidth, document.documentElement.getAttribute('style')].join()"), String(fail)).toBe("1280,color: rgb(1, 2, 3)");
      } finally {
        await tab.close();
      }
    }
  });

  bit("a replayed journey measures the opened window, and keeps its picture", async () => {
    const at = await replay(open("zoomOpen"), origin);
    const probes = readSnapshot(at[1]!)!.probes!;
    expect(probes.reflowZoom!.map((h) => h.detail).join()).toContain("Fermer");
    expect(probes.zoom!.page).toMatchObject({ width: 640 });
    expect(readFileSync(join(at[1]!, "screen-zoom.png")).length).toBeGreaterThan(1000);
    expect(runAudit({ inputs: [at[1]!] }).findings.some((f) => f.ruleId === "dyn-reflow-zoom")).toBe(true);
  });
});

describe("the reference site, its search window opened", () => {
  bit("is cut in the variant that has the defect, whole in the other", async () => {
    const site = loadReference();
    const accueil = JSON.parse(readFileSync(join(site.dir, "site", ".ultra11y", "journeys", "accueil.json"), "utf8")) as Journey;
    for (const variant of ["a", "b"]) {
      const at = await replay({ ...accueil, name: `site-${variant}`, steps: accueil.steps.slice(0, 3) }, `${reference!.origin}/${variant}/`);
      const probes = readSnapshot(at[3]!)!.probes!;
      expect((probes.reflowLost ?? []).map((h) => h.selector).join(), variant).toMatch(variant === "b" ? /^button/ : /^$/);
      expect(rgaa([at[3]!], "10.11").status, variant).not.toBe("C");
      expect((probes.textSpacing ?? []).length > 0, `${variant}: the cards and the opening hours under the spacing`).toBe(variant === "b");
      expect((probes.reflowZoom ?? []).map((h) => h.selector).join(), `${variant}: the opening hours at 200 %`)[variant === "b" ? "toContain" : "toBe"](
        variant === "b" ? "horaires" : "",
      );
    }
  });
});
