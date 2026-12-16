// THREE CRITERIA ABOUT LINKS, KEPT APART (#266).
//
//   6.2   the link has no name. Test 6.2.1, whose method reads « l'élément <a> (ou un élément pourvu
//         d'un attribut WAI-ARIA role=link) ».
//   6.1   it has one, and it does not explain the link, alone or with the contexts of the glossary
//         (« Contexte du lien »). A judgment: the engine shows, and never decides from the words.
//   10.6  a text link told apart by colour alone « et dont la nature n'est pas évidente »: 3:1, an
//         indication on hover and one on focus. Never a menu.
//
// And an image-map zone with no alternative is 1.1.2, once.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { harvestSubjects, subjectsForPackCriterion } from "../src/adjudicate-subjects.js";
import { buildAudit, runAudit } from "../src/audit.js";
import { axeFindingRuleId } from "../src/buttons.js";
import { resolveMessage, resolveRemediation } from "../src/messages.js";
import { type Doc, type El, attr, parseHtml } from "../src/parse/html.js";
import { parseSource } from "../src/parse/source.js";
import { mergeDynamic, toDynamicResult } from "../src/scan.js";
import { PAGES_DIR, SNAPSHOT_VERSION, attachSignals, writeSnapshot } from "../src/snapshot.js";
import { derivePackResults, loadPack } from "../src/standards/index.js";
import type { AuditResult } from "../src/types.js";
import { page } from "./rules/helpers.js";

const auditOf = (body: string, file = "fixture.html"): AuditResult => buildAudit([parseSource(file.endsWith(".html") ? page(body) : body, file)], [file]);
/** Every normative charge, as « criterion rule element ». */
const charges = (audit: AuditResult): string[] =>
  derivePackResults(audit, "rgaa").flatMap((c) =>
    c.findings
      .filter((f) => !f.advisory && ["1.1", "6.1", "6.2", "7.1", "11.9"].includes(c.id))
      .map((f) => `${c.id} ${f.ruleId} ${(f.selectorHint ?? "").replace(/\[.*/, "")}`),
  );
const charged = (body: string, file?: string): string[] => charges(auditOf(body, file));

const notesOf = (doc: Doc, criterion: string): string[] => harvestSubjects(subjectsForPackCriterion("rgaa", criterion, []), [doc]).map((x) => x.ev.note ?? "");
const linkNotes = (body: string): string[] => harvestSubjects(["links"], [parseHtml(page(body), "page.html")]).map((x) => x.ev.note ?? "");

describe("6.2: a link with no name, whatever makes it a link", () => {
  it.each([
    ["an empty <a href>", '<a href="/x"></a>', "6.2 link-empty-name a"],
    ['role="link"', '<span role="link" tabindex="0"></span>', "6.2 link-empty-name span"],
    ['role="link" on an <a> with no href', '<a role="link" aria-disabled="true"></a>', "6.2 link-empty-name a"],
    ['role="link" holding an icon', '<div role="link" tabindex="0"><svg></svg></div>', "6.2 icon-only-control-unnamed div"],
    ['role="link" holding an image with no alt', '<div role="link" tabindex="0"><img src="a.png"></div>', "6.2 icon-only-control-unnamed div"],
    ['a <button role="link">, a link by its role', '<button role="link"></button>', "6.2 link-empty-name button"],
    ["an SVG link", '<svg><a xlink:href="/x"><path d="M0 0"/></a></svg>', "6.2 link-empty-name a"],
  ])("%s is one charge", (_name, body, expected) => {
    expect(charged(body)).toEqual([expected]);
    expect(derivePackResults(auditOf(body), "rgaa").find((c) => c.id === "6.2")?.status).toBe("NC");
  });

  it.each([
    ["text", '<span role="link" tabindex="0">Agenda</span>'],
    ["aria-label", '<span role="link" tabindex="0" aria-label="Agenda"></span>'],
    ["the alt of its image", '<div role="link" tabindex="0"><img src="a.png" alt="Agenda"></div>'],
    ["title, the last source of the glossary", '<span role="link" tabindex="0" title="Agenda"></span>'],
    ["an icon labelled by a text elsewhere", '<b id="t">Agenda</b><a href="/x"><svg role="img" aria-labelledby="t"></svg></a>'],
    ["the xlink:title of an SVG link", '<svg><a xlink:href="/x" xlink:title="Agenda"><path d="M0 0"/></a></svg>'],
    ["an anchor is not a link", '<a id="top"></a>'],
    ["not exposed", '<span role="link" hidden></span>'],
    ["a custom element draws its own name", '<app-link role="link"></app-link>'],
  ])("%s: no charge", (_name, body) => {
    expect(charged(body)).toEqual([]);
  });

  it("a component that receives role=link may render its own name", () => {
    expect(charged('export const A = () => <Card role="link" />;', "A.tsx")).toEqual([]);
  });

  it("axe's aria-command-name on a role=link is the same missing name, not a 7.1", () => {
    const html = '<span role="link" tabindex="0"></span>';
    expect(axeFindingRuleId("aria-command-name", html, "span")).toBe("axe:link-name");
    expect(axeFindingRuleId("aria-command-name", '<div role="button"><i role="link"></i></div>', "div")).toBe("axe:aria-command-name");
    const violations = [
      {
        id: "aria-command-name",
        impact: "serious",
        help: "ARIA commands must have an accessible name",
        tags: ["wcag2a", "wcag412"],
        nodes: [{ target: ["span"], html }],
      },
    ];
    const out = { url: "https://site.example/", violations } as unknown as Parameters<typeof toDynamicResult>[0];
    expect(charges(mergeDynamic(auditOf("<p>Bonjour</p>"), toDynamicResult(out, "https://site.example/")))).toEqual(["6.2 axe:link-name span"]);
  });
});

