// WHICH CRITERION OWNS THE NAME OF A BUTTON (#249).
//
// Two criteria ask about it: 11.9 (« dans chaque formulaire, l'intitulé de chaque bouton… ») and 7.1
// (the components a script drives). The RGAA 4.1.2 glossary settles it by what ACTIVATES the button,
// « Image porteuse d'information », note 2:
//
//   • « contrôlé par son type, par exemple, le type submit ou reset, et fait partie d'un
//     formulaire »                                                    → theme 11, on the button;
//   • « contrôlé par un dispositif JavaScript »                       → theme 7, on the button;
//   • <input type="image">, which test 1.1.3 names                    → theme 1.
//
// « Le nom, le rôle, la valeur… » says the same of every <button> and <input type="button"> driven
// by JavaScript. One missing name is one non-conformity; two distinct defects stay two.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { applyAdjudication, buildAdjudicationWorklist, formatAdjudication, type AdjudicationFile, type AdjudicationItem } from "../src/adjudicate.js";
import { buildAudit, runAudit } from "../src/audit.js";
import { scForAxe } from "../src/axe-map.js";
import { axeFindingRuleId } from "../src/buttons.js";
import { resolveMessage } from "../src/messages.js";
import { parseSource } from "../src/parse/source.js";
import { mergeDynamic } from "../src/scan.js";
import { PAGES_DIR } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/index.js";
import type { AuditResult, DynamicResult } from "../src/types.js";
import { page } from "./rules/helpers.js";

const OWNERS = ["1.1", "1.2", "7.1", "8.2", "11.1", "11.9"];
const auditOf = (body: string, file = "fixture.html"): AuditResult => buildAudit([parseSource(file.endsWith(".html") ? page(body) : body, file)], [file]);
const row = (audit: AuditResult, id: string) => derivePackResults(audit, "rgaa").find((c) => c.id === id)!;

/** Every normative charge on the criteria a button can reach, as « criterion rule element ». */
const charges = (audit: AuditResult): string[] =>
  OWNERS.flatMap((id) =>
    row(audit, id)
      .findings.filter((f) => !f.advisory)
      .map((f) => `${id} ${f.ruleId} ${(f.selectorHint ?? "").replace(/\[.*/, "")}`),
  );
const charged = (body: string): string[] => charges(auditOf(body));
/** The same, for one button: which criteria its missing name is charged under. */
const owners = (body: string): string[] => charged(body).map((c) => c.split(" ")[0]!);

