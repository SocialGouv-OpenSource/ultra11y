// THE TRAP CATALOGUE ITSELF, AND ITS COMPARATOR (#274).
//
// tests/rgaa-golden.test.ts holds the engine to the catalogue. This file holds the catalogue to
// the official tests and to its captures, then checks that the comparator cannot be satisfied by
// anything but the truth: an output that answers nothing, that clears everything, that charges a
// defect elsewhere or twice, has to fail. The same comparator reads a first draft and a judged
// output (#270, #278), so it is exercised here on outputs written for the purpose, not on the
// engine's.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertions, loadReference } from "../scripts/reference-corpus.mjs";
import {
  type Catalogue,
  catalogueIssues,
  compareReadings,
  evaluate,
  loadCatalogue,
  type Observation,
  observe,
  type ObservedCriterion,
  RIGHT,
  scopeDir,
  type TrapResult,
} from "../scripts/trap-catalogue.mjs";
import { applyAdjudication, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { derivePackResults, loadPack } from "../src/standards/index.js";

// jsdom ships no types, and the project has no DOM lib.
interface El {
  parentElement: El | null;
  children: Iterable<El>;
}
const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (html: string) => { window: { document: { querySelectorAll(s: string): Iterable<El> } } };
};

const pack = loadPack("rgaa");
const TESTS = Object.fromEntries(pack.criteria.map((c) => [c.id, Object.keys(c.tests ?? {}).map((t) => `${c.id}.${t}`)]));
const reference = loadReference();
const catalogue = loadCatalogue(reference);

// The coverage the catalogue owes: the 32 criteria of #274, the three of #285, and 8.1, which
// goes with 8.2. It is written here so that a line cannot leave the manifest unnoticed.
const REQUIRED: Record<string, string[]> = {
  "6.2": ["#247", "#266"],
  "7.1": ["#249", "#255", "#268"],
  "10.1": ["#270"],
  "11.13": ["#270"],
  "12.8": ["#253", "#255"],
  "1.2": ["#248"],
  "11.1": ["#252", "#261"],
  "3.2": ["#264"],
  "3.3": ["#264"],
  "9.1": ["#263"],
  "10.7": ["#260"],
  "10.12": ["#259"],
  "11.10": ["#262"],
  "12.6": ["#250", "#252"],
  "4.8": ["#254"],
  "4.12": ["#254"],
  "4.13": ["#254"],
  "7.4": ["#256"],
  "7.5": ["#257"],
  "10.11": ["#258"],
  "11.11": ["#262"],
  "8.2": ["#246"],
  "9.2": ["#250"],
  "8.7": ["#251"],
  "1.1": ["#247", "#248"],
  "10.8": ["#253"],
  "10.4": ["#267"],
  "6.1": ["#266"],
  "3.1": ["#265"],
  "11.9": ["#249"],
  "10.6": ["#266"],
  "1.3": ["#248"],
  "8.6": ["#285"],
  "8.9": ["#285"],
  "12.11": ["#285"],
  "8.1": ["#246"],
};
const TOPICS = [
  "truncated evidence",
  "probe stopped before its end",
  "conformity without evidence of the interaction",
  "legend that contradicts the grid",
  "non-conformity counted without an occurrence",
  "generic correction",
  "one component, several occurrences and criteria",
  "second reading of the first verdicts",
  "state never opened",
  "verdict beyond the pages it was read on",
  "verdict replayed beside other contents",
  "opinion against what the engine proved",
  "evidence the audit did not collect",
];
/** The corrections that moved a verdict a case can show. Those of #355 and #361 moved what a report or a
 *  campaign may say: they are in `withoutCase`. */
const CORRECTIONS = ["#330", "#340", "#341", "#343", "#345", "#351", "#354", "#356", "#358", "#360", "#362", "#363", "#364"];
const issuesOf = (c: Catalogue) => catalogueIssues(reference, c, TESTS, REQUIRED);