describe("1.1.2: an image-map zone with no alternative, charged once", () => {
  const map = (areas: string) => `<img src="plan.png" alt="Plan" usemap="#m"><map name="m">${areas}</map>`;

  it.each([
    ["no alt", '<area href="/a">'],
    ["an empty alt", '<area href="/a" alt="">'],
  ])("%s", (_name, area) => {
    expect(charged(map(area))).toEqual(["1.1 area-alt-missing area"]);
  });

  it("cites test 2, and WCAG keeps both of its failures", () => {
    const audit = auditOf(map('<area href="/a">'));
    const row = derivePackResults(audit, "rgaa").find((c) => c.id === "1.1")!;
    expect(row.status).toBe("NC");
    const contract = loadPack("rgaa")
      .criteria.find((c) => c.id === "1.1")!
      .automation!.rules.find((r) => r.id === "area-alt-missing");
    expect(contract).toMatchObject({ tests: ["2"], effect: "decisive-nc" });
    expect(audit.findings.filter((f) => f.selectorHint?.startsWith("area")).map((f) => `${f.criteriaId} ${f.ruleId}`)).toEqual([
      "1.1.1 area-alt-missing",
      "2.4.4 area-link-empty-name",
    ]);
  });

  it.each([
    ["alt", map('<area href="/a" alt="Salle A">')],
    ["aria-label", map('<area href="/a" aria-label="Salle A">')],
    ["a neutral zone leads nowhere: whether it informs is for the judge", map('<area shape="rect">')],
    ["a map no image uses renders nothing", '<map name="m"><area href="/a"></map>'],
    ["the second part of a shape whose first part is named", map('<area href="/a" alt="Salle A"><area href="/a" alt="">')],
    ["a title: 1.1.2 does not list it, the browser reads it, so it is only a recommendation", map('<area href="/a" title="Salle A">')],
  ])("%s: no charge", (_name, body) => {
    expect(charged(body)).toEqual([]);
  });
});

