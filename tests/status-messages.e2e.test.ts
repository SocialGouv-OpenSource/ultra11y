// What an action makes the page say (#257), over a real browser: one scenario per path of
// tests/fixtures/status-messages. Nothing here says that a screen reader spoke a message.
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { startBehaviour } from "../src/behaviour.js";
import type { JourneyStep } from "../src/journey.js";
import { type JourneyRunResult, runJourneys } from "../src/journey-run.js";
import { renderJourneys } from "../src/report.js";
import { readSnapshot, PAGES_DIR } from "../src/snapshot.js";
import type { AuditResult } from "../src/types.js";
import { evidenceBase, refusalText, verdictRefusals } from "../src/verdict-support.js";
import { auditCaptures } from "./complete-capture.js";

const PAGE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "status-messages", "index.html");
const search: JourneyStep[] = [
  { action: "fill", target: { label: "Mot recherché" }, value: "atlas" },
  { action: "click", target: { role: "button", name: "Rechercher" } },
];
const press = (name: string, more: Partial<JourneyStep> = {}): JourneyStep[] => [{ action: "click", target: { role: "button", name }, ...more }];
const JOURNEYS: Record<string, JourneyStep[]> = {
  muette: search,
  annoncee: search,
  double: search,
  inseree: search,
  partielle: search,
  vide: search,
  consentement: press("Tout refuser", { consent: "refused" }),
  nondit: press("Tout refuser"),
  erreur: press("Enregistrer"),
  alerte: press("Enregistrer"),
  focus: press("Envoyer"),
  focusboite: press("Envoyer"),
  focusencadre: press("Envoyer"),
  focusprincipal: press("Envoyer"),
  focusformulaire: press("Envoyer"),
  focusresultats: press("Trier"),
  progression: press("Importer"),
  panneau: press("Aide"),
};

let available = false;
let site: Server | undefined;
let dir = "";
let run: JourneyRunResult;
let audit: AuditResult;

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
    if (req.url === "/api") return void setTimeout(() => res.end("3"), 700);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(readFileSync(PAGE));
  });
  await new Promise<void>((resolve) => site!.listen(0, "127.0.0.1", resolve));
  const at = site.address();
  const baseUrl = typeof at === "object" && at ? `http://127.0.0.1:${at.port}/` : "";
  dir = mkdtempSync(join(tmpdir(), "u11y-messages-"));
  const entries = Object.entries(JOURNEYS).map(([name, steps]) => ({
    journey: { name, startUrl: `/${name === "nondit" ? "consentement" : name}`, steps },
    file: name,
  }));
  run = await runJourneys(entries, { root: dir, cwd: process.cwd(), lang: "fr", keyboard: true, baseUrl });
  audit = auditCaptures(dir, run.records);
}, 600_000);
afterAll(() => {
  site?.close();
});
const bit = (name: string, fn: () => unknown) =>
  it(name, async (ctx) => {
    if (!available) ctx.skip();
    await fn();
  });

const steps = (name: string) => run.records.find((r) => r.name === name)!.steps;
const last = (name: string) => steps(name).at(-1)!;
const messages = (name: string) => last(name).contexts?.flatMap((o) => o.messages ?? []) ?? [];
const charged = (name: string) => run.findings.filter((f) => f.engine === "live-region" && f.sample?.id.startsWith(`${name}-`)).map((f) => f.selector);
const brief = (name: string, id = "7.5") =>
  (buildAdjudicationWorklist(audit, { cwd: dir, standard: "rgaa" }).find((i) => i.criteriaId === id)?.evidence ?? [])
    .map((e) => `${e.selector} ${e.note ?? ""}`)
    .filter((n) => n.includes(`journey "${name}"`))
    .join("\n");
const refused = (name: string, test: string) =>
  verdictRefusals(evidenceBase(audit, dir), "rgaa", {
    criterion: "7.5",
    verdict: "C",
    page: last(name).page!,
    citations: [{ file: join(dir, PAGES_DIR, last(name).page!, "dom.html"), line: 1, selector: "p#etat", tests: [test] }],
    testsNotApplicable: Object.fromEntries(["7.5.1", "7.5.2", "7.5.3"].filter((t) => t !== test).map((t) => [t, "No such message."])),
  });

