// WHAT A VERDICT IS ABOUT, READ ONCE. The default language of a page, its title and its groups of
// fields each have one population in this engine, and a rule and the harvest of the judge read the
// same. Each case here is a verdict that was stated over the wrong one: a conformity nothing on the
// page supports, or a defect the official test accepts. Beside it, the twin that must not move.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { harvestSubjects } from "../src/adjudicate-subjects.js";
import { buildAudit } from "../src/audit.js";
import { checkDecided } from "../src/check.js";
import { collectionFor } from "../src/collection.js";
import { parseSource } from "../src/parse/source.js";
import { doubtForAxe } from "../src/rules/mandatory.js";
import { finalVerdicts } from "../src/standards/index.js";
import type { AuditResult } from "../src/types.js";
import { auditCaptures, wholeCapture, writeSnapshot } from "./complete-capture.js";

const auditOf = (source: string, file = "page.html"): AuditResult => buildAudit([parseSource(source, file)], [file]);
const page = (body: string, { attrs = ' lang="fr"', head = "<title>Accueil</title>" } = {}): string =>
  `<!doctype html><html${attrs}><head>${head}</head><body><main><h1>Titre</h1>${body}</main></body></html>`;
/** The final verdict on a criterion, which « a verdict is missing » has to agree with. */
function verdict(audit: AuditResult, id: string): string {
  const v = finalVerdicts(audit, "rgaa").find((r) => r.id === id)!;
  expect(checkDecided(audit, "rgaa", "fr").undecided.includes(id), `${id} undecided`).toBe(v.status === "manual");
  return v.inapplicable ? "NA" : v.status;
}
const candidates = (audit: AuditResult, id: string): string[] =>
  (finalVerdicts(audit, "rgaa").find((r) => r.id === id)!.candidateFindings ?? []).map((f) => f.ruleId);
const notes = (subject: string, source: string, file = "page.html"): string[] =>
  harvestSubjects([subject], [parseSource(source, file)]).map((h) => h.ev.note ?? "");

describe("8.3 and 8.5: an expression is neither a language nor a title", () => {
  const shell = (lang: string, title: string): AuditResult =>
    auditOf(
      `export default function Page({ lang, title }) { return <html${lang}><head><title>${title}</title></head><body><p>Bonjour</p></body></html>; }`,
      "page.tsx",
    );

  it.each(["{undefined}", "{null}", '{""}', "{/* to write */}"])("fails both where the expression is nothing: %s", (nothing) => {
    const audit = shell(nothing.startsWith("{/*") ? "" : ` lang=${nothing}`, nothing);
    expect(verdict(audit, "8.3")).toBe("NC");
    expect(verdict(audit, "8.5")).toBe("NC");
  });

  it("leaves both open where the source does not say what the expression is worth", () => {
    const audit = shell(" lang={lang}", "{title}");
    expect(verdict(audit, "8.3")).toBe("manual");
    expect(verdict(audit, "8.5")).toBe("manual");
    expect(audit.residualRisks.map((r) => r.criteriaId)).toEqual(expect.arrayContaining(["3.1.1", "2.4.2"]));
  });

  it("still concludes on what the source writes, around an expression or inside it", () => {
    for (const title of ["Accueil", '{"Accueil"}', "{title} | Site", "{`${title} | Site`}"])
      expect(verdict(shell(' lang="fr"', title), "8.5"), title).toBe("C");
    expect(verdict(shell(' lang={"fr"}', "Accueil"), "8.3")).toBe("C");
    expect(verdict(shell(" lang={`fr`}", "Accueil"), "8.3")).toBe("C");
  });

  it("reads the per-text route the same way", () => {
    const texts = (lang: string) =>
      auditOf(`export default () => <html><head><title>T</title></head><body><p lang=${lang}>Bonjour</p></body></html>;`, "page.tsx");
    expect(verdict(texts('"fr"'), "8.3")).not.toBe("NC");
    expect(verdict(texts("{lang}"), "8.3")).toBe("manual");
    expect(verdict(texts("{undefined}"), "8.3")).toBe("NC");
  });
});

