// WHICH CRITERION OWNS THE IMAGE OF A LINK (#247).
//
// The official text settles it. RGAA 4.1.2 glossary, « Image porteuse d'information », note 1:
// « lorsque l'image est le seul contenu d'un lien, son alternative est l'intitulé du lien. Dans ce
// cas, l'alternative de l'image devrait être évaluée avec la thématique « Liens » ». So:
//
//   • the link has no name            → 6.2.1, on the link, and nothing under theme 1;
//   • the link has a name of its own  → the image adds nothing to it, it is decorative and must be
//                                       ignored: 1.2.1 fails when alt="" (or its equivalents) is
//                                       missing, on the image;
//   • anything else                   → 1.1.1, the informative default of #203.
//
// One missing name is one non-conformity; two independent defects stay two.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { applyAdjudication, buildAdjudicationWorklist, formatAdjudication, type AdjudicationFile, type AdjudicationItem } from "../src/adjudicate.js";
import { buildAudit, runAudit } from "../src/audit.js";
import { fixabilityOf } from "../src/fix/codemods.js";
import { resolveMessage, resolveRemediation } from "../src/messages.js";
import { parseSource } from "../src/parse/source.js";
import { PAGES_DIR } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/index.js";
import type { AuditResult } from "../src/types.js";
import { page } from "./rules/helpers.js";

const THEMES = ["1.1", "1.2", "1.3", "6.1", "6.2"];
const auditOf = (body: string, file = "fixture.html"): AuditResult => buildAudit([parseSource(file.endsWith(".html") ? page(body) : body, file)], [file]);

/** Every normative charge on themes 1 and 6, as « criterion rule element ». */
const charges = (audit: AuditResult): string[] =>
  derivePackResults(audit, "rgaa")
    .filter((c) => THEMES.includes(c.id))
    .flatMap((c) => c.findings.filter((f) => !f.advisory).map((f) => `${c.id} ${f.ruleId} ${(f.selectorHint ?? "").replace(/\[.*/, "")}`));
const charged = (body: string): string[] => charges(auditOf(body));
const status = (audit: AuditResult, id: string) => derivePackResults(audit, "rgaa").find((c) => c.id === id)?.status;

const UNNAMED = "6.2 icon-only-control-unnamed a";
const DECORATIVE = "1.2 img-alt-missing-decorative img";
const INFORMATIVE = "1.1 img-alt-missing img";

describe("a link with no name is one non-conformity of 6.2, on the link", () => {
  it.each([
    ['alt=""', '<a href="/article"><img src="photo.png" alt=""></a>'],
    ["alt absent", '<a href="/article"><img src="photo.png"></a>'],
    ["blank alt", '<a href="/article"><img src="photo.png" alt=" "></a>'],
    ["several images", '<a href="/article"><span><img src="a.png"></span><img src="b.png" alt=""></a>'],
    ["an unnamed role=img graphic", '<a href="/article"><svg role="img"><path d="M0 0"/></svg></a>'],
    ["an aria-label that is blank", '<a href="/article" aria-label=" "><img src="photo.png"></a>'],
    ["an aria-labelledby that resolves to nothing", '<a href="/article" aria-labelledby="none"><img src="photo.png"></a>'],
    ["text hidden from assistive technologies", '<a href="/article"><span aria-hidden="true">Lire</span><img src="photo.png"></a>'],
  ])("%s", (_name, body) => {
    expect(charged(body)).toEqual([UNNAMED]);
  });

  it("a card whose image, heading and text links repeat one destination: only the image link fails", () => {
    const card = (img: string) =>
      `<article><a href="/dossier">${img}</a><h2><a href="/dossier">Le dossier de printemps</a></h2><p>Un résumé.</p><a href="/dossier">Lire le dossier de printemps</a></article>`;
    for (const img of ['<img src="photo.png">', '<img src="photo.png" alt="">']) {
      const audit = auditOf(card(img));
      expect(charges(audit), img).toEqual([UNNAMED]);
      expect(status(audit, "1.1"), img).not.toBe("NC");
    }
  });

  it("WCAG keeps both failures: 1.1.1 on the image (F65) and 2.4.4 on the link (F89)", () => {
    const findings = auditOf('<a href="/article"><img src="photo.png"></a>').findings.filter((f) => ["1.1.1", "2.4.4"].includes(f.criteriaId));
    expect(findings.map((f) => `${f.criteriaId} ${f.ruleId}`).sort()).toEqual(["1.1.1 img-alt-missing-link", "2.4.4 icon-only-control-unnamed"]);
  });
});

