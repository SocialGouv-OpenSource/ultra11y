// THE MEDIA AND SCREEN-READER PROBES AGAINST REAL CHROMIUM (#208).
//
// The pure halves are pinned in tests/media-probe.test.ts and tests/screen-reader.test.ts. This
// runs the browser halves on pages built for the purpose: a full-viewport square alternating black
// and white six times a second must come out OVER the general flash threshold, a slow fade and a
// still page must not, a video's track must be listed as the browser loaded it with the
// transcript link beside it, and the tree a reader is handed must name a disclosure's state and
// join each node to the element the snapshot serializes.
//
// It needs Chromium, so it lives in the browser tier (vitest.browser.config.ts); it skips where
// none can launch — unless ULTRA11Y_REQUIRE_BROWSER=1, where a skip would be a green lie.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { SUBJECTS } from "../src/adjudicate-subjects.js";
import { COLLECT_SNAPSHOT, ELEMENT_WALK } from "../src/collector.js";
import { probeMedia } from "../src/media.js";
import { parseSource } from "../src/parse/source.js";
import { focusSetupExpr, probeKeyboardTrapRing, runLiveProbes } from "../src/probes.js";
import { announce, captureAxTree } from "../src/screen-reader.js";
import type { BoxEntry, RenderSignals, StyleEntry } from "../src/types.js";