describe("8.3, 8.4 and 8.5: a template file says where the value goes, not what it is", () => {
  it.each([
    [' lang="{{ locale }}"', "<title>{{ title }}</title>"],
    [' lang="%lang%"', "%sveltekit.head%"],
  ])("concludes nothing from the placeholders of <html%s>", (attrs, head) => {
    const audit = auditOf(page("<p>x</p>", { attrs, head }));
    for (const id of ["8.3", "8.4", "8.5"]) expect(verdict(audit, id), id).toBe("manual");
  });

  it("still reads a title written around a placeholder", () => {
    expect(verdict(auditOf(page("<p>x</p>", { head: "<title>{{ title }} | Site</title>" })), "8.5")).toBe("C");
  });

  it("draws no disagreement between a language and an expression", () => {
    const jsx = 'export default ({ lang }) => <html lang="fr" xmlLang={lang}><head><title>T</title></head><body><p>x</p></body></html>;';
    expect(auditOf(jsx, "page.tsx").findings.map((f) => f.ruleId)).not.toContain("html-lang-xml-lang-mismatch");
  });

  it("does not call the code absent when a spread or a binding may bring it", () => {
    for (const root of ["<html {...props}>", "<html lang={lang}>"]) {
      const audit = auditOf(`export default (props) => ${root}<head><title>T</title></head><body><p>x</p></body></html>;`, "page.tsx");
      expect(verdict(audit, "8.4"), root).toBe("manual");
    }
  });
});

describe("8.4: the default language is also the one each text declares", () => {
  const german = '<!doctype html><html><head><title lang="de">Accueil</title></head><body><p lang="de">Bonjour tout le monde</p></body></html>';

  it("hands the codes of the texts to the judge when the root has none", () => {
    expect(verdict(auditOf(german), "8.4")).toBe("manual");
    expect(notes("declaredLang", german).join("\n")).toMatch(/<p lang="de">/);
  });

  it("has nothing to be about where a text is left without a language: the page has no default one", () => {
    const partly = page('<p lang="en">Hello</p>', { attrs: "" });
    expect(verdict(auditOf(partly), "8.3")).toBe("NC");
    expect(verdict(auditOf(partly), "8.4")).toBe("NA");
  });

  it("asks of the root alone when the root declares one: a passage in another language is 8.7 and 8.8", () => {
    expect(notes("declaredLang", page('<p lang="en">Hello</p>'))).toHaveLength(1);
  });
});

describe("8.4: the codes RGAA accepts", () => {
  it.each(["fra", "eng", "deu-AT"])("never charges %s, a code of ISO 639-2, and hands it to the judge", (code) => {
    const audit = auditOf(page("<p>Bonjour</p>", { attrs: ` lang="${code}"` }));
    expect(verdict(audit, "8.4")).toBe("manual");
    expect(candidates(audit, "8.4")).toEqual(["lang-invalid"]);
    // WCAG reads BCP 47, where the same code is no registered subtag: the core verdict stands.
    expect(audit.criteria.find((c) => c.id === "3.1.1")!.status).toBe("NC");
  });

  it("reads axe-core's finding on the same code the same way", () => {
    expect(doubtForAxe("axe:html-lang-valid", '<html lang="fra">')).toEqual({ doubt: "iso-639-2" });
    expect(doubtForAxe("axe:html-lang-valid", '<html lang="em">')).toEqual({});
    expect(doubtForAxe("axe:image-alt", '<html lang="fra">')).toEqual({});
  });

  it.each(["em", "francais", "f"])("still fails %s, which is no code at all", (code) => {
    expect(verdict(auditOf(page("<p>Bonjour</p>", { attrs: ` lang="${code}"` })), "8.4")).toBe("NC");
  });
});

