// A NAMED HUMAN OVER THE WHOLE GRID (#271): what they confirm, contest, rule or leave open, what the
// grid states then, and what is left of it once the evidence has changed.
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AdjudicationFile, applyAdjudication, buildAdjudicationWorklist, hydrateAdjudication } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { buildCollection, uncollectedPages } from "../src/collection.js";
import { main } from "../src/cli.js";
import { conformityNotice, conformityStatus } from "../src/conformity.js";
import { agentSession } from "../src/agent-session.js";
import { humanAnswers, humanlyDecided } from "../src/human-overlay.js";
import { buildHumanReview, recordHumanVerdicts } from "../src/human-review.js";
import { derivePages, pageGridModel, pageView, pagesOf } from "../src/pages.js";
import { automaticPassRate } from "../src/rates.js";
import { pruneRefuted } from "../src/refute.js";
import { jsonRates } from "../src/report.js";
import { applySecondReading, buildSecondReading } from "../src/second-reading.js";
import { packAuditDocument } from "../src/standards/document.js";
import { derivePackResults, finalVerdicts, nonConformingFindings, retiredFindings } from "../src/standards/index.js";
import type { AuditResult, Status } from "../src/types.js";
import { buildConformityWorklist, conformityClaimsFromAudit } from "../src/verify.js";
import { AUDITOR_ONE, BY_HAND, answered, firstLine, only, proposedAudit, recapture, reread, review, rowOf } from "./reviewed-audit.js";
import { CLICKED, CLOSED, OPENED } from "./mixed-audit.js";

let root: string;
let audit: AuditResult;
beforeEach(() => void ({ root, audit } = proposedAudit()));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const onPage = (a: AuditResult, page: string, id: string) =>
  finalVerdicts(pageView(a, derivePages(a, pagesOf(a)).find((p) => p.id === page)!), "rgaa", page).find((v) => v.id === id)!;

describe("the whole grid, validated", () => {
  it("cannot be published as long as nobody confirmed what the engine decided", () => {
    const status = conformityStatus(audit, "rgaa");
    expect(status).toMatchObject({ status: "unavailable", humanDecided: 0 });
  });

  it("allows a rate once every status has a named human, the engine's included", () => {
    const r = review(audit, root, answered);
    expect(r.issues).toEqual([]);
    expect(r.session).toMatchObject({
      mode: "validation",
      date: "2026-02-03",
      auditor: AUDITOR_ONE,
      standardVersion: "4.1.2",
      counts: { offered: 106 },
      notReviewed: [],
    });
    const status = conformityStatus(r.audit, "rgaa");
    expect(status).toMatchObject({ status: "available", auditors: [AUDITOR_ONE] });
    // What had been proposed, and by whom, is still there.
    expect(rowOf(r.audit, "8.3")).toMatchObject({
      status: "C",
      human: { state: "confirmed", mode: "validation", proposedBy: "engine", reason: "Checked on each page and state." },
    });
    expect(rowOf(r.audit, "8.3").decidedBy).not.toBe("human");
    expect(rowOf(r.audit, "8.6")).toMatchObject({ status: "C", decidedBy: "agent", human: { proposedBy: "agent" } });
    expect(rowOf(r.audit, "5.1")).toMatchObject({ status: "C", inapplicable: true, human: { state: "confirmed" } });
    expect(rowOf(r.audit, "1.1")).toMatchObject({ status: "NC", human: { state: "confirmed" } });
  });

  it("does not allow it while a page the configuration declares was never captured, and names that page", () => {
    const declared = audit.scope.pages!.filter((p) => !p.kind).map(({ id, name, url }) => ({ id, name, url }));
    const sample = { pages: [...declared, { id: "compte", name: "Compte", url: "https://example.test/compte" }] };
    writeFileSync(join(root, ".ultra11yrc.json"), JSON.stringify({ sample }));
    audit.scope.collection = buildCollection(audit, root);
    expect(uncollectedPages(audit)).toEqual(["compte"]);
    // The model's C lost its support with that page: it is ruled on what the auditor saw, not confirmed.
    const r = review(audit, root, (e, it) => answered(e.criterion === "8.6" ? { ...e, proposal: { ...e.proposal, status: "manual" } } : e, it));
    expect(r.issues).toEqual([]);
    expect(conformityStatus(r.audit, "rgaa")).toMatchObject({ status: "unavailable", reason: "incomplete-scope", pendingPages: ["compte"], open: 0 });
    expect(rowOf(r.audit, "8.6").human).toMatchObject({ state: "partial", places: ["compte"] });
    expect(onPage(r.audit, "accueil", "8.6").human).toMatchObject({ state: "confirmed" });
    // Everything there is to read was read: nothing is asked again, and no model rules over it.
    expect(buildHumanReview(r.audit, { standard: "rgaa", cwd: root }).file.entries).toEqual([]);
    expect(humanlyDecided(r.audit, "rgaa").has("8.6")).toBe(true);
  });

  it("does not allow it with one criterion left blank, and names that criterion", () => {
    const r = review(audit, root, (e, it) => (e.criterion === "8.3" ? undefined : answered(e, it)));
    expect(r.session!.notReviewed).toEqual(["8.3"]);
    expect(rowOf(r.audit, "8.3").human).toBeUndefined();
    expect(conformityStatus(r.audit, "rgaa")).toMatchObject({ status: "unavailable", reason: "not-human-validated", humanDecided: 105 });
    // Taken up again, only what is left is asked.
    const again = buildHumanReview(r.audit, { standard: "rgaa", cwd: root });
    expect(again.file.entries.map((e) => e.criterion)).toEqual(["8.3"]);
    const done = review(r.audit, root, answered);
    expect(conformityStatus(done.audit, "rgaa").status).toBe("available");
    expect(done.audit.humanReview!.sessions).toHaveLength(2);
  });
});