let browser: any;
beforeAll(async () => {
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch();
  } catch {
    browser = undefined;
  }
  if (process.env.ULTRA11Y_REQUIRE_BROWSER === "1" && !browser)
    throw new Error("ultra11y: ULTRA11Y_REQUIRE_BROWSER=1 but no Chromium could be launched — the capture probes did not run.");
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

async function onPage<T>(html: string, run: (page: unknown) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const page = await context.newPage();
  try {
    await page.setContent(html, { waitUntil: "load" });
    return await run(page);
  } finally {
    await context.close();
  }
}

const page = (body: string, head = "") => `<!doctype html><html lang="fr"><head><title>Essai</title>${head}</head><body>${body}</body></html>`;

describe("the flash measure on a real viewport recording", () => {
  it("calls a full-viewport black/white alternation at 6 Hz over the general flash threshold", async () => {
    if (!browser) return;
    const css = `<style>html,body{margin:0;height:100%}#f{position:fixed;inset:0;background:#000;animation:fl 166ms steps(1) infinite}@keyframes fl{50%{background:#fff}}</style>`;
    const media = await onPage(page('<div id="f"></div>', css), (p) => probeMedia(p, { flash: true }));
    expect(media?.flash?.fps, JSON.stringify(media?.flash)).toBeGreaterThanOrEqual(20);
    expect(media?.flash?.outcome, JSON.stringify(media?.flash)).toBe("over-threshold");
    expect(media?.flash?.maxFlashesPerSecond).toBeGreaterThan(3);
    // The running CSS animation is inventoried as something that can flash.
    expect(media?.items.map((m) => `${m.kind}:${m.selector}`)).toContain("animated:div#f");
  });

  it("sees no flash on a still page, and none in a slow two-second fade", async () => {
    if (!browser) return;
    const still = await onPage(page("<main><h1>Calme</h1><p>Rien ne bouge.</p></main>"), (p) => probeMedia(p, { flash: true }));
    expect(still?.flash?.outcome).toBe("none");
    expect(still?.items).toEqual([]);
    const css = `<style>#f{position:fixed;inset:0;animation:fade 2s linear infinite alternate}@keyframes fade{from{background:#000}to{background:#fff}}</style>`;
    const fade = await onPage(page('<div id="f"></div>', css), (p) => probeMedia(p, { flash: true }));
    expect(["none", "below-threshold"]).toContain(fade?.flash?.outcome);
  });

  it("records the inventory only, and says so, when the flash measure is off", async () => {
    if (!browser) return;
    const media = await onPage(page("<main><p>État de parcours.</p></main>"), (p) => probeMedia(p, { flash: false }));
    expect(media?.flash).toBeUndefined();
    expect(media?.flashSkipped).toMatch(/journey state/);
  });
});

describe("the media inventory", () => {
  it("lists a video with its track, as the browser loaded it, and the transcript link beside it", async () => {
    if (!browser) return;
    const vtt = "data:text/vtt;charset=utf-8,WEBVTT%0A%0A00:00.000 --> 00:01.000%0ABonjour";
    const html = page(
      `<main><h1>Présentation</h1><figure><video id="film" controls aria-describedby="resume"><track kind="captions" srclang="fr" label="Français" src="${vtt}" default></video><figcaption>Le service en une minute</figcaption></figure><p id="resume">Résumé de la vidéo.</p><p><a href="/transcription">Transcription textuelle</a></p></main>`,
    );
    const media = await onPage(html, async (p) => {
      // Give the default track the time to load.
      await (p as { waitForTimeout: (ms: number) => Promise<void> }).waitForTimeout(300);
      return probeMedia(p, { flash: false });
    });
    const video = media?.items.find((m) => m.tag === "video");
    expect(video).toMatchObject({ kind: "temporal", selector: "video#film", controls: true });
    expect(video?.tracks).toEqual([expect.objectContaining({ kind: "captions", srclang: "fr", label: "Français", default: true })]);
    expect(video?.companions.map((c) => c.via)).toEqual(expect.arrayContaining(["aria-describedby", "figcaption", "adjacent-link"]));
    expect(video?.companions.find((c) => c.via === "adjacent-link")).toMatchObject({ text: "Transcription textuelle", href: "/transcription" });
    expect(typeof video?.i).toBe("number");
  });
});

describe("the accessibility tree a screen reader is handed", () => {
  it("names the disclosure's state, the field's required and invalid states, and joins each node to its element", async () => {
    if (!browser) return;
    const html = page(
      `<main><h1>Contact</h1><button type="button" id="menu" aria-expanded="false" onclick="this.setAttribute('aria-expanded', this.getAttribute('aria-expanded') === 'true' ? 'false' : 'true')">Rubriques</button><form><label for="c">Courriel</label><input id="c" type="email" required value="pas-une-adresse"></form></main>`,
    );
    const { before, after, tags } = await onPage(html, async (p) => {
      const pg = p as { evaluate: (s: string) => Promise<unknown>; click: (s: string) => Promise<void> };
      const tags = (await pg.evaluate(`(${ELEMENT_WALK})(document).map((e) => e.localName)`)) as string[];
      const before = await captureAxTree(pg);
      await pg.click("#menu");
      const after = await captureAxTree(pg);
      return { before, after, tags };
    });
    const said = announce(before).entries;
    expect(said.map((e) => e.text)).toEqual(expect.arrayContaining(['heading level 1 "Contact"', 'button "Rubriques", collapsed']));
    const field = said.find((e) => e.role === "textbox");
    expect(field?.name).toBe("Courriel");
    expect(field?.states).toEqual(expect.arrayContaining(["required", "invalid"]));
    // Every joined node's tag is the tag the snapshot's own walk finds at that ordinal.
    for (const e of said.filter((x) => x.i !== undefined)) expect(tags[e.i!], e.text).toBe(e.tag);
    expect(announce(after).entries.map((e) => e.text)).toContain('button "Rubriques", expanded');
  });
});

describe("a state by colour alone, as Chromium draws it (#265)", () => {
  /** What the judge of 3.1 is told of each current dot, in document order. */
  const told = (css: string, body: string) =>
    onPage(
      page(
        body,
        `<style>div{display:flex;gap:8px}.dot{width:24px;height:24px;padding:0;border:0;border-radius:50%;background:#bbb}.active{background:#b00020}${css}</style>`,
      ),
      async (p) => {
        const raw = (await (p as { evaluate: (s: string) => Promise<unknown> }).evaluate(COLLECT_SNAPSHOT)) as {
          dom: string;
          css: RenderSignals["css"];
          styles: { entries: StyleEntry[] };
          boxes: { entries: BoxEntry[] };
        };
        const doc = parseSource(raw.dom, "dom.html");
        doc.signals = {
          css: raw.css,
          styles: new Map(raw.styles.entries.map((e) => [e.i, e])),
          boxes: new Map(raw.boxes.entries.map((e) => [e.i, e])),
        } as RenderSignals;
        return SUBJECTS.colourState!([doc]).map((x) => x.ev.note ?? "");
      },
    );
  const dots = (inside = "") =>
    `<div><button class="dot active" aria-current="true"><span class="sr">En cours</span>${inside}</button> <button class="dot"><span class="sr">Deux</span></button> <button class="dot"><span class="sr">Trois</span></button></div>`;
  const SR = ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}";

  it("sees the colour alone, and the square, the tick and the number that make it more than a colour", async () => {
    if (!browser) return;
    expect((await told(SR, dots()))[0]).toMatch(/by its COLOUR ONLY \(background rgb\(176, 0, 32\) instead of rgb\(187, 187, 187\)\): /);
    expect((await told(`${SR}.active{border-radius:0}`, dots()))[0]).toContain("corner radius 0px instead of 50%");
    expect((await told(`${SR}.active::after{content:"✓"}`, dots()))[0]).toContain("a pseudo-element on one of the two only");
    expect((await told(SR, dots("1")))[0]).toContain('its visible text ("1" / "")');
  });
});

