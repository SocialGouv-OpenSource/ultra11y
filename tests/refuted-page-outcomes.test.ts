// #287 — A REFUTED CONFORMITY LEAVES THE PAGE GRIDS TOO.
//
// Reproduced first, through the commands: a C with per-page outcomes (#197), refuted on review and
// pruned. The overall row went back to « to assess » while `pages`, left in place, won on every page
// sheet: the withdrawn conformity still read `C*` there.
//
// What a refutation covers is the pages its evidence sits on. The other pages keep the outcome they
// were given on their own evidence, and a non-conformity is never withdrawn by a refuted conformity.
//
// Every capture is synthetic: no browser, no model.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AdjudicationFile, type AdjudicationItem, type Evidence, type PageVerdict, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { main } from "../src/cli.js";
import { type LedgerEntry, type VerdictLedger, mergeLedger, pruneLedger } from "../src/ledger.js";
import { pruneRefuted } from "../src/refute.js";
import { PAGES_DIR } from "../src/snapshot.js";
import { unwrapAudit } from "../src/standards/document.js";
import type { AuditResult, PackCriterionAdjudication } from "../src/types.js";
import type { VerifyItem } from "../src/verify.js";
import { auditCaptures, wholeCapture, writeSnapshot } from "./complete-capture.js";

const ID = "11.2";
const NOTE = "the label does not say what to type";
/** `aide` renders the very field `contact` does; `tarifs` has another one. */
const LABELS: Record<string, string> = { contact: "Courriel", tarifs: "Code postal", aide: "Courriel" };
const dom = (page: string) =>
  [
    `<html lang="fr"><head><title>${page}</title></head><body><main><h1>${page}</h1>`,
    "<form>",
    `<label for="champ">${LABELS[page]}</label><input id="champ" type="text">`,
    "</form></main></body></html>",
  ].join("\n");

let root: string;
const prev = process.cwd();
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-refuted-pages-"));
  for (const page of Object.keys(LABELS)) writeSnapshot(root, wholeCapture(page, dom(page)));
  process.chdir(root);
});
afterEach(() => {
  process.chdir(prev);
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function cli(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const lo = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  const le = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" ")));
  const code = await main(argv);
  lo.mockRestore();
  le.mockRestore();
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const auditAt = (path: string): AuditResult => unwrapAudit(read(path)) as AuditResult;
const recordOf = (audit: AuditResult, id = ID): PackCriterionAdjudication => audit.packAdjudication!.criteria.find((c) => c.id === id)!;
const LEDGER = "ledger.json";

const open = (audit: AuditResult): AdjudicationItem => buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((i) => i.criteriaId === ID)!;
/** The field of a page, as its own capture holds it: what the worklist shows for this criterion. */
const field = (it: AdjudicationItem, page: string): Evidence => ({
  file: `${PAGES_DIR}/${page}/dom.html`,
  line: 4,
  selector: "input#champ",
  snippet: '<input id="champ" type="text">',
  tests: it.testIds,
});
const pageC = (it: AdjudicationItem, page: string): PageVerdict => ({
  verdict: "C",
  justification: `The label of ${page} names its field.`,
  citations: [field(it, page)],
});
const finding = (it: AdjudicationItem, page: string) => {
  const { tests: _tests, ...at } = field(it, page);
  return { ...at, message: `The label of ${page} is vague.`, normativeRef: "11.2.1" };
};

/** audit → verify --manual's file → fold, recording the ledger. */
async function fold(rule: (it: AdjudicationItem) => AdjudicationItem): Promise<void> {
  const audit = auditCaptures(".");
  writeFileSync("audit.json", JSON.stringify(audit));
  const adj: AdjudicationFile = {
    tool: "ultra11y",
    kind: "adjudication",
    schemaVersion: 2,
    standard: "rgaa",
    auditDate: "2026-01-01",
    items: [rule(open(audit))],
  };
  writeFileSync("adjudication.json", JSON.stringify(adj));
  const r = await cli("verify", "--apply", "adjudication.json", "--in", "audit.json", "--standard", "rgaa", "--out", "folded", "--ledger", LEDGER, "--json");
  const { applied, stillManual } = JSON.parse(r.out);
  expect(applied + stillManual, `${r.out}${r.err}`).toBe(1);
}

