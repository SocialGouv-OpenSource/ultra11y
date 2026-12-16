// What RGAA 7.5 makes of the messages a journey observed (#257), without a browser: the measure
// itself is tests/status-messages.e2e.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { validateJourney } from "../src/journey.js";
import { PAGES_DIR, readSnapshot, validateSnapshotMeta } from "../src/snapshot.js";
import { type MessageKind, describeMessage, exposes, isUnannounced, messageKind, messageTests } from "../src/status-messages.js";
import type { ActionMessage, ContextObservation, JourneyRecord, ScriptsDigest } from "../src/types.js";
import { evidenceBase, verdictRefusals } from "../src/verdict-support.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";

const message = (over: Partial<ActionMessage> = {}): ActionMessage => ({ selector: "p#etat", text: "3 résultats", at: 40, ...over });
const held = (over: Partial<NonNullable<ActionMessage["region"]>>): ActionMessage =>
  message({ region: { selector: "p#etat", tag: "p", before: true, ...over } });

describe("the kind of a message, read off its words", () => {
  it.each<[string, MessageKind | undefined]>([
    ["3 résultats", "result"],
    ["Aucun résultat. Essayez un autre mot.", "result"],
    ["No results found", "result"],
    ["Vos choix sont enregistrés", "result"],
    ["Your message was sent", "result"],
    ["Votre message est envoyé.", "result"],
    ["Étape 2 sur 4", "progress"],
    ["Chargement…", "progress"],
    ["Recherche en cours, veuillez patienter", "progress"],
    ["Uploading 45 %", "progress"],
    ["Erreur : 3 champs à corriger", "error"],
    ["Échec de l'enregistrement", "error"],
    ["Vouliez-vous dire « atlas » ?", "error"],
    ["Please enter a valid address", "error"],
    ["Bienvenue dans le catalogue", undefined],
  ])("%s", (text, kind) => {
    expect(messageKind({ text })).toBe(kind);
  });
  it("speaks for its own test, and for none when its words say nothing", () => {
    expect(messageTests(message())).toEqual(["7.5.1"]);
    expect(messageTests(message({ text: "Bienvenue" }))).toEqual([]);
  });
});

describe("the form each test asks for, and the equivalents of the technical note", () => {
  const form = (region: Partial<NonNullable<ActionMessage["region"]>>) => (["result", "error", "progress"] as const).map((kind) => exposes(held(region), kind));
  it("is met by the role named", () => {
    expect(form({ role: "status" })).toEqual(["role", "no", "role"]);
    expect(form({ role: "alert" })).toEqual(["no", "role", "no"]);
    expect(form({ role: "log" })).toEqual(["no", "no", "role"]);
    expect(form({ role: "progressbar" })).toEqual(["no", "no", "role"]);
  });
  it("is met by aria-live only with what makes it the equivalent", () => {
    expect(form({ live: "polite", atomic: "true" })).toEqual(["equivalent", "no", "equivalent"]);
    expect(form({ live: "polite" })).toEqual(["no", "no", "equivalent"]);
    expect(form({ live: "assertive", atomic: "true" })).toEqual(["no", "equivalent", "no"]);
    expect(form({ live: "assertive" })).toEqual(["no", "no", "no"]);
  });
  it("is not met by a region that is silenced or hidden, and an implicit role is said to be one", () => {
    expect(form({ role: "status", live: "off" })).toEqual(["no", "no", "no"]);
    expect(form({ role: "status", hidden: true })).toEqual(["no", "no", "no"]);
    expect(form({ tag: "output" })).toEqual(["implicit", "no", "implicit"]);
  });
});

describe("a message nothing announces", () => {
  it("is one outside a region, silenced, or hidden; never one that takes the focus or is spoken elsewhere", () => {
    expect(isUnannounced(message())).toBe(true);
    expect(isUnannounced(held({ role: "status" }))).toBe(false);
    expect(isUnannounced(held({ role: "status", live: "off" }))).toBe(true);
    expect(isUnannounced(message({ focused: true }))).toBe(false);
    expect(isUnannounced(message(), [message(), held({ role: "status" })])).toBe(false);
  });
  it("is not any text of a block put in: its words have to say so", () => {
    expect(isUnannounced(message({ unsure: true }))).toBe(true);
    expect(isUnannounced(message({ unsure: true, text: "Un voyage en ballon" }))).toBe(false);
  });
  it("never says that a message in the tree was spoken", () => {
    const said = describeMessage({ ...held({ role: "status" }), exposed: true });
    expect(said).toMatch(/form asked for\? yes/);
    expect(said).not.toMatch(/announced|spoken/);
  });
});

describe("the consent, as an explicit state", () => {
  const journey = (step: object) => validateJourney({ name: "choix", startUrl: "/", steps: [step] });
  const target = { role: "button", name: "Tout accepter" };
  it("is declared by the step that answers, and by no other", () => {
    expect(journey({ action: "click", target, consent: "accepted" }).ok).toBe(true);
    expect(journey({ action: "click", target, consent: "yes" }).issues[0]).toMatchObject({ path: "steps[0].consent" });
    expect(journey({ action: "waitFor", target, consent: "refused" }).ok).toBe(false);
  });
  it("is kept in the capture, and an invented one is refused", () => {
    const meta = { v: 1, id: "accueil", name: "Accueil", url: "/" };
    expect(validateSnapshotMeta({ ...meta, consent: "refused" }).meta?.consent).toBe("refused");
    expect(validateSnapshotMeta({ ...meta, consent: "implied" }).ok).toBe(false);
  });
});

