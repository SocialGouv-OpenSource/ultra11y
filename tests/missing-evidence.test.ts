// #285 — THREE CRITERIA CLEARED OVER A DEFECT NOBODY HAD BEEN SHOWN.
//
//   8.6    a title judged alone, when it is the same before and after the query;
//   8.9    an empty paragraph used as a margin, which no harvest carried;
//   12.11  filters shown on hover only, cleared on their tabindex="0" — while 7.3 failed them.
//
// The captured pages of the trap catalogue hold one defect and its counter-example for each
// (tests/rgaa-golden.test.ts). These are the edges around them: what must not be reported, and the
// gate a conformity on 12.11 goes through.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AdjudicationItem, applyAdjudication, buildAdjudicationWorklist, type Evidence } from "../src/adjudicate.js";
import { SUBJECTS } from "../src/adjudicate-subjects.js";
import { parseHtml } from "../src/parse/html.js";
import { parseSource } from "../src/parse/source.js";
import type { CssRuleEntry, JourneyRecord, RenderSignals } from "../src/types.js";
import { refusalText, unsupportedVerdicts } from "../src/verdict-support.js";
import { auditCaptures, wholeCapture, writeSnapshot } from "./complete-capture.js";

/** A captured page. `hidden`: the ids and classes the browser computed `display: none` for. */
function captured(id: string, body: string, signals: RenderSignals & { hidden?: string[]; title?: string } = {}) {
  const { hidden = [], title = "Recherche — Bibliothèque", ...rest } = signals;
  const doc = parseHtml(`<html lang="fr"><head><title>${title}</title></head><body>${body}</body></html>`, `/p/.ultra11y/pages/${id}/dom.html`);
  const styles = new Map(
    doc.elements.map(
      (e, i) => [i, { i, tag: e.tag, css: { display: hidden.some((h) => e.attribs.id === h || e.attribs.class === h) ? "none" : "block" } }] as const,
    ),
  );
  doc.signals = { styles, ...rest };
  return doc;
}
const notes = (subject: string, ...docs: Parameters<(typeof SUBJECTS)[string]>[0]) => SUBJECTS[subject]!(docs).map((h) => h.ev.note ?? "");

describe("8.6: a title is shown with the state of its page", () => {
  const empty = captured("vide", "<h1>Rechercher</h1>", { url: "https://example.test/recherche" });
  const results = captured("resultats", '<h1>Résultats</h1><p>12 documents, page 1 sur 6</p><form role="search"><input name="q" value="jardin"></form>', {
    url: "https://example.test/recherche?q=jardin",
  });

  it("gives the heading, the query, the number of results and the step", () => {
    const [note] = notes("docTitle", results);
    expect(note).toContain('h1="Résultats"');
    expect(note).toContain('query="q=jardin"');
    expect(note).toContain('results/step="12 documents, page 1 sur 6"');
    const steps = captured("etape", '<h1>Inscription</h1><ol><li>Identité</li><li aria-current="step">Adresse</li></ol>');
    expect(notes("docTitle", steps)[0]).toContain('current step="Adresse"');
  });

  it("says when another state of the site has the same title, and keeps both in the brief", () => {
    const both = SUBJECTS.docTitle!([empty, results]);
    expect(both.map((h) => h.ev.note).every((n) => n?.includes("SAME title on 1 other page(s)"))).toBe(true);
    expect(new Set(both.map((h) => h.cls)).size).toBe(2);
  });

  it("raises nothing when the title follows the state, and reads no content that is not displayed", () => {
    const own = captured("resultats", "<h1>Résultats</h1>", { title: "« jardin », 12 documents — Recherche" });
    for (const note of notes("docTitle", empty, own)) expect(note).not.toContain("SAME title");
    const hidden = captured("vide", '<h1>Rechercher</h1><p id="modele">0 résultats</p>', { hidden: ["modele"] });
    expect(notes("docTitle", hidden)[0]).not.toContain("results/step");
  });

  it("does not move with the number of results: the verdict of yesterday still holds", () => {
    const tomorrow = captured("resultats", '<h1>Résultats</h1><p>13 documents, page 1 sur 7</p><form role="search"><input name="q" value="jardin"></form>', {
      url: "https://example.test/recherche?q=jardin",
    });
    expect(SUBJECTS.docTitle!([tomorrow])[0]!.cls).toBe(SUBJECTS.docTitle!([results])[0]!.cls);
  });
});

