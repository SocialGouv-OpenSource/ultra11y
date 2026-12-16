// Pages whose shape misled the instruments, over a real browser: a write that calls itself a read, an
// order that looks like a search, native fields with several stops, controls in a component or drawn
// again under the walk, a tree that loops, an address that moves while a field holds a test value, and
// two pages that differ by their query alone, native controls that do not paint their own declarations,
// and names whose words only a line break parts.
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { runAudit } from "../src/audit.js";
import { parseSource } from "../src/parse/source.js";
import type { JourneyStep } from "../src/journey.js";
import { type JourneyRunResult, runJourneys } from "../src/journey-run.js";
import { runLiveProbes } from "../src/probes.js";
import { runScanManyLocal } from "../src/scan-local.js";
import { mergeDynamic, mergeSnapshotAudit } from "../src/scan.js";
import { contrastMeasures } from "../src/rules/rendered.js";
import { attachSignals, PAGES_DIR } from "../src/snapshot.js";

type Any = any;

const SAVE = (method: string) =>
  `fetch('/override-${method.toLowerCase()}',{method:'${method}',headers:{'X-HTTP-Method-Override':'GET'},body:'name=Alice'}).catch(()=>{})`;
const SHADOW = (html: string) => `<script>document.currentScript.previousElementSibling.attachShadow({mode:'open'}).innerHTML=${JSON.stringify(html)}</script>`;
const CONTROLS = ["radio", "checkbox", "range", "color", "file", "date", "text"]
  .map((type) => `<input type="${type}" id="${type}">`)
  .concat('<select id="select"><option>Un</option></select>', '<textarea id="textarea"></textarea>');