describe("6.1: the judge is given the contexts of the glossary, and the engine decides nothing", () => {
  it.each(["Lire la suite", "Cliquez ici", "En savoir plus", "goyave"])("« %s » is never a charge by itself", (text) => {
    const audit = auditOf(`<p><a href="/x">${text}</a></p>`);
    expect(charges(audit)).toEqual([]);
    expect(derivePackResults(audit, "rgaa").find((c) => c.id === "6.1")?.status).not.toBe("NC");
  });

  it("the sentence, the paragraph and the preceding heading", () => {
    const [note] = linkNotes('<h2>Travaux</h2><p>Le pont rouvre en mai. Le détail des déviations est en ligne. <a href="/pont">Lire la suite</a></p>');
    expect(note).toContain('under="Travaux"');
    expect(note).toContain('paragraph="Le pont rouvre en mai. Le détail des déviations est en ligne. Lire la suite"');
    const [inSentence] = linkNotes('<p>Le pont rouvre. Consultez <a href="/p">le plan</a> des déviations. Bonne route.</p>');
    expect(inSentence).toContain('sentence="Consultez le plan des déviations."');
  });

  it("the list item and the item that contains it", () => {
    const [note] = linkNotes('<ul><li>Piscine<ul><li>Horaires <a href="/h">Voir</a></li></ul></li></ul>');
    expect(note).toContain('"Horaires Voir"');
    expect(note).toContain('list-item="Piscine Horaires Voir"');
  });

  it("the cell and its header cells, by position or by the headers attribute", () => {
    const table =
      '<table><tr><th colspan="2">Salle</th><th>Dossier</th></tr><tr><th>Pleyel</th><td>80 places</td><td>2 Mo <a href="/d">Télécharger</a></td></tr></table>';
    const [note] = linkNotes(table);
    expect(note).toContain('"2 Mo Télécharger"');
    expect(note).toContain('header-cell="Dossier"');
    expect(note).toContain('header-cell="Pleyel"');
    expect(note).not.toContain('header-cell="Salle"');
    const [named] = linkNotes('<table><tr><th id="a">Tarif</th><th>Autre</th></tr><tr><td>x</td><td headers="a"><a href="/d">Voir</a></td></tr></table>');
    expect(named).toContain('header-cell="Tarif"');
    expect(named).not.toContain("Autre");
  });

  it("a text outside the six contexts is not offered as one", () => {
    const [note] = linkNotes('<div><p>Le pont rouvre en mai.</p><a href="/pont">Lire la suite</a></div>');
    expect(note).not.toContain("Le pont rouvre");
  });

  it("a menu entry carries no context beyond its own words", () => {
    expect(linkNotes('<nav><ul><li><a href="/a">Agenda</a></li></ul></nav>')).toEqual(['text="Agenda" href="/a" under=""']);
  });

  it("two links with the same words and address in different paragraphs are two decisions", () => {
    const classes = harvestSubjects(
      ["links"],
      [parseHtml(page('<p>Le pont rouvre : <a href="#">lire</a></p><p>La piscine ferme : <a href="#">lire</a></p>'), "page.html")],
    ).map((x) => x.cls);
    expect(new Set(classes).size).toBe(2);
  });

  it("the kind of link names the test: image, composite, SVG, image-map zone", () => {
    const notes = linkNotes(
      '<a href="/1"><img src="a" alt="Agenda"></a><a href="/2"><img src="a" alt=""> Plan</a><svg><a xlink:href="/3"><text>Nord</text></a></svg><map name="m"><area href="/4" alt="Salle"></map>',
    );
    const note = (href: string) => notes.find((n) => n.includes(`href="${href}"`));
    expect(note("/1")).toMatch(/name="Agenda" image link \(6\.1\.2\)/);
    expect(note("/2")).toContain("composite link (6.1.3)");
    expect(note("/3")).toContain("svg link (6.1.4)");
    expect(note("/4")).toMatch(/name="Salle" image-map zone image link \(6\.1\.2\)/);
  });
});

describe("two links are one question only when every name test 6.1.5 reads is the same", () => {
  const classesOf = (...bodies: string[]) =>
    harvestSubjects(
      ["links"],
      bodies.map((b, i) => parseHtml(page(b), `${i}.html`)),
    ).map((x) => x.cls);
  it.each([
    ["a title", '<a href="/">Accueil</a>', '<a href="/" title="Annuaire">Accueil</a>'],
    ["a title, past what the note shows", `<a href="/" title="${"a".repeat(70)}">Accueil</a>`, `<a href="/" title="${"a".repeat(70)}b">Accueil</a>`],
    ["the end of a long text", `<a href="/">${"mot ".repeat(20)}un</a>`, `<a href="/">${"mot ".repeat(20)}deux</a>`],
    [
      "an aria-label that a labelledby overrides",
      '<a href="/">Accueil</a>',
      '<b id="t">Accueil</b><a href="/" aria-labelledby="t" aria-label="Annuaire">Accueil</a>',
    ],
  ])("%s tells them apart", (_name, a, b) => {
    expect(new Set(classesOf(a, b)).size).toBe(2);
  });
  it("the same link on two pages stays one, whatever id its label has there", () => {
    expect(new Set(classesOf('<a href="/" title="Accueil">Accueil</a>', '<a href="/" title="Accueil">Accueil</a>')).size).toBe(1);
    const by = (id: string) => `<b id="${id}">Voir le plan</b><a href="/" aria-labelledby="${id}">Plan</a>`;
    expect(new Set(classesOf(by("r1"), by("r2"))).size).toBe(1);
  });
  it("the title of a button counts too: 11.9.1 and 11.9.2 read it", () => {
    const classes = ["", ' title="Annuler"'].flatMap((t) =>
      harvestSubjects(["buttons"], [parseHtml(page(`<form><button${t}>Envoyer</button></form>`), "p.html")]).map((x) => x.cls),
    );
    expect(new Set(classes).size).toBe(2);
  });
  it("a link exposed as a button is shown with the criterion that owns its name", () => {
    expect(linkNotes('<a href="/x" role="button">Ouvrir</a>')[0]).toContain("its name is RGAA 7.1's rather than 6.1's or 6.2's");
    expect(linkNotes('<a href="/x">Ouvrir</a>')[0]).not.toContain("7.1");
  });
});

