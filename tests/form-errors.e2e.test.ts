// The errors of entry a journey provokes (#262), over a real browser: the same form on every path of
// tests/fixtures/form-errors, and what it says once it refuses an entry. Nothing leaves for a server
// unless a step says so.
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { describeField, errorEvents, farErrors, refusedFields, troubled } from "../src/form-errors.js";
import type { JourneyStep } from "../src/journey.js";
import { type JourneyRunResult, runJourneys } from "../src/journey-run.js";
import { renderJourneys } from "../src/report.js";
import { PAGES_DIR } from "../src/snapshot.js";
import type { ActionMessage, AuditResult, FormObservation } from "../src/types.js";
import { evidenceBase, verdictRefusals } from "../src/verdict-support.js";
import { auditCaptures } from "./complete-capture.js";

const PAGE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "form-errors", "index.html");
const send = (more: Partial<JourneyStep> = {}): JourneyStep => ({ action: "click", target: { role: "button", name: "Envoyer" }, ...more });
const type = (label: string, value: string): JourneyStep => ({ action: "fill", target: { label }, value });
const enter = (label: string): JourneyStep => ({ action: "press", target: { label }, key: "Enter" });
const NAME = type("Nom", "Camille Exemple");
const ADDRESS = type("Courriel", "camille@exemple.fr");
const BAD = type("Courriel", "pas-une-adresse");
/** The page a server sends back, with its error in the label. */
const BACK = `<!doctype html><html lang="fr"><head><title>Inscription</title></head><body><main><h1>Inscription</h1><form id="inscription" method="post">
<div class="champ"><label for="nom">Nom * <span class="error">Le nom est obligatoire</span></label> <input id="nom" name="nom" aria-invalid="true"></div>
<div class="champ"><label for="courriel">Courriel *</label> <input id="courriel" name="courriel" value="camille@exemple.fr"></div>
<button type="submit">Envoyer</button></form></main></body></html>`;
const JOURNEYS: Record<string, { path?: string; steps: JourneyStep[] }> = {
  couleur: { steps: [send()] },
  global: { steps: [send()] },
  associee: { steps: [send(), NAME, BAD, send()] },
  redessinee: { steps: [NAME, BAD, send()] },
  refaite: { steps: [NAME, BAD, send()] },
  refaitevide: { path: "refaite", steps: [send()] },
  refaiteentree: { path: "refaite", steps: [NAME, BAD, enter("Courriel")] },
  effacee: { steps: [type("Code *", "1234"), send()] },
  effaceeentree: { path: "effacee", steps: [type("Code *", "1234"), enter("Code *"), type("Code *", "12")] },
  effaceevide: { path: "effacee", steps: [enter("Code *")] },
  natif: { steps: [NAME, BAD, send()] },
  refus: {
    path: "serveur",
    steps: [NAME, ADDRESS, send({ server: { status: 422, body: { courriel: "Adresse déjà utilisée. Choisissez une autre adresse." } } })],
  },
  panne: { path: "serveur", steps: [NAME, ADDRESS, send({ server: { status: 503 } })] },
  retenu: { path: "serveur", steps: [NAME, ADDRESS, send()] },
  reel: { path: "serveur", steps: [NAME, ADDRESS, send({ server: "real" })] },
  classique: { steps: [ADDRESS, send({ server: { status: 422, body: BACK } })] },
  classiqueretenue: { path: "classique", steps: [ADDRESS, send()] },
};

