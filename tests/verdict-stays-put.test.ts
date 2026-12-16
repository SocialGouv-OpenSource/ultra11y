// A VERDICT STAYS ON THE PAGE, THE STATE AND THE FINDING IT WAS GIVEN FOR, from the ruling to the second
// reading, the trial, the ledger and the review of a named auditor. Every capture is synthetic, and the
// answers are a script's: no model, no browser.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AdjudicationFile, type AdjudicationItem, type PageVerdict, applyAdjudication, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { buildCollection } from "../src/collection.js";
import { runAudit } from "../src/audit.js";
import { conformityStatus } from "../src/conformity.js";
import { buildHumanReview } from "../src/human-review.js";
import { type VerdictLedger, entriesFrom, mergeLedger, replayLedger } from "../src/ledger.js";
import { attributePages, derivePages, pageView, pagesOf } from "../src/pages.js";
import { renderPageReport } from "../src/pages-report.js";
import { pruneRefuted, reconciled } from "../src/refute.js";
import { renderPackReportDocuments } from "../src/report.js";
import { type RawDecision, applySecondReading, buildSecondReading, readingLedger } from "../src/second-reading.js";
import { snapshotPageId } from "../src/snapshot.js";
import { finalVerdicts, loadPack } from "../src/standards/index.js";
import { testRecord } from "../src/test-record.js";
import { buildTickets } from "../src/tickets/grain.js";
import type { AuditResult, PageScope } from "../src/types.js";
import { type VerifyItem, buildWorklist, heldToClaims, matchClaims } from "../src/verify.js";
import { auditCaptures, wholeCapture, writeSnapshot } from "./complete-capture.js";
import { answered, review } from "./reviewed-audit.js";

let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "u-stays-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const file = (page: string): string => `.ultra11y/pages/${page}/dom.html`;
const capture = (id: string, body = '<p>Les horaires de la semaine.</p><a href="/plan">Plan du site</a>', meta: Record<string, unknown> = {}): void => {
  const dom = `<html lang="fr"><head>\n<title>Page ${id}</title>\n</head><body><main id="main">\n<h1>${id}</h1>\n${body}\n</main></body></html>`;
  writeSnapshot(root, wholeCapture(id, dom, {}, meta));
};
/** Any line of a page, as a citation of it. */
const at = (page: string, mark: string, selector: string) => {
  const lines = readFileSync(join(root, file(page)), "utf8").split("\n");
  const line = lines.findIndex((l) => l.includes(mark));
  return { file: file(page), line: line + 1, selector, snippet: lines[line]!.match(new RegExp(`<[^<>]*${mark}[^<>]*>(?:[^<]*)`))?.[0] ?? lines[line]! };
};
const title = (page: string) => at(page, "title", "title");
const badTitle = (page: string) => ({
  ...title(page),
  message: `The title of ${page} does not say what the page is.`,
  severity: "majeur" as const,
  normativeRef: "8.6.1",
});

const worklist = (audit: AuditResult, id: string, pages?: string[]): AdjudicationItem =>
  buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root, ...(pages ? { pages } : {}) }).find((i) => i.criteriaId === id)!;
const ruling = (audit: AuditResult, id: string, over: Partial<AdjudicationItem>, pages?: string[]): AdjudicationFile => ({
  tool: "ultra11y",
  kind: "adjudication",
  schemaVersion: 2,
  standard: "rgaa",
  auditDate: audit.date,
  scope: { criteria: [id], ...(pages ? { pages } : {}) },
  items: [{ ...worklist(audit, id, pages), ...over }],
});
const fold = (audit: AuditResult, adj: AdjudicationFile) => applyAdjudication(audit, structuredClone(adj), { cwd: root });
const clears = (page: string, over: Partial<PageVerdict> = {}): PageVerdict => ({
  verdict: "C",
  justification: `The title of ${page} says what the page is.`,
  citations: [{ ...title(page), tests: ["8.6.1"] }],
  ...over,
});
const fails = (page: string): PageVerdict => ({ verdict: "NC", justification: `The title of ${page} is wrong.`, findings: [badTitle(page)] });
const ledgerOf = (audit: AuditResult, adj: AdjudicationFile): VerdictLedger =>
  mergeLedger(undefined, "rgaa", entriesFrom(adj, new Set(adj.items.map((i) => i.criteriaId)), audit.date, root, pagesOf(audit)));

/** The status of one criterion on the run and on every page, with the pages of its occurrences. */
const standing = (given: AuditResult, id: string) => {
  const audit = structuredClone(given);
  attributePages(audit, pagesOf(audit));
  const of = (a: AuditResult, page?: string) => {
    const v = finalVerdicts(a, "rgaa", page).find((x) => x.id === id)!;
    return v.inapplicable ? "NA" : v.status;
  };
  const run = finalVerdicts(audit, "rgaa").find((x) => x.id === id)!;
  return {
    run: of(audit),
    on: run.occurrences.map((f) => snapshotPageId(f.file)).sort(),
    ...Object.fromEntries(derivePages(audit, pagesOf(audit)).map((p) => [p.id, of(pageView(audit, p), p.id)])),
  };
};
/** A judge who upholds everything but this criterion. */
const judged = (audit: AuditResult, id: string, decide: (findings: { id: string; file: string }[]) => RawDecision[]) => {
  const { file: reading } = buildSecondReading(audit, { standard: "rgaa", cwd: root });
  for (const e of reading.entries)
    e.decisions =
      e.criterion === id
        ? decide(e.proposal.findings)
        : [
            {
              cells: [`rgaa:${e.criterion}.*@*`],
              findings: e.proposal.findings.map((f) => f.id),
              decision: "confirmed",
              reason: "It holds.",
              evidence: [title(audit.scope.pagesAudited![0]!)],
            },
          ];
  return applySecondReading(audit, reading, { cwd: root });
};

