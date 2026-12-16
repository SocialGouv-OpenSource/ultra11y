// What an action makes a page send, over a real browser: nothing leaves unless the step says so, and the
// report names what was held. And a state that another page replaced under the capture, and the values a
// journey types.
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { JourneyStep } from "../src/journey.js";
import { type JourneyRunResult, runJourneys } from "../src/journey-run.js";
import { runScanLocal } from "../src/scan-local.js";
import { PAGES_DIR } from "../src/snapshot.js";

const post = (path: string, body = "'x'", more = "") => `fetch('${path}',{method:'POST',body:${body}${more}})`;
const gql = (path: string, query: string) => post(path, `JSON.stringify({query:'${query}'})`);
/** Once the capture watches the page, so after its DOM was read. */
const WATCHED = (then: string) =>
  `<script>const t=setInterval(()=>{if(window.__ultra11yBehaviour){clearInterval(t);setTimeout(()=>{${then}},200)}},50)</script>`;
const ROUTE = (to: string) => `history.pushState({},'','${to}');document.body.innerHTML='<main><h1>Autre</h1><p id=b>Page b</p></main>'`;
const PAGES: Record<string, string> = {
  hidden: `<form method="post" action="/hidden-save"><input type="hidden" name="id" value="1"><button>Enregistrer</button></form>`,
  change: `<form method="post" action="/change-save"><label>Tri <select name="t" onchange="this.form.requestSubmit()"><option>un</option><option>deux</option></select></label></form>`,
  bare: `<p>Une ligne</p><button onclick="fetch('/bare-delete',{method:'DELETE'}).catch(()=>{document.querySelector('#e').textContent='Erreur réseau'})">Supprimer</button><p id="e" class="error"></p>`,
  late: `<button onclick="setTimeout(()=>${post("/late-save")},1800)">Plus tard</button>`,
  typed: `<label>Note <input oninput="${post("/typed-save")}"></label>`,
  beacon: `<button onclick="navigator.sendBeacon('/beacon-click')">Suivre</button><script>for (const t of ['pagehide','unload']) addEventListener(t,()=>{navigator.sendBeacon('/beacon-leave');${post("/fetch-leave", "'x'", ",keepalive:true")}})</script>`,
  reads: `<script>${post("/reads-load")}</script><button onclick="${gql("/reads-query/graphql", "query Q { a }").replace(/"/g, "&quot;")}">Lire</button><button onclick="${gql("/reads-mutation/graphql", "mutation M { a }").replace(/"/g, "&quot;")}">Écrire</button><a href="/reads2">Suite</a>`,
  reads2: `<script>${post("/reads2-load")}</script><p>Suite</p>`,
  twice: `<button onclick="${post("/twice-first")}.then(()=>setTimeout(()=>${post("/twice-late")},1800))">Deux envois</button>`,
  leaves: `<p id="a">Page a</p>${WATCHED("location.replace('/arrives')")}`,
  arrives: `<p id="b">Page b</p><img src="data:,">`,
  restless: `<p>Sans repos</p><img src="data:,">${WATCHED("location.reload()")}`,
  // An application that draws another page in the same document.
  glisse: `<p id="a">Page a</p>${WATCHED(ROUTE("/glisse-b"))}`,
  focalise: `<p>Page a</p><input aria-label="Aller" onfocus="${ROUTE("/focalise-b")}">`,
  scanroute: `<label>Nom <input name="n" oninput="${ROUTE("/b")}"></label>`,
  scanhash: `<label>Nom <input name="n" oninput="${ROUTE("#/b")}"></label>`,
  scanquery: `<label>Nom <input name="n" oninput="${ROUTE("?page=b")}"></label>`,
  scanfilter: `<label>Nom <input name="n" oninput="history.replaceState({},'','?q='+encodeURIComponent(this.value)+'#liste')"></label><ul id="liste"><li>Un</li></ul>`,
  login: `<form method="post" action="/x" novalidate onsubmit="event.preventDefault();document.querySelector('.error').textContent='Code '+this.pin.value+' incorrect';document.title='Refus de '+this.pin.value"><label>Code <input id="pin" name="pin"></label><button>Entrer</button><p class="error"></p></form>`,
  // A search and what else is in its form or pending in its page (a draft saved soon after the click).
  cherche: `<form role="search" method="post" action="/cherche-resultats"><label>Mot <input type="search" name="q"></label><button>Chercher</button><button type="button" onclick="fetch('/recherches/42',{method:'DELETE'})">Supprimer la recherche</button><button type="button" onclick="${gql("/recherches", "{ a }").replace(/"/g, "&quot;")}">Garder la recherche</button></form>`,
  vif: `<form role="search" onsubmit="event.preventDefault();${post("/api/search")}.then(()=>{document.querySelector('#n').textContent='3 films'})"><label>Mot <input type="search" name="q"></label><button onclick="setTimeout(()=>${post("/brouillon")},50)">Chercher</button></form><p id="n" role="status"></p>`,
  bandeau: `<div class="cookie-consent-banner"><button onclick="${post("/cookies/accord")}.then(()=>this.parentElement.remove());setTimeout(()=>${post("/brouillon-2")},50)">Tout accepter</button></div>`,
  scanpost: `<form method="post" action="/scan-save"><label>Nom <input name="n" oninput="this.form.submit()"></label></form>`,
  scanget: `<form action="/scanget2"><label>Nom <input name="n" oninput="setTimeout(()=>this.form.submit(),300)"></label></form>`,
  // Its first control leaves as soon as Tab gives it the focus, for a page whose field saves at that.
  scanquitte: `<button onfocus="location.href='/enregistre'">Aller</button><button>Rester</button><a href="#a">Lien</a>`,
  enregistre: `<label>Nom <input onfocus="${post("/focus-autosave")}"></label><button onfocus="${post("/focus-autosave")}">Suite</button>`,
  scanfetch: `<label>Nom <input oninput="${post("/scan-autosave")}"></label>`,
};
const click = (name: string, more: Partial<JourneyStep> = {}): JourneyStep => ({ action: "click", target: { role: "button", name }, ...more });
const JOURNEYS: Record<string, JourneyStep[]> = {
  hidden: [click("Enregistrer")],
  change: [{ action: "select", target: { label: "Tri" }, value: "deux" }],
  bare: [click("Supprimer")],
  late: [click("Plus tard")],
  typed: [{ action: "fill", target: { label: "Note" }, value: "bonjour" }],
  beacon: [click("Suivre"), { action: "goto", url: "/arrives" }],
  reads: [click("Lire"), click("Écrire"), { action: "click", target: { role: "link", name: "Suite" } }],
  twice: [click("Deux envois", { server: { status: 200, body: {} } })],
  cherche: [click("Supprimer la recherche"), click("Garder la recherche"), click("Chercher")],
  vif: [{ action: "fill", target: { role: "searchbox", name: "Mot" }, value: "film" }, click("Chercher"), { action: "expect", target: { text: "3 films" } }],
  bandeau: [click("Tout accepter", { consent: "accepted" })],
  leaves: [{ action: "expect", target: { css: "#b" } }],
  glisse: [{ action: "expect", target: { css: "#b" } }],
  focalise: [{ action: "expect", target: { text: "Page a" } }],
  restless: [{ action: "expect", target: { text: "Sans repos" } }],
  login: [{ action: "fill", target: { css: "#pin" }, value: "4587" }, click("Entrer"), { action: "expect", target: { text: "Code 4587 incorrect" } }],
};
/** Tab leads to another page, under the probes of a state or on the way to a control. */
const LED: Record<string, JourneyStep[]> = {
  scanquitte: [click("Rester")],
};
const REAL: Record<string, JourneyStep[]> = {
  change: [{ action: "select", target: { label: "Tri" }, value: "deux", server: "real" }],
  twice: [click("Deux envois", { server: "real" })],
};

