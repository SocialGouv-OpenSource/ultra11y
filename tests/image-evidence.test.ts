// WHAT THE JUDGE OF AN IMAGE IS SHOWN (#248): 1.1 (missing alternative), 1.2 (decoration not
// ignored) and 1.3 (relevance).
//
// Whether an image informs or decorates is a judgment, except where the markup proves it. So the
// engine charges nothing new: each occurrence reaches the judge with its alt state, its context
// and the reason it deserves a look, and an undetermined role stays to assess.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { assertions, loadReference } from "../scripts/reference-corpus.mjs";
import { applyAdjudication, buildAdjudicationWorklist, formatAdjudication, type AdjudicationFile, type AdjudicationItem } from "../src/adjudicate.js";
import { harvestSubjects } from "../src/adjudicate-subjects.js";
import { buildAudit, runAudit } from "../src/audit.js";
import { CODEMODS } from "../src/fix/codemods.js";
import { resolveRemediation } from "../src/messages.js";
import { parseHtml } from "../src/parse/html.js";
import { parseSource } from "../src/parse/source.js";
import { PAGES_DIR, SNAPSHOT_VERSION, attachSignals, writeSnapshot } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/index.js";
import { page } from "./rules/helpers.js";

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

const images = (body: string, file = "p.html") =>
  harvestSubjects(["images"], [file.endsWith(".html") ? parseHtml(page(body), file) : parseSource(body, file)]).filter((x) => x.cls.startsWith("image|"));
/** The note of the one image of `body`. */
const note = (body: string, file?: string): string => {
  const all = images(body, file);
  expect(all).toHaveLength(1);
  return all[0]!.ev.note!;
};
const statuses = (body: string) => {
  const rows = derivePackResults(buildAudit([parseSource(page(body), "f.html")], ["f.html"]), "rgaa");
  return Object.fromEntries(["1.1", "1.2", "1.3"].map((id) => [id, rows.find((r) => r.id === id)!.status]));
};

const TITLE = "Exposition de cartes postales anciennes";

describe("the alt state is stated, not flattened", () => {
  it.each([
    ["absent", '<img src="a.png">', "alt=ABSENT"],
    ["empty", '<img src="a.png" alt="">', 'alt="" (empty)'],
    ["blank", '<img src="a.png" alt=" ">', 'alt=" " (blank, not empty)'],
    ["present", '<img src="a.png" alt="Le port">', 'alt="Le port"'],
    ["absent, on an area", '<map name="m"><area href="/a"></map>', "alt=ABSENT"],
  ])("%s", (_n, body, expected) => {
    expect(note(body)).toContain(expected);
  });

  it("an attribute that is not there is not printed as an empty one", () => {
    for (const body of ['<img src="a.png">', "<svg><path/></svg>"]) expect(note(body)).not.toMatch(/(?:alt|aria-label|src)=""/);
  });

  it("a bound or spread alt is unknown, neither absent nor a text to judge", () => {
    expect(note('export const A = (p) => <img src="a.png" alt={p.title} />;', "A.tsx")).toContain("alt={p.title} (dynamic)");
    const spread = note("export const A = (p) => <img {...p} />;", "A.tsx");
    expect(spread).toContain("may carry one");
    expect(spread).not.toContain("alt=ABSENT");
  });

  it("two exposed drawings are two decisions, the hidden pictograms of a page are one", () => {
    const svgs = (attrs: string) => new Set(images(`<svg${attrs}><path d="M0 0h8"/></svg><svg${attrs}><path d="M4 4v9"/></svg>`).map((x) => x.cls)).size;
    expect(svgs("")).toBe(2);
    expect(svgs(' aria-hidden="true"')).toBe(1);
  });

  it("an absent and an empty alt on the same file are two decisions", () => {
    expect(new Set(images('<img src="a.png"><img src="a.png" alt="">').map((x) => x.cls)).size).toBe(2);
  });
});

