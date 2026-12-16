// A correction says what the user gets, what to change on this element and how to see it. A sentence
// that would fit any defect is not one: the defect stands, and a person is asked (#269).
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  adjudicationContract,
  applyAdjudication,
  buildAdjudicationWorklist,
  formatAdjudication,
  formatAdjudicationContract,
  type AdjudicationFile,
  type AgentFinding,
} from "../src/adjudicate.js";
import { causeCorrections, rootCauses } from "../src/causes.js";
import { fixesOf, readCorrection } from "../src/correction.js";
import { renderHtmlDocument } from "../src/html.js";
import { compositeDoc } from "../src/html-report.js";
import { entriesFrom, mergeLedger, replayLedger } from "../src/ledger.js";
import { renderPackReport } from "../src/report.js";
import { PAGES_DIR } from "../src/snapshot.js";
import { finalVerdicts, loadPack } from "../src/standards/index.js";
import { buildTickets } from "../src/tickets/grain.js";
import type { AuditResult, Correction, Finding, Lang } from "../src/types.js";
import { auditPages, FAULTY, FIXED } from "./carousel-recipe.js";

const LINK = { message: "The link « Read more » does not say where it goes.", selector: "a.more", snippet: '<a class="more" href="/quote">Read more</a>' };
const whole = (c: Partial<Correction> = {}): Correction => ({
  expected: "The link list of a screen reader announces « Request a quote ».",
  action: "Replace the text of the link with « Request a quote ».",
  check: "List the links with a screen reader and read this one out of context.",
  ...c,
});

describe("what a correction is", () => {
  const GENERIC = [
    "Address the reported non-conformity.",
    "Corrigez la non-conformité relevée.",
    "Corrigez chaque élément signalé sur les pages concernées.",
    "Vérifié au rendu par axe-core ; corrigez l'élément cité.",
    "Verified at render time by axe-core; fix the cited element.",
    "See WCAG 2.4.4.",
    "Voir le critère de succès WCAG 2.4.4.",
    "Rendre la page conforme au critère RGAA 6.1.",
    "Make this element accessible to all users.",
    "Améliorer l'accessibilité du lien.",
    "Fix the `a.more`.",
    "Follow the guidelines: https://www.w3.org/WAI/WCAG22/Understanding/link-purpose",
    'Fix the "reported issue".',
  ];
  for (const text of GENERIC)
    it(`refuses as an action, a result and a check: ${text}`, () => {
      for (const part of ["action", "expected", "check"] as const) {
        const read = readCorrection(whole({ [part]: text }), LINK);
        expect(read).toMatchObject({ refused: "generic", parts: [part] });
      }
    });

  // Nothing here carries a code name: an action may be said in plain words, when they are the defect's.
  const CONTEXTUAL: [Correction, Parameters<typeof readCorrection>[1]][] = [
    [whole(), LINK],
    [whole({ action: "Remove `aria-label`." }), LINK],
    [
      {
        expected: "Les trois valeurs se lisent sans voir le graphique.",
        action: "Ajouter sous le graphique un tableau de ses trois valeurs.",
        check: "Masquer l'image : les ventes de chaque mois restent lisibles.",
      },
      { message: "Le graphique des ventes n'a pas de description détaillée.", selector: "img", snippet: '<img src="/ventes.png" alt="Ventes">' },
    ],
    [
      {
        expected: "Le bouton est annoncé « Fermer la recherche ».",
        action: "Donner au bouton le nom « Fermer la recherche ».",
        check: "Atteindre le bouton au clavier, lecteur d'écran actif.",
      },
      { message: "Le bouton n'a pas de nom.", selector: "button.close", snippet: '<button class="close"></button>' },
    ],
  ];
  it("keeps one that speaks of this defect, in either language", () => {
    for (const [c, f] of CONTEXTUAL) expect(readCorrection(c, f)).toEqual({ correction: c });
  });

  it("refuses a precise action about something else", () => {
    expect(readCorrection(whole({ action: "Translate the caption into French." }), LINK)).toMatchObject({ refused: "generic", parts: ["action"] });
  });

  it("refuses a part that is absent, a bare sentence, and one sentence written twice", () => {
    expect(readCorrection(undefined, LINK)).toEqual({ refused: "missing", parts: [] });
    expect(readCorrection({ ...whole(), check: " " }, LINK)).toEqual({ refused: "incomplete", parts: ["check"] });
    expect(readCorrection(whole().action, LINK)).toMatchObject({ refused: "incomplete", parts: ["expected", "action", "check"] });
    expect(readCorrection(whole({ check: whole().expected }), LINK)).toEqual({ refused: "generic", parts: ["check"] });
    for (const junk of [3, [], { expected: 1, action: {}, check: null }]) expect(readCorrection(junk, LINK)).toHaveProperty("refused", "incomplete");
  });
});