describe("a failure given for one page", () => {
  const both = (): { base: AuditResult; adj: AdjudicationFile; audit: AuditResult } => {
    capture("a");
    capture("b");
    const base = auditCaptures(root);
    const adj = ruling(base, "8.6", { verdict: "NC", findings: [badTitle("a")], pages: { b: fails("b") } });
    const r = fold(base, adj);
    expect(r.issues).toEqual([]);
    return { base, adj, audit: r.audit };
  };

  it("is one of the criterion's, in the run, the flat list and the ledger", () => {
    const { base, adj, audit } = both();
    expect(standing(audit, "8.6")).toEqual({ run: "NC", on: ["a", "b"], a: "NC", b: "NC" });
    expect(audit.findings.filter((f) => f.ruleId === "agent:8.6").map((f) => f.file)).toEqual([file("a"), file("b")]);
    const ledger = ledgerOf(base, adj);
    expect(ledger.entries[0]!.findings!.map((f) => f.file)).toEqual([file("a"), file("b")]);
    const replay = replayLedger(base, ledger, { cwd: root, standard: "rgaa" });
    expect(standing(applyAdjudication(base, replay.adj, { cwd: root }).audit, "8.6")).toEqual(standing(audit, "8.6"));
  });

  it("is put to the second reader, who cannot leave the criterion open over it", () => {
    const { audit } = both();
    const withdrawA = (ids: string[]) =>
      judged(audit, "8.6", (found) => [
        { findings: found.filter((f) => ids.includes(f.file)).map((f) => f.id), decision: "revised", reason: "It is right.", evidence: [title("a")] },
        {
          cells: ["rgaa:8.6.*@*"],
          decision: "revised",
          reason: "Nothing settles it.",
          evidence: [title("a")],
          revision: { verdict: "manual", reason: "undecidable" },
        },
      ]);
    const partly = withdrawA([file("a")]);
    expect(partly.reading!.entries.find((e) => e.criterion === "8.6")).toMatchObject({ outcome: "not-judged" });
    expect(standing(partly.audit, "8.6")).toMatchObject({ run: "NC", b: "NC" });
    expect(standing(withdrawA([file("a"), file("b")]).audit, "8.6")).toEqual({ run: "manual", on: [], a: "manual", b: "manual" });
  });

  it("is what a named auditor confirms, and their decision stands on its page", () => {
    const { audit } = both();
    const r = review(audit, root, (e) => (e.criterion === "8.6" ? { decision: "confirmed", reason: "Reproduced on both pages." } : undefined));
    expect(r.issues).toEqual([]);
    for (const page of derivePages(r.audit, pagesOf(r.audit)))
      expect(finalVerdicts(pageView(r.audit, page), "rgaa", page.id).find((v) => v.id === "8.6")!.human).toMatchObject({ state: "confirmed" });
  });

  it("contradicts the conformity of a page that ships the same source, unless that page is released from it", () => {
    capture("a");
    capture("b");
    writeFileSync(join(root, "Head.html"), "<head>\n<title>Page</title>\n</head>\n");
    const base = runAudit({ inputs: [join(root, file("a")), join(root, file("b")), join(root, "Head.html")] });
    const read = auditCaptures(root);
    base.scope = {
      ...base.scope,
      pages: read.scope.pages!.map((p) => ({ ...p, sources: ["Head.html"] })),
      pagesAudited: ["a", "b"],
      collection: read.scope.collection,
    };
    const shared = { ...badTitle("a"), file: "Head.html", line: 2, snippet: "<title>Page</title>" };
    const a: PageVerdict = { ...fails("a"), findings: [shared] };
    const over = (b: PageVerdict) => ruling(base, "8.6", { verdict: "NC", findings: [badTitle("a")], pages: { a, b } });
    expect(fold(base, over(clears("b"))).issues.join("\n")).toContain('name it in notShownHere: ["Head.html:2"]');
    const released = fold(base, over(clears("b", { notShownHere: ["Head.html:2"] })));
    expect(released.issues).toEqual([]);
    expect(standing(released.audit, "8.6")).toMatchObject({ a: "NC", b: "C" });
  });
});

describe("a failure the second reader adds", () => {
  it("takes the conformity of its page, in the audit and in the ledger", () => {
    for (const id of ["a", "b", "c"]) capture(id);
    const base = auditCaptures(root);
    const adj = ruling(base, "8.6", { verdict: "NC", findings: [badTitle("a")], pages: { b: clears("b"), c: clears("c") } });
    const audit = fold(base, adj).audit;
    expect(standing(audit, "8.6")).toMatchObject({ a: "NC", b: "C", c: "C" });
    const r = judged(audit, "8.6", (found) => [
      { findings: found.map((f) => f.id), decision: "confirmed", reason: "It is wrong.", evidence: [title("a")] },
      {
        cells: ["rgaa:8.6.*@*"],
        decision: "revised",
        reason: "The other page fails too.",
        evidence: [title("b")],
        revision: { verdict: "NC", findings: [badTitle("b")] },
      },
    ]);
    expect(r.reading).toMatchObject({ status: "complete" });
    const now = { run: "NC", on: ["a", "b"], a: "NC", b: "NC", c: "C" };
    expect(standing(r.audit, "8.6")).toEqual(now);
    const ledger = readingLedger(ledgerOf(base, adj), r, root);
    const replay = replayLedger(base, ledger, { cwd: root, standard: "rgaa" });
    const again = applyAdjudication(base, replay.adj, { cwd: root, residualReasons: replay.residualReasons });
    expect(again.issues).toEqual([]);
    expect(standing(again.audit, "8.6")).toEqual(now);
  });
});