/** report → verify --report → the reviewer's verdicts → verify --apply --prune --ledger. */
async function trial(rule: (it: VerifyItem) => Partial<VerifyItem>): Promise<{ code: number; out: string; err: string }> {
  expect((await cli("report", "--in", "folded/audit-latest.json", "--standard", "rgaa", "--out", "folded")).code).toBe(0);
  const report = join("folded", readdirSync("folded").find((f) => /^rgaa-.*\.md$/.test(f))!);
  const common = ["--report", report, "--in", "folded/audit-latest.json", "--standard", "rgaa"];
  expect((await cli("verify", ...common, "--out", "trial", "--max-verify", "0")).code).toBe(0);
  const items = read<VerifyItem[]>("trial/VERIFY.todo.json");
  writeFileSync("trial/VERIFY.todo.json", JSON.stringify(items.map((it) => ({ ...it, verdict: "supported", note: "", ...rule(it) }))));
  return cli("verify", "--apply", "trial/VERIFY.todo.json", ...common, "--prune", "--ledger", LEDGER, "--out", "pruned", "--lang", "en");
}

/** Replays the repaired ledger on an audit nobody adjudicated. */
async function replay(): Promise<AuditResult> {
  const r = await cli("verify", "--apply", LEDGER, "--in", "audit.json", "--standard", "rgaa", "--out", "replayed", "--json");
  expect(JSON.parse(r.out).rejectedCriteria, r.out).toEqual([]);
  return auditAt("replayed/audit-latest.json");
}

type Cells = Record<string, string>;
/** The criterion's row on every surface: the grid, the JSON projection, and the page sheets. */
async function surfaces(auditPath: string): Promise<{ grid: Cells; json: Cells; sheets: Cells; overall: string }> {
  const order = auditAt(auditPath).scope.pages!.map((p) => p.id);
  const gridMd = (await cli("pages", "--in", auditPath, "--standard", "rgaa", "--lang", "en")).out;
  const row = gridMd.split("\n").find((l) => l.startsWith(`| ${ID} |`))!;
  const cells = row
    .split("|")
    .slice(2, -1)
    .map((c) => c.trim());
  const doc = JSON.parse((await cli("pages", "--in", auditPath, "--standard", "rgaa", "--json")).out) as {
    pages: { id: string; criteria: { id: string; status: string }[] }[];
  };
  const out = `${auditPath}.sheets`;
  mkdirSync(out, { recursive: true });
  await cli("pages", "--in", auditPath, "--standard", "rgaa", "--lang", "en", "--format", "report", "--split", "page", "--out", out);
  const sheetOf = (page: string): string => {
    const file = readdirSync(out, { recursive: true })
      .map(String)
      .find((f) => f.endsWith(".md") && f.includes(page))!;
    const line = readFileSync(join(out, file), "utf8")
      .split("\n")
      .find((l) => l.startsWith(`| ${ID} `))!;
    return line.split("|").slice(-2)[0]!.trim();
  };
  expect((await cli("report", "--in", auditPath, "--standard", "rgaa", "--out", out, "--lang", "en")).code).toBe(0);
  const audit = read<{ criteria: { id: string; status: string }[] }>(auditPath);
  return {
    grid: Object.fromEntries(order.map((p, i) => [p, cells[i]!])),
    json: Object.fromEntries(doc.pages.map((p) => [p.id, p.criteria.find((c) => c.id === ID)!.status])),
    sheets: Object.fromEntries(order.map((p) => [p, sheetOf(p)])),
    overall: audit.criteria.find((c) => c.id === ID)!.status,
  };
}

const conforming =
  (on: string[], cited: string[]) =>
  (it: AdjudicationItem): AdjudicationItem => ({
    ...it,
    verdict: "C",
    justification: "Every label names its field.",
    citations: cited.map((p) => field(it, p)),
    pages: Object.fromEntries(on.map((p) => [p, pageC(it, p)])),
  });