// ---- the three defects of the ticket, without, with a generic and with a contextual correction ----

const PAGE = `<!doctype html><html lang="fr"><head><title>Offres</title></head><body><main><h1>Offres</h1>
<a class="more" href="/devis">→</a>
<div class="toggle" role="button" tabindex="0">Plus de détails</div>
<img class="chart" src="/ventes.png" alt="Ventes du trimestre">
</main></body></html>`;

const DEFECTS: Record<string, { finding: Omit<AgentFinding, "file" | "line">; correction: Correction }> = {
  "6.2": {
    finding: {
      selector: "a.more",
      snippet: '<a class="more" href="/devis">→</a>',
      message: "Le lien vers le devis n'a qu'une flèche pour intitulé.",
      normativeRef: "6.2.1",
      severity: "bloquant",
    },
    correction: {
      expected: "Le lien est annoncé « Demander un devis ».",
      action: "Écrire « Demander un devis » dans le lien `a.more`.",
      check: "Lister les liens avec un lecteur d'écran : « Demander un devis » y figure une seule fois.",
    },
  },
  "7.1": {
    finding: {
      selector: "div.toggle",
      snippet: '<div class="toggle" role="button" tabindex="0">Plus de détails</div>',
      message: "Le bouton « Plus de détails » n'annonce pas son état ouvert ou fermé.",
      normativeRef: "7.1.1",
      severity: "majeur",
    },
    correction: {
      expected: "Le lecteur d'écran annonce le bouton, puis « réduit » ou « développé ».",
      action: "Remplacer la `div` par un `button` qui porte `aria-expanded`.",
      check: "Activer le bouton à la barre d'espace et écouter l'état annoncé.",
    },
  },
  "1.6": {
    finding: {
      selector: "img.chart",
      snippet: '<img class="chart" src="/ventes.png" alt="Ventes du trimestre">',
      message: "Le graphique des ventes n'a pas de description détaillée.",
      normativeRef: "1.6.1",
      severity: "majeur",
    },
    correction: {
      expected: "Les valeurs de chaque mois se lisent sans voir le graphique.",
      action: "Ajouter sous le graphique un tableau des ventes par mois.",
      check: "Masquer l'image : les trois valeurs restent lisibles.",
    },
  },
};

function adjudicated(correctionOf: (id: string) => unknown) {
  const { root, audit } = auditPages({ offres: PAGE });
  const before = audit();
  const file = join(root, PAGES_DIR, "offres", "dom.html");
  const lines = PAGE.split("\n");
  const items = buildAdjudicationWorklist(before, { standard: "rgaa", cwd: root }).map((it) => {
    const d = DEFECTS[it.criteriaId];
    if (!d) return { ...it, verdict: "manual" as const, reason: "undecidable" };
    const correction = correctionOf(it.criteriaId);
    // The capture opens with one line of provenance.
    const line = lines.findIndex((l) => l.includes(d.finding.snippet!)) + 2;
    return { ...it, verdict: "NC" as const, findings: [{ ...d.finding, file, line, ...(correction === undefined ? {} : { correction }) } as AgentFinding] };
  });
  expect(items.flatMap((it) => (it.verdict === "NC" ? [it.criteriaId] : []))).toEqual(["1.6", "6.2", "7.1"]);
  const adj: AdjudicationFile = { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: "2026-09-01", items };
  const outcome = applyAdjudication(before, adj, { cwd: root });
  expect(outcome.issues).toEqual([]);
  return { ...outcome, before, adj, root };
}

