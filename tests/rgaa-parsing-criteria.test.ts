// RGAA 8.1 AND 8.2 AFTER WCAG DROPPED 4.1.1 PARSING (#246).
//
// WCAG considers 4.1.1 satisfied for HTML and WCAG 2.2 removed it; the published RGAA 4.1.2 still
// carries both criteria. Three things are pinned here: the decision is DATA of the pack, shown to
// both AI phases; each criterion is decided on its own on every surface; and a duplicated id stays
// a syntax defect unless it demonstrably breaks a name, which is then charged to the functional
// test with the concrete effect.
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { applyAdjudication, buildAdjudicationWorklist, formatAdjudication, type AdjudicationItem } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { formatPackCriterion } from "../src/criteria.js";
import { attributePages, derivePages } from "../src/pages.js";
import { pageCriterionRows } from "../src/pages-report.js";
import { tallyRows } from "../src/rates.js";
import { packReportGroups, renderPackReport, reportTotals } from "../src/report.js";
import { parseSource } from "../src/parse/source.js";
import { runRules } from "../src/rules/registry.js";
import { PAGES_DIR, SNAPSHOT_VERSION, writeSnapshot } from "../src/snapshot.js";
import { classifySc, validatePack } from "../src/standards/validate.js";
import { derivePackResults, getCriterion, loadPack } from "../src/standards/index.js";
import { buildWorklist, formatWorklist, writeWorklist } from "../src/verify.js";
import type { AuditResult, PageScope } from "../src/types.js";
import { citing } from "./clearing.js";

const roots: string[] = [];
const tmp = (): string => {
  const root = mkdtempSync(join(tmpdir(), "u11y-parsing-"));
  roots.push(root);
  return root;
};
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

const DOCTYPE = "<!DOCTYPE html>";
const TWIN_IDS = '<p id="bloc">Un</p><p id="bloc">Deux</p>';
const UNIQUE_IDS = '<p id="bloc-1">Un</p><p id="bloc-2">Deux</p>';
interface Page {
  id: string;
  doctype: string;
  body: string;
}
function capture(pages: Page[]): { audit: AuditResult; cwd: string } {
  const cwd = tmp();
  for (const p of pages)
    writeSnapshot(cwd, {
      meta: { v: SNAPSHOT_VERSION, id: p.id, name: p.id, url: `https://example.test/${p.id}`, doctype: p.doctype },
      dom: `<html lang="fr"><head><title>Page de test</title></head><body><main><h1>Titre</h1>${p.body}</main></body></html>`,
    });
  return { audit: runAudit({ inputs: [join(cwd, PAGES_DIR)] }), cwd };
}
const pack = loadPack("rgaa");
const row = (audit: AuditResult, id: string) => derivePackResults(audit, "rgaa").find((r) => r.id === id)!;