describe("a link that has a name does not make its image informative", () => {
  it.each([
    ["text", '<a href="/article">Lire le dossier<img src="photo.png"></a>'],
    ["aria-label", '<a href="/article" aria-label="Lire le dossier"><img src="photo.png"></a>'],
    ["aria-labelledby", '<a href="/article" aria-labelledby="t"><img src="photo.png"></a><h2 id="t">Le dossier</h2>'],
    ["title", '<a href="/article" title="Lire le dossier"><img src="photo.png"></a>'],
    ["aria-label, on a button", '<button type="button" aria-label="Fermer"><img src="x.png"></button>'],
  ])("named by %s, alt absent: 1.2.1 alone", (_name, body) => {
    expect(charged(body)).toEqual([DECORATIVE]);
  });

  it.each([
    ['text and alt=""', '<a href="/article"><img src="photo.png" alt="">Lire le dossier</a>'],
    ['aria-label and alt=""', '<a href="/article" aria-label="Lire le dossier"><img src="photo.png" alt=""></a>'],
    ['aria-labelledby and alt=""', '<a href="/article" aria-labelledby="t"><img src="photo.png" alt=""></a><h2 id="t">Le dossier</h2>'],
    ["the image's own alternative", '<a href="/article"><img src="photo.png" alt="Lire le dossier"></a>'],
  ])("named by %s: nothing is charged", (_name, body) => {
    expect(charged(body)).toEqual([]);
  });
});

describe("1.1 still fails where an informative image is established, or the role cannot be told", () => {
  it("a standalone image with no alternative is an NC of 1.1.1", () => {
    expect(charged('<img src="courbe.png">')).toEqual([INFORMATIVE]);
  });

  it("an image link and a standalone image give one finding each, on their own element", () => {
    const audit = auditOf('<a id="lien" href="/article"><img id="vignette" src="photo.png"></a><img id="courbe" src="courbe.png">');
    expect(charges(audit)).toEqual(["1.1 img-alt-missing img#courbe", "6.2 icon-only-control-unnamed a#lien"]);
  });

  // The link's name comes from the OTHER image: it says nothing of what this one shows.
  it("role undetermined beside a named sibling image: the informative default of #203", () => {
    expect(charged('<a href="/article"><img src="photo.png"><img src="titre.png" alt="Le dossier"></a>')).toEqual([INFORMATIVE]);
  });

  // 1.2.1 covers images « sans légende », and the technical note of 1.2 makes the criterion not
  // applicable to a captioned image: the caption that names the link does not decorate it.
  it("a captioned image in a link is not decorative", () => {
    expect(charged('<a href="/article"><figure><img src="photo.png"><figcaption>Le port en 1900</figcaption></figure></a>')).toEqual([INFORMATIVE]);
  });

  it("a link whose name the parse cannot rule out leaves the image its own finding", () => {
    expect(charges(auditOf('export const A = () => <a href="/x"><Label /><img src="p.png" /></a>;', "A.tsx"))).toEqual([INFORMATIVE]);
    expect(charges(auditOf('export const A = (props) => <a href="/x" {...props}><img src="p.png" /></a>;', "A.tsx"))).toContain(INFORMATIVE);
  });

  // Note 2 of the same glossary entry: the button owns it, tests/button-attribution.test.ts (#249).
  it("the image of an unnamed button is the button's defect, not one of theme 1", () => {
    expect(charged('<button type="button"><img src="x.png"></button>')).toEqual([]);
  });
});

describe("the correction names the link, and never asks for a redundant alternative", () => {
  const findings = auditOf('<a href="/article"><img src="photo.png"></a>').findings.filter((f) => /^(icon-only|img-alt)/.test(f.ruleId));

  it("offers merging the neighbouring links and an empty alt, in both languages", () => {
    expect(findings).toHaveLength(2);
    for (const f of findings) {
      expect(resolveRemediation(f, "en"), f.ruleId).toMatch(/merge the two into one link/);
      expect(resolveRemediation(f, "fr"), f.ruleId).toMatch(/réunissez les deux en un seul lien/);
      for (const lang of ["fr", "en"] as const) expect(resolveRemediation(f, lang), f.ruleId).toContain('alt=""');
    }
    expect(resolveMessage(findings.find((f) => f.ruleId === "img-alt-missing-link")!, "en")).toContain("link with no name");
  });

  it("no codemod writes an alt there", () => {
    expect(fixabilityOf("img-alt-missing-link")).toBe("proposal");
  });
});

