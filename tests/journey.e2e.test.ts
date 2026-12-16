// `journey run` over a real browser (#189): the journeys in tests/fixtures/journeys replayed
// with the keyboard alone over the fixture SPA, each carrying one defect a journey alone can see.
//
// Runs in the browser tier (`pnpm test:browser`, vitest.browser.config.ts) and SKIPS where no
// Chromium can launch — unless ULTRA11Y_REQUIRE_BROWSER=1, where a skip would be a green lie.
import { createServer, type Server } from "node:http";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { harvestSubjects } from "../src/adjudicate-subjects.js";
import { runAudit } from "../src/audit.js";
import { main } from "../src/cli.js";
import { buildCollection } from "../src/collection.js";
import { exposureOf } from "../src/exposure.js";
import { type JourneyStep, journeyScopeFor, listJourneyFiles, writeJourneyRuns } from "../src/journey.js";
import { type JourneyRunResult, runJourneys } from "../src/journey-run.js";
import { pageScopesFrom } from "../src/pages.js";
import { parseHtml } from "../src/parse/html.js";
import { renderJourneys } from "../src/report.js";
import { COLLECT_SNAPSHOT, PAGES_DIR, SNAPSHOT_VERSION, attachSignals, readSnapshots, writeSnapshot } from "../src/snapshot.js";
import type { AuditResult, JourneyRecord, ScriptsDigest } from "../src/types.js";
import { evidenceBase, verdictRefusals } from "../src/verdict-support.js";
import { auditCaptures } from "./complete-capture.js";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "journeys");

let chromium: typeof import("@playwright/test").chromium | undefined;
try {
  ({ chromium } = await import("@playwright/test"));
} catch {
  /* not installed — every test below skips */
}
let browserAvailable = false;
let server: Server | undefined;
let origin = "";
let root = "";
let run: JourneyRunResult | undefined;

beforeAll(async () => {
  if (chromium) {
    try {
      const b = await chromium.launch();
      await b.close();
      browserAvailable = true;
    } catch {
      /* no browser binary — skip */
    }
  }
  if (process.env.ULTRA11Y_REQUIRE_BROWSER === "1" && !browserAvailable) {
    throw new Error("ultra11y: ULTRA11Y_REQUIRE_BROWSER=1 but no Chromium could be launched — the journey tier did not run.");
  }
  if (!browserAvailable) return;
  const html = readFileSync(join(FIXTURE, "app", "index.html"));
  // Served, not file://: axe-core refuses a file URL. Every path answers the SPA shell.
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  origin = typeof addr === "object" && addr ? `http://127.0.0.1:${addr.port}` : "";
  root = mkdtempSync(join(tmpdir(), "u11y-journey-"));
  cpSync(join(FIXTURE, ".ultra11y"), join(root, ".ultra11y"), { recursive: true });
  const entries = listJourneyFiles(root).map((f) => ({ journey: f.validation.journey!, file: f.file }));
  run = await runJourneys(entries, { root, cwd: process.cwd(), lang: "fr", keyboard: true, baseUrl: origin });
  writeJourneyRuns(root, run.records);
}, 600_000);

afterAll(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
});

/** A test that needs the browser: skipped (never silently passed) where none launched. */
const bit = (name: string, fn: () => unknown) =>
  it(name, async (ctx) => {
    if (!browserAvailable) ctx.skip();
    await fn();
  }, 180_000);

const rec = (name: string): JourneyRecord => run!.records.find((r) => r.name === name)!;
/** The findings recorded at one step's page state. */
const at = (name: string, n: number) => {
  const page = rec(name).steps.find((s) => s.n === n)!.page!;
  return run!.findings.filter((f) => f.sample?.id === page);
};
const engines = (name: string) => run!.findings.filter((f) => f.sample?.id.startsWith(`${name}-`)).map((f) => f.engine);