describe("the scenario of the ticket: an engine NC, a model's C, an absence, an open criterion", () => {
  const scenario = only({
    "1.1": { decision: "confirmed", reason: "Reproduced with a screen reader on each page named." },
    "8.6": { decision: "contested", reason: "The title of the contact page says nothing of its form." },
    "5.1": { decision: "confirmed", reason: "No data table on any of the pages opened." },
    "8.2": { decision: "open", reason: "The served source could not be compared that day." },
  });

  it("keeps apart what the engine found, what a model proposed and what a person decided", () => {
    const r = review(audit, root, scenario);
    expect(r.issues).toEqual([]);
    expect(r.session!.counts).toEqual({ offered: 106, confirmed: 2, contested: 1, revised: 0, open: 1 });
    expect(r.session!.notReviewed).toHaveLength(102);
    expect(r.audit.humanReview!.records.map((x) => [x.criterion, x.proposal.status, x.proposal.by, x.decision])).toEqual([
      ["1.1", "NC", "engine", "confirmed"],
      ["5.1", "NA", "engine", "confirmed"],
      ["8.2", "manual", undefined, "open"],
      ["8.6", "C", "agent", "contested"],
    ]);
    // Contested: to assess again, in the auditor's words, and the proposal is still on record.
    expect(rowOf(r.audit, "8.6")).toMatchObject({
      status: "manual",
      justification: "The title of the contact page says nothing of its form.",
      human: { state: "contested" },
    });
    expect(r.audit.packAdjudication!.criteria.find((c) => c.id === "8.6")).toMatchObject({ status: "C", decidedBy: "agent" });
    expect(rowOf(r.audit, "8.2")).toMatchObject({ status: "manual", human: { state: "open" } });
    expect(rowOf(r.audit, "5.1")).toMatchObject({ status: "C", inapplicable: true });
    // Nobody answered for the rest.
    expect(rowOf(r.audit, "8.3").human).toBeUndefined();
    expect(conformityStatus(r.audit, "rgaa").status).toBe("unavailable");
  });

  it("asks for a new validation of the page that was captured again, and of no other", () => {
    const { audit: whole } = review(audit, root, answered);
    recapture(root, "contact", '<html lang="fr"><head><title>Contact</title></head><body><main><h1>Contact</h1><p>Un autre texte.</p></main></body></html>');
    const now = reread(whole, root);
    expect(onPage(now, "contact", "8.3").human).toMatchObject({ state: "outdated", why: ["evidence"], places: ["contact"] });
    expect(onPage(now, "accueil", "8.3").human).toMatchObject({ state: "confirmed" });
    expect(rowOf(now, "8.3").human).toMatchObject({ state: "outdated", places: ["contact"] });
    const status = conformityStatus(now, "rgaa");
    expect(status.status).toBe("unavailable");
    expect(status).toMatchObject({ outdated: 106 });
    expect(conformityNotice(status, "en")).toContain("106 human confirmation(s) to validate again");
    // What the person alone had granted there is granted by nobody now, and stands elsewhere.
    expect(onPage(now, "contact", "1.2").status).toBe("manual");
    expect(onPage(now, "accueil", "1.2")).toMatchObject({ status: "C", decidedBy: "human" });
    // The decisions themselves are still there to read.
    expect(now.humanReview!.records).toHaveLength(106);
  });

  it("does not ask again when nothing has changed", () => {
    const { audit: whole } = review(audit, root, answered);
    expect(conformityStatus(reread(whole, root), "rgaa").status).toBe("available");
  });
});

describe("a model's non-conformity the auditor rules on (#269)", () => {
  it("keeps the correction proposed for each finding that stands", () => {
    const correction = {
      expected: "The outline of the page names its opening hours.",
      action: "Turn « Horaires » into an `h2` under the `h1` of the home page.",
      check: "List the headings: « Horaires » comes at level 2.",
    };
    const items = buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root }).filter((it) => it.criteriaId === "9.1");
    const at = { file: ".ultra11y/pages/accueil/dom.html", line: 1, selector: "h1", snippet: firstLine(root, "accueil").slice(0, 40) };
    const adj = {
      tool: "ultra11y",
      kind: "adjudication",
      schemaVersion: 2,
      standard: "rgaa",
      auditDate: audit.date,
      scope: { criteria: ["9.1"] },
      items: items.map((it) => ({
        ...it,
        verdict: "NC",
        justification: "One title of the home page is not a heading.",
        findings: [{ ...at, message: "This title is not a heading.", severity: "mineur", normativeRef: "9.1.1", correction }],
      })),
    } as unknown as AdjudicationFile;
    const drafted = applyAdjudication(audit, adj, { cwd: root }).audit;
    expect(applyAdjudication(audit, adj, { cwd: root }).issues).toEqual([]);
    expect(rowOf(drafted, "9.1").occurrences.map((f) => f.correction)).toEqual([correction]);
    const second = { ...at, message: "The title of the footer is not one either.", severity: "mineur", normativeRef: "9.1.1" };
    const r = review(
      drafted,
      root,
      only({ "9.1": { decision: "revised", reason: BY_HAND, revision: { verdict: "NC", justification: BY_HAND, findings: [second] } } }),
    );
    expect(r.issues).toEqual([]);
    expect(rowOf(r.audit, "9.1").occurrences.map((f) => f.correction)).toEqual(expect.arrayContaining([correction]));
  });
});