describe("8.5: the title is the document's own", () => {
  const PROTOTYPE = "<template><title>Prototype</title></template>";

  it("is not the one of an inert template", () => {
    expect(verdict(auditOf(page("<p>x</p>", { head: PROTOTYPE })), "8.5")).toBe("NC");
    expect(notes("docTitle", page("<p>x</p>", { head: PROTOTYPE }))).toEqual([]);
  });

  it("is not hidden by an empty one in a template, and the judge reads that one alone", () => {
    const source = page("<p>x</p>", { head: "<template><title></title></template><title>Accueil</title>" });
    expect(verdict(auditOf(source), "8.5")).toBe("C");
    expect(notes("docTitle", source)).toEqual([expect.stringContaining("<title>Accueil</title>")]);
  });

  it("is read in the <template> of a Vue component, which is what it renders", () => {
    const vue = "<template><html lang='fr'><head><title>Accueil</title></head><body><p>x</p></body></html></template>";
    expect(verdict(auditOf(vue, "App.vue"), "8.5")).toBe("C");
  });
});

describe("9.3: a list is what the eye groups, with or without a marker", () => {
  const nav = (inside: string) => page(`<nav>${inside}</nav>`);
  const links = ["Accueil", "Boutique", "Contact"].map((t) => `<a style="display:block" href="/${t}">${t}</a>`);

  it("leaves a menu without list markup to the judge, with the menu in hand", () => {
    const source = nav(links.join(""));
    expect(verdict(auditOf(source), "9.3")).toBe("manual");
    expect(notes("lists", source).join("\n")).toMatch(/3 links.*Accueil.*Boutique.*Contact/);
    expect(notes("lists", nav(links.map((l) => `<div class="item">${l}</div>`).join("")))).toHaveLength(1);
  });

  it("shows a marked-up menu once, as the list it is, and no link of a sentence", () => {
    const marked = nav(`<ul>${links.map((l) => `<li>${l}</li>`).join("")}</ul>`);
    expect(notes("lists", marked)).toHaveLength(1);
    expect(notes("lists", page('<p>Voir <a href="/a">A</a>, <a href="/b">B</a> et <a href="/c">C</a>.</p>'))).toEqual([]);
  });

  it("is never closed by a search that found nothing: no search sees every visual list", () => {
    expect(verdict(auditOf(page("<p>Un paragraphe.</p>")), "9.3")).toBe("manual");
  });
});

describe("11.5 and 11.6: fields that name their own group", () => {
  const radios = (one: string, two: string, label = (_t: string, field: string) => field) =>
    label("Mode de livraison standard", `<input type="radio" name="v" ${one}>`) + label("Mode de livraison express", `<input type="radio" name="v" ${two}>`);
  const named = radios('aria-label="Mode de livraison standard"', 'aria-label="Mode de livraison express"');
  const fieldset = (fields: string) => `<form><fieldset>${fields}</fieldset></form>`;

  it("hands the question of the sufficient labels to the judge", () => {
    const wrapped = radios("", "", (t, field) => `<label>${t} ${field}</label>`);
    const described = '<p id="q">Livraison</p>' + radios('aria-label="Standard" aria-describedby="q"', 'aria-label="Express" aria-describedby="q"');
    for (const fields of [named, wrapped, described]) {
      const audit = auditOf(page(`<form>${fields}</form>`));
      expect(verdict(audit, "11.5"), fields).toBe("manual");
      expect(candidates(audit, "11.5")).toEqual(["radio-checkbox-group-ungrouped"]);
    }
  });

  it("still fails labels that say nothing of the question they answer", () => {
    const bare = '<p>Civilité</p><label><input type="radio" name="c"> Madame</label><label><input type="radio" name="c"> Monsieur</label>';
    expect(verdict(auditOf(page(`<form>${bare}</form>`)), "11.5")).toBe("NC");
  });

  it("hands a fieldset without legend to the judge when every field has one of the four attributes of the method", () => {
    const audit = auditOf(page(fieldset(named)));
    expect(verdict(audit, "11.6")).toBe("manual");
    expect(candidates(audit, "11.6")).toEqual(["fieldset-legend-missing"]);
  });

  it("still fails it when one field has none, or an empty or dead one: a <label> is not among the four", () => {
    for (const two of ["", 'aria-label=""', 'aria-labelledby="nowhere"'])
      expect(verdict(auditOf(page(fieldset(radios('aria-label="Mode de livraison standard"', two)))), "11.6"), two).toBe("NC");
    const labels = radios("", "", (t, field) => `<label>${t} ${field}</label>`);
    expect(verdict(auditOf(page(fieldset(labels))), "11.6")).toBe("NC");
  });
});