let available = false;
let site: Server | undefined;
let baseUrl = "";
let dir = "";
let run: JourneyRunResult;
let replay: (journeys: Record<string, JourneyStep[]>, root: string) => Promise<JourneyRunResult>;
let held: string[] = [];
let sent: string[] = [];
const received: string[] = [];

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
    const page = PAGES[new URL(req.url!, "http://x").pathname.slice(1)];
    if (req.method !== "GET") {
      received.push(`${req.method} ${req.url}`);
      return void res.end("{}");
    }
    res.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html lang="fr"><head><title>Page</title></head><body><main><h1>Page</h1>${page ?? ""}</main></body></html>`);
  });
  await new Promise<void>((resolve) => site!.listen(0, "127.0.0.1", resolve));
  const at = site.address();
  baseUrl = typeof at === "object" && at ? `http://127.0.0.1:${at.port}/` : "";
  replay = (journeys: Record<string, JourneyStep[]>, root: string) =>
    runJourneys(
      Object.entries(journeys).map(([name, steps]) => ({ journey: { name, startUrl: `/${name}`, steps }, file: name })),
      { root, cwd: process.cwd(), lang: "fr", keyboard: false, baseUrl },
    );
  dir = mkdtempSync(join(tmpdir(), "u11y-held-"));
  run = await replay(JOURNEYS, dir);
  held = received.splice(0);
  await replay(REAL, mkdtempSync(join(tmpdir(), "u11y-sent-")));
  sent = received.splice(0);
}, 600_000);
afterAll(() => {
  site?.close();
});
const bit = (name: string, fn: () => unknown, timeout?: number) =>
  it(
    name,
    async (ctx) => {
      if (!available) ctx.skip();
      await fn();
    },
    timeout,
  );