describe("a carousel whose slides hold an empty image link beside a text link", () => {
  const slide = (n: number) =>
    `<li class="slide"><a href="/expo-${n}"><img src="${n}.jpg" alt=""></a><h3><a href="/expo-${n}">Exposition numéro ${n}</a></h3></li>`;
  const body = `<ul>${slide(1)}${slide(2)}${slide(3)}</ul>`;

  it("each image link is a 6.2 of its own; the text links and the images are not charged", () => {
    const expected = [1, 2, 3].map(() => "6.2 icon-only-control-unnamed a");
    expect(charged(body)).toEqual(expected);
  });

  it("every occurrence says whether it has a name, and where the name is next to it", () => {
    const notes = linkNotes(body);
    expect(notes).toHaveLength(6);
    expect(notes.filter((n) => n.includes("NO NAME"))).toHaveLength(3);
    expect(notes[0]).toContain('a neighbouring link to the same address is named "Exposition numéro 1"');
    expect(notes[1]).toContain('text="Exposition numéro 1"');
    expect(notes[1]).not.toContain("NO NAME");
  });

  it("the correction merges the two links and asks for no redundant alt", () => {
    const finding = auditOf(body).findings.find((f) => f.ruleId === "icon-only-control-unnamed")!;
    expect(resolveRemediation(finding, "fr")).toMatch(/réunissez les deux en un seul lien et gardez alt=""/);
    const merged = '<ul><li><h3><a href="/expo-1"><img src="1.jpg" alt=""> Exposition numéro 1</a></h3></li></ul>';
    expect(charged(merged)).toEqual([]);
  });
});

// ---- 6.1.5: the visible label --------------------------------------------------------------------

