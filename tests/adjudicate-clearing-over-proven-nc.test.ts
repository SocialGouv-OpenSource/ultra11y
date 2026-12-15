// A CLEARING VERDICT DOES NOT ERASE A NON-CONFORMITY THE ENGINE PROVED.
//
// Under a pack, the worklist hands an engine-proven NC back to the adjudicator when some page
// cells are still open: the deterministic finding settles the run and the page it fired on,
// and the verdict is asked for the other pages. Folded run-wide, an agent `C` replaced the
// proof: found by the full-audit e2e run (tests/full-audit.e2e.test.ts), where an unlabelled
// email field on the contact page vanished from the report, the grid and the contact page's
// own sheet once 11.1 was ruled `C` for the rest of the site.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type AdjudicationFile, applyAdjudication, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { loadReference } from "../scripts/reference-corpus.mjs";
import { PAGES_DIR } from "../src/snapshot.js";
import { derivePackResults } from "../src/standards/index.js";
import type { AuditResult } from "../src/types.js";

const dir = mkdtempSync(join(tmpdir(), "u11y-clear-nc-"));
const PAGE = join(dir, "contact.html");
writeFileSync(
  PAGE,
  `<!doctype html><html lang="fr"><head><title>Contact</title></head><body><main>
<h1>Contact</h1>
<form><p>Adresse électronique</p><input type="email" name="courriel"><button type="submit">Envoyer</button></form>
</main></body></html>`,
);

const withVerdict = (audit: AuditResult, status: "C" | "NA" | "NC"): AuditResult => ({
  ...audit,
  packAdjudication: {
    standard: "rgaa",
    criteria: [
      {
        id: "11.1",
        status,
        justification: "Every other field has a label.",
        findings: [],
        decidedBy: "agent",
      },
    ],
  },
});

describe("an agent verdict over an engine-proven NC", () => {
  const audit = runAudit({ inputs: [PAGE] });
  const engine = derivePackResults(audit, "rgaa").find((c) => c.id === "11.1")!;

  it("starts from a deterministic NC (the precondition of this file)", () => {
    expect(engine.status).toBe("NC");
    expect(engine.findings.some((f) => !f.advisory && !f.ruleId.startsWith("agent:"))).toBe(true);
  });

  it.each(["C", "NA"] as const)("keeps the NC and its engine findings when the verdict is %s", (status) => {
    const folded = derivePackResults(withVerdict(audit, status), "rgaa").find((c) => c.id === "11.1")!;
    expect(folded.status).toBe("NC");
    expect(folded.findings.map((f) => f.ruleId)).toEqual(engine.findings.map((f) => f.ruleId));
    expect(folded.decidedBy).toBeUndefined();
  });

  it("still applies the clearing verdict where the view carries no proof (another page)", () => {
    const clean = {
      ...audit,
      findings: [],
      criteria: audit.criteria.map((c) => ({ ...c, findings: [], status: c.status === "NC" ? ("C" as const) : c.status })),
    };
    const folded = derivePackResults(withVerdict(clean, "C"), "rgaa").find((c) => c.id === "11.1")!;
    expect(folded.status).toBe("C");
    expect(folded.decidedBy).toBe("agent");
  });
});

// THE SAME EVIDENCE, FOUR DECISIONS (#264): the engine's finding, a first draft, the judge, and the
// reference. An insufficient contrast is a measure: whichever model drafts or judges, and whatever
// it answers, the measure and its verdict are those of the capture.
describe("a contrast measured as insufficient, replayed with contradictory verdicts", () => {
  const reference = loadReference();
  const cwd = join(reference.dir, "rendered", "b");
  const truth = reference.truths.find((t: { variant: string }) => t.variant === "b")!;
  const records = (audit: AuditResult) =>
    audit.findings.filter((f) => f.ruleId.startsWith("rendered-") && f.contrast).map((f) => ({ ...f.contrast, page: f.page, id: f.criteriaId }));
  const row = (audit: AuditResult, id: string) => derivePackResults(audit, "rgaa").find((c) => c.id === id)!;
  const ruled = (audit: AuditResult, id: string, status: "C" | "NA" | "NC" | "manual"): AuditResult =>
    ({
      ...audit,
      packAdjudication: { standard: "rgaa", criteria: [{ id, status, justification: "Looks readable to me.", findings: [], decidedBy: "agent" }] },
    }) as AuditResult;

  const state = runAudit({ inputs: [join(cwd, PAGES_DIR, reference.manifest.states.accueil!.capture)] });

  it("the same capture gives the same measures, each with its values, its threshold and its state", () => {
    const again = runAudit({ inputs: [join(cwd, PAGES_DIR, reference.manifest.states.accueil!.capture)] });
    expect(records(again)).toEqual(records(state));
    expect(again.scope.contrast).toEqual(state.scope.contrast);
    expect(records(state).map((m) => [m.id, m.state, m.ratio!.toFixed(3), m.threshold])).toEqual([
      ["1.4.3", reference.manifest.states.accueil!.capture, "3.452", 4.5],
      ...Array(2).fill(["1.4.11", reference.manifest.states.accueil!.capture, "1.412", 3]),
    ]);
  });

  for (const id of ["3.2", "3.3"]) {
    it.each(["C", "NA", "manual", "NC"] as const)(`${id}: stays NC, on the engine's own finding, when the verdict is %s`, (status) => {
      expect(truth.inventory[id]!.status).toBe("NC");
      const engine = row(state, id);
      const folded = row(ruled(state, id, status), id);
      expect([engine.status, folded.status]).toEqual(["NC", "NC"]);
      expect(folded.findings.filter((f) => f.contrast)).toEqual(engine.findings.filter((f) => f.contrast));
    });
  }

  it("through the real fold: a first draft and a judge that contradict each other change neither the measures nor the verdict", () => {
    const audit = runAudit({ inputs: [join(cwd, PAGES_DIR)] });
    const items = buildAdjudicationWorklist(audit, { standard: "rgaa", cwd }).filter((i) => ["3.2", "3.3"].includes(i.criteriaId));
    const decide = (verdict: "C" | "NA" | "manual"): AuditResult => {
      const file = {
        tool: "ultra11y",
        kind: "adjudication",
        schemaVersion: 2,
        standard: "rgaa",
        auditDate: audit.date,
        items: items.map((i) => ({
          ...i,
          verdict,
          justification: "The colours look sufficient on every page.",
          citations: i.evidence.slice(0, 1),
          ...(verdict === "manual" ? { reason: "undecidable" } : {}),
        })),
      } as unknown as AdjudicationFile;
      const folded = applyAdjudication(audit, file, { cwd });
      return folded.audit ?? audit;
    };
    for (const decision of [decide("C"), decide("NA"), decide("manual")]) {
      expect(records(decision)).toEqual(records(audit));
      for (const id of ["3.2", "3.3"]) expect(row(decision, id).status, id).toBe(truth.inventory[id]!.status);
    }
  });
});