describe("a button with no name is charged once, on the criterion of what activates it", () => {
  it.each([
    ["a submit", "<form><button type='submit'></button></form>"],
    ["a <button> with no type, a submit by default", "<form><button></button></form>"],
    ["an icon submit", "<form><button><svg></svg></button></form>"],
    ["a submit whose only content is an image with no alt", "<form><button><img src='go.png'></button></form>"],
    ["a reset", "<form><button type='reset'></button></form>"],
    ["a submit tied from outside by the form attribute", "<form id='f'></form><button form='f'></button>"],
    ["an icon submit tied from outside by the form attribute", "<form id='f'></form><button form='f'><svg></svg></button>"],
    ["a submit in role=form, a « formulaire » of the glossary", "<div role='form'><button type='submit'></button></div>"],
  ])("11.9: %s", (_name, body) => {
    expect(owners(body)).toEqual(["11.9"]);
    expect(row(auditOf(body), "11.9").status).toBe("NC");
  });

  it.each([
    ["a command that opens a menu", "<button type='button' aria-expanded='false'></button>"],
    ["an icon command", "<button type='button'><svg></svg></button>"],
    ["an image command, with no alt", "<button type='button'><img src='menu.png'></button>"],
    ["an image command, with an empty alt", "<button type='button'><img src='menu.png' alt=''></button>"],
    ["a <button> with no type and no form to submit", "<button></button>"],
    ["a type=button placed in a form: it does nothing without a script", "<form><button type='button'></button></form>"],
    ["an icon type=button placed in a form", "<form><button type='button'><svg></svg></button></form>"],
    ["a submit by default that really opens a panel", "<form><button aria-expanded='false' aria-controls='p'><svg></svg></button><div id='p'></div></form>"],
    ["a form attribute that names no form, even inside another one", "<form><button form='absent'></button></form>"],
    ["a form attribute that names something else", "<div id='f'></div><button form='f'><svg></svg></button>"],
    ["a div made into a button", "<div role='button' tabindex='0'></div>"],
    ["a div made into a button, in a form", "<form><div role='button' tabindex='0'><svg></svg></div></form>"],
  ])("7.1: %s", (_name, body) => {
    expect(owners(body)).toEqual(["7.1"]);
    expect(row(auditOf(body), "7.1").status).toBe("NC");
  });

  it.each([
    ["in a form", "<form><input type='image' src='go.png'></form>"],
    ["in a form, with an empty alt", "<form><input type='image' src='go.png' alt=''></form>"],
    ["outside any form", "<input type='image' src='go.png'>"],
  ])("1.1.3: an <input type=image>, %s", (_name, body) => {
    expect(charged(body)).toEqual(["1.1 input-image-alt-missing input"]);
  });

  it("WCAG keeps every failure: 4.1.2 on the button, and 1.1.1 on its image", () => {
    const sc = (body: string) =>
      auditOf(body)
        .findings.filter((f) => ["1.1.1", "4.1.2"].includes(f.criteriaId))
        .map((f) => `${f.criteriaId} ${f.ruleId}`)
        .sort();
    expect(sc("<form><button><img src='go.png'></button></form>")).toEqual(["1.1.1 img-alt-missing-button", "4.1.2 form-button-empty-name"]);
    expect(sc("<button type='button'><img src='go.png'></button>")).toEqual(["1.1.1 img-alt-missing-button", "4.1.2 icon-only-control-unnamed"]);
    expect(sc("<form><input type='image' src='go.png'></form>")).toEqual(["1.1.1 input-image-alt-missing", "4.1.2 image-button-empty-name"]);
  });

  it("an unnamed icon link is still 6.2's alone", () => {
    const audit = auditOf("<a href='/'><svg></svg></a>");
    expect(charges(audit)).toEqual([]);
    expect(row(audit, "6.2").status).toBe("NC");
  });

  it("in a component file, an explicit submit is a form button whose form is elsewhere", () => {
    expect(charges(auditOf("export const Send = () => <button type='submit'><svg /></button>;", "Send.tsx"))).toEqual(["11.9 form-button-empty-name button"]);
    expect(charges(auditOf("export const Menu = () => <button><svg /></button>;", "Menu.tsx"))).toEqual(["7.1 icon-only-control-unnamed button"]);
    expect(owners("<button type='submit'></button>")).toEqual(["7.1"]); // a whole page shows it has none
  });

  it("a name the parse cannot rule out is no finding, and the image keeps its own", () => {
    expect(charges(auditOf("export const A = () => <form><button><Icon /></button></form>;", "A.tsx"))).toEqual([]);
    expect(charges(auditOf("export const A = () => <button><Label /><img src='a.png' /></button>;", "A.tsx"))).toEqual(["1.1 img-alt-missing img"]);
  });
});