describe("an open dialog", () => {
  type Pg = { evaluate: (s: string) => Promise<unknown> };
  const DIALOGS = '<main><a href="/a">Accueil</a><dialog id="un"><button>Un</button></dialog><dialog id="deux"><button>Deux</button></dialog></main>';

  it("records which ones are modal, by their place in the document, and nothing when none is open", async () => {
    if (!browser) return;
    const modals = (act: string) =>
      onPage(page(DIALOGS), async (p) => {
        await (p as Pg).evaluate(act);
        const { modals } = (await (p as Pg).evaluate(COLLECT_SNAPSHOT)) as { modals?: number[] };
        const tags = (await (p as Pg).evaluate(`(${ELEMENT_WALK})(document).map((e) => e.id)`)) as string[];
        return modals?.map((i) => tags[i]);
      });
    expect(await modals("0")).toBeUndefined();
    expect(await modals("document.getElementById('un').show()")).toEqual([]);
    expect(await modals("document.getElementById('un').show(); document.getElementById('deux').showModal()")).toEqual(["deux"]);
  });

  it("with one control holds the focus without being a trap; with two, a control that keeps Tab is one", async () => {
    if (!browser) return;
    const held = (buttons: string) =>
      onPage(
        page(
          `<main><a href="/a">Accueil</a><a href="/b">Agenda</a></main><div role="dialog" aria-modal="true" aria-label="Avis" onkeydown="if (event.key === 'Tab') event.preventDefault()">${buttons}</div><script>document.querySelector('[role=dialog] button').focus()</script>`,
        ),
        (p) => probeKeyboardTrapRing(p),
      );
    expect(await held('<button type="button">Fermer</button>')).toEqual({ hits: [], complete: true });
    expect((await held('<button type="button">Fermer</button><button type="button">Suite</button>')).hits).toHaveLength(1);
  });
});

