// The human review through the command line (#271): the list, the answers, the report, the changed
// evidence, the ledger. A script writes the answers under a made-up name: what is tested is what the
// tool records, refuses and publishes.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evidenceForCriteria, type AdjudicationItem } from "../src/adjudicate.js";
import { main } from "../src/cli.js";
import type { HumanReviewFile } from "../src/human-review.js";
import { conformityStatus } from "../src/conformity.js";
import { unwrapAudit } from "../src/standards/document.js";
import type { AuditResult } from "../src/types.js";
import { HOME } from "./mixed-audit.js";
import { AUDITOR_ONE, BY_HAND, type Script, answered, only, proposedAudit, recapture, rowOf } from "./reviewed-audit.js";

const prev = process.cwd();
let root: string;
let base: AuditResult;
beforeEach(() => {
  ({ root, audit: base } = proposedAudit());
  process.chdir(root);
  writeFileSync("proposed.json", JSON.stringify(base));
});
afterEach(() => {
  vi.unstubAllEnvs();
  process.chdir(prev);
  rmSync(root, { recursive: true, force: true });
});

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  const error = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" ")));
  try {
    const code = await main([...argv, ...(argv.includes("--standard") ? [] : ["--standard", "rgaa"])]);
    return { code, out: out.join("\n"), err: err.join("\n") };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}
const read = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
const todo = (): HumanReviewFile => read("run/REVIEW.todo.json");
const audit = (): AuditResult => unwrapAudit(read("run/audit-latest.json")) as AuditResult;
const offer = (from: string, ...extra: string[]) => run("verify", "--review", "--in", from, "--out", "run", "--lang", "en", ...extra);
const apply = (from: string, ...extra: string[]) => run("verify", "--apply", "run/REVIEW.todo.json", "--in", from, "--out", "run", "--lang", "en", ...extra);

/** What the auditor types in the file. */
function answer(script: Script, name = AUDITOR_ONE.name): void {
  const file = todo();
  const evidence = evidenceForCriteria(
    base,
    file.entries.map((e) => e.criterion),
    { standard: "rgaa" },
  );
  // The fixture names its captures in full; a person cites them from the project they are in.
  const here = (f: string): string => f.slice(Math.max(0, f.indexOf(".ultra11y/")));
  for (const e of file.entries) {
    const seen = (evidence.get(e.criterion) ?? []).map((x) => ({ ...x, file: here(x.file) }));
    Object.assign(e, script(e, { evidence: seen } as unknown as AdjudicationItem));
  }
  writeFileSync("run/REVIEW.todo.json", JSON.stringify({ ...file, auditor: { name, organisation: AUDITOR_ONE.organisation } }));
}
const contested: Script = only({ "8.3": { decision: "contested", reason: "The language declared is not the one of the text." } });

describe("verify --review", () => {
  it("hands over a blank list, non-conformities first, with the reasons and a link to each piece of evidence", async () => {
    const r = await offer("proposed.json");
    expect(r.code).toBe(0);
    expect(r.out).toContain("Validation: 106 criterion(ia) to read out of 106 offered");
    expect(r.out).toContain("an aid to auditing");
    expect(todo()).toMatchObject({ mode: "validation", auditor: { name: "", organisation: "" } });
    expect(todo().entries.every((e) => !e.decision && !e.reason && e.revision === null)).toBe(true);
    const index = readFileSync("run/REVIEW.md", "utf8");
    expect(index.indexOf("1. Non-conformities")).toBeLessThan(index.indexOf("2. Failed collections"));
    expect(index.indexOf("RGAA 1.1")).toBeLessThan(index.indexOf("2. Failed collections"));
    for (const [, target] of index.matchAll(/\]\(<([^>]+)>\)/g)) expect(existsSync(join("run", target!)), target).toBe(true);
    expect(index).toContain("../.ultra11y/pages/accueil/dom.html");
    expect(readdirSync("run/review")).toHaveLength(106);
    expect(readFileSync("run/review/8.6.md", "utf8")).toContain("REVIEW.contract.md");
    expect(existsSync("run/REVIEW.contract.md")).toBe(true);
  });

  it("draws the same sample for the same seed, and keeps a smaller one when it is widened", async () => {
    const drawn = async (n: string): Promise<string[]> => {
      const r = JSON.parse((await offer("proposed.json", "--sampling", n, "--seed", "spring", "--json")).out);
      expect(r).toMatchObject({ mode: "sampling", selection: { seed: "spring", size: Number(n) } });
      return r.selection.drawn;
    };
    const ten = await drawn("10");
    expect(await drawn("10")).toEqual(ten);
    expect((await drawn("20")).slice(0, 10)).toEqual(ten);
  });

  it("says how it is used when it cannot be", async () => {
    for (const args of [
      ["--sampling", "none"],
      ["--sampling", "0"],
      ["--seed", "alone"],
      ["--since", "main"],
      ["--standard", "wcag"],
      ["--criteria", "99.9"],
    ]) {
      expect((await offer("proposed.json", ...args)).code, args.join(" ")).toBe(2);
    }
    expect((await offer("nowhere.json")).code).toBe(2);
    expect(existsSync("run/REVIEW.todo.json")).toBe(false);
  });
});