describe("one control is charged once, whatever decorates it", () => {
  it('a submit that declares aria-haspopup="false" opens nothing: it submits its form', () => {
    expect(charged('<form><button type="submit" aria-haspopup="false"><img src="go" alt=""></button></form>')).toEqual(["11.9 form-button-empty-name button"]);
    expect(charged('<form><button aria-haspopup="menu"></button></form>')).toEqual(["7.1 button-empty-name button"]);
    expect(charges(auditOf("export const A = () => <form><button type='submit' aria-haspopup={false}><svg /></button></form>;", "A.tsx"))).toEqual([
      "11.9 form-button-empty-name button",
    ]);
    const id = (html: string) => axeFindingRuleId("button-name", html, "form > button");
    expect(id('<button aria-haspopup="false"></button>')).toBe("axe:form-button-name");
  });

  const controlCharges = (body: string): string[] => {
    const audit = auditOf(body);
    return [...charges(audit), ...["6.1", "6.2"].flatMap((id) => row(audit, id).findings.map((f) => `${id} ${f.ruleId}`))];
  };
  it.each([
    ["nothing in it", "", "button-empty-name"],
    ["an icon in it", "<svg></svg>", "icon-only-control-unnamed"],
    ["an image with no alt in it", '<img src="a.png">', "icon-only-control-unnamed"],
  ])('an <a href role="button"> with %s is one component of 7.1', (_name, inside, rule) => {
    expect(controlCharges(`<a href="/abc" role="button" onclick="event.preventDefault();print()">${inside}</a>`)).toEqual([`7.1 ${rule} a`]);
  });

  it.each([
    ['<a href="/a" role="tab"></a>', ["7.1 button-empty-name a"]],
    ['<a href="/a" role="menuitem"></a>', ["7.1 menuitem-empty-name a"]],
    ['<button role="menuitem"><svg></svg></button>', ["7.1 menuitem-empty-name button"]],
    ['<button role="link"></button>', ["6.2 link-empty-name"]],
    ['<a href="/a" role="none"></a>', ["6.2 link-empty-name"]], // focusable, so it keeps its native role
    ['<a href="/a" role="button" aria-label="Valider">Envoyer</a>', ["7.1 label-in-name-mismatch a"]],
    ['<a href="/a" aria-label="Valider">Envoyer</a>', ["6.1 link-label-in-name-mismatch"]],
  ])("%s", (body, expected) => {
    expect(controlCharges(body)).toEqual(expected);
  });

  it("axe asks the same element as a link: its finding follows the owner, SC included", () => {
    const html = '<a href="/abc" role="button"></a>';
    expect(axeFindingRuleId("link-name", html, "a")).toBe("axe:button-name");
    expect(scForAxe("link-name", ["wcag244"], html)).toBe("4.1.2");
    expect(axeFindingRuleId("link-name", '<a href="/abc"></a>', "a")).toBe("axe:link-name");
    expect(scForAxe("link-name", ["wcag244"], '<a href="/abc"></a>')).toBe("2.4.4");
  });
});

// 7.1.1, second condition: « Un composant d'interface accessible permettant d'accéder aux mêmes
// fonctionnalités est présent dans la page ». Only an identical declared action says so.
describe("an unnamed control beside a named one that does the very same thing", () => {
  const PRINT = '<button type="button" onclick="window.print()"></button>';
  const of71 = (body: string) => {
    const r = row(auditOf(body), "7.1");
    return { status: r.status, charged: r.findings.filter((f) => !f.advisory).length, candidates: r.candidateFindings ?? [] };
  };

  it.each([
    ["the same handler", `${PRINT}<button type="button" onclick="window.print();">Imprimer</button>`],
    ["on a link", `${PRINT}<a href="#" onclick="window.print(); return false">Imprimer</a>`],
    ["an icon", `<button type="button" onclick="window.print()"><svg></svg></button><button type="button" onclick="window.print()">Imprimer</button>`],
    ["the same address", `<a href="/plan" role="button"></a><a href="/plan">Plan du site</a>`],
    ["the same popover", `<button popovertarget="m"></button><button popovertarget="m">Menu</button><div id="m" popover></div>`],
  ])("%s: the failure is handed to the judge, and says which control to look at", (_name, body) => {
    const { status, charged, candidates } = of71(body);
    expect(status).toBe("manual");
    expect(charged).toBe(0);
    expect(candidates).toHaveLength(1);
    expect(resolveMessage(candidates[0]!, "fr")).toMatch(/« (Imprimer|Plan du site|Menu) » \(.+, ligne \d+\), déclare la même action/);
    expect(resolveMessage(candidates[0]!, "en")).toMatch(/declares the same action.*remains to be checked/);
    // WCAG has no such condition.
    expect(auditOf(body).criteria.find((c) => c.id === "4.1.2")!.status).toBe("NC");
  });

  it.each([
    ["no other control", PRINT],
    ["a control that does something else", `${PRINT}<button type="button" onclick="share()">Partager</button>`],
    ["the same code read from another element", `<button onclick="toggle(this)"></button><button onclick="toggle(this)">Filtres</button>`],
    ["a hidden one", `${PRINT}<button type="button" onclick="window.print()" hidden>Imprimer</button>`],
    ["one with no name either", `${PRINT}${PRINT}`],
    ["one out of the tab ring", `${PRINT}<button type="button" onclick="window.print()" tabindex="-1">Imprimer</button>`],
    ["a disabled one", `${PRINT}<button type="button" onclick="window.print()" disabled>Imprimer</button>`],
    ["a text that is no control", `${PRINT}<span onclick="window.print()">Imprimer</span>`],
    ["the same handler with another address", `<a href="/a" role="button" onclick="track()"></a><a href="/b" onclick="track()">B</a>`],
    ["controls that declare no action", `<button type="button"></button><button type="button">Menu</button>`],
  ])("%s: the non-conformity stays proven", (_name, body) => {
    expect(of71(body).status).toBe("NC");
  });

  it("in a component, the same handler by its name, never two closures written alike", () => {
    const of = (a: string, b: string) =>
      row(
        auditOf(
          `export const A = () => <div><button type="button" onClick={${a}}><svg /></button><button type="button" onClick={${b}}>Fermer</button></div>;`,
          "A.tsx",
        ),
        "7.1",
      ).status;
    expect(of("onClose", "onClose")).toBe("manual");
    expect(of("onClose", "onOpen")).toBe("NC");
    expect(of("() => remove(id)", "() => remove(id)")).toBe("NC");
  });

  it("what axe says of the same button does not bring the non-conformity back", () => {
    const root = mkdtempSync(join(tmpdir(), "u11y-axe-twin-"));
    const dir = join(root, PAGES_DIR, "accueil");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "meta.json"), JSON.stringify({ v: 1, id: "accueil", name: "Accueil", url: "https://exemple.fr/" }));
    writeFileSync(
      join(dir, "dom.html"),
      `<!-- ultra11y:capture v=1 page=accueil url=https://exemple.fr/ -->\n${page(`${PRINT}<button type="button" onclick="window.print()">Imprimer</button>`)}\n`,
    );
    const violations = [{ id: "button-name", impact: "critical", help: "h", tags: ["wcag412"], nodes: [{ target: ["button:nth-child(1)"], html: PRINT }] }];
    writeFileSync(join(dir, "axe.json"), JSON.stringify({ ran: true, violations }));
    const audit = runAudit({ inputs: [join(dir, "dom.html")] });
    expect(audit.findings.map((f) => f.ruleId)).toContain("axe:button-name");
    expect(row(audit, "7.1").status).toBe("manual");
  });
});