describe("what the page says after an action", () => {
  bit("ties a silent result to the action that brought it, once the server answered", () => {
    expect(messages("muette")).toMatchObject([{ selector: "p#compte", text: "3 résultats", exposed: true }]);
    expect(messages("muette")[0]).not.toHaveProperty("region");
    expect(messages("muette")[0]!.at).toBeGreaterThan(600);
    expect(last("muette").contexts).toMatchObject([{ action: "activation", name: 'button "Rechercher"', after: { focus: 'button "Rechercher"' } }]);
    expect(charged("muette")).toEqual(["p#compte"]);
    expect(brief("muette")).toMatch(
      /^p#compte .*2\. "click button "Rechercher"" → "3 résultats"; in NO live region; reads like a result or a state \(7\.5\.1\).*NO, it asks for role="status"/,
    );
  });

  bit("keeps « loading » and the result apart, each under its own test, in a region that was there before", () => {
    expect(messages("annoncee")).toMatchObject([
      { text: "Chargement des résultats…", gone: true, region: { role: "status", before: true } },
      { text: "3 résultats", exposed: true, region: { role: "status", before: true } },
    ]);
    expect(charged("annoncee")).toEqual([]);
    expect(brief("annoncee")).toMatch(/Chargement.*a progress \(7\.5\.3\): form asked for\? yes/);
    expect(brief("annoncee")).toMatch(/3 résultats.*a result or a state \(7\.5\.1\): form asked for\? yes/);
    for (const test of ["7.5.1", "7.5.3"]) expect(refused("annoncee", test), test).toEqual([]);
    // No error was shown there: 7.5.2 cannot be passed on the result.
    expect(refused("annoncee", "7.5.2")).toMatchObject([{ tests: ["7.5.2"], cause: "unobserved", artefact: "message:7.5.2" }]);
  });

  bit("does not charge a text that is spoken from another place", () => {
    expect(messages("double").map((m) => m.region?.role)).toEqual([undefined, "status"]);
    expect(charged("double")).toEqual([]);
  });

  bit("says of a region inserted with its text that only a real reader can tell", () => {
    expect(messages("inseree")).toMatchObject([{ text: "Aucun résultat pour cette recherche.", region: { role: "status", before: false } }]);
    expect(charged("inseree")).toEqual([]);
    expect(brief("inseree")).toMatch(/INSERTED with it: only a real reader/);
  });

  bit("asks for the whole equivalent: aria-live alone is not role=status", () => {
    expect(messages("partielle")).toMatchObject([{ region: { live: "polite", before: true } }]);
    expect(brief("partielle")).toMatch(/7\.5\.1\): form asked for\? NO, it asks for role="status", or aria-live="polite" with aria-atomic="true"/);
  });

  bit("does not pass a criterion on a region nothing was written in", () => {
    expect(messages("vide")).toEqual([]);
    const [r] = refused("vide", "7.5.1");
    expect(r).toMatchObject({ cause: "unobserved", artefact: "message:7.5.1" });
    expect(refusalText(r!, "fr")).toMatch(/jamais été observé/);
  });

  bit("records the notice of the consent manager, and the answer the step declares, never one by default", () => {
    expect(messages("consentement")).toMatchObject([{ selector: "p#avis", text: "Vos choix sont enregistrés." }]);
    expect(charged("consentement")).toEqual(["p#avis"]);
    const consent = (name: string) => steps(name).map((s) => readSnapshot(join(dir, PAGES_DIR, s.page!))!.meta.consent);
    expect(consent("consentement")).toEqual(["none", "refused"]);
    expect(consent("nondit")).toEqual(["none", "unknown"]);
    expect(last("nondit").note).toMatch(/say what the step answers/);
    expect(consent("muette")).toEqual([undefined, undefined, undefined]);
  });

  bit("does not take role=status for an error, and takes role=alert", () => {
    expect(brief("erreur")).toMatch(/an error or a suggestion \(7\.5\.2\): form asked for\? NO, it asks for role="alert"/);
    expect(brief("alerte")).toMatch(/\(7\.5\.2\): form asked for\? yes/);
  });

  bit("sets a message that takes the focus apart: a change of context", () => {
    expect(messages("focus")).toMatchObject([{ text: "Votre demande est envoyée.", focused: true }]);
    expect(charged("focus")).toEqual([]);
    expect(brief("focus")).toMatch(/a change of context, not a status message/);
    expect(refused("focus", "7.5.1")).toMatchObject([{ cause: "unobserved" }]);
  });

  bit("does the same when the box around it takes the focus, and not when that box holds much more", () => {
    for (const name of ["focusboite", "focusencadre"]) {
      expect(messages(name), name).toMatchObject([{ text: "Votre demande est envoyée.", focused: true }]);
      expect(charged(name), name).toEqual([]);
      expect(refused(name, "7.5.1"), name).toMatchObject([{ cause: "unobserved" }]);
    }
    for (const name of ["focusprincipal", "focusformulaire", "focusresultats"]) {
      expect(messages(name), name).toHaveLength(1);
      expect(messages(name)[0], name).not.toHaveProperty("focused");
      expect(charged(name), name).toEqual(["p#etat"]);
      expect(
        refused(name, "7.5.1").map((x) => x.cause),
        name,
      ).not.toContain("unobserved");
    }
  });

  bit("follows a progress bar", () => {
    expect(messages("progression").map((m) => [m.text, m.progress, m.region?.role])).toEqual([
      ["Import 20", true, "progressbar"],
      ["Import 60", true, "progressbar"],
      ["Import 100", true, "progressbar"],
    ]);
    expect(brief("progression")).toMatch(/a progress \(7\.5\.3\): form asked for\? yes/);
  });

  bit("takes the panel of a disclosure for its content", () => {
    expect(messages("panneau")).toEqual([]);
    expect(charged("panneau")).toEqual([]);
  });

  bit("tells each message in the annex, in both languages, and leaves 7.4 out of it", () => {
    const scope = { manifest: "", journeys: run.records };
    expect(renderJourneys(scope, "fr").join("\n")).toMatch(/activation de button "Rechercher" : .*message « 3 résultats » hors de toute région live/);
    expect(renderJourneys(scope, "en").join("\n")).toMatch(/message "3 résultats" in a live region \(role="status"\)/);
    expect(brief("muette", "7.4")).not.toMatch(/live region/);
  });
});