describe("journey run — keyboard replay over the fixture SPA", () => {
  bit("completes every well-formed journey and records a snapshot per step", () => {
    for (const name of ["menu", "modales", "formulaire", "editeur", "rapport", "boutons"]) {
      const r = rec(name);
      expect(r.status, `${name}: ${r.reason}`).toBe("done");
      expect(r.keyboard).toBe(true);
      for (const st of r.steps) {
        expect(st.status).toBe("done");
        expect(st.page, `${name} step ${st.n}`).toMatch(new RegExp(`^${name}-${String(st.n).padStart(2, "0")}`));
        const dir = join(root, PAGES_DIR, st.page!);
        for (const f of ["meta.json", "dom.html", "axe.json", "probes.json", "screen.png"]) expect(existsSync(join(dir, f)), `${st.page}/${f}`).toBe(true);
        const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
        expect(meta.runner).toBe("journey");
        expect(meta.journey).toEqual({ name, step: st.n, action: st.action, keyboard: true });
        // The recorded DOM is the application's, not the replay's tagging.
        expect(readFileSync(join(dir, "dom.html"), "utf8")).not.toContain("data-u11y-");
      }
    }
  });

  // #275 — on captures a real browser took, the diagnostic finds no fault of its own making, and
  // the journeys that stopped are states nobody reached, not pages with nothing wrong.
  bit("diagnoses the collection: every recorded state is readable, every unreached one is listed", () => {
    const audit = { scope: { inputs: [], files: 0, journeys: journeyScopeFor(root) } } as unknown as AuditResult;
    const entries = buildCollection(audit, root)!.entries;
    for (const name of ["menu", "formulaire"])
      for (const st of rec(name).steps) {
        const e = entries.find((x) => x.page === st.page)!;
        expect(e.evidence).toMatch(/^sha256:/);
        expect(e.capturedAt).toBeDefined();
        expect(e, JSON.stringify(e.reasons)).toMatchObject({ state: `${name}#${st.n}`, status: "complete" });
      }
    const unreached = run!.records.flatMap((r) => r.steps.filter((s) => s.status !== "done").map((s) => `${r.name}#${s.n}`));
    expect(unreached.length).toBeGreaterThan(0);
    for (const s of unreached) expect(entries.find((x) => x.state === s)?.status, s).toBe("missing");
  });

  bit("records the focus order Tab walked to reach a control", () => {
    const st = rec("menu").steps[1]!;
    expect(st.keyboard).toBe("focus");
    expect(st.focus?.at(-1)).toBe('button "Rubriques"');
    expect(st.focus).toContain('link "Menu"');
  });

  bit("a correct disclosure menu raises no journey observation", () => {
    const own = engines("menu").filter((e) => ["keyboard-trap", "keyboard-unreachable", "dialog-focus", "error-unassociated", "live-region"].includes(e));
    expect(own).toEqual([]);
  });

  bit("detects the keyboard trap — 2.1.2, bloquant — and goes on with the pointer", () => {
    const st = rec("editeur").steps[1]!;
    expect(st.keyboard).toBe("trap");
    const trap = at("editeur", 1).filter((f) => f.engine === "keyboard-trap");
    expect(trap.length).toBeGreaterThan(0);
    expect(trap[0]!.criteriaId).toBe("2.1.2");
    expect(trap[0]!.severity).toBe("bloquant");
    expect(trap.some((f) => /Piège clavier/.test(f.message))).toBe(true);
  });

  // #190 — each step's state carries the page's JS behaviour, read through CDP like `scan`, and
  // it reaches the brief of the criterion it informs.
  bit("records the page's behaviour at each step: the div-button's click listener, flagged, reaches 7.1", () => {
    for (const st of rec("rapport").steps) {
      const s = JSON.parse(readFileSync(join(root, PAGES_DIR, st.page!, "scripts.json"), "utf8")) as ScriptsDigest;
      expect(s.collected, `${st.page}: ${s.why}`).toBe("cdp");
      expect(s.timers?.source).toBe("init");
      const div = s.listeners?.find((l) => l.selector === "div#download");
      expect(div, `${st.page}: ${JSON.stringify(s.listeners)}`).toMatchObject({ tag: "div", events: ["click"], native: false, flagged: true });
    }
    const page = rec("rapport").steps[0]!.page!;
    const audit = runAudit({ inputs: [join(root, PAGES_DIR, page, "dom.html")] });
    const ev = (buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((i) => i.criteriaId === "7.1")?.evidence ?? []).map(
      (e) => `${e.selector} :: ${e.note ?? ""}`,
    );
    expect(ev.some((e) => e.startsWith("div#download") && /neither role nor tabindex/.test(e))).toBe(true);
  });

  // #198 — the timer hook lives the whole journey (one navigation, a window per step), and the
  // axe pass and the probes of every step schedule timeouts in the page's world. The fixture SPA
  // schedules none of its own: every step, the first as the last, must say so.
  bit("counts only the page's own timers at each step: none of ultra11y's axe or probe timeouts", () => {
    let states = 0;
    for (const r of run!.records)
      for (const st of r.steps) {
        if (!st.page) continue;
        const s = JSON.parse(readFileSync(join(root, PAGES_DIR, st.page, "scripts.json"), "utf8")) as ScriptsDigest;
        expect(s.timers, `${st.page}: ${JSON.stringify(s.timers)}`).toMatchObject({ source: "init", timeouts: 0, longTimeouts: [], intervals: [] });
        states++;
      }
    expect(states).toBeGreaterThan(3);
  });

  bit("detects a div-button Tab never reaches — 2.1.1 — and still completes the journey", () => {
    const st = rec("rapport").steps[1]!;
    expect(st.keyboard).toBe("unreachable");
    const hit = at("rapport", 1).filter((f) => f.engine === "keyboard-unreachable");
    expect(hit).toHaveLength(1);
    expect(hit[0]!.criteriaId).toBe("2.1.1");
    expect(hit[0]!.selector).toBe("div#download");
    // The pointer fallback really clicked it: the next step's expectation held.
    expect(rec("rapport").steps[2]!.status).toBe("done");
  });

  bit("detects the dialog that does not return focus, and only that one — 2.4.3", () => {
    expect(at("modales", 1).filter((f) => f.engine === "dialog-focus")).toEqual([]);
    expect(at("modales", 2).filter((f) => f.engine === "dialog-focus")).toEqual([]);
    expect(at("modales", 3).filter((f) => f.engine === "dialog-focus")).toEqual([]);
    const lost = at("modales", 4).filter((f) => f.engine === "dialog-focus");
    expect(lost).toHaveLength(1);
    expect(lost[0]!.criteriaId).toBe("2.4.3");
    expect(lost[0]!.message).toMatch(/n'est pas revenu sur button "Aide en ligne"/);
  });

  bit("detects the error tied to no field after the invalid submit — 3.3.1", () => {
    const errs = at("formulaire", 2).filter((f) => f.engine === "error-unassociated");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.criteriaId).toBe("3.3.1");
    expect(errs[0]!.message).toMatch(/Adresse invalide/);
    expect(errs[0]!.message).toMatch(/textbox "Courriel"/);
    // The error is not double-counted as a status message.
    expect(at("formulaire", 2).filter((f) => f.engine === "live-region")).toEqual([]);
  });

  bit("detects the status message outside any live region — 4.1.3", () => {
    const st = at("formulaire", 3).filter((f) => f.engine === "live-region");
    expect(st).toHaveLength(1);
    expect(st[0]!.message).toMatch(/Brouillon enregistré/);
  });

  bit("a text locator on a button's inner <span> resolves to the button: no false 2.1.1, 2.4.3 or 4.1.3", () => {
    const r = rec("boutons");
    for (const st of r.steps.slice(1)) expect(st.keyboard, st.label).toBe("focus");
    expect(r.steps[1]!.focus?.at(-1)).toBe('button "Afficher les détails"');
    const own = run!.findings.filter((f) => f.sample?.id.startsWith("boutons-") && ["2.1.1", "2.4.3", "4.1.3"].includes(f.criteriaId));
    expect(own).toEqual([]);
  });

  bit("a journey that fails before its first step leaves no state of its previous replay", async () => {
    const stale = join(root, PAGES_DIR, "vieux-01-click-button-x");
    mkdirSync(stale, { recursive: true });
    writeFileSync(
      join(stale, "meta.json"),
      JSON.stringify({
        v: 1,
        id: "vieux-01-click-button-x",
        name: "vieux",
        url: "http://x/",
        runner: "journey",
        journey: { name: "vieux", step: 1, action: "click", keyboard: true },
      }),
    );
    const r = await runJourneys(
      [{ journey: { name: "vieux", startUrl: "/relatif", steps: [{ action: "press", key: "Tab" }] }, file: ".ultra11y/journeys/vieux.json" }],
      { root, cwd: process.cwd(), lang: "en", keyboard: true },
    );
    expect(r.records[0]!.status).toBe("failed");
    expect(r.records[0]!.steps[0]!.reason).toMatch(/--base-url/);
    expect(existsSync(stale)).toBe(false);
  });

  bit("clears the states of a previous replay and nothing somebody else put beside them", async () => {
    const own = mkdtempSync(join(tmpdir(), "u11y-journey-clean-"));
    const play = (startUrl: string) =>
      runJourneys([{ journey: { name: "vieux", startUrl, steps: [{ action: "press", key: "Tab" }] }, file: "vieux.json" }], {
        root: own,
        cwd: process.cwd(),
        lang: "en",
        keyboard: true,
      });
    const first = await play(origin);
    expect(first.snapshots).toHaveLength(2);
    const [one, two] = first.snapshots.map((id) => join(own, PAGES_DIR, id));
    writeFileSync(join(one!, "notes.md"), "Seen with the team.");
    mkdirSync(join(one!, "photos"));
    writeFileSync(join(one!, "photos", "meta.json"), "{}");

    const failed = await play("/relatif");
    expect(failed.records[0]!.status).toBe("failed");
    // The record says where the states of the previous replay went.
    expect(failed.records[0]!.steps[0]!.reason).toMatch(/--base-url/);
    expect(failed.records[0]!.steps[0]!.note).toMatch(/2 state\(s\).*previous replay.*removed/);
    expect(readdirSync(one!).sort()).toEqual(["notes.md", "photos"]);
    expect(readFileSync(join(one!, "notes.md"), "utf8")).toBe("Seen with the team.");
    expect(readdirSync(join(one!, "photos"))).toEqual(["meta.json"]);
    expect(existsSync(two!)).toBe(false);
    // What is left is no state of the journey, for any reader.
    expect(readSnapshots(own)).toEqual([]);
    const audit = { scope: { inputs: [], files: 0, journeys: journeyScopeFor(own) } } as unknown as AuditResult;
    expect(buildCollection(audit, own)?.entries ?? []).toEqual([]);

    const again = await play(origin);
    expect(again.snapshots).toEqual(first.snapshots);
    expect(existsSync(join(one!, "notes.md"))).toBe(true);
  });

  bit("a locator that matches nothing stops its journey, with the reason, and the rest is not run", () => {
    const r = rec("broken");
    expect(r.status).toBe("failed");
    expect(r.steps[0]!.status).toBe("done");
    expect(r.steps[1]!.status).toBe("failed");
    expect(r.steps[1]!.reason).toMatch(/locator not found/);
    expect(r.steps[1]!.page).toBeUndefined();
    expect(r.steps[2]!.status).toBe("not-run");
    expect(r.reason).toMatch(/^step 1 \(click button "Bouton inexistant"\)/);
  });

  bit("the states are audited pages of the grid, and the annex lists every journey and step", () => {
    const audit = runAudit({ inputs: [join(root, PAGES_DIR)] });
    const ids = pageScopesFrom(readSnapshots(root)).map((p) => p.id);
    for (const r of run!.records) for (const st of r.steps) if (st.page) expect(ids).toContain(st.page);
    // The journey observations are folded from the snapshots themselves, offline.
    const rules = new Set(audit.findings.map((f) => f.ruleId));
    for (const id of ["dyn-keyboard-trap", "dyn-keyboard-unreachable", "dyn-dialog-focus", "dyn-error-unassociated", "dyn-live-region"])
      expect(rules).toContain(id);
    expect(audit.findings.find((f) => f.ruleId === "dyn-dialog-focus")?.criteriaId).toBe("2.4.3");

    // A journey file that was never replayed is listed too, every step « not run ».
    writeFileSync(
      join(root, ".ultra11y", "journeys", "jamais.json"),
      JSON.stringify({ name: "jamais", startUrl: "/", steps: [{ action: "press", key: "Tab" }] }),
    );
    const scope = journeyScopeFor(root)!;
    const md = renderJourneys(scope, "fr").join("\n");
    expect(md).toContain("## H. Parcours utilisateur — couverture");
    expect(md).toMatch(/\| broken \| 1 \| click button "Bouton inexistant" \| en échec \| — \| no element matches/);
    expect(md).toMatch(/\| broken \| 2 \| click button "Rubriques" \| non jouée \|/);
    expect(md).toMatch(/\| rapport \| 1 \| click text "Télécharger le rapport" \| terminée \| `rapport-01-[^`]+` \| non atteignable au clavier/);
    expect(md).toMatch(/\| \*\*jamais\*\* \(pointeur\) \| — \| `\.ultra11y\/journeys\/jamais\.json` \| non jouée \|/);
    expect(md).toMatch(/\| jamais \| 1 \| press Tab \| non jouée \|/);
    expect(md).toContain("parcours non terminé(s)");
  });

  bit("`journey run --merge` folds the states into the audit, with the annex scope", async () => {
    const base = join(root, "base.json");
    const out = join(root, "out");
    const audit = runAudit({ inputs: [join(FIXTURE, "app", "index.html")] });
    writeFileSync(base, JSON.stringify(audit));
    const cwd = process.cwd();
    const log = console.log;
    const err = console.error;
    let printed = "";
    console.log = (m: unknown) => {
      printed += String(m);
    };
    console.error = () => {};
    let code: number;
    try {
      code = await main([
        "journey",
        "run",
        "menu",
        "--keyboard",
        "--base-url",
        origin,
        "--root",
        root,
        "--cwd",
        cwd,
        "--merge",
        base,
        "--out",
        out,
        "--json",
        "--lang",
        "en",
      ]);
    } finally {
      console.log = log;
      console.error = err;
    }
    expect(code).toBe(0);
    const doc = JSON.parse(printed);
    expect(doc.journeys.map((j: JourneyRecord) => j.name)).toEqual(["menu"]);
    const merged = JSON.parse(readFileSync(join(out, "audit-latest.json"), "utf8"));
    expect(merged.scope.journeys.journeys.map((j: JourneyRecord) => j.name)).toEqual(expect.arrayContaining(["broken", "menu", "rapport"]));
    expect(merged.scope.pages.map((p: { id: string }) => p.id)).toContain("menu-01-click-button-rubriques");
  });
});

// #252 — one page whose content changes with the viewport and with a dialog, recorded for real:
// the computed styles and boxes are the browser's, so this is where the reading of them is held.
describe("what each state exposes, on captures a browser took", () => {
  const PAGE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "exposure", "index.html");
  let dir = "";
  let site: Server | undefined;
  const load = (id: string) => {
    const file = join(dir, PAGES_DIR, id, "dom.html");
    const doc = parseHtml(readFileSync(file, "utf8"), file);
    attachSignals(doc);
    return doc;
  };
  const exposed = (id: string, el: string): string => {
    const doc = load(id);
    const { visual, at: ax, tab } = exposureOf(doc.byId.get(el)!, doc);
    return `${visual} ${ax} ${tab}`;
  };
  const START = "ouverture-00-start";
  const OPEN = "ouverture-01-click-css-ouvrir";

  beforeAll(async () => {
    if (!browserAvailable) return;
    const html = readFileSync(PAGE);
    site = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
    });
    await new Promise<void>((resolve) => site!.listen(0, "127.0.0.1", resolve));
    const addr = site.address();
    const url = typeof addr === "object" && addr ? `http://127.0.0.1:${addr.port}/` : "";
    dir = mkdtempSync(join(tmpdir(), "u11y-exposure-"));
    const journey = { name: "ouverture", startUrl: "/", steps: [{ action: "click" as const, target: { css: "#ouvrir" } }] };
    await runJourneys([{ journey, file: "ouverture.json" }], { root: dir, cwd: process.cwd(), lang: "fr", keyboard: false, baseUrl: url });
    const browser = await chromium!.launch();
    const page = await browser.newPage({ viewport: { width: 375, height: 700 } });
    await page.goto(url);
    const c = (await page.evaluate(COLLECT_SNAPSHOT)) as Parameters<typeof writeSnapshot>[1] & { url: string };
    await browser.close();
    writeSnapshot(dir, { ...c, meta: { v: SNAPSHOT_VERSION, id: "mobile", name: "mobile", url: c.url, viewport: { width: 375, height: 700 } } });
  }, 180_000);
  afterAll(() => {
    site?.close();
  });

  bit("reads the three properties from what the browser computed", () => {
    expect(
      Object.fromEntries(
        [
          "evitement",
          "courriel-bureau",
          "courriel-mobile",
          "intitule",
          "prenom-texte",
          "option",
          "resume",
          "invisible",
          "tu",
          "vue-1",
          "vue-2",
          "recherche",
        ].map((e) => [e, exposed(START, e)]),
      ),
    ).toEqual({
      evitement: "no yes yes",
      "courriel-bureau": "yes yes yes",
      "courriel-mobile": "no no no",
      intitule: "no yes no",
      "prenom-texte": "no no no",
      option: "no no no",
      resume: "yes yes yes",
      invisible: "no no no",
      tu: "yes no yes",
      "vue-1": "yes yes yes",
      "vue-2": "no yes yes",
      recherche: "no no no",
    });
    expect(exposed("mobile", "courriel-bureau")).toBe("no no no");
    expect(exposed("mobile", "courriel-mobile")).toBe("yes yes yes");
    expect(exposed(OPEN, "recherche")).toBe("yes yes yes");
  });

  bit("credits each defect to the states that expose it, and shows the judge the field once it is open", () => {
    const audit = runAudit({ inputs: [join(dir, PAGES_DIR)] });
    const unlabelled = audit.findings.filter((f) => f.ruleId === "control-label-missing").map((f) => `${f.page} ${f.selectorHint}`);
    // #255 — the window is modal and the capture says so: the field behind it is the closed state's.
    expect(unlabelled.sort()).toEqual([`${START} input#courriel-bureau`, `${OPEN} input#recherche`].sort());
    expect(audit.findings.filter((f) => f.ruleId === "aria-hidden-focusable").map((f) => f.page)).toContain(START);
    const field = (id: string) => harvestSubjects(["controls"], [load(id)]).find((x) => x.ev.selector === "input#recherche")!.ev.note;
    expect(field(START)).toMatch(/not visible, not exposed to assistive technology/);
    expect(field(OPEN)).not.toMatch(/not visible|not exposed/);
  });
});