// The synthetic carousel and menu of the ticket: one defective version, one correct.
const CAROUSEL = (dots: [string, string], pause: string, menu: string) =>
  `<nav><button type="button" id="menu" aria-expanded="false" aria-controls="liste">${menu}</button><ul id="liste" hidden><li><a href="/a">Accueil</a></li></ul></nav>
<section aria-label="À la une"><button type="button" id="pause">${pause}</button>
<button type="button" id="p1">${dots[0]}</button><button type="button" id="p2">${dots[1]}</button></section>`;
const SEARCH = (label: string) => `<form action="/r"><label for="q">Mot</label><input id="q" type="search"><button id="envoi">${label}</button></form>`;

describe("a carousel, a folding menu and a form on one page", () => {
  it("each unnamed control is one NC, on its own element and criterion", () => {
    const audit = auditOf(CAROUSEL(["", ""], "Mettre en pause", "<svg aria-hidden='true'></svg>") + SEARCH("<svg aria-hidden='true'></svg>"));
    expect(charges(audit).sort()).toEqual([
      "11.9 form-button-empty-name button#envoi",
      "7.1 button-empty-name button#p1",
      "7.1 button-empty-name button#p2",
      "7.1 icon-only-control-unnamed button#menu",
    ]);
  });

  it("correct roles, names and states raise nothing, and nothing is called conforming for it", () => {
    const audit = auditOf(CAROUSEL(["Actualité 1", "Actualité 2"], "Mettre en pause", "Menu") + SEARCH("Rechercher"));
    expect(charges(audit)).toEqual([]);
    for (const id of ["7.1", "11.9"]) expect(row(audit, id).status, id).toBe("manual");
  });

  it("two distinct defects of one control stay two, each on its criterion", () => {
    const audit = auditOf(`<form id="f"><button type="button" aria-expanded="oui" aria-label="Fermer">Ouvrir les filtres</button><button></button></form>`);
    expect(charges(audit).sort()).toEqual(["11.9 form-button-empty-name button", "7.1 label-in-name-mismatch button", "8.2 invalid-aria-value button"]);
  });

  it("a visible label missing from the name follows the same owner: 11.9.2 or 7.1.3", () => {
    expect(charged(`<form><button aria-label="Valider">Envoyer</button></form>`)).toEqual(["11.9 form-label-in-name-mismatch button"]);
    expect(charged(`<form id="f"></form><button form="f" aria-label="Valider">Envoyer</button>`)).toEqual(["11.9 form-label-in-name-mismatch button"]);
    expect(charged(`<form><button type="button" aria-label="Valider">Filtrer</button></form>`)).toEqual(["7.1 label-in-name-mismatch button"]);
  });
});