// #260 — the Tab key goes round the page, and each control is compared with itself at rest.
describe("the focus the keyboard gives (#260)", () => {
  const CSS = `<style>
    .rien { outline: none } .nul { outline-width: 0 }
    .fond { outline: none } .fond:focus-visible { background: #036; color: #fff }
    .carte { padding: 4px } .carte button { outline: none } .carte:focus-within { outline: 3px solid #036 }
    .avant { outline: none; position: relative } .avant:focus::before { content: ''; position: absolute; inset: -4px; border: 2px solid #036 }
    .image { outline: none } .image:focus img { outline: 3px solid #036 }
    .trait { position: relative; outline: none } .trait::after { content: ''; position: absolute; left: 0; bottom: 0; height: 2px; width: 0; background: #036 } .trait:focus::after { width: 100% }
    .large { outline: none; width: 80px } .large:focus { width: 200px }
    .lent { outline: 3px solid transparent; transition: outline-color 2s } .lent:focus { outline-color: #036 }
    .cadre { overflow: hidden; width: 120px; height: 40px } .cadre button { display: block; width: 100%; height: 100%; border: 0; background: #eee }
  </style>`;
  const IMG = `<img alt="Accueil" width="20" height="20" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">`;
  const walk = (body: string, opts: { click?: string; maxFocusables?: number } = {}) =>
    onPage(page(body, CSS), async (p) => {
      if (opts.click) await (p as { click: (s: string) => Promise<void> }).click(opts.click);
      return runLiveProbes(p, { only: ["2.4.7"], lang: "en", ...(opts.maxFocusables ? { limits: { maxFocusables: opts.maxFocusables } } : {}) });
    });
  const at = (hits: { selector: string }[] | undefined) => (hits ?? []).map((h) => h.selector);

  it("finds the buttons drawn the same with and without the focus, and says at which stop and how they look", async () => {
    if (!browser) return;
    const r = await walk(`<button id="a" class="rien">Un</button><p></p><button id="b" class="nul">Deux</button><p></p><button id="c">Trois</button>`);
    expect(at(r.focusVisible)).toEqual(["button#a", "button#b"]);
    expect(r.focusVisible[1]!.detail).toMatch(/no visible change.*Tab stop 2.*outline: none; box-shadow: none; border: 2px outset/);
    expect(r.focusVisible[1]!.html).not.toContain("data-u11y");
    expect(r.probed).toEqual(["2.4.7"]);
  });

  it("accepts an indicator wherever the author draws it, and the browser's own", async () => {
    if (!browser) return;
    const r =
      await walk(`<input autofocus aria-label="Nom"><button>Natif</button><button class="fond">Fond</button><div class="carte"><button>Parent</button></div>
      <button class="avant">Pseudo</button><a class="image" href="/">${IMG}</a><button class="lent">Lent</button><p><a class="trait" href="/t">Trait</a></p><input class="large" aria-label="Large">`);
    expect([at(r.focusVisible), r.unsure ?? [], r.probed]).toEqual([[], [], ["2.4.7"]]);
  });

  // What draws a ring may be there all along, and be seen only when the focus comes (or never).
  const BOX = `content: ''; position: absolute; inset: -4px; outline: 3px solid #036`;
  const STAGED = `<style>
    button { position: relative; outline: none; margin: 12px } button:focus { outline: none } .cut { overflow: hidden }
    .visible::after { ${BOX}; visibility: hidden } .visible.on:focus::after { visibility: visible }
    .clip::after { ${BOX}; clip-path: inset(50%) } .clip.on:focus::after { clip-path: none }
    .rect::after { ${BOX}; clip: rect(0 0 0 0) } .rect.on:focus::after { clip: auto }
    .sides::after { ${BOX}; clip-path: inset(0 100% 0 0) } .sides.on:focus::after { clip-path: inset(-4px) }
    .scale::after { ${BOX}; scale: 0 } .scale.on:focus::after { scale: 1 }
    .matrix::after { ${BOX}; transform: scaleX(0) } .matrix.on:focus::after { transform: none }
    .opacity::after { ${BOX}; opacity: 0 } .opacity.on:focus::after { opacity: 1 }
    .none i::after { ${BOX}; display: none } .none.on:focus i::after { display: block }
    .width i::after { content: ''; position: absolute; left: 0; bottom: 0; height: 3px; width: 0; background: #036 } .width.on:focus i::after { width: 100% }
    .slide::after { content: ''; position: absolute; left: -100%; bottom: 0; height: 3px; width: 100%; background: #036 } .slide.on:focus::after { left: 0 }
    .mark::before { content: '○'; font-family: monospace; display: inline-block; width: 1em } .mark.on:focus::before { content: '●' }
    .bar i { position: absolute; left: 0; right: 0; bottom: 0; height: 3px } .bar.on:focus i { background: #036 }
    .off:focus::after, .off:focus i::after { outline-color: #c00; background: #c00 } .visible.off:focus::after { left: 4px; width: 20px }
    .shadow:focus { box-shadow: 0 0 0 0 #fff, 0 0 0 0 #036, 0 0 #0000 } .clear:focus { outline: 3px solid rgb(0 51 102 / 0); border-color: buttonborder }
    .tint::after { content: '' } .tint:focus::after { color: #c00 } .unboxed { display: contents } .unboxed:focus-within { outline: 3px solid #036 }
  </style>`;
  const WAYS = ["visible", "clip", "rect", "sides", "scale", "matrix", "opacity", "none", "width"];

  it("sees what the focus reveals, whatever hid it until then", async () => {
    if (!browser) return;
    const ways = [...WAYS, "slide cut", "mark", "bar"];
    const r = await walk(`${STAGED}${ways.map((w) => `<p><button class="${w} on"><i>${w}</i></button></p>`).join("")}<button id="rien">Rien</button>`);
    expect([at(r.focusVisible), r.unsure ?? [], r.probed]).toEqual([["button#rien"], [], ["2.4.7"]]);
  });

  it("still finds the ring that stays hidden, even when the focus changes its style", async () => {
    if (!browser) return;
    const ways = [...WAYS, "shadow", "clear", "tint"];
    const r = await walk(
      `${STAGED}${ways.map((w) => `<p><button id="${w}" class="${w} off"><i>${w}</i></button></p>`).join("")}<p class="unboxed"><button id="box">Boîte</button></p>`,
    );
    expect(at(r.focusVisible)).toEqual([...ways, "box"].map((w) => `button#${w}`));
  });

  it("looks for the ring of a hidden checkbox on what stands for it, never on the checkbox itself", async () => {
    if (!browser) return;
    const hidden = `style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)"`;
    const css = `<style>.case:focus + span { outline: 3px solid #036 }</style>`;
    const r = await walk(`${css}<label id="a"><input type="checkbox" class="case" ${hidden}><span>Dessinée</span></label><p></p>
      <label id="b"><input type="checkbox" ${hidden}><span>Sans rien</span></label><p></p>
      <p><input type="checkbox" id="c" ${hidden}><label id="d" for="c">Sans rien</label></p>`);
    expect(at(r.focusVisible)).toEqual(["label#b", "label#d"]);
  });

  it("does not take the ring the previous control is losing for the one of this control", async () => {
    if (!browser) return;
    const r = await walk(`<div><button class="lent">Un</button><button id="b" class="rien">Deux</button></div>`);
    expect(at(r.focusVisible)).toEqual(["button#b"]);
  });

  it("tells a ring that something cuts, and an element nothing shows, from a missing indicator", async () => {
    if (!browser) return;
    const r = await walk(
      `<div class="cadre"><button id="a">Cadre</button></div><div style="overflow:clip;width:200px;height:30px;position:relative"><a id="b" class="rien" href="/b" style="position:absolute;left:400px">Hors de vue</a></div>`,
    );
    expect(at(r.focusVisible)).toEqual([]);
    expect(r.unsure).toMatchObject([
      { sc: "2.4.7", selector: "button#a", detail: expect.stringMatching(/div\.cadre.*cut it on all four sides/) },
      { sc: "2.4.7", selector: "a#b", detail: expect.stringMatching(/nothing shows this element/) },
    ]);
  });

  it("measures the controls of the opened window and of a carousel, in the order Tab takes", async () => {
    if (!browser) return;
    const modal = await walk(
      `<button id="open" onclick="m.showModal()">Ouvrir</button><dialog id="m"><button id="x" class="rien">Valider</button><button>Fermer</button></dialog>`,
      { click: "#open" },
    );
    expect(at(modal.focusVisible)).toEqual(["button#x"]);
    const slides = await walk(
      `<section aria-roledescription="carousel" aria-label="Actualités"><button id="p">Précédente</button><button id="n" class="rien">Suivante</button><a id="l" class="rien" href="/1">${IMG}</a></section>`,
    );
    expect(slides.focusVisible.map((h) => `${h.msg!.params.stop} ${h.selector}`)).toEqual(["2 button#n", "3 a#l"]);
  });

  it("stopped early, speaks for what it crossed and clears nothing", async () => {
    if (!browser) return;
    const r = await walk(`<button>Un</button><button>Deux</button><button class="rien">Trois</button>`, { maxFocusables: 2 });
    expect([at(r.focusVisible), r.probed]).toEqual([[], []]);
    expect(r.skipped).toMatchObject([{ sc: "2.4.7", why: expect.stringMatching(/at 2 focusable elements.*of the 3 this page shows/) }]);
  });
});