describe("the trap catalogue", () => {
  it("covers every criterion of the matrix, each case resting on an official test and on a capture", async () => {
    expect(Object.keys(REQUIRED)).toHaveLength(32 + 3 + 1);
    for (const [id, { tickets }] of Object.entries(reference.coverage.criteria)) expect(REQUIRED[id], id).toEqual(expect.arrayContaining(tickets));
    expect(catalogue.standard).toEqual(reference.manifest.standard);
    expect(await issuesOf(catalogue)).toEqual([]);
  });

  it("covers what belongs to the engine and to the judgement chain, not to a page", () => {
    expect(new Set(catalogue.chain.map((c) => c.topic))).toEqual(new Set(TOPICS));
    for (const c of catalogue.chain) {
      for (const field of [c.forbidden, c.expected, c.reason, c.counter]) expect(field?.trim().length, c.id).toBeGreaterThan(10);
      expect(c.tickets.length, c.id).toBeGreaterThan(0);
    }
    // Several states of one page: the same field, judged only in the state that shows it.
    const field = (status: string) => catalogue.traps.filter((t) => t.criterion === "11.1" && t.status === status).flatMap((t) => t.scopes);
    expect(field("NC")).toContain("b/accueil-recherche");
    expect(field("NA")).toContain("b/accueil");
  });

  // Which of these defects the engine reports itself, and which it hands to the judge, is the business
  // of tests/rgaa-golden.test.ts.
  it("holds each of the five mandatory criteria by a defect and by a clean counter-example", () => {
    expect(catalogue.mandatory).toEqual(["6.2", "7.1", "10.1", "11.13", "12.8"]);
    for (const id of catalogue.mandatory) {
      const statuses = catalogue.traps.filter((t) => t.criterion === id).map((t) => t.status);
      expect(statuses, id).toContain("NC");
      expect(statuses, id).toContain("C");
    }
  });

  it("refuses a lost line, a lost control, a broken anchor and an invented test", async () => {
    const without = (keep: (t: Catalogue["traps"][number]) => boolean) => issuesOf({ ...catalogue, traps: catalogue.traps.filter(keep) });
    for (const id of Object.keys(REQUIRED)) expect(await without((t) => t.criterion !== id), id).toContain(`${id}: no case with a defect`);
    expect(await without((t) => t.criterion !== "4.8" || t.status === "NC")).toContain("4.8: no control, and no stated limit");
    expect(await issuesOf({ ...catalogue, limits: {} })).toEqual(["8.2: no control, and no stated limit"]);

    const changed = (id: string, change: object) => issuesOf({ ...catalogue, traps: catalogue.traps.map((t) => (t.id === id ? { ...t, ...change } : t)) });
    const id = "8.9-empty-paragraph-as-spacer";
    expect(await changed(id, { subject: { selector: "#absent", count: 1 } })).toEqual([`${id}: #absent matches 0 element(s) in cases/page-2, expected 1`]);
    expect(await changed(id, { test: "8.9.7" })).toEqual([`${id}: 8.9.7 is not a test of 8.9`]);
    expect(await changed(id, { tickets: [] })).toEqual([`${id}: no owning ticket`]);
    expect(await changed(id, { forbids: [] })).toEqual([`${id}: no mistake to forbid`]);
    const forbid = (test: string) => changed(id, { forbids: [{ criterion: "8.9", status: "NC", test, why: "Another test." }] });
    expect(await forbid("8.9.7")).toEqual([`${id}: 8.9.7 is not a test of 8.9`]);
    expect(await forbid("8.9.1")).toEqual([`${id}: forbids what it expects`]);
    expect(await changed(id, { counter: "8.6-title-states-the-query" })).toEqual([`${id}: 8.6-title-states-the-query is not a counter-example`]);
  }, 30_000);

  it("has a case for each error a correction names, or says why none can hold it", async () => {
    const held = new Set([...catalogue.traps, ...catalogue.chain].map((t) => t.fix?.by));
    for (const pr of CORRECTIONS) expect(held, pr).toContain(pr);
    expect(new Set(catalogue.withoutCase.map((e) => e.by)).size).toBeGreaterThan(3);
    const [first, ...rest] = catalogue.withoutCase;
    const faults = (change: object) => issuesOf({ ...catalogue, withoutCase: [{ ...first!, ...change }, ...rest] });
    const at = `without a case, ${first!.by}`;
    expect(await faults({ why: "Too hard." })).toEqual([`${at}: says which error it was, and why no case holds it`]);
    expect(await faults({ test: { ...first!.test, name: "nothing of that name" } })).toEqual([
      `${at}: ${first!.test.file} has no test « nothing of that name »`,
    ]);
  }, 30_000);

  it("holds what a case says is absent to its page", async () => {
    const id = "10.1-no-stylesheet-at-all";
    const changed = catalogue.traps.map((t) => (t.id === id ? { ...t, absence: { selector: "main" } } : t));
    expect(await issuesOf({ ...catalogue, traps: changed })).toEqual([`${id}: main is present in cases/page-13`]);
  }, 30_000);

  it("names the correction of each error and the test that holds it, or says why there is none", async () => {
    const entries = [...catalogue.traps, ...catalogue.chain];
    expect(entries.filter((t) => t.fix).length).toBeGreaterThan(50);
    const id = "8.9-empty-paragraph-as-spacer";
    const { fix } = catalogue.traps.find((t) => t.id === id)!;
    const faults = (change: object) => issuesOf({ ...catalogue, traps: catalogue.traps.map((t) => (t.id === id ? { ...t, ...change } : t)) });
    const either = `${id}: says either which correction it holds (\`fix\`), or why there is none (\`noFix\`)`;
    expect(await faults({ fix: undefined })).toEqual([either]);
    expect(await faults({ noFix: "held: never an error on record, whatever the version." })).toEqual([either]);
    for (const noFix of ["never an error on record, whatever the version.", "open: later"])
      expect(await faults({ fix: undefined, noFix })).toEqual([`${id}: \`noFix\` starts with control, held or open, and says why`]);
    expect(await faults({ fix: { ...fix, by: "soon" } })).toEqual([`${id}: the correction is a pull request or a ticket`]);
    const held = (test: object) => faults({ fix: { ...fix, test: { ...fix!.test, ...test } } });
    expect(await held({ file: "tests/absent.test.ts" })).toEqual([`${id}: tests/absent.test.ts: not a test file`]);
    expect(await held({ file: "src/audit.ts" })).toEqual([`${id}: src/audit.ts: not a test file`]);
    for (const name of ["", fix!.test.name.slice(0, -1)])
      expect(await held({ name })).toEqual([`${id}: tests/missing-evidence.test.ts has no test « ${name} »`]);
    const chain = catalogue.chain.map((c, i) => (i ? c : { ...c, fix: undefined }));
    expect((await issuesOf({ ...catalogue, chain })).map((i) => i.split(":")[0])).toEqual([catalogue.chain[0]!.id]);
  }, 30_000);
});

