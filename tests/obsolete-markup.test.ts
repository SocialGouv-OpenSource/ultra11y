// RGAA 8.2.1 AND THE MARKUP HTML NO LONGER HAS.
//
// « Les balises, attributs et valeurs d'attributs respectent les règles d'écriture » of the DECLARED
// document type. <font> breaks them under <!DOCTYPE html> and is valid under XHTML 1.0 Transitional,
// so each case below is held to the document type it was written for, and each one that fails has
// beside it the markup that looks like it and is valid. 10.1 asks another question of the same tag.
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { PAGES_DIR, SNAPSHOT_VERSION, writeSnapshot } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/index.js";

const root = mkdtempSync(join(tmpdir(), "u11y-obsolete-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const RULE = "obsolete-markup";
const HTML5 = "<!DOCTYPE html>";
let n = 0;
const html = (body: string, head = "") =>
  `<html lang="fr"><head><title>Page de test</title>${head}</head><body><main><h1>Titre</h1>${body}</main></body></html>`;
function source(text: string, ext = "html") {
  const file = join(root, `p${n++}.${ext}`);
  writeFileSync(file, text);
  return runAudit({ inputs: [file] });
}
function captured(dom: string, doctype?: string) {
  const cwd = join(root, `c${n++}`);
  writeSnapshot(cwd, { meta: { v: SNAPSHOT_VERSION, id: "p", name: "p", url: "https://example.test/p", ...(doctype === undefined ? {} : { doctype }) }, dom });
  return runAudit({ inputs: [join(cwd, PAGES_DIR)] });
}
type Audit = ReturnType<typeof runAudit>;
const rgaa = (audit: Audit, id: string) => derivePackResults(audit, "rgaa").find((r) => r.id === id)!;
/** What 8.2 says: its status, the obsolete markup proven, and the one only handed to the judge. */
const said = (audit: Audit) => {
  const { status, findings, candidateFindings = [] } = rgaa(audit, "8.2");
  const own = (list: typeof findings) => list.filter((f) => f.ruleId === RULE).map((f) => f.selectorHint);
  return { status, proven: own(findings), candidates: own(candidateFindings) };
};
const NOTHING = { status: "manual", proven: [], candidates: [] };
const page = (body: string, head?: string) => said(source(HTML5 + html(body, head)));

describe("8.2.1 fails the markup the HTML standard lists as non-conforming, under an HTML doctype", () => {
  it.each([
    ["a presentational tag", "<font>x</font>", ["font"]],
    ["a tag replaced by another", "<p><acronym>RGAA</acronym></p>", ["acronym"]],
    ["a presentational attribute", '<p align="center">x</p>', ["p"]],
    ["an attribute with no value", "<hr noshade>", ["hr"]],
    ["the numbering of a list that has no number", '<ul type="square"><li>x</li></ul>', ["ul"]],
    ["the name of an image", '<img name="logo" src="l.png" alt="Logo">', ["img"]],
    ["the frame of an iframe", '<iframe src="/x" title="Carte" frameborder="0"></iframe>', ["iframe"]],
    ["the dimensions of a cell", '<table><tr><th scope="col" width="20">x</th></tr></table>', ["th"]],
    ["an obsolete tag with an obsolete attribute, once", '<center align="left">x</center>', ["center"]],
    ["two obsolete attributes of one element, once", '<table><tr><td align="left" bgcolor="#fff">x</td></tr></table>', ["td"]],
  ])("%s", (_, body, proven) => {
    expect(page(body)).toEqual({ status: "NC", proven, candidates: [] });
  });

  it("reads the doctype of the page in its capture, about:legacy-compat included", () => {
    for (const doctype of [HTML5, "<!doctype HTML>", '<!DOCTYPE html "about:legacy-compat">', '<!DOCTYPE html SYSTEM "about:legacy-compat">'])
      expect(said(captured(html("<center>x</center>"), doctype)), doctype).toEqual({ status: "NC", proven: ["center"], candidates: [] });
    expect(said(source(`<!DOCTYPE html SYSTEM 'about:legacy-compat'>${html("<center>x</center>")}`)).status).toBe("NC");
  });

  it("names the test, and what to write instead", () => {
    const f = rgaa(source(HTML5 + html('<p align="center">x</p>')), "8.2").findings.find((x) => x.ruleId === RULE)!;
    expect(f.message).toContain("align");
    expect(f.message).toContain("8.2.1");
    expect(f.remediation).toContain("align");
  });

  it("is a recommendation in WCAG, which dropped its parsing criterion", () => {
    const audit = source(HTML5 + html("<center>x</center>"));
    expect(audit.findings.filter((f) => f.ruleId === RULE).map((f) => [f.criteriaId, f.advisory])).toEqual([["4.1.2", true]]);
    expect(audit.criteria.find((c) => c.id === "4.1.2")!.status).not.toBe("NC");
  });
});

describe("what another document type accepts is not decided", () => {
  it.each([
    ["XHTML 1.0 Transitional", '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">'],
    ["HTML 4.01", '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">'],
  ])("%s", (_, doctype) => {
    const body = '<center>x</center><p align="center">y</p>';
    expect(said(source(doctype + html(body)))).toEqual(NOTHING);
    expect(said(captured(html(body), doctype))).toEqual(NOTHING);
  });

  it("a page that declares none leaves the question to the judge, a doctype out of its place included", () => {
    const open = { status: "manual", proven: [], candidates: ["center"] };
    expect(said(source(html("<center>x</center>")))).toEqual(open);
    expect(said(captured(html("<center>x</center>"), ""))).toEqual(open);
    expect(said(source(`<!-- ${HTML5} -->${html("<center>x</center>")}`))).toEqual(open);
    expect(said(source(html(`<center>x</center>${HTML5}`)))).toEqual(open);
  });
});

describe("what the HTML standard accepts is not failed", () => {
  it.each([
    ["tags 10.1 forbids and HTML keeps", "<p><s>x</s> <u>y</u> <small>z</small> <b>b</b> <i>i</i></p>"],
    ["the size of a field", '<label for="a">A</label><input id="a" size="10">'],
    ["the name, type and value of what has them", '<form name="f"><button type="button" name="b">x</button></form><ol type="a"><li value="3">x</li></ol>'],
    ["the dimensions of a medium", '<img src="a.png" alt="A" width="10" height="10"><video width="10" height="10"></video>'],
    ["the former anchor, which the standard only advises against", '<p><a name="haut">x</a></p>'],
    [
      "the former border of an image or a table, in the forms the checker accepts",
      '<img src="a.png" alt="A" border="0"><table border="1"><tr><th scope="col">x</th></tr></table>',
    ],
    ["the former type of a script or a style", '<script type="text/javascript" language="JavaScript"></script><style type="text/css"></style>'],
    ["the abbreviation and the scope of a header", '<table><tr><th scope="col" abbr="N">Nom</th></tr></table>'],
    [
      "SVG, whose attributes and tags are its own",
      '<svg role="img" aria-label="x" width="9" height="9"><font><glyph/></font><text align="x" color="red">x</text></svg>',
    ],
    ["MathML", '<math><mtable align="top" width="10"><mtr><mtd>1</mtd></mtr></mtable></math>'],
    ["a custom element", '<my-table align="center" cellpadding="2">x</my-table>'],
    ["what an inert template holds", "<template><center>x</center></template>"],
    ["a template written in a script", '<script type="text/x-handlebars"><center align="left">{{x}}</center></script>'],
    ["an attribute whose value only looks like one", '<p data-align="center" title="align">x</p>'],
  ])("%s", (_, body) => {
    expect(page(body)).toEqual(NOTHING);
  });

  it("but the border of a table drawn by its attribute, and the one of an image, are not HTML", () => {
    expect(page('<table border="3"><tr><th scope="col">x</th></tr></table>').proven).toEqual(["table"]);
    expect(page('<img src="a.png" alt="A" border="2">').proven).toEqual(["img"]);
  });
});

describe("a source that does not say the document type of the page is handed to the judge", () => {
  it.each([
    ["a React component", "jsx", 'export const A = () => <div><font>x</font><p align="center">y</p></div>;'],
    ["a Vue component", "vue", '<template><div><font>x</font><p align="center">y</p></div></template>'],
    ["a Svelte component", "svelte", '<div><font>x</font><p align="center">y</p></div>'],
    ["a fragment", "html", '<div><font>x</font><p align="center">y</p></div>'],
  ])("%s", (_, ext, text) => {
    const audit = source(text, ext);
    expect(said(audit)).toEqual({ status: "manual", proven: [], candidates: ["font", "p"] });
    const item = buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((i) => i.criteriaId === "8.2")!;
    expect(item.evidence.map((e) => e.snippet ?? "").join("\n")).toContain("<font>");
  });

  it("a component that names a tag or an attribute of its own is not HTML", () => {
    expect(said(source('export const A = () => <div><Font>x</Font><Box align="center" width={2}>y</Box></div>;', "jsx"))).toEqual(NOTHING);
    expect(said(source('<template><Center align="left">y</Center></template>', "vue"))).toEqual(NOTHING);
    expect(said(source('export const A = () => <img src="a.png" alt="A" border={0} />;', "jsx"))).toEqual(NOTHING);
  });

  it("a value a component computes may write no attribute, and a literal one does", () => {
    const cells = (of: string) => `<table><tr><td ${of}>x</td></tr></table>`;
    expect(said(source(HTML5 + html(cells("align={side}")), "astro"))).toEqual(NOTHING);
    expect(said(source(`export const A = ({ side }) => ${cells("align={side}")};`, "jsx"))).toEqual(NOTHING);
    expect(said(source(`export const A = () => ${cells('align={"left"}')};`, "jsx")).candidates).toEqual(["td"]);
  });

  it("the layout that writes the doctype knows it, and a doctype in a string of a component is not one", () => {
    expect(said(source(HTML5 + html("<center>x</center>"), "astro"))).toEqual({ status: "NC", proven: ["center"], candidates: [] });
    expect(said(source(`const d = "${HTML5}"; export const A = () => <center>x</center>;`, "jsx")).candidates).toEqual(["center"]);
  });

  it("a capture taken before the doctype was recorded", () => {
    expect(said(captured(html("<center>x</center>")))).toEqual({ status: "manual", proven: [], candidates: ["center"] });
  });

  it("a template of another language: its tags for the judge, and no attribute of a tag that language writes", () => {
    const body = '{% if a %}<center>x</center>{% endif %}<table><tr><td {% if b %}align="left"{% endif %}>y</td></tr></table>';
    expect(page(body)).toMatchObject({ proven: [], candidates: ["center"] });
    // What a browser recorded is the page itself: braces in it are text.
    expect(said(captured(html("<p>{{ x }}</p><center>x</center>"), HTML5)).proven).toEqual(["center"]);
  });
});

describe("8.2.1 and 10.1 each answer their own question", () => {
  it("the same tag fails both, once each", () => {
    const audit = source(HTML5 + html("<font>x</font>"));
    expect(rgaa(audit, "8.2").findings.map((f) => f.ruleId)).toEqual([RULE]);
    expect(rgaa(audit, "10.1").findings.map((f) => f.ruleId)).toEqual(["presentational-element"]);
  });

  it("<s> fails 10.1 alone, and <acronym> 8.2 alone", () => {
    const s = source(`${HTML5}${html("<p><s>x</s></p>")}`);
    expect([rgaa(s, "10.1").status, rgaa(s, "8.2").status]).toEqual(["NC", "manual"]);
    const acronym = source(`${HTML5}${html("<p><acronym>x</acronym></p>")}`);
    expect([rgaa(acronym, "10.1").status, rgaa(acronym, "8.2").status]).not.toContain("C");
    expect([rgaa(acronym, "10.1").findings, rgaa(acronym, "8.2").status]).toEqual([[], "NC"]);
  });

  it("no finding is not a valid source: 8.2 stays open", () => {
    expect(rgaa(source(HTML5 + html("<p>x</p>")), "8.2").status).toBe("manual");
    expect(rgaa(captured(html("<p>x</p>"), HTML5), "8.2").status).toBe("manual");
  });
});