describe("8.9: an empty paragraph is submitted with its place, never one that waits for its content", () => {
  it.each(["<p>&nbsp;</p>", "<p></p>", '<p class="esp"><br></p>', '<p role="presentation"> </p>'])("shows %s between two blocks", (spacer) => {
    const doc = captured("page", `<div id="filtre">Filtre</div>${spacer}<ol id="resultats"><li>Un</li></ol>`);
    const found = SUBJECTS.emptyBlocks!([doc]);
    expect(found).toHaveLength(1);
    expect(found[0]!.ev).toMatchObject({ line: 1, snippet: expect.stringContaining("<p") });
    expect(found[0]!.ev.note).toContain("between <div#filtre> and <ol#resultats>");
  });

  it.each([
    ["a live region", '<p role="status"></p>'],
    ["the inside of one", '<div aria-live="polite"><p></p></div>'],
    ["the error of a field", '<input aria-describedby="erreur"><p id="erreur"></p>'],
    ["a template", "<template><p></p></template>"],
    ["one that is not displayed", '<p id="modele"></p>'],
    ["one with a picture", '<p><img src="a.png" alt=""></p>'],
  ])("leaves out %s", (_what, html) => {
    expect(notes("emptyBlocks", captured("page", `<div>A</div>${html}<div>B</div>`, { hidden: ["modele"] }))).toEqual([]);
  });

  it("leaves out one the capture saw a script fill, and says when another could be", () => {
    const body = '<div>A</div><p id="total"></p><div>B</div>';
    const i = captured("page", body).elements.findIndex((e) => e.tag === "p");
    const scripts = { v: 1, collected: "cdp", updates: [{ i, tag: "p", selector: "p#total", kinds: ["text"] }] } as unknown as RenderSignals["scripts"];
    expect(notes("emptyBlocks", captured("page", body, { scripts }))).toEqual([]);
    expect(notes("emptyBlocks", captured("page", body))[0]).toContain("It carries id: check that no script fills it");
  });

  it.each([
    ["Page.jsx", "export const P = () => <main><h1>A</h1><p>{message}</p></main>;"],
    ["Page.jsx", "export const P = () => <main><h1>A</h1><p {...props} /></main>;"],
    ["Page.jsx", "export const P = () => <main><h1>A</h1><p dangerouslySetInnerHTML={{ __html: text }} /></main>;"],
    ["Page.vue", '<template><main><h1>A</h1><p v-text="message"></p><p>{{ message }}</p></main></template>'],
  ])("takes the dynamic content of a component for content (%s: %s)", (file, source) => {
    expect(notes("emptyBlocks", parseSource(source, file))).toEqual([]);
  });
});

const rule = (selector: string, decls: Record<string, string>): CssRuleEntry => ({ selector, decls });
const HIDE = rule(".survol .choix", { display: "none" });
const HOVER = rule(".survol:hover .choix", { display: "block" });
const css = (...rules: CssRuleEntry[]) => ({ v: 1, rules, unreadable: 0 });
const CHOICES = '<fieldset class="choix"><label><input type="checkbox" name="type" value="livre" tabindex="0"> Livre</label></fieldset>';
const FILTER = `<div class="survol"><span>Type</span>${CHOICES}</div>`;