describe("the context the judgment needs", () => {
  it("heading, neighbouring texts, caption and declared size", () => {
    const n = note(
      '<section><h2>Accès</h2><p>Trois marches.</p><figure><img src="/media/plan.png" alt="Plan du rez-de-chaussée" title="Plan" width="200" height="120"><figcaption>Le rez-de-chaussée</figcaption></figure><p>Une rampe.</p></section>',
    );
    for (const s of ['title="Plan"', "/media/plan.png", 'under="Accès"', 'before="Trois marches."', 'caption="Le rez-de-chaussée"', "200x120"])
      expect(n).toContain(s);
  });

  it("the link or button around it, and whether the image is what names it", () => {
    expect(note('<a href="/x"><img src="a.png" alt="Agenda"></a>')).toMatch(/role=functional.*<a>.*"Agenda"/);
    expect(note('<button type="button"><svg role="img" aria-label="Fermer"><path/></svg></button>')).toMatch(/role=functional.*<button>.*"Fermer"/);
    expect(note('<a href="/x"><img src="a.png" alt=""></a>')).toMatch(/role=functional.*<a>.*NO name/);
    const named = note('<a href="/x"><img src="a.png" alt="">Agenda du mois</a>');
    expect(named).toContain('<a> already named "Agenda du mois"');
    expect(named).not.toContain("role=functional");
  });

  it("an inline SVG: its title, its sprite and whether it is hidden", () => {
    expect(note('<svg><title>Le port</title><use href="#port"/></svg>')).toMatch(/<svg>.*no aria-hidden.*<title>="Le port".*use="#port"/);
    expect(note('<svg aria-hidden="true"><use href="#port"/></svg>')).toContain("role=declared decorative");
  });

  it("a role=img painted by a CSS background shows the picture it paints", () => {
    expect(note('<div role="img" aria-label="Le port" style="background-image:url(/media/port.jpg)"></div>')).toContain("/media/port.jpg");
  });

  it("the rendered box, joined to the screenshot, when the page was captured", () => {
    const root = mkdtempSync(join(tmpdir(), "u11y-image-evidence-"));
    roots.push(root);
    const dom = page('<img id="a" src="a.png" alt="Le port"><img id="b" src="b.png" alt="La gare">');
    const doc = parseHtml(dom, "dom.html");
    const entries = doc.elements.map((e, i) => ({ i, tag: e.tag, x: 10, y: 20, w: e.attribs.id === "a" ? 320 : 0, h: e.attribs.id === "a" ? 180 : 0 }));
    const dir = join(root, PAGES_DIR, "p");
    writeSnapshot(root, {
      meta: { v: SNAPSHOT_VERSION, id: "p", name: "P", url: "https://exemple.fr/" },
      dom,
      boxes: { v: 1, entries },
      screenshotBase64: "iVBORw0KGgo=",
    });
    const captured = parseHtml(readFileSync(join(dir, "dom.html"), "utf8"), join(dir, "dom.html"));
    attachSignals(captured);
    const [a, b] = harvestSubjects(["images"], [captured]).map((x) => x.ev.note);
    expect(a).toContain("320x180 px at 10,20 of screen.png");
    expect(b).toContain("not displayed in this state");
  });
});