describe("a second reader who cannot decide", () => {
  const undecided = (verdict: "NC" | "manual") => {
    for (const id of ["a", "b", "c"]) capture(id);
    const base = auditCaptures(root);
    const adj = ruling(base, "8.6", {
      verdict,
      ...(verdict === "NC" ? { findings: [badTitle("a")] } : { reason: "undecidable" }),
      pages: { b: clears("b"), c: clears("c") },
    });
    return { base, adj, audit: fold(base, adj).audit };
  };
  const cells = (...pages: string[]) => pages.map((p) => `rgaa:8.6.*@${p}:initial`);
  it.each(["NC", "manual"] as const)("reopens the conformity of the page they doubt, under a run that is %s, and no other", (verdict) => {
    const { base, adj, audit } = undecided(verdict);
    const r = judged(audit, "8.6", (found) => [
      { cells: cells("a", "c"), findings: found.map((f) => f.id), decision: "confirmed", reason: "It holds.", evidence: [title("c")] },
      { cells: cells("b"), decision: "undecided", reason: "The title may be the section's." },
    ]);
    expect(r.reading).toMatchObject({ status: "complete" });
    expect(standing(r.audit, "8.6")).toMatchObject({ run: verdict, b: "manual", c: "C" });
    const entry = readingLedger(ledgerOf(base, adj), r, root).entries[0]!;
    expect(Object.keys(entry.pages ?? {})).toEqual(["c"]);
  });

  it("who does not answer leaves no page conforming on a model's word", () => {
    const { audit } = undecided("NC");
    expect(standing(judged(audit, "8.6", () => []).audit, "8.6")).toMatchObject({ run: "NC", a: "NC", b: "manual", c: "manual" });
  });
});

describe("a conformity replayed from the ledger", () => {
  const LINK = '<a href="/search">Recherche</a>';
  const audited = (b = "") => {
    capture("a", `<p>${LINK}</p>`);
    capture("b", b ? `<p>${b}</p>` : "<p>Rien.</p>");
    capture("c", "<p>Rien.</p>");
    // Read by the run, and cited by nothing.
    capture("d", '<p><a href="/plan">Plan du site</a></p>');
    return auditCaptures(root);
  };
  const absent = (page: string): PageVerdict => ({
    verdict: "NA",
    justification: "No link on this page.",
    citations: [{ ...at(page, "main", "main"), tests: worklist(audited(), "6.1").testIds }],
  });
  const recorded = () => {
    const base = audited();
    const item = worklist(base, "6.1");
    const adj = ruling(base, "6.1", {
      verdict: "C",
      justification: "Every link says where it goes.",
      citations: [{ ...at("a", "href", "a"), tests: item.testIds }],
      pages: { b: absent("b"), c: absent("c") },
    });
    const r = fold(base, adj);
    expect(r.issues).toEqual([]);
    expect(standing(r.audit, "6.1")).toMatchObject({ run: "C", a: "C", b: "NA", c: "NA", d: "C" });
    return { base, ledger: ledgerOf(base, adj) };
  };
  const replayed = (base: AuditResult, ledger: VerdictLedger) => {
    const r = replayLedger(base, ledger, { cwd: root, standard: "rgaa" });
    const folded = applyAdjudication(base, r.adj, { cwd: root, residualReasons: r.residualReasons, withdrawn: r.withdrawn });
    expect(folded.rejectedCriteria).toEqual([]);
    return { r, audit: folded.audit };
  };

  it("asks again about the page that gained what was never seen there, and about no other", () => {
    const { ledger } = recorded();
    const { r, audit } = replayed(audited(LINK), ledger);
    expect(r.stalePages).toEqual([{ criterion: "6.1", page: "b" }]);
    expect(standing(audit, "6.1")).toEqual({ run: "manual", on: [], a: "C", b: "manual", c: "NA", d: "C" });
    const record = audit.packAdjudication!.criteria.find((c) => c.id === "6.1")!;
    expect(record.refusals).toEqual([{ criterion: "6.1", verdict: "NA", tests: [], page: "b", cause: "evidence-changed" }]);
  });

  it("asks nothing where nothing changed", () => {
    const { base, ledger } = recorded();
    const { r, audit } = replayed(base, ledger);
    expect(r.stalePages).toEqual([]);
    expect(standing(audit, "6.1")).toEqual({ run: "C", on: [], a: "C", b: "NA", c: "NA", d: "C" });
  });
});