// The same cases, seen by axe on a capture, then handed to the adjudicator.
describe("engine + axe, then the judgment", () => {
  const CARD = `<article><a id="lien" href="/dossier"><img id="vignette" src="photo.png"></a><h2><a href="/dossier">Le dossier</a></h2></article>`;
  const node = (selector: string, html: string) => ({ target: [selector], html });
  const LINK = node("#lien", '<a id="lien" href="/dossier"><img id="vignette" src="photo.png"></a>');
  const THUMB = node("#vignette", '<img id="vignette" src="photo.png">');
  const CHART = node("#courbe", '<img id="courbe" src="courbe.png">');

  function captured(body: string, altNodes: unknown[]): { root: string; audit: () => AuditResult } {
    const root = mkdtempSync(join(tmpdir(), "u11y-image-link-"));
    const dir = join(root, PAGES_DIR, "accueil");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "meta.json"), JSON.stringify({ v: 1, id: "accueil", name: "Accueil", url: "https://exemple.fr/" }));
    writeFileSync(join(dir, "dom.html"), `<!-- ultra11y:capture v=1 page=accueil url=https://exemple.fr/ -->\n${page(body)}\n`);
    const violations = [
      { id: "image-alt", impact: "critical", help: "Images must have alternative text", tags: ["wcag2a", "wcag111"], nodes: altNodes },
      { id: "link-name", impact: "serious", help: "Links must have discernible text", tags: ["wcag2a", "wcag244", "wcag412"], nodes: [LINK] },
    ];
    writeFileSync(join(dir, "axe.json"), JSON.stringify({ ran: true, violations }));
    return { root, audit: () => runAudit({ inputs: [join(dir, "dom.html")] }) };
  }
  const row = (audit: AuditResult, id: string) => derivePackResults(audit, "rgaa").find((c) => c.id === id)!;

  it("axe decides 6.2 on the link and only signals 1.1 on its image", () => {
    const audit = captured(CARD, [THUMB]).audit();
    expect(row(audit, "6.2").status).toBe("NC");
    // One link, one defect, and both instruments named behind it (#268).
    expect(row(audit, "6.2").findings.map((f) => [f.ruleId, f.proofs?.map((p) => p.ruleId)])).toEqual([["icon-only-control-unnamed", ["axe:link-name"]]]);
    expect(row(audit, "1.1").status).toBe("manual");
    expect(row(audit, "1.1").candidateFindings?.map((f) => f.ruleId)).toEqual(["axe:image-alt"]);
  });

  it("the standalone image keeps its own decisive 1.1 beside the link's 6.2", () => {
    const audit = captured(`${CARD}<img id="courbe" src="courbe.png">`, [THUMB, CHART]).audit();
    expect(charges(audit).filter((c) => !c.includes("axe:"))).toEqual(["1.1 img-alt-missing img#courbe", "6.2 icon-only-control-unnamed a#lien"]);
  });

  it("the judge of 1.1 is told, in the standard's words, that the link owns its image", () => {
    const items = buildAdjudicationWorklist(captured(CARD, [THUMB]).audit(), { standard: "rgaa" });
    const brief = formatAdjudication(
      items.filter((i) => i.criteriaId === "1.1"),
      "en",
      "rgaa",
    );
    expect(brief).toContain("ONLY content of a link is not judged here");
    expect(brief.replace(/\s/g, " ")).toContain("son alternative est l’intitulé du lien");
  });

  it("the judge can add an independent 1.2 NC, and cannot lift the link's 6.2", () => {
    const { root, audit } = captured(`${CARD}<h2>Agenda</h2><img id="deco" src="agenda.png" alt="Agenda">`, [THUMB]);
    const open = buildAdjudicationWorklist(audit(), { standard: "rgaa" });
    expect(open.map((i) => i.criteriaId)).not.toContain("6.2");
    const deco = open.find((i) => i.criteriaId === "1.2")!.evidence.find((e) => e.selector.includes("deco"))!;
    const items = open.map((it) =>
      it.criteriaId === "1.2"
        ? {
            ...it,
            verdict: "NC" as const,
            findings: [
              {
                file: deco.file,
                line: deco.line,
                selector: deco.selector,
                snippet: deco.snippet,
                message: "The decorative image repeats the heading.",
                normativeRef: "1.2.1",
              },
            ],
          }
        : { ...it, verdict: "manual" as const, reason: "undecidable" },
    ) as AdjudicationItem[];
    const file: AdjudicationFile = { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: audit().date, items };
    const folded = applyAdjudication(audit(), file, { cwd: root });
    expect(folded.rejectedCriteria, folded.issues.join("\n")).not.toContain("1.2");
    const statusOf = (id: string) => folded.audit.packAdjudication?.criteria.find((c) => c.id === id)?.status;
    expect(statusOf("1.2")).toBe("NC");
    expect(row(folded.audit, "6.2").status).toBe("NC");
    expect(statusOf("1.1")).toBe("manual");
  });
});