describe("a lead says why, and for which criterion", () => {
  const lead = (body: string) => images(body).map((x) => /LEAD: .*/.exec(x.ev.note!)?.[0] ?? "");

  it.each([
    ["the heading before it", `<article><h2>${TITLE}</h2><img src="a.svg" alt="${TITLE}"><p>Du 5 mars.</p></article>`],
    ["the heading after it", `<article><img src="a.svg" alt="${TITLE}"><p>Du 5 mars.</p><h2>${TITLE}</h2></article>`],
    ["part of a longer text", `<div><img src="a.svg" alt="${TITLE}"><p>${TITLE} : du 5 mars au 30 avril.</p></div>`],
    ["the text of its own link", `<a href="/x"><img src="a.svg" alt="${TITLE}"> ${TITLE}</a>`],
  ])("an alt that repeats %s: 1.2 if it decorates, 1.3 if it informs", (_n, body) => {
    expect(lead(body)).toHaveLength(1);
    expect(lead(body)[0]).toMatch(/repeats .*1\.2.*1\.3/);
    expect(statuses(body)).toEqual({ "1.1": "manual", "1.2": "manual", "1.3": "manual" });
  });

  it("an alt that repeats the caption: 1.2 is not applicable to a captioned image", () => {
    const l = lead(`<figure><img src="a.svg" alt="${TITLE}"><figcaption>${TITLE}</figcaption></figure>`)[0]!;
    expect(l).toMatch(/repeats the caption/);
    expect(l).toContain("1.2 is not applicable");
  });

  it.each(["IMG_2041", "photo-groupe.jpg", "image", "Icône", "DSC00123"])("an alt that names no content: %s", (alt) => {
    expect(lead(`<img src="a.svg" alt="${alt}">`)[0]).toMatch(/(file name|generic word).*1\.3/);
  });

  it("a non-empty alt on an icon of a consent box, in the initial state and in the opened panel", () => {
    const shield = '<img src="bouclier.svg" alt="Bouclier" width="32" height="32">';
    const initial = `<section id="consentement">${shield}<h2>Respect de votre vie privée</h2><button>Accepter</button></section>`;
    const panel = `<section id="consentement" hidden>${shield}</section><div role="dialog" class="cookie-panel"><h2>Vos choix</h2><img src="cadenas.svg" alt="Cadenas"><button>Enregistrer</button></div>`;
    expect(lead(initial)[0]).toMatch(/consent box.*1\.2/);
    expect(lead(panel)[1]).toMatch(/consent box.*1\.2/);
    // An illustration of the box, and an icon with no alternative, are no lead.
    expect(lead('<section id="consentement"><img src="a.svg" alt="Schéma des échanges" width="600" height="300"></section>')).toEqual([""]);
    expect(lead('<section id="consentement"><img src="a.svg" alt=""></section>')).toEqual([""]);
  });

  it.each([
    ["captioned", '<figure><img src="a.jpg" alt=""><figcaption>Le port en 1900</figcaption></figure>'],
    ["named like a chart", '<img src="/media/courbe-emprunts-2025.png" alt="">'],
    ["hidden with an alternative", '<img src="a.jpg" alt="Le port en 1900" aria-hidden="true">'],
  ])("an image declared decorative that may inform: %s", (_n, body) => {
    expect(lead(body)[0]).toMatch(/declared decorative.*1\.1/);
    expect(statuses(body)["1.1"]).not.toBe("NC");
  });

  // The other side: correct markup is no lead.
  it.each([
    ["a decorative image beside its heading", `<article><h2>${TITLE}</h2><img src="a.svg" alt=""></article>`],
    ["a description that adds to the text", '<h2>Venir</h2><img src="a.svg" alt="Trois marches à gauche, une rampe à droite."><p>La rampe est ouverte.</p>'],
    ["the icon that names a button", '<button type="button"><img src="x.svg" alt="Fermer"></button>'],
    ["a thumbnail link beside the link of its card", `<li><a href="/x"><img src="a.svg" alt="${TITLE}"></a><h3><a href="/x">${TITLE}</a></h3></li>`],
    ["the heading of another card", `<article><h2>${TITLE}</h2></article><article><h2>Agenda</h2><img src="a.svg" alt=""></article>`],
    ["a hidden pictogram", '<svg aria-hidden="true" class="icon-chart"><path/></svg>'],
  ])("no lead on %s", (_n, body) => {
    expect(lead(body)).toEqual([""]);
  });

  it("two occurrences of one file, only one of which repeats its neighbour, are two decisions", () => {
    const all = images(
      `<article><h2>${TITLE}</h2><img src="a.svg" alt="${TITLE}"></article><article><h2>Agenda</h2><img src="a.svg" alt="${TITLE}"></article>`,
    );
    expect(new Set(all.map((x) => x.cls)).size).toBe(2);
  });
});

describe("the engine concludes nothing on a role it cannot establish", () => {
  it("an alternative that is merely present never makes 1.3 conforming", () => {
    for (const body of ['<img src="a.png" alt="Un chat">', '<img src="a.png" alt="IMG_2041">', '<svg role="img" aria-label="Le port"></svg>'])
      expect(statuses(body)["1.3"], body).toBe("manual");
  });

  it("a redundant alt and a missing one are two facts: only the missing one is an engine NC", () => {
    const body = `<article><h2>${TITLE}</h2><img id="affiche" src="a.svg" alt="${TITLE}"></article><img id="plan" src="plan.svg">`;
    const audit = buildAudit([parseSource(page(body), "f.html")], ["f.html"]);
    const row = derivePackResults(audit, "rgaa").find((r) => r.id === "1.1")!;
    expect(row.status).toBe("NC");
    expect(row.findings.filter((f) => !f.advisory).map((f) => f.selectorHint)).toEqual(["img#plan"]);
    // The other one is left to the judge, with its lead.
    expect(derivePackResults(audit, "rgaa").find((r) => r.id === "1.2")!.status).toBe("manual");
    expect(images(body).map((x) => x.ev.note!.includes("LEAD:"))).toEqual([true, false]);
  });
});

