// What RGAA 11.10 and 11.11 make of the errors a journey provoked (#262), without a browser: the
// measure itself is tests/form-errors.e2e.test.ts.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { subjectsAbsent, subjectsForPackCriterion, subjectsPresentIn } from "../src/adjudicate-subjects.js";
import { describeField, describeHelp, describeScenarios, errorEvents, farErrors, formsToFail, provoked, scenariosOf, troubled } from "../src/form-errors.js";
import { validateJourney } from "../src/journey.js";
import { attr, parseHtml } from "../src/parse/html.js";
import { PAGES_DIR } from "../src/snapshot.js";
import type { ContextObservation, FormField, FormObservation, JourneyRecord } from "../src/types.js";
import { evidenceBase, verdictRefusals } from "../src/verdict-support.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";

const field = (over: Partial<FormField> = {}): FormField => ({ selector: "input#courriel", name: "Courriel", kind: "email", format: 'type="email"', ...over });
const form = (fields: FormField[], over: Partial<FormObservation> = {}): FormObservation => ({ selector: "form#contact", fields, ...over });
const tied = (text: string) => ({ text, in: "description" as const });

describe("what was provoked", () => {
  it("tells a field left empty from a value refused", () => {
    expect(provoked(form([field({ empty: true, required: "attribute", invalid: true })]))).toEqual(["empty"]);
    expect(provoked(form([field({ said: [tied("Adresse invalide")] })]))).toEqual(["format"]);
    expect(provoked(form([field({ empty: true, required: "attribute" })]))).toEqual([]);
  });
  it("does not take a counter or a hint for an error", () => {
    expect(provoked(form([field({ said: [tied("12 / 200")] })]))).toEqual([]);
  });
  it("does not take a hint the page shows without being sent anything for an error, unless something says so", () => {
    const hint = { ...tied("Exemple : Camille"), revealed: true as const };
    const left = { empty: true as const, required: "attribute" as const, breaks: "valueMissing" };
    expect(provoked(form([field({ ...left, said: [hint] })]))).toEqual([]);
    expect(describeField(form([]), field({ ...left, said: [hint] }))).toMatch(/NO error text for this field, "Exemple : Camille" .* hidden until now/);
    for (const over of [
      { invalid: true as const },
      { native: "Veuillez renseigner ce champ." },
      { marked: "class error" },
      { said: [{ ...hint, text: "Champ obligatoire" }] },
    ])
      expect(provoked(form([field({ ...left, said: [hint], ...over })])), JSON.stringify(over)).toEqual(["empty"]);
    expect(provoked(form([field({ ...left, said: [tied("Exemple : Camille")] })]))).toEqual(["empty"]);
  });
  it("takes a message that names the field for its error, tied or not", () => {
    const errors = [{ selector: "p", text: "Erreur : le champ Courriel est obligatoire", names: ["input#courriel"] }];
    expect(provoked(form([field({ empty: true })], { errors }))).toEqual(["empty"]);
  });
  it("takes one message for the whole form for a refusal too, and reads off the entry what it is about", () => {
    const whole = (fields: FormField[], text = "Adresse électronique invalide.", over: Partial<FormObservation> = {}) =>
      form(fields, { errors: [{ selector: "p", text }], ...over });
    const filled = field({ required: "attribute", breaks: "typeMismatch" });
    expect(provoked(whole([filled]))).toEqual(["format"]);
    expect(provoked(whole([field({ empty: true, required: "attribute" })]))).toEqual(["empty"]);
    expect(provoked(whole([field({ format: undefined, kind: "text" })]))).toEqual(["format"]);
    expect(describeField(whole([filled]), filled)).toMatch(/VALUE REFUSED.*NO error text for this field/);
    expect(scenariosOf([whole([filled])])[0]).toMatchObject({ run: { format: ["Courriel"] } });
    // What says that it worked, or that the service failed, refuses nothing.
    expect(provoked(whole([filled], "Votre message est envoyé."))).toEqual([]);
    expect(provoked(form([field()], { errors: [{ selector: "p", text: "Courriel envoyé.", names: ["input#courriel"] }] }))).toEqual([]);
    expect(errorEvents(whole([filled], "Échec : erreur du service", { sent: "simulated", status: 503 }))).toEqual(["error:server"]);
  });
  it("answers no scenario with a field drawn again that cannot be told from the others", () => {
    const lost = field({ unmatched: true, required: "attribute", invalid: true, said: [tied("Adresse invalide")] });
    expect(errorEvents(form([lost]))).toEqual([]);
    expect(errorEvents(form([field({ unmatched: true })], { errors: [{ selector: "p", text: "Erreur : la saisie est incorrecte." }] }))).toEqual([]);
    expect(scenariosOf([form([lost])])[0]).toMatchObject({ run: {}, left: { empty: ["Courriel"], format: ["Courriel"] } });
    // It is shown to whoever judges all the same, for what it is.
    expect(troubled(form([lost]))).toEqual([lost]);
    expect(describeField(form([lost]), lost)).toMatch(/NOT KNOWN.*error "Adresse invalide"/);
    expect(describeHelp(form([lost]), lost)).not.toMatch(/left empty|value refused/);
    // The fields that can be told keep their own.
    expect(errorEvents(form([lost, field({ selector: "input#nom", empty: true, required: "attribute", invalid: true })]))).toEqual(["error:empty"]);
  });
  it("never reads an error of entry in a service that fails, or that was not allowed to answer", () => {
    const fields = [field({ said: [tied("Échec : le service ne répond pas")] })];
    for (const over of [{ sent: "held" as const }, { sent: "simulated" as const, status: 500 }, { unanswered: true as const }])
      expect(errorEvents(form(fields, over)), JSON.stringify(over)).toEqual([]);
    expect(errorEvents(form(fields, { sent: "simulated", status: 422 }))).toContain("error:format");
  });
  it("asks 11.11 for a refused value, unless no field expects a format", () => {
    const empty = { empty: true as const, required: "attribute" as const, invalid: true as const };
    expect(errorEvents(form([field(empty)]))).toEqual(["error:empty"]);
    expect(errorEvents(form([field({ ...empty, format: undefined, kind: "text" })]))).toEqual(["error:empty", "error:help"]);
  });
});