const steps = (name: string) => run.records.find((r) => r.name === name)!.steps;
const notes = (name: string) =>
  steps(name)
    .map((s) => s.note ?? "")
    .join("\n");
const read = (page: string, file: string) => JSON.parse(readFileSync(join(dir, PAGES_DIR, page, file), "utf8"));

describe("what an action makes a page send", () => {
  bit("is held whatever the control, the moment and the way it is sent, and named", () => {
    expect(held.filter((r) => !/reads|cherche|search|cookies/.test(r))).toEqual([]);
    expect(notes("hidden")).toMatch(/POST \/hidden-save was HELD BACK/);
    expect(notes("change")).toMatch(/POST \/change-save was HELD BACK/);
    expect(notes("bare")).toMatch(/DELETE \/bare-delete was HELD BACK/);
    expect(notes("late")).toMatch(/POST \/late-save was HELD BACK/);
    expect(notes("typed")).toMatch(/POST \/typed-save was HELD BACK/);
    expect(notes("beacon")).toMatch(/POST \/beacon-click was HELD BACK/);
    for (const name of ["hidden", "change", "bare", "late", "typed", "beacon"]) expect(run.records.find((r) => r.name === name)!.status, name).toBe("done");
  });

  bit("is not held when the page only reads: while it loads, or with a GraphQL query", () => {
    expect(held.filter((r) => /reads/.test(r))).toEqual(["POST /reads-load", "POST /reads-query/graphql", "POST /reads2-load"]);
    expect(notes("reads")).toMatch(/^\n\nPOST \/reads-mutation\/graphql was HELD BACK[^\n]*\n$/);
  });

  bit("leaves when it is the search or the answer about consent the step asks for, and that alone", () => {
    expect(held.filter((r) => /cherche|search/.test(r))).toEqual(["POST /cherche-resultats", "POST /api/search"]);
    expect(notes("cherche")).toMatch(/DELETE \/recherches\/42 was HELD BACK[\s\S]*POST \/recherches was HELD BACK/);
    expect(notes("vif")).toMatch(/^\n\nPOST \/brouillon was HELD BACK[^\n]*\n$/);
    expect(held.filter((r) => /cookies/.test(r))).toEqual(["POST /cookies/accord"]);
    expect(notes("bandeau")).toMatch(/POST \/brouillon-2 was HELD BACK/);
    for (const name of ["cherche", "vif", "bandeau"]) expect(run.records.find((r) => r.name === name)!.status, name).toBe("done");
  });

  bit("leaves when the step says so, on any step that uses a control, and what is answered here never does", () => {
    expect(sent).toEqual(["POST /change-save", "POST /twice-first", "POST /twice-late"]);
    expect(notes("twice")).toBe("\n");
  });

  bit("charges the page with nothing for what it says of a request held back", () => {
    expect(run.findings.filter((f) => f.engine === "error-unassociated" && f.sample?.id.startsWith("bare-"))).toEqual([]);
  });

  bit(
    "a scan that fills a field submits nothing and stays on the page, and says what it held",
    async () => {
      const said = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        for (const [page, what] of [
          ["scanpost", "POST /scan-save"],
          ["scanget", "GET /scanget2"],
          ["scanfetch", "POST /scan-autosave"],
        ]) {
          const r = await runScanLocal({ target: `${baseUrl}${page}`, cwd: process.cwd() });
          expect(r.testedScs, page).toEqual(expect.arrayContaining(["1.4.4", "1.4.10", "1.4.12"]));
          expect(said.mock.calls.flat().join("\n")).toContain(what);
        }
      } finally {
        said.mockRestore();
      }
      expect(received.splice(0)).toEqual([]);
    },
    180_000,
  );
});