describe("a conformity refuted on review, from the fold to every page surface", () => {
  it("leaves no page with the conformity that was withdrawn, and keeps the page it does not concern", async () => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    const before = await surfaces("folded/audit-latest.json");
    expect(before.overall).toBe("C");
    expect(before.json).toMatchObject({ contact: "C", tarifs: "C" });
    expect(before.sheets).toMatchObject({ contact: "C*", tarifs: "C*" });

    const r = await trial(() => ({ verdict: "refuted", note: NOTE }));
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("page contact");
    const after = await surfaces("pruned/audit-latest.json");
    expect(after.overall).toBe("manual");
    expect(after.json).toEqual({ contact: "manual", tarifs: "C", aide: "manual" });
    expect(after.grid.tarifs).toBe("C");
    expect(after.grid.contact).toBe(after.grid.aide);
    expect(after.grid.contact).not.toMatch(/C/);
    expect(after.sheets.tarifs).toBe("C*");
    expect(after.sheets.contact).not.toMatch(/C/);
  });

  it("says on the record which page was withdrawn and why, and the report repeats it", async () => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    await trial(() => ({ verdict: "refuted", note: NOTE }));
    const rec = recordOf(auditAt("pruned/audit-latest.json"));
    expect(rec.refusals).toEqual([{ criterion: ID, verdict: "C", tests: [], page: "contact", cause: "refuted", detail: NOTE }]);
    expect(rec.justification).toContain(NOTE);
    expect(rec.decidedBy, "the page that stands is still the agent's").toBe("agent");
    await cli("report", "--in", "pruned/audit-latest.json", "--standard", "rgaa", "--out", "pruned", "--lang", "en");
    const md = readFileSync(join("pruned", readdirSync("pruned").find((f) => f.startsWith("technical-annex-rgaa"))!), "utf8");
    expect(md).toContain(`page contact: withdrawn on review (${NOTE})`);
  });

  it("does not come back through the ledger, where the surviving page and the reason stay", async () => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    await trial(() => ({ verdict: "refuted", note: NOTE }));
    const pruned = recordOf(auditAt("pruned/audit-latest.json"));
    const replayed = recordOf(await replay());
    expect(Object.keys(replayed.pages ?? {})).toEqual(["tarifs"]);
    expect(replayed).toMatchObject({ status: "manual", justification: pruned.justification, refusals: pruned.refusals });
    expect((await surfaces("replayed/audit-latest.json")).json).toEqual({ contact: "manual", tarifs: "C", aide: "manual" });
  });

  it("does not come back when a later pass folds other criteria onto the repaired audit", async () => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    await trial(() => ({ verdict: "refuted", note: NOTE }));
    const audit = auditAt("pruned/audit-latest.json");
    const other = buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((i) => i.criteriaId !== ID)!;
    writeFileSync(
      "next.json",
      JSON.stringify({ ...read<AdjudicationFile>("adjudication.json"), items: [{ ...other, verdict: "manual", reason: "undecidable" }] }),
    );
    await cli("verify", "--apply", "next.json", "--in", "pruned/audit-latest.json", "--standard", "rgaa", "--out", "next", "--ledger", LEDGER);
    expect(recordOf(auditAt("next/audit-latest.json"))).toEqual(recordOf(audit));
    expect(Object.keys(recordOf(await replay()).pages ?? {})).toEqual(["tarifs"]);
  });

  it("covers every page that renders the very content it refuted", async () => {
    await fold(conforming(["contact", "tarifs", "aide"], ["contact"]));
    await trial(() => ({ verdict: "refuted", note: NOTE }));
    expect((await surfaces("pruned/audit-latest.json")).json).toEqual({ contact: "manual", tarifs: "C", aide: "manual" });
  });

  it("withdraws every page when the trial never ruled on the claim", async () => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    const r = await trial(() => ({ verdict: null }));
    expect(r.code).toBe(1);
    const rec = recordOf(auditAt("pruned/audit-latest.json"));
    expect(rec.pages).toBeUndefined();
    expect(rec.decidedBy).toBeUndefined();
    expect(rec.refusals?.map((x) => [x.page, x.cause])).toEqual([
      ["contact", "untried"],
      ["tarifs", "untried"],
    ]);
    expect(read<VerdictLedger>(LEDGER).entries).toEqual([]);
  });

  it("changes nothing when the reviewer supports the claim", async () => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    const ledger = readFileSync(LEDGER, "utf8");
    expect((await trial(() => ({}))).code).toBe(0);
    expect(recordOf(auditAt("pruned/audit-latest.json"))).toEqual(recordOf(auditAt("folded/audit-latest.json")));
    expect(readFileSync(LEDGER, "utf8")).toBe(ledger);
  });
});