describe("what is missing from the whole site", () => {
  const menu = () => {
    writeFileSync(
      join(root, "menu.html"),
      '<html lang="fr"><head><title>Menu</title></head><body>\n<nav aria-label="Menu"><a href="/a">A</a></nav>\n<main><h1>A</h1></main></body></html>',
    );
    return runAudit({ inputs: [join(root, "menu.html")] });
  };
  const missing = (audit: AuditResult) => {
    const item = worklist(audit, "12.1");
    return fold(
      audit,
      ruling(audit, "12.1", { verdict: "NC", siteWide: "12.1.1", findings: [], justification: "No second navigation system.", citations: [item.evidence[0]!] }),
    );
  };

  it("is not established on pages nobody captured", () => {
    const audit = menu();
    audit.scope.sample = { pages: ["a", "b"].map((id) => ({ id, name: id, url: `https://example.test/${id}` })) } as AuditResult["scope"]["sample"];
    audit.scope.collection = buildCollection(audit, root);
    expect(audit.scope.collection!.entries.map((e) => e.status)).toEqual(["missing", "missing"]);
    const r = missing(audit);
    expect(r.issues.join("\n")).toContain("a siteWide NC needs every page in scope collected");
    expect(standing(r.audit, "12.1").run).toBe("manual");
    // What the engine reads in the sources is its own, as before.
    expect(finalVerdicts(audit, "rgaa").map((v) => v.status)).toEqual(finalVerdicts(menu(), "rgaa").map((v) => v.status));
  });

  it("still is on the sources of an audit that declares no page", () => {
    const r = missing(menu());
    expect(r.issues).toEqual([]);
    expect(standing(r.audit, "12.1").run).toBe("NC");
  });
});

describe("a worklist limited to some pages", () => {
  const limited = (finding: ReturnType<typeof badTitle>) => {
    capture("a");
    capture("b");
    const base = auditCaptures(root);
    return fold(base, ruling(base, "8.6", { verdict: "NC", findings: [finding] }, ["a"]));
  };
  it("takes no failure located on another one", () => {
    capture("b");
    const r = limited(badTitle("b"));
    expect(r.issues.join("\n")).toContain("is on page b, which this worklist was not shown");
    expect(standing(r.audit, "8.6")).toMatchObject({ run: "manual", a: "manual", b: "manual" });
  });
  it("takes the one it was shown", () => {
    capture("a");
    const r = limited(badTitle("a"));
    expect(r.issues).toEqual([]);
    expect(standing(r.audit, "8.6")).toMatchObject({ run: "NC", a: "NC" });
  });
  it("read again, takes none either", () => {
    capture("a");
    capture("b");
    const base = auditCaptures(root);
    const { file: reading } = buildSecondReading(base, { standard: "rgaa", cwd: root, scope: { pages: ["a"] } });
    for (const e of reading.entries)
      e.decisions = [
        e.criterion === "8.6"
          ? { cells: ["rgaa:8.6.*@*"], decision: "revised", reason: "Wrong.", evidence: [title("a")], revision: { verdict: "NC", findings: [badTitle("b")] } }
          : { cells: [`rgaa:${e.criterion}.*@*`], decision: "undecided", reason: "Not read." },
      ];
    const r = applySecondReading(base, reading, { cwd: root });
    expect(r.reading!.entries.find((e) => e.criterion === "8.6")).toMatchObject({ outcome: "not-judged" });
    expect(standing(r.audit, "8.6")).toMatchObject({ a: "manual", b: "manual" });
  });
});

describe("a decision of a named auditor on a state of a page", () => {
  it("gives no rate, and is asked again, once the state is no longer what they confirmed", () => {
    capture("a");
    capture("b");
    const narrow = "a-320";
    capture(narrow, undefined, { url: "https://example.test/a", viewport: { width: 320, height: 900 } });
    const base = auditCaptures(root);
    const given = (...pages: string[]) =>
      fold(base, ruling(base, "8.6", { verdict: "NC", findings: [badTitle("b")], pages: Object.fromEntries(pages.map((p) => [p, clears(p)])) })).audit;
    const everything = (audit: AuditResult, but?: string) =>
      review(audit, root, (e, item) => {
        if (e.criterion === but) return undefined;
        const said = answered(e, item)!;
        return e.proposal.status === "NC" ? { decision: "confirmed", reason: "Reproduced." } : said;
      });
    const first = everything(given("a", narrow));
    expect(first.issues).toEqual([]);
    expect(conformityStatus(first.audit, "rgaa")).toMatchObject({ status: "available" });
    // The same captures ruled again, and the same person's answers to what they are asked: whoever lists
    // what is left to review says so of that state.
    const next = { ...given("a"), humanReview: first.audit.humanReview };
    const left = (audit: AuditResult): string[] => buildHumanReview(audit, { standard: "rgaa", cwd: root }).file.entries.map((e) => e.criterion);
    const others = everything(next, "8.6");
    expect(left(others.audit)).toEqual(["8.6"]);
    expect(conformityStatus(others.audit, "rgaa")).toMatchObject({ status: "unavailable", reason: "not-human-validated", pendingPages: ["a"] });
    const settled = everything(others.audit);
    expect(left(settled.audit)).toEqual([]);
    expect(conformityStatus(settled.audit, "rgaa")).toMatchObject({ status: "available" });
  });
});

describe("a failure brought beside the pages already ruled", () => {
  const failure = { file: "src/Field.tsx", line: 4, advisory: false };
  const scopes: PageScope[] = ["one", "two"].map((id) => ({ id, name: id, url: `https://s.fr/${id}`, basis: "snapshot", sources: [failure.file] }));
  const beside = (two: { status: string; decidedBy?: "human"; notShownHere?: string[] }) =>
    reconciled<typeof failure, { status: string; findings?: (typeof failure)[]; notShownHere?: string[]; decidedBy?: string }>(
      { findings: [], pages: { one: { status: "NC", findings: [failure] }, two } },
      scopes,
      (f) => `${f.file}:${f.line}`,
    );

  it("is one of the run's, and takes the conformity of a page it also sits on", () => {
    expect(beside({ status: "C" })).toEqual({ findings: [failure], pages: { one: { status: "NC", findings: [failure] } } });
  });

  it("leaves what a named auditor ruled of that page, and says the failure is not theirs", () => {
    expect(beside({ status: "C", decidedBy: "human" }).pages!.two).toEqual({ status: "C", decidedBy: "human", notShownHere: ["src/Field.tsx:4"] });
  });
});