describe("an error shown far from the field just left", () => {
  const FAR = { selector: "p#resume", text: "Une information attendue est invalide" };
  const left = (over: Partial<FormField> = {}) => field({ left: true, ...over });
  const told = (fields: FormField[], error: NonNullable<FormObservation["errors"]>[number] = FAR) =>
    farErrors(form(fields, { typed: true, errors: [error] })).map((e) => e.text);
  it("is an observation about the field left, and no scenario that was run", () => {
    expect(told([left()])).toEqual([FAR.text]);
    expect(errorEvents(form([left({ empty: true, required: "attribute" })], { typed: true, errors: [FAR] }))).toEqual([]);
    // The state of the field does not say which message it is about.
    expect(told([left({ invalid: true })])).toEqual([FAR.text]);
  });
  it("is told of no field when none was left, when that one has its own, or when it names one", () => {
    expect(told([field()])).toEqual([]);
    expect(told([left({ invalid: true, said: [tied("Adresse invalide")] })])).toEqual([]);
    expect(told([left()], { ...FAR, names: ["input#courriel"] })).toEqual([]);
  });
  it("is left to the field that has its own when it was there before", () => {
    const other = field({ selector: "input#nom", name: "Nom", invalid: true, kept: true, said: [tied("Le nom est obligatoire")] });
    expect(told([left(), other])).toEqual([FAR.text]);
    expect(told([left(), other], { ...FAR, before: true })).toEqual([]);
    expect(told([left()], { ...FAR, before: true })).toEqual([FAR.text]);
  });
  it.each([
    ["Veuillez accepter les cookies", false],
    ["2 champs remplis sur 5", false],
    ["Brouillon enregistré", false],
    ["Échec de la sauvegarde du brouillon", false],
    ["Connection lost, please try again", false],
    ["Une nouvelle version est disponible", false],
    ["Merci de compléter les champs requis", true],
    ["Please enter a valid value", true],
    ["La saisie est incorrecte", true],
  ])("%s", (text, is) => {
    expect(told([left()], { ...FAR, text })).toEqual(is ? [text] : []);
  });
  it("needs to look like an error when its words only speak of the entry", () => {
    const text = "Le champ attend huit caractères";
    expect(told([left()], { ...FAR, text })).toEqual([]);
    expect(told([left()], { ...FAR, text, error: true })).toEqual([text]);
  });
});