describe("contesting what the engine proved", () => {
  const contest = only({ "1.1": { decision: "contested", reason: "The image is hidden from everybody, and from assistive technologies too." } });

  it("takes the finding out of the non-conformities and leaves the criterion to assess, never conforming", () => {
    const before = nonConformingFindings(audit, "rgaa").length;
    const r = review(audit, root, contest);
    expect(r.issues).toEqual([]);
    expect(rowOf(r.audit, "1.1")).toMatchObject({ status: "manual", occurrences: [], human: { state: "contested", proposedBy: "engine" } });
    expect(rowOf(r.audit, "1.1").decidedBy).toBeUndefined();
    expect(nonConformingFindings(r.audit, "rgaa")).toHaveLength(before - 4);
    // The proof, its author and the reason are in the history.
    const gone = retiredFindings(r.audit, "rgaa").filter((x) => x.outcome === "contested");
    expect(gone).toHaveLength(4);
    expect(gone[0]).toMatchObject({ finding: { ruleId: "img-alt-missing", criteriaId: "1.1" } });
    expect(gone[0]!.note).toBe("Auditor One, 2026-02-03 — The image is hidden from everybody, and from assistive technologies too.");
    // The engine's own finding is untouched under the decision.
    expect(r.audit.findings.some((f) => f.ruleId === "img-alt-missing")).toBe(true);
  });

  it("keeps the criterion non-conforming while one finding stands", () => {
    const id = buildHumanReview(audit, { standard: "rgaa", cwd: root }).file.entries.find((e) => e.criterion === "1.1")!.proposal.findings[0]!.id;
    const r = review(
      audit,
      root,
      only({ "1.1": { decision: "confirmed", reason: "Reproduced, but for the home page.", contested: [{ finding: id, reason: "Decorative there." }] } }),
    );
    expect(r.issues).toEqual([]);
    const row = rowOf(r.audit, "1.1");
    expect(row.status).toBe("NC");
    expect(row.occurrences).toHaveLength(3);
    expect(row.human).toMatchObject({ state: "confirmed" });
    expect(
      retiredFindings(r.audit, "rgaa")
        .filter((x) => x.outcome === "contested")
        .map((x) => x.note),
    ).toEqual(["Auditor One, 2026-02-03 — Decorative there."]);
  });

  it("makes it conforming only by the auditor's own verdict, through the evidence gate", () => {
    const revise = (revision: Record<string, unknown>) =>
      review(audit, root, (e, item) =>
        e.criterion === "1.1"
          ? { decision: "revised", reason: BY_HAND, examined: item.evidence.slice(0, 1), revision: { verdict: "C", ...revision } }
          : undefined,
      );
    const bare = revise({});
    expect(bare.session).toBeUndefined();
    expect(bare.issues).toMatchObject([{ criterion: "1.1" }]);
    const r = revise({ complementaryEvidence: BY_HAND });
    expect(r.issues).toEqual([]);
    expect(rowOf(r.audit, "1.1")).toMatchObject({ status: "C", decidedBy: "human", human: { state: "confirmed", decision: "revised", proposedBy: "engine" } });
    expect(retiredFindings(r.audit, "rgaa").filter((x) => x.outcome === "contested")).toHaveLength(4);
  });

  it("gives the proof back where the page was captured again, and nowhere else", () => {
    const { audit: contested } = review(audit, root, contest);
    recapture(root, "accueil");
    const now = reread(contested, root);
    expect(rowOf(now, "1.1")).toMatchObject({ status: "NC", human: { state: "outdated", why: ["evidence"] } });
    expect(rowOf(now, "1.1").occurrences.map((f) => f.page)).toEqual(["accueil"]);
    expect(onPage(now, "menu-01-click", "1.1")).toMatchObject({ status: "manual", human: { state: "contested" } });
  });

  it("files the ticket of a proof that came back, as the report does, from the audit as it was saved", async () => {
    const { audit: contested } = review(audit, root, contest);
    const saved = join(root, "audit.json");
    writeFileSync(saved, JSON.stringify(contested));
    const cwd = process.cwd();
    const env = { ...process.env };
    const out: string[] = [];
    vi.spyOn(console, "log").mockImplementation((m?: unknown) => void out.push(String(m)));
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.chdir(root);
    Object.assign(process.env, { GITHUB_TOKEN: "t", GITHUB_REPOSITORY: "acme/app" });
    const tickets = async (): Promise<string[]> => {
      out.length = 0;
      expect(await main(["tickets", "--in", saved, "--standard", "rgaa", "--grain", "criterion", "--provider", "github", "--dry-run", "--json"])).toBe(0);
      return out.join("\n").match(/\[a11y\] RGAA 1\.1 — /g) ?? [];
    };
    try {
      expect(await tickets()).toEqual([]);
      recapture(root, "accueil");
      expect((await tickets()).length).toBeGreaterThan(0);
    } finally {
      process.chdir(cwd);
      process.env = env;
      vi.restoreAllMocks();
    }
  }, 30_000);

  it("counts the contested criterion in no automatic figure, in any document", () => {
    const { audit: r } = review(audit, root, contest);
    const figure = automaticPassRate(finalVerdicts(r, "rgaa"));
    expect(figure).not.toBe(automaticPassRate(derivePackResults(r, "rgaa")));
    expect(jsonRates(r, "rgaa").automaticPassRatePct).toBe(figure);
    expect(packAuditDocument(r, "rgaa", "fr").automaticPassRatePct).toBe(figure);
  });

  it("keeps a questioned conformity open after a new capture", () => {
    const { audit: contested } = review(audit, root, only({ "8.6": { decision: "contested", reason: "The title says nothing of the form." } }));
    recapture(root, "contact");
    expect(rowOf(reread(contested, root), "8.6")).toMatchObject({ status: "manual", human: { state: "outdated", decision: "contested" } });
  });
});