describe("what the refutation is about", () => {
  const refutedC = (over: Partial<VerifyItem>): VerifyItem => ({
    n: 1,
    criteriaId: ID,
    file: "",
    line: 0,
    selector: "",
    claim: "",
    verdict: "refuted",
    note: "",
    kind: "c",
    ...over,
  });

  it.each([
    ["a claim that cites nothing", { uncited: true }],
    ["evidence no page declares", { file: "src/shared.tsx", line: 1, selector: "input" }],
  ])("is every page for %s", async (_what, over) => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    const { audit, withdrawnPages } = pruneRefuted(auditAt("folded/audit-latest.json"), "rgaa", [refutedC(over)]);
    expect(recordOf(audit).pages).toBeUndefined();
    expect(withdrawnPages.map((r) => r.page)).toEqual(["contact", "tarifs"]);
  });

  it("is the page the collection could not support, when the evidence gate refused the claim", async () => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    const refusals = [{ criterion: ID, verdict: "C" as const, tests: ["11.2.1"], page: "tarifs", state: "initial", cause: "truncated" as const }];
    const rec = recordOf(pruneRefuted(auditAt("folded/audit-latest.json"), "rgaa", [refutedC({ refusals, verdict: "unsupported" })]).audit);
    expect(Object.keys(rec.pages ?? {})).toEqual(["contact"]);
    expect(rec.refusals).toEqual(refusals);
  });

  it("is not a conformity, when it contests a non-conformity this verdict does not carry", async () => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    const audit = auditAt("folded/audit-latest.json");
    const pruned = pruneRefuted(audit, "rgaa", [refutedC({ kind: "nc", file: "engine.html", line: 1, selector: "input" })]);
    expect(recordOf(pruned.audit)).toEqual(recordOf(audit));
    expect(pruned.skippedEngine).toBe(1);
  });

  it("is said applied by the summary only once its page outcome is gone", async () => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    await trial(() => ({ verdict: "refuted", note: NOTE }));
    const report = join("folded", readdirSync("folded").find((f) => /^rgaa-.*\.md$/.test(f))!);
    const summary = async (pruned: string) =>
      JSON.parse(
        (
          await cli(
            ...["verify", "--summary", "--verdicts", "trial/VERIFY.todo.json", "--report", report, "--in", "folded/audit-latest.json"],
            ...["--pruned", pruned, "--standard", "rgaa", "--json"],
          )
        ).out,
      ).withdrawals as { applied: unknown[]; notApplied: unknown[] };
    expect(await summary("pruned/audit-latest.json")).toMatchObject({ applied: [{ criteriaId: ID }], notApplied: [] });
    const stale = auditAt("pruned/audit-latest.json");
    recordOf(stale).pages = recordOf(auditAt("folded/audit-latest.json")).pages;
    writeFileSync("stale.json", JSON.stringify(stale));
    expect(await summary("stale.json")).toMatchObject({ applied: [], notApplied: [{ criteriaId: ID }] });
  });
});