describe("the normative decision on 8.1 and 8.2 is data, not a model's choice", () => {
  it("covers exactly the criteria whose WCAG mapping includes a removed success criterion", () => {
    const concerned = pack.criteria.filter((c) => c.wcag.some((sc) => classifySc(sc) === "removed")).map((c) => c.id);
    expect(concerned).toEqual(["8.1", "8.2"]);
    expect(pack.criteria.filter((c) => c.normativeTreatment).map((c) => c.id)).toEqual(concerned);
  });

  it("cites the official source, its version and the date it was checked", () => {
    for (const id of ["8.1", "8.2"]) {
      const n = getCriterion(pack, id)!.normativeTreatment!;
      expect(n.source).toBe("https://accessibilite.numerique.gouv.fr/methode/criteres-et-tests/");
      expect(n.version).toBe(`RGAA ${pack.baseVersion}`);
      expect(n.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const lang of ["fr", "en"]) {
        expect(n.decision[lang]).toBeTruthy();
        expect(n.rationale[lang]).toBeTruthy();
        expect(n.difference[lang]).toContain("4.1.1");
      }
    }
  });

  it("keeps both criteria and every one of their official tests", () => {
    expect(Object.keys(getCriterion(pack, "8.1")!.tests!)).toEqual(["1", "2", "3"]);
    expect(Object.keys(getCriterion(pack, "8.2")!.tests!)).toEqual(["1"]);
  });

  it("refuses a treatment with no source, version or date", () => {
    const broken = structuredClone(pack);
    broken.criteria.find((c) => c.id === "8.1")!.normativeTreatment = { decision: { fr: "x" } } as never;
    const errors = validatePack(broken)
      .issues.filter((i) => i.severity === "error")
      .map((i) => i.path);
    for (const field of ["version", "source", "checkedOn", "rationale", "difference"])
      expect(
        errors.some((p) => p.endsWith(`normativeTreatment.${field}`)),
        field,
      ).toBe(true);
  });

  it("is in the criteria lookup, in both languages, and absent from a criterion it does not concern", () => {
    for (const lang of ["fr", "en"] as const) {
      const n = getCriterion(pack, "8.2")!.normativeTreatment!;
      const text = formatPackCriterion(pack, getCriterion(pack, "8.2")!, lang);
      for (const part of [n.decision[lang]!, n.rationale[lang]!, n.difference[lang]!, n.source, n.checkedOn]) expect(text).toContain(part);
    }
    expect(formatPackCriterion(pack, getCriterion(pack, "8.3")!, "fr")).not.toContain("Traitement normatif");
  });

  it("is in the adjudication brief of each criterion", () => {
    const items = buildAdjudicationWorklist(capture([{ id: "a", doctype: DOCTYPE, body: UNIQUE_IDS }]).audit, { standard: "rgaa" });
    for (const id of ["8.1", "8.2"])
      for (const lang of ["fr", "en"] as const) {
        const brief = formatAdjudication(
          items.filter((i) => i.criteriaId === id),
          lang,
          "rgaa",
          { preamble: false },
        );
        expect(brief).toContain(getCriterion(pack, id)!.normativeTreatment!.decision[lang]!);
      }
  });

  it("is in the verification worklist, in the prose and in the JSON a refuter reads", () => {
    const { audit } = capture([{ id: "a", doctype: "", body: TWIN_IDS }]);
    const items = buildWorklist(renderPackReport(audit, pack, "fr"), "rgaa");
    expect(items.map((i) => i.criteriaId)).toEqual(expect.arrayContaining(["8.1", "8.2"]));
    const decision = (id: string) => getCriterion(pack, id)?.normativeTreatment?.decision.fr;
    expect(formatWorklist(items, false, "rgaa", "fr")).toContain(decision("8.2"));
    const todo = JSON.parse(readFileSync(writeWorklist(items, tmp(), false, "rgaa", "fr").todoPath, "utf8")) as typeof items;
    for (const it of todo) {
      if (decision(it.criteriaId)) expect(it.normativeTreatment).toContain(decision(it.criteriaId));
      else expect(it.normativeTreatment).toBeUndefined();
    }
  });

  it("is in the generated documentation", () => {
    for (const ref of ["rgaa-automation.md", "adjudication.md"]) {
      const text = readFileSync(join(import.meta.dirname, "..", "skills", "ultra11y", "references", ref), "utf8");
      expect(text, ref).toContain(getCriterion(pack, "8.1")!.normativeTreatment!.decision.fr!);
    }
  });
});