describe("what cannot be taken as a person's answer", () => {
  it("refuses a session a coding agent announces, and an answer without a name", () => {
    const agent = review(audit, root, answered, { env: { CLAUDECODE: "1" } });
    expect(agent).toMatchObject({ refused: { code: "agent", detail: "CLAUDECODE" } });
    expect(agent.audit.humanReview).toBeUndefined();
    for (const name of [" ", "-", "?", "42"])
      expect(review(audit, root, answered, { auditor: { name, organisation: "Example Audits" } })).toMatchObject({ refused: { code: "auditor" } });
    expect(agentSession({})).toBeUndefined();
    expect(agentSession({ AGENT: "0", USER: "someone" })).toBeUndefined();
    expect(agentSession({ CODEX_SANDBOX: "seatbelt" })).toBe("CODEX_SANDBOX");
  });

  it("counts for nobody once the session it was given in names nobody", () => {
    const { audit: r } = review(audit, root, answered);
    expect(rowOf(r, "8.6").human).toBeDefined();
    const unnamed = structuredClone(r);
    unnamed.humanReview!.sessions[0]!.auditor.name = "-";
    expect(rowOf(unnamed, "8.6").human).toBeUndefined();
  });

  it("is never filled in, nor taken from a model's words", () => {
    const { file } = buildHumanReview(audit, { standard: "rgaa", cwd: root });
    expect(file.auditor).toEqual({ name: "", organisation: "" });
    expect(file.entries.every((e) => e.decision === "" && e.reason === "" && e.revision === null)).toBe(true);
    const model = audit.packAdjudication!.criteria.find((c) => c.id === "8.6")!.justification!;
    const r = review(audit, root, only({ "8.6": { decision: "confirmed", reason: ` ${model.toUpperCase()} ` } }));
    expect(r.refused).toMatchObject({ code: "empty" });
    expect(r.issues[0]!.why.join()).toContain("word for word");
  });

  it.each([
    ["a decision without a reason", { "8.3": { decision: "confirmed" } }, "a reason is required"],
    ["a reason without a decision", { "8.3": { reason: "Looks fine to me." } }, "no decision"],
    ["a word that is no decision", { "8.3": { decision: "ok", reason: "Fine." } }, "unknown decision"],
    ["confirming an open criterion", { "8.2": { decision: "confirmed", reason: "Fine." } }, "nothing is proposed"],
    ["contesting an open criterion", { "8.2": { decision: "contested", reason: "No." } }, "no verdict here to contest"],
    ["a finding that does not exist", { "1.1": { decision: "confirmed", reason: "Yes.", contested: ["f-nowhere"] } }, "unknown finding"],
    ["evidence that was not read", { "8.3": { decision: "confirmed", reason: "Yes.", examined: ["elsewhere/page.html:1"] } }, "not a file this audit read"],
    ["a verdict nobody gave", { "8.2": { decision: "revised", reason: "Mine.", revision: null } }, "revision.verdict"],
  ])("puts aside %s, and records nothing of it", (_, answers, why) => {
    const r = review(audit, root, only(answers as never));
    expect(r.refused).toMatchObject({ code: "empty" });
    expect(r.issues[0]!.why.join(" ; ")).toContain(why);
    expect(r.audit).toBe(audit);
  });

  it("does not outlive the list it was written on", () => {
    const { file } = buildHumanReview(audit, { standard: "rgaa", cwd: root });
    recapture(root, "contact");
    const later = reread(audit, root);
    const opened = review(later, root, () => undefined);
    expect(opened.refused!.code).toBe("empty");
    expect(buildHumanReview(later, { standard: "rgaa", cwd: root }).file.manifest).not.toBe(file.manifest);
  });

  it("another edition of the standard needs another validation", () => {
    const { audit: whole } = review(audit, root, answered);
    whole.humanReview!.sessions[0]!.standardVersion = "4.0";
    whole.humanReview = { ...whole.humanReview! };
    expect(rowOf(whole, "8.3").human).toMatchObject({ state: "outdated", why: ["standard"] });
    expect(conformityStatus(whole, "rgaa").status).toBe("unavailable");
  });
});