describe("a non-conformity beside per-page outcomes", () => {
  /** The reviewer refutes the failure, and upholds the pages that were cleared in spite of it. */
  const failure = (it: VerifyItem): Partial<VerifyItem> => (it.kind === "c" ? {} : { verdict: "refuted", note: NOTE });
  const mixed =
    (own: string) =>
    (it: AdjudicationItem): AdjudicationItem => ({
      ...it,
      verdict: "NC",
      justification: "",
      findings: [finding(it, "contact")],
      pages: {
        [own]: { verdict: "NC", justification: "Vague label.", findings: [finding(it, own)] },
        tarifs: pageC(it, "tarifs"),
      },
    });

  it("refuted, leaves the page grids with its finding and keeps another page's conformity", async () => {
    await fold(mixed("contact"));
    await trial(failure);
    const s = await surfaces("pruned/audit-latest.json");
    expect(s.overall).toBe("manual");
    expect(s.json).toEqual({ contact: "manual", tarifs: "C", aide: "manual" });
    expect(Object.keys(recordOf(await replay()).pages ?? {})).toEqual(["tarifs"]);
  });

  it("refuted, no longer holds back the page that was cleared in spite of it", async () => {
    await fold((it) => {
      const at = finding(it, "contact");
      return {
        ...it,
        verdict: "NC",
        justification: "",
        findings: [at],
        pages: { contact: { ...pageC(it, "contact"), notShownHere: [`${at.file}:${at.line}`] } },
      };
    });
    await trial(failure);
    expect(recordOf(auditAt("pruned/audit-latest.json")).pages?.contact).not.toHaveProperty("notShownHere");
    expect(recordOf(await replay()).pages?.contact?.status).toBe("C");
  });

  it("established on another page, survives there and keeps the criterion non-conforming", async () => {
    await fold(mixed("aide"));
    // Both are put on trial, and only one is refuted.
    await trial((it) => (it.file.includes("/contact/") ? failure(it) : {}));
    const audit = auditAt("pruned/audit-latest.json");
    expect(recordOf(audit).status).toBe("NC");
    expect(recordOf(audit).findings.map((f) => f.file)).toEqual([`${PAGES_DIR}/aide/dom.html`]);
    expect(audit.findings.filter((f) => f.criteriaId === ID).map((f) => f.file)).toEqual([`${PAGES_DIR}/aide/dom.html`]);
    const s = await surfaces("pruned/audit-latest.json");
    expect(s.overall).toBe("NC");
    expect(s.json).toMatchObject({ aide: "NC", tarifs: "C" });
    expect(s.json.contact).not.toBe("NC");
    const again = recordOf(await replay());
    expect(again.status).toBe("NC");
    expect(again.findings.map((f) => f.file)).toEqual([`${PAGES_DIR}/aide/dom.html`]);
  });

  it("is not withdrawn by a refuted conformity of the same criterion, which takes only the page it is about", async () => {
    await fold(mixed("contact"));
    const audit = auditAt("folded/audit-latest.json");
    const cite = recordOf(audit).pages!.tarifs!.citations![0]!;
    const item: VerifyItem = { n: 1, criteriaId: ID, ...cite, claim: "", verdict: "refuted", note: NOTE, kind: "c", citations: [cite] };
    const pruned = pruneRefuted(audit, "rgaa", [item]);
    const rec = recordOf(pruned.audit);
    expect(rec.status).toBe("NC");
    expect(rec.findings).toHaveLength(1);
    expect(Object.keys(rec.pages ?? {})).toEqual(["contact"]);
    expect(rec.refusals).toMatchObject([{ page: "tarifs", cause: "refuted" }]);
    const ledger = pruneLedger(read<VerdictLedger>(LEDGER), [item], pruned.reopenedCriteria, pruned.clearedConformities, ".", pruned.withdrawn).ledger;
    expect(ledger.entries).toMatchObject([{ verdict: "NC", refusals: [{ page: "tarifs" }] }]);
    expect(Object.keys(ledger.entries[0]!.pages ?? {})).toEqual(["contact"]);
  });
});

