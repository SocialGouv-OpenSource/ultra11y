// #116 — `report --json` must say what the report says (#110's promise). Under a pack it emitted
// the WCAG core's `conformancePct` (e.g. 90) above a document headlining its own conformity rate
// (e.g. 2 % = 2 ÷ 102), and echoed the raw `--standard` flag instead of the resolved key. Since
// #243 both say that no rate is available until named humans validated the grid.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { runAudit } from "../src/audit.js";
import { jsonRates, type JsonRates } from "../src/report.js";
import { ruled, threePages } from "./validated-audit.js";

const FIX = new URL("./fixtures/", import.meta.url).pathname;
const BIN = new URL("../scripts/ultra11y.mjs", import.meta.url).pathname;
const audit = runAudit({ inputs: [`${FIX}non-conforming/bad.html`] });

const dir = mkdtempSync(join(tmpdir(), "u11y-report-json-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const write = (name: string, doc: unknown): string => {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(doc));
  return path;
};
const diagnosis = write("audit.json", audit);
const human = ruled(threePages());
const validated = write("validated.json", human);

interface ReportJson extends JsonRates {
  path: string;
  standard: string;
}
const cliReport = (input: string, ...flags: string[]): ReportJson => {
  const out = mkdtempSync(join(dir, "out-"));
  return JSON.parse(execFileSync("node", [BIN, "report", "--in", input, "--lang", "fr", "--out", out, "--json", ...flags], { encoding: "utf8" })) as ReportJson;
};

describe("report --json carries what the pack report prints (#116)", () => {
  it("has no rate for a diagnosis, and the document says the same", () => {
    const j = cliReport(diagnosis, "--standard", "rgaa");
    expect(j).toMatchObject(jsonRates(audit, "rgaa"));
    expect(j.conformanceRatePct).toBeNull();
    expect(j.automaticPassRatePct).not.toBe(audit.automaticPassRatePct); // the pack's criteria, not the core's
    expect(readFileSync(j.path, "utf8")).toContain("non validé — taux indisponible");
  });

  it("is the number and the operands the validated report headlines", () => {
    const j = cliReport(validated, "--standard", "rgaa");
    const c = j.conformity;
    if (c.status !== "available") throw new Error("the fixture must be validated");
    expect(j.conformanceRatePct).toBe(c.pct);
    expect(readFileSync(j.path, "utf8")).toContain(`${c.pct}% — critères validés ÷ critères applicables (${c.validated} ÷ ${c.applicable})`);
  });

  it("names the resolved standard key, not the raw flag", () => {
    expect(cliReport(diagnosis, "--standard", "RGAA").standard).toBe("rgaa");
  });

  it("is the RGAA rate by default: no flag, the same numbers as --standard rgaa (#194)", () => {
    const j = cliReport(diagnosis);
    expect(j.standard).toBe("rgaa");
    expect(j).toMatchObject(jsonRates(audit, "rgaa"));
  });

  it("never publishes a WCAG rate: --standard wcag exits 2", () => {
    expect(() => cliReport(diagnosis, "--standard", "wcag")).toThrow();
  });
});