describe("two elements of one line failing the same test", () => {
  const LINE = '<p><a href="/prix">ici</a></p><p>Plan du site : <a href="/plan">ici</a></p>';
  const link = (href: string) => ({
    ...at("a", 'href="/prix"', "a"),
    snippet: `<a href="${href}">ici</a>`,
    message: `The link to ${href} does not say where it goes.`,
    severity: "majeur" as const,
    normativeRef: "6.1.1",
  });
  const PRICES = "The link to /prix does not say where it goes.";
  const both = (over: () => Partial<AdjudicationItem> = () => ({ findings: [link("/prix"), link("/plan")] })) => {
    capture("a", LINE);
    const base = auditCaptures(root);
    const adj = ruling(base, "6.1", { verdict: "NC", ...over() });
    const r = fold(base, adj);
    expect(r.issues).toEqual([]);
    return { base, adj, audit: r.audit };
  };
  const messages = (audit: AuditResult): string[] =>
    finalVerdicts(audit, "rgaa")
      .find((v) => v.id === "6.1")!
      .occurrences.map((f) => f.message);
  const withdraw = (audit: AuditResult) =>
    judged(audit, "6.1", (found) => [
      { findings: found.slice(0, 1).map((f) => f.id), decision: "confirmed", reason: "It says nothing.", evidence: [title("a")] },
      { findings: found.slice(1).map((f) => f.id), decision: "revised", reason: "Its sentence says where it goes.", evidence: [title("a")] },
      { cells: ["rgaa:6.1.*@*"], decision: "confirmed", reason: "It fails.", evidence: [title("a")] },
    ]);

  it("are both put to the second reader, who takes back the one they name and no other", () => {
    const { base, adj, audit } = both();
    const r = withdraw(audit);
    expect(r.reading!.entries.find((e) => e.criterion === "6.1")).toMatchObject({ outcome: "revised", first: { findings: [{}, {}] } });
    expect(r.pruned).toMatchObject({ removedFindings: 1, ambiguousClaims: [] });
    expect(standing(r.audit, "6.1").run).toBe("NC");
    expect(messages(r.audit)).toEqual([PRICES]);
    const ledger = readingLedger(ledgerOf(base, adj), r, root);
    expect(ledger.entries[0]!.findings!.map((f) => f.message)).toEqual([PRICES]);
  });

  it("are both the criterion's when one is given for the page only", () => {
    const { base, adj, audit } = both(() => ({
      findings: [link("/prix")],
      pages: { a: { verdict: "NC", justification: "Both links are vague.", findings: [link("/plan")] } },
    }));
    expect(messages(audit)).toHaveLength(2);
    expect(ledgerOf(base, adj).entries[0]!.findings).toHaveLength(2);
  });

  it("are both kept by the ledger when a ruling limited to another page is added", () => {
    capture("b");
    const { base, adj } = both();
    const more = ruling(base, "6.1", { verdict: "NC", findings: [{ ...link("/x"), ...at("b", "/plan", "a") }] }, ["b"]);
    expect(fold(base, more).issues).toEqual([]);
    const fresh = entriesFrom({ ...more, items: more.items.map((i) => ({ ...i, scope: ["b"] })) }, new Set(["6.1"]), base.date, root, pagesOf(base));
    expect(mergeLedger(ledgerOf(base, adj), "rgaa", fresh, pagesOf(base)).entries[0]!.findings).toHaveLength(3);
  });

  describe("named by an id written before it said which element it was", () => {
    const older = (id: string): string => id.slice(0, 14);

    it("take a verdict where only one of them can be meant, and refuse it where both can", () => {
      const { audit } = both();
      const { report, annex } = renderPackReportDocuments(audit, loadPack("rgaa"), "en");
      const claims = buildWorklist(`${report}\n${annex}`, "rgaa", Number.POSITIVE_INFINITY).filter((i) => i.criteriaId === "6.1");
      expect(new Set(claims.map((i) => i.id)).size).toBe(2);
      const old = claims.map((i): VerifyItem => ({ ...i, id: older(i.id!), verdict: i.claim.includes("/plan") ? "refuted" : "supported", note: "" }));
      // Its words say which.
      const held = heldToClaims(old, claims);
      expect(held.map((i) => i.id)).toEqual(claims.map((i) => i.id));
      expect(messages(pruneRefuted(audit, "rgaa", held, "en", [], root).audit)).toEqual([PRICES]);
      // Its words reworded since, nothing does.
      const vague = heldToClaims(
        old.map((i) => ({ ...i, claim: "Reworded." })),
        claims,
      );
      expect(matchClaims(vague, claims).missing).toHaveLength(2);
      const pruned = pruneRefuted(audit, "rgaa", vague, "en", [], root);
      expect(pruned).toMatchObject({ removedFindings: 0, ambiguousClaims: [{ claim: "Reworded." }] });
      expect(messages(pruned.audit)).toHaveLength(2);
      // Alone on its line, it is the one.
      const one = fold(auditCaptures(root), ruling(auditCaptures(root), "6.1", { verdict: "NC", findings: [link("/plan")] })).audit;
      expect(
        pruneRefuted(
          one,
          "rgaa",
          vague.filter((i) => i.verdict === "refuted"),
          "en",
          [],
          root,
        ),
      ).toMatchObject({ removedFindings: 1, ambiguousClaims: [] });
    });

    it("keep a named auditor's decision where it says which, and ask again where it does not", () => {
      const { audit } = both();
      const r = review(audit, root, (e) =>
        e.criterion === "6.1"
          ? { decision: "confirmed", reason: "Seen on the page.", contested: [{ finding: e.proposal.findings[1]!.id, reason: "The sentence says it." }] }
          : undefined,
      );
      expect(r.issues).toEqual([]);
      const row = (a: AuditResult) => finalVerdicts(a, "rgaa").find((v) => v.id === "6.1")!;
      expect(row(r.audit)).toMatchObject({ occurrences: [{ message: PRICES }], human: { state: "confirmed" } });
      const old = structuredClone(r.audit);
      const record = old.humanReview!.records[0]!;
      record.seen = record.seen.map(older);
      expect(row(old), "both were seen").toMatchObject({ occurrences: [{ message: PRICES }], human: { state: "confirmed" } });
      record.contested = record.contested!.map((c) => ({ ...c, id: older(c.id) }));
      expect(row(old), "which was contested is not known").toMatchObject({ occurrences: [{}, {}], human: { state: "outdated", why: ["findings"] } });
    });
  });
});

