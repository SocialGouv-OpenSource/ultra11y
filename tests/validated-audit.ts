// Synthetic audits for the surfaces that may only publish a conformity rate from a complete
// human validation (src/conformity.ts): the same three captured pages, ruled — or not — by
// whoever the test says.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runAudit } from "../src/audit.js";
import type { AvailableConformity } from "../src/conformity.js";
import { attributePages, derivePages, pageScopesFrom, pageView } from "../src/pages.js";
import { conformanceRate } from "../src/rates.js";
import { PAGES_DIR, readSnapshots } from "../src/snapshot.js";
import { derivePackResults, loadPack } from "../src/standards/index.js";
import type { AuditResult, Auditor, Finding, PackCriterionAdjudication, PackPageAdjudication } from "../src/types.js";

export const AUDITOR: Auditor = { name: "Auditor One", organisation: "Example Audits" };

/** Three captured pages that fail differently, so their rates differ: the home page lacks its
 *  language (RGAA 8.3) and its title (RGAA 8.5), the contact page its title, the help page
 *  neither. Snapshots, not sources: a page judged on its source cannot be conforming by silence. */
export function threePages(): AuditResult {
  const root = mkdtempSync(join(tmpdir(), "u11y-three-pages-"));
  const pages = [
    { id: "accueil", lang: false, title: false },
    { id: "contact", lang: true, title: false },
    { id: "aide", lang: true, title: true },
  ];
  const doms = pages.map((p) => {
    const dir = join(root, PAGES_DIR, p.id);
    mkdirSync(dir, { recursive: true });
    const url = `https://exemple.fr/${p.id}`;
    writeFileSync(join(dir, "meta.json"), JSON.stringify({ v: 1, id: p.id, name: p.id[0]!.toUpperCase() + p.id.slice(1), url }));
    writeFileSync(
      join(dir, "dom.html"),
      `<!-- ultra11y:capture v=1 page=${p.id} url=${url} -->\n<!doctype html><html${p.lang ? ' lang="fr"' : ""}><head>${p.title ? "<title>Page</title>" : ""}</head><body><main><h1>Page</h1><p>Texte</p></main></body></html>\n`,
    );
    return join(dir, "dom.html");
  });
  const audit = runAudit({ inputs: doms });
  audit.scope.pages = pageScopesFrom(readSnapshots(root));
  attributePages(audit, audit.scope.pages);
  rmSync(root, { recursive: true, force: true });
  return audit;
}

type Ruler = Pick<PackCriterionAdjudication, "decidedBy" | "auditor"> | undefined;
export const BY_HUMAN: Ruler = { decidedBy: "human", auditor: AUDITOR };
export const BY_AGENT: Ruler = { decidedBy: "agent" };

/** The audit with every RGAA criterion ruled, page by page: the engine's non-conformities are
 *  confirmed where it found them, and everything else conforms. `who` names the ruler of each
 *  criterion; `undefined` leaves it to the engine. */
export function ruled(audit: AuditResult, who: (id: string) => Ruler = () => BY_HUMAN): AuditResult {
  const pages = derivePages(audit, audit.scope.pages ?? []).map((page) => ({
    id: page.id,
    rows: new Map(derivePackResults(pageView(audit, page), "rgaa").map((row) => [row.id, row])),
  }));
  const criteria = derivePackResults(audit, "rgaa").flatMap((row): PackCriterionAdjudication[] => {
    const ruler = who(row.id);
    if (!ruler) return [];
    if (row.status !== "NC") return [{ id: row.id, status: row.inapplicable ? "NA" : "C", justification: "Checked on every page.", findings: [], ...ruler }];
    const outcomes = pages.map(({ id, rows }): [string, PackPageAdjudication] => {
      const here = rows.get(row.id);
      return here?.status === "NC"
        ? [id, { status: "NC", justification: "Confirmed on this page.", findings: here.findings }]
        : [id, { status: "C", justification: "Checked on this page." }];
    });
    return [{ id: row.id, status: "NC", justification: "Confirmed.", findings: row.findings, pages: Object.fromEntries(outcomes), ...ruler }];
  });
  return { ...audit, packAdjudication: { standard: "rgaa", criteria } };
}