describe("the evidence states the function, the name and the test", () => {
  const messages = (body: string, lang: "fr" | "en") =>
    auditOf(body)
      .findings.filter((f) => /button-empty-name|icon-only/.test(f.ruleId))
      .map((f) => resolveMessage(f, lang));
  it.each([
    ["<form><button></button></form>", "Submit button of a form with no label — no accessible name (RGAA test 11.9.1)."],
    ["<form><button type='reset'></button></form>", "Reset button of a form with no label — no accessible name (RGAA test 11.9.1)."],
    ["<form><button><svg></svg></button></form>", "Submit button of a form with an icon only (img/svg/i) and no accessible name (RGAA test 11.9.1)."],
    ["<form><button type='button'></button></form>", "Scripted control placed in a form with no label — no accessible name (RGAA test 7.1.1)."],
    ["<button><svg></svg></button>", "Control outside any form with an icon only (img/svg/i) and no accessible name (RGAA test 7.1.1)."],
  ])("%s", (body, en) => {
    expect(messages(body, "en")).toEqual([en]);
    expect(messages(body, "fr")[0]).toMatch(/aucun nom accessible|sans nom accessible/);
    expect(messages(body, "fr")[0]).toContain(`(test RGAA ${/11\.9\.1|7\.1\.1/.exec(en)![0]})`);
  });
});

const item = (audit: AuditResult, id: string): AdjudicationItem => buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((i) => i.criteriaId === id)!;

describe("a name that exists but says nothing is a judgment, with its evidence", () => {
  const root = mkdtempSync(join(tmpdir(), "u11y-button-brief-"));
  const file = join(root, "page.html");
  writeFileSync(
    file,
    page(
      `<button type="button" id="menu" aria-expanded="true" aria-labelledby="nom">≡</button><span id="nom">Toggle</span>
<button type="button" id="ok">OK</button><form action="/r"><button id="envoi">OK</button></form>`,
    ),
  );
  const audit = runAudit({ inputs: [file] });

  it("7.1 is handed the scripted buttons with their computed name and state, 11.9 every button and its owner", () => {
    const scripted = item(audit, "7.1").evidence.filter((e) => e.selector.startsWith("button"));
    expect(scripted.map((e) => e.selector).join(" ")).not.toContain("envoi");
    expect(scripted.map((e) => e.note).join("\n")).toMatch(/accessible-name="Toggle" aria-expanded="true"/);
    const notes = item(audit, "11.9").evidence.filter((e) => e.selector.startsWith("button"));
    // « OK » on a menu and « OK » in a form are two questions: they never collapse into one class.
    expect(notes.find((e) => e.selector.includes("envoi"))?.note).toContain("submits its form: RGAA 11.9");
    expect(notes.find((e) => e.selector.includes("ok"))?.note).toContain("outside any form: RGAA 7.1 rather than 11.9");
    expect(notes.find((e) => e.selector.includes("menu"))?.note).toContain('accessible-name="Toggle"');
  });

  it("the briefs say a name in another language alone proves no 7.1 NC, and which criterion owns which button", () => {
    expect(formatAdjudication([item(audit, "7.1")], "en", "rgaa")).toContain("is not, by itself, a 7.1 NC");
    expect(formatAdjudication([item(audit, "11.9")], "en", "rgaa")).toContain("Only the buttons the FORM acts on are judged here");
  });

  it("the judge's NC on it is accepted on 7.1.3, with the button as its proof", () => {
    const items = buildAdjudicationWorklist(audit, { standard: "rgaa" }).map((it) => {
      const e = it.evidence.find((x) => x.selector.includes("ok"));
      return it.criteriaId === "7.1" && e
        ? {
            ...it,
            verdict: "NC" as const,
            findings: [
              {
                file: e.file,
                line: e.line,
                selector: e.selector,
                snippet: e.snippet,
                message: "« OK » does not say what the button opens.",
                normativeRef: "7.1.3",
              },
            ],
          }
        : { ...it, verdict: "manual" as const, reason: "undecidable" };
    }) as AdjudicationItem[];
    const adjudication: AdjudicationFile = { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: audit.date, items };
    const folded = applyAdjudication(audit, adjudication, { cwd: root });
    expect(folded.rejectedCriteria, folded.issues.join("\n")).not.toContain("7.1");
    expect(folded.audit.packAdjudication?.criteria.find((c) => c.id === "7.1")?.status).toBe("NC");
  });
});