describe("a failure of the ledger whose element was corrected", () => {
  const page = (heading: string, title: string, before = "") => {
    writeSnapshot(
      root,
      wholeCapture(
        "a",
        `<html lang="fr"><head>\n${before}<title>${title}</title>\n</head><body><main id="main">\n<h1>${heading}</h1>\n<p>Écrivez-nous.</p>\n</main></body></html>`,
      ),
    );
    return auditCaptures(root);
  };
  const wrong = (snippet = title("a").snippet) => ({ ...badTitle("a"), snippet });
  const replayed = (base: AuditResult, ledger: VerdictLedger) => {
    const r = replayLedger(base, ledger, { cwd: root, standard: "rgaa" });
    const folded = applyAdjudication(base, r.adj, { cwd: root, residualReasons: r.residualReasons, withdrawn: r.withdrawn });
    return { r, folded, audit: folded.audit };
  };

  it("is not carried onto what replaced it", () => {
    const base = page("Contact", "Accueil — Acme");
    const ledger = ledgerOf(base, ruling(base, "8.6", { verdict: "NC", findings: [wrong()] }));
    const { r, audit } = replayed(page("Contact", "Contact — Acme"), ledger);
    expect(standing(audit, "8.6")).toMatchObject({ run: "manual", a: "manual" });
    expect(r.stale).toEqual(["8.6"]);
    expect(r.residualReasons["8.6"]).toContain("dom.html:3");
  });

  it("nor onto its neighbour, and what still fails beside it stands", () => {
    const line = (first: string) => `<p>${first}</p>\n<p><a href="/plan">ici</a></p>\n<p><a href="/aide">ici</a></p>`;
    capture("a", line('<a href="/prix">ici</a>'));
    const base = auditCaptures(root);
    const link = (href: string) => ({ ...at("a", `href="${href}"`, "a"), message: `${href} is vague.`, severity: "majeur" as const, normativeRef: "6.1.1" });
    const ledger = ledgerOf(base, ruling(base, "6.1", { verdict: "NC", findings: [link("/prix"), link("/aide")] }));
    capture("a", line('<a href="/tarifs">Nos tarifs</a>'));
    const { r, folded, audit } = replayed(auditCaptures(root), ledger);
    expect(folded.issues).toEqual([]);
    expect(
      finalVerdicts(audit, "rgaa")
        .find((v) => v.id === "6.1")!
        .occurrences.map((f) => f.message),
    ).toEqual(["/aide is vague."]);
    expect(r.staleFindings).toEqual([{ criterion: "6.1", file: file("a"), line: expect.any(Number) }]);
  });

  it("answers for the element its selector names when it quotes nothing, whatever becomes of the one above", () => {
    const line = (first: string, second: string) => `<p>${first}</p>\n<p>${second}</p>`;
    const prices = '<a id="prix" href="/prix">ici</a>';
    const help = '<a id="aide" href="/aide">ici</a>';
    capture("a", line(prices, help));
    const base = auditCaptures(root);
    const { snippet: _quoted, ...place } = at("a", 'id="aide"', "a#aide");
    const ledger = ledgerOf(
      base,
      ruling(base, "6.1", { verdict: "NC", findings: [{ ...place, message: "Vague.", severity: "majeur", normativeRef: "6.1.1" }] }),
    );
    capture("a", line('<a id="tarifs" href="/tarifs">Nos tarifs</a>', help));
    expect(standing(replayed(auditCaptures(root), ledger).audit, "6.1").run, "the one above was corrected").toBe("NC");
    capture("a", line(prices, '<a id="aide" href="/aide">Obtenir de l’aide</a>'));
    expect(standing(replayed(auditCaptures(root), ledger).audit, "6.1").run, "it was corrected").toBe("manual");
  });

  it("stands when the element only moved, copied faithfully or not", () => {
    for (const snippet of [undefined, "<title lang='fr'>Accueil - Acme</title>"]) {
      const base = page("Contact", "Accueil — Acme");
      const adj = ruling(base, "8.6", { verdict: "NC", findings: [wrong(snippet)] });
      expect(fold(base, adj).issues).toEqual([]);
      const { folded, audit } = replayed(page("Contact", "Accueil — Acme", '<meta name="robots" content="all">\n'.repeat(14)), ledgerOf(base, adj));
      expect(folded.issues).toEqual([]);
      expect(standing(audit, "8.6")).toMatchObject({ run: "NC", a: "NC" });
    }
  });

  it("takes with it, when it moves, the pages released from it", () => {
    const shared = (lines: number) =>
      writeFileSync(join(root, "Head.html"), `<head>\n${'<meta name="robots" content="all">\n'.repeat(lines)}<title>Page</title>\n</head>\n`);
    capture("a");
    capture("b");
    const audited = (lines: number): AuditResult => {
      shared(lines);
      const base = runAudit({ inputs: [join(root, file("a")), join(root, file("b")), join(root, "Head.html")] });
      const { scope } = auditCaptures(root);
      return {
        ...base,
        scope: { ...base.scope, pages: scope.pages!.map((p) => ({ ...p, sources: ["Head.html"] })), pagesAudited: ["a", "b"], collection: scope.collection },
      };
    };
    const base = audited(0);
    const finding = { ...badTitle("a"), file: "Head.html", line: 2, snippet: "<title>Page</title>" };
    const adj = ruling(base, "8.6", { verdict: "NC", findings: [finding], pages: { b: clears("b", { notShownHere: ["Head.html:2"] }) } });
    expect(fold(base, adj).issues).toEqual([]);
    const { folded, audit } = replayed(audited(30), ledgerOf(base, adj));
    expect(folded.issues).toEqual([]);
    expect(standing(audit, "8.6")).toMatchObject({ run: "NC", b: "C" });
  });

  it("recorded before the ledger kept its anchor, stands on an anchor of that day and on no other", () => {
    const old = (ledger: VerdictLedger): VerdictLedger => {
      const was = structuredClone(ledger);
      for (const f of was.entries[0]!.findings!) delete f.anchor;
      return was;
    };
    const base = page("Contact", "Accueil — Acme");
    const ledger = old(ledgerOf(base, ruling(base, "8.6", { verdict: "NC", findings: [wrong("<title lang='fr'>Accueil - Acme</title>")] })));
    expect(standing(replayed(page("Contact", "Accueil — Acme", '<meta name="robots" content="all">\n'), ledger).audit, "8.6").run).toBe("NC");
    expect(standing(replayed(page("Contact", "Contact — Acme"), ledger).audit, "8.6").run).toBe("manual");
  });
});