describe("verify --apply REVIEW.todo.json", () => {
  it("refuses a session a coding agent announces, a missing name and a blank file, and records nothing", async () => {
    await offer("proposed.json");
    expect((await apply("proposed.json")).err).toContain("`auditor.name` is empty");
    answer(answered);
    vi.stubEnv("AI_AGENT", "1");
    const agent = await apply("proposed.json");
    expect(agent.code).toBe(1);
    expect(agent.err).toContain("announces itself as an agent's (variable AI_AGENT)");
    vi.stubEnv("AI_AGENT", "");
    rmSync("run", { recursive: true });
    await offer("proposed.json", "--criteria", "8.3");
    answer(() => undefined);
    expect((await apply("proposed.json")).err).toContain("no usable decision");
    expect(existsSync("run/audit-latest.json")).toBe(false);
  });

  it("refuses answers written on captures that have changed since", async () => {
    await offer("proposed.json");
    answer(answered);
    recapture(root, "contact", HOME.replace("Accueil", "Contact"));
    const r = await apply("proposed.json");
    expect(r.code).toBe(1);
    expect(r.err).toContain("the list is no longer this audit's");
    // The answers on the proposals that did not move are still there to go on from.
    expect(existsSync("run/audit-latest.json")).toBe(false);
  });

  it("records an interrupted review, and goes on where it stopped", async () => {
    await offer("proposed.json");
    answer((e, item) => (e.criterion === "8.2" ? undefined : answered(e, item)));
    const part = await apply("proposed.json");
    expect(part.code, part.err).toBe(0);
    expect(part.out).toContain("1 not read");
    expect(conformityStatus(audit(), "rgaa")).toMatchObject({ status: "unavailable" });

    const again = await offer("run/audit-latest.json");
    expect(again.out).toContain("1 criterion(ia) to read out of 1 offered, 105 case(s) already decided");
    answer(answered);
    const whole = await apply("run/audit-latest.json", "--json");
    expect(whole.code, whole.out).toBe(0);
    expect(JSON.parse(whole.out).conformity.status).not.toBe("unavailable");
    expect(conformityStatus(audit(), "rgaa")).toMatchObject({ status: "available", auditors: [AUDITOR_ONE] });
    expect(audit().humanReview!.sessions).toHaveLength(2);
  });

  it("never takes the answers of a sample for those of a validation", async () => {
    await offer("proposed.json", "--sampling", "10000", "--seed", "spring");
    answer(answered);
    const r = await offer("proposed.json");
    expect(r.out).toContain("Validation: 106 criterion(ia) to read out of 106 offered");
    expect(todo()).toMatchObject({ mode: "validation", auditor: { name: "", organisation: "" } });
    expect(todo().entries.some((e) => e.decision || e.reason)).toBe(false);
    // Nothing a person wrote is lost: their file is put aside, and said to be.
    expect(r.out).toContain("REVIEW.previous.json");
    expect(read<HumanReviewFile>("run/REVIEW.previous.json")).toMatchObject({ mode: "sampling", auditor: AUDITOR_ONE });
    expect((await apply("proposed.json")).code).toBe(1);
  });

  it("asks again what was answered on a capture that has been replaced, and nothing else", async () => {
    await offer("proposed.json", "--pages", "contact");
    answer(answered);
    const before = todo();
    // Taken up on the same audit: every answer is still there.
    expect((await offer("proposed.json", "--pages", "contact")).out).toContain("Validation: 0 criterion(ia) to read");
    expect(todo().entries).toEqual(before.entries);
    // A page outside of what is reviewed was captured again: no answer was about it.
    recapture(root, "accueil");
    await offer("proposed.json", "--pages", "contact");
    const offered = new Map(before.entries.map((e) => [e.id, JSON.stringify([e.proposal, e.evidence])]));
    const same = todo().entries.filter((e) => offered.get(e.id) === JSON.stringify([e.proposal, e.evidence]));
    expect(same.length).toBeGreaterThan(50);
    expect(same.filter((e) => !e.decision)).toEqual([]);
    // One they were about, with the same content: nobody has read that capture.
    recapture(root, "contact", readFileSync(".ultra11y/pages/contact/dom.html", "utf8").split("\n").slice(1).join("\n"));
    await offer("proposed.json", "--pages", "contact");
    expect(todo().entries.filter((e) => e.decision)).toEqual([]);
    expect(read<HumanReviewFile>("run/REVIEW.previous.json").entries.filter((e) => e.decision)).toHaveLength(same.length);
  });

  it("says which draw to ask for when a sample shows a discrepancy", async () => {
    await offer("proposed.json", "--sampling", "5", "--seed", "spring");
    answer((e, item) => (e.proposal.status === "NC" ? { decision: "contested", reason: "The image carries its alternative in the page." } : answered(e, item)));
    const r = await apply("proposed.json");
    expect(r.out).toContain("--sampling 10 --seed spring");
    expect(r.out).toContain("Human review: 0/106 criteria validated");
    expect(conformityStatus(audit(), "rgaa")).toMatchObject({ status: "unavailable" });
  });
});