// axe has one `button-name` rule, whatever the button does.
describe("axe's findings follow the same owner", () => {
  const violation = (rule: string, nodes: [string, string][]) => ({
    id: rule,
    impact: "critical",
    help: "Buttons must have discernible text",
    tags: ["wcag2a", "wcag412"],
    nodes: nodes.map(([selector, html]) => ({ target: [selector], html })),
  });
  const SUBMIT = '<button class="b" form="f"></button>';
  const MENU = '<button class="b" type="button"></button>';

  it("on a capture, the button is found again in the DOM: one criterion per missing name", () => {
    const root = mkdtempSync(join(tmpdir(), "u11y-axe-button-"));
    const dir = join(root, PAGES_DIR, "accueil");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "meta.json"), JSON.stringify({ v: 1, id: "accueil", name: "Accueil", url: "https://exemple.fr/" }));
    writeFileSync(
      join(dir, "dom.html"),
      `<!-- ultra11y:capture v=1 page=accueil url=https://exemple.fr/ -->\n${page(`<form id="f"></form>${SUBMIT}${MENU}<form><input type="reset" value=""></form>`)}\n`,
    );
    const violations = [
      violation("button-name", [
        [".b:nth-child(2)", SUBMIT],
        [".b:nth-child(3)", MENU],
      ]),
      violation("input-button-name", [["input", '<input type="reset" value="">']]),
    ];
    writeFileSync(join(dir, "axe.json"), JSON.stringify({ ran: true, violations }));
    const audit = runAudit({ inputs: [join(dir, "dom.html")] });
    // One defect per button, with what axe said of it (#268).
    const rules = (id: string) => row(audit, id).findings.map((f) => [f.ruleId, f.proofs?.map((p) => p.ruleId)]);
    expect(rules("7.1")).toEqual([["button-empty-name", ["axe:button-name"]]]);
    // The submit button both instruments found, and the reset one only axe did.
    expect(rules("11.9")).toEqual([
      ["form-button-empty-name", ["axe:form-button-name"]],
      ["axe:form-button-name", undefined],
    ]);
  });

  it("on a served page, with no DOM to read, the node's own markup and selector decide", () => {
    const id = (html: string, selector: string) => axeFindingRuleId("button-name", html, selector);
    expect(id('<button type="submit"></button>', ".send")).toBe("axe:form-button-name");
    expect(id("<button><svg></svg></button>", "form > button")).toBe("axe:form-button-name");
    expect(id('<button form="f"></button>', ".send")).toBe("axe:form-button-name");
    expect(id('<button type="button"></button>', "form > button")).toBe("axe:button-name");
    expect(id("<button></button>", ".platform > button")).toBe("axe:button-name");
    expect(id('<button aria-haspopup="true"></button>', "form > button")).toBe("axe:button-name");
    expect(axeFindingRuleId("color-contrast", "<button></button>", "form > button")).toBe("axe:color-contrast");
  });

  it("a scan merged into an audit attributes the same way", () => {
    const dynamic = {
      target: "https://exemple.fr/",
      findings: [
        ["form > button", "<button></button>"],
        [".menu", "<button class='menu'></button>"],
      ].map(([selector, snippet]) => ({
        criteriaId: "4.1.2",
        axeRule: "button-name",
        impact: "critical",
        severity: "bloquant",
        message: "Buttons must have discernible text (axe: button-name)",
        selector,
        snippet,
        engine: "axe",
      })),
    } as unknown as DynamicResult;
    const merged = mergeDynamic(auditOf("<p>Bonjour</p>"), dynamic);
    expect(charges(merged)).toEqual(["7.1 axe:button-name .menu", "11.9 axe:form-button-name form > button"]);
  });
});