describe("a quality review by sampling is not a validation", () => {
  const drawn = (size: number, seed = "s") => buildHumanReview(audit, { standard: "rgaa", cwd: root, sampling: { size, seed } }).file;

  it("shows every non-conformity, then a draw anybody can make again, and widen", () => {
    const a = drawn(9);
    expect(a.entries.find((e) => e.criterion === "1.1")!.places).toHaveLength(5);
    expect(a.selection).toMatchObject({ method: "all-nc-then-seeded-strata", seed: "s", size: 9 });
    expect(a.selection!.drawn).toHaveLength(9);
    expect(a.selection!.unread).toEqual(a.selection!.drawn);
    expect(drawn(9).manifest).toBe(a.manifest);
    expect(drawn(9, "other").selection!.drawn).not.toEqual(a.selection!.drawn);
    // A wider draw holds the smaller one.
    expect(drawn(30).selection!.drawn.slice(0, 9)).toEqual(a.selection!.drawn);
    // Interactive states and the cases in doubt are there, not only the easy ones.
    expect(a.selection!.drawn.some((u) => u.includes("menu#"))).toBe(true);
    expect(Object.values(a.selection!.population).every((n) => n > 0)).toBe(true);
    expect(a.selection!.drawn.every((u) => !u.startsWith("1.1@"))).toBe(true);
  });

  it("never allows a rate, even when everything was drawn and confirmed", () => {
    const r = review(audit, root, answered, { sampling: { size: 10_000, seed: "s" } });
    expect(r.issues).toEqual([]);
    expect(r.session).toMatchObject({ mode: "sampling", selection: { unread: [] } });
    const status = conformityStatus(r.audit, "rgaa");
    expect(status).toMatchObject({ status: "unavailable", reason: "not-human-validated", sampled: 106, humanDecided: 0 });
    expect(conformityNotice(status, "fr")).toContain("106 critère(s) vu(s) seulement par une revue de qualité sur échantillon");
    // The validation that follows still has the whole grid to offer.
    expect(buildHumanReview(r.audit, { standard: "rgaa", cwd: root }).file.entries).toHaveLength(106);
  });

  it("records what was read, what was not, and what it disagrees with", () => {
    const { file } = buildHumanReview(audit, { standard: "rgaa", cwd: root, sampling: { size: 400, seed: "s" } });
    const unit = file.selection!.drawn.find((u) => u.startsWith("8.6@"))!;
    const r = review(
      audit,
      root,
      only({
        "1.1": { decision: "contested", reason: "Hidden from everybody on these pages." },
        "8.6": { decision: "contested", reason: "The title is the one of another page." },
      }),
      { sampling: { size: 400, seed: "s" } },
    );
    expect(r.discrepancies).toEqual(["1.1", "8.6"]);
    expect(r.session!.selection!.unread).not.toContain(unit);
    expect(r.session!.selection!.unread.length).toBeGreaterThan(0);
    expect(r.audit.humanReview!.records).toHaveLength(2);
    expect(rowOf(r.audit, "8.6")).toMatchObject({ status: "manual", human: { state: "contested", mode: "sampling" } });
    // Widened with the same seed: what was read is not asked again.
    const wider = buildHumanReview(r.audit, { standard: "rgaa", cwd: root, sampling: { size: 450, seed: "s" } });
    expect(wider.file.entries.some((e) => e.criterion === "1.1")).toBe(false);
    expect(wider.standing).toBeGreaterThan(0);
    // The evidence of a sampled case moves: it has to be read again.
    recapture(root, "accueil");
    const now = reread(r.audit, root);
    expect(rowOf(now, "1.1")).toMatchObject({ status: "NC", human: { state: "outdated" } });
    expect(buildHumanReview(now, { standard: "rgaa", cwd: root, sampling: { size: 450, seed: "s" } }).file.entries.some((e) => e.criterion === "1.1")).toBe(
      true,
    );
    expect(conformityStatus(now, "rgaa").status).toBe("unavailable");
  });

  it("takes nothing from a validation it agrees with", () => {
    const { audit: whole } = review(audit, root, answered);
    const r = review(whole, root, answered, { sampling: { size: 5, seed: "s" } });
    // Everything drawn was already decided: there is nothing to read again.
    expect(r.refused).toMatchObject({ code: "empty" });
    expect(conformityStatus(r.audit, "rgaa").status).toBe("available");
  });
});

describe("what a person settled", () => {
  const settled = (): AuditResult =>
    review(
      audit,
      root,
      only({
        "8.6": { decision: "confirmed", reason: "Read the title of each page." },
        "5.1": { decision: "confirmed", reason: "No table anywhere." },
        "8.2": { decision: "open", reason: "The validator was not at hand." },
      }),
    ).audit;

  it("is not asked of a model again, nor put on trial", () => {
    const asked = (a: AuditResult): string[] => buildAdjudicationWorklist(a, { standard: "rgaa", cwd: root }).map((i) => i.criteriaId);
    expect(asked(audit)).toEqual(expect.arrayContaining(["5.1", "8.2"]));
    const after = settled();
    expect(asked(after).filter((id) => ["5.1", "8.2"].includes(id))).toEqual([]);
    expect(conformityClaimsFromAudit(audit, "rgaa").map((c) => c.criteriaId)).toEqual(["8.6"]);
    expect(conformityClaimsFromAudit(after, "rgaa")).toEqual([]);
  });

  it("is not overturned by a refutation or by the judge", () => {
    const after = settled();
    const [claim] = buildConformityWorklist(conformityClaimsFromAudit(audit, "rgaa"));
    const pruned = pruneRefuted(after, "rgaa", [{ ...claim!, verdict: "refuted" }]);
    expect(rowOf(pruned.audit, "8.6")).toMatchObject({ status: "C", human: { state: "confirmed" } });
    // The same refutation, without the person, takes the claim back.
    expect(rowOf(pruneRefuted(audit, "rgaa", [{ ...claim!, verdict: "refuted" }]).audit, "8.6").status).toBe("manual");

    const judged = (a: AuditResult): AuditResult => {
      const { file } = buildSecondReading(a, { standard: "rgaa", cwd: root });
      for (const e of file.entries) if (e.criterion === "8.6") e.decisions = [{ cells: ["rgaa:8.6.*@*"], decision: "undecided", reason: "Not sure." }];
      return applySecondReading(a, { ...file, judge: { session: "judge-1", model: "none", parameters: {} } }, { cwd: root }).audit;
    };
    expect(rowOf(judged(audit), "8.6").status).toBe("manual");
    expect(rowOf(judged(after), "8.6")).toMatchObject({ status: "C", human: { state: "confirmed" } });
  });

  it("holds on the pages a limited review covered, and on no other", () => {
    const r = review(audit, root, answered, { scope: { pages: ["contact"] } });
    expect(r.session).toMatchObject({ mode: "validation", scope: { pages: ["contact"] } });
    expect(rowOf(r.audit, "8.3").human).toMatchObject({ state: "partial" });
    expect(onPage(r.audit, "contact", "8.3").human).toMatchObject({ state: "confirmed" });
    expect(onPage(r.audit, "accueil", "8.3").human).toBeUndefined();
    expect(conformityStatus(r.audit, "rgaa")).toMatchObject({ status: "unavailable", humanDecided: 0 });
  });

  // What an auditor confirmed is the status they were shown. « Conforming » and « not applicable » are
  // recorded under one, and are two answers.
  describe("a conformity that became « not applicable » on the same evidence", () => {
    const confirm = only({ "8.6": { decision: "confirmed", reason: "Read on that page." } });
    const became = (a: AuditResult, status: "C" | "NA"): AuditResult => {
      const next = structuredClone(a);
      Object.assign(next.packAdjudication!.criteria.find((c) => c.id === "8.6")!, { status });
      return next;
    };
    const HOMES = ["accueil", OPENED, CLICKED, CLOSED];
    const onlyOn = (...pages: string[]) => ({ scope: { pages }, auditor: { name: `Auditor of ${pages[0]}`, organisation: "Example Audits" } });

    it("is not what the auditor confirmed, on the page nor on the run another one completes", () => {
      const first = review(audit, root, confirm, onlyOn(...HOMES)).audit;
      expect(onPage(first, "accueil", "8.6").human).toMatchObject({ state: "confirmed" });
      const both = review(became(first, "NA"), root, confirm, onlyOn("contact")).audit;
      expect(onPage(both, "accueil", "8.6")).toMatchObject({ inapplicable: true, human: { state: "outdated", why: ["status"] } });
      expect(onPage(both, "contact", "8.6").human).toMatchObject({ state: "confirmed" });
      expect(rowOf(both, "8.6").human).toMatchObject({ state: "outdated", why: ["status"], places: HOMES });
      // Confirmed again as it is now, it counts again.
      const again = review(both, root, confirm, onlyOn(...HOMES)).audit;
      expect(onPage(again, "accueil", "8.6").human).toMatchObject({ state: "confirmed" });
      expect(rowOf(again, "8.6").human).toMatchObject({ state: "confirmed" });
    });

    it("is confirmed for good by a validation of that very status, and no longer once it conforms", () => {
      const whole = review(became(audit, "NA"), root, confirm).audit;
      expect(rowOf(whole, "8.6")).toMatchObject({ inapplicable: true, human: { state: "confirmed" } });
      expect(rowOf(became(whole, "C"), "8.6").human).toMatchObject({ state: "outdated", why: ["status"] });
    });

    it("outdates a record written before the two were told apart only where it could be the other", () => {
      const legacy = (a: AuditResult): AuditResult => {
        const next = structuredClone(a);
        const plain = (s: Status): Status => (s === "NA" ? "C" : s);
        for (const r of next.humanReview!.records) {
          r.status = plain(r.status);
          for (const p of Object.values(r.on)) p.statuses = p.statuses.map(plain);
        }
        return next;
      };
      const conforming = legacy(review(audit, root, confirm).audit);
      expect(rowOf(conforming, "8.6").human).toMatchObject({ state: "confirmed" });
      expect(rowOf(became(conforming, "NA"), "8.6").human).toMatchObject({ state: "outdated", why: ["status"] });
      // The proposal it confirmed says which of the two it was.
      const absent = legacy(review(became(audit, "NA"), root, confirm).audit);
      expect(rowOf(absent, "8.6").human).toMatchObject({ state: "confirmed" });
      expect(onPage(absent, "contact", "8.6").human).toMatchObject({ state: "confirmed" });
      expect(rowOf(became(absent, "C"), "8.6").human).toMatchObject({ state: "outdated" });
    });
  });
});