const ruled = (audit: AuditResult): Finding[] => audit.findings.filter((f) => f.ruleId.startsWith("agent:"));
const surfaces = (audit: AuditResult, lang: Lang): Record<string, string> => ({
  markdown: renderPackReport(audit, loadPack("rgaa"), lang),
  html: renderHtmlDocument(compositeDoc(audit, { standard: "rgaa", lang }))
    .replace(/<[^>]+>/g, "")
    .replace(/&#39;|&apos;/g, "'"),
  ticket: buildTickets(audit, { grain: "criterion", standard: "rgaa", lang })
    .tickets.map((t) => t.body)
    .join("\n"),
});
const flat = (s: string): string => s.replace(/`/g, "").replace(/\s+/g, " ");
const STOCK = /Address the reported|Corrigez la non-conformité relevée|See WCAG|fix the cited element|corrigez l'élément cité/;

describe("a defect without a usable correction", () => {
  for (const [name, correctionOf] of [
    ["none", () => undefined],
    ["a generic sentence", () => "Address the reported non-conformity."],
    ["a generic structure", () => ({ expected: "Le critère est respecté.", action: "Corrigez la non-conformité relevée.", check: "Relancer l'audit." })],
  ] as const)
    it(`stands, and asks a person, with ${name}`, () => {
      const { audit, correctionsSetAside } = adjudicated(correctionOf);
      const nc = finalVerdicts(audit, "rgaa").filter((v) => v.status === "NC" && DEFECTS[v.id]);
      expect(nc.map((v) => v.id).sort()).toEqual(Object.keys(DEFECTS).sort());
      expect(ruled(audit)).toHaveLength(3);
      for (const f of ruled(audit)) expect(f).not.toHaveProperty("correction");
      expect(correctionsSetAside?.length ?? 0).toBe(name === "none" ? 0 : 3);
      for (const lang of ["fr", "en"] as const)
        for (const [surface, text] of Object.entries(surfaces(audit, lang))) {
          expect(text, surface).not.toMatch(STOCK);
          expect(text, surface).toContain(lang === "fr" ? "À définir par une personne" : "To be defined by a person");
          for (const test of ["7.1.1", "1.6.1"]) expect(text, `${surface} ${test}`).toContain(`(test ${test}). Questions`);
        }
      const fr = flat(surfaces(audit, "fr").markdown!);
      expect(fr).toContain("div.toggle (test 7.1.1)");
      expect(fr).toContain("quels nom, rôle et état la commande doit-elle annoncer");
      expect(fr).toContain("l'information de l'image est-elle déjà donnée à côté d'elle");
    });
});

describe("a defect with its correction", () => {
  const { audit, correctionsSetAside, before, adj, root } = adjudicated((id) => DEFECTS[id]!.correction);

  it("prints the same one, whole, with its evidence, in every document and both languages", () => {
    expect(correctionsSetAside).toBeUndefined();
    for (const lang of ["fr", "en"] as const)
      for (const [surface, text] of Object.entries(surfaces(audit, lang)))
        for (const { correction, finding } of Object.values(DEFECTS)) {
          expect(flat(text), surface).toContain(
            flat(
              lang === "fr"
                ? `${correction.action} Résultat attendu : ${correction.expected} Vérifier : ${correction.check}`
                : `${correction.action} Expected result: ${correction.expected} Check: ${correction.check}`,
            ),
          );
          expect(flat(text), surface).toContain(finding.message);
          expect(text, surface).toContain(finding.selector!);
        }
  });

  it("keeps it in the ledger, and replays it", () => {
    const ledger = mergeLedger(undefined, "rgaa", entriesFrom(adj, new Set(Object.keys(DEFECTS)), before.date, root));
    const replayed = applyAdjudication(before, replayLedger(before, ledger, { cwd: root, standard: "rgaa" }).adj, { cwd: root });
    expect(ruled(replayed.audit).map((f) => f.correction)).toEqual(ruled(audit).map((f) => f.correction));
  });

  it("gives it as data to whoever examines it: in the audit and on each ticket occurrence", () => {
    for (const f of ruled(audit)) expect(f.correction).toEqual(DEFECTS[f.criteriaId]!.correction);
    const occurrences = buildTickets(audit, { grain: "criterion", standard: "rgaa", lang: "fr" }).tickets.flatMap((t) => t.occurrences);
    expect(occurrences.map((o) => o.correction).filter(Boolean)).toHaveLength(3);
  });
});

describe("the contract of a verdict", () => {
  it("gives the shape once to every reader, and keeps it out of each criterion's brief", () => {
    expect(adjudicationContract().requires.correction).toContain("{ expected, action, check }");
    const items = buildAdjudicationWorklist(auditPages({ offres: PAGE }).audit(), { standard: "rgaa" });
    for (const lang of ["fr", "en"] as const) {
      const shape = "`correction: { expected, action, check }`";
      expect(formatAdjudicationContract(items, lang, "rgaa").split(shape)).toHaveLength(2);
      expect(formatAdjudication(items, lang, "rgaa").split(shape)).toHaveLength(2);
      expect(formatAdjudication([items[0]!], lang, "rgaa", { preamble: false, sharedContract: "ADJUDICATE.contract.md" })).not.toContain(shape);
    }
  });
});

describe("a defect the browser found", () => {
  const found = (over: Partial<Finding>): Finding => ({
    ruleId: "axe:image-alt",
    criteriaId: "1.1.1",
    file: "a.html",
    line: 4,
    col: 1,
    selectorHint: "img.hero",
    severity: "bloquant",
    message: "Images must have alternative text (axe: image-alt)",
    remediation: "Verified at render time by axe-core; fix the cited element.",
    msg: { id: "dyn-remediation", params: { message: "Images must have alternative text (axe: image-alt)" } },
    snippet: '<img class="hero">',
    ...over,
  });

  it("takes the correction of the engine's rule that asks the same question", () => {
    expect(fixesOf([found({})], "en")).toMatchObject([{ kind: "rule", text: expect.stringContaining("alt=") }]);
  });

  it("gives the threshold to reach for a contrast, which needs no knowledge of the page", () => {
    const [fix] = fixesOf([found({ ruleId: "axe:color-contrast", criteriaId: "3.2", normativeRef: "3.2.1" })], "en");
    expect(fix).toMatchObject({ kind: "rule", text: expect.stringContaining("4.5:1, or 3:1") });
  });

  it("asks a person when no rule of the engine does, or when several could be meant", () => {
    for (const ruleId of ["axe:aria-command-name", "dyn-hover"]) {
      const [fix, ...more] = fixesOf([found({ ruleId }), found({ ruleId, selectorHint: "p.note" })], "fr");
      expect(more).toEqual([]);
      expect(fix).toMatchObject({ kind: "review", text: expect.stringContaining("`img.hero`, `p.note`") });
    }
  });

  it("the question of an adjudicator's defect is not hidden by the correction of another one", () => {
    const agent = found({ ruleId: "agent:1.1", criteriaId: "1.1", normativeRef: "1.1.5", msg: undefined });
    expect(fixesOf([found({}), agent], "en").map((f) => f.kind)).toEqual(["rule", "review"]);
    // Unless the engine found that very defect on that very element.
    const proven = { ...agent, proofs: [{ ruleId: "img-alt-missing", selector: "img.hero", message: "no alt" }] };
    expect(fixesOf([proven], "en").map((f) => f.kind)).toEqual(["rule"]);
  });

  it("a recommendation without a correction asks nothing", () => {
    expect(fixesOf([found({ ruleId: "agent:1.1", advisory: true, msg: undefined })], "en")).toEqual([]);
  });
});

describe("the corrections of a component", () => {
  const { audit } = auditPages(FAULTY, { axe: true });

  it("come after its plan, in the report and in its ticket", () => {
    const faulty = audit();
    const md = renderPackReport(faulty, loadPack("rgaa"), "fr");
    expect(md.indexOf("**Plan de correction**")).toBeGreaterThan(0);
    expect(md.indexOf("**Plan de correction**")).toBeLessThan(md.indexOf("**Corrections propres à chaque défaut**"));
    expect(md.indexOf("**Corrections propres à chaque défaut**")).toBeLessThan(md.indexOf("**Correction attendue**"));
  });

  it("ask for no second announcement, no bare lang and no second link", () => {
    for (const lang of ["fr", "en"] as const) {
      const fixes = rootCauses(audit(), "rgaa").causes.flatMap((cause) => causeCorrections(cause, lang).flatMap((c) => c.fixes));
      expect(fixes.length).toBeGreaterThan(3);
      for (const fix of fixes) expect(fix).not.toMatch(/\blang\b/);
      // The linked image of a card: one link, and nothing said twice.
      const link = fixes.find((f) => /destination/.test(f))!;
      expect(link).toContain(lang === "fr" ? 'gardez alt="" sur l\'image' : 'keep alt="" on the image');
      expect(link).toContain(lang === "fr" ? "réunissez les deux en un seul lien" : "merge the two into one link");
    }
  });

  it("ask first whether a text in another language is to be translated", () => {
    const label = { ruleId: "agent:8.7", criteriaId: "8.7", normativeRef: "8.7.1", selectorHint: "button.menu", file: "a.html", line: 2 } as Finding;
    expect(fixesOf([label], "fr")[0]!.text).toContain("ce texte doit-il être traduit, ou est-il bien écrit dans une autre langue");
    expect(fixesOf([label], "en")[0]!.text).toContain("should this text be translated");
  });

  it("applied, leave no defect behind and create none", () => {
    const failing = (pages: Record<string, string>): string[] =>
      finalVerdicts(auditPages(pages).audit(), "rgaa").flatMap((v) => (v.status === "NC" ? [v.id] : []));
    const before = failing({ home: FAULTY.home });
    const after = failing({ home: FIXED.home });
    expect(before.length).toBeGreaterThan(3);
    expect(after.filter((id) => !before.includes(id))).toEqual([]);
    // One link a card, none inside another control, and no alternative that repeats it.
    expect(FIXED.home).not.toMatch(/<(a|button)\b[^>]*>(?:(?!<\/\1>).)*<(?:a|button)\b/s);
    const rules = auditPages({ home: FIXED.home })
      .audit()
      .findings.map((f) => f.ruleId);
    expect(rules.filter((r) => /nested|alt|link|redundant/.test(r))).toEqual([]);
  });
});