// What moves by itself, what a component keeps in its root, and what a probe leaves behind: the
// measure has to say what the browser drew, and to say so when it could not look.
describe("the focus of what moves, and of what a component holds", () => {
  const MOVES = `<style>
    @keyframes tourne { from { transform: rotate(0deg) } to { transform: rotate(360deg) } }
    @keyframes bat { from { background-color: #fff } to { background-color: #036 } }
    @keyframes arrive { from { opacity: 0; transform: translateY(20px) } to { opacity: 1; transform: none } }
    @keyframes couvre { from { outline: 3px solid #fff } to { outline: 3px solid #eee } }
    @keyframes suit { from { opacity: .9 } to { opacity: 1 } }
    button { outline: none }
    .bat { animation: bat .3s linear infinite } .tourne::before { content: '*'; display: inline-block; animation: tourne .4s linear infinite }
    .anneau:focus { outline: 3px solid #036 } .arrive { animation: arrive 3s both } .eveil:focus { animation: bat .3s linear infinite }
    .couvre { animation: couvre .3s linear infinite } .couvre:focus { outline: 3px solid #036 }
    .defile { animation: suit linear both; animation-timeline: scroll() }
  </style>`;
  const ring = (body: string, opts: { only?: string[]; before?: string; maxFocusables?: number } = {}) =>
    onPage(page(body, MOVES), async (p: any) => {
      if (opts.before) await p.evaluate(opts.before);
      return runLiveProbes(p, { only: opts.only ?? ["2.4.7"], lang: "en" });
    });
  const at = (hits: { selector: string }[] | undefined) => (hits ?? []).map((h) => h.selector);
  const open = (host: string, html: string, mode = "open") =>
    `<script>document.querySelector('${host}').attachShadow({ mode: '${mode}' }).innerHTML = ${JSON.stringify(html)};</script>`;

  it("sees the ring of a control that is animated for another reason", async () => {
    if (!browser) return;
    const r = await ring(
      `<button class="bat anneau">Un</button><button class="tourne anneau">Deux</button><button class="arrive anneau">Trois</button><button class="eveil">Quatre</button>`,
    );
    expect([at(r.focusVisible), r.unsure ?? [], r.probed]).toEqual([[], [], ["2.4.7"]]);
  });

  it("still finds an animated control that shows nothing, or whose animation draws over its ring", async () => {
    if (!browser) return;
    const r = await ring(
      `<button id="a" class="bat">Un</button><button id="b" class="tourne">Deux</button><button id="c" class="arrive">Trois</button><button id="d" class="couvre">Quatre</button>`,
    );
    expect([at(r.focusVisible), r.probed]).toEqual([["button#a", "button#b", "button#c", "button#d"], ["2.4.7"]]);
  });

  it("accuses nothing of what only a scroll moves, unless its ring is seen", async () => {
    if (!browser) return;
    const long = `<div style="height:3000px"></div>`;
    const r = await ring(`<button class="defile">Un</button>${long}`);
    expect([at(r.focusVisible), r.probed]).toEqual([[], []]);
    expect(r.skipped).toMatchObject([{ sc: "2.4.7", why: expect.stringMatching(/follows the scroll.*not measured/) }]);
  });

  it("leaves every animation where it was", async () => {
    if (!browser) return;
    const left = await onPage(page(`<button class="bat">Un</button><button class="arrive">Deux</button>`, MOVES), async (p: any) => {
      await p.evaluate(
        "window.ended = []; document.addEventListener('animationend', (e) => ended.push(e.animationName)); document.getAnimations().forEach((a) => a.finished.then(() => ended.push('finished')))",
      );
      await runLiveProbes(p, { only: ["2.4.7"] });
      return p.evaluate("[ended, document.getAnimations().map((a) => a.animationName + ' ' + a.playState)]");
    });
    expect(left).toEqual([[], ["bat running", "arrive running"]]);
  });

  it("measures the controls a component keeps in its open root, and names where they are", async () => {
    if (!browser) return;
    const r = await ring(
      `<a href="/a" class="anneau">Lien</a><x-carte></x-carte>${open("x-carte", `<style>button{outline:none}.vu:focus{outline:3px solid #036}</style><button id="nu">Un</button><button class="vu">Deux</button>`)}`,
    );
    expect([at(r.focusVisible), r.probed]).toEqual([["x-carte >>> button#nu"], ["2.4.7"]]);
    expect(at(r.tabStops)).toEqual(["a.anneau", "x-carte >>> button#nu", "x-carte >>> button.vu"]);
  });

  it("finds the indicator a component draws around what is put in its slot", async () => {
    if (!browser) return;
    const r = await ring(
      `<x-champ><button>Un</button></x-champ>${open("x-champ", `<style>.cadre:focus-within{outline:3px solid #036}</style><div class="cadre"><span><slot></slot></span></div>`)}`,
    );
    expect([at(r.focusVisible), r.probed]).toEqual([[], ["2.4.7"]]);
  });

  // RGAA 10.7.1 takes any visible style of the author, wherever it is drawn.
  it("finds the indicator the component itself draws, however deep the control is in it or in its slot", async () => {
    if (!browser) return;
    const deep = (n: number, html: string) => "<div>".repeat(n) + html + "</div>".repeat(n);
    const ringed = `<style>:host { display: inline-block } :host(:focus-within) { outline: 3px solid #036 } button { outline: none }</style>`;
    const inside = await ring(`<x-action></x-action>${open("x-action", ringed + deep(20, "<button>Ok</button>"))}`);
    expect([at(inside.focusVisible), inside.unsure ?? [], inside.probed]).toEqual([[], [], ["2.4.7"]]);
    const nested = await ring(
      `<x-dehors></x-dehors>${open("x-dehors", `${ringed}${deep(5, "<x-dedans></x-dedans>")}`)}<script>document.querySelector('x-dehors').shadowRoot.querySelector('x-dedans').attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(`<style>button{outline:none}</style>${deep(5, "<button>Ok</button>")}`)}</script>`,
    );
    expect([at(nested.focusVisible), nested.unsure ?? []]).toEqual([[], []]);
    const slotted = await ring(`<x-fente>${deep(6, "<button>Ok</button>")}</x-fente>${open("x-fente", `${ringed}<slot></slot>`)}`);
    expect([at(slotted.focusVisible), slotted.unsure ?? []]).toEqual([[], []]);
  });

  it("leaves to judge what only a box far around draws, and still accuses the control nothing is drawn for", async () => {
    if (!browser) return;
    const deep = (attrs: string) => `<div ${attrs}>${"<div>".repeat(7)}<button>Un</button>${"</div>".repeat(7)}</div>`;
    const far = await ring(`<style>#zone:focus-within { background: #eef }</style>${deep('id="zone"')}`);
    expect(at(far.focusVisible)).toEqual([]);
    expect(far.unsure).toMatchObject([{ sc: "2.4.7", detail: expect.stringMatching(/div#zone, much further out/) }]);
    const none = await ring(deep(""));
    expect([none.focusVisible.length, none.unsure ?? [], none.probed]).toEqual([1, [], ["2.4.7"]]);
  });

  it("does not cost more than a few milliseconds a control on a page with many of them, deep down", async () => {
    if (!browser) return;
    const cell = `${"<div>".repeat(40)}<button class="anneau">Un</button>${"</div>".repeat(40)}`;
    const ms = await onPage(page(`<main>${cell.repeat(120)}</main>`, MOVES), async (p: any) => {
      const started = Date.now();
      await p.evaluate(focusSetupExpr());
      return Date.now() - started;
    });
    expect(ms).toBeLessThan(4_000);
  });

  it("finds a trap and a covered control in an open root", async () => {
    if (!browser) return;
    const trap = await ring(
      `<a href="/a">Lien</a><x-piege></x-piege><a href="/b">Suite</a>${open("x-piege", `<input id="t" aria-label="Code"><button>Ok</button>`)}`,
      {
        only: ["2.1.2"],
        before: "document.querySelector('x-piege').shadowRoot.getElementById('t').addEventListener('keydown', (e) => e.key === 'Tab' && e.preventDefault())",
      },
    );
    expect(at(trap.keyboardTrap)).toEqual(["x-piege >>> input#t"]);
    const under = await ring(
      `<x-menu style="position:absolute;top:10px;left:10px"></x-menu><div id="bar" style="position:fixed;inset:0 0 auto 0;height:200px;background:#fff"></div>${open("x-menu", `<button id="b">Ouvrir</button>`)}`,
      { only: ["2.4.11"] },
    );
    expect(under.focusObscured).toMatchObject([{ selector: "x-menu >>> button#b", detail: expect.stringContaining("div#bar") }]);
  });

  it("clears no ring that goes through a closed root or a frame, whatever else the page holds", async () => {
    if (!browser) return;
    const frame = `<iframe title="Plan" srcdoc="<button>Dedans</button>"></iframe>`;
    const shut = `<x-clos></x-clos>${open("x-clos", "<button>Un</button><button>Deux</button>", "closed")}`;
    for (const [name, body] of Object.entries({
      frame,
      shut,
      tabbed: shut.replace("<x-clos>", `<x-clos tabindex="0" class="anneau">`),
      both: `<button class="anneau">Un</button>${frame}`,
    })) {
      const r = await ring(body, { only: ["2.4.7", "2.1.2"] });
      expect([name, r.probed.includes("2.4.7")]).toEqual([name, false]);
      expect(r.skipped!.find((s) => s.sc === "2.4.7")!.why, name).toMatch(/never matched \(first: (iframe|x-clos)/);
      expect(r.keyboardTrap, `${name}: what cannot be seen is accused of nothing`).toEqual([]);
    }
  });

  it("calls whole the ring of a page where Tab stops nowhere", async () => {
    if (!browser) return;
    const r = await ring(`<h1>Mentions</h1><p>Du texte, et rien d'autre.</p>`, { only: ["2.4.7", "2.4.11", "2.1.2"] });
    expect([r.probed, r.skipped]).toEqual([["2.4.7", "2.4.11", "2.1.2"], []]);
  });
});

describe("the text at 200 %, whatever the size the page gives its root", () => {
  const LIRE = `<p id="cadre" style="margin:0;width:15em;height:1.3em;line-height:1.2;overflow:hidden;font-size:1em">Un texte tout juste entier</p>`;
  const size = "(() => { const s = window.sizes; return [Math.max(...s), document.documentElement.getAttribute('style')]; })()";
  const zoom = (head: string, attr = "") =>
    onPage(`<!doctype html><html lang="fr"${attr}><head><title>Essai</title><style>${head}</style></head><body>${LIRE}</body></html>`, async (p: any) => {
      await p.evaluate(
        "window.sizes = []; new ResizeObserver(() => sizes.push(parseFloat(getComputedStyle(document.documentElement).fontSize))).observe(document.getElementById('cadre'))",
      );
      const before = await p.evaluate("parseFloat(getComputedStyle(document.documentElement).fontSize)");
      const r = await runLiveProbes(p, { only: ["1.4.4"] });
      const [max, style] = await p.evaluate(size);
      return { factor: max / before, style, fixed: r.zoom!.text.fixed, probed: r.probed };
    });

  it("doubles it, and gives the root back its attribute", async () => {
    if (!browser) return;
    const twice = { factor: 2, style: null, fixed: 0, probed: ["1.4.4"] };
    expect(await zoom("")).toEqual(twice);
    expect(await zoom("html{font-size:62.5%}")).toEqual(twice);
    expect(await zoom("html{font-size:20px !important}")).toEqual(twice);
    expect(await zoom("html{transition:font-size 5s}")).toEqual(twice);
    expect(await zoom("", ` style="color: rgb(0, 0, 0);  font-size:18px"`)).toEqual({ ...twice, style: "color: rgb(0, 0, 0);  font-size:18px" });
    expect(await zoom("", ` style=""`)).toEqual({ ...twice, style: "" });
  });
});

describe("a probe whose time is over, in a real page", () => {
  it("puts back the field it was filling, and goes no further", async () => {
    if (!browser) return;
    const after = await onPage(
      page(`<label>Nom <input type="text" id="a" value="Avant"></label><label>Ville <input type="text" id="b" value="Aussi"></label>`),
      async (p: any) => {
        await p.evaluate(
          "window.writes = []; for (const e of document.querySelectorAll('input')) e.addEventListener('input', () => writes.push(e.id + '=' + e.value))",
        );
        const r = await runLiveProbes(p, { only: ["4.1.3"], liveRegion: true, limits: { budgetMs: 20 } });
        const then = await p.evaluate("writes.length");
        await p.waitForTimeout(300);
        return {
          probed: r.probed,
          values: await p.evaluate("[a.value, b.value]"),
          later: (await p.evaluate("writes.length")) - then,
          last: await p.evaluate("writes.at(-1)"),
        };
      },
    );
    expect(after).toEqual({ probed: [], values: ["Avant", "Aussi"], later: 0, last: "a=Avant" });
  });

  it("is not handed back in silence when the browser does not give the window back", async () => {
    if (!browser) return;
    const { checkA11y } = await import("../src/integrations/playwright.js");
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cwd = process.cwd();
    process.chdir(mkdtempSync(join(tmpdir(), "u11y-unrestored-")));
    try {
      const check = (stuck: boolean) =>
        onPage(page(`<main><h1>Essai</h1><img src="data:,"></main>`), async (p: any) => {
          const resize = p.setViewportSize.bind(p);
          if (stuck) p.setViewportSize = (s: { width: number }) => (s.width === 320 ? new Promise(() => {}) : resize(s));
          return checkA11y(p, { as: "essai", failOn: false, pdf: false, probes: { budgetMs: 3_000 } });
        });
      expect((await check(false)).unrestored).toBeUndefined();
      expect((await check(true)).unrestored).toMatch(/not put back.*1\.4\.10/);
      expect(said.mock.calls.flat().join("\n")).toMatch(/not put back.*axe did not run/);
    } finally {
      process.chdir(cwd);
      said.mockRestore();
    }
  }, 60_000);
});