describe("8.1 and 8.2 are decided independently on every surface", () => {
  const cases = [
    { name: "neither", doctype: DOCTYPE, body: UNIQUE_IDS, nc: [] },
    { name: "8.1 alone", doctype: "", body: UNIQUE_IDS, nc: ["8.1"] },
    { name: "8.2 alone", doctype: DOCTYPE, body: TWIN_IDS, nc: ["8.2"] },
    { name: "both", doctype: "", body: TWIN_IDS, nc: ["8.1", "8.2"] },
  ];
  const statuses = (audit: AuditResult) => Object.fromEntries(["8.1", "8.2"].map((id) => [id, row(audit, id).status]));
  const totals = (audit: AuditResult) => reportTotals(packReportGroups(audit, pack, "fr"));
  const baseline = totals(capture([{ id: "a", doctype: DOCTYPE, body: UNIQUE_IDS }]).audit);

  for (const c of cases)
    it(`${c.name} non-conforming: grid, worklist, fold and counts`, () => {
      const { audit, cwd } = capture([{ id: "a", doctype: c.doctype, body: c.body }]);
      const open = ["8.1", "8.2"].filter((id) => !c.nc.includes(id));
      for (const id of c.nc) expect(row(audit, id).status, id).toBe("NC");
      for (const id of open) expect(row(audit, id).status, id).toBe("manual");

      const items = buildAdjudicationWorklist(audit, { standard: "rgaa" });
      expect(items.map((i) => i.criteriaId).filter((id) => id === "8.1" || id === "8.2")).toEqual(open);

      expect(totals(audit).nc - baseline.nc).toBe(c.nc.length);
      expect(baseline.manual - totals(audit).manual).toBe(c.nc.length);

      // Ruling the one left open decides it and it alone.
      for (const id of open) {
        const ruled = items.map((i): AdjudicationItem => {
          if (i.criteriaId !== id) return i;
          expect(i.evidence.length, `${id} reaches the adjudicator with evidence`).toBeGreaterThan(0);
          return { ...i, verdict: "C", justification: "vérifié sur la capture", citations: citing(i, i.evidence[0]!) } as AdjudicationItem;
        });
        const folded = applyAdjudication(
          audit,
          { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: "2026-12-15", items: ruled },
          { cwd },
        );
        expect(statuses(folded.audit), folded.issues.join("\n")).toEqual({ ...statuses(audit), [id]: "C" });
        expect(totals(folded.audit).nc).toBe(totals(audit).nc);
      }
    });

  it("keeps each defect on the page that carries it", () => {
    const { audit } = capture([
      { id: "sans-doctype", doctype: "", body: UNIQUE_IDS },
      { id: "id-double", doctype: DOCTYPE, body: TWIN_IDS },
      { id: "saine", doctype: DOCTYPE, body: UNIQUE_IDS },
    ]);
    const ids = ["sans-doctype", "id-double", "saine"];
    const scope = ids.map((id): PageScope => ({ id, name: id, url: `https://example.test/${id}`, sources: [], basis: "snapshot" }));
    attributePages(audit, scope);
    const pages = derivePages(audit, scope);
    const view = (id: string) => {
      const rows = pageCriterionRows(audit, pages.find((p) => p.id === id)!, "rgaa", "fr");
      return { status: ["8.1", "8.2"].map((c) => rows.find((r) => r.id === c)!.status), nc: tallyRows(rows).nc };
    };
    const clean = view("saine").nc;
    expect(view("sans-doctype")).toEqual({ status: ["NC", "manual"], nc: clean + 1 });
    expect(view("id-double")).toEqual({ status: ["manual", "NC"], nc: clean + 1 });
    expect(view("saine").status).toEqual(["manual", "manual"]);
  });
});