describe("7.5 on what was observed", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "u11y-messages-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const DOM = `<html lang="fr"><head><title>Liste</title></head><body><main><h1>Liste</h1>
<button id="chercher">Chercher</button><p id="etat" role="status"></p></main></body></html>`;
  const HERE = { url: "https://example.test/liste", title: "Liste", focus: 'button "Chercher"' };
  const refusals = (test: string, messages: ActionMessage[], scripts: Partial<ScriptsDigest> = {}, inRegion = "") => {
    const acted: ContextObservation = {
      journey: "liste",
      step: 1,
      action: "activation",
      by: 'click button "Chercher"',
      selector: "button#chercher",
      name: 'button "Chercher"',
      before: HERE,
      after: HERE,
      ...(messages.length ? { messages } : {}),
    };
    const capture = wholeCapture(
      "liste-01",
      DOM.replace('role="status">', `role="status">${inRegion}`),
      { probes: wholeProbes({ contexts: [acted] }), scripts: { v: 2, collected: "cdp", caps: {}, ...scripts } },
      { runner: "journey", url: HERE.url, journey: { name: "liste", step: 1, action: "click", keyboard: true } },
    );
    writeSnapshot(root, capture);
    expect(readSnapshot(join(root, PAGES_DIR, "liste-01"))?.probes?.contexts).toEqual([acted]);
    const journey: JourneyRecord = {
      name: "liste",
      file: "liste.json",
      keyboard: true,
      status: "done",
      steps: [{ n: 1, action: "click", label: acted.by, status: "done", page: "liste-01" }],
    };
    return verdictRefusals(evidenceBase(auditCaptures(root, [journey]), root), "rgaa", {
      criterion: "7.5",
      verdict: "C",
      citations: [{ file: join(root, PAGES_DIR, "liste-01/dom.html"), line: 2, selector: "p#etat", tests: [test] }],
      testsNotApplicable: Object.fromEntries(["7.5.1", "7.5.2", "7.5.3"].filter((t) => t !== test).map((t) => [t, "None on this page."])),
    }).map((r) => `${r.tests} ${r.cause}`);
  };
  it("an empty region proves nothing: the test stays open", () => {
    expect(refusals("7.5.1", [])).toEqual(["7.5.1 unobserved"]);
  });
  it("a message observed speaks for its own test", () => {
    expect(refusals("7.5.1", [held({ role: "status" })])).toEqual([]);
    expect(refusals("7.5.2", [held({ role: "status" })])).toEqual(["7.5.2 unobserved"]);
    expect(refusals("7.5.1", [message({ focused: true })])).toEqual(["7.5.1 unobserved"]);
  });
  it("a region whose content changed during the capture said something too", () => {
    const region = { i: 7, tag: "p", selector: "p#etat", role: "status", changed: true };
    const said = (text: string, more: { progress?: true } = {}) => ({ liveRegions: [{ ...region, said: [{ text, phase: "interaction" as const, ...more }] }] });
    expect(refusals("7.5.1", [], said("3 résultats"))).toEqual([]);
    expect(refusals("7.5.3", [], said("3 résultats"))).toEqual(["7.5.3 unobserved"]);
    expect(refusals("7.5.3", [], said("Import 60", { progress: true }))).toEqual([]);
  });
  it("what it said is what was observed, never what the recorded page holds", () => {
    const region = { i: 7, tag: "p", selector: "p#etat", role: "status" };
    // It went from a result to an error: no result was observed.
    const now = { liveRegions: [{ ...region, changed: true, said: [{ text: "Erreur : le service ne répond pas", phase: "idle" as const }] }] };
    expect(refusals("7.5.1", [], now, "3 résultats")).toEqual(["7.5.1 unobserved"]);
    expect(refusals("7.5.2", [], now, "3 résultats")).toEqual([]);
    // Nothing says what changed, or nothing did.
    for (const changed of [true, false]) expect(refusals("7.5.1", [], { liveRegions: [{ ...region, changed }] }, "3 résultats")).toEqual(["7.5.1 unobserved"]);
  });
  it("a text whose kind is unknown stays to be judged: it proves none of the three tests, and is charged with nothing", () => {
    const place = held({ role: "status" });
    const region = { i: 7, tag: "p", selector: "p#etat", role: "status", changed: true, said: [{ text: "Paris", phase: "interaction" as const }] };
    for (const test of ["7.5.1", "7.5.2", "7.5.3"]) {
      expect(refusals(test, [{ ...place, text: "Paris" }])).toEqual([`${test} unobserved`]);
      expect(refusals(test, [], { liveRegions: [region] })).toEqual([`${test} unobserved`]);
    }
    expect(isUnannounced(message({ text: "Paris" }))).toBe(false);
  });
});
