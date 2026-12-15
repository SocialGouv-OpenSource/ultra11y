// #156 — `verify --apply --json` printed one rate, `conformancePct`, and callers read it as THE
// rate of the adjudicated audit. It is an AUTOMATIC pass rate, frozen by design against
// judgements, so a fold that ruled a whole RGAA grid left it where it was. The payload says what
// it is (`automaticPassRatePct`) and carries the standard's own conformity beside it — the same
// object `report --json` carries, with no rate in it until named humans validated the grid (#243).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { type AdjudicationItem, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { main } from "../src/cli.js";
import { conformityStatus, runTally } from "../src/conformity.js";
import { automaticPassRate } from "../src/rates.js";
import { jsonRates } from "../src/report.js";
import { testRecord } from "../src/test-record.js";
import { derivePackResults } from "../src/standards/index.js";
import { citing, markupDecides } from "./clearing.js";

const BAD = new URL("./fixtures/non-conforming/bad.html", import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), "u11y-fold-rates-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

const audit = runAudit({ inputs: [BAD] });

describe("jsonRates", () => {
  it("under the core: the automatic pass rate, under its own name, and no conformity rate", () => {
    expect(jsonRates(audit, "wcag")).toMatchObject({
      automaticPassRatePct: audit.automaticPassRatePct,
      conformanceRatePct: null,
      conformity: { status: "unavailable", reason: "no-regulatory-rate" },
    });
  });

  it("under a pack: the pack's own automatic rate, its counts, and the conformity answer", () => {
    expect(jsonRates(audit, "rgaa")).toEqual({
      automaticPassRatePct: automaticPassRate(derivePackResults(audit, "rgaa")),
      conformanceRatePct: null,
      conformity: conformityStatus(audit, "rgaa"),
      criteria: { ...runTally(audit, "rgaa"), total: 106 },
      testRecord: testRecord(audit, "rgaa").summary,
    });
  });
});

describe("verify --apply --json", () => {
  it("names the automatic rate for what it is, and no conformity rate after an agent's fold", async () => {
    const input = join(dir, "audit.json");
    writeFileSync(input, JSON.stringify(audit));
    const items = buildAdjudicationWorklist(audit, { standard: "rgaa" })
      .filter((i) => !i.signals?.length && i.evidence.length && i.evidenceComplete !== false && markupDecides(i))
      .map((i) => ({ ...i, verdict: "C", justification: "vérifié sur le code", citations: citing(i, i.evidence[0]!) }) as AdjudicationItem);
    expect(items.length).toBeGreaterThan(0);
    const adjudication = join(dir, "adjudication.json");
    writeFileSync(adjudication, JSON.stringify({ tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: audit.date, items }));

    const out: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["verify", "--apply", adjudication, "--in", input, "--out", join(dir, "out"), "--json"])).toBe(0);
    const j = JSON.parse(out.join("\n"));

    expect(j).not.toHaveProperty("conformancePct");
    // Frozen against judgements: the agent's conformities do not move it.
    expect(j.automaticPassRatePct).toBe(automaticPassRate(derivePackResults(audit, "rgaa")));
    expect(j.criteria.c).toBeGreaterThan(runTally(audit, "rgaa").c);
    expect(j.conformanceRatePct).toBeNull();
    expect(j.conformity).toMatchObject({ status: "unavailable", humanDecided: 0 });
  });
});
