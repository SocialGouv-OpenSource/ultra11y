// The second reading (#278): a distinct session judges the whole first draft, on the same evidence.
// Every first draft and every judge here is written by hand: no model, no browser.
import { readFileSync, rmSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AdjudicationItem, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { fixesOf } from "../src/correction.js";
import { emptyLedger, entriesFrom, mergeLedger, replayLedger } from "../src/ledger.js";
import { shownStatus } from "../src/pages.js";
import { pruneRefuted } from "../src/refute.js";
import { renderPackReport } from "../src/report.js";
import {
  type RawDecision,
  type SecondReadingFile,
  applySecondReading,
  buildSecondReading,
  formatReadingEntry,
  prefillTrial,
  readingLedger,
} from "../src/second-reading.js";
import { finalVerdicts, loadPack } from "../src/standards/index.js";
import { buildTickets } from "../src/tickets/grain.js";
import { namingCell, refsOf, testRecord } from "../src/test-record.js";
import type { AuditResult, SecondReadingEntry } from "../src/types.js";
import { buildConformityWorklist, buildWorklist, conformityClaimsFromAudit } from "../src/verify.js";
import { auditCaptures, wholeCapture, writeSnapshot } from "./complete-capture.js";
import { CAPTURES, CLICKED, CLOSED, OPENED, cleared, fold, mixedAudit } from "./mixed-audit.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u-second-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const page = (title: string, body: string): string =>
  `<html lang="fr"><head><title>${title}</title></head><body><main><h1>${title}</h1>\n${body}\n</main></body></html>`;

/** Two pages of links, one of them worded badly on each, and no image. */
function linkPages(): AuditResult {
  writeSnapshot(root, wholeCapture("accueil", page("Accueil", '<p><a id="one" href="/a">ici</a> et <a id="two" href="/b">la page</a></p>')));
  writeSnapshot(root, wholeCapture("contact", page("Contact", '<p><a id="three" href="/c">suite</a></p>')));
  return auditCaptures(root);
}

const dom = (id: string): string => `.ultra11y/pages/${id}/dom.html`;
const snippetOf = (id: string, mark: string): { line: number; snippet: string } => {
  const lines = readFileSync(join(root, dom(id)), "utf8").split("\n");
  const at = lines.findIndex((l) => l.includes(mark));
  return { line: at + 1, snippet: /<[^>]*MARK[^>]*>/.source && (lines[at]!.match(new RegExp(`<[^<>]*${mark}[^<>]*>[^<]*`))?.[0] ?? lines[at]!) };
};
const seen = (id: string, mark = "<html", selector = "html") => ({ file: dom(id), selector, ...snippetOf(id, mark) });
const link = (id: string, anchor: string, normativeRef: string) => ({
  ...seen(id, `id="${anchor}"`, `a#${anchor}`),
  message: `The link « ${anchor} » does not say where it goes.`,
  severity: "majeur" as const,
  normativeRef,
});
const ruling = (audit: AuditResult, id: string, over: Partial<AdjudicationItem>): AdjudicationItem => ({
  ...buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root }).find((i) => i.criteriaId === id)!,
  ...over,
});
const draftOf = (audit: AuditResult, ...items: AdjudicationItem[]): AuditResult => {
  const r = fold(audit, root, ...items);
  expect(r.issues.filter((x) => !x.includes("no verdict"))).toEqual([]);
  return r.audit;
};

const everything = (file: SecondReadingFile, criterion: string): { cells: string[]; findings: string[] } => ({
  cells: [`${file.standard}:${file.standard === "wcag" ? criterion : `${criterion}.*`}@*`],
  findings: file.entries.find((e) => e.criterion === criterion)!.proposal.findings.map((f) => f.id),
});
type Answers = Record<string, RawDecision[] | ((e: SecondReadingFile["entries"][number]) => RawDecision[])>;
/** A judge who upholds the whole draft, but for what the test says. */
function judged(
  audit: AuditResult,
  over: Answers = {},
  scope?: Parameters<typeof buildSecondReading>[1]["scope"],
  standard: "rgaa" | "wcag" = "rgaa",
): SecondReadingFile {
  const { file } = buildSecondReading(audit, { standard, cwd: root, ...(scope ? { scope } : {}) });
  const at = file.places[0]!.page!;
  for (const e of file.entries) {
    const own = over[e.criterion];
    e.decisions =
      typeof own === "function"
        ? own(e)
        : (own ?? [{ ...everything(file, e.criterion), decision: "confirmed", reason: `${e.criterion} holds.`, evidence: [seen(at)] }]);
  }
  return file;
}
const apply = (audit: AuditResult, file: SecondReadingFile) => applySecondReading(audit, JSON.parse(JSON.stringify(file)) as SecondReadingFile, { cwd: root });
const entry = (r: ReturnType<typeof apply>, id: string): SecondReadingEntry => r.reading!.entries.find((e) => e.criterion === id)!;
const status = (audit: AuditResult, id: string, standard: "rgaa" | "wcag" = "rgaa") => finalVerdicts(audit, standard).find((v) => v.id === id)!;