/** The eligibility answer of a validated audit with this grid, for the tests of the arithmetic. */
export function validated(tally: { c: number; nc: number; na: number; manual: number }): AvailableConformity {
  const { pct, validated, applicable, na, total } = conformanceRate(tally);
  return {
    status: "available",
    validation: "validated",
    pct: pct!,
    validated,
    applicable,
    na,
    scope: { criteria: total, pages: [{ id: "accueil", name: "Accueil", url: "https://exemple.fr/accueil" }] },
    date: "2026-01-01",
    auditors: [AUDITOR],
  };
}

type Verdict = "C" | "NC" | "NA";
/** One page of a hand-written human grid: the criteria it fails and those with no subject on it;
 *  every other criterion conforms. `stateOf` makes it a journey state of another page. */
export interface GridPage {
  id: string;
  nc?: string[];
  na?: string[];
  stateOf?: string;
}

/** A complete grid written by a named human, page by page, over an engine that found nothing:
 *  the arithmetic of the rates, with no detection in the way. The run-wide verdict is what the
 *  fold requires of it — NC when one page or state fails, NA when none carries the subject. */
export function humanGrid(grid: GridPage[]): AuditResult {
  const audit = threePages();
  const url = (id: string) => `https://exemple.fr/${id}`;
  const verdict = (page: GridPage, id: string): Verdict => (page.nc?.includes(id) ? "NC" : page.na?.includes(id) ? "NA" : "C");
  const finding = (id: string, page: string): Finding => ({
    ruleId: `agent:${id}`,
    criteriaId: id,
    file: `.ultra11y/pages/${page}/dom.html`,
    line: 1,
    col: 1,
    selectorHint: "main",
    severity: "majeur",
    message: "Confirmed failure.",
    remediation: "Fix it.",
    snippet: "<main>",
    page,
  });
  const criteria = loadPack("rgaa").criteria.map(({ id }): PackCriterionAdjudication => {
    const verdicts = grid.map((page) => verdict(page, id));
    const pages = grid.map((page, i): [string, PackPageAdjudication] => [
      page.id,
      { status: verdicts[i]!, justification: "Checked here.", ...(verdicts[i] === "NC" ? { findings: [finding(id, page.id)] } : {}) },
    ]);
    const status = verdicts.includes("NC") ? "NC" : verdicts.includes("C") ? "C" : "NA";
    const findings = pages.flatMap(([, outcome]) => outcome.findings ?? []);
    return { id, status, justification: "Checked on every page.", findings, pages: Object.fromEntries(pages), ...BY_HUMAN };
  });
  const states = grid.filter((page) => page.stateOf);
  return {
    ...audit,
    criteria: audit.criteria.map((c) => (c.status === "NC" ? { ...c, status: "C" as const, findings: [] } : c)),
    findings: [],
    packFindings: [],
    scope: {
      ...audit.scope,
      pagesAudited: undefined,
      pageSubjects: undefined,
      pages: grid.map((page) => ({ id: page.id, name: page.id, url: url(page.stateOf ?? page.id), basis: "snapshot" as const })),
      sample: { pages: grid.filter((page) => !page.stateOf).map(({ id }) => ({ id, name: id, url: url(id) })) },
      journeys: {
        manifest: ".ultra11y/journey-runs.json",
        journeys: states.map((page) => ({
          name: page.id.replace(/-\d\d$/, ""),
          file: ".ultra11y/journeys/j.json",
          keyboard: false,
          status: "done" as const,
          steps: [{ n: Number(page.id.slice(-2)), action: "click", label: "click", status: "done" as const, page: page.id }],
        })),
      },
    },
    packAdjudication: { standard: "rgaa", criteria },
  };
}