describe("an audit of sources, with no capture", () => {
  const write = (name: string, body: string): string => {
    const file = join(root, name);
    writeFileSync(file, `<!doctype html>\n<html lang="en"><head><title>${name}</title></head>\n<body><main><h1>${name}</h1>\n${body}\n</main></body></html>\n`);
    return file;
  };

  it("asks again for the criteria whose source changed, and for no other", () => {
    const file = write("page.html", '<img src="a.png">\n<a href="/b">Next</a>');
    const sources = runAudit({ inputs: [file] });
    const confirm = { decision: "confirmed", reason: "Seen in the source." };
    const r = review(sources, root, only({ "1.1": confirm, "8.3": confirm, "5.1": confirm }));
    expect(r.issues).toEqual([]);
    expect(rowOf(r.audit, "1.1").human).toMatchObject({ state: "confirmed" });
    expect(rowOf(reread(r.audit, root), "1.1").human).toMatchObject({ state: "confirmed" });

    write("page.html", '<img src="other.png">\n<a href="/b">Next</a>');
    const later = reread(r.audit, root);
    expect(rowOf(later, "1.1")).toMatchObject({ status: "NC", human: { state: "outdated", why: ["evidence"] } });
    expect(rowOf(later, "5.1").human).toMatchObject({ state: "confirmed" });
    expect(rowOf(later, "8.3").human).toMatchObject({ state: "confirmed" });
  });

  it("asks again for a title read beside a heading that has changed since", () => {
    const page = (h1: string): string =>
      `<!doctype html>\n<html lang="en"><head>\n<title>Home</title>\n</head>\n<body><main><h1>${h1}</h1>\n<p>Open every day.</p>\n</main></body></html>\n`;
    const file = join(root, "page.html");
    writeFileSync(file, page("Home"));
    const r = review(
      runAudit({ inputs: [file] }),
      root,
      only({ "8.6": { decision: "open", reason: "To be read with the client." }, "8.3": { decision: "confirmed", reason: "Seen in the source." } }),
    );
    expect(rowOf(reread(r.audit, root), "8.6").human).toMatchObject({ state: "open" });
    writeFileSync(file, page("Invoices"));
    expect(rowOf(reread(r.audit, root), "8.6").human).toMatchObject({ state: "outdated", why: ["evidence"] });
    expect(rowOf(reread(r.audit, root), "8.3").human).toMatchObject({ state: "confirmed" });
  });
});

