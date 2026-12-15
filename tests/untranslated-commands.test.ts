// A COMMAND NOBODY TRANSLATED IS NOT A PASSAGE TO MARK (#251).
//
// « Start animation » in the aria-label of a button, on a French page: `lang="en"` would make it
// better pronounced and no better understood. The judge used to see neither the name nor the
// command, and nothing said that the fix is a translation. A real foreign passage with no `lang`
// stays an 8.7.1 non-conformity, and no list of words settles either case.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { loadReference, REFERENCE_DIR } from "../scripts/reference-corpus.mjs";
import { scopeDir } from "../scripts/trap-catalogue.mjs";
import { type AdjudicationItem, applyAdjudication, buildAdjudicationWorklist, formatAdjudication } from "../src/adjudicate.js";
import { harvestSubjects, subjectsForPackCriterion } from "../src/adjudicate-subjects.js";
import { packRulingNotes } from "../src/adjudication-rulings.js";
import { runAudit } from "../src/audit.js";
import { type Doc, parseHtml } from "../src/parse/html.js";
import { parseSource } from "../src/parse/source.js";
import { attachSignals } from "../src/snapshot.js";
import { derivePackResults, loadPack } from "../src/standards/index.js";

const html = (body: string, lang = "fr") => `<!doctype html><html lang="${lang}"><head><title>Accueil</title></head><body><main>${body}</main></body></html>`;
const page = (body: string, lang?: string) => parseHtml(html(body, lang), "p.html");
const notes = (id: string, doc: Doc) =>
  harvestSubjects(subjectsForPackCriterion("rgaa", id, loadPack("rgaa").criteria.find((c) => c.id === id)!.wcag), [doc]).map((x) => x.ev.note ?? "");
const named = (doc: Doc) => notes("8.7", doc).filter((n) => /^(command|link) </.test(n));
const passages = (doc: Doc) => notes("8.7", doc).filter((n) => n.startsWith("candidate"));

// The scenario of the ticket: an untranslated command, a marked quotation, an unmarked one, a
// proper noun and a technical term.
const POSITIVE = `<button type="button" aria-label="Start animation">▶</button>
<blockquote id="marked" lang="en">The staff is always here for you.</blockquote>
<blockquote id="unmarked">This is the best library of the county.</blockquote>
<p>La bibliothèque Virginia Woolf publie son API en JSON.</p>`;
// The same page with nothing to correct.
const NEGATIVE = `<button type="button" aria-label="Lancer l'animation">▶</button>
<button type="button" aria-expanded="false">Menu</button>
<blockquote lang="en">The staff is always here for you.</blockquote>
<p>La bibliothèque Virginia Woolf publie son API en JSON. Rendez-vous ce week-end.</p>
<p>Lancez <code>wait for the server</code>.</p>`;

describe("the evidence of 8.7 holds the commands with the name they expose", () => {
  it("gives the role, the accessible name, the visible text and the effective language, whatever the words", () => {
    expect(named(page(POSITIVE))).toEqual(['command <button> accessible-name="Start animation" visible-text="▶"; effective language "fr" (from <html>)']);
    const roles = page(
      `<details><summary>Toggle details</summary>x</details><div role="button" lang="es"><span lang="en">Open</span></div><input type="submit" value="Send"><button aria-labelledby="t"></button><span id="t">Play video</span>`,
    );
    expect(named(roles)).toEqual([
      'command <summary> accessible-name="Toggle details" visible-text="Toggle details"; effective language "fr" (from <html>)',
      'command <div> role="button" accessible-name="Open" visible-text="Open"; effective language "es" (from <div>), contains lang="en"',
      'command <input> accessible-name="Send" visible-text="Send"; effective language "fr" (from <html>)',
      'command <button> accessible-name="Play video" visible-text=""; effective language "fr" (from <html>)',
    ]);
  });

  it("flags the names it recognises as English, as a lead whose fix is a translation", () => {
    const [flagged] = named(page(`<button>Sign in</button>`));
    expect(flagged).toMatch(/a lead, not an NC: .* has to be TRANSLATED, a lang would not fix it/);
    expect(named(page(`<button lang="en">Sign in</button><button><span lang="en">Sign in</span></button>`)).join()).not.toMatch(/TRANSLATED/);
    expect(named(page(`<button>Sign in</button>`, "en")).join()).not.toMatch(/TRANSLATED/);
  });

  it("the text of a command is listed once, as a command, never as a passage to mark", () => {
    expect(passages(page(`<button><span>Read more</span></button><button>Show more</button>`))).toEqual([]);
  });

  it("a link is listed only when a name it does not show reads as English", () => {
    const doc = page(
      `<a href="/a" aria-label="Read more about us">›</a><a href="/b">Contact</a><a href="/c" aria-label="Contact, nouvelle fenêtre">Contact</a>`,
    );
    expect(named(doc)).toHaveLength(1);
    expect(named(doc)[0]).toMatch(/^link <a> accessible-name="Read more about us"/);
  });

  it("says nothing of a name that has no word, that the browser gives, or that the source cannot know", () => {
    expect(named(page(`<button>›</button><button>1</button><input type="submit"><button></button>`))).toEqual([]);
    const jsx = parseSource(
      `export const C = ({ t }) => <div><button aria-label={t("next")}>{/* Next slide */}</button><button>{"Start animation"}</button></div>;`,
      "C.tsx",
    );
    expect(named(jsx)).toEqual(['command <button> accessible-name="Start animation" visible-text="Start animation"; no effective language in this file']);
  });
});