describe("what whoever judges reads", () => {
  const wrong = field({ required: "attribute", told: [tied("nom@exemple.fr")], invalid: true, said: [tied("Adresse invalide")] });
  it("keeps before and after the validation apart, under their own tests", () => {
    const line = describeField(form([wrong]), wrong);
    expect(line).toMatch(
      /VALUE REFUSED \(11\.10\.6, \.7\); BEFORE \(11\.10\.1, \.2, \.5\): required by attribute, told "nom@exemple\.fr".*; AFTER: aria-invalid="true", error "Adresse invalide" \(in the passage/,
    );
  });
  it("judges the help apart from what ties it: « invalid » suggests nothing", () => {
    expect(describeHelp(form([wrong]), wrong)).toMatch(/\(11\.11\.1\)\? no; to give an example \(11\.11\.2\)\? no/);
    const good = { ...wrong, said: [tied("Saisissez une adresse électronique, par exemple nom@exemple.fr")] };
    expect(describeHelp(form([good]), good)).toMatch(/\(11\.11\.1\)\? yes; to give an example \(11\.11\.2\)\? yes/);
  });
  it("shows a mandatory field left empty that nothing refuses, and leaves an optional one out", () => {
    const silent = field({ empty: true, required: "attribute" });
    const o = form([silent, field({ selector: "input#tel", name: "Téléphone", empty: true })]);
    expect(troubled(o)).toEqual([silent]);
    expect(describeField(o, silent)).toMatch(/NO error text for this field/);
  });
  it("does not ask for an error while the form is being filled in, nor count twice the one that stays", () => {
    const blank = field({ empty: true, required: "attribute" });
    expect(troubled(form([blank], { typed: true }))).toEqual([]);
    expect(scenariosOf([form([blank], { typed: true })])[0]).toMatchObject({ run: {}, left: { empty: ["Courriel"] } });
    const stays = field({ required: "attribute", invalid: true, said: [tied("Le courriel est obligatoire.")], kept: true });
    expect(errorEvents(form([stays], { typed: true }))).toEqual([]);
  });
  it("lists what was run and what was not", () => {
    const name = field({ selector: "input#nom", name: "Nom", kind: "text", format: undefined, required: "attribute" });
    const [s] = scenariosOf([form([{ ...name, empty: true, invalid: true }, field()]), form([name, field()], { sent: "held" })]);
    expect(s).toEqual({ selector: "form#contact", run: { empty: ["Nom"] }, left: { format: ["Courriel"], server: [] }, held: true });
    expect(describeScenarios(s!, "fr")).toBe(
      "joués : champ obligatoire laissé vide (Nom) ; NON joués : format invalide (Courriel), erreur renvoyée par le serveur ; une requête a été retenue (le parcours ne l'autorise pas) : la réponse du serveur est inconnue",
    );
  });
});

describe("the forms an audit has to make fail", () => {
  const listed = (html: string) => formsToFail(parseHtml(html, "p.html").elements).length;
  it("are those whose markup or words say they can refuse an entry, searches left out", () => {
    expect(listed('<form><input required></form><form><input type="email"></form><form><label>Nom *<input></label></form>')).toBe(3);
    expect(listed('<form role="search"><input required></form><form><input type="search" required></form>')).toBe(0);
    expect(listed("<form><label>Nom<input></label></form>")).toBe(0);
  });
  const named = (html: string) => formsToFail(parseHtml(html, "p.html").elements).map((f) => attr(f, "id"));
  it("a search is one whose own controls ask for nothing else to be written", () => {
    // A field to search with, and an entry the form can refuse: it has to be made to.
    expect(named('<form id="devis"><input type="search"><input type="email" required></form>')).toEqual(["devis"]);
    // The search field in it is the one of another form.
    expect(named('<form id="s"></form><form id="devis"><input type="search" form="s"><select required></select></form>')).toEqual(["devis"]);
    expect(named('<form id="filtres"><input type="search" required><select required></select><input type="checkbox" required></form>')).toEqual([]);
  });
  it("a form answers for the fields it owns, wherever they stand, and for no other", () => {
    expect(named('<form id="contact"></form><div><input form="contact" required></div>')).toEqual(["contact"]);
    expect(named('<form id="contact"></form><label for="n">Nom *</label><input id="n" form="contact">')).toEqual(["contact"]);
    expect(named('<form id="a"><input form="b" required><label>Nom * <input form="b"></label><input></form><form id="b"></form>')).toEqual(["b"]);
  });
});

describe("what a step does with what the form sends", () => {
  const check = (step: object) => validateJourney({ name: "envoi", startUrl: "/", steps: [{ action: "click", target: { css: "#envoyer" }, ...step }] });
  it("is declared on the step, and checked", () => {
    expect(check({ server: "real" }).ok).toBe(true);
    expect(check({ server: { status: 422, body: { courriel: "invalide" } } }).ok).toBe(true);
    expect(check({ server: "yes" }).issues[0]?.path).toBe("steps[0].server");
    expect(check({ server: { status: 42 } }).issues[0]?.path).toBe("steps[0].server.status");
    expect(check({ server: { status: 422, html: "" } }).issues[0]?.path).toBe("steps[0].server.html");
    // A field can send as well, the moment it changes: the key is for every step that uses a control.
    expect(check({ action: "fill", value: "x", server: "real" }).ok).toBe(true);
    expect(check({ action: "expect", server: "real" }).ok).toBe(false);
  });
});

describe("11.10 and 11.11 on what was observed", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "u11y-form-errors-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const FORM = (id: string) =>
    `<form id="${id}"><label for="${id}-c">Courriel *</label><input id="${id}-c" type="email" required><button>Envoyer</button></form>`;
  const HERE = { url: "https://example.test/contact", title: "Contact", focus: 'button "Envoyer"' };
  const refusals = (test: string, o: FormObservation | undefined, body = FORM("contact"), over: Partial<ContextObservation> = {}) => {
    const acted: ContextObservation = {
      journey: "contact",
      step: 1,
      action: "activation",
      by: 'click button "Envoyer"',
      selector: "button",
      name: 'button "Envoyer"',
      before: HERE,
      after: HERE,
      ...(o ? { form: o } : {}),
      ...over,
    };
    writeSnapshot(
      root,
      wholeCapture(
        "contact-01",
        `<html lang="fr"><head><title>Contact</title></head><body><main><h1>Contact</h1>${body}</main></body></html>`,
        { probes: wholeProbes({ contexts: [acted] }) },
        { runner: "journey", url: HERE.url, journey: { name: "contact", step: 1, action: "click", keyboard: true } },
      ),
    );
    const journey: JourneyRecord = {
      name: "contact",
      file: "contact.json",
      keyboard: true,
      status: "done",
      steps: [{ n: 1, action: "click", label: acted.by, status: "done", page: "contact-01" }],
    };
    const criterion = test.split(".").slice(0, 2).join(".");
    const all = criterion === "11.10" ? ["1", "2", "3", "4", "5", "6", "7"] : ["1", "2"];
    return verdictRefusals(evidenceBase(auditCaptures(root, [journey]), root), "rgaa", {
      criterion,
      verdict: "C",
      citations: [{ file: join(root, PAGES_DIR, "contact-01/dom.html"), line: 1, selector: "form", tests: [test] }],
      testsNotApplicable: Object.fromEntries(
        all
          .map((n) => `${criterion}.${n}`)
          .filter((t) => t !== test)
          .map((t) => [t, "Not asked here."]),
      ),
    }).map((r) => `${r.tests.includes(test)} ${r.cause}${r.detail ? ` ${r.detail}` : ""}`);
  };
  const empty = form([field({ selector: "input#contact-c", empty: true, required: "attribute", invalid: true })]);
  const format = form([field({ selector: "input#contact-c", required: "attribute", invalid: true })]);
  it("a click that provokes nothing leaves them open, and names the form", () => {
    for (const test of ["11.10.1", "11.10.3", "11.11.1"]) expect(refusals(test, undefined), test).toContain("true not-collected never exercised: form#contact");
  });
  it("each scenario answers for its own tests", () => {
    expect(refusals("11.10.3", empty)).toEqual([]);
    expect(refusals("11.10.6", empty)).toEqual(["true unobserved"]);
    expect(refusals("11.11.1", empty)).toEqual(["true unobserved"]);
    expect(refusals("11.10.6", format)).toEqual([]);
    expect(refusals("11.10.3", format)).toEqual(["true unobserved"]);
    expect(refusals("11.11.2", format)).toEqual([]);
  });
  it("an error shown as the field is left counts as one shown as the form is sent", () => {
    // The step moved the focus: it operated no control, and the form refused a field all the same.
    const left = { action: "focus" as const, with: "keyboard" as const, by: 'press "Tab"', selector: "input#contact-c", name: 'field "Courriel"' };
    expect(refusals("11.10.3", empty, undefined, left)).toEqual([]);
    expect(refusals("11.11.2", format, undefined, left)).toEqual([]);
    expect(refusals("11.10.3", undefined, undefined, left)).toContain("true not-collected never exercised: form#contact");
  });
  it("a page with no form has nothing for them to be about", () => {
    const seen = (body: string) => subjectsPresentIn(parseHtml(`<html lang="fr"><body><main>${body}</main></body></html>`, "p.html"), new Set());
    for (const id of ["11.10", "11.11"]) {
      const subjects = subjectsForPackCriterion("rgaa", id, []);
      expect(subjectsAbsent(subjects, new Set(seen("<h1>Aide</h1>"))), id).toBe(true);
      expect(subjectsAbsent(subjects, new Set(seen(FORM("contact")))), id).toBe(false);
    }
  });
  it("another form that failed says nothing of this one", () => {
    expect(refusals("11.10.3", empty, FORM("contact") + FORM("devis"))).toEqual(["true not-collected never exercised: form#devis"]);
    const mixed = FORM("devis").replace("<button>", '<input type="search" name="q"><button>');
    expect(refusals("11.10.3", empty, FORM("contact") + mixed)).toEqual(["true not-collected never exercised: form#devis"]);
  });
});