describe("12.11: content a stylesheet reveals on hover is shown, whatever the markup says", () => {
  it("names the control, the rule, and that no key reaches it", () => {
    const [note, ...more] = notes("hoverRevealed", captured("page", FILTER, { css: css(HIDE, HOVER), hidden: ["choix"] }));
    expect(more).toEqual([]);
    expect(note).toMatch(/^<input> in <fieldset\.choix>, not displayed at rest/);
    expect(note).toContain("shown by a :hover rule ONLY: .survol:hover .choix");
  });

  it("says when a state of the keyboard shows it too, in its own rule or in the same one", () => {
    for (const rules of [
      [HOVER, rule(".survol:focus-within .choix", { display: "block" })],
      [rule(".survol:hover .choix, .survol:focus-within .choix", { display: "block" })],
    ]) {
      const [note] = notes("hoverRevealed", captured("page", FILTER, { css: css(HIDE, ...rules), hidden: ["choix"] }));
      expect(note).toContain("on a keyboard state by");
      expect(note).not.toContain("ONLY");
    }
  });

  it.each([
    ["the same class elsewhere, behind a button", `<button aria-controls="t">Type</button><div id="t" hidden>${CHOICES}</div>`, css(HIDE, HOVER), ["choix"]],
    ["content displayed at rest", FILTER, css(HOVER), []],
    ["a link restyled on hover", '<nav class="survol"><a class="choix" href="/a">A</a></nav>', css(rule("a.choix:hover", { display: "block" })), ["choix"]],
    ["a child that is not a direct one", FILTER, css(HIDE, rule(".survol:hover > label", { display: "block" })), ["choix"]],
  ])("raises nothing for %s", (_what, body, sheet, hidden) => {
    expect(notes("hoverRevealed", captured("page", body, { css: sheet, hidden }))).toEqual([]);
  });

  it("reads a sibling, and an escaped utility class", () => {
    const sibling = captured("page", '<button class="t">?</button><div class="b"><a href="/aide">Aide</a></div>', {
      css: css(rule(".t:hover + .b", { visibility: "visible" })),
      hidden: ["b"],
    });
    expect(notes("hoverRevealed", sibling)[0]).toMatch(/^<a> in <div\.b>/);
    const utility = captured("page", '<li class="group"><ul class="group-hover:block"><li><a href="/a">A</a></li></ul></li>', {
      css: css(rule(".group:hover .group-hover\\:block", { display: "block" })),
      hidden: ["group-hover:block"],
    });
    expect(notes("hoverRevealed", utility)[0]).toMatch(/^<a> in <ul/);
  });
});