describe("what is published of it", () => {
  it.each([
    ["fr", "## Revue et validation humaines", "M. Revue et validation humaines", "contesté par Auditor One", "outil d'assistance"],
    ["en", "## Human review and validation", "M. Human review and validation", "contested by Auditor One", "an aid to auditing"],
  ])("says in every document who decided what, and passes its own gate (%s)", async (lang, title, annexTitle, contest, aid) => {
    await offer("proposed.json");
    answer((e, item) => contested(e, item) ?? answered(e, item));
    expect((await apply("proposed.json")).code).toBe(0);
    expect((await run("report", "--in", "run/audit-latest.json", "--out", "doc", "--lang", lang, "--html")).code).toBe(0);
    const docs = readdirSync("doc").filter((f) => /\.(md|html)$/.test(f));
    const body = (f: string): string => readFileSync(join("doc", f), "utf8");
    const report = docs.find((f) => /^rgaa-[\d-]+\.md$/.test(f))!;
    const text = body(report);
    expect(text).toContain(title);
    expect(text).toContain(aid);
    expect(text).toContain(contest);
    const annex = docs.find((f) => f.endsWith(".md") && body(f).includes(annexTitle))!;
    expect(body(annex)).toContain("Auditor One, Example Audits");
    expect(body(annex)).toContain("The language declared is not the one of the text.");
    const html = docs.filter((f) => f.endsWith(".html"));
    expect(html.length).toBeGreaterThan(1);
    for (const f of html) expect(body(f).includes("Auditor One") && body(f).replaceAll("&#39;", "'").includes(aid), f).toBe(true);
    const checked = await run("check", "--report", join("doc", report), "--in", "run/audit-latest.json", "--lang", lang);
    expect(checked.err).toBe("");
    expect(checked.code).toBe(0);
    expect(checked.out).toMatch(/105\/106/);
  });

  it("publishes the rate of a whole validation, then withdraws it when one page is captured again", async () => {
    await offer("proposed.json");
    answer(answered);
    expect((await apply("proposed.json")).code).toBe(0);
    const before = JSON.parse((await run("report", "--in", "run/audit-latest.json", "--out", "doc", "--json")).out);
    expect(before.conformanceRatePct).toBeGreaterThan(0);
    recapture(root, "contact", HOME.replace("Accueil", "Contact"));
    const after = JSON.parse((await run("report", "--in", "run/audit-latest.json", "--out", "doc2", "--json")).out);
    expect(after.conformanceRatePct).toBeNull();
    const report = readdirSync("doc2").find((f) => /^rgaa-[\d-]+\.md$/.test(f))!;
    expect(readFileSync(join("doc2", report), "utf8")).toContain("**À valider de nouveau** (");
  });
});

describe("the ledger", () => {
  it("lays what people decided back over a fresh audit, the engine's criteria included", async () => {
    await offer("proposed.json");
    answer((e, item) => {
      if (e.criterion === "8.3")
        return {
          decision: "revised",
          reason: BY_HAND,
          examined: item.evidence.slice(0, 1).map(({ file, line, selector, snippet }) => ({ file, line, selector, snippet })),
          revision: { verdict: "C", justification: BY_HAND, complementaryEvidence: BY_HAND },
        };
      return answered(e, item);
    });
    const applied = await apply("proposed.json", "--ledger", "verdicts.json");
    expect(applied.code, applied.err).toBe(0);
    const status = conformityStatus(audit(), "rgaa");
    mkdirSync("again");
    const replayed = await run("verify", "--apply", "verdicts.json", "--in", "proposed.json", "--out", "again", "--lang", "en");
    expect(replayed.err).toContain("Human review: 106/106 criteria validated");
    const next = unwrapAudit(read("again/audit-latest.json")) as AuditResult;
    expect(rowOf(next, "8.3")).toMatchObject({ status: "C", decidedBy: "human", human: { decision: "revised" } });
    expect(conformityStatus(next, "rgaa")).toEqual(status);
    // An absence somebody confirmed has no verdict of its own in the ledger, and is not missing from it.
    expect(replayed.err).not.toContain("absent from the ledger");

    // One page captured again: what it held is asked again there, and nothing else is.
    recapture(root, "contact", HOME.replace("Accueil", "Contact"));
    await run("verify", "--apply", "verdicts.json", "--in", "proposed.json", "--out", "again", "--lang", "en");
    const changed = unwrapAudit(read("again/audit-latest.json")) as AuditResult;
    expect(conformityStatus(changed, "rgaa")).toMatchObject({ status: "unavailable" });
    expect(rowOf(changed, "1.2").human).toMatchObject({ state: "outdated", places: ["contact"] });
  });
});