describe("the manifest of a first draft", () => {
  it("holds the 106 criteria, whatever was ruled and whoever ruled it, with the cells of the test record", () => {
    const audit = draftOf(
      mixedAudit(root, { closed: true, measured: true }),
      cleared(mixedAudit(root, { closed: true, measured: true }), root, "8.6", CAPTURES),
    );
    const { file } = buildSecondReading(audit, { standard: "rgaa", cwd: root });
    expect(file.entries).toHaveLength(106);
    expect(new Set(file.entries.map((e) => `${e.proposal.status}/${e.proposal.by}`))).toEqual(
      // 1.1 fails by the engine, and the draft abstained on it: the proof keeps its owner.
      new Set(["NC/engine", "manual/agent", "C/engine", "NA/engine", "C/agent"]),
    );
    const ids = file.entries.flatMap((e) => e.tests.flatMap((t) => file.places.map((p) => `rgaa:${t}@${p.id}`)));
    expect(new Set(ids)).toEqual(new Set(testRecord(audit, "rgaa").cells.map((c) => c.id)));
    expect(file.entries.find((e) => e.criterion === "1.1")!.proposal.findings).toHaveLength(4);
    // Nothing of the machine it was written on.
    expect(JSON.stringify(file)).not.toContain(root);
  });

  it("is identified by what it holds: the same draft gives the same hash, another verdict or capture another", () => {
    const audit = linkPages();
    const hash = (a: AuditResult): string => buildSecondReading(a, { standard: "rgaa", cwd: root }).file.manifest;
    expect(hash(linkPages())).toBe(hash(audit));
    expect(hash(draftOf(audit, ruling(audit, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1")] })))).not.toBe(hash(audit));
    writeSnapshot(root, wholeCapture("contact", page("Contact", "<p>Rien.</p>")));
    expect(hash(auditCaptures(root))).not.toBe(hash(audit));
  });

  it("names a cell by its test and place, `*` standing for all of them", () => {
    expect(refsOf("rgaa:11.1.2@menu#1")).toEqual(["rgaa:11.1.2@menu#1", "rgaa:11.1.2@*", "rgaa:11.1.*@menu#1", "rgaa:11.1.*@*"]);
  });
});

describe("what the judge decides", () => {
  it("upholds a whole draft without changing a status", () => {
    const audit = draftOf(
      mixedAudit(root, { closed: true, measured: true }),
      cleared(mixedAudit(root, { closed: true, measured: true }), root, "8.6", CAPTURES),
    );
    const before = JSON.stringify(audit);
    const r = apply(audit, judged(audit));
    expect(r.reading).toMatchObject({ status: "complete", criteria: { expected: 106, standard: 106, confirmed: 106, revised: 0, undecided: 0, notJudged: 0 } });
    expect(finalVerdicts(r.audit, "rgaa").map((v) => v.status)).toEqual(finalVerdicts(audit, "rgaa").map((v) => v.status));
    expect(JSON.stringify(audit)).toBe(before);
    // 106 of 106 read again, and the site is as non-conforming as it was.
    expect(status(r.audit, "1.1").status).toBe("NC");
    const s = testRecord(r.audit, "rgaa").summary;
    expect(s.secondReading).toMatchObject({ done: 106, total: 106, confirmed: 106 });
    expect(s.verdicts).toEqual(testRecord(audit, "rgaa").summary.verdicts);
  });

  it("adds the occurrence the draft missed to a correct non-conformity", () => {
    const base = linkPages();
    const audit = draftOf(base, ruling(base, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1")] }));
    const r = apply(
      audit,
      judged(audit, {
        "6.1": (e) => [
          {
            findings: e.proposal.findings.map((f) => f.id),
            decision: "confirmed",
            reason: "It says « ici ».",
            evidence: [seen("accueil", 'id="one"', "a#one")],
          },
          {
            cells: ["rgaa:6.1.*@*"],
            decision: "revised",
            reason: "The contact page has another one.",
            evidence: [seen("contact", 'id="three"', "a#three")],
            revision: { verdict: "NC", findings: [link("contact", "three", "6.1.1")] },
          },
        ],
      }),
    );
    expect(entry(r, "6.1")).toMatchObject({ outcome: "revised", result: "NC", added: [expect.stringMatching(/^f-/)] });
    expect(status(r.audit, "6.1").occurrences.map((f) => f.selectorHint)).toEqual(["a#one", "a#three"]);
    expect(r.reading!.findings).toMatchObject({ expected: 1, judged: 1, confirmed: 1, added: 1 });
    // Down to the report and the tickets, which say what the draft did not.
    const text = renderPackReport(r.audit, loadPack("rgaa"), "fr");
    expect(text).toContain("three");
    const refs = (a: AuditResult): string => JSON.stringify(buildTickets(a, { grain: "criterion", standard: "rgaa", lang: "en" }));
    expect(refs(audit)).not.toContain("a#three");
    expect(refs(r.audit)).toContain("a#three");
  });

  it("files a non-conformity under the criterion it really fails", () => {
    const base = linkPages();
    const audit = draftOf(base, ruling(base, "8.9", { verdict: "NC", findings: [link("accueil", "one", "8.9.1")] }));
    const r = apply(
      audit,
      judged(audit, {
        "8.9": (e) => [
          {
            findings: e.proposal.findings.map((f) => f.id),
            decision: "revised",
            reason: "A wording, not a layout markup.",
            evidence: [seen("accueil", 'id="one"', "a#one")],
            normativeRef: "6.1.1",
          },
          { cells: ["rgaa:8.9.*@*"], decision: "undecided", reason: "Nothing else was looked for." },
        ],
      }),
    );
    expect(r.reading!.entries.filter((e) => e.issues)).toEqual([]);
    expect(status(r.audit, "8.9")).toMatchObject({ status: "manual", occurrences: [] });
    expect(status(r.audit, "6.1")).toMatchObject({ status: "NC" });
    expect(entry(r, "8.9").first).toMatchObject({ status: "NC", by: "agent" });
    expect(entry(r, "6.1")).toMatchObject({ outcome: "revised", result: "NC", first: { status: "manual" } });
    // The draft is still told from the judgment, in the record and in the audit.
    const rec = testRecord(r.audit, "rgaa").criteria.find((c) => c.id === "8.9")!;
    expect(rec).toMatchObject({ firstVerdict: { status: "NC", by: "agent" }, secondReading: { status: "undecided" }, verdict: { status: "manual" } });
    expect(r.audit.withdrawn).toMatchObject([{ finding: { criteriaId: "8.9" } }]);
  });

  it("withdraws a finding that does not exist", () => {
    const base = linkPages();
    const audit = draftOf(base, ruling(base, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1"), link("accueil", "two", "6.1.1")] }));
    const [one, two] = buildSecondReading(audit, { standard: "rgaa", cwd: root }).file.entries.find((e) => e.criterion === "6.1")!.proposal.findings;
    const r = apply(
      audit,
      judged(audit, {
        "6.1": [
          { cells: ["rgaa:6.1.*@*"], findings: [one!.id], decision: "confirmed", reason: "It says « ici ».", evidence: [seen("accueil", 'id="one"', "a#one")] },
          { findings: [two!.id], decision: "revised", reason: "Its sentence says where it goes.", evidence: [seen("accueil", 'id="two"', "a#two")] },
        ],
      }),
    );
    expect(entry(r, "6.1").outcome).toBe("revised");
    expect(status(r.audit, "6.1").occurrences.map((f) => f.selectorHint)).toEqual(["a#one"]);
  });

  it("withdraws one finding of an element and keeps the other, filed under another test", () => {
    const base = linkPages();
    const audit = draftOf(base, ruling(base, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1"), link("accueil", "one", "6.1.5")] }));
    const found = buildSecondReading(audit, { standard: "rgaa", cwd: root }).file.entries.find((e) => e.criterion === "6.1")!.proposal.findings;
    expect(new Set(found.map((f) => f.id)).size).toBe(2);
    const on = found.find((f) => f.normativeRef === "6.1.5")!;
    const keep = found.find((f) => f !== on)!;
    const proof = [seen("accueil", 'id="one"', "a#one")];
    const r = apply(
      audit,
      judged(audit, {
        "6.1": [
          { cells: ["rgaa:6.1.*@*"], findings: [keep.id], decision: "confirmed", reason: "Yes.", evidence: proof },
          { findings: [on.id], decision: "revised", reason: "It is no vector link.", evidence: proof },
        ],
      }),
    );
    expect(r.reading!.status).toBe("complete");
    expect(status(r.audit, "6.1").occurrences.map((f) => f.normativeRef)).toEqual(["6.1.1"]);
  });

  it("puts aside the whole answer whose new finding the gate refuses, and takes the others", () => {
    const base = linkPages();
    const audit = draftOf(base, ruling(base, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1")] }));
    const r = apply(
      audit,
      judged(audit, {
        "6.1": (e) => [
          { findings: e.proposal.findings.map((f) => f.id), decision: "revised", reason: "Not this one.", evidence: [seen("accueil")] },
          {
            cells: ["rgaa:6.1.*@*"],
            decision: "revised",
            reason: "That one.",
            evidence: [seen("contact")],
            revision: { verdict: "NC", findings: [{ ...link("contact", "three", "6.1.1"), selector: "a#four", snippet: '<a id="four" href="/d">là</a>' }] },
          },
        ],
        "8.9": [
          {
            cells: ["rgaa:8.9.*@*"],
            decision: "revised",
            reason: "Markup for its looks.",
            evidence: [seen("contact")],
            revision: { verdict: "NC", findings: [link("contact", "three", "8.9.1")] },
          },
        ],
      }),
    );
    expect(entry(r, "6.1")).toMatchObject({ outcome: "not-judged", result: "NC", issues: [expect.stringContaining("criterion 6.1")] });
    expect(status(r.audit, "6.1").occurrences.map((f) => f.selectorHint)).toEqual(["a#one"]);
    expect(entry(r, "8.9")).toMatchObject({ outcome: "revised", result: "NC" });
    expect(entry(r, "1.1").outcome).toBe("confirmed");
  });

  it("opens a conformity it finds no proof of, the model's and the engine's alike", () => {
    const base = mixedAudit(root, { closed: true, measured: true });
    const audit = draftOf(base, cleared(base, root, "8.6", CAPTURES));
    const doubt = (id: string): RawDecision[] => [{ cells: [`rgaa:${id}.*@*`], decision: "undecided", reason: `Nothing shows ${id}.` }];
    expect(status(audit, "8.5").status).toBe("C");
    const r = apply(audit, judged(audit, { "8.6": doubt("8.6"), "8.5": doubt("8.5") }));
    for (const id of ["8.6", "8.5"]) {
      expect(status(r.audit, id).status).toBe("manual");
      expect(entry(r, id)).toMatchObject({ outcome: "undecided", result: "manual", first: { status: "C" } });
    }
    expect(status(r.audit, "8.5").justification).toBe("Nothing shows 8.5.");
    expect(r.reading!.status).toBe("complete");
  });

  it("turns a doubtful « not applicable » into the failure it hid", () => {
    const base = linkPages();
    const na = draftOf(
      base,
      ruling(base, "8.7", {
        verdict: "NA",
        justification: "Every word is in French.",
        citations: ["accueil", "contact"].map((p) => ({ ...seen(p), tests: ["8.7.1"] })),
      }),
    );
    expect(shownStatus(status(na, "8.7"))).toBe("NA");
    const r = apply(
      na,
      judged(na, {
        "8.7": [
          {
            cells: ["rgaa:8.7.*@*"],
            decision: "revised",
            reason: "There is one.",
            evidence: [seen("contact", 'id="three"', "a#three")],
            revision: { verdict: "NC", findings: [link("contact", "three", "8.7.1")] },
          },
        ],
      }),
    );
    expect(status(r.audit, "8.7").status).toBe("NC");
    expect(entry(r, "8.7")).toMatchObject({ outcome: "revised", first: { status: "NA", by: "agent" }, result: "NC" });
    expect(testRecord(r.audit, "rgaa").criteria.find((c) => c.id === "8.7")!.firstVerdict).toEqual({ status: "NA", by: "agent" });
  });

  const concludes = (audit: AuditResult, pages: string[]): Answers => ({
    "8.6": [
      {
        cells: ["rgaa:8.6.*@*"],
        decision: "revised",
        reason: "Every title says its page.",
        evidence: pages.map((p) => seen(p)),
        revision: { verdict: "C", justification: "Every title says its page.", citations: cleared(audit, root, "8.6", pages).citations },
      },
    ],
  });

  it("cannot leave open a criterion and uphold its failure: the non-conformity stands until each finding is settled", () => {
    const base = linkPages();
    const audit = draftOf(base, ruling(base, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1")] }));
    const open = (e: { proposal: { findings: { id: string }[] } }, finding: "confirmed" | "revised" | "undecided"): RawDecision[] => [
      {
        cells: ["rgaa:6.1.*@*"],
        decision: "revised",
        reason: "Not settled.",
        evidence: [seen("accueil")],
        revision: { verdict: "manual", reason: "undecidable" },
      },
      { findings: e.proposal.findings.map((f) => f.id), decision: finding, reason: "Read again.", evidence: [seen("accueil", 'id="one"', "a#one")] },
    ];
    const upheld = apply(audit, judged(audit, { "6.1": (e) => open(e, "confirmed") }));
    expect(entry(upheld, "6.1")).toMatchObject({ outcome: "not-judged", result: "NC" });
    expect(entry(upheld, "6.1").issues!.join()).toMatch(/a manual leaves confirmed findings standing: f-/);
    expect(status(upheld.audit, "6.1").occurrences.map((f) => f.selectorHint)).toEqual(["a#one"]);
    for (const finding of ["revised", "undecided"] as const) {
      const r = apply(audit, judged(audit, { "6.1": (e) => open(e, finding) }));
      expect(entry(r, "6.1").issues).toBeUndefined();
      expect(status(r.audit, "6.1")).toMatchObject({ status: "manual", occurrences: [] });
    }
  });

  it("concludes on an open criterion when the evidence is whole", () => {
    const audit = mixedAudit(root, { closed: true, measured: true });
    const r = apply(audit, judged(audit, concludes(audit, CAPTURES)));
    expect(entry(r, "8.6")).toMatchObject({ outcome: "revised", result: "C", first: { status: "manual" } });
    expect(status(r.audit, "8.6")).toMatchObject({ status: "C", decidedBy: "agent" });
  });

  it("never grants a C the gate refuses, however sure the judge is", () => {
    // The last declared state of the menu was never captured.
    const audit = mixedAudit(root, { measured: true });
    const r = apply(audit, judged(audit, concludes(audit, ["accueil", "contact", OPENED, CLICKED])));
    expect(status(r.audit, "8.6").status).toBe("manual");
    expect(entry(r, "8.6")).toMatchObject({
      outcome: "undecided",
      result: "manual",
      refusals: expect.arrayContaining([expect.objectContaining({ cause: "absent", page: CLOSED })]),
    });
    const rec = testRecord(r.audit, "rgaa").criteria.find((c) => c.id === "8.6")!;
    expect(rec.secondReading.status).toBe("undecided");
  });

  it("keeps a non-conformity the engine proved, and records the disagreement", () => {
    const audit = mixedAudit(root, { closed: true, measured: true });
    const r = apply(
      audit,
      judged(audit, {
        "1.1": (e) => [
          { findings: e.proposal.findings.map((f) => f.id), decision: "revised", reason: "Decorative, I think.", evidence: [seen("accueil")] },
          {
            cells: ["rgaa:1.1.*@*"],
            decision: "revised",
            reason: "Decorative, I think.",
            evidence: [seen("accueil")],
            revision: { verdict: "NA", justification: "Decorative." },
          },
        ],
      }),
    );
    expect(status(r.audit, "1.1")).toMatchObject({ status: "NC" });
    expect(status(r.audit, "1.1").occurrences).toHaveLength(4);
    expect(entry(r, "1.1")).toMatchObject({ outcome: "undecided", kept: "engine", result: "NC" });
  });

  it("never rewrites what a named human ruled", () => {
    const base = mixedAudit(root, { closed: true, measured: true });
    const audit = draftOf(base, cleared(base, root, "8.6", CAPTURES, { decidedBy: "human", auditor: { name: "Auditor One" } }));
    const before = status(audit, "8.6");
    const r = apply(audit, judged(audit, { "8.6": [{ cells: ["rgaa:8.6.*@*"], decision: "undecided", reason: "I would not say so." }] }));
    expect(status(r.audit, "8.6")).toEqual(before);
    expect(entry(r, "8.6")).toMatchObject({ outcome: "undecided", kept: "human", result: "C" });
  });

  it("judges the core standard by the same rules", () => {
    const audit = mixedAudit(root, { closed: true, measured: true });
    const r = apply(
      audit,
      judged(audit, { "3.1.1": [{ cells: ["wcag:3.1.1@*"], decision: "undecided", reason: "The language was not heard." }] }, undefined, "wcag"),
    );
    expect(r.reading!.criteria).toMatchObject({ expected: 55, confirmed: 54, undecided: 1 });
    expect(status(r.audit, "3.1.1", "wcag").status).toBe("manual");
    expect(r.audit.residualRisks.find((x) => x.criteriaId === "3.1.1")).toMatchObject({ reason: "The language was not heard." });
  });
});

describe("the corrections of a first draft (#269)", () => {
  const FIX = {
    expected: "The destination is understood from the link alone.",
    action: "Replace « ici » with « Horaires d'ouverture » in `a#one`.",
    check: "List the links of the page: this one reads « Horaires d'ouverture ».",
  };
  const BETTER = { ...FIX, action: "Replace « ici » with « Horaires de la piscine » in `a#one`." };
  const drafted = (): AuditResult => {
    const audit = linkPages();
    return draftOf(audit, ruling(audit, "6.1", { verdict: "NC", findings: [{ ...link("accueil", "one", "6.1.1"), correction: FIX }] }));
  };
  const revise = (audit: AuditResult, over: Partial<RawDecision>) =>
    apply(
      audit,
      judged(audit, {
        "6.1": (e) => [
          { cells: ["rgaa:6.1.*@*"], decision: "confirmed", reason: "The link fails.", evidence: [seen("accueil")] },
          { findings: e.proposal.findings.map((f) => f.id), decision: "revised", reason: "Read again.", evidence: [seen("accueil")], ...over },
        ],
      }),
    );
  const correctionAt = (a: AuditResult) => status(a, "6.1").occurrences.map((f) => f.correction);

  it("are shown to the judge, with the finding they are for", () => {
    const built = buildSecondReading(drafted(), { standard: "rgaa", cwd: root });
    const e = built.file.entries.find((x) => x.criterion === "6.1")!;
    expect(e.proposal.findings[0]!.correction).toEqual(FIX);
    const brief = formatReadingEntry(e, built.items.find((i) => i.criteriaId === "6.1")!, "rgaa", "en", root);
    expect(brief).toContain(`Proposed correction (action / expected result / check): ${FIX.action} / ${FIX.expected} / ${FIX.check}`);
  });

  it("stay with a finding revised for something else", () => {
    const r = revise(drafted(), { severity: "bloquant" });
    expect(status(r.audit, "6.1").occurrences.map((f) => f.severity)).toEqual(["bloquant"]);
    expect(correctionAt(r.audit)).toEqual([FIX]);
  });

  it("are replaced by the judge's, the defect being the same", () => {
    const r = revise(drafted(), { correction: BETTER });
    expect(entry(r, "6.1").outcome).toBe("revised");
    expect(correctionAt(r.audit)).toEqual([BETTER]);
    expect(entry(r, "6.1").first.findings[0]!.correction).toEqual(FIX); // the draft keeps its own
  });

  it("are taken away when wrong, and a person is asked instead", () => {
    const r = revise(drafted(), { correction: null });
    expect(status(r.audit, "6.1").status).toBe("NC");
    expect(correctionAt(r.audit)).toEqual([undefined]);
    expect(fixesOf(status(r.audit, "6.1").occurrences, "en").map((f) => f.kind)).toEqual(["review"]);
  });

  it("are never replaced by a sentence fit for any defect", () => {
    const r = revise(drafted(), { correction: { ...FIX, action: "Fix the reported non-conformity." } });
    expect(entry(r, "6.1")).toMatchObject({ outcome: "not-judged", issues: [expect.stringContaining("fit for any defect: action")] });
    expect(correctionAt(r.audit)).toEqual([FIX]);
  });
});

describe("an answer that cannot be taken", () => {
  let audit: AuditResult;
  beforeEach(() => {
    const base = mixedAudit(root, { closed: true, measured: true });
    audit = draftOf(base, cleared(base, root, "8.6", CAPTURES));
  });
  const whole = { cells: ["rgaa:8.6.*@*"], decision: "confirmed", reason: "Read." };
  const wrong: [string, () => RawDecision[], RegExp][] = [
    ["no decision", () => [], /no decision/],
    ["an unknown cell", () => [{ ...whole, cells: ["rgaa:8.6.*@*", "rgaa:8.6.9@*"], evidence: [seen("accueil")] }], /unknown cell rgaa:8\.6\.9@\*/],
    ["an unknown finding", () => [{ ...whole, findings: ["f-000000000000"], evidence: [seen("accueil")] }], /unknown finding/],
    [
      "a cell decided twice",
      () => [
        { ...whole, evidence: [seen("accueil")] },
        { ...whole, evidence: [seen("accueil")] },
      ],
      /more than once/,
    ],
    ["a page left out", () => [{ ...whole, cells: ["rgaa:8.6.*@contact:initial"], evidence: [seen("contact")] }], /left without a decision/],
    ["no reason", () => [{ ...whole, reason: " ", evidence: [seen("accueil")] }], /reason is required/],
    ["no evidence", () => [whole], /evidence is required/],
    [
      "evidence nobody wrote",
      () => [{ ...whole, evidence: [{ file: dom("accueil"), line: 1, selector: "video", snippet: '<video src="x.mp4">' }] }],
      /decision #1/,
    ],
    ["evidence of another capture", () => [{ ...whole, evidence: [{ ...seen("accueil"), file: dom("elsewhere") }] }], /another page/],
    ["evidence outside the audit", () => [{ ...whole, evidence: [{ ...seen("accueil"), file: "package.json" }] }], /not a file this audit read/],
    ["an unknown decision", () => [{ ...whole, decision: "agreed" }], /unknown decision/],
    ["a status beside its cells", () => [{ ...whole, decision: "revised", evidence: [seen("accueil")] }], /revision\.verdict/],
  ];
  it.each(wrong)("refuses %s, names the entry, and does not let the claim stand", (_name, decisions, why) => {
    const r = apply(audit, judged(audit, { "8.6": decisions() }));
    expect(entry(r, "8.6")).toMatchObject({ outcome: "not-judged", decisions: [] });
    expect(entry(r, "8.6").issues!.join("\n")).toMatch(why);
    expect(r.reading).toMatchObject({ status: "partial", criteria: { expected: 106, confirmed: 105, notJudged: 1 } });
    expect(status(r.audit, "8.6").status).toBe("manual");
    // The proposal is still on record.
    expect(entry(r, "8.6").first).toMatchObject({ status: "C", by: "agent" });
    expect(testRecord(r.audit, "rgaa").summary.secondReading).toMatchObject({ done: 105, notJudged: 1 });
  });

  it("refuses an entry given twice, names an unknown one, and counts a missing one", () => {
    const file = judged(audit);
    file.entries = [...file.entries.filter((e) => e.criterion !== "2.1"), { ...file.entries[0]! }, { ...file.entries[0]!, id: "rgaa:99.1" }];
    const r = apply(audit, file);
    expect(r.reading!.status).toBe("partial");
    expect(entry(r, "1.1").issues).toEqual(["answered 2 times"]);
    expect(entry(r, "2.1").issues).toEqual(["missing from the file"]);
    expect(r.reading!.issues).toEqual(['unknown entry "rgaa:99.1"']);
    // The engine's own verdicts were not the judge's to lose.
    expect(status(r.audit, "1.1").status).toBe("NC");
    expect(status(r.audit, "2.1").status).toBe("C");
  });

  it("refuses the whole file once the draft, a capture or the scope has changed", () => {
    const file = judged(audit);
    expect(apply(mixedAudit(root, { closed: true, measured: true }), file).refused).toMatch(/not this draft's/);
    expect(apply(audit, { ...file, scope: { criteria: ["8.6"] } }).refused).toBeDefined();
    const later = mixedAudit(root, { closed: true, measured: true, capturedAt: "2026-02-01T10:00:00.000Z" });
    expect(apply({ ...audit, scope: { ...audit.scope, collection: later.scope.collection } }, file).reading).toBeUndefined();
  });

  it("gives no verdict to a conformity it only half accounts for", () => {
    const part = mixedAudit(root, { closed: true, measured: true });
    const r = apply(
      part,
      judged(part, {
        "8.6": [
          { cells: ["rgaa:8.6.*@accueil:initial"], decision: "revised", reason: "Fine here.", evidence: [seen("accueil")], revision: { verdict: "C" } },
          {
            cells: CAPTURES.slice(1).map((_, i) => `rgaa:8.6.*@${["contact:initial", "menu#0", "menu#1", "menu#2"][i]}`),
            decision: "undecided",
            reason: "Not read.",
          },
        ],
      }),
    );
    expect(entry(r, "8.6").issues).toEqual(["a C answers for every cell of the criterion"]);
    expect(status(r.audit, "8.6").status).toBe("manual");
  });
});

describe("a limited reading", () => {
  it("counts what it was asked and says it is not the site", () => {
    const base = linkPages();
    const audit = draftOf(base, ruling(base, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1"), link("contact", "three", "6.1.1")] }));
    const r = apply(audit, judged(audit, {}, { criteria: ["6.1", "8.6"], pages: ["contact"] }));
    expect(r.reading).toMatchObject({
      status: "complete",
      scope: { criteria: ["6.1", "8.6"], pages: ["contact"] },
      criteria: { expected: 2, standard: 106, confirmed: 2 },
    });
    // Only the findings of the page asked for were submitted, and the others stand untouched.
    expect(entry(r, "6.1").first.findings.map((f) => f.selector)).toEqual(["a#three"]);
    expect(status(r.audit, "6.1").occurrences).toHaveLength(2);
    const rec = testRecord(r.audit, "rgaa");
    expect(rec.summary.secondReading).toMatchObject({ done: 2, total: 106 });
    expect(rec.cells.filter((c) => c.secondReading.status !== "not-done").map((c) => c.id)).toEqual(
      rec.cells.filter((c) => ["6.1", "8.6"].includes(c.criterion) && c.page === "contact").map((c) => c.id),
    );
    const text = renderPackReport(r.audit, loadPack("rgaa"), "fr");
    expect(text).toContain("limitée à 2 critère(s) sur 106");
  });

  it("does not clear a criterion that fails where it does not look", () => {
    const base = linkPages();
    const audit = draftOf(base, ruling(base, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1")] }));
    const clear: RawDecision[] = [
      { cells: ["rgaa:6.1.*@*"], decision: "revised", reason: "Fine here.", evidence: [seen("contact")], revision: { verdict: "C" } },
    ];
    const r = apply(audit, judged(audit, { "6.1": clear }, { criteria: ["6.1"], pages: ["contact"] }));
    expect(entry(r, "6.1").issues!.join()).toMatch(/outside this reading/);
    expect(status(r.audit, "6.1").status).toBe("NC");
  });

  it("adds what it found, and not what already stood where it did not look", () => {
    const base = linkPages();
    const audit = draftOf(base, ruling(base, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1")] }));
    const more: RawDecision[] = [
      {
        cells: ["rgaa:6.1.*@*"],
        decision: "revised",
        reason: "Fails on contact.",
        evidence: [seen("contact")],
        revision: { verdict: "NC", findings: [link("contact", "three", "6.1.1")] },
      },
    ];
    const r = apply(audit, judged(audit, { "6.1": more }, { criteria: ["6.1"], pages: ["contact"] }));
    expect(status(r.audit, "6.1").occurrences.map((f) => f.selectorHint)).toEqual(["a#one", "a#three"]);
    expect(entry(r, "6.1").added).toHaveLength(1);
    expect(r.reading!.findings.added).toBe(1);
    const trial = prefillTrial(r.audit, "rgaa", buildWorklist(renderPackReport(r.audit, loadPack("rgaa"), "en"), "rgaa"), root);
    // The first was shown to nobody again: it is the refuter's to try.
    expect(trial.filter((x) => x.criteriaId === "6.1").map((x) => [x.selector, x.verdict])).toEqual([
      ["a#one", null],
      ["a#three", "supported"],
    ]);
  });

  it("follows a diff, and leaves out the criteria it says nothing of", () => {
    const audit = linkPages();
    const none = buildSecondReading(audit, {
      standard: "rgaa",
      cwd: root,
      scope: { diff: { since: "main", changed: ["README.md"], ranges: {} } as never, affectedPages: [] } as never,
    });
    expect(none.file.entries).toEqual([]);
  });
});

describe("the cost of a large run", () => {
  it("looks a cell up, whatever the number of cells a judge spelled out", () => {
    const time = (n: number): number => {
      const cells = Array.from({ length: n }, (_, i) => `rgaa:11.1.1@p${i}:initial`);
      const samples = Array.from({ length: 5 }, () => {
        const t0 = performance.now();
        const naming = namingCell([{ cells }]);
        expect(cells.filter((c) => naming(c).length === 1)).toHaveLength(n);
        return performance.now() - t0;
      });
      return samples.sort((a, b) => a - b)[2]!;
    };
    time(2000); // warm-up, not measured
    expect(time(8000) / Math.max(time(2000), 1)).toBeLessThan(10);
  });
});

describe("what comes after", () => {
  it("stops speaking for a criterion ruled again since", () => {
    const base = mixedAudit(root, { closed: true, measured: true });
    const r = apply(base, judged(base));
    const later = draftOf(r.audit, cleared(r.audit, root, "8.6", CAPTURES));
    const rec = testRecord(later, "rgaa");
    expect(rec.criteria.find((c) => c.id === "8.6")!.secondReading.status).toBe("not-done");
    expect(rec.reading!.outdated).toEqual(["8.6"]);
    // Judged again, and the first reading is kept.
    const again = apply(later, judged(later));
    expect(again.reading!.earlier).toHaveLength(1);
    expect(testRecord(again.audit, "rgaa").summary.secondReading.done).toBe(106);
  });

  it("answers the report's trial for the claims it settled, and only for those", () => {
    const base = mixedAudit(root, { closed: true, measured: true });
    const audit = draftOf(base, cleared(base, root, "8.6", CAPTURES), cleared(base, root, "8.2", CAPTURES));
    const r = apply(audit, judged(audit));
    const items = (a: AuditResult) => prefillTrial(a, "rgaa", buildConformityWorklist(conformityClaimsFromAudit(a, "rgaa"), 0, 99), root);
    expect(items(audit).map((i) => i.verdict)).toEqual([null, null]);
    expect(items(r.audit).map((i) => [i.criteriaId, i.verdict, i.note])).toEqual([
      ["8.6", "supported", "8.6 holds."],
      ["8.2", "supported", "8.2 holds."],
    ]);
  });

  it("leaves a finding whose severity was put right to stand trial as upheld", () => {
    const base = linkPages();
    const audit = draftOf(base, ruling(base, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1"), link("contact", "three", "6.1.1")] }));
    const r = apply(
      audit,
      judged(audit, {
        "6.1": (e) => [
          { cells: ["rgaa:6.1.*@*"], findings: [e.proposal.findings[1]!.id], decision: "confirmed", reason: "Yes.", evidence: [seen("accueil")] },
          { findings: [e.proposal.findings[0]!.id], decision: "revised", reason: "Minor only.", severity: "mineur", evidence: [seen("accueil")] },
        ],
      }),
    );
    const standing = status(r.audit, "6.1").occurrences;
    expect(standing.map((f) => f.severity).sort()).toEqual(["majeur", "mineur"]);
    const blank = standing.map((f, i) => ({
      n: i + 1,
      criteriaId: "6.1",
      file: f.file,
      line: f.line,
      selector: f.selectorHint,
      claim: f.message,
      verdict: null,
      note: "",
    }));
    const trial = prefillTrial(r.audit, "rgaa", blank, root);
    expect(trial.map((t) => t.verdict)).toEqual(["supported", "supported"]);
    const after = pruneRefuted(r.audit, "rgaa", trial, "en", [], root).audit;
    expect(status(after, "6.1")).toMatchObject({ status: "NC" });
    expect(status(after, "6.1").occurrences).toHaveLength(2);
  });

  it("still contests a finding of the engine's that was disputed, and not one it only graded again", () => {
    const base = mixedAudit(root, { closed: true, measured: true });
    const said = (over: Partial<RawDecision>) => {
      const r = apply(
        base,
        judged(base, {
          "1.1": (e) => [
            { cells: ["rgaa:1.1.*@*"], decision: "confirmed", reason: "Yes.", evidence: [seen("accueil")] },
            { findings: e.proposal.findings.map((f) => f.id), decision: "revised", reason: "No.", evidence: [seen("accueil")], ...over },
          ],
        }),
      );
      expect(entry(r, "1.1")).toMatchObject({ kept: "engine" });
      const f = status(r.audit, "1.1").occurrences[0]!;
      const item = { n: 1, criteriaId: "1.1", file: f.file, line: f.line, selector: f.selectorHint, claim: f.message, verdict: null, note: "" };
      return prefillTrial(r.audit, "rgaa", [item], root)[0]!.verdict;
    };
    expect(said({})).toBe("refuted");
    expect(said({ severity: "mineur" })).toBe("supported");
  });

  it("rules the criterion it was asked about, whatever a revision names", () => {
    const base = linkPages();
    const r = apply(
      base,
      judged(base, {
        "6.1": [
          {
            cells: ["rgaa:6.1.*@*"],
            decision: "revised",
            reason: "One is wrong.",
            evidence: [seen("contact")],
            revision: { criteriaId: "9.1", verdict: "NC", findings: [link("contact", "three", "6.1.1")] } as RawDecision["revision"],
          },
        ],
      }),
    );
    expect(entry(r, "6.1")).toMatchObject({ outcome: "revised", result: "NC" });
    expect(status(r.audit, "9.1").status).not.toBe("NC");
  });

  it("leaves the ledger without what it withdrew, and with what it added", () => {
    const base = linkPages();
    const items = [
      ruling(base, "6.1", { verdict: "NC", findings: [link("accueil", "one", "6.1.1")] }),
      ruling(base, "8.9", { verdict: "NC", findings: [link("accueil", "two", "8.9.1")] }),
    ];
    const audit = draftOf(base, ...items);
    const adj = { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: audit.date, items } as never;
    const ledger = mergeLedger(emptyLedger("rgaa"), "rgaa", entriesFrom(adj, new Set(["6.1", "8.9"]), audit.date, root));
    const r = apply(
      audit,
      judged(audit, {
        "6.1": (e) => [
          { findings: e.proposal.findings.map((f) => f.id), decision: "confirmed", reason: "Yes.", evidence: [seen("accueil")] },
          {
            cells: ["rgaa:6.1.*@*"],
            decision: "revised",
            reason: "One more.",
            evidence: [seen("contact")],
            revision: { verdict: "NC", findings: [link("contact", "three", "6.1.1")] },
          },
        ],
        "8.9": (e) => [
          { findings: e.proposal.findings.map((f) => f.id), decision: "revised", reason: "No.", evidence: [seen("accueil")] },
          { cells: ["rgaa:8.9.*@*"], decision: "undecided", reason: "Not settled." },
        ],
      }),
    );
    const next = readingLedger(ledger, r, root);
    expect(next.entries.map((e) => [e.criteriaId, e.verdict, e.findings?.map((f) => f.selector)])).toEqual([["6.1", "NC", ["a#one", "a#three"]]]);
    const replayed = fold(base, root, ...replayLedger(base, next, { cwd: root, standard: "rgaa" }).adj.items);
    expect(status(replayed.audit, "6.1").occurrences).toHaveLength(2);
    expect(status(replayed.audit, "8.9").status).toBe("manual");
  });

  it("keeps the withdrawn draft of an ordinary trial on record too", () => {
    const base = mixedAudit(root, { closed: true, measured: true });
    const audit = draftOf(base, cleared(base, root, "8.6", CAPTURES));
    const items = buildConformityWorklist(conformityClaimsFromAudit(audit, "rgaa"), 0, 9).map((i) => ({ ...i, verdict: "unsupported" as const, note: "No." }));
    const next = pruneRefuted(audit, "rgaa", items, "en", [], root).audit;
    expect(testRecord(next, "rgaa").criteria.find((c) => c.id === "8.6")).toMatchObject({
      firstVerdict: { status: "C", by: "agent" },
      verdict: { status: "manual" },
    });
  });
});