// A MODEL'S NON-CONFORMITY ON ONE PAGE, reviewed page by page.
describe("a review limited to some pages", () => {
  const at = (page: string) => ({ file: `.ultra11y/pages/${page}/dom.html`, line: 1, selector: "title", snippet: firstLine(root, page).slice(0, 60) });
  const failure = (page: string) => ({ ...at(page), message: `The title of ${page} does not name it.`, severity: "majeur" as const, normativeRef: "8.6.1" });
  /** 8.6 non-conforming on the home page, conforming on the last state of the menu. */
  const drafted = (...failing: string[]): AuditResult => {
    const { packAdjudication: _first, ...open } = audit;
    const [item] = buildAdjudicationWorklist(open, { standard: "rgaa", cwd: root }).filter((i) => i.criteriaId === "8.6");
    const r = applyAdjudication(
      open,
      {
        tool: "ultra11y",
        kind: "adjudication",
        schemaVersion: 2,
        standard: "rgaa",
        auditDate: audit.date,
        scope: { criteria: ["8.6"] },
        items: [
          {
            ...item!,
            verdict: "NC",
            justification: "One title is wrong.",
            findings: (failing.length ? failing : ["accueil"]).map(failure),
            pages: { [CLOSED]: { verdict: "C", justification: "The title names the page.", citations: [{ ...at(CLOSED), tests: ["8.6.1"] }] } },
          },
        ],
      },
      { cwd: root },
    );
    expect(r.issues).toEqual([]);
    return r.audit;
  };
  const revised = { decision: "revised", reason: BY_HAND, revision: { verdict: "NC", justification: BY_HAND } };

  it("adds to what stands on the other pages, and takes nothing from them", () => {
    const draft = drafted();
    const r = review(draft, root, () => ({ ...revised, revision: { ...revised.revision, findings: [failure("contact")] } }), {
      scope: { criteria: ["8.6"], pages: ["contact"] },
    });
    expect(r.issues).toEqual([]);
    expect(rowOf(r.audit, "8.6")).toMatchObject({ status: "NC", human: { state: "partial" } });
    expect(
      rowOf(r.audit, "8.6")
        .occurrences.map((f) => f.message)
        .sort(),
    ).toEqual(["The title of accueil does not name it.", "The title of contact does not name it."]);
    expect(onPage(r.audit, "contact", "8.6")).toMatchObject({ status: "NC", human: { state: "confirmed" } });
    // What another page held is still there, and still the model's: nobody has read it.
    for (const [page, status] of [
      ["accueil", "NC"],
      [CLOSED, "C"],
    ] as const) {
      expect(onPage(r.audit, page, "8.6"), page).toMatchObject({ status, decidedBy: "agent" });
      expect(onPage(r.audit, page, "8.6").auditor, page).toBeUndefined();
      expect(pageGridModel(r.audit, derivePages(r.audit, pagesOf(r.audit)), "rgaa", "en").human.has(`8.6|${page}`), page).toBe(false);
    }
  });

  it("settles a page without reopening the others", () => {
    const seen = { justification: BY_HAND, complementaryEvidence: BY_HAND, citations: [at("contact")] };
    const r = review(drafted(), root, () => ({ decision: "confirmed", reason: "Nothing to add.", pages: { contact: { verdict: "C", ...seen } } }), {
      scope: { criteria: ["8.6"], pages: ["contact"] },
    });
    expect(r.issues).toEqual([]);
    expect(onPage(r.audit, "contact", "8.6")).toMatchObject({ status: "C", decidedBy: "human" });
    expect(onPage(r.audit, "accueil", "8.6")).toMatchObject({ status: "NC", decidedBy: "agent" });
    expect(rowOf(r.audit, "8.6").status).toBe("NC");
  });

  it("keeps what is missing from the whole site, which no page settles", () => {
    const citations = [{ file: ".ultra11y/pages/accueil/dom.html", line: 1, selector: "html", snippet: firstLine(root, "accueil").slice(0, 50) }];
    const missing = review(
      audit,
      root,
      only({ "12.1": { decision: "revised", reason: BY_HAND, revision: { verdict: "NC", justification: BY_HAND, siteWide: "12.1.1", citations } } }),
    );
    expect(missing.issues).toEqual([]);
    expect(rowOf(missing.audit, "12.1")).toMatchObject({ status: "NC", human: { state: "confirmed" } });
    const { humanReview: _reviewed, ...proposal } = missing.audit;
    const r = review(proposal, root, () => ({ ...revised, revision: { ...revised.revision, findings: [{ ...failure("contact"), normativeRef: "12.1.1" }] } }), {
      scope: { criteria: ["12.1"], pages: ["contact"] },
    });
    expect(r.issues[0]!.why.join()).toContain("the whole site's");
  });

  it("refuses a verdict on a page it is not about", () => {
    const beyond = { [CLOSED]: { verdict: "NA", justification: BY_HAND, complementaryEvidence: BY_HAND } };
    const r = review(drafted(), root, () => ({ ...revised, revision: { ...revised.revision, findings: [failure("contact")], pages: beyond } }), {
      scope: { criteria: ["8.6"], pages: ["contact"] },
    });
    expect(r.issues[0]!.why.join()).toContain(`this review is not about ${CLOSED}`);
  });

  it("refuses a new failure found outside its pages, and keeps the ones that stood there", () => {
    const on = (file: string) =>
      review(
        drafted("contact"),
        root,
        () => ({ ...revised, revision: { ...revised.revision, findings: [failure("contact"), { ...failure("accueil"), file }] } }),
        {
          scope: { criteria: ["8.6"], pages: ["contact"] },
        },
      );
    for (const file of [".ultra11y/pages/accueil/dom.html", "./.ultra11y/pages/contact/../accueil/dom.html", join(root, ".ultra11y/pages/accueil/dom.html")]) {
      const r = on(file);
      expect(r.issues[0]?.why.join(), file).toContain("this review is not about accueil");
      expect(onPage(r.audit, "accueil", "8.6").status, file).toBe("manual");
    }
    const everywhere = review(audit, root, () => ({ ...revised, revision: { ...revised.revision, siteWide: "8.6.1", citations: [at("contact")] } }), {
      scope: { criteria: ["8.6"], pages: ["contact"] },
    });
    expect(everywhere.issues[0]?.why.join()).toContain("`siteWide` speaks of the whole site");
    expect(on("src/nowhere.html").issues[0]?.why.join()).toContain("src/nowhere.html");
    // Within its pages the failure is taken, and the one of the home page stays (see above).
    const here = review(drafted(), root, () => ({ ...revised, revision: { ...revised.revision, findings: [failure("contact")] } }), {
      scope: { criteria: ["8.6"], pages: ["contact"] },
    });
    expect(here.issues).toEqual([]);
    expect(onPage(here.audit, "accueil", "8.6")).toMatchObject({ status: "NC", decidedBy: "agent" });
  });

  it("contests what it was shown, and nothing that stands elsewhere", () => {
    const here = review(drafted(), root, () => ({ decision: "contested", reason: "The title does name the page." }), {
      scope: { criteria: ["8.6"], pages: ["accueil"] },
    });
    expect(onPage(here.audit, "accueil", "8.6").status).toBe("manual");
    const there = review(drafted(), root, () => ({ decision: "contested", reason: "Nothing wrong on this page." }), {
      scope: { criteria: ["8.6"], pages: ["contact"] },
    });
    expect(rowOf(there.audit, "8.6")).toMatchObject({ status: "NC", human: { state: "partial" } });
    expect(onPage(there.audit, "accueil", "8.6")).toMatchObject({ status: "NC" });
    // Both pages have a finding, and one of them is contested.
    const one = review(drafted("accueil", "contact"), root, () => ({ decision: "contested", reason: "The title of the contact page is right." }), {
      scope: { criteria: ["8.6"], pages: ["contact"] },
    });
    expect(one.refused ?? one.issues).toEqual([]);
    expect(rowOf(one.audit, "8.6").occurrences.map((f) => f.message)).toEqual(["The title of accueil does not name it."]);
  });
});