let available = false;
let baseUrl = "";
let site: Server | undefined;
let dir = "";
let run: JourneyRunResult;
let audit: AuditResult;
/** Every request by which something was written, as the server saw them. */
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
    if (req.method !== "GET") {
      received.push(`${req.method} ${req.url}`);
      return void res.end("{}");
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(readFileSync(PAGE));
  });
  await new Promise<void>((resolve) => site!.listen(0, "127.0.0.1", resolve));
  const at = site.address();
  baseUrl = typeof at === "object" && at ? `http://127.0.0.1:${at.port}/` : "";
  dir = mkdtempSync(join(tmpdir(), "u11y-forms-"));
  const entries = Object.entries(JOURNEYS).map(([name, { path, steps }]) => ({ journey: { name, startUrl: `/${path ?? name}`, steps }, file: name }));
  run = await runJourneys(entries, { root: dir, cwd: process.cwd(), lang: "fr", keyboard: false, baseUrl });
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
/** The form as a step left it; the last step by default. */
const form = (name: string, n = -1): FormObservation =>
  steps(name)
    .at(n)!
    .contexts!.find((o) => o.form)!.form!;
const field = (name: string, id: string, n = -1) => form(name, n).fields.find((f) => f.selector === `input#${id}`)!;
const brief = (name: string, id: string) =>
  (buildAdjudicationWorklist(audit, { cwd: dir, standard: "rgaa" }).find((i) => i.criteriaId === id)?.evidence ?? [])
    .flatMap((e) => [e.note ?? "", ...(e.alsoAt ?? []).map(() => "")])
    .filter((n) => n.includes(`journey "${name}"`))
    .join("\n");
const refused = (name: string, test: string, page = last(name).page!, scope: { page?: string } = { page }) =>
  verdictRefusals(evidenceBase(audit, dir), "rgaa", {
    criterion: test.split(".").slice(0, 2).join("."),
    verdict: "C",
    ...scope,
    citations: [{ file: join(dir, PAGES_DIR, page, "dom.html"), line: 1, selector: "input#nom", tests: [test] }],
    testsNotApplicable: Object.fromEntries(
      [...["1", "2", "3", "4", "5", "6", "7"].map((n) => `11.10.${n}`), "11.11.1", "11.11.2"]
        .filter((t) => t !== test && t.startsWith(test.slice(0, 5)))
        .map((t) => [t, "Not asked here."]),
    ),
  }).map((r) => `${r.tests} ${r.cause}`);

describe("a form sent with Enter from the field it refuses", () => {
  bit("is judged on what was sent, as with its button, whatever the page then makes of the field", () => {
    for (const [name, n] of [
      ["effacee", -1],
      ["effaceeentree", 2],
    ] as const) {
      expect(field(name, "code", n), name).toMatchObject({ breaks: "patternMismatch", invalid: true });
      expect(field(name, "code", n), name).not.toHaveProperty("empty");
      expect(errorEvents(form(name, n)), name).toEqual(["error:format", "error:help"]);
    }
    // Drawn again, the field that sent the form is another element.
    expect(errorEvents(form("refaiteentree"))).toEqual(["error:format", "error:help"]);
    expect(errorEvents(form("effaceevide"))).toEqual(["error:empty"]);
  });

  bit("while a field being typed in is judged on what it holds now", () => {
    expect(field("effaceeentree", "code")).toMatchObject({ breaks: "patternMismatch" });
    expect(field("effaceeentree", "code")).not.toHaveProperty("empty");
  });
});

describe("a form the page draws again as it refuses it", () => {
  bit("is judged on what was sent, not on the new fields, which are empty", () => {
    for (const name of ["redessinee", "refaite"]) {
      expect(field(name, "courriel"), name).toMatchObject({ required: "attribute", breaks: "typeMismatch", invalid: true });
      expect(field(name, "courriel"), name).not.toHaveProperty("empty");
      expect(field(name, "nom"), name).not.toHaveProperty("empty");
    }
    expect(errorEvents(form("refaite"))).toEqual(["error:format", "error:help"]);
    expect(refused("refaite", "11.10.6")).toEqual([]);
    expect(refused("refaite", "11.10.3")).toEqual(["11.10.3 unobserved"]);
  });

  bit("answers for the empty ones when they were sent empty", () => {
    expect(field("refaitevide", "courriel")).toMatchObject({ empty: true, invalid: true });
    expect(errorEvents(form("refaitevide"))).toEqual(["error:empty"]);
  });

  bit("says nothing of those that nothing tells from one another", () => {
    const fax = form("redessinee").fields.filter((f) => f.name.startsWith("Fax"));
    expect(fax.map((f) => [f.unmatched, f.empty, f.invalid])).toEqual([
      [true, undefined, true],
      [true, undefined, true],
    ]);
    expect(errorEvents(form("redessinee"))).not.toContain("error:empty");
  });
});