const PALE = "background:#fff;border:1px solid #eee";
const PAGES: Record<string, string> = {
  natifs: `<style>input,select,textarea{${PALE}}</style>${CONTROLS.join(" ")}`,
  dessines: `<style>input,select,textarea{${PALE};appearance:none;width:80px;height:20px}</style>${CONTROLS.join(" ")}`,
  coupes: `<button>Réserver<br>le livre</button><a href="#a"><b style="display:block">Demander</b>une visite</a>`,
  override: `<label>Nom <input oninput="${["POST", "PATCH", "DELETE"].map(SAVE).join(";")}"></label>`,
  // Its only text entry looks like a search: the other one is in a composite, hidden, or outside the form.
  commande: `<form method="post" action="/commande-adresse"><label>Produit <input type="search" name="product" value="Livre"></label><div role="combobox" aria-label="Adresse"><input name="address" value="Paris"></div><button>Commander</button></form>`,
  dehors: `<form id="o" method="post" action="/commande-dehors"><label>Produit <input type="search" name="product" value="Livre"></label><button>Commander</button></form><div hidden><input form="o" name="address" value="Paris"></div>`,
  composant: `<form method="post" action="/commande-composant"><label>Produit <input type="search" name="product" value="Livre"></label><div></div>${SHADOW("<label>Adresse <input></label>")}<button>Commander</button></form>`,
  // A search like any other: what is not an entry, and what is chosen rather than written, change nothing.
  recherche: `<form method="post" action="/recherche-resultats"><input type="hidden" name="jeton" value="1"><label>Mot <input type="search" name="q"></label><label><input type="checkbox" name="stock"> En stock</label><select aria-label="Tri" name="tri"><option>Prix</option></select><button>Chercher</button></form>`,
  dates: `<a href="#a">Un</a><label>Du <input type="date"></label><label>Au <input type="datetime-local"></label><label>Le <input type="week"></label><button onclick="this.textContent='Vu'">Suivant</button><a href="#b">Deux</a>`,
  piege: `<a href="#a">Un</a><label>Du <input type="date" onkeydown="if(event.key==='Tab')event.preventDefault()"></label><button>Suivant</button><a href="#b">Deux</a>`,
  ombre: `<a href="#a">Un</a><div></div>${SHADOW(`<button onclick="this.textContent='Fait'">Valider</button>`)}<a href="#b">Deux</a>`,
  glisse: `<a href="#a">Un</a><x-bouton><span>Valider</span></x-bouton>${SHADOW("<button><slot></slot></button>")}<a href="#b">Deux</a>`,
  // The whole block is drawn again each time the focus enters the page.
  redessine: `<a href="#a" onfocus="b.innerHTML=b.innerHTML">Un</a><div id="b"><button>Valider</button></div><a href="#b">Deux</a>`,
  muet: `<a href="#a">Un</a><div></div>${SHADOW(`<div role="button" onclick="this.textContent='Fait'">Valider</div>`)}<a href="#b">Deux</a>`,
  noms: `<form><input name="assignedSlot" aria-label="Un"><input name="parentElement" aria-label="Deux"><input name="parentNode" aria-label="Trois"><button type="button">Quatre</button></form>`,
  // One name only: axe-core itself never comes back from a form with a field named parentElement.
  nom: `<form><input name="assignedSlot" aria-label="Un"><button type="button">Quatre</button></form>`,
  boucle: `<script>for (const n of ['assignedSlot']) Object.defineProperty(Element.prototype, n, { get() { return this; } });</script><button>Un</button><button>Deux</button>`,
  adresse: `<label>Mot <input id="q" type="text" value="original" oninput="history.replaceState(null,'','?q='+this.value)"></label>`,
  memeadresse: `<label>Mot <input id="q" type="text" value="original" oninput="history.replaceState(null,'',this.value==='original'?location.pathname:'?q='+this.value)"></label>`,
  case: `<label><input id="q" type="checkbox" onchange="history.replaceState(null,'','?q='+this.checked)"> Oui</label>`,
  tetu: `<label>Mot <input id="q" type="text" value="original" oninput="this.value='test 123'"></label>`,
  sage: `<label>Mot <input id="q" type="text" value="original"></label><label><input type="checkbox"> Oui</label>`,
  ailleurs: `<label>Mot <input id="q" type="text" value="original" oninput="location.href='/sage'"></label>`,
};
const click = (name: string): JourneyStep => ({ action: "click", target: { role: "button", name } });
const MOUSE: Record<string, JourneyStep[]> = {
  override: [{ action: "fill", target: { label: "Nom" }, value: "Alice" }],
  commande: [click("Commander")],
  dehors: [click("Commander")],
  composant: [click("Commander")],
  recherche: [click("Chercher")],
};
const KEYS: Record<string, JourneyStep[]> = {
  dates: [click("Suivant"), { action: "expect", target: { text: "Vu" } }],
  piege: [click("Suivant")],
  ombre: [click("Valider"), { action: "expect", target: { text: "Fait" } }],
  glisse: [{ action: "click", target: { text: "Valider" } }],
  redessine: [click("Valider")],
  muet: [click("Valider")],
  nom: [click("Quatre")],
};

let browser: Any;
let site: Server | undefined;
let O = "";
let mouse: JourneyRunResult;
let keys: JourneyRunResult;
const received: string[] = [];

