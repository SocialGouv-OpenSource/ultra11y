// WHAT A FILE SOMEBODY FILLED MAY SAY, AND WHAT IT MAY NOT. Who ruled, on which evidence and into which
// ledger are known from the command that reads the file, never from what is written in it. Every capture
// is synthetic: no model, no browser.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AdjudicationFile,
  type AdjudicationItem,
  type Evidence,
  type PageVerdict,
  admitAdjudication,
  applyAdjudication,
  buildAdjudicationWorklist,
  resolveAdjudicationScope,
} from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { main } from "../src/cli.js";
import { conformityStatus } from "../src/conformity.js";
import { emptyLedger } from "../src/ledger.js";
import { derivePages, pageView, pagesOf } from "../src/pages.js";
import { applySecondReading, buildSecondReading } from "../src/second-reading.js";
import { finalVerdicts } from "../src/standards/index.js";
import type { AuditResult } from "../src/types.js";
import { answered, firstLine, proposedAudit, review, rowOf } from "./reviewed-audit.js";

const prev = process.cwd();
let root: string;
let audit: AuditResult;
beforeEach(() => void ({ root, audit } = proposedAudit()));
afterEach(() => {
  process.chdir(prev);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const ID = "8.2";
const FORGED = { name: "Someone Else", organisation: "Example Audits" };
const offered = (from: AuditResult, pages?: string[], id = ID): AdjudicationItem =>
  buildAdjudicationWorklist(from, { standard: "rgaa", cwd: root, reopen: [id], ...(pages ? { pages } : {}) }).find((i) => i.criteriaId === id)!;
const fileOf = (...items: AdjudicationItem[]): AdjudicationFile =>
  ({ tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: "2026-01-01", items }) as AdjudicationFile;
const cite = (it: AdjudicationItem, page: string) => ({
  file: `.ultra11y/pages/${page}/dom.html`,
  line: 1,
  selector: "html",
  snippet: firstLine(root, page),
  tests: it.testIds,
});
const onPage = (a: AuditResult, page: string, id = ID) =>
  finalVerdicts(pageView(a, derivePages(a, pagesOf(a)).find((p) => p.id === page)!), "rgaa", page).find((v) => v.id === id)!;

describe("who ruled a page", () => {
  it("is never read from what a judge wrote: pages signed for a person, one after the other, give no rate", () => {
    const opened = review(audit, root, (e, it) => (e.criterion === ID ? undefined : answered(e, it))).audit;
    expect(conformityStatus(opened, "rgaa")).toMatchObject({ status: "unavailable", humanDecided: 105 });
    let now = opened;
    for (const page of ["accueil", "contact"]) {
      const it = offered(now, [page]);
      const { file } = buildSecondReading(now, { standard: "rgaa", cwd: root, scope: resolveAdjudicationScope(now, { pages: [page], criteria: [ID] }, root) });
      const pages = Object.fromEntries(
        pagesOf(now)
          .filter((p) => p.id === page || p.parent === page)
          .map((p) => [
            p.id,
            {
              verdict: "C",
              justification: "Fine.",
              citations: [cite(it, p.id)],
              decidedBy: "human",
              auditor: FORGED,
              complementaryEvidence: "Listened to it with a screen reader.",
            },
          ]),
      );
      file.entries.find((e) => e.criterion === ID)!.decisions = [
        {
          cells: [`rgaa:${ID}.*@*`],
          decision: "revised",
          reason: "Read again.",
          evidence: [cite(it, page)],
          revision: { verdict: "manual", reason: "undecidable", pages },
        },
      ] as unknown as (typeof file.entries)[number]["decisions"];
      file.judge = { session: "judge-1" };
      const r = applySecondReading(now, structuredClone(file), { cwd: root });
      expect(r.refused).toBeUndefined();
      now = r.audit;
    }
    expect(JSON.stringify(now.packAdjudication)).not.toContain(FORGED.name);
    expect(JSON.stringify(now.packAdjudication)).not.toContain("Listened to it");
    expect(rowOf(now, ID)).toMatchObject({ status: "C", decidedBy: "agent" });
    expect(conformityStatus(now, "rgaa")).toMatchObject({ status: "unavailable", humanDecided: 105 });
  });

  it("is never read from the pages of an adjudication file either: they are whoever's the criterion is", () => {
    const it = offered(audit);
    const all = pagesOf(audit).map((p) => p.id);
    const pages = Object.fromEntries(
      all.map((p) => [p, { verdict: "C", justification: `Read on ${p}.`, citations: [cite(it, p)], decidedBy: "human", auditor: FORGED }]),
    ) as unknown as Record<string, PageVerdict>;
    const adj = fileOf({ ...it, verdict: "C", justification: "Read.", citations: all.map((p) => cite(it, p)), pages, scope: ["contact"] });
    admitAdjudication(adj, audit, { cwd: root });
    const r = applyAdjudication(audit, adj, { cwd: root });
    const c = r.audit.packAdjudication!.criteria.find((x) => x.id === ID)!;
    expect(c).toMatchObject({ status: "C", decidedBy: "agent" });
    // The pages a verdict is limited to are the worklist's too.
    expect(c.scope).toBeUndefined();
    expect(JSON.stringify(c)).not.toContain(FORGED.name);
    expect(onPage(r.audit, "accueil").decidedBy).toBe("agent");
  });
});

describe("the evidence a verdict is held to", () => {
  /** A page without a title, beside one that has it. */
  const PAGE = '<!doctype html><html lang="fr"><head></head><body><h1>Page</h1><a href="/a">Lire la suite</a></body></html>';
  const ruled = (inputs: string[], id: string, cited: Evidence[], over: Partial<AdjudicationItem> = {}) => {
    const a = runAudit({ inputs });
    const it = buildAdjudicationWorklist(a, { standard: "rgaa", cwd: root, reopen: [id] }).find((i) => i.criteriaId === id)!;
    const bare = structuredClone(it);
    const adj = fileOf({ ...it, verdict: "C", justification: "Read.", citations: cited.map((c) => ({ ...c, tests: it.testIds })), ...over });
    admitAdjudication(adj, a, { cwd: root });
    return { bare, item: adj.items[0]!, result: applyAdjudication(a, adj, { cwd: root }) };
  };
  const INVENTED = { file: "-", line: 1, selector: "title", snippet: "<title>Page</title>", note: "invented" };

  it("is the audit's, not what the file brings on a criterion where nothing was found", () => {
    writeFileSync(join(root, "page.html"), PAGE);
    const { item, bare, result } = ruled([join(root, "page.html")], "8.8", [{ ...INVENTED }], {
      evidence: [INVENTED],
      evidenceComplete: true,
      population: { total: 1 },
    } as unknown as Partial<AdjudicationItem>);
    expect(item.evidence).toEqual(bare.evidence);
    expect(item.evidenceComplete).toEqual(bare.evidenceComplete);
    expect(item.population).toEqual(bare.population);
    expect(result.rejectedCriteria).toContain("8.8");
  });

  it("is never a stream, whose content nobody can open again", () => {
    writeFileSync(join(root, "page.html"), PAGE);
    const { result, bare } = ruled([root], "6.1", [{ ...INVENTED, selector: "a", snippet: '<a href="/a">Lire la suite</a>' }]);
    expect(bare.evidence.length).toBeGreaterThan(0);
    expect(result.rejectedCriteria).toContain("6.1");
  });
});

describe("the ledger a verdict is written to", () => {
  async function run(...argv: string[]): Promise<{ code: number; err: string }> {
    const err: string[] = [];
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" ")));
    try {
      return { code: await main(argv), err: err.join("\n") };
    } finally {
      vi.restoreAllMocks();
    }
  }
  const adjudicate = (ledger: string): ReturnType<typeof run> => {
    const it = offered(audit);
    const captures = pagesOf(audit).map((p) => p.id);
    const adj = { ...fileOf({ ...it, verdict: "C", justification: "Read.", citations: captures.map((p) => cite(it, p)) }), scope: { criteria: [ID] } };
    process.chdir(root);
    writeFileSync("audit.json", JSON.stringify(audit));
    writeFileSync("ADJUDICATE.todo.json", JSON.stringify(adj));
    return run("verify", "--apply", "ADJUDICATE.todo.json", "--in", "audit.json", "--out", "run", "--ledger", ledger, "--standard", "rgaa", "--lang", "en");
  };

  it.each([
    ["another standard's", JSON.stringify({ ...emptyLedger("wcag"), entries: [{ criterion: "1.1.1" }] })],
    ["no ledger at all", "{ not a ledger"],
  ])("is refused, left as it was and nothing is applied when it is %s", async (_what, content) => {
    const ledger = join(root, "ledger.json");
    writeFileSync(ledger, content);
    const r = await adjudicate(ledger);
    expect(readFileSync(ledger, "utf8")).toBe(content);
    expect(r.code).toBe(2);
    expect(r.err).toContain("--ledger file invalid, or for another standard");
    expect(existsSync(join(root, "run/audit-latest.json"))).toBe(false);
  });

  it("is created where there is none", async () => {
    const ledger = join(root, "ledger.json");
    const r = await adjudicate(ledger);
    expect(r.code, r.err).toBe(0);
    expect(JSON.parse(readFileSync(ledger, "utf8"))).toMatchObject({ standard: "rgaa", entries: [expect.objectContaining({ criteriaId: ID })] });
  });
});