describe("what the live regions of a capture came to say", () => {
  const REGIONS = `<style>.compact{font-weight:bold}.ferme{display:none}@media (max-width:400px){.long{display:none}}</style>
    <p id="classe" role="status">3 résultats</p>
    <p id="devient" role="status">3 résultats</p>
    <p id="efface" role="status">3 résultats</p>
    <p id="coupe" role="status">3 résultats<span class="long"> sur 12 fiches</span></p>
    <p id="montre" role="alert" hidden>Erreur : champ manquant</p>
    <p id="tait" role="status"></p>
    <div id="barre" role="status"><progress value="0.2" aria-label="Import"></progress></div>
    <div id="rang" role="status"><b>3</b> résultats</div><div id="zone"></div>`;
  const ACT = `(async () => {
    const $ = (id) => document.getElementById(id);
    for (const id of ['classe', 'coupe', 'rang']) $(id).classList.toggle('compact');
    $('classe').setAttribute('style', 'letter-spacing: 1px');
    $('devient').textContent = 'Erreur : le service ne répond pas';
    $('efface').textContent = '';
    $('montre').hidden = false;
    $('tait').innerHTML = '<span aria-hidden="true">Erreur muette</span>';
    $('barre').firstElementChild.value = 0.6;
    $('rang').innerHTML = $('rang').innerHTML;
    $('zone').innerHTML = '<p id="venu" role="status">5 résultats</p>';
    await new Promise((r) => setTimeout(r, 50));
    $('montre').hidden = true;
    await new Promise((r) => setTimeout(r, 50));
    $('montre').hidden = false;
  })()`;

  bit("is what appeared in them, never an attribute that moved nor a text that was there", async () => {
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(`<!doctype html><html lang="fr"><head><title>Régions</title></head><body>${REGIONS}</body></html>`);
      const behaviour = await startBehaviour(page as never);
      await behaviour.idle();
      await page.evaluate(ACT);
      // A narrower window cuts a text, and the page answers with a class: nothing new is said.
      await page.setViewportSize({ width: 320, height: 800 });
      await page.evaluate("document.getElementById('coupe').classList.toggle('compact')");
      const digest = await behaviour.finish();
      const by = Object.fromEntries(
        (digest.liveRegions ?? []).map((r) => [r.selector.split("#")[1], [r.changed, (r.said ?? []).map((m) => m.text + (m.progress ? " (progress)" : ""))]]),
      );
      expect(by).toEqual({
        classe: [false, []],
        devient: [true, ["Erreur : le service ne répond pas"]],
        efface: [true, []],
        coupe: [false, []],
        montre: [true, ["Erreur : champ manquant"]],
        tait: [false, []],
        barre: [true, ["60 % (progress)"]],
        rang: [false, []],
        venu: [true, ["5 résultats"]],
      });
      expect(digest.liveRegions?.flatMap((r) => r.said ?? []).every((m) => m.phase === "interaction")).toBe(true);
    } finally {
      await browser.close();
    }
  });
});