describe("no correction empties an alt on an unknown role", () => {
  it.each([
    ['<img src="a.png">', "img-alt-missing"],
    ['<img src="a.png" title="Le port">', "img-alt-missing"],
    ['<img src="a.png" alt="" title="Le port">', "decorative-alt-misuse"],
    ['<img src="a.png" role="presentation" alt="Le port">', "decorative-alt-misuse"],
  ])("%s", (body, ruleId) => {
    const finding = buildAudit([parseSource(page(body), "f.html")], ["f.html"]).findings.find((f) => f.ruleId === ruleId)!;
    expect(resolveRemediation(finding, "en")).toMatch(/\bif (?:the image|it) (?:is|conveys)/i);
    expect(resolveRemediation(finding, "fr")).toMatch(/\bsi (?:l'image|elle) est/i);
    const source = page(body);
    const edits = CODEMODS[ruleId]?.build?.(source, source.indexOf("<img")) ?? [];
    for (const e of edits) expect(JSON.stringify(e)).not.toMatch(/alt=\\"\\"/);
  });
});

// The frozen mini-site (#273) holds the cases of this ticket. Its truth is the judge here.
describe("the frozen truth", () => {
  const reference = loadReference();
  const cases = assertions(reference).filter((a) => ["1.1", "1.2", "1.3"].includes(a.criterion));
  const ID: Record<string, string> = {
    "entrance-drawing": "entree.svg",
    "logo-image": "logo.svg",
    "poster-image": "affiche.svg",
    "consent-icon": "bouclier.svg",
    "room-drawing": "salle.svg",
  };
  const WHY: Record<string, RegExp> = { "poster-image": /repeats the heading/, "consent-icon": /consent box/, "room-drawing": /file name/ };
  const captureOf = (variant: string, state: string) => join(reference.dir, "rendered", variant, PAGES_DIR, reference.manifest.states[state]!.capture);

  it("every image case, in every state: the image itself is shown, with a lead where it fails and none where it holds", () => {
    expect(cases.length).toBeGreaterThan(30);
    for (const c of cases) {
      const at = `${c.variant} ${c.id} ${c.state}`;
      const audit = runAudit({ inputs: [captureOf(c.variant, c.state)] });
      if (c.id === "entrance-drawing" && c.status === "NC") {
        const found = derivePackResults(audit, "rgaa").find((r) => r.id === "1.1")!;
        expect(found.findings.map((f) => f.selectorHint).join(), at).toContain("dessin-entree");
        continue;
      }
      const item = buildAdjudicationWorklist(audit, { cwd: join(reference.dir, "rendered", c.variant), standard: "rgaa" }).find(
        (i) => i.criteriaId === c.criterion,
      )!;
      const shown = item.evidence.filter((e) => e.snippet?.includes(ID[c.id]!));
      expect(shown, at).toHaveLength(1);
      if (c.status === "NC") expect(shown[0]!.note, at).toMatch(WHY[c.id]!);
      else expect(shown[0]!.note, at).not.toContain("LEAD:");
    }
  });

  it("a verdict on the poster and one on the room are two findings, and neither touches the engine's 1.1", () => {
    const cwd = join(reference.dir, "rendered", "b");
    const audit = runAudit({ inputs: [captureOf("b", "accueil")] });
    const open = buildAdjudicationWorklist(audit, { cwd, standard: "rgaa" });
    const finding = (id: string, src: string, ref: string) => {
      const e = open.find((i) => i.criteriaId === id)!.evidence.find((x) => x.snippet?.includes(src))!;
      return { file: e.file, line: e.line, selector: e.selector, snippet: e.snippet, message: `The image ${src} fails.`, normativeRef: ref };
    };
    const rulings: Record<string, ReturnType<typeof finding>[]> = {
      "1.2": [finding("1.2", "affiche.svg", "1.2.1"), finding("1.2", "bouclier.svg", "1.2.1")],
      "1.3": [finding("1.3", "salle.svg", "1.3.1")],
    };
    const items = open.map((it) =>
      rulings[it.criteriaId]
        ? { ...it, verdict: "NC" as const, findings: rulings[it.criteriaId] }
        : { ...it, verdict: "manual" as const, reason: "undecidable" as const },
    ) as AdjudicationItem[];
    const file: AdjudicationFile = { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: audit.date, items };
    const folded = applyAdjudication(audit, file, { cwd });
    const counts = Object.fromEntries(
      folded.audit.packAdjudication!.criteria.filter((c) => ["1.2", "1.3"].includes(c.id)).map((c) => [c.id, `${c.status} ${c.findings?.length}`]),
    );
    expect(counts, folded.issues.join("\n")).toEqual({ "1.2": "NC 2", "1.3": "NC 1" });
    expect(derivePackResults(folded.audit, "rgaa").find((r) => r.id === "1.1")!.status).toBe("NC");
  });

  it("the briefs of 1.2 and 1.3 say how to tell the two apart, in both languages", () => {
    const items = buildAdjudicationWorklist(runAudit({ inputs: [captureOf("b", "accueil")] }), { cwd: join(reference.dir, "rendered", "b"), standard: "rgaa" });
    const brief = (id: string, lang: "fr" | "en") =>
      formatAdjudication(
        items.filter((i) => i.criteriaId === id),
        lang,
        "rgaa",
      );
    expect(brief("1.2", "en")).toContain("only once the decoration is established");
    expect(brief("1.2", "fr")).toContain("seulement une fois la décoration établie");
    expect(brief("1.3", "en")).toContain("does not make 1.3 pass");
    expect(brief("1.3", "fr")).toContain("ne rend pas 1.3 conforme");
  });
});