beforeAll(async () => {
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch();
  } catch {
    if (process.env.ULTRA11Y_REQUIRE_BROWSER === "1") throw new Error("ULTRA11Y_REQUIRE_BROWSER=1 but no Chromium could be launched");
    return;
  }
  site = createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    if (req.method !== "GET") {
      received.push(`${req.method} ${req.url}`);
      return void res.end("{}");
    }
    const name = url.pathname.slice(1);
    const n = url.searchParams.get("page");
    const body = name === "p" ? `<p id="page-${n}">Page ${n}</p>${n === "2" ? `<img src="data:,">` : ""}` : PAGES[name];
    res.writeHead(body === undefined || n === "404" ? 404 : 200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html lang="fr"><head><title>Page ${n ?? ""}</title></head><body><main><h1>Page</h1>${body ?? ""}</main></body></html>`);
  });
  await new Promise<void>((resolve) => site!.listen(0, "127.0.0.1", resolve));
  const at = site.address();
  O = typeof at === "object" && at ? `http://127.0.0.1:${at.port}` : "";
  const play = (journeys: Record<string, JourneyStep[]>, keyboard: boolean) =>
    runJourneys(
      Object.entries(journeys).map(([name, steps]) => ({ journey: { name, startUrl: `/${name}`, steps }, file: name })),
      { root: mkdtempSync(join(tmpdir(), "u11y-shapes-")), cwd: process.cwd(), lang: "fr", keyboard, baseUrl: O },
    );
  mouse = await play(MOUSE, false);
  keys = await play(KEYS, true);
}, 600_000);
afterAll(async () => {
  await browser?.close();
  site?.close();
});
const bit = (name: string, fn: () => unknown) =>
  it(name, async (ctx) => {
    if (!browser) ctx.skip();
    await fn();
  });
const step = (run: JourneyRunResult, name: string, n = 1) => run.records.find((r) => r.name === name)!.steps[n]!;
const found = (name: string) => keys.findings.filter((f) => f.sample?.id.startsWith(`${name}-`) && f.engine.startsWith("keyboard")).map((f) => f.engine);

describe("a write is held, whatever it calls itself", () => {
  bit("holds what a header turns into a read", () => {
    expect(received.filter((r) => r.includes("override"))).toEqual([]);
    for (const what of ["POST /override-post", "PATCH /override-patch", "DELETE /override-delete"]) expect(step(mouse, "override").note).toContain(what);
  });

  bit("sends a form as a search only when the search is all there is to write in it", () => {
    for (const name of ["commande", "dehors", "composant"]) expect(step(mouse, name).note, name).toMatch(/HELD BACK/);
    expect(received.filter((r) => r.includes("commande"))).toEqual([]);
    expect(received).toContain("POST /recherche-resultats");
  });
});

describe("what Tab goes through in a journey", () => {
  bit("crosses the stops a native field holds", () => {
    expect(step(keys, "dates").keyboard).toBe("focus");
    expect(found("dates")).toEqual([]);
    expect(step(keys, "dates", 2).status).toBe("done");
  });

  bit("still finds the trap of a native field that keeps Tab", () => {
    expect(step(keys, "piege").keyboard).toBe("trap");
    expect(found("piege")).toContain("keyboard-trap");
  });

  bit("recognises the control it looks for in a component, drawn there or put there", () => {
    for (const name of ["ombre", "glisse"]) {
      expect(step(keys, name).keyboard, name).toBe("focus");
      expect(found(name), name).toEqual([]);
    }
    expect(step(keys, "ombre", 2).status).toBe("done");
  });

  bit("accuses the one of a component that Tab never reaches", () => {
    expect(step(keys, "muet").keyboard).toBe("unreachable");
    expect(found("muet")).toEqual(["keyboard-unreachable"]);
    expect(keys.findings.find((f) => f.engine === "keyboard-unreachable" && f.sample?.id.startsWith("muet-"))!.selector).toContain(">>>");
  });

  bit("says nothing of a control the page drew again while Tab went to it", () => {
    expect(step(keys, "redessine")).toMatchObject({ status: "done", note: expect.stringContaining("drew the control again") });
    expect(step(keys, "redessine").keyboard).toBeUndefined();
    expect(found("redessine")).toEqual([]);
  });
});