describe("what a form says once it refuses an entry", () => {
  bit("A. a red border alone: refused, and no text for any field", () => {
    for (const id of ["nom", "courriel"]) {
      expect(field("couleur", id)).toMatchObject({ empty: true, required: "text" });
      expect(field("couleur", id).marked).toMatch(/^class is-invalid/);
      expect(field("couleur", id)).not.toHaveProperty("said");
      expect(field("couleur", id)).not.toHaveProperty("invalid");
    }
    expect(brief("couleur", "11.10")).toMatch(
      /field Nom \* \(text\), LEFT EMPTY.*no aria-invalid="true", only its LOOK changed: class is-invalid.*NO error text/,
    );
    expect(brief("couleur", "11.11")).toMatch(/NO error text, so no suggestion/);
  });

  bit("B. one message for the whole form: shown, tied to no field and naming none", () => {
    expect(form("global").errors).toEqual([{ selector: expect.stringContaining("span"), text: "Erreur : la saisie est incorrecte." }]);
    expect(field("global", "nom")).not.toHaveProperty("said");
    const note = (buildAdjudicationWorklist(audit, { cwd: dir, standard: "rgaa" }).find((i) => i.criteriaId === "11.10")?.evidence ?? [])
      .map((e) => e.note)
      .join("\n");
    expect(note).toMatch(/names NO field: .*"Erreur : la saisie est incorrecte\."/);
    expect(run.findings.filter((f) => f.engine === "error-unassociated").map((f) => f.sample?.id)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^global-/)]),
    );
  });

  bit("C. each error tied to its field, with the format and an example, before and after kept apart", () => {
    expect(field("associee", "nom", 1)).toMatchObject({ empty: true, invalid: true, said: [{ text: "Le nom est obligatoire.", in: "description" }] });
    const wrong = field("associee", "courriel");
    expect(wrong).toMatchObject({ invalid: true, required: "text", told: [{ text: "Format attendu : nom@exemple.fr", in: "description" }] });
    expect(wrong).not.toHaveProperty("empty");
    expect(wrong.said).toEqual([{ text: "Saisissez une adresse électronique. Exemple : nom@exemple.fr", in: "description" }]);
    expect(brief("associee", "11.10")).toMatch(
      /field Courriel \(obligatoire\) \(text\), VALUE REFUSED \(11\.10\.6, \.7\); BEFORE \(11\.10\.1, \.2, \.5\): mandatory by its words only.*Format attendu.*AFTER: aria-invalid="true", error "Saisissez une adresse/,
    );
    expect(brief("associee", "11.11")).toMatch(
      /Saisissez une adresse électronique\. Exemple : nom@exemple\.fr"; .*\(11\.11\.1\)\? yes; to give an example \(11\.11\.2\)\? yes/,
    );
    expect(run.findings.filter((f) => f.engine === "error-unassociated" && f.sample?.id.startsWith("associee-"))).toEqual([]);
    // Each moment answers for its own tests.
    const [empty, wrongly] = [steps("associee")[1]!.page!, last("associee").page!];
    for (const t of ["11.10.3", "11.10.4"]) expect(refused("associee", t, empty), t).toEqual([]);
    for (const t of ["11.10.6", "11.10.7", "11.11.1", "11.11.2"]) expect(refused("associee", t, wrongly), t).toEqual([]);
    expect(refused("associee", "11.10.6", empty)).toEqual(["11.10.6 unobserved"]);
  });

  bit("D. a field left optional on purpose is refused nothing and asked nothing", () => {
    for (const name of ["couleur", "global", "associee"]) {
      const f = field(name, "tel");
      expect(f.empty).toBe(true);
      for (const k of ["required", "invalid", "said", "marked"]) expect(f, `${name} ${k}`).not.toHaveProperty(k);
    }
    expect(brief("associee", "11.10")).not.toMatch(/field Téléphone/);
  });

  bit("records the browser's own message, and no value typed", () => {
    expect(field("natif", "courriel")).toMatchObject({ required: "attribute", format: 'type="email"', breaks: "typeMismatch", focused: true });
    expect(field("natif", "courriel").native).toBeTruthy();
    for (const n of [1, 2])
      expect(
        (steps("natif")[n]!.contexts ?? []).flatMap((o) => (o.form ? errorEvents(o.form) : [])),
        `filled in, ${n}`,
      ).toEqual([]);
    expect(errorEvents(form("natif"))).toEqual(["error:format", "error:help"]);
    expect(JSON.stringify(run.records.map((r) => r.steps.map((s) => s.contexts?.map((o) => o.form))))).not.toMatch(/pas-une-adresse|Camille/);
  });

  bit("does not conclude on the initial state", () => {
    const rest = steps("associee")[0]!.page!;
    for (const t of ["11.10.3", "11.10.6", "11.11.1"]) expect(refused("associee", t, rest, {}), t).toContain(`${t} state-at-rest`);
  });

  bit("does not take the error left by the last attempt for a new one", () => {
    // The name is typed, and the message that asked for it stays until the form is sent again.
    expect(field("associee", "nom", 2)).toMatchObject({ kept: true, said: [{ text: "Le nom est obligatoire." }] });
    expect(errorEvents(form("associee", 2))).toEqual([]);
  });
});