describe("6.1, 7.1, 11.2 and 11.9: words set apart by the layout are apart", () => {
  const link = (inside: string, name = "Lire la suite") => page(`<a href="/" aria-label="${name}">${inside}</a>`);
  const charged = (source: string) => auditOf(source).findings.filter((f) => f.ruleId.endsWith("label-in-name-mismatch"));

  it.each([
    ["a line break", "Lire<br>la suite"],
    ["a line break a stylesheet may remove", 'Lire<br class="mobile">la suite'],
    ["a line break after a word withheld", 'Lire <span aria-hidden="true">la</span><br>suite'],
    ["blocks", "<div>Lire</div><div>la suite</div>"],
    ["inline boxes a stylesheet may set apart", '<span class="a">Lire</span><span class="b">la suite</span>'],
  ])("no mismatch over %s", (_name, inside) => {
    expect(charged(link(inside))).toEqual([]);
    expect(verdict(auditOf(link(inside)), "6.1")).toBe("manual");
  });

  it("still fails a name that does not hold the words, and quotes them as they show", () => {
    const [finding] = charged(link("Lire<br>la suite", "Budget 2026"));
    expect(finding?.msg?.params).toMatchObject({ visible: "Lire la suite" });
    expect(verdict(auditOf(link("Lire<br>la suite", "Budget 2026")), "6.1")).toBe("NC");
    expect(verdict(auditOf(link("Lire<br>la suite", "Lire toute la suite")), "6.1")).toBe("NC");
  });

  it("holds for a button and for the label of a field", () => {
    expect(charged(page('<button type="button" aria-label="Ajouter au panier">Ajouter<br>au panier</button>'))).toEqual([]);
    expect(charged(page('<label for="n">Nom<br>de famille</label><input id="n" aria-label="Nom de famille">'))).toEqual([]);
  });
});

describe("3.2: what a conformity says of a text no captured state shows", () => {
  let root: string;
  beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "u11y-hidden-text-"))));
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  /** A page holding a closed dialog: what the capture lacks for the test to be closed on it. */
  const lacks = (dialog: Record<string, string>, text: Record<string, string>, test = "3.2.1") => {
    const css: Record<string, Record<string, string>> = {
      body: { backgroundColor: "rgb(255, 255, 255)" },
      p: { color: "rgb(0, 0, 0)", fontSize: "16px", fontWeight: "400", ...text },
      dialog: { display: "none", ...dialog },
    };
    const capture = wholeCapture("p", page("<dialog><p>Le délai est de deux mois.</p></dialog>"));
    for (const entry of capture.styles!.entries) entry.css = css[entry.tag] ?? {};
    for (const box of capture.boxes!.entries) if (css[box.tag]) Object.assign(box, { w: 0, h: 0 });
    writeSnapshot(root, capture);
    return collectionFor(auditCaptures(root), { standard: "rgaa", test, page: "p" }).missing;
  };

  it("waits for the state that shows it when its contrast fails, or has no measure", () => {
    expect(lacks({}, { color: "rgb(200, 200, 200)" })).toEqual(["styles.json"]);
    expect(lacks({ backgroundImage: "linear-gradient(red, blue)" }, {})).toEqual(["styles.json"]);
  });

  it("may conclude when the hidden text is known to be sufficient, and leaves the other tests alone", () => {
    expect(lacks({}, {})).toEqual([]);
    expect(lacks({}, { color: "rgb(200, 200, 200)" }, "3.3.1")).toEqual([]);
  });
});