describe("a state captured after its page was ruled", () => {
  it("is not covered by what was said before it existed", () => {
    capture("contact");
    capture("plan");
    let base = auditCaptures(root);
    let ledger: VerdictLedger | undefined;
    for (const p of ["contact", "plan"]) {
      const adj = ruling(base, "8.6", { verdict: "C", justification: `The title of ${p} is right.`, citations: clears(p).citations }, [p]);
      const r = applyAdjudication(base, adj, { cwd: root });
      expect(r.issues).toEqual([]);
      ledger = mergeLedger(ledger, "rgaa", entriesFrom(adj, new Set(["8.6"]), base.date, root, pagesOf(base)), pagesOf(base));
      base = r.audit;
    }
    expect(standing(base, "8.6").run).toBe("C");
    const replay = () => {
      const now = auditCaptures(root);
      const r = replayLedger(now, ledger!, { cwd: root, standard: "rgaa" });
      return { r, audit: applyAdjudication(now, r.adj, { cwd: root, residualReasons: r.residualReasons, withdrawn: r.withdrawn }).audit };
    };
    expect(standing(replay().audit, "8.6")).toMatchObject({ run: "C", contact: "C", plan: "C" });
    writeSnapshot(
      root,
      wholeCapture(
        "contact-320",
        '<html lang="fr"><head>\n<title>Accueil</title>\n</head><body><main id="main">\n<h1>contact</h1>\n</main></body></html>',
        {},
        { url: "https://example.test/contact", viewport: { width: 320, height: 900 } },
      ),
    );
    const { r, audit } = replay();
    expect(r.stalePages).toEqual([{ criterion: "8.6", page: "contact" }]);
    expect(standing(audit, "8.6")).toMatchObject({ run: "manual", contact: "manual", "contact-320": "manual", plan: "C" });
  });
});

describe("a doubt on the cells of one page", () => {
  it("takes nothing from another page that shows the same field", () => {
    const FIELD = '<p><label for="email">Courriel</label><input id="email" name="email"></p>';
    const shows = (id: string, more = "") =>
      writeSnapshot(
        root,
        wholeCapture(id, `<html lang="fr"><head><title>${id}</title></head><body><main id="main">${FIELD}\n<h1>${id}</h1>${more}</main></body></html>`),
      );
    capture("a");
    shows("b", '<p><label for="code">Code</label><input id="code" name="code"></p>');
    shows("c");
    const base = auditCaptures(root);
    const email = (page: string) => ({
      ...at(page, 'id="email"', "input#email"),
      snippet: '<input id="email" name="email">',
      tests: worklist(base, "11.2").testIds,
    });
    const clear = (page: string): PageVerdict => ({ verdict: "C", justification: "Every label says what to type.", citations: [email(page)] });
    const adj = ruling(base, "11.2", { verdict: "manual", reason: "undecidable", pages: { b: clear("b"), c: clear("c") } });
    const first = fold(base, adj);
    expect(first.issues).toEqual([]);
    expect(standing(first.audit, "11.2")).toMatchObject({ b: "C", c: "C" });
    const r = judged(first.audit, "11.2", () => [
      { cells: ["rgaa:11.2.*@a:initial", "rgaa:11.2.*@c:initial"], decision: "confirmed", reason: "It holds.", evidence: [title("c")] },
      { cells: ["rgaa:11.2.*@b:initial"], decision: "undecided", reason: "Which code is asked for?" },
    ]);
    expect(r.pruned!.withdrawnPages.map((w) => w.page)).toEqual(["b"]);
    expect(standing(r.audit, "11.2")).toMatchObject({ b: "manual", c: "C" });
    expect(Object.keys(readingLedger(ledgerOf(base, adj), r, root).entries[0]!.pages!)).toEqual(["c"]);
  });
});