describe("what a form sends", () => {
  bit("answers in the server's place, and reads the refusal field by field", () => {
    expect(form("refus")).toMatchObject({ sent: "simulated", status: 422 });
    expect(field("refus", "courriel")).toMatchObject({ invalid: true, said: [{ text: "Adresse déjà utilisée. Choisissez une autre adresse." }] });
    expect(errorEvents(form("refus"))).toContain("error:format");
  });

  bit("never takes a failure of the service for an error of entry", () => {
    expect(form("panne")).toMatchObject({ sent: "simulated", status: 503 });
    for (const name of ["panne", "retenu"]) {
      expect(form(name).errors?.[0]?.text).toBe("Échec : le service ne répond pas.");
      expect(errorEvents(form(name)).filter((e) => e !== "error:server")).toEqual([]);
      expect(run.findings.filter((f) => f.engine === "error-unassociated" && f.sample?.id.startsWith(`${name}-`))).toEqual([]);
      expect(refused(name, "11.10.3")).toContain("11.10.3 unobserved");
    }
  });

  bit("sends nothing unless the step says so, and says what it held back", () => {
    expect(received).toEqual(["POST /api"]);
    expect(form("reel")).toMatchObject({ sent: "real", status: 200 });
    // The page emptied its fields once it accepted them: none of them was left empty.
    expect(
      form("reel")
        .fields.filter((f) => f.empty)
        .map((f) => f.selector),
    ).toEqual(["input#tel"]);
    expect(form("retenu").sent).toBe("held");
    expect(last("retenu").note).toMatch(/POST \/api was HELD BACK/);
    expect(last("classiqueretenue").note).toMatch(/POST \/envoi was HELD BACK/);
    expect(last("classiqueretenue").status).toBe("done");
  });

  bit("reads the errors on the page a server sends back, in the label too", () => {
    expect(form("classique")).toMatchObject({ sent: "simulated", status: 422 });
    expect(field("classique", "nom")).toMatchObject({ name: "Nom *", empty: true, invalid: true, said: [{ text: "Le nom est obligatoire", in: "label" }] });
    expect(refused("classique", "11.10.4")).toEqual([]);
  });
});

