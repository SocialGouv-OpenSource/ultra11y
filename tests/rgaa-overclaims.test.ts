// DECISIVE RULES THAT CLAIMED MORE THAN THE RGAA TEST THEY DECIDE (issue #65).
//
// A `decisive-nc` rule makes its criterion non-conforming with no adjudicator in the loop, so
// every one of them has to fail ONLY what the cited test fails. Each case below is markup the
// official test accepts, on which a decisive rule fired anyway — and, beside it, the failing
// twin that must keep firing, so the fix narrows the rule rather than blinding it.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { runAudit } from "../src/audit.js";
import { derivePackResults } from "../src/standards/index.js";
import { testRecord } from "../src/test-record.js";

const root = mkdtempSync(join(tmpdir(), "u11y-overclaim-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let n = 0;
function audit(source: string, ext = "html") {
  const f = join(root, `p${n++}.${ext}`);
  writeFileSync(f, source);
  return runAudit({ inputs: [f] });
}
const page = (body: string, head = "") =>
  `<!doctype html><html lang="fr"><head><title>Page de test</title>${head}</head><body><main><h1>Titre</h1>${body}</main></body></html>`;
const rules = (a: ReturnType<typeof runAudit>) => [...a.findings, ...(a.packFindings ?? [])].map((f) => f.ruleId);
const rgaa = (a: ReturnType<typeof runAudit>, id: string) => derivePackResults(a, "rgaa").find((r) => r.id === id)!;

describe("decisive RGAA rules fail only what their test fails", () => {
  it("6.2.1 — an <svg role=img aria-label> inside a link is its intitulé", () => {
    const ok = audit(page('<p><a href="/aide"><svg role="img" aria-label="Aide en ligne" width="16" height="16"><circle cx="8" cy="8" r="7"/></svg></a></p>'));
    expect(rules(ok)).not.toContain("link-empty-name");
    expect(rgaa(ok, "6.2").status).not.toBe("NC");
    const empty = audit(page('<p><a href="/aide"><svg aria-hidden="true" width="16" height="16"><circle cx="8" cy="8" r="7"/></svg></a></p>'));
    expect(rgaa(empty, "6.2").status).toBe("NC");
  });

  it("11.13.1 — a value out of the list fails a field that says it asks for the user's own data, and only there", () => {
    const field = (label: string, value: string, more = 'type="email" name="email"') =>
      rgaa(
        audit(
          page(`<form action="/envoi"><p><label for="c">${label}</label> <input id="c" ${more} autocomplete="${value}"></p><button>Envoyer</button></form>`),
        ),
        "11.13",
      );
    for (const label of ["Votre adresse électronique", "Votre e-mail (obligatoire) :", "Mon courriel *", "Your email address"]) {
      const { status, findings } = field(label, "courriel");
      expect([label, status, findings.map((f) => f.ruleId)]).toEqual([label, "NC", ["autocomplete-token-invalid"]]);
    }
    expect(field("Votre date de naissance", "naissance", 'type="text" name="d"').status).toBe("NC");
    // Neither the type nor the name of a field says whose data it asks for: the judge does.
    for (const label of ["Adresse électronique", "Adresse électronique de votre proche", "Votre message", "Votre recherche"])
      expect(field(label, "courriel").status, label).toBe("manual");
    // A value with a word of the list, however badly put, « on », « off » and the valid ones are the judge's.
    for (const value of ["off", "on", "email", "section-a shipping email", "home email", "work name", "mobile", "email email", "section-"])
      expect(field("Votre adresse électronique", value).status, value).toBe("manual");
    expect(field("Votre adresse électronique", "courriel", 'type="email" readonly').status).toBe("manual");
  });

  it("10.1.2 — `color` on <link rel=mask-icon> is document metadata, not presentation", () => {
    const ok = audit(page("<p>Texte</p>", '<link rel="mask-icon" href="/m.svg" color="#000091">'));
    expect(rules(ok)).not.toContain("presentational-attribute");
    expect(rgaa(audit(page('<p align="center">Texte</p>')), "10.1").status).toBe("NC");
  });

  it("11.5.1 — one checkbox per table row is labelled by its row, not an ungrouped question", () => {
    const rows = audit(
      page(
        '<form><table><caption>Messages</caption><tr><th scope="col">Choix</th><th scope="col">Sujet</th></tr>' +
          '<tr><td><input type="checkbox" name="ids[]" id="c1"><label for="c1">Sélectionner « Facture »</label></td><td>Facture</td></tr>' +
          '<tr><td><input type="checkbox" name="ids[]" id="c2"><label for="c2">Sélectionner « Relance »</label></td><td>Relance</td></tr></table></form>',
      ),
    );
    expect(rules(rows)).not.toContain("radio-checkbox-group-ungrouped");
    const radios = audit(
      page(
        '<form>Civilité <input type="radio" name="civ" id="a"><label for="a">Madame</label><input type="radio" name="civ" id="b"><label for="b">Monsieur</label></form>',
      ),
    );
    expect(rgaa(radios, "11.5").status).toBe("NC");
  });

  it("11.6.1 — a fieldset around a single field is not a grouping of fields", () => {
    const lone = audit(page('<form><fieldset><label for="n">Nom</label><input id="n" type="text"></fieldset></form>'));
    expect(rules(lone)).not.toContain("fieldset-legend-missing");
    const group = audit(
      page(
        '<form><fieldset><input type="checkbox" id="a" name="x"><label for="a">A</label><input type="checkbox" id="b" name="x"><label for="b">B</label></fieldset></form>',
      ),
    );
    expect(rgaa(group, "11.6").status).toBe("NC");
  });

  it("7.4.1 — a submit button, a list updated while typing and a field that reloads the page are never NC from the source", () => {
    const field = '<label for="q">Mot</label><input id="q" type="search" oninput="filter(this.value)">';
    for (const body of [
      `<form role="search" action="/r">${field}<button type="submit">Rechercher</button></form>`,
      `<form>${field}</form><ul><li>Atlas</li></ul>`,
    ]) {
      const a = audit(page(body));
      expect(rules(a)).not.toContain("on-input-context-change");
      expect(rgaa(a, "7.4").status).toBe("manual");
    }
    // The warning 7.4.1 accepts may be anywhere on the page: to judge, with the fact in hand.
    const reloads = audit(page('<form><label for="t">Type</label><select id="t" onchange="this.form.submit()"><option>Films</option></select></form>'));
    expect(rules(reloads)).toContain("on-input-context-change");
    expect(rgaa(reloads, "7.4").status).toBe("manual");
  });

  it("label-in-name on a LINK is test 6.1.5, never a script criterion (7.1)", () => {
    const link = audit(page('<p><a href="/" aria-label="Aller vers la page principale">Accueil</a></p>'));
    expect(rules(link)).toContain("link-label-in-name-mismatch");
    expect(rules(link)).not.toContain("label-in-name-mismatch");
    expect(rgaa(link, "6.1").status).toBe("NC");
    expect(rgaa(link, "7.1").status).not.toBe("NC");
    const widget = audit(page('<button type="button" onclick="t()" aria-label="Basculer">Menu</button>'));
    expect(rgaa(widget, "7.1").status).toBe("NC");
  });

  it("8.3.1 — on HTML5, xml:lang alone is no default language (methodology: lang on <html>)", () => {
    const xml = audit('<!doctype html><html xml:lang="fr"><head><title>T</title></head><body><main><h1>T</h1><p>Bonjour</p></main></body></html>');
    expect(rgaa(xml, "8.3").status).toBe("NC");
    const xhtml11 = audit(
      '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd"><html xml:lang="fr"><head><title>T</title></head><body><p>Bonjour</p></body></html>',
    );
    expect(rgaa(xhtml11, "8.3").status).not.toBe("NC");
  });

  // Glossary, « Langue par défaut »: « XHTML 1.1 : attribut xml:lang obligatoire, attribut lang non supporté ».
  it("8.3.1 — on XHTML 1.1, lang alone is no default language, on <html> nor on the texts", () => {
    const doc = (root: string, body: string, name = "XHTML 1.1", file = "xhtml11") =>
      audit(
        `<!DOCTYPE html PUBLIC "-//W3C//DTD ${name}//EN" "http://www.w3.org/TR/${file}/DTD/${file}.dtd"><html xmlns="http://www.w3.org/1999/xhtml" ${root}><head><title>T</title></head><body>${body}</body></html>`,
      );
    const of = (...a: Parameters<typeof doc>) => rgaa(doc(...a), "8.3").status;
    expect(of('lang="fr"', "<p>Bonjour</p>")).toBe("NC");
    expect(of('xml:lang="fr"', "<p>Bonjour</p>")).toBe("C");
    expect(of('lang="fr" xml:lang="fr"', "<p>Bonjour</p>")).toBe("C");
    expect(of("", '<p lang="fr">Bonjour</p>')).toBe("NC");
    expect(of("", '<p xml:lang="fr">Bonjour</p>')).toBe("manual"); // as `lang` on the texts of an HTML page
    // The code is still there to be read, as an xml:lang is on an HTML page.
    expect(rgaa(doc('lang="fr"', "<p>Bonjour</p>"), "8.4").status).toBe("manual");
  });

  // Methodology of 8.3.1: « Soit au moyen des attributs lang et xml:lang sur la balise html si le code est
  // du XHTML 1.0 », where the test itself says « attribut lang et/ou xml:lang ».
  it("8.3.1 — on XHTML 1.0, both attributes are a default language, one alone is to assess, none is a failure", () => {
    const of = (root: string, body = "<p>Bonjour</p>") =>
      rgaa(
        audit(
          `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd"><html ${root}><head><title>T</title></head><body>${body}</body></html>`,
        ),
        "8.3",
      ).status;
    expect(of('lang="fr" xml:lang="fr"')).toBe("C");
    expect(of('lang="fr"')).toBe("manual");
    expect(of('xml:lang="fr"')).toBe("manual");
    expect(of("")).toBe("NC");
    expect(of("", '<p xml:lang="fr">Bonjour</p><p lang="fr">Bonjour</p>')).toBe("manual");
  });

  it("8.2.1 — an id reused across the arms of one v-if/v-else renders once", () => {
    const vue = audit('<template><main><p v-if="ok" id="msg">Oui</p><p v-else id="msg">Non</p></main></template>', "vue");
    expect(rules(vue)).not.toContain("duplicate-id");
    const both = audit('<template><main><p id="msg">Oui</p><p id="msg">Non</p></main></template>', "vue");
    expect(rules(both)).toContain("duplicate-id");
  });

  const cellsOf = (a: ReturnType<typeof runAudit>, id: string) => testRecord(a, "rgaa").cells.filter((c) => c.criterion === id);
  const failing = (a: ReturnType<typeof runAudit>, id: string) =>
    cellsOf(a, id)
      .filter((c) => c.occurrences.length)
      .map((c) => c.test);

  it("9.3 — a malformed list fails the test of its own kind, and never the one of description lists", () => {
    const charged = (body: string) => failing(audit(page(body)), "9.3");
    expect(charged("<ul><div>Pas un item</div></ul>")).toEqual(["9.3.1"]);
    expect(charged("<ol><div>Pas un item</div></ol>")).toEqual(["9.3.2"]);
    expect(charged("<ul><div>Non</div></ul><ol><div>Non</div></ol>")).toEqual(["9.3.1", "9.3.2"]);
    const orphan = audit(page("<section><li>Orphelin</li></section>")); // of an order nobody knows
    expect(rgaa(orphan, "9.3").status).toBe("NC");
    expect(failing(orphan, "9.3")).toEqual([]);
    const said = cellsOf(orphan, "9.3").filter((c) => c.reasons.some((r) => r.code === "nc-unplaced"));
    expect(said.map((c) => c.test)).toEqual(["9.3.1", "9.3.2"]);
    const aria = audit(page('<ul role="list"><div role="listitem">Un</div><div role="listitem">Deux</div></ul>'));
    expect(rgaa(aria, "9.3").status).toBe("manual");
  });

  /** What fails once the browser has reported this on a page with nothing wrong. */
  const reported = (id: string, sc: string, finding: object) => {
    const a = audit(page("<p>Texte</p>"));
    const found = { file: "p.html", line: 1, col: 1, selectorHint: "main > *", message: "m", remediation: "", severity: "majeur", criteriaId: sc, ...finding };
    const result = a.criteria.find((c) => c.id === sc)!;
    a.findings.push(found as never);
    result.findings.push(found as never);
    result.status = "NC";
    return [rgaa(a, id).status, failing(a, id)];
  };

  it("3.2 — a measured contrast fails the test of its size, and no test when the size is not known", () => {
    const measured = (size: object) =>
      reported("3.2", "1.4.3", { ruleId: "rendered-contrast", snippet: "<p>Texte</p>", contrast: { subject: "text", ...size } });
    expect(measured({ fontSize: 16, fontWeight: 400 })).toEqual(["NC", ["3.2.1"]]);
    expect(measured({})).toEqual(["NC", []]);
  });

  it("9.3 — the list axe-core reports fails the test of its own kind too", () => {
    const charged = (snippet: string, ruleId: string) => reported("9.3", "1.3.1", { ruleId, snippet });
    expect(charged("<ul><div>A</div><li>B</li></ul>", "axe:list")).toEqual(["NC", ["9.3.1"]]);
    expect(charged('<OL class="a"><div>A</div></OL>', "axe:list")).toEqual(["NC", ["9.3.2"]]);
    expect(charged("<dl><p>A</p></dl>", "axe:definition-list")).toEqual(["NC", ["9.3.3"]]);
    expect(charged("<li>B</li>", "axe:listitem")).toEqual(["NC", []]);
  });

  it("5.7 — a header with an invalid scope fails the test of its reach, whole row or column, or part of it", () => {
    const charged = (rows: string) => {
      const a = audit(page(`<table><caption>Prix</caption>${rows}</table>`));
      return [rgaa(a, "5.7").status, failing(a, "5.7")];
    };
    const bread = "<tr><td>Pain</td><td>1 €</td></tr>";
    const whole = ["NC", ["5.7.2"]];
    const part = ["NC", ["5.7.3"]];
    const unplaced = ["NC", []];
    expect(charged(`<tr><th scope="column">Article</th><th scope="col">Prix</th></tr>${bread}`)).toEqual(whole);
    expect(charged(`<thead><tr><td></td><th scope="colonne">Prix</th></tr></thead><tbody><tr><th scope="row">Pain</th><td>1 €</td></tr></tbody>`)).toEqual(
      whole,
    );
    expect(charged(`<tr><th scope="ligne">Pain</th><td>1 €</td><td>2 €</td></tr>`)).toEqual(whole);
    const again = `<tr><th scope="column">Boisson</th><th scope="col">Prix</th></tr><tr><td>Eau</td><td>2 €</td></tr>`;
    expect(charged(`<tr><th scope="col">Article</th><th scope="col">Prix</th></tr>${bread}${again}`)).toEqual(part);
    expect(charged(`<tr><th scope="ligne">Pain</th><td>1 €</td><th scope="row">Eau</th><td>2 €</td></tr>`)).toEqual(part);
    expect(charged(`<tr><th scope="column" colspan="2">Article et prix</th></tr>${bread}`)).toEqual(unplaced);
    expect(charged(`<tr><td>1</td><th scope="ligne">Pain</th><td>1 €</td></tr>`)).toEqual(unplaced);
  });

  it("9.3 — a kebab-case wrapper in a list renders its <li>s into it", () => {
    const vue = audit('<template><ul><transition-group name="f"><li v-for="x in xs" :key="x">{{ x }}</li></transition-group></ul></template>', "vue");
    expect(rules(vue)).not.toContain("list-structure");
    expect(rules(audit(page("<ul><div>Pas un item</div></ul>")))).toContain("list-structure");
  });
});
