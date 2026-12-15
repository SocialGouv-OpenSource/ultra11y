// A NAMED HUMAN OVER THE WHOLE GRID (#271): what they confirm, contest, rule or leave open, what the
// grid states then, and what is left of it once the evidence has changed.
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AdjudicationFile, applyAdjudication, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { conformityNotice, conformityStatus } from "../src/conformity.js";
import { agentSession } from "../src/agent-session.js";
import { buildHumanReview } from "../src/human-review.js";
import { derivePages, pageView, pagesOf } from "../src/pages.js";
import { pruneRefuted } from "../src/refute.js";
import { applySecondReading, buildSecondReading } from "../src/second-reading.js";
import { finalVerdicts, nonConformingFindings, retiredFindings } from "../src/standards/index.js";
import type { AuditResult } from "../src/types.js";
import { buildConformityWorklist, conformityClaimsFromAudit } from "../src/verify.js";
import { AUDITOR_ONE, BY_HAND, answered, firstLine, only, proposedAudit, recapture, reread, review, rowOf } from "./reviewed-audit.js";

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
    expect(review(audit, root, answered, { auditor: { name: " ", organisation: "Example Audits" } })).toMatchObject({ refused: { code: "auditor" } });
    expect(agentSession({})).toBeUndefined();
    expect(agentSession({ AGENT: "0", USER: "someone" })).toBeUndefined();
    expect(agentSession({ CODEX_SANDBOX: "seatbelt" })).toBe("CODEX_SANDBOX");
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
});