describe("12.11: no conformity without the interaction, and none against 7.3", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "u11y-missing-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  // One element per line: an anchor is a line.
  const page = (body: string) => `<html lang="fr"><head><title>Catalogue</title></head><body><main>\n<h1>Catalogue</h1>\n${body}\n</main></body></html>`;
  const WITH = page(
    `<button type="button" aria-expanded="false" aria-controls="aide">Aide</button>\n<div id="aide">Aide</div>\n<div class="carte" onclick="voir()">Plan</div>\n<div class="survol">Type\n${CHOICES}\n</div>`,
  );
  const WITHOUT = page('<p>Un texte.</p>\n<form action="/q"><label for="q">Mot</label><input id="q" name="q"></form>');
  const STATE = "ouvrir-01-press";
  const JOURNEY: JourneyRecord = {
    name: "ouvrir",
    file: ".ultra11y/journeys/ouvrir.json",
    keyboard: true,
    status: "done",
    steps: [{ n: 1, action: "press", label: "press Tab", status: "done", page: STATE }],
  };

  function write(id: string, dom: string, journey = false) {
    const digest = {
      v: 1,
      entries: parseHtml(dom, "snapshot").elements.map((e, i) => ({ i, tag: e.tag, css: { display: e.attribs.class === "choix" ? "none" : "block" } })),
    };
    const meta = journey
      ? { url: "https://example.test/catalogue", runner: "journey" as const, journey: { name: "ouvrir", step: 1, action: "press", keyboard: true } }
      : {};
    writeSnapshot(root, wholeCapture(id, dom, { styles: digest as never, css: css(HIDE, HOVER) }, meta));
  }
  const atRest = (dom = WITH) => {
    write("catalogue", dom);
    return auditCaptures(root);
  };
  const opened = () => {
    write("catalogue", WITH);
    write(STATE, WITH, true);
    return auditCaptures(root, [JOURNEY]);
  };
  type Audit = ReturnType<typeof atRest>;
  const item = (audit: Audit, id: string) => buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root }).find((i) => i.criteriaId === id)!;
  const on = (it: AdjudicationItem, text: string, capture: string): Evidence => {
    const e = it.evidence.find((x) => x.snippet.includes(text))!;
    return { ...e, file: e.file.replace(/pages\/[^/]+\//, `pages/${capture}/`), tests: it.testIds };
  };
  const clears = (audit: Audit, ...citations: Evidence[]): AdjudicationItem => ({
    ...item(audit, "12.11"),
    verdict: "C",
    justification: "Tab reaches the help and what it opens.",
    citations,
  });
  const fails73 = (audit: Audit, text: string): AdjudicationItem => {
    const it = item(audit, "7.3");
    const at = [...it.evidence, ...item(audit, "12.11").evidence].find((e) => e.snippet.includes(text))!;
    const { file, line, selector, snippet } = at;
    return { ...it, verdict: "NC", findings: [{ file, line, selector, snippet, message: "Reached by the pointer only.", normativeRef: "7.3.1" }] };
  };
  const fold = (audit: Audit, ...items: AdjudicationItem[]) =>
    applyAdjudication(audit, { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: "2026-01-01", items }, { cwd: root });

  it("refuses one that rests on the source of a page at rest, tabindex included", () => {
    const audit = atRest();
    const r = fold(audit, clears(audit, on(item(audit, "12.11"), "<input", "catalogue")));
    expect(r.rejectedCriteria).toEqual(["12.11"]);
    expect(new Set(r.refusals.map((x) => x.cause))).toEqual(new Set(["not-collected", "state-at-rest"]));
    expect(r.refusals.every((x) => x.artefact === "interaction")).toBe(true);
  });

  it("accepts one that cites the state a keyboard journey reached", () => {
    const audit = opened();
    const r = fold(audit, clears(audit, on(item(audit, "12.11"), "<button", STATE)));
    expect(r.issues).toEqual([]);
  });

  it("asks no interaction of a page that has no additional content: the answer is « not applicable »", () => {
    const audit = atRest(WITHOUT);
    const it = item(audit, "12.11");
    expect(it.evidence.map((e) => e.note).join("\n")).not.toContain("not displayed at rest");
    const r = fold(audit, { ...it, verdict: "NA", justification: "Nothing appears on hover, focus or activation.", citations: [it.evidence[0]!] });
    expect(r.issues).toEqual([]);
  });

  it("refuses it when 7.3 fails on the same checkbox, in the same pass", () => {
    const audit = opened();
    const r = fold(audit, fails73(audit, "<input"), clears(audit, on(item(audit, "12.11"), "<button", STATE)));
    expect(r.rejectedCriteria).toEqual(["12.11"]);
    expect(r.refusals.map((x) => x.cause)).toEqual(["contradicted"]);
    expect(refusalText(r.refusals[0]!, "en")).toMatch(/12\.11\.1.*another criterion is non-conforming on this very element \(7\.3, /);
    expect(refusalText(r.refusals[0]!, "fr")).toContain("un autre critère est non conforme sur ce même élément");
  });

  it("refuses it when 7.3 already failed there, and tells a recorded pair that disagrees", () => {
    const audit = opened();
    const button = on(item(audit, "12.11"), "<button", STATE);
    const checkbox = on(item(audit, "12.11"), "<input", "catalogue");
    const claim = clears(audit, button, checkbox);
    const failed = fold(audit, fails73(audit, "<input")).audit;
    expect(fold(failed, claim).refusals.map((x) => x.cause)).toEqual(["contradicted"]);

    const cleared = fold(opened(), claim);
    expect(cleared.issues).toEqual([]);
    const both = fold(cleared.audit, fails73(audit, "<input")).audit;
    expect(
      unsupportedVerdicts(both, "rgaa", root)
        .get("12.11")
        ?.map((x) => x.cause),
    ).toEqual(["contradicted"]);
  });

  it("lets the two differ on two facts: another element in 7.3, and a stylesheet that 7.3 does not judge", () => {
    const audit = opened();
    const claim = clears(audit, on(item(audit, "12.11"), "<button", STATE));
    expect(fold(audit, fails73(audit, "onclick"), claim).issues).toEqual([]);
    const at = item(audit, "12.11").evidence.find((e) => e.snippet.includes("<input"))!;
    const it73 = item(audit, "7.3");
    const r = fold(
      audit,
      {
        ...it73,
        verdict: "C",
        justification: "The only listener opens nothing.",
        citations: it73.evidence.slice(0, 1).map((e) => ({ ...e, tests: it73.testIds })),
      },
      {
        ...item(audit, "12.11"),
        verdict: "NC",
        findings: [{ file: at.file, line: at.line, selector: at.selector, snippet: at.snippet, message: "On hover only.", normativeRef: "12.11.1" }],
      },
    );
    expect(r.issues).toEqual([]);
  });
});