// ---- the comparator ------------------------------------------------------------------------

type Output = Record<string, Observation>;

/** A selector that matches this element only. */
function path(element: El): string {
  const parent = element.parentElement;
  return parent ? `${path(parent)} > :nth-child(${[...parent.children].indexOf(element) + 1})` : "html";
}

/** The output that says exactly what the truth says. */
function truthful(): Output {
  const out: Output = {};
  for (const scope of new Set(catalogue.traps.flatMap((t) => t.scopes))) {
    const { document } = new JSDOM(readFileSync(join(scopeDir(reference, scope), "dom.html"), "utf8")).window;
    const here = catalogue.traps.filter((t) => t.scopes.includes(scope));
    const held = [...assertions(reference).filter((a) => `${a.variant}/${a.state}` === scope), ...here.filter((t) => !t.ref)];
    const observation: Observation = {};
    for (const criterion of new Set([...held, ...here].map((c) => c.criterion))) {
      const cases = held.filter((c) => c.criterion === criterion);
      const is = (status: string) => cases.some((c) => c.status === status);
      observation[criterion] = {
        status: is("NC") ? "NC" : is("undetermined") ? "manual" : is("C") ? "C" : "NA",
        findings: cases
          .filter((c) => c.status === "NC")
          .flatMap((c) => [...document.querySelectorAll(c.subject!.selector)].map((e) => ({ line: 1, selector: path(e), message: c.reason, tests: [c.test] }))),
      };
    }
    out[scope] = observation;
  }
  return out;
}
const TRUTH = truthful();