describe("the scenarios run and not run", () => {
  bit("are listed for the judge and in the report, by form", () => {
    const scope = (name: string) => ({ manifest: "", journeys: run.records.filter((r) => r.name === name) });
    expect(renderJourneys(scope("associee"), "fr").join("\n")).toMatch(
      /`form#inscription` : joués : champ obligatoire laissé vide \(Nom \(obligatoire\), Courriel \(obligatoire\)\), format invalide \(Courriel \(obligatoire\)\) ; NON joués : erreur renvoyée par le serveur/,
    );
    expect(renderJourneys(scope("retenu"), "en").join("\n")).toMatch(
      /NOT run: mandatory field left empty .*error answered by the server ; a request was held back/,
    );
    const notes = (buildAdjudicationWorklist(audit, { cwd: dir, standard: "rgaa" }).find((i) => i.criteriaId === "11.10")?.evidence ?? [])
      .map((e) => e.note)
      .join("\n");
    expect(notes).toMatch(/error scenarios run: /);
  });
});

describe("a help text the page keeps hidden", () => {
  bit("is no error while it is hidden, and is one once the refusal shows it", async () => {
    // A run of its own: what the briefs above show depends on how many forms were met.
    const apart = mkdtempSync(join(tmpdir(), "u11y-forms-hidden-"));
    const help: JourneyStep = { action: "click", target: { role: "button", name: "Aide" } };
    const journeys = { aide: [help], refus: [help, send()] };
    const entries = Object.entries(journeys).map(([name, steps]) => ({ journey: { name, startUrl: "/cachee", steps }, file: name }));
    const { records } = await runJourneys(entries, { root: apart, cwd: process.cwd(), lang: "fr", keyboard: false, baseUrl });
    const sent = (name: string) => {
      const step = records.find((r) => r.name === name)!.steps.at(-1)!;
      return { page: step.page!, form: step.contexts!.find((o) => o.form)!.form! };
    };
    const { page, form: kept } = sent("aide");
    expect(kept.fields[0]).toMatchObject({ selector: "input#nom", empty: true, required: "attribute" });
    expect(kept.fields[0]).not.toHaveProperty("said");
    expect(errorEvents(kept)).toEqual([]);
    const found = verdictRefusals(evidenceBase(auditCaptures(apart, records), apart), "rgaa", {
      criterion: "11.10",
      verdict: "C",
      page,
      citations: [{ file: join(apart, PAGES_DIR, page, "dom.html"), line: 1, selector: "input#nom", tests: ["11.10.3"] }],
      testsNotApplicable: Object.fromEntries(["1", "2", "4", "5", "6", "7"].map((n) => [`11.10.${n}`, "Not asked here."])),
    });
    expect(found.map((r) => `${r.tests} ${r.cause}`)).toEqual(["11.10.3 unobserved"]);
    const shown = sent("refus").form;
    expect(shown.fields[0]!.said).toEqual([{ text: "Exemple : Dominique", in: "description" }]);
    expect(errorEvents(shown)).toContain("error:empty");
  });

  bit("is no refusal when the focus or a button shows it, tied to the field or not", async () => {
    const apart = mkdtempSync(join(tmpdir(), "u11y-forms-shown-"));
    const into = (label: string): JourneyStep => ({ action: "click", target: { label } });
    const journeys: [string, string, JourneyStep[]][] = [
      ["bouton", "/devoilee", [{ action: "click", target: { role: "button", name: "Aide" } }]],
      ["focus", "/devoilee", [into("Nom")]],
    ];
    const { records } = await runJourneys(
      journeys.map(([name, startUrl, steps]) => ({ journey: { name, startUrl, steps }, file: name })),
      { root: apart, cwd: process.cwd(), lang: "fr", keyboard: false, baseUrl },
    );
    const last = (name: string) => {
      const steps = records.find((r) => r.name === name)!.steps;
      expect(
        steps.map((s) => s.status),
        name,
      ).not.toContain("failed");
      return steps.flatMap((s) => s.contexts ?? []).flatMap((o) => o.form ?? []);
    };
    const [opened] = last("bouton");
    expect(opened!.fields[0]!.said).toEqual([
      { text: "Exemple : Dominique", in: "description", revealed: true },
      { text: "Tel que sur la carte", in: "beside", revealed: true },
    ]);
    expect(opened!.fields[0]!).toMatchObject({ empty: true, required: "attribute" });
    expect(errorEvents(opened!)).toEqual([]);
    expect(describeField(opened!, opened!.fields[0]!)).toMatch(/NO error text for this field.*"Exemple : Dominique".*hidden until now/);
    expect(last("focus").flatMap(errorEvents)).toEqual([]);
  });
});