// #261 — the label of each field, resolved in the state that shows it, held against the name the
// browser really computed. `corrected.html` is the same page with every association repaired.
describe("the label of each field, on captures a browser took", () => {
  const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "labels");
  const dirs: Record<string, string> = {};
  let site: Server | undefined;

  beforeAll(async () => {
    if (!browserAvailable) return;
    site = createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(readFileSync(join(FIXTURES, req.url?.startsWith("/corrected") ? "corrected.html" : "index.html")));
    });
    await new Promise<void>((resolve) => site!.listen(0, "127.0.0.1", resolve));
    const addr = site.address();
    const baseUrl = typeof addr === "object" && addr ? `http://127.0.0.1:${addr.port}/` : "";
    for (const name of ["index", "corrected"]) {
      dirs[name] = mkdtempSync(join(tmpdir(), "u11y-labels-"));
      const journey = { name: "etat", startUrl: `/${name}`, steps: [{ action: "click" as const, target: { css: "#ouvrir" } }] };
      await runJourneys([{ journey, file: "etat.json" }], { root: dirs[name]!, cwd: process.cwd(), lang: "fr", keyboard: false, baseUrl });
    }
  }, 180_000);
  afterAll(() => {
    site?.close();
  });
  const audit = (name: string, ...states: string[]) => runAudit({ inputs: states.map((s) => join(dirs[name]!, PAGES_DIR, s)) });
  const START = "etat-00-start";
  const OPEN = "etat-01-click-css-ouvrir";

  bit("reports the visible fields the browser gives no name, each with the association that fails", () => {
    const found = audit("index", START).findings.filter((f) => f.ruleId === "control-label-missing");
    expect(Object.fromEntries(found.map((f) => [f.selectorHint, f.msg?.id]))).toEqual({
      "form#large input#q": "control-label-missing.duplicate-id",
      "input#annee": "control-label-missing.silent-label",
      "input#langue": "control-label-missing.silent-label",
    });
    for (const f of found) expect(f.message).toContain("The browser's accessibility tree gives it no name.");
  });

  bit("judges the fields of the dialog once it is open, and only there", () => {
    const inDialog = (state: string) =>
      audit("index", state).findings.filter((f) => f.ruleId === "control-label-missing" && /editeur|collection/.test(f.selectorHint));
    expect(inDialog(START)).toEqual([]);
    expect(inDialog(OPEN).map((f) => [f.selectorHint, f.msg?.id])).toEqual([["input#editeur", "control-label-missing.dangling-for"]]);
    expect(inDialog(OPEN)[0]!.message).toContain('for="inconnu"');
  });

  bit("tells the judge where the browser and the markup disagree", () => {
    const file = join(dirs.index!, PAGES_DIR, START, "dom.html");
    const doc = parseHtml(readFileSync(file, "utf8"), file);
    attachSignals(doc);
    const note = (id: string) => harvestSubjects(["controls"], [doc]).find((x) => x.ev.selector === `input#${id}`)!.ev.note!;
    expect(note("auteur")).toMatch(/browser-name="Auteur".*a name that no label explains/);
    expect(note("cote")).toMatch(/browser-name="".*the markup labels this field and the browser exposes no name/);
    expect(note("sujet")).toMatch(/browser-name="Sujet"$/);
    expect(note("titre")).toMatch(/browser-name="Titre"$/);
  });

  bit("finds nothing to report once every association is repaired, in either state", () => {
    const ids = ["control-label-missing", "label-for-invalid", "label-for-dangling", "form-field-multiple-labels", "duplicate-id"];
    expect(audit("corrected", START, OPEN).findings.filter((f) => ids.includes(f.ruleId))).toEqual([]);
  });
});