describe("the occurrences of a page", () => {
  const LINKS = '<p><a href="/prix">ici</a></p>\n<p><a href="/plan">ici</a></p>\n<p><a href="/aide">ici</a></p>';
  const link = (page: string, href: string) => ({
    ...at(page, `href="${href}"`, "a"),
    message: `${page} ${href} is vague.`,
    severity: "majeur" as const,
    normativeRef: "6.1.1",
  });
  const nc = (...findings: ReturnType<typeof link>[]): PageVerdict => ({ verdict: "NC", justification: "Its links are vague.", findings });
  const ruled = (over: Partial<AdjudicationItem>) => {
    const base = auditCaptures(root);
    const r = fold(base, ruling(base, "6.1", { verdict: "NC", ...over }));
    expect(r.issues).toEqual([]);
    return r.audit;
  };
  const shownOn = (given: AuditResult, page: string): string[] => {
    const audit = structuredClone(given);
    attributePages(audit, pagesOf(audit));
    const p = derivePages(audit, pagesOf(audit)).find((x) => x.id === page)!;
    return finalVerdicts(pageView(audit, p), "rgaa", page)
      .find((v) => v.id === "6.1")!
      .occurrences.map((f) => f.message)
      .sort();
  };
  const lines = (md: string): string[] => [...new Set([...md.matchAll(/dom\.html:(\d+)/g)].map((m) => m[1]!))].sort();

  it("are the same in the annex, the page sheet, the record of tests and the ticket of the page", () => {
    capture("a", LINKS);
    const audit = ruled({ findings: [link("a", "/prix")], pages: { a: nc(link("a", "/plan")) } });
    const expected = ["/prix", "/plan"].map((h) => String(link("a", h).line)).sort();
    const { annex } = renderPackReportDocuments(audit, loadPack("rgaa"), "en");
    const section = (md: string) =>
      buildWorklist(md, "rgaa", Number.POSITIVE_INFINITY)
        .filter((i) => i.criteriaId === "6.1")
        .map((i) => `dom.html:${i.line}`)
        .join(" ");
    const page = derivePages(audit, pagesOf(audit)).find((p) => p.id === "a")!;
    const ticket = buildTickets(audit, { standard: "rgaa", grain: "page", lang: "en" })
      .tickets.flatMap((t) => t.occurrences)
      .filter((o) => o.message.endsWith("is vague."));
    const record = testRecord(audit, "rgaa").cells.find((c) => c.test === "6.1.1" && c.page === "a")!;
    expect({
      annex: lines(section(annex!)),
      sheet: lines(section(renderPageReport(audit, page, { standard: "rgaa", lang: "en" }))),
      record: record.occurrences.map((id) => /\|l(\d+):/.exec(id)![1]!).sort(),
      ticket: ticket.map((o) => String(o.line)).sort(),
    }).toEqual({ annex: expected, sheet: expected, record: expected, ticket: expected });
    expect(record.execution).toBe("executed");
  });

  it("hold those of the page beside those of its states, and what one is released from on neither", () => {
    capture("a", LINKS);
    capture("a-320", LINKS, { url: "https://example.test/a", viewport: { width: 320, height: 900 } });
    const both = ruled({ findings: [link("a", "/prix")], pages: { "a-320": nc(link("a-320", "/plan")) } });
    expect(shownOn(both, "a")).toEqual(["a /prix is vague.", "a-320 /plan is vague."]);
    expect(shownOn(both, "a-320")).toEqual(["a-320 /plan is vague."]);
    const released = ruled({
      findings: [link("a", "/prix"), link("a", "/aide")],
      pages: {
        a: {
          verdict: "C",
          justification: "Not shown there.",
          citations: [{ ...at("a", "/plan", "a"), tests: worklist(auditCaptures(root), "6.1").testIds }],
          notShownHere: [link("a", "/prix"), link("a", "/aide")].map((f) => `${f.file}:${f.line}`),
        },
        "a-320": nc(link("a-320", "/plan")),
      },
    });
    expect(shownOn(released, "a")).toEqual(["a-320 /plan is vague."]);
  });

  it("keep the page non-conforming when an auditor contests those of one state only", () => {
    capture("a", LINKS);
    capture("a-320", LINKS, { url: "https://example.test/a", viewport: { width: 320, height: 900 } });
    const audit = ruled({ findings: [link("a", "/prix")], pages: { "a-320": nc(link("a-320", "/plan")) } });
    const r = review(audit, root, (e) =>
      e.criterion === "6.1"
        ? {
            decision: "confirmed",
            reason: "Seen at 1280.",
            contested: e.proposal.findings.filter((f) => f.file === file("a-320")).map((f) => ({ finding: f.id, reason: "Named there." })),
          }
        : undefined,
    );
    expect(r.issues).toEqual([]);
    expect(shownOn(r.audit, "a")).toEqual(["a /prix is vague."]);
    expect(standing(r.audit, "6.1")).toMatchObject({ run: "NC", a: "NC" });
  });
});