describe("an error that appears as the user leaves the field", () => {
  const into = (label: string): JourneyStep => ({ action: "click", target: { label } });
  const tab: JourneyStep = { action: "press", key: "Tab" };
  const play = async (journeys: Record<string, JourneyStep[]>, startUrl: string, keyboard = false) => {
    const apart = mkdtempSync(join(tmpdir(), "u11y-forms-left-"));
    const entries = Object.entries(journeys).map(([name, steps]) => ({ journey: { name, startUrl, steps }, file: name }));
    const { records } = await runJourneys(entries, { root: apart, cwd: process.cwd(), lang: "fr", keyboard, baseUrl });
    /** What each step of a journey recorded, and what the audit of its captures says. */
    const all = Object.fromEntries(records.map((r) => [r.name, r.steps.map((s) => s.contexts ?? [])]));
    const pages = Object.fromEntries(records.map((r) => [r.name, r.steps.map((s) => s.page!)]));
    /** What each step of a journey recorded of the form. */
    const seen = (name: string) => {
      const { steps } = records.find((r) => r.name === name)!;
      expect(
        steps.map((s) => s.status),
        name,
      ).not.toContain("failed");
      return steps.map((s) => (s.contexts ?? []).flatMap((o) => (o.form ? [{ ...o, form: o.form }] : [])));
    };
    for (const name of Object.keys(journeys)) seen(name);
    return Object.assign(seen, { all, pages, root: apart, audit: auditCaptures(apart, records) });
  };
  const of = (o: { form: FormObservation }, id: string) => o.form.fields.find((f) => f.selector === `input#${id}`)!;
  const events = (seen: { form: FormObservation }[][]) => seen.map((s) => s.flatMap((o) => errorEvents(o.form)));
  const EMPTY = ["error:empty", "error:help"];
  const FORMAT = ["error:format", "error:help"];

  bit("is recorded by the step that leaves it, for the field left", async () => {
    const seen = await play(
      {
        tab: [into("Nom"), tab],
        clic: [into("Nom"), into("Courriel")],
        saisie: [into("Nom"), BAD],
        mauvais: [BAD, tab],
        mauvaisclic: [BAD, into("Téléphone")],
        mauvaissaisie: [BAD, type("Téléphone", "0100000000")],
        correct: [NAME, ADDRESS, tab],
      },
      "/quittee",
    );
    for (const name of ["tab", "clic", "saisie"]) {
      expect(events(seen(name)), name).toEqual([[], [], EMPTY]);
      const o = seen(name)[2]![0]!;
      expect(of(o, "nom"), name).toMatchObject({ empty: true, invalid: true, said: [{ text: "Écrivez-le comme sur la carte", in: "description" }] });
      expect(refusedFields(o.form), name).toEqual(["Nom * (« Écrivez-le comme sur la carte »)"]);
      // Nothing was sent: the fields nobody has come to yet are not blamed for being empty.
      expect(
        troubled(o.form).map((f) => f.selector),
        name,
      ).toEqual(["input#nom"]);
    }
    expect(seen("tab")[2]![0]).toMatchObject({ selector: "input#nom", with: "keyboard" });
    for (const name of ["mauvais", "mauvaisclic", "mauvaissaisie"]) {
      expect(events(seen(name)), name).toEqual([[], [], FORMAT]);
      const o = seen(name)[2]![0]!;
      expect(of(o, "courriel"), name).toMatchObject({ invalid: true });
      expect(of(o, "courriel"), name).not.toHaveProperty("empty");
      // The help of the focus stays on this page: on a field in error, whoever judges reads both.
      expect(of(o, "courriel").said, name).toEqual([
        { text: "Nous y enverrons la réponse", in: "description", revealed: true },
        { text: "Attendu : nom@exemple.fr", in: "description", revealed: true },
      ]);
      expect(refusedFields(o.form), name).toHaveLength(1);
    }
    expect(events(seen("correct")).flat()).toEqual([]);
  });

  bit("is recorded with the keyboard alone, once for each refusal", async () => {
    const seen = await play({ clavier: [into("Nom"), BAD, tab, { action: "press", key: "Shift+Tab" }, tab] }, "/quittee", true);
    expect(events(seen("clavier"))).toEqual([[], [], EMPTY, FORMAT, [], []]);
  });

  bit("is told from the help of the field that takes the focus, written on the spot or not", async () => {
    const seen = await play({ clic: [into("Nom"), into("Courriel"), tab], tab: [into("Nom"), tab, tab] }, "/quitteeecrite");
    for (const name of ["clic", "tab"]) {
      expect(events(seen(name)), name).toEqual([[], [], EMPTY, []]);
      expect(refusedFields(seen(name)[2]![0]!.form), name).toEqual(["Nom * (« Le nom est obligatoire »)"]);
    }
  });

  bit("is kept apart from that help when both appear at once", async () => {
    const seen = await play({ clic: [into("Nom"), into("Courriel")] }, "/quitteepointeur");
    const o = seen("clic")[2]![0]!;
    expect(refusedFields(o.form)).toEqual(["Nom * (« Le nom est obligatoire »)"]);
    expect(of(o, "courriel").said).toEqual([{ text: "Nous y enverrons la réponse", in: "beside", revealed: true }]);
    expect(o).toMatchObject({ selector: "input#courriel", action: "focus", reveals: ["Nous y enverrons la réponse"] });
  });

  const moves: Record<string, JourneyStep[]> = {
    tab: [into("Nom"), tab],
    clic: [into("Nom"), into("Courriel")],
    saisie: [into("Nom"), type("Courriel", "camille@exemple.fr")],
    format: [NAME, BAD, tab],
  };
  const messagesOf = (seen: { messages?: ActionMessage[] }[]) => seen.flatMap((o) => (o.messages ?? []).filter((m) => m.left));

  for (const where of ["sommet", "dehors", "bulle", "bullepointeur", "bullealerte"])
    bit(`is recorded when it stands away from the field and names none: ${where}`, async () => {
      const { all } = await play(where === "bulle" ? moves : where === "bullepointeur" ? { clic: moves.clic! } : { tab: moves.tab! }, `/${where}`);
      for (const [name, steps] of Object.entries(all)) {
        expect(
          steps.map((s) => s.flatMap((o) => (o.form ? farErrors(o.form).map((e) => e.text) : []))),
          name,
        ).toEqual([...steps.slice(1).map(() => []), ["Une information attendue est invalide"]]);
        const o = steps.at(-1)!.find((x) => x.form)!;
        const field = name === "format" ? "courriel" : "nom";
        expect(
          o.form!.fields.filter((f) => f.left).map((f) => f.selector),
          name,
        ).toEqual([`input#${field}`]);
        // Nothing but the moment ties it to the field: it is no scenario that was run.
        expect(errorEvents(o.form!), name).toEqual([]);
        expect(troubled(o.form!), name).toEqual([]);
        const [m, ...more] = messagesOf(steps.at(-1)!);
        expect(more, name).toEqual([]);
        expect(m, name).toMatchObject({ text: "Une information attendue est invalide", left: name === "format" ? "Courriel *" : "Nom *" });
        expect(m, name).not.toHaveProperty("field");
        expect(m!.region?.role, name).toBe(where === "bullealerte" ? "alert" : undefined);
      }
    });

  bit("is recorded with the keyboard alone, once, for the field it was shown on", async () => {
    const { all } = await play({ clavier: [NAME, BAD, tab, { action: "press", key: "Shift+Tab" }, tab] }, "/bulle", true);
    const far = all.clavier!.map((s) => s.flatMap((o) => (o.form ? farErrors(o.form) : [])).length);
    expect(far).toEqual([0, 0, 0, 1, 0, 0]);
  });

  bit("is not doubted when the field has its own error, or when the message names it", async () => {
    for (const where of ["sommaire", "nommee"]) {
      const { all } = await play({ tab: moves.tab! }, `/${where}`);
      for (const [name, steps] of Object.entries(all)) {
        const o = steps.at(-1)!.find((x) => x.form)!;
        expect(farErrors(o.form!), `${where} ${name}`).toEqual([]);
        expect(errorEvents(o.form!), `${where} ${name}`).toEqual(EMPTY);
        expect(messagesOf(steps.flat()), `${where} ${name}`).toEqual([]);
      }
    }
  });

  for (const what of ["bandeau", "compteur", "brouillon", "annonce", "meteo"])
    bit(`is not seen in what comes at the same moment and says nothing of the entry: ${what}`, async () => {
      const { all, audit } = await play({ tab: moves.tab! }, `/${what}`);
      for (const [name, steps] of Object.entries(all)) {
        expect(messagesOf(steps.flat()), name).toEqual([]);
        expect(
          steps.flat().filter((o) => o.form),
          name,
        ).toEqual([]);
      }
      expect(audit.scope.collection!.entries.filter((e) => e.farErrors)).toEqual([]);
    });

  bit("keeps 11.10 and 7.5 open, whatever the sending of the form showed, and is told to the judge", async () => {
    const steps = [into("Nom"), tab, send()];
    for (const where of ["bulle", "bullealerte"]) {
      const { audit, root, pages } = await play({ tab: steps }, `/${where}`);
      const given = (criterion: string, verdict: "C" | "NA", page?: string) =>
        verdictRefusals(evidenceBase(audit, root), "rgaa", { criterion, verdict, ...(page ? { page } : {}), citations: [] })
          .filter((r) => r.cause === "far-error")
          .map((r) => [r.page, r.detail]);
      const far = [[pages.tab![2], "Nom * : « Une information attendue est invalide »"]];
      for (const verdict of ["C", "NA"] as const) expect(given("11.10", verdict), `${where} ${verdict}`).toEqual(far);
      expect(given("11.10", "C", pages.tab![2])).toEqual(far);
      // A message exposed as 7.5.2 asks may pass it. That there is none cannot be said.
      expect(given("7.5", "NA")).toEqual(far);
      expect(given("7.5", "C")).toEqual(where === "bulle" ? far : []);
      expect(given("11.1", "C")).toEqual([]);
      const note = (id: string) =>
        (buildAdjudicationWorklist(audit, { cwd: root, standard: "rgaa" }).find((i) => i.criteriaId === id)?.evidence ?? []).map((e) => e.note).join("\n");
      expect(note("11.10")).toMatch(/"Une information attendue est invalide".*as the focus left Nom \*.*names no field.*NOTHING ties it/);
      expect(note("7.5")).toMatch(/"Une information attendue est invalide".*as the focus left Nom \*/);
    }
  });

  bit("does not need a control in focus for a key to be followed", async () => {
    const apart = mkdtempSync(join(tmpdir(), "u11y-forms-key-"));
    const journey = { name: "touche", startUrl: "/touche", steps: [{ action: "press" as const, key: "Escape" }] };
    const { records } = await runJourneys([{ journey, file: "touche" }], { root: apart, cwd: process.cwd(), lang: "fr", keyboard: false, baseUrl });
    expect(records[0]!.steps[1]!.contexts?.flatMap((o) => o.messages ?? []).map((m) => m.text)).toEqual(["Recherche annulée"]);
  });
});