/** The probes on a page, or « stuck » when they never come back. */
async function probe(path: string, only: string[], more: Record<string, unknown> = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${O}/${path}`);
  const stuck = new Promise<"stuck">((ok) => setTimeout(() => ok("stuck"), 15_000));
  const result = await Promise.race([runLiveProbes(page, { only, limits: { budgetMs: 8000 }, ...more }), stuck]);
  const value =
    result === "stuck"
      ? undefined
      : await page.evaluate("(() => { const q = document.querySelector('#q'); return q && (q.type === 'checkbox' ? q.checked : q.value); })()");
  const parked = result === "stuck" ? undefined : await page.evaluate("!!window.__u11yBack");
  await context.close();
  return { result: result === "stuck" ? undefined : result, value, parked };
}

describe("a tree that loops", () => {
  bit("is read for what it is when only the names of the fields say otherwise", async () => {
    const { result } = await probe("noms", ["2.4.7", "2.1.2"]);
    expect(result?.probed).toEqual(expect.arrayContaining(["2.4.7", "2.4.11", "2.1.2"].filter((sc) => sc !== "2.4.11")));
    expect(result?.tabStops?.map((s) => s.selector)).toHaveLength(4);
    expect(step(keys, "nom").keyboard).toBe("focus");
  });

  bit("ends the measure, which is then incomplete and no pass", async () => {
    const { result } = await probe("boucle", ["2.4.7", "2.1.2"]);
    expect(result, "the probes never came back").toBeDefined();
    expect(result!.probed).toEqual([]);
    expect(result!.skipped?.find((s) => s.sc === "2.4.7")?.why).toMatch(/goes round/);
    expect(result!.unrestored).toBeUndefined();
  });
});

describe("the page as it was before the probes typed in it", () => {
  const live = (path: string) => probe(path, ["4.1.3"], { liveRegion: true });

  bit("is given back when its address moves and comes back", async () => {
    const { result, value, parked } = await live("memeadresse");
    expect([value, parked]).toEqual(["original", false]);
    expect(result!.unrestored).toBeUndefined();
  });

  bit("has its value back, and says that its address is another one", async () => {
    for (const [path, was] of [
      ["adresse", "original"],
      ["case", false],
    ] as const) {
      const { result, value, parked } = await live(path);
      expect([value, parked], path).toEqual([was, false]);
      expect(result!.unrestored, path).toMatch(/4\.1\.3.*address/);
      expect(result!.probed, path).toEqual([]);
    }
  });

  bit("is said not to be given back when a field keeps what was typed, or when it left", async () => {
    expect((await live("tetu")).result!.unrestored).toMatch(/4\.1\.3.*input#q/);
    expect((await live("ailleurs")).result!.unrestored).toMatch(/4\.1\.3/);
  });

  bit("needs no word when nothing moved", async () => {
    const { result, value } = await live("sage");
    expect([value, result!.unrestored, result!.probed]).toEqual(["original", undefined, ["4.1.3"]]);
  });
});

describe("two pages under one path", () => {
  bit("each keep their capture, their findings and their place in the merge, scan after scan", async () => {
    const root = mkdtempSync(join(tmpdir(), "u11y-two-"));
    const scan = (...n: number[]) =>
      runScanManyLocal(
        n.map((i) => `${O}/p?page=${i}`),
        { cwd: process.cwd(), lang: "fr", interact: false, snapshotRoot: root },
      );
    const dom = (id: string) => readFileSync(join(root, PAGES_DIR, id, "dom.html"), "utf8");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const first = await scan(1, 2, 404);
      const [one, two] = first.snapshots!;
      expect(one).toBe("p");
      expect(two).toMatch(/^p-[0-9a-f]{8}$/);
      expect([dom(one!).includes("page-1"), dom(two!).includes("page-2")]).toEqual([true, true]);
      expect(dom(two!)).toContain(`page="${two}"`);
      expect(new Set(first.findings.map((f) => `${f.page!.split("?")[1]} ${f.pageId}`))).toEqual(new Set(["page=2 " + two]));
      // The one that answered an error is a third page, not the first.
      expect(first.redirected![0]!.id).not.toBe("p");
      expect(err.mock.calls.flat().join("\n")).toContain(two);

      const bare = runAudit({ inputs: [] });
      const merged = mergeSnapshotAudit(
        mergeDynamic(bare, first, "fr"),
        runAudit({ inputs: first.snapshots!.map((id) => join(root, PAGES_DIR, id, "dom.html")) }),
      );
      const alt = merged.findings.filter((f) => f.criteriaId === "1.1.1" && f.ruleId.startsWith("axe:"));
      expect(alt.map((f) => f.page ?? f.file.split("/").at(-2))).toEqual([two]);

      expect((await scan(2)).snapshots).toEqual([two]);
      expect((await scan(1)).snapshots).toEqual([one]);
      const third = (await scan(3)).snapshots![0]!;
      expect(readdirSync(join(root, PAGES_DIR)).sort()).toEqual([one, two, third].sort());
      expect(dom(one!)).toContain("page-1");
    } finally {
      err.mockRestore();
    }
  });
});

describe("native controls", () => {
  /** The controls whose picture changes when one declaration does. */
  const repainted = async (base: string, change: string): Promise<string[]> => {
    const page = await browser.newPage();
    const shots = async (css: string): Promise<Record<string, string>> => {
      await page.setContent(`<!doctype html><style>body{background:#fff} input,select,textarea{margin:4px;${base};${css}}</style>${CONTROLS.join("<br>")}`);
      const out: Record<string, string> = {};
      for (const e of await page.locator("input,select,textarea").all()) out[await e.getAttribute("id")] = (await e.screenshot()).toString("base64");
      return out;
    };
    const [before, after] = [await shots(""), await shots(change)];
    await page.close();
    return Object.keys(before).filter((id) => before[id] !== after[id]);
  };

  // What src/rules/rendered.ts says of each type, asked of the browser itself.
  bit("the browser paints the background and the border of some, and of others only once the author draws them", async () => {
    const painted = ["color", "file", "date", "text", "select", "textarea"];
    const boxed = "box-sizing:border-box;width:80px;height:30px;border:3px solid #eee;background:#fff";
    expect(await repainted(boxed, "background:#f0f")).toEqual(painted);
    expect(await repainted(boxed, "border-color:#f0f")).toEqual(painted);
    const all = ["radio", "checkbox", "range", ...painted];
    expect(await repainted(`appearance:none;${boxed}`, "background:#f0f")).toEqual(all);
    expect(await repainted(`appearance:none;${boxed}`, "border-color:#f0f")).toEqual(all);
    expect(await repainted(`${boxed};color:#000`, "color:#f0f"), "the arrow and the words").toEqual(expect.arrayContaining(["select"]));
  });

  bit("are measured on what is painted, and left to assess where the browser draws", async () => {
    const root = mkdtempSync(join(tmpdir(), "u11y-native-"));
    const scan = await runScanManyLocal([`${O}/natifs`, `${O}/dessines`], { cwd: process.cwd(), lang: "fr", interact: false, snapshotRoot: root });
    const outcomes = (id: string) => {
      const file = join(root, PAGES_DIR, id, "dom.html");
      const doc = parseSource(readFileSync(file, "utf8"), file);
      attachSignals(doc);
      return Object.fromEntries(contrastMeasures(doc).flatMap(({ el, m }) => (m.subject === "component" ? [[el.attribs.id, m.unresolved ?? m.outcome]] : [])));
    };
    const drawn = Object.fromEntries(["range", "color", "file", "date"].map((id) => [id, "native-rendering"]));
    const [auto, none] = scan.snapshots!;
    expect(outcomes(auto!)).toEqual({
      ...drawn,
      radio: "native-rendering",
      checkbox: "native-rendering",
      select: "native-rendering",
      text: "fail",
      textarea: "fail",
    });
    expect(outcomes(none!)).toEqual({ ...drawn, radio: "fail", checkbox: "fail", select: "fail", text: "fail", textarea: "fail" });
  });
});

describe("a name whose words a line break or a block parts", () => {
  bit("is quoted with its words apart", async () => {
    const { result } = await probe("coupes", ["2.4.7", "2.4.11"]);
    expect(result!.tabStops!.map((s) => s.name)).toEqual(["Réserver le livre", "Demander une visite"]);
  });
});