describe("6.1.5 compares the name with what a sighted user reads", () => {
  const RULE = "link-label-in-name-mismatch";
  const LINK = (name: string, inside: string) => `<a href="/" aria-label="${name}">${inside}</a>`;
  const ruled = (body: string): string[] =>
    auditOf(body)
      .findings.filter((f) => f.ruleId.endsWith("label-in-name-mismatch"))
      .map((f) => f.ruleId);

  /** A page whose span is drawn as a browser lays it out: clipped to a point, or in plain sight. */
  function captured(body: string, clipped: boolean): string[] {
    const dir = mkdtempSync(join(tmpdir(), "u11y-6-1-5-"));
    const dom = `<html lang="fr"><head><title>T</title></head><body><main>${body}</main></body></html>`;
    const els = parseHtml(dom, "dom.html").elements;
    const point = (el: El): boolean => clipped && el.tag === "span";
    writeSnapshot(dir, {
      meta: { v: SNAPSHOT_VERSION, id: "p", name: "P", url: "https://site.example/" },
      dom,
      styles: {
        v: 1,
        entries: els.map((el, i) => ({
          i,
          tag: el.tag,
          css: {
            display: "block",
            visibility: "visible",
            opacity: "1",
            ...(point(el) ? { position: "absolute", overflowX: "hidden", overflowY: "hidden" } : {}),
          },
        })),
      },
      boxes: { v: 1, entries: els.map((el, i) => ({ i, tag: el.tag, x: 0, y: 10, w: point(el) ? 1 : 200, h: point(el) ? 1 : 20 })) },
    } as Parameters<typeof writeSnapshot>[1]);
    const rules = runAudit({ inputs: [join(dir, PAGES_DIR)] }).findings.map((f) => f.ruleId);
    rmSync(dir, { recursive: true, force: true });
    return rules.filter((r) => r.endsWith("label-in-name-mismatch"));
  }

  it("on a capture, a text clipped for screen readers is no part of the label, whatever its class", () => {
    const body = LINK("Agenda", 'Agenda<span class="k3x"> privé</span>');
    expect(captured(body, true)).toEqual([]);
    expect(captured(body, false)).toEqual([RULE]);
    expect(captured(LINK("Agenda", "Annuaire<span> privé</span>"), true)).toEqual([RULE]);
    const field = '<label for="q">Nom<span> obligatoire</span></label><input id="q" aria-label="Nom">';
    expect(captured(field, true)).toEqual([]);
    expect(captured(field, false)).toEqual(["field-label-in-name-mismatch"]);
  });

  const ICON = '<span class="material-icons" aria-hidden="true">download</span>';
  const MUTED = (text: string) => `<span aria-hidden="true">${text}</span>`;
  it.each([
    ["a word of the label withheld from assistive technology", LINK("Télécharger le rapport", `Télécharger ${MUTED("le")} rapport`)],
    ["the ligature of an icon", LINK("Télécharger le rapport", `${ICON} Télécharger le rapport`)],
    ["an icon and a word at once", LINK("Télécharger le rapport", `${ICON} Télécharger ${MUTED("le")} rapport`)],
    ["an icon beside words withheld together", LINK("Télécharger le rapport", `<span aria-hidden="true"><i>download</i> Télécharger le rapport</span>`)],
    ["an icon alone", `<button type="button" aria-label="Fermer">${MUTED("close")}</button>`],
    ["an icon whose name is in two words, beside the label", LINK("Agenda", `${MUTED("calendar today")} Agenda`)],
    ["a text drawn twice for an effect", LINK("Voir plus", `${MUTED("Voir plus")}${MUTED("Voir plus")}`)],
    ["a badge on a picture", LINK("Chaise en bois", `<img src="c.png" alt="">${MUTED("Nouveau produit")}`)],
    ["a star on a field", `<label for="q">Nom ${MUTED("*")}</label><input id="q" aria-label="Nom">`],
    ["a word of the label of a field", `<label for="q">Nom ${MUTED("de")} famille</label><input id="q" aria-label="Nom de famille">`],
    ["more parts than can be told apart", LINK("Agenda", `Agenda ${Array.from({ length: 9 }, (_, i) => MUTED(`mot${i}`)).join(" ")}`)],
  ])("aria-hidden takes nothing off the screen, and an icon is no word: no mismatch with %s", (_name, body) => {
    expect(ruled(body)).toEqual([]);
    expect(captured(body, false)).toEqual([]);
  });

  it("a label the name does not hold, with or without what is aria-hidden, is still a mismatch", () => {
    const letters = Array.from({ length: 9 }, () => MUTED("x")).join("");
    for (const body of [LINK("Envoyer", `Télécharger ${MUTED("le")} rapport`), LINK("Envoyer", `${ICON} Télécharger`), LINK("Agenda", `Annuaire ${letters}`)]) {
      expect(ruled(body)).toEqual([RULE]);
      expect(captured(body, false)).toEqual([RULE]);
    }
  });

  // The ligature of an icon font is a symbol, whether its author hides it from assistive technology or not.
  it.each([
    ["alone in its own element", '<button type="button" aria-label="Fermer"><span class="material-icons">close</span></button>'],
    ["alone in the control", '<button type="button" class="material-symbols-outlined" aria-label="Fermer">close</button>'],
    ["in a wrapper of the font", '<button type="button" aria-label="Fermer"><i class="fa-solid"><span>xmark</span></i></button>'],
    ["beside the words of the label", LINK("Télécharger le rapport", '<span class="material-icons">download</span> Télécharger le rapport')],
    ["in the label of a field", '<label for="q"><span class="material-icons">search</span> Recherche</label><input id="q" aria-label="Recherche">'],
  ])("the ligature of an icon font is compared with no name: %s", (_name, body) => {
    expect(ruled(body)).toEqual([]);
    expect(captured(body, false)).toEqual([]);
  });

  it.each([
    ["ordinary text beside an icon", LINK("Envoyer", '<span class="material-icons">download</span> Télécharger')],
    ["ordinary text in a control that draws an icon by its class", LINK("Envoyer", '<span class="fr-icon-download-line">Télécharger</span>')],
    ["words set in an element of such a class", LINK("Envoyer", '<span class="icon">Lire la suite</span>')],
    ["a word written as a label", '<a href="/" class="icon" aria-label="Envoyer">Télécharger</a>'],
    ["the same word without the class", LINK("Fermer", "<span>close</span>")],
  ])("but the words of a label are: %s", (_name, body) => {
    expect(ruled(body)).toEqual([RULE]);
    expect(captured(body, false)).toEqual([RULE]);
  });

  it("a name that replaces an icon is left to the judge, not found conforming", () => {
    const status = (body: string, id: string) => derivePackResults(auditOf(body), "rgaa").find((c) => c.id === id)?.status;
    const inside = '<span class="material-icons">close</span>';
    expect(status(`<button type="button" aria-label="Fermer">${inside}</button>`, "7.1")).toBe("manual");
    expect(status(`<form><button aria-label="Fermer">${inside}</button></form>`, "11.9")).toBe("manual");
    expect(status(LINK("Fermer", inside), "6.1")).toBe("manual");
    expect(status('<button type="button" aria-label="Fermer">close</button>', "7.1")).toBe("NC");
  });

  it("words a capture shows, withheld as a whole and with nothing beside them, are the label", () => {
    const body = LINK("Budget 2026", MUTED("Lire la suite"));
    expect(captured(body, false)).toEqual([RULE]);
    expect(captured(body, true)).toEqual([]);
    expect(ruled(body)).toEqual([]);
    expect(captured(LINK("Lire la suite : budget 2026", MUTED("Lire la suite")), false)).toEqual([]);
  });

  it.each([
    ["a well-known class name", LINK("Agenda", 'Agenda<span class="sr-only"> privé</span>')],
    ["a class the source says nothing of", LINK("Agenda", 'Agenda<span class="k3x"> privé</span>')],
    ["a label whose parts all carry a class", LINK("Agenda", '<span class="a">Agenda</span><span class="b"> privé</span>')],
    ["the only text, under a well-known class name", '<button type="button" aria-label="Fermer"><span class="sr-only">Supprimer</span></button>'],
  ])("from the source alone, it abstains on %s", (_name, body) => {
    expect(ruled(body)).toEqual([]);
  });

  it.each([
    ["the text that surely shows is missing", LINK("Accueil", 'Agenda<span class="k3x"> privé</span>')],
    ["no reading of the label is in the name", LINK("Accueil", '<span class="a">Agenda</span><span class="b"> privé</span>')],
    ["the only text carries a class", LINK("Accueil", '<span class="label">Agenda</span>')],
    ["nothing lets a stylesheet set the missing part apart", LINK("Agenda", "Agenda <strong>privé</strong>")],
  ])("from the source alone, it still reports a mismatch when %s", (_name, body) => {
    expect(ruled(body)).toEqual([RULE]);
  });
});