describe("a control that opens another page as soon as Tab reaches it", () => {
  const url = () => `${baseUrl}scanquitte`;
  bit(
    "goes nowhere in a scan, which measures the page it was asked",
    async () => {
      const said = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const r = await runScanLocal({ target: url(), cwd: process.cwd() });
        expect(said.mock.calls.flat().join("\n")).toContain("GET /enregistre");
        expect(r.testedScs).toEqual(expect.arrayContaining(["2.4.7", "2.1.2", "1.4.10"]));
      } finally {
        said.mockRestore();
      }
      expect(received.splice(0)).toEqual([]);
    },
    60_000,
  );

  bit(
    "leads a journey to a page where nothing is written by the keys that follow",
    async () => {
      const r = await runJourneys(
        Object.entries(LED).map(([name, steps]) => ({ journey: { name, startUrl: `/${name}`, steps }, file: name })),
        { root: mkdtempSync(join(tmpdir(), "u11y-led-")), cwd: process.cwd(), lang: "fr", keyboard: true, baseUrl },
      );
      expect(r.records[0]!.status).not.toBe("not-run");
      expect(received.splice(0)).toEqual([]);
    },
    60_000,
  );
});

describe("a page that is replaced while it is captured", () => {
  bit("is recorded whole on the page that took its place", () => {
    const at = "leaves-00-start";
    expect(read(at, "meta.json").url).toBe(`${baseUrl}arrives`);
    expect(readFileSync(join(dir, PAGES_DIR, at, "dom.html"), "utf8")).toContain("Page b");
    expect(read(at, "axe.json").violations.map((v: { id: string }) => v.id)).toContain("image-alt");
    expect(read(at, "axe.json").ran).toBe(true);
  });

  bit("is recorded incomplete, with the reason, when that goes on", () => {
    const at = steps("restless")[0]!.page!;
    expect(read(at, "axe.json")).toMatchObject({ violations: [], ran: false });
    expect(read(at, "probes.json").probed).toEqual([]);
    expect(read(at, "scripts.json")).toMatchObject({ collected: "none", why: expect.stringMatching(/another page replaced/) });
    expect(existsSync(join(dir, PAGES_DIR, at, "screen.png"))).toBe(false);
    expect(steps("restless")[0]!.note).toMatch(/another page replaced .*: this state is incomplete/);
  });
});