// #255 — one search window per path (tests/fixtures/dialogs), which differ only by what the keyboard
// can do with them. What is held here: the record of what happened, the defects, and everything
// that is NOT one.
describe("a dialog, opened, crossed and closed with the keyboard", () => {
  const PAGE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "dialogs", "index.html");
  const button = (name: string) => ({ action: "click" as const, target: { role: "button", name } });
  const open = button("Rechercher");
  const close = { action: "click" as const, target: { css: "#fermer" } };
  const pressEscape = { action: "press" as const, key: "Escape" };
  const JOURNEYS: Record<string, JourneyStep[]> = {
    native: [open, pressEscape, open, close],
    bouton: [open, pressEscape, close],
    ouverte: [open, pressEscape, close],
    finale: [open],
    enfermee: [open, pressEscape, close],
    confirmation: [open, pressEscape],
    champ: [open, close],
    volet: [open, close],
    fugace: [open, { ...close, timeoutMs: 500 }],
    absent: [{ ...button("Filtrer"), timeoutMs: 500 }, pressEscape],
  };
  let dir = "";
  let site: Server | undefined;
  let replay: JourneyRunResult;
  let audit: AuditResult;

  beforeAll(async () => {
    if (!browserAvailable) return;
    site = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(readFileSync(PAGE));
    });
    await new Promise<void>((resolve) => site!.listen(0, "127.0.0.1", resolve));
    const addr = site.address();
    const baseUrl = typeof addr === "object" && addr ? `http://127.0.0.1:${addr.port}/` : "";
    dir = mkdtempSync(join(tmpdir(), "u11y-dialogs-"));
    const entries = Object.entries(JOURNEYS).map(([name, steps]) => ({
      journey: { name, startUrl: `/${name === "absent" ? "native" : name}`, steps },
      file: name,
    }));
    replay = await runJourneys(entries, { root: dir, cwd: process.cwd(), lang: "fr", keyboard: true, baseUrl });
    audit = auditCaptures(dir, replay.records);
  }, 600_000);
  afterAll(() => {
    site?.close();
  });

  const steps = (name: string) => replay.records.find((r) => r.name === name)!.steps;
  const seen = (name: string) => steps(name).flatMap((s) => s.dialogs ?? []);
  const OWN = ["keyboard-trap", "keyboard-unreachable", "dialog-focus"];
  /** What the journey reports, as `<step> <engine>`. */
  const defects = (name: string) =>
    steps(name).flatMap((s) => replay.findings.filter((f) => s.page && f.sample?.id === s.page && OWN.includes(f.engine)).map((f) => `${s.n} ${f.engine}`));
  const messages = (name: string) => replay.findings.filter((f) => f.sample?.id.startsWith(`${name}-`) && OWN.includes(f.engine)).map((f) => f.message);
  const load = (name: string, n: number) => {
    const file = join(dir, PAGES_DIR, steps(name)[n]!.page!, "dom.html");
    const doc = parseHtml(readFileSync(file, "utf8"), file);
    attachSignals(doc);
    return doc;
  };
  const brief = (id: string, name: string) =>
    (buildAdjudicationWorklist(audit, { cwd: dir, standard: "rgaa" }).find((i) => i.criteriaId === id)?.evidence ?? [])
      .map((e) => e.note ?? "")
      .filter((n) => n.includes(`journey "${name}"`))
      .join("\n");

  bit("records both states and what each key did, and finds nothing wrong with the native dialog", () => {
    expect(steps("native").map((s) => s.status)).toEqual(["done", "done", "done", "done", "done"]);
    const at = (n: number, id: string) => {
      const doc = load("native", n);
      const { visual, at: ax, tab } = exposureOf(doc.byId.get(id)!, doc);
      return `${visual} ${ax} ${tab}`;
    };
    // Closed, then open: the field is exposed, and showModal() has taken the page behind away.
    expect([at(0, "mot"), at(0, "ouvrir")]).toEqual(["no no no", "yes yes yes"]);
    expect([at(1, "mot"), at(1, "ouvrir")]).toEqual(["yes yes yes", "yes no no"]);
    const heard = (n: number) => load("native", n).signals!.sr!.entries.map((e) => `${e.role} ${e.name}`);
    expect(heard(0)).toContain("button Rechercher");
    expect(heard(1)).toEqual(expect.arrayContaining(["textbox Mot recherché", "button Fermer"]));
    expect(heard(1)).not.toContain("button Rechercher");
    expect(seen("native").map((o) => [o.step, o.by, o.event, o.focus, o.kept])).toEqual([
      [1, 'click button "Rechercher"', "opened", 'textbox "Mot recherché"', true],
      [2, "press Escape", "closed", 'button "Rechercher"', true],
      [3, 'click button "Rechercher"', "opened", 'textbox "Mot recherché"', true],
      [4, "click css #fermer", "closed", 'button "Rechercher"', true],
    ]);
    // Tab goes through the browser's own interface, never through the page behind.
    expect(seen("native")[0]).toMatchObject({
      modal: "native",
      tab: { forward: ['button "Fermer"', "<body>", 'textbox "Mot recherché"'], backward: ["<body>", 'button "Fermer"', 'textbox "Mot recherché"'] },
    });
    expect(seen("native")[0]!.tab).not.toHaveProperty("left");
    expect(defects("native")).toEqual([]);
  });

  bit("Escape doing nothing is recorded, and is not a defect when a button closes the dialog", () => {
    expect(seen("bouton").map((o) => [o.by, o.event, o.kept])).toEqual([
      ['click button "Rechercher"', "opened", true],
      ["press Escape", "open", true],
      ["click css #fermer", "closed", true],
    ]);
    expect(defects("bouton")).toEqual([]);
    for (const id of ["12.8", "12.9", "7.3"])
      expect(brief(id, "bouton"), id).toMatch(
        /"press Escape": still open.*"click css #fermer": closed, focus back on what opened it.*no RGAA test asks for Escape/,
      );
  });

  bit("reports the focus that walks out of a modal dialog, and the focus lost on closing, with the key and both states", () => {
    expect(defects("ouverte")).toEqual(["1 dialog-focus", "3 dialog-focus"]);
    expect(messages("ouverte")).toEqual([
      expect.stringMatching(/mais Tab en sort : le focus atteint link "Ouvrages", dans la page située derrière/),
      expect.stringMatching(
        /s'est fermée \(« click css #fermer »\).*button "Rechercher" qui l'avait ouverte : il était sur button "Fermer", il est sur <body>/,
      ),
    ]);
    expect(audit.findings.filter((f) => f.ruleId === "dyn-dialog-focus").map((f) => [f.page, f.criteriaId])).toEqual(
      expect.arrayContaining([
        [steps("ouverte")[1]!.page, "2.4.3"],
        [steps("ouverte")[3]!.page, "2.4.3"],
      ]),
    );
  });

  bit("follows the focus through the browser's own interface: out onto the page is out of the modal dialog", () => {
    expect(seen("finale")[0]!.tab).toMatchObject({ forward: ['button "Fermer"', "<body>", 'link "Accueil"'], left: { key: "Tab", to: 'link "Accueil"' } });
    expect(defects("finale")).toEqual(["1 dialog-focus"]);
  });

  bit("reports the close control of a modal dialog that Tab never reaches: being held inside does not excuse it", () => {
    expect(steps("enfermee")[3]).toMatchObject({ status: "done", keyboard: "unreachable" });
    expect(defects("enfermee")).toContain("3 keyboard-unreachable");
    expect(replay.findings.find((f) => f.engine === "keyboard-unreachable" && f.sample?.id === steps("enfermee")[3]!.page)?.selector).toBe("div#fermer");
    expect(brief("7.3", "enfermee")).toMatch(/with the POINTER: the keyboard never reached it/);
  });

  bit("does not take a dialog with a single control for a trap, and still finds one inside a dialog", () => {
    expect(defects("confirmation")).toEqual([]);
    expect(load("confirmation", 1).signals!.probes!.probed).toContain("2.1.2");
    expect(defects("champ").filter((d) => d.endsWith("keyboard-trap"))).toEqual(["1 keyboard-trap", "2 keyboard-trap"]);
    expect(steps("champ")[2]!.keyboard).toBe("trap");
  });

  bit("asks nothing of a dialog that is not modal: the focus enters with Tab, and leaves", () => {
    expect(seen("volet")[0]).toMatchObject({ modal: "no", kept: false, tab: { enters: true, left: { key: "Tab", to: 'link "Ouvrages"' } } });
    expect(defects("volet")).toEqual([]);
  });

  bit("a dialog that closes under the probes, or a trigger that is not there, is a gap in the coverage and no defect", () => {
    expect([defects("fugace"), defects("absent")]).toEqual([[], []]);
    const entry = (state: string) => audit.scope.collection!.entries.find((e) => e.state === state)!;
    const probes = load("fugace", 1).signals!.probes!;
    expect(probes.probed).toEqual([]);
    expect(probes.skipped).toContainEqual({ sc: "2.1.2", why: expect.stringMatching(/closed while the probes ran/) });
    expect(entry("fugace#1").status).toBe("partial");
    expect(steps("fugace")[2]).toMatchObject({ status: "failed", reason: expect.stringMatching(/none visible within 500 ms/) });
    expect(steps("absent")[1]).toMatchObject({ status: "failed", reason: expect.stringMatching(/locator not found/) });
    for (const state of ["fugace#2", "absent#1", "absent#2"]) expect(entry(state).status, state).toBe("missing");
    expect(brief("12.8", "fugace")).toMatch(/no captured step closes it.*NOT measured/);
  });

  bit("tells the sequence in the annex, in both languages", () => {
    const scope = { manifest: "", journeys: replay.records };
    expect(renderJourneys(scope, "fr").join("\n")).toMatch(/press Escape \| terminée \| `bouton-02[^|]*\| dialog "Rechercher un ouvrage" toujours ouverte/);
    expect(renderJourneys(scope, "en").join("\n")).toMatch(/closed, focus not back on its trigger \(on `<body>`\)/);
  });
});

// #256 — one form per path (tests/fixtures/context-change), which differ only by what happens when
// they are used. What the user asked for, and what a list does in place, is never a failure.
describe("a change of context, around each action", () => {
  const PAGE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "context-change", "index.html");
  const choose: JourneyStep = { action: "select", target: { label: "Type de document" }, value: "film" };
  const type: JourneyStep = { action: "fill", target: { label: "Mot recherché" }, value: "atlas" };
  const submit: JourneyStep = { action: "click", target: { role: "button", name: "Rechercher" } };
  const enter: JourneyStep = { action: "press", key: "Enter" };
  const JOURNEYS: Record<string, JourneyStep[]> = {
    choix: [choose],
    annonce: [choose],
    entete: [type, submit],
    valide: [type, enter],
    fenetre: [{ action: "click", target: { role: "button", name: "Chercher" } }, type, submit],
    direct: [type],
    saut: [{ action: "fill", target: { label: "Jour" }, value: "12" }],
    focus: [type, submit],
    quitte: [type],
    guichet: [choose],
    intact: [{ action: "press", key: "Escape" }],
  };
  // What the pointer does differently: it lands on the control at once.
  const BY_POINTER = ["choix", "fenetre", "direct", "saut", "focus"];
  const START: Record<string, string> = { valide: "entete" };
  let dir = "";
  let site: Server | undefined;
  let audit: AuditResult;
  const replays: Record<string, JourneyRunResult> = {};

  const replay = (root: string, keyboard: boolean, baseUrl: string) =>
    runJourneys(
      Object.entries(JOURNEYS)
        .filter(([name]) => keyboard || BY_POINTER.includes(name))
        .map(([name, steps]) => ({ journey: { name, startUrl: `/${START[name] ?? name}`, steps }, file: name })),
      { root, cwd: process.cwd(), lang: "fr", keyboard, baseUrl },
    );
  beforeAll(async () => {
    if (!browserAvailable) return;
    site = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(readFileSync(PAGE));
    });
    await new Promise<void>((resolve) => site!.listen(0, "127.0.0.1", resolve));
    const addr = site.address();
    const baseUrl = typeof addr === "object" && addr ? `http://127.0.0.1:${addr.port}/` : "";
    dir = mkdtempSync(join(tmpdir(), "u11y-context-"));
    replays.keyboard = await replay(dir, true, baseUrl);
    replays.pointer = await replay(mkdtempSync(join(tmpdir(), "u11y-context-")), false, baseUrl);
    audit = auditCaptures(dir, replays.keyboard.records);
  }, 600_000);
  afterAll(() => {
    site?.close();
  });

  const steps = (name: string, mode = "keyboard") => replays[mode]!.records.find((r) => r.name === name)!.steps;
  const seen = (name: string, mode = "keyboard") => steps(name, mode).flatMap((s) => s.contexts ?? []);
  const path = (url: string) => new URL(url).pathname;
  /** What the replay charges, as `<state> <success criterion>`. */
  const defects = (name: string, mode = "keyboard") =>
    replays[mode]!.findings.filter((f) => f.engine.startsWith("context-on-") && f.sample?.id.startsWith(`${name}-`)).map(
      (f) => `${steps(name, mode).find((s) => s.page === f.sample!.id)!.n} ${f.criteriaId} ${f.selector}`,
    );
  const brief = (name: string) =>
    (buildAdjudicationWorklist(audit, { cwd: dir, standard: "rgaa" }).find((i) => i.criteriaId === "7.4")?.evidence ?? [])
      .map((e) => `${e.selector} ${e.note ?? ""}`)
      .filter((n) => n.includes(`journey "${name}"`))
      .join("\n");

  bit("documents the page that a choice loads, with the action and both states, on the page that did it", () => {
    for (const mode of ["keyboard", "pointer"]) {
      expect(seen("choix", mode), mode).toMatchObject([
        {
          step: 1,
          action: "selection",
          by: 'select label "Type de document" = "film"',
          selector: "select#type",
          name: 'combobox "Type de document"',
          before: { title: "Catalogue", focus: 'combobox "Type de document"' },
          after: { title: "Films", focus: "<body>" },
          loaded: true,
        },
      ]);
      expect([path(seen("choix", mode)[0]!.before.url), path(seen("choix", mode)[0]!.after.url)]).toEqual(["/choix", "/films"]);
      expect(defects("choix", mode), mode).toEqual(["0 3.2.2 select#type"]);
    }
    const f = audit.findings.filter((x) => x.ruleId === "dyn-context-on-input" && x.page === steps("choix")[0]!.page);
    expect(f.map((x) => x.selectorHint)).toEqual(["select#type"]);
    expect(f[0]!.message).toMatch(/Avant : « Catalogue » \(.*\/choix\)\. Après : « Films » \(.*\/films\)/);
    expect(brief("choix")).toMatch(
      /^select#type .*selection, "select .*ANOTHER PAGE, "Catalogue" \(\/choix\) → "Films" \(\/films\).*no text near it announces/,
    );
  });

  bit("keeps the text that announces the same change, and leaves it to judge", () => {
    expect(seen("annonce")).toMatchObject([{ loaded: true, warning: "La page se recharge automatiquement dès que vous choisissez un type." }]);
    expect(defects("annonce")).toEqual([]);
    expect(brief("annonce")).toMatch(/ANOTHER PAGE.*text near it: "La page se recharge automatiquement/);
  });

  bit("charges nothing to a search the user sends, in a header, in a window, with the button or with Enter", () => {
    for (const [mode, name] of [
      ["keyboard", "entete"],
      ["keyboard", "valide"],
      ["keyboard", "fenetre"],
      ["pointer", "fenetre"],
    ] as const) {
      expect(
        steps(name, mode).map((s) => s.status),
        `${mode} ${name}`,
      ).toEqual(steps(name, mode).map(() => "done"));
      expect(seen(name, mode).at(-1), `${mode} ${name}`).toMatchObject({ action: "activation", loaded: true, after: { title: "Films" } });
      expect(defects(name, mode), `${mode} ${name}`).toEqual([]);
    }
    expect(seen("fenetre")[0]).toMatchObject({ action: "activation", dialog: 'dialog "Recherche"' });
    expect(brief("entete")).toMatch(/textbox "Mot recherché".*input, "fill .*nothing changes/);
  });

  bit("records a list updated in place as that: same page, same focus, no failure", () => {
    for (const mode of ["keyboard", "pointer"]) {
      expect(seen("direct", mode), mode).toMatchObject([
        { action: "input", content: "ul#resultats", before: { focus: 'textbox "Mot recherché"' }, after: { focus: 'textbox "Mot recherché"' } },
      ]);
      expect(seen("direct", mode)[0]).not.toHaveProperty("loaded");
      expect(defects("direct", mode), mode).toEqual([]);
    }
    // The page's own listener, and none of the replay's.
    const scripts = JSON.parse(readFileSync(join(dir, PAGES_DIR, steps("direct")[1]!.page!, "scripts.json"), "utf8")) as ScriptsDigest;
    expect([scripts.listeners?.map((l) => `${l.selector} ${l.events}`), scripts.delegated ?? []]).toEqual([["input#mot input"], []]);
    expect(brief("direct")).toMatch(/text updated in place in ul#resultats, same page, address now \/direct\?mot=atlas/);
  });

  bit("reports the focus a script moves while the user types", () => {
    for (const mode of ["keyboard", "pointer"]) {
      expect(seen("saut", mode), mode).toMatchObject([{ action: "input", moved: true, after: { focus: 'textbox "Mois"' } }]);
      expect(defects("saut", mode), mode).toEqual(["1 3.2.2 input#jour"]);
    }
  });

  bit("reports the page left on focus alone, names the field, and says that the step was not performed", () => {
    for (const mode of ["keyboard", "pointer"]) {
      expect(seen("focus", mode), mode).toMatchObject([{ action: "focus", selector: "input#mot", loaded: true, before: { focus: "<body>" } }]);
      expect(defects("focus", mode), mode).toEqual(["0 3.2.1 input#mot"]);
      expect(steps("focus", mode).map((s) => s.status)).toEqual(["done", "failed", "not-run"]);
      expect(steps("focus", mode)[1]!.reason).toMatch(/replaced when textbox "Mot recherché" took the focus/);
    }
  });

  bit("reports a field that acts once it is left, and credits no probe to the page it left", () => {
    expect(seen("quitte")).toMatchObject([{ action: "input", selector: "input#mot", loaded: true }]);
    expect(defects("quitte")).toEqual(["1 3.2.2 input#mot"]);
    const probes = JSON.parse(readFileSync(join(dir, PAGES_DIR, steps("quitte")[1]!.page!, "probes.json"), "utf8"));
    expect(probes.probed).toEqual([]);
    expect(probes.skipped).toContainEqual({ sc: "2.4.7", why: expect.stringMatching(/another page replaced/) });
  });

  bit("reports the window a choice opens", () => {
    expect(seen("guichet")).toMatchObject([{ action: "selection", opened: expect.stringMatching(/\/films$/) }]);
    expect(defects("guichet")).toEqual(["1 3.2.2 select#type"]);
  });

  bit("holds back the conformity of 7.4 where a form was not used, and names the field", () => {
    const harvested = new Set(audit.scope.collection!.entries.map((e) => e.page));
    const missing = verdictRefusals(evidenceBase(audit, dir), "rgaa", { criterion: "7.4", verdict: "C", citations: [], harvested }).filter((r) =>
      r.detail?.startsWith("never exercised"),
    );
    // Escape was pressed on one page, the other field only had the focus. The month of "saut" was never
    // typed in either, and nothing is asked of it: its capture proves that no script listens to it.
    expect(new Set(missing.map((r) => `${r.state!.split("#")[0]} ${r.detail}`))).toEqual(
      new Set(["intact never exercised: select#type", "focus never exercised: input#mot"]),
    );
  });

  bit("tells each change in the annex, in both languages", () => {
    const scope = { manifest: "", journeys: replays.keyboard!.records };
    expect(renderJourneys(scope, "fr").join("\n")).toMatch(/choix d'une valeur dans combobox "Type de document" : autre page \(.*\/choix → .*\/films\)/);
    expect(renderJourneys(scope, "en").join("\n")).toMatch(/typing in textbox "Mot recherché": text changed in place \(ul#resultats\)/);
  });
});

// #260 — Tab stops once on a group; the arrow keys go through the rest of it.
describe("a control of a group, reached with the keyboard", () => {
  const PAGES: Record<string, string> = {
    radios: `<form><label><input type="radio" name="t" checked> Tout</label><label><input type="radio" name="t"> Livres</label><label><input type="radio" name="t" id="cible"> Films</label></form><button>Suite</button>`,
    onglets: `<div role="tablist"><button role="tab" aria-selected="true">Un</button><button role="tab" aria-selected="false" tabindex="-1" id="cible">Deux</button></div><button>Suite</button>`,
  };
  bit("reaches the radio button, and reports the tab no arrow key goes to", async () => {
    const site = createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="fr"><head><title>Essai</title></head><body>${PAGES[(req.url ?? "/").slice(1)] ?? ""}</body></html>`);
    });
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    try {
      const addr = site.address();
      const baseUrl = typeof addr === "object" && addr ? `http://127.0.0.1:${addr.port}/` : "";
      const entries = Object.keys(PAGES).map((name) => ({
        journey: { name, startUrl: `/${name}`, steps: [{ action: "click" as const, target: { css: "#cible" } }] },
        file: name,
      }));
      const { records, findings } = await runJourneys(entries, {
        root: mkdtempSync(join(tmpdir(), "u11y-groups-")),
        cwd: process.cwd(),
        lang: "en",
        keyboard: true,
        baseUrl,
      });
      expect(records.map((r) => [r.name, r.steps[1]!.status, r.steps[1]!.keyboard])).toEqual([
        ["radios", "done", "focus"],
        ["onglets", "done", "unreachable"],
      ]);
      expect(findings.filter((f) => f.engine === "keyboard-unreachable").map((f) => f.selector)).toEqual(["button#cible"]);
    } finally {
      site.close();
    }
  });

  const SAYS = `<p id="n" role="status"></p><button>Suite</button>`;
  const radio = (id: string, then: string, more = "") => `<label><input type="radio" name="t" id="${id}" onchange="${then}" ${more}> ${id}</label>`;
  const write = (text: string, after = 0) => `setTimeout(() => { document.getElementById('n').textContent = '${text}' }, ${after})`;
  const CHOICES: Record<string, { body: string; action?: "click" | "check" | "press" }> = {
    // The arrow that gives it the focus chooses it, and the page answers at once.
    filtre: { body: `${radio("tout", "", "checked")}${radio("films", "document.getElementById('n').textContent = '3 résultats'")}${SAYS}` },
    // Two others are crossed on the way, and one of them is slow to answer.
    croisee: {
      body: `${radio("tout", write("12 résultats"), "checked")}${radio("livres", write("5 résultats", 150))}${radio("revues", write("4 résultats", 150))}${radio("films", write("3 résultats"))}${SAYS}`,
      action: "click",
    },
    touche: { body: `${radio("tout", "", "checked")}${radio("films", "document.getElementById('n').textContent = '3 résultats'")}${SAYS}`, action: "press" },
    // What was chosen is another page.
    depart: { body: `${radio("tout", "", "checked")}${radio("films", "location.href = '/filtre'")}` },
    // A component that only moves the focus with its arrows: the step still has to choose.
    compose: {
      body: `<div role="radiogroup" aria-label="Type"><span role="radio" aria-checked="true" tabindex="0" onkeydown="if (event.key === 'ArrowDown') document.getElementById('films').focus()">tout</span>
        <span id="films" role="radio" aria-checked="false" tabindex="-1" onkeydown="if (event.key === ' ') { this.setAttribute('aria-checked', 'true'); document.getElementById('n').textContent = '3 résultats' }">films</span></div>${SAYS}`,
    },
  };
  bit("observes what the arrow that chooses a radio button sets off, and not what the ones crossed do", async () => {
    const site = createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="fr"><head><title>${req.url}</title></head><body>${CHOICES[(req.url ?? "/").slice(1)]?.body ?? ""}</body></html>`);
    });
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    try {
      const addr = site.address();
      const baseUrl = typeof addr === "object" && addr ? `http://127.0.0.1:${addr.port}/` : "";
      const entries = Object.entries(CHOICES).map(([name, { action = "check" }]) => ({
        journey: { name, startUrl: `/${name}`, steps: [{ action, target: { css: "#films" }, ...(action === "press" ? { key: "Space" } : {}) }] },
        file: name,
      }));
      const { records } = await runJourneys(entries, {
        root: mkdtempSync(join(tmpdir(), "u11y-choices-")),
        cwd: process.cwd(),
        lang: "en",
        keyboard: true,
        baseUrl,
      });
      const step = (name: string) => records.find((r) => r.name === name)!.steps[1]!;
      for (const name of ["filtre", "croisee", "touche", "compose"]) {
        expect(step(name), name).toMatchObject({ status: "done", keyboard: "focus" });
        const seen = step(name).contexts ?? [];
        expect(
          seen.filter((o) => o.action !== "focus").map((o) => [o.action, o.selector.split("#")[1], o.with]),
          name,
        ).toEqual([["selection", "films", "keyboard"]]);
        expect(
          seen.flatMap((o) => o.messages ?? []),
          name,
        ).toMatchObject([{ text: "3 résultats", region: { role: "status", before: true } }]);
        expect(seen.flatMap((o) => o.messages ?? [])[0], name).not.toHaveProperty("focused");
        expect(
          seen.flatMap((o) => o.reveals ?? []),
          name,
        ).toEqual([]);
      }
      expect(step("depart")).toMatchObject({ status: "done", contexts: [{ action: "selection", selector: "input#films", loaded: true }] });
      expect(step("depart").contexts).toHaveLength(1);
    } finally {
      site.close();
    }
  });
});