// ---- 10.6, on captures ------------------------------------------------------------------------

type Css = Record<string, string>;
type CssRule = { selector: string; decls: Css; media?: string };
const BLUE = "rgb(0, 0, 238)"; // 2.2:1 against black
const ORANGE = "rgb(200, 80, 0)"; // over 3:1 against black
const INLINE = new Set(["a", "span", "strong", "em", "u", "svg", "path"]);

describe("10.6: a link in a text, told from it by colour alone", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "u11y-10-6-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function capture(body: string, css: (el: El) => Css | undefined, rules?: CssRule[], unreadable = 0): { audit: AuditResult; doc: Doc } {
    const dom = `<html lang="fr"><head><title>T</title></head><body><main>${body}</main></body></html>`;
    const parsed = parseHtml(dom, "dom.html");
    writeSnapshot(root, {
      meta: { v: SNAPSHOT_VERSION, id: "p", name: "P", url: "https://site.example/" },
      dom,
      styles: {
        v: 1,
        entries: parsed.elements.map((el, i) => ({
          i,
          tag: el.tag,
          css: {
            display: INLINE.has(el.tag) ? "inline" : "block",
            visibility: "visible",
            opacity: "1",
            color: el.tag === "a" ? BLUE : "rgb(0, 0, 0)",
            textDecorationLine: "none",
            fontWeight: "400",
            ...css(el),
          },
        })),
      },
      ...(rules ? { css: { v: 1, rules, unreadable, truncated: false } } : {}),
    } as Parameters<typeof writeSnapshot>[1]);
    const dir = join(root, PAGES_DIR);
    const audit = runAudit({ inputs: [dir] });
    const file = join(dir, "p", "dom.html");
    const doc = parseHtml(readFileSync(file, "utf8"), file);
    attachSignals(doc);
    return { audit, doc };
  }
  const found = (body: string, css: (el: El) => Css | undefined = () => undefined, rules?: CssRule[], unreadable?: number) =>
    capture(body, css, rules, unreadable).audit.findings.filter((f) => f.ruleId === "rendered-link-colour-only");
  const onLink =
    (decls: Css) =>
    (el: El): Css | undefined =>
      el.tag === "a" ? decls : undefined;
  const TEXT = '<p>Consultez <a href="/x">le règlement</a> avant de venir.</p>';

  it("reports it, as a lead for the judge, and never an NC by itself", () => {
    const { audit } = capture(TEXT, () => undefined);
    expect(audit.findings.map((f) => f.ruleId)).toContain("rendered-link-colour-only");
    expect(derivePackResults(audit, "rgaa").find((c) => c.id === "10.6")?.status).not.toBe("NC");
  });

  it.each([
    ["inside other inline elements", '<p>Consultez <strong><a href="/x">le règlement</a></strong> avant de venir.</p>'],
    ["whose words are in a child", '<p>Consultez <a href="/x"><span>le règlement</span></a> avant de venir.</p>'],
    ["made with role=link", '<p>Consultez <a role="link" tabindex="0">le règlement</a> avant de venir.</p>'],
  ])("also %s", (_name, body) => {
    expect(found(body, (el) => (el.tag === "span" ? { color: BLUE } : undefined))).toHaveLength(1);
  });

  it.each([
    ["a menu", '<nav><ul><li>Vous êtes ici <a href="/a">Agenda</a></li></ul></nav>'],
    ["a list of links", '<ul><li><a href="/a">Agenda</a></li><li><a href="/b">Plan</a></li></ul>'],
    ["a menu entry above its sub-menu", '<ul><li><a href="/a">Agenda</a><ul><li><a href="/b">Concerts</a></li></ul></li></ul>'],
    ["links side by side", '<p><a href="/a">Agenda</a> | <a href="/b">Plan</a></p>'],
    ["a call to action under a paragraph", '<div><h3>Piscine</h3><p>Ouverte en mai.</p><a href="/a">Lire la suite</a></div>'],
    ["a link an image names", '<p>Voir <a href="/a"><svg></svg></a> ici</p>'],
  ])("does not apply to %s", (_name, body) => {
    const { audit, doc } = capture(body, () => undefined);
    expect(audit.findings.filter((f) => f.ruleId === "rendered-link-colour-only")).toEqual([]);
    expect(notesOf(doc, "10.6").filter((n) => n.startsWith("link in a text"))).toEqual([]);
  });

  it("outside prose, the link is shown to the judge and the engine reports nothing", () => {
    const { audit, doc } = capture('<div>Consultez <a href="/x">le règlement</a> | <a href="/y">Plan</a></div>', () => undefined);
    expect(audit.findings.map((f) => f.ruleId)).not.toContain("rendered-link-colour-only");
    const notes = notesOf(doc, "10.6").filter((n) => n.startsWith("link in a text"));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("[le règlement]");
  });

  it("a link laid as a block of its own is on no line of text", () => {
    expect(found(TEXT, onLink({ display: "block" }))).toHaveLength(0);
  });

  it.each<[string, Css]>([
    ["an underline", { textDecorationLine: "underline" }],
    ["an underline painted with a background image", { backgroundImage: "linear-gradient(0deg, rgb(0, 0, 145), rgb(0, 0, 145))" }],
    ["a bottom border", { borderBottomStyle: "solid", borderBottomWidth: "1px", borderBottomColor: BLUE }],
    ["a border on another side", { borderLeftStyle: "solid", borderLeftWidth: "2px", borderLeftColor: BLUE }],
    ["a heavier weight", { fontWeight: "700" }],
    ["a background", { backgroundColor: "rgb(240, 240, 0)" }],
    ["italics in an upright text", { fontStyle: "italic" }],
  ])("%s marks it", (_name, css) => {
    expect(found(TEXT, onLink(css))).toHaveLength(0);
  });

  it("an icon, an underlined wrapper and a drawn ::after mark it too", () => {
    expect(found('<p>Voir <a href="/x">le site<svg></svg></a> ici</p>')).toHaveLength(0);
    expect(found('<p>Voir <u><a href="/x">le site</a></u> ici</p>', (el) => (el.tag === "u" ? { textDecorationLine: "underline" } : undefined))).toHaveLength(
      0,
    );
    expect(found(TEXT, () => undefined, [{ selector: "p a::after", decls: { content: '"↗"' } }])).toHaveLength(0);
    expect(found(TEXT, () => undefined, [{ selector: "a::after", decls: { content: '""', backgroundImage: 'url("out.svg")' } }])).toHaveLength(0);
  });

  it("what draws nothing marks nothing", () => {
    expect(found(TEXT, onLink({ backgroundColor: "rgb(255, 255, 255)" }))).toHaveLength(1);
    expect(found(TEXT, onLink({ borderBottomStyle: "solid", borderBottomWidth: "1px", borderBottomColor: "rgba(0, 0, 0, 0)" }))).toHaveLength(1);
    expect(found(TEXT, () => undefined, [{ selector: "a::after", decls: { content: '""' } }])).toHaveLength(1);
    expect(found(TEXT, () => undefined, [{ selector: ".other::after", decls: { content: '"↗"' } }])).toHaveLength(1);
    expect(found(TEXT, () => undefined, [{ selector: "a:hover::after", decls: { content: '"↗"' } }])).toHaveLength(1);
  });

  describe("from 3:1, the states decide", () => {
    const UNDERLINED: CssRule = { selector: "a:hover", decls: { textDecorationLine: "underline" } };
    const at = (rules?: CssRule[], unreadable?: number) => found(TEXT, onLink({ color: ORANGE }), rules, unreadable);

    it("an underline on hover and the browser's focus ring: the three conditions hold", () => {
      expect(at([UNDERLINED])).toHaveLength(0);
    });
    it("a hover that only changes the colour fails, and the finding says so", () => {
      const [f] = at([{ selector: "a:hover", decls: { color: "rgb(255, 0, 0)" } }]);
      expect(resolveMessage(f!, "en")).toContain("nothing but a colour signals it on hover");
      expect(resolveMessage(f!, "fr")).toContain("au survol");
      expect(resolveMessage(f!, "en")).not.toContain("focus");
    });
    it("a hover rule of another link proves nothing for this one", () => {
      expect(at([{ selector: ".menu a:hover", decls: { textDecorationLine: "underline" } }])).toHaveLength(1);
    });
    it("a focus ring removed with nothing in its place fails", () => {
      expect(at([UNDERLINED, { selector: "a:focus", decls: { outlineStyle: "none" } }])).toHaveLength(1);
      expect(
        at([UNDERLINED, { selector: "a:focus", decls: { outlineStyle: "none" } }, { selector: "a:focus-visible", decls: { boxShadow: "0 0 0 2px" } }]),
      ).toHaveLength(0);
      expect(at([UNDERLINED, { selector: "a:focus:not(:focus-visible)", decls: { outlineStyle: "none" } }])).toHaveLength(0);
    });
    it("stylesheets that were not all read prove neither", () => {
      expect(at()).toHaveLength(0);
      expect(at([], 1)).toHaveLength(0);
      expect(at([{ selector: "a:hover", decls: { textDecorationLine: "" } }])).toHaveLength(0);
    });
  });

  it("the judge reads the line, the marks, the ratio and the state rules", () => {
    const note = (css: Css, rules?: CssRule[]) => notesOf(capture(TEXT, onLink(css), rules).doc, "10.6").find((n) => n.startsWith("link in a text"))!;
    expect(note({ textDecorationLine: "underline" })).toBe(
      'link in a text: "Consultez [le règlement] avant de venir." — marked at rest by text-decoration underline',
    );
    const bare = note({}, [{ selector: "a:hover", decls: { textDecorationLine: "underline" } }]);
    expect(bare).toContain("NO mark other than colour at rest; 2.23:1 against the surrounding text");
    expect(bare).toContain("on hover: something other than colour changes (a:hover { textDecorationLine: underline })");
    // Glossary: « un lien de la même couleur que le texte environnant est concerné par ce critère ».
    expect(note({ color: "rgb(0, 0, 0)" })).toContain("the SAME colour: 10.6 covers it");
  });

  it("without styles, the link is shown and nothing is claimed", () => {
    const notes = notesOf(parseHtml(page(TEXT), "page.html"), "10.6");
    expect(notes[0]).toContain("styles not captured");
  });
});

it("every fixture link is found by its href (guards the helpers above)", () => {
  expect(parseHtml(page('<a href="/x">a</a>'), "p.html").elements.filter((e) => attr(e, "href") === "/x")).toHaveLength(1);
});