describe("a real defect of language marking stays visible, and only that", () => {
  it("the unmarked quotation is a candidate, with the language it is read in; the marked one is not", () => {
    const found = passages(page(POSITIVE));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/NOT marked with lang: "This is the best library of the county\."/);
    expect(found[0]).toMatch(/effective language "fr" \(from <html>\)/);
  });

  it("a lang that repeats the page's language, or an empty one, marks nothing", () => {
    expect(passages(page(`<section lang="fr-FR"><p>This is the best library.</p></section>`))[0]).toMatch(/effective language "fr-FR" \(from <section>\)/);
    expect(passages(page(`<div lang="en"><p lang="">This is the best library.</p></div>`))).toHaveLength(1);
  });

  it("a passage in another language than the page keeps its code in the evidence of 8.8", () => {
    expect(notes("8.8", page(`<p lang="es">This is the best library.</p><p xml:lang="en">Welcome</p>`))).toEqual(
      expect.arrayContaining(['lang="es" text="This is the best library."', 'lang="en" text="Welcome"']),
    );
  });

  it("the conforming page gives no candidate, no flag and no automatic verdict", () => {
    const doc = page(NEGATIVE);
    expect(passages(doc)).toEqual([]);
    expect(named(doc).join()).not.toMatch(/TRANSLATED/);
    // English text of a page in English is in its own language.
    expect(passages(page(`<p>This is the best library of the county.</p>`, "en"))).toEqual([]);
  });

  it("neither page gets a verdict from the engine: the language of a text is the judge's to identify", () => {
    for (const body of [POSITIVE, NEGATIVE]) {
      const file = join(mkdtempSync(join(tmpdir(), "u11y-lang-")), "page.html");
      writeFileSync(file, html(body));
      const got = derivePackResults(runAudit({ inputs: [file] }), "rgaa").find((r) => r.id === "8.7")!;
      expect(got.status).toBe("manual");
    }
  });
});

describe("on the captures of the frozen reference", () => {
  const reference = loadReference(REFERENCE_DIR);
  const load = (scope: string) => {
    const file = join(scopeDir(reference, scope), "dom.html");
    const doc = parseHtml(readFileSync(file, "utf8"), file);
    attachSignals(doc);
    return doc;
  };
  it("« Next slide » reaches the judge as a command, beside the unmarked quotation", () => {
    expect(named(load("b/accueil")).some((n) => n.startsWith('command <button> accessible-name="Next slide" visible-text="›"'))).toBe(true);
    expect(passages(load("b/accueil")).length).toBeGreaterThan(0);
  });
  it("its translated twin carries neither", () => {
    expect(passages(load("a/accueil"))).toEqual([]);
    expect(named(load("a/accueil")).join()).not.toMatch(/Next slide|TRANSLATED/);
  });
});

describe("what the judge is told, and can record", () => {
  it("translate the interface, mark the intentional passage, and let neither excuse the other", () => {
    const [, interfaceLabel, passage] = packRulingNotes("rgaa", "8.7", "en");
    expect(interfaceLabel).toMatch(/the fix is to TRANSLATE it, not to add `lang`/);
    expect(interfaceLabel).toMatch(/only the accessible name of a command is at stake, that alone establishes no 8\.7 NC/);
    expect(interfaceLabel).toMatch(/A VISIBLE label is a text of the page: 8\.7\.1 applies/);
    expect(passage).toMatch(/only advised for a passage INTENTIONALLY foreign/);
    expect(passage).toMatch(/8\.7\.1 NC, which a translation recommended elsewhere on the page does not cancel/);
    expect(packRulingNotes("rgaa", "8.8", "en").join()).toMatch(/only judges the codes that are PRESENT/);
  });

  it("a translation advice anchored on the command is accepted, and changes no status", () => {
    const file = join(mkdtempSync(join(tmpdir(), "u11y-lang-")), "page.html");
    writeFileSync(file, html(`<button type="button" aria-label="Start animation">▶</button><p>Bienvenue à la bibliothèque.</p>`));
    const audit = runAudit({ inputs: [file] });
    const items = buildAdjudicationWorklist(audit, { standard: "rgaa" });
    const item = items.find((i) => i.criteriaId === "8.7")!;
    expect(formatAdjudication([item], "fr", "rgaa", { preamble: false })).toMatch(/accessible-name="Start animation"/);
    const ev = item.evidence.find((e) => /Start animation/.test(e.note ?? ""))!;
    const message = "Traduire le nom « Start animation » : « Lancer l'animation ».";
    const ruled = items.map((i) =>
      i === item
        ? {
            ...i,
            verdict: "C" as const,
            justification: "Aucun texte de la page n'est dans une autre langue ; le nom de la commande est à traduire.",
            citations: [ev],
            recommendations: [{ file: ev.file, line: ev.line, selector: ev.selector, snippet: ev.snippet, message }],
          }
        : { ...i, verdict: "manual" as const, reason: "undecidable" },
    ) as AdjudicationItem[];
    const r = applyAdjudication(audit, { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: "2026-12-15", items: ruled });
    expect(r.ok, r.issues.join(" | ")).toBe(true);
    expect(derivePackResults(r.audit, "rgaa").find((c) => c.id === "8.7")!.status).toBe("C");
    expect(JSON.stringify(r)).toContain(message);
  });
});