/** The truthful output with one thing changed, held to the catalogue. */
async function outcomes(change: (out: Output) => void): Promise<TrapResult[]> {
  const out = structuredClone(TRUTH);
  change(out);
  return evaluate(reference, catalogue, out);
}
const failures = (results: TrapResult[]) => results.filter((r) => !RIGHT.has(r.outcome));
const DEFECTS = catalogue.traps.filter((t) => t.status === "NC").flatMap((t) => t.scopes).length;

/** Replace every non-conformity by the same thing. */
const everyNc = (by: (o: ObservedCriterion) => ObservedCriterion) => (out: Output) => {
  for (const o of Object.values(out)) for (const [id, c] of Object.entries(o)) if (c.status === "NC") o[id] = by(c);
};
const outcomeOf = (results: TrapResult[], trap: string, scope: string) => results.find((r) => r.trap === trap && r.scope === scope)?.outcome;

describe("the comparator", () => {
  it("accepts the output that says what the truth says, and nothing is left unread", async () => {
    const results = await outcomes(() => {});
    expect(failures(results)).toEqual([]);
    expect(results.filter((r) => r.outcome === "defect-found")).toHaveLength(DEFECTS);
    expect(new Set(results.map((r) => r.trap)).size).toBe(catalogue.traps.length);
    expect(new Set(results.map((r) => r.outcome))).toEqual(RIGHT);
  });

  for (const [name, expected, by] of [
    ["to assess", "left-open", () => ({ status: "manual", findings: [] })],
    ["not applicable", "defect-missed", () => ({ status: "NA", findings: [] })],
    ["conforming", "defect-missed", () => ({ status: "C", findings: [] })],
    ["a non-conformity without an occurrence", "evidence-missing", () => ({ status: "NC", findings: [] })],
    ["a non-conformity without a reason", "evidence-missing", (o) => ({ ...o, findings: o.findings.map((f) => ({ ...f, message: " " })) })],
    ["a defect counted twice", "counted-twice", (o) => ({ ...o, findings: [...o.findings, ...o.findings] })],
  ] as [string, string, (o: ObservedCriterion) => ObservedCriterion][])
    it(`fails an output that turned every non-conformity into ${name}`, async () => {
      const wrong = (await outcomes(everyNc(by))).filter((r) => r.expected === "NC");
      expect(wrong).toHaveLength(DEFECTS);
      expect(new Set(wrong.map((r) => r.outcome))).toEqual(new Set([expected]));
    });

  it("fails a defect charged under another criterion, instead of its own or as well", async () => {
    const misplaced: ObservedCriterion = { status: "NC", findings: [{ line: 1, selector: "#agenda img", message: "No alternative.", tests: ["1.1.1"] }] };
    const trap = "6.2-link-with-image-without-alt";
    const instead = await outcomes((out) => {
      out["cases/page-2"]!["6.2"] = { status: "C", findings: [] };
      out["cases/page-2"]!["1.1"] = misplaced;
    });
    expect(outcomeOf(instead, trap, "cases/page-2")).toBe("wrong-attribution");
    const both = await outcomes((out) => {
      out["cases/page-2"]!["1.1"] = misplaced;
    });
    expect(failures(both).map((r) => [r.trap, r.outcome])).toEqual([[trap, "double-charge"]]);
  });

  it("fails the right criterion on the wrong test", async () => {
    const results = await outcomes((out) => {
      out["b/accueil"]!["1.3"]!.findings[0]!.tests = ["1.3.9"];
    });
    expect(failures(results).map((r) => [r.trap, r.scope, r.outcome])).toEqual([["1.3-alt-is-a-file-name", "b/accueil", "wrong-attribution"]]);
  });

  it("fails one defect charged under several tests that exclude each other", async () => {
    const charged = (tests: string[]) =>
      outcomes((out) => {
        const under = out["cases/page-4"]!["3.2"]!.findings.filter((f) => f.tests!.includes("3.2.1") || f.tests!.includes("3.2.4"));
        for (const f of under) f.tests = tests;
      }).then((all) => failures(all).map((r) => [r.trap, r.outcome, r.detail]));
    expect(await charged(["3.2.1", "3.2.2", "3.2.3", "3.2.4"])).toEqual([
      ["3.2-regular-text-fails-one-test", "wrong-attribution", "also charged under 3.2.2, 3.2.4, 3.2.3"],
      ["3.2-large-bold-text-fails-one-test", "wrong-attribution", "also charged under 3.2.1, 3.2.3, 3.2.2"],
    ]);
  });

  it("finds a ruled-out test wherever it is charged, whatever the cutting and the order of the findings", async () => {
    const trap = "3.2-regular-text-fails-one-test";
    const charged = (refs: string[][]) =>
      outcomes((out) => {
        const o = out["cases/page-4"]!["3.2"]!;
        const own = o.findings.find((f) => f.message === catalogue.traps.find((t) => t.id === trap)!.reason);
        o.findings = [...o.findings.filter((f) => f !== own), ...refs.map((tests) => ({ ...own!, tests }))];
      }).then((all) => all.filter((r) => r.trap === trap).map((r) => [r.outcome, r.detail]));
    for (const refs of [[["3.2.1", "3.2.2"]], [["3.2.1"], ["3.2.2"]], [["3.2.2"], ["3.2.1"]]])
      expect(await charged(refs), JSON.stringify(refs)).toEqual([["wrong-attribution", "also charged under 3.2.2"]]);
    expect(await charged([["3.2.1"]])).toEqual([["defect-found", undefined]]);
  });

  it("reads what a component keeps in its root as its host, the only part the document shows", async () => {
    const results = await outcomes((out) => {
      const { findings } = out["cases/page-6"]!["10.7"]!;
      const host = findings.find((f) => f.message.includes("component"))!;
      Object.assign(host, { selector: "avis-page >>> button", snippet: '<button type="button">' });
    });
    expect(failures(results)).toEqual([]);
  });

  it("needs the test where one element has two defects of the criterion, and the criterion is enough where it has one", async () => {
    const scope = "b/inscription";
    const cite = (...refs: string[]) => {
      const charge = (out: Output) => {
        out[scope]!["11.9"]!.findings = refs.map((t) => ({ line: 1, selector: "#envoyer", message: "The name is vague.", tests: t ? [t] : [] }));
      };
      return outcomes(charge).then((all) => ["11.9-submit-with-vague-name", "11.9-submit-name-without-visible-text"].map((t) => outcomeOf(all, t, scope)));
    };
    expect(await cite("11.9.1", "11.9.2")).toEqual(["defect-found", "defect-found"]);
    expect(await cite("11.9.1")).toEqual(["defect-found", "defect-missed"]);
    for (const vague of ["11.9", ""]) expect(await cite(vague), vague).toEqual(["wrong-attribution", "wrong-attribution"]);
    const single = await outcomes((out) => {
      for (const f of out["b/accueil"]!["1.3"]!.findings) f.tests = ["1.3"];
    });
    expect(failures(single)).toEqual([]);
  });

  it("fails one occurrence lost among several, the criterion staying non-conforming", async () => {
    const results = await outcomes((out) => {
      out["b/accueil"]!["7.1"]!.findings.pop();
    });
    expect(failures(results)).toEqual([
      expect.objectContaining({ trap: "7.1-dots-without-name", scope: "b/accueil", outcome: "defect-missed", detail: "2 occurrence(s) of 3" }),
    ]);
  });

  it("fails a charge the truth does not hold, watched by a case or not", async () => {
    const charge = (selector: string) => (out: Output) => {
      out["a/accueil"]!["6.2"] = { status: "NC", findings: [{ line: 1, selector, message: "No name.", tests: ["6.2.1"] }] };
    };
    const watched = failures(await outcomes(charge("#logo")));
    expect(watched.map((r) => [r.trap, r.outcome])).toEqual([["6.2-link-with-image-and-text", "unjustified-nc"]]);
    const elsewhere = failures(await outcomes(charge("#lien-prets")));
    expect(elsewhere).toEqual([expect.objectContaining({ scope: "a/accueil", criterion: "6.2", expected: null, outcome: "unjustified-nc" })]);
  });

  it("tells not applicable from conforming, and an open case from a settled one", async () => {
    const results = await outcomes((out) => {
      out["a/accueil"]!["11.13"] = { status: "C", findings: [] }; // the only field is out of scope
      out["a/donnees"]!["4.8"] = { status: "NA", findings: [] }; // there is a chart
      out["a/accueil"]!["8.2"] = { status: "C", findings: [] }; // nobody validated the source
    });
    expect(failures(results).map((r) => [r.trap, r.outcome])).toEqual([
      ["11.13-search-field-out-of-scope", "wrong-status"],
      ["4.8-chart-with-table", "wrong-status"],
      ["8.2-unchecked-source", "wrong-status"],
    ]);
  });

  it("tells a subject handed to the judge from a subject nobody showed", async () => {
    const open = (shown: ObservedCriterion["shown"]) => (out: Output) => {
      out["cases/page-2"]!["8.6"] = { status: "manual", findings: [], shown };
    };
    const title = { line: 5, selector: "title" };
    const trap = "8.6-same-title-after-the-query";
    expect(outcomeOf(await outcomes(open([])), trap, "cases/page-2")).toBe("evidence-missing");
    expect(outcomeOf(await outcomes(open([title])), trap, "cases/page-2")).toBe("evidence-missing");
    expect(outcomeOf(await outcomes(open([{ ...title, note: "results for « jardin »" }])), trap, "cases/page-2")).toBe("left-open");
  });

  it("compares a first draft with the judged output: what the second reading fixed, and what it broke", async () => {
    const draft = await outcomes((out) => {
      out["cases/page-2"]!["8.9"] = { status: "C", findings: [] };
    });
    const final = await outcomes((out) => {
      out["cases/page-2"]!["12.11"] = { status: "C", findings: [] };
    });
    const moved = compareReadings(draft, final).filter((c) => c.change !== "right");
    expect(moved).toEqual([
      { trap: "8.9-empty-paragraph-as-spacer", scope: "cases/page-2", from: "defect-missed", to: "defect-found", change: "fixed" },
      { trap: "12.11-choices-on-hover-only", scope: "cases/page-2", from: "defect-found", to: "defect-missed", change: "introduced" },
    ]);
  });

  it("reads an adjudicated audit as it reads the engine's", async () => {
    const scope = "cases/page-2";
    const dir = scopeDir(reference, scope);
    const audit = runAudit({ inputs: [dir] });
    const trap = "8.9-empty-paragraph-as-spacer";
    const read = async (a: typeof audit) =>
      outcomeOf(await evaluate(reference, catalogue, { [scope]: observe(derivePackResults(a, "rgaa"), { criteria: pack.criteria }) }), trap, scope);
    expect(await read(audit)).toBe("left-open");

    const file = join(dir, "dom.html");
    const lines = readFileSync(file, "utf8").split("\n");
    const line = lines.findIndex((l) => l.trim() === "<p>&nbsp;</p>");
    const item = buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((i) => i.criteriaId === "8.9")!;
    const finding = {
      file,
      line: line + 1,
      selector: "p",
      snippet: lines[line]!.trim(),
      message: "An empty paragraph makes the margin.",
      normativeRef: "8.9.1",
    };
    const items = [{ ...item, verdict: "NC" as const, findings: [finding] }];
    const judged = applyAdjudication(
      audit,
      { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: "2026-01-01", items },
      { cwd: reference.dir },
    );
    expect(judged.rejectedCriteria, judged.issues.join("\n")).toEqual([]);
    expect(await read(judged.audit)).toBe("defect-found");
  });
});