describe("an adjudication an agent folds", () => {
  it("signs no page for a person, any more than the criterion", async () => {
    const page = { verdict: "C", justification: BY_HAND, decidedBy: "human", auditor: AUDITOR_ONE };
    const items = [{ criteriaId: "8.6", verdict: "manual", reason: "undecidable", justification: "x", findings: [], evidence: [], pages: { contact: page } }];
    writeFileSync("verdicts.json", JSON.stringify({ tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: base.date, items }));
    vi.stubEnv("AI_AGENT", "1");
    const r = await run("verify", "--apply", "verdicts.json", "--in", "proposed.json", "--out", "run", "--lang", "en");
    expect(r.code).toBe(1);
    expect(r.err).toContain("1 verdict(s) given as a person's (8.6)");
  });
});

describe("two reviews of one day, by one person, of the same audit", () => {
  const says = async (decision: string, reason: string): Promise<void> => {
    await offer("proposed.json", "--criteria", "8.6");
    answer(only({ "8.6": { decision, reason } }));
    const r = await apply("proposed.json", "--ledger", "verdicts.json");
    expect(r.code, r.err).toBe(0);
  };
  const replayed = async (): Promise<AuditResult> => {
    await run("verify", "--apply", "verdicts.json", "--in", "proposed.json", "--out", "again", "--lang", "en");
    return unwrapAudit(read("again/audit-latest.json")) as AuditResult;
  };
  const sessions = () => read<{ reviews: { sessions: unknown[]; records: unknown[] } }>("verdicts.json").reviews;

  it("keeps the correction, whichever was applied last, and counts the same answers once", async () => {
    await says("confirmed", "Read the title of each page.");
    await says("contested", "The title of the contact page says nothing of its form.");
    expect(sessions().sessions).toHaveLength(2);
    expect(rowOf(await replayed(), "8.6")).toMatchObject({ status: "manual", human: { state: "contested" } });
    await says("contested", "The title of the contact page says nothing of its form.");
    expect(sessions().sessions).toHaveLength(2);
    expect(sessions().records).toHaveLength(2);
    // Back to the first answer: it is the last one given.
    await says("confirmed", "Read the title of each page.");
    expect(sessions().sessions).toHaveLength(2);
    expect(rowOf(await replayed(), "8.6")).toMatchObject({ status: "C", human: { state: "confirmed" } });
  });
});

describe("a verdict given as a person's in an adjudication", () => {
  const item = (by: "human" | "agent"): AdjudicationItem => ({
    citations: base.packAdjudication!.criteria.find((c) => c.id === "8.6")!.citations,
    criteriaId: "8.6",
    automatability: "judgment",
    evidence: [],
    findings: [],
    verdict: "C",
    reason: null,
    justification: BY_HAND,
    complementaryEvidence: BY_HAND,
    decidedBy: by,
    ...(by === "human" ? { auditor: AUDITOR_ONE } : {}),
  });
  it("is refused whole from a session an agent announces, and recorded from a person's", async () => {
    const open = structuredClone(base);
    delete open.packAdjudication;
    writeFileSync("open.json", JSON.stringify(open));
    mkdirSync("run");
    writeFileSync(
      "ADJUDICATE.todo.json",
      JSON.stringify({
        tool: "ultra11y",
        kind: "adjudication",
        schemaVersion: 2,
        standard: "rgaa",
        auditDate: base.date,
        scope: { criteria: ["8.6"] },
        items: [item("human")],
      }),
    );
    const fold = () => run("verify", "--apply", "ADJUDICATE.todo.json", "--in", "open.json", "--out", "run", "--lang", "en");
    vi.stubEnv("CLAUDECODE", "1");
    const refused = await fold();
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("1 verdict(s) given as a person's (8.6)");
    expect(existsSync("run/audit-latest.json")).toBe(false);
    vi.stubEnv("CLAUDECODE", "");
    const taken = await fold();
    expect(taken.code, taken.err).toBe(0);
    expect(audit().humanReview!.records).toMatchObject([{ criterion: "8.6", decision: "revised", verdict: "C" }]);
    recapture(root, "contact", HOME.replace("Accueil", "Contact"));
    const r = await run("check", "--in", "run/audit-latest.json", "--require-decided", "--lang", "en");
    expect(r.code).toBe(1);
  });
});