describe("a page that another one replaces in the same document", () => {
  const scanned = async (name: string) => {
    const r = await runScanLocal({ target: `${baseUrl}${name}`, cwd: process.cwd(), snapshotRoot: dir });
    const id = r.snapshots![0]!;
    return { r, id, file: (f: string) => read(id, f) };
  };

  bit("is recorded whole on the page that took its place, when it was being read", () => {
    const at = "glisse-00-start";
    expect(read(at, "meta.json").url).toBe(`${baseUrl}glisse-b`);
    expect(readFileSync(join(dir, PAGES_DIR, at, "dom.html"), "utf8")).toContain("Page b");
  });

  bit("keeps its own DOM and is given none of the measures of the other, in a journey", () => {
    const at = "focalise-00-start";
    expect(read(at, "meta.json").url).toBe(`${baseUrl}focalise`);
    expect(readFileSync(join(dir, PAGES_DIR, at, "dom.html"), "utf8")).toContain("Page a");
    expect(read(at, "axe.json").ran).toBe(true);
    expect(read(at, "probes.json").probed).toEqual([]);
    expect(JSON.stringify(read(at, "probes.json").skipped)).toMatch(/another page replaced/);
    expect(read(at, "scripts.json").updates).toEqual([]);
  });

  bit(
    "keeps its address, its DOM and what was measured on it, in a scan",
    async () => {
      for (const name of ["scanroute", "scanhash", "scanquery"]) {
        const { id, r, file } = await scanned(name);
        expect(file("meta.json").url, name).toBe(`${baseUrl}${name}`);
        expect(readFileSync(join(dir, PAGES_DIR, id, "dom.html"), "utf8"), name).toContain("Nom");
        expect(r.testedScs, name).toEqual(expect.arrayContaining(["2.4.7", "2.1.2"]));
        expect(existsSync(join(dir, PAGES_DIR, id, "screen-320.png")), name).toBe(false);
        for (const sc of ["1.4.4", "1.4.10", "1.4.12", "4.1.3"]) {
          expect(file("probes.json").probed, `${name} ${sc}`).not.toContain(sc);
          expect(file("probes.json").skipped.find((x: { sc: string }) => x.sc === sc)?.why, `${name} ${sc}`).toMatch(/another page replaced/);
        }
      }
    },
    180_000,
  );

  bit(
    "loses nothing when only its query or its anchor moved",
    async () => {
      const { file } = await scanned("scanfilter");
      expect(file("meta.json").url).toBe(`${baseUrl}scanfilter`);
      expect(file("probes.json").probed).toEqual(expect.arrayContaining(["2.4.7", "1.4.4", "1.4.10", "1.4.12"]));
      expect(JSON.stringify(file("probes.json"))).not.toMatch(/another page/);
    },
    60_000,
  );
});

describe("a page the browser does not give back after the measures", () => {
  bit(
    "ends the journey, which says why",
    async () => {
      const { chromium } = await import("@playwright/test");
      const browser = await chromium.launch();
      const proto = Object.getPrototypeOf(await browser.newPage());
      await browser.close();
      const resize = proto.setViewportSize;
      proto.setViewportSize = function (size: { width: number }) {
        return size.width === 320 ? new Promise(() => {}) : resize.call(this, size);
      };
      try {
        const there: JourneyStep = { action: "expect", target: { text: "Page b" } };
        const r = await replay({ arrives: [there, there] }, mkdtempSync(join(tmpdir(), "u11y-stuck-")));
        expect(r.records[0]!.status).not.toBe("done");
        expect(JSON.stringify(r.records[0])).toMatch(/not put back as it was after the measure of 1\.4\.10/);
      } finally {
        proto.setViewportSize = resize;
      }
    },
    180_000,
  );
});

describe("a value the journey types", () => {
  bit("is in no label, id, note, finding or observation", () => {
    expect(steps("login").map((s) => s.page)).toEqual([
      "login-00-start",
      "login-01-fill-css-pin",
      "login-02-click-button-entrer",
      "login-03-expect-text-code-incorrect",
    ]);
    expect(steps("login").at(-1)!.status).toBe("done");
    expect(JSON.stringify(steps("login"))).not.toContain("4587");
    expect(JSON.stringify(run.findings)).not.toContain("4587");
    const probes = steps("login").map((s) => JSON.stringify(read(s.page!, "probes.json")));
    expect(probes.join("")).not.toContain("4587");
    expect(probes[2]).toContain("Code … incorrect");
    expect(readdirSync(join(dir, PAGES_DIR)).join()).not.toContain("4587");
  });
});