describe("a page cleared under a criterion that is not", () => {
  const shared =
    (verdict: "manual" | "NC", over: (it: AdjudicationItem) => Record<string, PageVerdict> = () => ({})) =>
    (it: AdjudicationItem): AdjudicationItem => ({
      ...it,
      verdict,
      ...(verdict === "NC"
        ? { justification: "", findings: [finding(it, "aide")] }
        : { reason: "undecidable", justification: "The help page was not settled." }),
      pages: { contact: pageC(it, "contact"), tarifs: pageC(it, "tarifs"), ...over(it) },
    });
  const claimed = (): VerifyItem[] => read<VerifyItem[]>("trial/VERIFY.todo.json").filter((it) => it.criteriaId === ID && it.kind === "c");
  const on = (page: string, said: Partial<VerifyItem>) => (it: VerifyItem) => (it.kind === "c" && it.page === page ? said : {});

  it.each(["manual", "NC"] as const)("stands trial page by page, and what is refuted leaves that page alone (%s)", async (verdict) => {
    await fold(shared(verdict));
    expect((await surfaces("folded/audit-latest.json")).json).toMatchObject({ contact: "C", tarifs: "C" });
    const r = await trial(on("contact", { verdict: "refuted", note: NOTE }));
    expect(r.code, r.err).toBe(0);
    expect(claimed().map((it) => [it.page, it.claim])).toEqual([
      ["contact", "The label of contact names its field."],
      ["tarifs", "The label of tarifs names its field."],
    ]);
    expect(readFileSync("trial/VERIFY.md", "utf8")).toContain(`**${ID}** (page \`contact\`)`);
    const s = await surfaces("pruned/audit-latest.json");
    expect(s.overall).toBe(verdict);
    expect(s.json).toMatchObject({ contact: "manual", tarifs: "C" });
    const rec = recordOf(auditAt("pruned/audit-latest.json"));
    expect(rec.refusals).toEqual([{ criterion: ID, verdict: "C", tests: [], page: "contact", cause: "refuted", detail: NOTE }]);
    expect(rec.justification, "the criterion keeps the reason it was left with").toBe(recordOf(auditAt("folded/audit-latest.json")).justification);
    expect(Object.keys(recordOf(await replay()).pages ?? {})).toEqual(["tarifs"]);
  });

  it("does not stand when nobody ruled on it, and the others do", async () => {
    await fold(shared("manual"));
    const r = await trial(on("tarifs", { verdict: null }));
    expect(r.code).toBe(1);
    expect(r.err).toContain(`${ID} (page tarifs)`);
    const rec = recordOf(auditAt("pruned/audit-latest.json"));
    expect(Object.keys(rec.pages ?? {})).toEqual(["contact"]);
    expect(rec.refusals).toMatchObject([{ page: "tarifs", cause: "untried" }]);
  });

  it("fails the gate when the verdicts file dropped it", async () => {
    await fold(shared("manual"));
    await trial(() => ({}));
    const report = join("folded", readdirSync("folded").find((f) => /^rgaa-.*\.md$/.test(f))!);
    writeFileSync("trial/VERIFY.todo.json", JSON.stringify(read<VerifyItem[]>("trial/VERIFY.todo.json").filter((it) => it.page !== "contact")));
    const r = await cli("verify", "--apply", "trial/VERIFY.todo.json", "--report", report, "--in", "folded/audit-latest.json", "--standard", "rgaa");
    expect(r.code).toBe(1);
    expect(r.err).toContain(`${ID} (page contact)`);
  });

  it("changes nothing when the reviewer upholds each page, and asks nothing twice of a criterion cleared as a whole", async () => {
    await fold(shared("manual"));
    expect((await trial(() => ({}))).code).toBe(0);
    expect(recordOf(auditAt("pruned/audit-latest.json"))).toEqual(recordOf(auditAt("folded/audit-latest.json")));
    rmSync("trial", { recursive: true });
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    await trial(() => ({}));
    expect(claimed().map((it) => it.page)).toEqual([undefined]);
  });

  it("says in the summary which page was withdrawn, and whether it was", async () => {
    await fold(shared("manual"));
    await trial(on("contact", { verdict: "refuted", note: NOTE }));
    const report = join("folded", readdirSync("folded").find((f) => /^rgaa-.*\.md$/.test(f))!);
    const common = ["verify", "--summary", "--verdicts", "trial/VERIFY.todo.json", "--report", report, "--in", "folded/audit-latest.json", "--json"];
    const summary = async (pruned: string) => JSON.parse((await cli(...common, "--standard", "rgaa", "--pruned", pruned)).out).withdrawals;
    expect(await summary("pruned/audit-latest.json")).toMatchObject({ applied: [{ criteriaId: ID, page: "contact" }], notApplied: [] });
    expect(await summary("folded/audit-latest.json")).toMatchObject({ applied: [], notApplied: [{ criteriaId: ID, page: "contact" }] });
  });
});

describe("a conformity whose evidence spans a page and a journey state", () => {
  it("withdraws the page with the state the refuted evidence was read on", async () => {
    await fold(conforming(["contact", "tarifs"], ["contact"]));
    const audit = auditAt("folded/audit-latest.json");
    const contact = audit.scope.pages!.find((p) => p.id === "contact")!;
    audit.scope.pages!.push({ ...contact, id: "contact-01", kind: "journey-state", parent: "contact" });
    const cite = { ...recordOf(audit).citations![0]!, file: `${PAGES_DIR}/contact-01/dom.html` };
    const item: VerifyItem = { n: 1, criteriaId: ID, ...cite, claim: "", verdict: "refuted", note: "", kind: "c", citations: [cite] };
    expect(Object.keys(recordOf(pruneRefuted(audit, "rgaa", [item]).audit).pages ?? {})).toEqual(["tarifs"]);
  });
});