describe("a duplicated id is a functional defect only where its effect is demonstrated", () => {
  const findings = (body: string) =>
    runRules(parseSource(`${DOCTYPE}<html lang="fr"><head><title>Page de test</title></head><body><main><h1>Titre</h1>${body}</main></body></html>`, "p.html"));
  const audited = (body: string) => capture([{ id: "a", doctype: DOCTYPE, body }]).audit;
  const message = (body: string, ruleId: string) => findings(body).find((f) => f.ruleId === ruleId)?.message ?? "";

  it("two unused identical ids are an 8.2 defect and nothing else", () => {
    const audit = audited(TWIN_IDS);
    const hit = derivePackResults(audit, "rgaa").filter((r) => [...r.findings, ...(r.candidateFindings ?? [])].some((f) => f.message.includes("bloc")));
    expect(hit.map((r) => r.id)).toEqual(["8.2"]);
    // The internal WCAG core keys the same finding on 4.1.2 and raises nothing more.
    expect(audit.findings.filter((f) => f.criteriaId === "4.1.2").map((f) => f.ruleId)).toEqual(["duplicate-id"]);
  });

  const TWO_FIELDS = '<label for="q">Rechercher</label><input id="q" name="a"><p>Suite</p><input id="q" name="b">';

  it("a label captured by the first holder of the id leaves the second field with none: 11.1.1", () => {
    const audit = audited(TWO_FIELDS);
    expect(row(audit, "8.2").status).toBe("NC");
    const r = row(audit, "11.1");
    expect(r.status).toBe("NC");
    expect(r.findings.map((f) => f.ruleId)).toEqual(["control-label-missing"]);
    expect(r.findings[0]!.snippet).toContain('name="b"');
    expect(r.findings[0]!.message).toContain('id="q"');
    expect(r.findings[0]!.message).toContain("Rechercher");
    expect(row(audit, "7.1").candidateFindings ?? []).toEqual([]);
  });

  it("…a wrapping label whose `for` names the duplicated id goes to the first field too", () => {
    const twice = '<label for="q">Rechercher <input id="q"></label><label for="q">Rechercher <input id="q"></label>';
    expect(findings(twice).filter((f) => f.ruleId === "control-label-missing")).toHaveLength(1);
  });

  it.each([
    ["distinct ids and labels", '<label for="q1">Rechercher</label><input id="q1"><label for="q2">Filtrer</label><input id="q2">'],
    ["the second field has its own aria-label", '<label for="q">Rechercher</label><input id="q"><input id="q" aria-label="Filtrer">'],
    ["the second field has its own title", '<label for="q">Rechercher</label><input id="q"><input id="q" title="Filtrer">'],
    ["the second field is wrapped by its own label", '<label for="q">Rechercher</label><input id="q"><label>Filtrer <input id="q"></label>'],
    ["the duplicate is hidden from everyone", '<label for="q">Rechercher</label><input id="q"><div hidden><input id="q"></div>'],
    ["the duplicate sits in an inert template", '<label for="q">Rechercher</label><input id="q"><template><input id="q"></template>'],
    ["the duplicated id carries no label at all", '<label for="q">Rechercher</label><input id="q"><p id="z">a</p><p id="z">b</p>'],
  ])("stays silent under 11.1 when %s", (_name, body) => {
    expect(findings(body).map((f) => f.ruleId)).not.toContain("control-label-missing");
  });

  it("a field's aria-labelledby reaching an empty first holder is an 11.1 defect that names the cause", () => {
    const body = '<span id="n"></span><span id="n">Montant</span><input aria-labelledby="n">';
    expect(row(audited(body), "11.1").status).toBe("NC");
    expect(message(body, "control-label-missing")).toContain("Montant");
  });

  it("a dialog named by another element's title is a 7.1 signal carrying both texts", () => {
    const dialogs =
      '<div role="dialog" aria-labelledby="t"><h2 id="t">Connexion</h2></div><div role="dialog" aria-labelledby="t"><h2 id="t">Supprimer le compte</h2></div>';
    const r = row(audited(dialogs), "7.1");
    const hit = (r.candidateFindings ?? []).filter((f) => f.ruleId === "aria-ref-missing-id");
    expect(hit).toHaveLength(1);
    expect(hit[0]!.message).toContain("Connexion");
    expect(hit[0]!.message).toContain("Supprimer le compte");
    expect(row(audited(dialogs.replace('<h2 id="t">S', '<h2 id="t2">S').replace(/t"(?=><h2 id="t2)/, 't2"')), "7.1").candidateFindings ?? []).toEqual([]);
  });

  it("a button whose reference reaches an empty first holder is a 7.1 defect that names the cause", () => {
    const body = '<span id="n"></span><span id="n">Fermer</span><button type="button" aria-labelledby="n"></button>';
    const r = row(audited(body), "7.1");
    expect(r.status).toBe("NC");
    expect((r.candidateFindings ?? []).map((f) => f.message).join()).toContain("Fermer");
  });

  it.each([
    [
      "a reference that still reaches the intended text",
      '<span id="n">Fermer</span><span id="n">Fermer</span><button type="button" aria-labelledby="n"></button>',
    ],
    ["a name that comes from the content", '<span id="n"></span><span id="n">Fermer</span><button type="button" aria-labelledby="n">Fermer</button>'],
    ["an error holder that is legitimately empty", '<label for="q">Nom</label><input id="q" aria-describedby="e"><p id="e"></p><p id="e">Erreur</p>'],
  ])("stays silent under 7.1 on %s", (_name, body) => {
    expect(findings(body).map((f) => f.ruleId)).not.toContain("aria-ref-missing-id");
  });
});