describe("a revision that says more than a verdict", () => {
  const nested = (extra: Record<string, unknown>) =>
    review(
      audit,
      root,
      () => ({
        decision: "revised",
        reason: BY_HAND,
        revision: { verdict: "C", justification: BY_HAND, complementaryEvidence: "Manual testing.", citations: [], ...extra },
      }),
      { scope: { criteria: ["8.6"] } },
    );

  it("rules the criterion it was asked about, whatever it names", () => {
    const r = nested({ criteriaId: "9.1", evidence: [], evidenceComplete: true, decidedBy: "agent", auditor: { name: "Somebody Else" } });
    expect(rowOf(r.audit, "9.1").decidedBy).not.toBe("human");
    expect(r.audit.humanReview?.records.map((x) => x.criterion) ?? []).not.toContain("9.1");
    expect(r.audit.packAdjudication!.criteria.find((c) => c.id === "9.1")).toBeUndefined();
  });

  it("ends when the verdict is refused", () => {
    const r = nested({ criteriaId: "9.1", verdict: "NC", findings: [{ file: "nowhere.html", line: 1, message: "No.", normativeRef: "9.1.1" }] });
    expect(r.refused).toMatchObject({ code: "empty" });
    expect(r.issues.map((i) => i.criterion)).toEqual(["8.6"]);
  });
});

describe("an abstention, beside a failure the engine proved", () => {
  /** 1.1 fails on the home page and its states. The contact page has no image: that is all it rules. */
  const abstained = (verdict: "manual" | "C", record = true): AuditResult => {
    const item = {
      criteriaId: "1.1",
      automatability: "judgment",
      evidence: [],
      findings: [],
      verdict,
      reason: verdict === "manual" ? "undecidable" : null,
      justification: BY_HAND,
      complementaryEvidence: BY_HAND,
      decidedBy: "human",
      auditor: AUDITOR_ONE,
      ...(verdict === "manual"
        ? {
            pages: {
              contact: {
                verdict: "NA",
                justification: BY_HAND,
                complementaryEvidence: BY_HAND,
                citations: [{ file: ".ultra11y/pages/contact/dom.html", line: 1 }],
              },
            },
          }
        : { citations: [] }),
    };
    const adj = {
      tool: "ultra11y",
      kind: "adjudication",
      schemaVersion: 2,
      standard: "rgaa",
      auditDate: audit.date,
      scope: { criteria: ["1.1"] },
      items: [item],
    } as unknown as AdjudicationFile;
    hydrateAdjudication(adj, audit, { cwd: root });
    if (verdict === "C") adj.items[0]!.citations = adj.items[0]!.evidence.slice(0, 1);
    const r = applyAdjudication(audit, adj, { cwd: root });
    expect(r.issues).toEqual([]);
    if (record) recordHumanVerdicts(audit, r.audit, adj, new Set(["1.1"]), { cwd: root });
    return r.audit;
  };

  it.each(["manual", "C"] as const)("keeps the failure, and says of nobody that they confirmed it (%s)", (verdict) => {
    const r = abstained(verdict);
    expect(rowOf(r, "1.1")).toMatchObject({ status: "NC", human: { state: "open" } });
    expect(onPage(r, "accueil", "1.1")).toMatchObject({ status: "NC", human: { state: "open" } });
    // The page they did rule is theirs.
    expect(onPage(r, "contact", "1.1")).toMatchObject({ status: "C", human: { state: "confirmed" } });
    const rest = review(r, root, answered);
    expect(conformityStatus(r, "rgaa").status).toBe("unavailable");
    // It is still offered, and only confirming it makes it theirs.
    expect(rest.session!.counts.offered).toBe(106);
    expect(rowOf(rest.audit, "1.1")).toMatchObject({ status: "NC", human: { state: "confirmed" } });
    expect(conformityStatus(rest.audit, "rgaa").status).toBe("available");
  });

  it("is not a person's either when no review recorded it", () => {
    const r = abstained("manual", false);
    expect(rowOf(r, "1.1")).toMatchObject({ status: "NC" });
    expect(humanAnswers(rowOf(r, "1.1"))).toBe(false);
    expect(humanAnswers(onPage(r, "contact", "1.1"))).toBe(true);
  });
});