describe("a page cleared in a recorded non-conformity, once that page has changed", () => {
  const failing = (it: AdjudicationItem): AdjudicationItem => ({
    ...it,
    verdict: "NC",
    justification: "",
    findings: [finding(it, "contact")],
    pages: { tarifs: pageC(it, "tarifs"), aide: pageC(it, "aide") },
  });
  const recapture = (page: string, html: string): void => {
    writeSnapshot(root, wholeCapture(page, html));
    writeFileSync("audit.json", JSON.stringify(auditCaptures(".")));
  };
  const second = '<label for="autre">Saisie</label><input id="autre" type="text">\n</form>';
  const outcomes = async () => recordOf(await replay());

  it("is asked again when the page shows something nobody read, and the failure stays", async () => {
    await fold(failing);
    recapture("tarifs", dom("tarifs").replace("</form>", second));
    const rec = await outcomes();
    expect(rec.status).toBe("NC");
    expect(Object.keys(rec.pages ?? {})).toEqual(["aide"]);
    expect(rec.refusals).toEqual([{ criterion: ID, verdict: "C", tests: [], page: "tarifs", cause: "evidence-changed" }]);
    const r = await cli("verify", "--apply", LEDGER, "--in", "audit.json", "--standard", "rgaa", "--out", "replayed", "--lang", "en");
    expect(r.err).toContain(`${ID} (page tarifs)`);
    expect((await surfaces("replayed/audit-latest.json")).json).toEqual({ contact: "NC", tarifs: "manual", aide: "C" });
  });

  it("is asked again when what it now shows was read on another page only", async () => {
    await fold(failing);
    recapture("tarifs", dom("tarifs").replaceAll("Code postal", "Courriel"));
    expect(Object.keys((await outcomes()).pages ?? {})).toEqual(["aide"]);
  });

  it("keeps it when another page changed, or when nothing new appeared on its own", async () => {
    await fold(failing);
    recapture("contact", dom("contact").replace("</form>", second));
    expect(Object.keys((await outcomes()).pages ?? {})).toEqual(["tarifs", "aide"]);
    await fold((it) => ({ ...failing(it), pages: { tarifs: pageC(it, "tarifs") } }));
    recapture("tarifs", dom("tarifs").replace("<h1>tarifs</h1>", "<h1>tarifs</h1>\n"));
    expect(Object.keys((await outcomes()).pages ?? {}), "only its line moved").toEqual(["tarifs"]);
  });

  it("is asked again once from an entry recorded before the page kept its own evidence, if anything moved", async () => {
    await fold(failing);
    const old = read<VerdictLedger>(LEDGER);
    for (const p of Object.values(old.entries[0]!.pages!)) delete p.evidenceAnchors;
    writeFileSync(LEDGER, JSON.stringify(old));
    expect(Object.keys((await outcomes()).pages ?? {}), "the same evidence").toEqual(["tarifs", "aide"]);
    recapture("tarifs", dom("tarifs").replace("</form>", second));
    const rec = await outcomes();
    expect(rec.status).toBe("NC");
    expect(rec.pages).toBeUndefined();
  });
});

describe("a named human auditor's decision", () => {
  it("keeps its page outcomes, in the audit and in the ledger", async () => {
    const auditor = { name: "Auditor One" };
    await fold((it) => ({ ...conforming(["contact", "tarifs"], ["contact"])(it), decidedBy: "human", auditor }));
    const audit = auditAt("folded/audit-latest.json");
    const before = recordOf(audit);
    const item: VerifyItem = {
      n: 1,
      criteriaId: ID,
      ...before.citations![0]!,
      claim: "",
      verdict: "refuted",
      note: NOTE,
      kind: "c",
      citations: before.citations,
    };
    const pruned = pruneRefuted(audit, "rgaa", [item]);
    expect(recordOf(pruned.audit)).toEqual(before);
    const ledger = read<VerdictLedger>(LEDGER);
    expect(pruneLedger(ledger, [item], pruned.reopenedCriteria, pruned.clearedConformities, ".", pruned.withdrawn).ledger).toEqual(ledger);
  });

  it("is not removed from the ledger because an agent's verdict on the same criterion was", () => {
    const entry: LedgerEntry = {
      criteriaId: ID,
      verdict: "NC",
      findings: [{ file: "a.html", line: 1, selector: "label", message: "vague" }],
      evidenceFingerprint: "sha256:x",
      evidenceCount: 1,
      date: "2026-01-01",
      decidedBy: "human",
      auditor: { name: "Auditor One" },
    };
    const ledger = mergeLedger(undefined, "rgaa", [entry]);
    const nc: VerifyItem = { n: 1, criteriaId: ID, file: "a.html", line: 1, selector: "label", claim: "", verdict: "refuted", note: "" };
    expect(pruneLedger(ledger, [nc], [ID], [ID]).ledger).toEqual(ledger);
  });
});
