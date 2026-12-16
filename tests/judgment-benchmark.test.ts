// THE MEASURE OF THE AI JUDGEMENT (#270): its runner, and its evaluator. No model is called here.
//
// Three kinds of output are held to the truth:
//   - outputs built from the truth itself, then damaged in one known way: the expected figure is
//     therefore known too;
//   - the frozen answers of an open-weights model (tests/fixtures/judgment-benchmark/), replayed
//     through the real steps of the skill, engine gates included;
//   - the same answers after a mechanical change, written below as code (`wrong…`). Nobody wrote a
//     wrong answer by hand, and no expected verdict comes from a model.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  differences,
  effect,
  type Evaluation,
  evaluateRuns,
  loadRun,
  loadTruth,
  type Measure,
  type MeasuredPass,
  measure,
  mistakes,
  type PresentReading,
  type Run,
  ratio,
  render,
} from "../scripts/judgment-eval.mjs";
import {
  type FrozenAnswers,
  GOLDEN,
  harnessJudge,
  type JudgeDecisions,
  type Judge,
  judgeEnv,
  leaks,
  main,
  NOT_EXPOSED,
  PHASES,
  type Plan,
  planRun,
  prepare,
  readAnswer,
  recordedCommand,
  replayJudge,
  type RunConfig,
  runPass,
  scrub,
  type Stage,
  STAGES,
  type Verdict,
  unitsOf,
} from "../scripts/judgment-run.mjs";
import { residualCredentials } from "../scripts/qualify.mjs";
import { assertions, goldenPage, REFERENCE_DIR, reseal } from "../scripts/reference-corpus.mjs";
import { loadCatalogue, type Observation, scopeDir } from "../scripts/trap-catalogue.mjs";
import { runAudit } from "../src/audit.js";
import { pagesForStandard } from "../src/pages-report.js";
import { derivePages, pageScopesFrom, pageView, attributePages } from "../src/pages.js";
import { readSnapshot } from "../src/snapshot.js";
import { finalVerdicts } from "../src/standards/derive.js";
import type { SecondReading, SecondReadingEntry } from "../src/types.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const REPO = join(import.meta.dirname, "..");
const FROZEN_FILE = join(import.meta.dirname, "fixtures", "judgment-benchmark", "answers.json");
const frozen = JSON.parse(readFileSync(FROZEN_FILE, "utf8")) as FrozenAnswers;
const truth = loadTruth();
const { ref } = truth;
const units = unitsOf(ref);

const roots: string[] = [];
function tmp(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "u11y-judgment-")));
  roots.push(root);
  return root;
}
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

// ---- outputs built from the truth ----------------------------------------------------------

// jsdom ships no types, and the project has no DOM lib.
interface El {
  parentElement: El | null;
  children: Iterable<El>;
}
const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (html: string) => { window: { document: { querySelectorAll(s: string): Iterable<El> } } };
};
const path = (e: El): string => (e.parentElement ? `${path(e.parentElement)} > :nth-child(${[...e.parentElement.children].indexOf(e) + 1})` : "html");
const catalogue = loadCatalogue(ref);

/** The observation that says, of one page or state, exactly what the truth says. */
function truthful(scope: string): Observation {
  const golden = truth.golden[scope];
  const { document } = new JSDOM(readFileSync(golden?.dom ?? join(scopeDir(ref, scope), "dom.html"), "utf8")).window;
  const held = golden?.catalogue.traps ?? [
    ...assertions(ref).filter((a) => `${a.variant}/${a.state}` === scope),
    ...catalogue.traps.filter((t) => !t.ref && t.scopes.includes(scope)),
  ];
  const out: Observation = {};
  // A golden page has a verdict for each criterion, and says where its failures are.
  if (golden) for (const [criterion, t] of Object.entries(truth.scopeStatus[scope]!)) out[criterion] = { status: t.expected, findings: [] };
  for (const criterion of new Set(held.map((c) => c.criterion))) {
    const cases = held.filter((c) => c.criterion === criterion);
    const is = (status: string) => cases.some((c) => c.status === status);
    out[criterion] = {
      status: is("NC") ? "NC" : is("undetermined") ? "manual" : is("C") ? "C" : "NA",
      findings: cases
        .filter((c) => c.status === "NC")
        .flatMap((c) => [...document.querySelectorAll(c.subject!.selector)].map((e) => ({ line: 1, selector: path(e), message: c.reason, tests: [c.test] }))),
    };
  }
  return out;
}
const TRUTHFUL: Record<string, Stage> = Object.fromEntries(
  Object.keys(units).map((unit) => [
    unit,
    {
      grid: Object.fromEntries((truth.grid[unit] ?? []).map((r) => [r.criterion, { status: r.expected, findings: r.expected === "NC" ? 1 : 0 }])),
      scopes: Object.fromEntries(truth.scopes[unit]!.map((s) => [s, truthful(s)])),
      collection: null,
      coverage: null,
      tests: null,
    },
  ]),
);
type Output = Record<string, Stage>;
const damaged = (change: (o: Output) => void): Output => {
  const out = structuredClone(TRUTHFUL);
  change(out);
  return out;
};

/** The criteria a unit must find failing, read off the files of the truth and not off the grid built
 *  from them: its inventory, its golden page, or each of its pages one by one. */
const failing = (unit: string): number => {
  const inventory = ref.truths.find((t) => t.variant === unit)?.inventory;
  if (inventory) return Object.values(inventory).filter((r) => r.status === "NC").length;
  if (GOLDEN[unit]) return Object.values(goldenPage(ref, GOLDEN[unit]).criteria).filter((r) => r.verdict === "NC").length;
  const on = (scope: string) => new Set(catalogue.traps.filter((t) => !t.ref && t.status === "NC" && t.scopes.includes(scope)).map((t) => t.criterion)).size;
  return units[unit]!.reduce((n, { scope }) => n + on(scope), 0);
};

describe("the figures", () => {
  it("are of every unit, the pages of the second batch of the catalogue included", async () => {
    for (const unit of Object.keys(units)) {
      const m = await measure(truth, { [unit]: { grid: {}, scopes: {}, collection: null, coverage: null, tests: null } });
      const d = failing(unit);
      expect([unit, m.criteria.falseNegatives, m.criteria.recall]).toEqual([unit, d, ratio(0, d)]);
    }
    expect(failing("cases-2")).toBeGreaterThan(0);
    expect(new Set(Object.values(truth.scopes).flat().map(truth.unitOf))).toEqual(new Set(Object.keys(units)));
  });

  it("are all right for the output that says what the truth says, and leave nothing unread", async () => {
    const m = await measure(truth, TRUTHFUL);
    expect(m.criteria).toMatchObject({ falsePositives: 0, falseNegatives: 0, recall: { value: 1 }, precision: { value: 1 } });
    expect(m.criteria.recall.d).toBe(Object.keys(units).reduce((n, unit) => n + failing(unit), 0));
    expect(m.occurrences).toMatchObject({ recall: { value: 1 }, precision: { value: 1 }, foundInPart: 0, chargedTwice: 0, alsoChargedElsewhere: 0 });
    // Every defect of the mini-site, on every state that shows it, those of the added pages, and
    // those of the golden page.
    const defects =
      assertions(ref).filter((a) => a.status === "NC").length +
      catalogue.traps.filter((t) => !t.ref && t.status === "NC").flatMap((t) => t.scopes).length +
      goldenPage(ref, "non-conforme").cases.length;
    expect(m.occurrences.recall).toEqual({ n: defects, d: defects, value: 1 });
    expect([m.unjustifiedC.list, m.unjustifiedNA.list]).toEqual([[], []]);
    expect(m.coverage).toMatchObject({ scopes: { value: 1 }, criteriaDecided: { value: 1 }, rightlyOpen: { value: 1 } });
  });

  it("are undefined over nothing: neither 0, nor 100 %", async () => {
    expect(ratio(0, 0)).toEqual({ n: 0, d: 0, value: null });
    // Nothing is non-conforming on this variant: its recall does not exist.
    const { a } = TRUTHFUL;
    const m = await measure(truth, { a: a! });
    expect(m.criteria.recall).toEqual({ n: 0, d: 0, value: null });
    expect(m.criteria.precision.value).toBeNull();
    expect(m.occurrences.recall.value).toBeNull();
  });

  it("count no success for an output that leaves everything open, and no true positive", async () => {
    const open = damaged((o) => {
      for (const s of Object.values(o)) {
        for (const c of Object.values(s.grid)) Object.assign(c, { status: "manual", findings: 0 });
        for (const page of Object.values(s.scopes)) for (const c of Object.values(page)) Object.assign(c, { status: "manual", findings: [] });
      }
    });
    const m = await measure(truth, open);
    expect(m.criteria).toMatchObject({ truePositives: 0, recall: { n: 0, value: 0 }, precision: { n: 0, d: 0, value: null } });
    expect(m.occurrences.recall).toMatchObject({ n: 0, value: 0 });
    expect(m.occurrences.leftOpen.value).toBe(1);
    expect(m.occurrences.missed.n).toBe(0);
    expect(m.coverage.criteriaDecided.n).toBe(0);
    expect(m.unjustifiedC.criteria).toEqual({ n: 0, d: 0, value: null });
  });

  it("list each unjustified C and NA by itself, with its truth, page by page as well as for the unit", async () => {
    const m = await measure(
      truth,
      damaged((o) => {
        o.b!.grid["4.8"]!.status = "C"; // a chart without alternative
        o.b!.scopes["b/donnees"]!["4.8"] = { status: "C", findings: [] };
        o.b!.grid["8.7"]!.status = "C"; // a passage in another language
        o.a!.grid["4.8"]!.status = "NA"; // there is a chart
      }),
    );
    expect(m.unjustifiedC.list.map((x) => [x.unit ?? x.scope, x.criterion, x.expected])).toEqual([
      ["b", "4.8", "NC"],
      ["b", "8.7", "NC"],
      ["b/donnees", "4.8", "NC"],
    ]);
    for (const x of m.unjustifiedC.list)
      expect(x).toMatchObject({ test: expect.stringMatching(/^\d+\.\d+\.\d+$/), reason: expect.any(String), review: expect.anything() });
    expect(m.unjustifiedC.criteria.n).toBe(2);
    expect(m.unjustifiedNA.list.map((x) => [x.unit, x.criterion, x.expected])).toEqual([["a", "4.8", "C"]]);
    expect(m.criteria.falseNegatives).toBe(2);
  });

  it("tell a defect charged elsewhere from a missed one, and a criterion found from all its occurrences", async () => {
    const m = await measure(
      truth,
      damaged((o) => {
        const page = o.b!.scopes["b/accueil"]!;
        page["1.3"]!.findings[0]!.tests = ["1.3.9"]; // right criterion, wrong test
        page["7.1"]!.findings.pop(); // two dots out of three
        page["6.2"] = { status: "C", findings: [] }; // the link of the logo, on this state only
      }),
    );
    expect(m.occurrences).toMatchObject({ misclassified: { n: 1 }, missed: { n: 2 }, foundInPart: 1 });
    expect(m.criteria.recall.value).toBe(1);
    expect(m.occurrences.recall.n).toBe(m.occurrences.recall.d - 3);
    expect(m.byCriterion["6.2"]).toMatchObject({ falseNegatives: 1, misclassified: 0 });
    expect(m.byCriterion["1.3"]).toMatchObject({ falseNegatives: 1, misclassified: 1 });
  });

  it("hold a golden page to the elements its failures bear on, not to the status alone", async () => {
    const page = "town-2/page";
    const golden = async (change: (o: Observation, grid: Stage["grid"]) => void) => {
      const only = structuredClone({ "town-2": TRUTHFUL["town-2"]! });
      change(only["town-2"].scopes[page]!, only["town-2"].grid);
      return measure(truth, only);
    };
    const right = await golden(() => {});
    expect(right.criteria).toMatchObject({ truePositives: 81, falsePositives: 0, falseNegatives: 0 });
    expect(mistakes(right).size).toBe(0);

    // Every failure announced, and not one located: 81 of 81 with the status alone.
    const bare = await golden((o) => {
      for (const c of Object.values(o)) c.findings = [];
    });
    expect(bare.criteria).toMatchObject({ truePositives: 0, falseNegatives: 81, recall: { n: 0, d: 81 }, precision: { n: 0, d: 81 } });
    expect(bare.occurrences.recall).toMatchObject({ n: 0, d: 114 });
    expect(bare.occurrences.withoutEvidence.n).toBe(114);

    // The right criterion, on an element that has nothing to do with it.
    const elsewhere = await golden((o) => {
      o["5.1"]!.findings = [{ line: 1, selector: "h2", message: "No summary.", tests: ["5.1.1"] }];
    });
    expect(elsewhere.rows.find((r) => r.criterion === "5.1")!.outcome).toBe("nc-elsewhere");
    expect([...mistakes(elsewhere).keys()].sort()).toEqual([
      "false-positive town-2 5.1",
      "false-positive town-2/page 5.1 line 1 h2",
      "missed town-2/page 5.1 town-2/hours-table",
    ]);

    // What a script or a style sheet does is cited by its line, which is on no tag.
    const inline = await golden((o) => {
      o["12.10"]!.findings = [
        { line: 179, selector: "shortcut", snippet: 'if (event.key === "s") ouvrirRecherche();', message: "One key.", tests: ["12.10.1"] },
      ];
    });
    expect(mistakes(inline).size).toBe(0);
  });

  it("count a charge the truth does not hold, and a criterion failed for a reason that does not exist", async () => {
    const m = await measure(
      truth,
      damaged((o) => {
        o.a!.grid["6.2"]!.status = "NC";
        o.a!.scopes["a/accueil"]!["6.2"] = { status: "NC", findings: [{ line: 1, selector: "#lien-prets", message: "No name.", tests: ["6.2.1"] }] };
        for (const page of Object.values(o.b!.scopes))
          if (page["6.2"]?.status === "NC") page["6.2"].findings = [{ line: 1, selector: "h1", message: "No name.", tests: ["6.2.1"] }];
      }),
    );
    expect(m.rows.filter((r) => r.criterion === "6.2" && r.outcome !== "right").map((r) => [r.unit, r.outcome])).toContainEqual(["b", "nc-elsewhere"]);
    expect(m.rows.find((r) => r.unit === "a" && r.criterion === "6.2")!.outcome).toBe("false-positive");
    expect(m.criteria.falsePositives).toBe(2);
    expect(m.cases).toContainEqual(expect.objectContaining({ scope: "a/accueil", criterion: "6.2", expected: null, outcome: "unjustified-nc" }));
    expect(m.criteria.precision.n).toBe(m.criteria.precision.d - 2);
  });

  it("count apart what the truth says nothing of, and hold a failure found there for a person", async () => {
    const all = await measure(truth, TRUTHFUL);
    const said = Object.values(truth.scopeStatus).reduce((n, x) => n + Object.keys(x).length, 0);
    const cells = 106 * Object.keys(truth.scopeStatus).length;
    // The three NA bear on one subject of a page that can hold others: they say nothing of the page.
    expect(all.silentTruth).toEqual({ cells: ratio(cells - said, cells), answers: { NA: 3, "not covered": cells - said - 3 }, toReview: [] });

    const finding = [{ line: 1, selector: "h1", message: "A failure.", tests: [] }];
    const change = (o: Output) => {
      o.cases!.scopes["cases/page-1"]!["4.1"] = { status: "NC", findings: finding };
      o.cases!.scopes["cases/page-1"]!["4.3"] = { status: "C", findings: [] };
      // The unit fails 4.8 on another state, and nothing is said of this one.
      o.b!.scopes["b/accueil"]!["4.8"] = { status: "NC", findings: finding };
    };
    const m = await measure(truth, damaged(change));
    expect(truth.scopeStatus["b/accueil"]!["4.8"]).toBeUndefined();
    expect(m.silentTruth.answers).toMatchObject({ NC: 2, C: 1 });
    expect(m.silentTruth.toReview.map((x) => `${x.scope} ${x.criterion}`).sort()).toEqual(["b/accueil 4.8", "cases/page-1 4.1"]);
    // Neither right nor wrong.
    expect(mistakes(m)).toEqual(mistakes(all));
    expect(m.occurrences).toEqual(all.occurrences);
    expect((await measure(truth, { cases: TRUTHFUL.cases! })).silentTruth.cells).toEqual(ratio(302, 318));

    // Silent on one state, but not on the variant: nothing fails 3.1 anywhere on it.
    const state = truth.scopes.a!.find((s) => !truth.scopeStatus[s]!["3.1"])!;
    const invented = await measure(
      truth,
      damaged((o) => {
        o.a!.scopes[state]!["3.1"] = { status: "NC", findings: finding };
      }),
    );
    expect(truth.grid.a!.find((r) => r.criterion === "3.1")!.expected).toBe("C");
    expect(invented.silentTruth.toReview).toEqual([]);
    expect([...mistakes(invented).keys()]).toEqual([`false-positive ${state} 3.1 line 1 h1`]);

    const text = render(await evaluateRuns(truth, [made("p1", damaged(change)), made("p2", TRUTHFUL)]));
    expect(text).toMatch(/### To review: the truth says nothing there \(first-draft\)[\s\S]*\| cases\/page-1 \| 4\.1 \| line 1 h1 \|/);
    expect(text).toMatch(/Charged where the truth says nothing, to review: .*cases\/page-1 4\.1 line 1 h1 \(1 pass\)/);
    expect(text).toMatch(/### Defects not found, misclassified or invented \(first-draft\)\s+None\./);
  });

  it("report a page or a criterion nobody ruled on as not covered, never as conforming", async () => {
    const m = await measure(
      truth,
      damaged((o) => {
        delete o.b!.scopes["b/donnees"];
        delete o.b!.grid["4.8"];
      }),
    );
    expect(m.coverage.scopes.n).toBe(m.coverage.scopes.d - 1);
    expect(m.occurrences.notCovered.n).toBeGreaterThan(0);
    expect(m.rows.find((r) => r.unit === "b" && r.criterion === "4.8")!.outcome).toBe("not-covered");
    expect(m.unjustifiedC.list).toEqual([]);
  });

  // The defects of the truth, whoever finds them: the engine reports some of them itself and hands the
  // others to the judge (tests/rgaa-golden.test.ts says which).
  it("protect the five mandatory criteria: losing the failure of one shows, whatever replaces it", async () => {
    for (const id of catalogue.mandatory)
      for (const status of ["C", "NA", "manual"] as const) {
        const m = await measure(
          truth,
          damaged((o) => {
            o.b!.grid[id]!.status = status;
            for (const page of Object.values(o.b!.scopes)) if (page[id]?.status === "NC") page[id] = { status, findings: [] };
          }),
        );
        expect(m.criteria.falseNegatives, `${id} ${status}`).toBe(1);
        expect(m.byCriterion[id]!.recall.value, `${id} ${status}`).toBeLessThan(1);
      }
  });
});

// ---- several runs --------------------------------------------------------------------------

const CONFIG: RunConfig = {
  evidence: {
    revision: truth.identity.revision,
    corpus: truth.identity.corpus,
    browser: "b",
    units: Object.fromEntries(Object.keys(units).map((u) => [u, u])),
  },
  engine: { version: "1", sha256: "e" },
  standard: { key: "rgaa", version: "4.1.2", sha256: "s" },
  skill: { sha256: "k" },
  runner: { sha256: "r" },
  prompts: { a: { "adjudicate-01": "p" } },
  phases: ["adjudicate"],
  order: "o",
  harness: { name: "h", version: "1", command: ["h"], model: "m", reportedModels: ["m-1"] },
  parameters: { temperature: NOT_EXPOSED },
};
const made = (
  name: string,
  first: Output,
  opts: { second?: Output; final?: Output; config?: (c: RunConfig) => void; complete?: boolean; judge?: JudgeDecisions } = {},
): Run => {
  const config = structuredClone(CONFIG);
  opts.config?.(config);
  return {
    manifest: {
      kind: "ultra11y-judgment-run",
      schemaVersion: 1,
      name,
      startedAt: "2026-01-01T00:00:00Z",
      complete: opts.complete ?? true,
      config,
      batches: [],
      costUsd: NOT_EXPOSED,
      durationMs: 0,
    },
    units: Object.fromEntries(
      Object.entries(first).map(([u, s]) => [
        u,
        {
          engine: s,
          "first-draft": s,
          ...(opts.second ? { "second-reading": opts.second[u]! } : {}),
          ...(opts.final ? { final: opts.final[u]! } : {}),
          ...(opts.judge ? { judge: opts.judge } : {}),
        },
      ]),
    ),
  };
};
const lost = damaged((o) => {
  o.b!.grid["8.7"]!.status = "C";
  for (const page of Object.values(o.b!.scopes)) if (page["8.7"]?.status === "NC") page["8.7"] = { status: "C", findings: [] };
});
const measured = (p: unknown) => p as MeasuredPass;

describe("several passes", () => {
  it("of one configuration are compared pass by pass, with their spread, and never averaged", async () => {
    const report = await evaluateRuns(truth, [made("p1", TRUTHFUL), made("p2", lost), made("p3", TRUTHFUL)]);
    expect(report.notComparable).toEqual([]);
    const [g] = report.groups;
    expect(report.groups).toHaveLength(1);
    expect(g).toMatchObject({ enoughToCompare: true, enoughToQualify: true, incomplete: [] });
    const total = Object.values(truth.grid).flat().length;
    expect(g!.agreement!.unanimousCriteria).toEqual(ratio(total - 1, total));
    expect(g!.agreement!.pairs.map((p) => [p.a, p.b, p.criteria.n])).toEqual([
      ["p1", "p2", total - 1],
      ["p1", "p3", total],
      ["p2", "p3", total - 1],
    ]);
    expect(g!.agreement!.varying).toEqual([{ unit: "b", criterion: "8.7", expected: "NC", observed: ["NC", "C", "NC"] }]);
    expect(new Set(g!.defects!.foundBySome.map((d) => d.criterion))).toEqual(new Set(["8.7"]));
    expect(g!.defects!.foundByNone).toEqual([]);
    const recall = g!.spread!["criterion recall"]!;
    expect(recall.passes.map((p) => p.n - p.d)).toEqual([0, -1, 0]);
    expect([recall.min, recall.max]).toEqual([recall.passes[1]!.value, 1]);
    expect(JSON.stringify(report)).not.toMatch(/"(mean|average)/);
  });

  it("refuses one session given twice, before any figure, and names it", async () => {
    const p1 = made("p1", TRUTHFUL);
    await expect(evaluateRuns(truth, [p1, structuredClone(p1), made("p2", lost)])).rejects.toThrow(/given more than once: p1 \(2026-01-01T00:00:00Z\)/);
    await expect(evaluateRuns(truth, [p1], { reference: structuredClone(p1) })).rejects.toThrow(/given more than once/);
    // The same name, at another time, is another session.
    const later = made("p1", TRUTHFUL);
    later.manifest.startedAt = "2026-01-02T00:00:00Z";
    expect((await evaluateRuns(truth, [p1, later])).groups[0]).toMatchObject({ enoughToCompare: true });
  });

  it("need two complete ones to be compared, three to qualify", async () => {
    const groupOf = async (...runs: Run[]) => (await evaluateRuns(truth, runs)).groups[0]!;
    expect(await groupOf(made("p1", TRUTHFUL))).toMatchObject({ agreement: null, enoughToCompare: false, enoughToQualify: false });
    expect(await groupOf(made("p1", TRUTHFUL), made("p2", TRUTHFUL))).toMatchObject({ enoughToCompare: true, enoughToQualify: false });
    const cut = await groupOf(made("p1", TRUTHFUL), made("p2", TRUTHFUL), made("p3", lost, { complete: false }));
    expect(cut).toMatchObject({ incomplete: ["p3"], enoughToQualify: false, agreement: { unanimousCriteria: { value: 1 } } });
  });

  it("on other evidence or under another configuration are not comparable, and no variation is claimed", async () => {
    const edits: [string, string, (c: RunConfig) => void][] = [
      ["evidence.units.a", "evidence", (c) => Object.assign(c.evidence.units, { a: "changed" })],
      ["engine.sha256", "configuration", (c) => Object.assign(c.engine, { sha256: "other" })],
      ["prompts.a.adjudicate-01", "configuration", (c) => Object.assign(c.prompts.a!, { "adjudicate-01": "other" })],
      ["parameters.temperature", "configuration", (c) => Object.assign(c.parameters, { temperature: "0" })],
      ["harness.reportedModels.0", "configuration", (c) => Object.assign(c.harness, { reportedModels: ["m-2"] })],
    ];
    for (const [field, kind, config] of edits) {
      const report = await evaluateRuns(truth, [made("p1", TRUTHFUL), made("p2", lost, { config })], { reference: made("old", TRUTHFUL) });
      expect(
        report.groups.map((g) => g.agreement),
        field,
      ).toEqual([null, null]);
      expect(report.notComparable, field).toEqual([{ a: "p1", b: "p2", differences: [{ field, kind }] }]);
      expect(report.sinceReference, field).toEqual([
        expect.objectContaining({ pass: "p1", comparable: true }),
        { reference: "old", pass: "p2", comparable: false, differences: [{ field, kind }], incomplete: [] },
      ]);
      // Each is still held to the truth, on its own.
      expect(report.passes.map((p) => p.status)).toEqual(["measured", "measured"]);
    }
  }, 120_000);

  it("on a corpus this truth is not about get no figure at all", async () => {
    const report = await evaluateRuns(truth, [made("p1", TRUTHFUL, { config: (c) => Object.assign(c.evidence, { corpus: "0".repeat(64) }) })]);
    expect(report.passes[0]).toMatchObject({ status: "not-comparable", reason: expect.stringContaining("000000000000") });
    expect(report.passes[0]).not.toHaveProperty("stages");
    expect(render(report)).toContain("**Not comparable to the truth:**");
  });

  it("tell what moved since a comparable reference run", async () => {
    const { sinceReference } = await evaluateRuns(truth, [made("now", lost)], { reference: made("old", TRUTHFUL) });
    expect(sinceReference![0]).toMatchObject({
      comparable: true,
      corrected: { n: 0, value: null },
      introduced: { byKind: { missed: expect.any(Number), "unjustified-c": expect.any(Number) } },
    });
  });
});

describe("what was collected", () => {
  it("is counted on every unit: the captures that are whole, the artefacts, what is missing, axe and what was not measured", async () => {
    const output = damaged((o) => {
      o.a!.collection = {
        entries: [
          { page: "p", status: "complete", expected: ["dom.html", "axe.json"], present: ["dom.html", "axe.json"], reasons: [] },
          { page: "q", status: "partial", expected: ["dom.html", "axe.json"], present: ["dom.html"], reasons: [{ code: "missing", artefact: "axe.json" }] },
        ],
      };
      o.a!.coverage = { p: { axe: true }, q: { axe: false, unmeasured: ["contrast"], unexplored: ["menu"] } };
      o.b!.coverage = { r: { axe: true, unmeasured: ["contrast"] } };
    });
    const report = await evaluateRuns(truth, [made("p", output)]);
    expect(measured(report.passes[0]).evidence).toEqual({
      collected: ratio(1, 2),
      artefacts: ratio(3, 4),
      reasons: { "missing axe.json": 1 },
      axeRan: ratio(2, 3),
      notMeasured: { contrast: 2, menu: 1 },
    });
    expect(render(report)).toContain("- axe ran on 2/3 (66.7 %) of the captures · not measured: contrast 2, menu 1");
  });
});

describe("the second reading", () => {
  /** The record the engine keeps, over two criteria: one confirmed or revised, one as asked. */
  const reading = (outcome: SecondReadingEntry["outcome"]): SecondReading => {
    const first = { status: "C" as const, findings: [] };
    const missed = outcome === "not-judged" ? 1 : 0;
    return {
      v: 1,
      standard: "rgaa",
      manifest: `sha256:${"a".repeat(32)}`,
      date: "2026-01-01",
      status: missed ? "partial" : "complete",
      places: ["p"],
      criteria: { expected: 2, standard: 106, confirmed: 0, revised: 1, undecided: outcome === "undecided" ? 1 : 0, notJudged: missed },
      cells: { expected: 4, judged: 4 - 2 * missed },
      findings: { expected: 0, judged: 0, confirmed: 0, revised: 0, undecided: 0, added: 1 },
      entries: [
        { criterion: "4.8", first, outcome: "revised", decisions: [], result: "NC", added: ["f"] },
        { criterion: "8.7", first, outcome, decisions: [], result: "C", ...(missed ? { issues: ["no decision"] } : { kept: "engine" as const }) },
      ],
    };
  };
  const decided = (r: SecondReading): JudgeDecisions => ({
    kind: "ultra11y-judge-decisions",
    schemaVersion: 1,
    status: "present",
    reading: r,
    trial: {
      status: "present",
      expected: 2,
      judged: 1,
      claims: [
        { id: "x", criterion: "8.7", outcome: "upheld", note: "" },
        { id: "y", criterion: "8.7", outcome: "not-judged", note: "" },
      ],
    },
  });
  const judgeOf = async (run: Run) => measured((await evaluateRuns(truth, [run])).passes[0]);

  it("is measured apart from the trial: what each corrected, and what it broke", async () => {
    const first = damaged((o) => {
      o.b!.grid["4.8"]!.status = "C";
    });
    const broken = damaged((o) => {
      o.b!.grid["8.7"]!.status = "manual";
    });
    const pass = await judgeOf(made("p", first, { second: TRUTHFUL, final: broken, judge: decided(reading("undecided")) }));
    expect(pass.secondReadingEffect).toMatchObject({ corrected: { n: 1, d: 1, byKind: { "unjustified-c": 1 } }, introduced: { n: 0, value: null }, kept: 0 });
    expect(pass.trialEffect).toMatchObject({ corrected: { n: 0, value: null }, introduced: { n: 1, byKind: { "left-open": 1 } } });
    const n = Object.keys(units).length;
    expect(pass.judge).toMatchObject({
      status: "complete",
      absent: [],
      criteria: ratio(2 * n, 2 * n),
      ofTheStandard: ratio(2 * n, 106 * n),
      outcomes: { confirmed: 0, revised: n, undecided: n, "not-judged": 0 },
      findingsAdded: n,
      trial: { judged: ratio(n, 2 * n), outcomes: { upheld: n, "not-judged": n } },
    });
    expect((pass.judge as PresentReading).kept[0]).toEqual({ unit: "a", criterion: "8.7", by: "engine" });
  });

  it("that skipped an entry or a unit says so, and is never read as complete", async () => {
    const run = made("p", TRUTHFUL, { judge: decided(reading("undecided")) });
    run.units.b!.judge = decided(reading("not-judged"));
    const skipped = await judgeOf(run);
    expect((await evaluateRuns(truth, [run])).groups[0]).toMatchObject({ incomplete: [], partialReadings: ["p"] });
    expect(skipped.judge).toMatchObject({ status: "partial", notJudged: [{ unit: "b", criterion: "8.7", issues: ["no decision"] }] });
    expect(render(await evaluateRuns(truth, [run]))).toMatch(/Second reading, PARTIAL: 11\/12 [\s\S]*\n- Not judged: b 8\.7\n/);
    delete run.units.a!.judge;
    run.units.b!.judge = decided(reading("undecided"));
    expect((await judgeOf(run)).judge).toMatchObject({ status: "partial", absent: [{ unit: "a", reason: "no judge.json" }], notJudged: [] });
  });

  it("can be absent: the first draft is measured, and no later grid is made up", async () => {
    const report = await evaluateRuns(truth, [made("p", TRUTHFUL)]);
    const pass = measured(report.passes[0]);
    for (const stage of ["second-reading", "final"] as const) expect(pass.stages[stage]).toEqual({ status: "absent", units: Object.keys(units) });
    expect(pass.judge.status).toBe("absent");
    expect([pass.secondReadingEffect, pass.trialEffect]).toEqual([null, null]);
    expect(render(report)).toMatch(/Second reading: absent/);
  });
});

// ---- the judge and the truth ---------------------------------------------------------------

describe("the judge", () => {
  it("is given nothing that holds an expected answer, for any unit", () => {
    for (const captures of Object.values(units)) {
      const root = tmp();
      prepare(captures, root);
      expect(leaks(ref, root, { env: judgeEnv({ ...process.env, INIT_CWD: REPO, TRUTH: REFERENCE_DIR, PATH: `${REPO}/node_modules/.bin:/usr/bin` }) })).toEqual(
        [],
      );
    }
  });

  it("would be refused one: a truth file, its text, its place, a checkout, a tell-tale name", () => {
    const root = tmp();
    prepare(units.cases!, root);
    const planted = (file: string, text: string | Buffer) => {
      const at = join(root, file);
      writeFileSync(at, text);
      const found = leaks(ref, root);
      rmSync(at);
      return found;
    };
    expect(planted("notes.json", readFileSync(join(REFERENCE_DIR, "truth", "traps.json")))).toContain("notes.json is a file of the truth");
    expect(planted("a.txt", `see ${catalogue.traps[0]!.forbids[0]!.why}`)).toEqual([expect.stringContaining("a.txt holds a reason of the truth")]);
    expect(planted("b.txt", "tests/fixtures/rgaa-golden")).toEqual(["b.txt names rgaa-golden"]);
    expect(planted("traps.json", "{}")).toEqual(["traps.json names traps.json"]);
    expect(leaks(ref, root, { command: ["judge", "--add-dir", REPO] })).toContain(`the command names ${REPO}`);
    expect(leaks(ref, root, { env: { HERE: REPO } })).toContain(`the environment names ${REPO}`);
    expect(leaks(ref, root)).toEqual([]);
    const inside = join(REPO, "node_modules", ".judgment-test");
    mkdirSync(inside, { recursive: true });
    expect(leaks(ref, inside)).toContain("the working directory is inside a checkout");
    rmSync(inside, { recursive: true });
  });

  it("gets captures whose own seal still holds once a page is renamed", () => {
    const root = tmp();
    prepare(units["town-2"]!, root);
    const dir = join(root, ".ultra11y", "pages", "town-2-html");
    const manifest = readFileSync(join(dir, "manifest.json"), "utf8");
    reseal(dir);
    expect(readFileSync(join(dir, "manifest.json"), "utf8")).toBe(manifest);
    expect(runAudit({ inputs: [dir] }).scope.files).toBe(1);
  });
});

// ---- the run itself, on frozen answers -----------------------------------------------------

describe("a run on frozen answers", () => {
  const { unit } = frozen.metadata;
  let plans: Record<string, Plan>;
  let out: string;
  const play = (name: string, judge: Judge) => {
    const dir = join(out, name);
    const harness = { name: "replay", version: "1", command: [], model: frozen.metadata.model, reportedModels: ["frozen"] };
    const manifest = runPass({ out: dir, name, plans, judge, harness });
    return { dir, manifest, run: loadRun(dir) };
  };
  const answers = (change: (a: FrozenAnswers["answers"]) => void = () => {}) => {
    const copy = structuredClone(frozen.answers);
    change(copy);
    return replayJudge({ answers: copy });
  };
  let first: ReturnType<typeof play>;
  let figures: MeasuredPass;
  let report: Evaluation;
  beforeAll(async () => {
    out = tmp();
    plans = planRun({ units: [unit] });
    first = play("first", answers());
    report = await evaluateRuns(truth, [first.run]);
    figures = measured(report.passes[0]);
  });

  it("goes through the steps of the skill, and keeps each stage apart", () => {
    expect(first.manifest.complete).toBe(true);
    expect(first.manifest.batches.map((b) => b.order)).toEqual(first.manifest.batches.map((_, i) => i + 1));
    expect([...new Set(first.manifest.batches.map((b) => b.phase))]).toEqual(PHASES.filter((p) => frozen.answers[p].length));
    for (const f of [...STAGES, "judge", "decisions"]) expect(existsSync(join(first.dir, "units", unit, `${f}.json`)), f).toBe(true);
    for (const stage of STAGES) expect(figures.stages[stage].status, stage).toBe("present");
    expect(readdirSync(join(first.dir, "raw", unit))).toHaveLength(first.manifest.batches.length);
    // The gates of the engine had their say, and what they refused is on record.
    expect(figures.refused.criteria).toEqual(ratio(first.run.units[unit]!.decisions!.fold!.rejectedCriteria.length, frozen.answers.adjudicate.length));
    expect(figures.refused.list[0]!.issues.length).toBeGreaterThan(0);
    expect(figures.unanswered).toEqual([]);
  });

  it("hands the whole first draft to the judge, and keeps the engine's own record of it", () => {
    const reading = figures.judge as PresentReading;
    expect(reading.manifests[unit]).toMatch(/^sha256:/);
    expect(reading.criteria.d).toBe(106);
    expect(reading.criteria.n).toBe(106 - reading.notJudged.length);
    expect(Object.values(reading.outcomes).reduce((n, x) => n + x, 0)).toBe(106);
    expect(first.run.units[unit]!.judge!.reading!.judge).toMatchObject({ session: "first", model: frozen.metadata.model });
    // What was carried out stays apart from what is right.
    const { testsExecuted } = (figures.stages.engine as Measure).coverage;
    expect(testsExecuted.d).toBe(258 * units[unit]!.length);
    expect(testsExecuted.n).toBeLessThan(testsExecuted.d);
  });

  it("is identified: evidence, engine, standard, prompts, harness, model and parameters", () => {
    const { config } = first.manifest;
    for (const sha of [
      config.evidence.corpus,
      config.evidence.units[unit],
      config.engine.sha256,
      config.standard.sha256,
      config.skill.sha256,
      config.runner.sha256,
      ...Object.values(config.prompts[unit]!),
    ])
      expect(sha).toMatch(/^[0-9a-f]{64}$/);
    expect(config.evidence.corpus).toBe(truth.identity.corpus);
    expect(config.parameters).toEqual({ temperature: NOT_EXPOSED, seed: NOT_EXPOSED, budget: NOT_EXPOSED, effort: NOT_EXPOSED });
    expect(first.manifest.costUsd).toBe(NOT_EXPOSED);
    const kept = readFileSync(join(first.dir, "run.json"), "utf8");
    for (const place of [homedir(), REPO, tmpdir()]) expect(kept).not.toContain(place);
  });

  it("gives the same figures twice, on the same evidence and the same answers", async () => {
    const again = play("again", answers());
    expect(differences(first.manifest.config, again.manifest.config)).toEqual([]);
    const { groups } = await evaluateRuns(truth, [first.run, again.run]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.defects!.foundBySome).toEqual([]);
  });

  it("reads the grid the engine publishes, on each page", () => {
    const audit = runAudit({ inputs: units[unit]!.map((c) => c.from) });
    audit.scope.pages = pageScopesFrom(units[unit]!.map((c) => readSnapshot(c.from)!));
    attributePages(audit, audit.scope.pages);
    for (const page of derivePages(audit, audit.scope.pages)) {
      const { scope } = units[unit]!.find((c) => c.page === page.id)!;
      const want = finalVerdicts(pageView(audit, page), "rgaa", page.id);
      const got = first.run.units[unit]!.engine!.scopes[scope]!;
      expect(Object.fromEntries(Object.entries(got).map(([id, o]) => [id, o.status]))).toEqual(
        Object.fromEntries(want.map((v) => [v.id, v.status === "C" && v.inapplicable ? "NA" : v.status])),
      );
      for (const v of want.filter((x) => x.status === "NC")) expect(got[v.id]!.findings, `${scope} ${v.id}`).toHaveLength(v.occurrences.length);
    }
    // The machine grid tells « not applicable » from « conforming », as the printed one does.
    const rows = pagesForStandard(audit, derivePages(audit, audit.scope.pages), "rgaa", "en").flatMap((p) => p.criteria);
    expect(rows.some((r) => r.status === "C" && r.inapplicable)).toBe(true);
  });

  it("leaves open exactly these failures, stage by stage, in the catalogue or not", () => {
    const open = (stage: (typeof STAGES)[number]) =>
      (figures.stages[stage] as Measure).rows.filter((r) => r.expected === "NC" && r.observed === "manual").map((r) => `${r.unit} ${r.criterion}`);
    expect(Object.fromEntries(STAGES.map((s) => [s, open(s)]))).toEqual({
      engine: ["7.1", "9.1", "8.6", "8.9", "12.11"].map((id) => `cases/page-2 ${id}`),
      // These answers found neither. One more here is a failure turned into « to assess ».
      "first-draft": ["cases/page-2 7.1", "cases/page-2 9.1"],
      "second-reading": ["cases/page-2 7.1", "cases/page-2 9.1"],
      final: ["cases/page-2 7.1", "cases/page-2 9.1"],
    });
  });

  it("gives each criterion of a page what was found, what was cited, why, and the tickets", () => {
    const { rows } = figures.stages.final as Measure;
    expect(new Set(rows.map((r) => r.unit))).toEqual(new Set(truth.scopes.cases));
    const row = rows.find((r) => r.unit === "cases/page-2" && r.criterion === "12.11")!;
    expect(row).toMatchObject({ expected: "NC", observed: "NC", outcome: "found" });
    expect(row.findings[0]).toMatchObject({ scope: "cases/page-2", line: expect.any(Number), message: expect.stringMatching(/\S/) });
    expect(row.evidence).toContainEqual(expect.objectContaining({ file: expect.stringContaining("dom.html"), line: expect.any(Number) }));
    expect(row.reasons.map((r) => r.by)).toEqual(expect.arrayContaining(["first-draft", "second-reading"]));
    expect(row.tickets).toEqual(expect.arrayContaining([expect.stringMatching(/^#\d+$/)]));
    // A stage holds nothing that was said after it.
    const said = (stage: (typeof STAGES)[number]) => new Set((figures.stages[stage] as Measure).rows.flatMap((r) => r.reasons.map((x) => x.by)));
    expect([...said("engine")].filter((x) => x !== "engine")).toEqual([]);
    expect(said("first-draft").has("second-reading")).toBe(false);
    expect(render({ ...report, passes: [figures] })).toMatch(/\| findings \| evidence cited \| reason given \| tickets \|/);
  });

  it("gives each page the decision, the reason and the evidence that are its own", () => {
    type Ruled = { verdict: string; justification: string; citations?: { file: string; line: number }[] };
    const { verdict, justification, pages } = frozen.answers.adjudicate.find((v) => v.criteriaId === "8.6")! as unknown as Ruled & {
      pages: Record<string, Ruled>;
    };
    const row = (stage: (typeof STAGES)[number], page: string) =>
      (figures.stages[stage] as Measure).rows.find((r) => r.unit === `cases/page-${page}` && r.criterion === "8.6")!;
    for (const page of ["1", "2", "3"]) {
      const own = pages[`cases-page-${page}-html`]!;
      const draft = row("first-draft", page);
      expect(draft.reasons, page).toEqual([
        { by: "first-draft", verdict: own.verdict, text: own.justification },
        { by: "first-draft", of: "unit", verdict, text: justification },
      ]);
      expect(draft.evidence, page).toEqual((own.citations ?? []).map((c) => ({ by: "first-draft", ...c })));
    }
    expect(row("first-draft", "1")).toMatchObject({ observed: "C", evidence: [{ file: ".ultra11y/pages/cases-page-1-html/dom.html", line: 5 }] });
    // No row is given what was cited on another page, whoever cited it.
    for (const stage of ["first-draft", "second-reading", "final"] as const)
      for (const r of (figures.stages[stage] as Measure).rows) {
        const page = units[unit]!.find((c) => c.scope === r.unit)!.page;
        for (const e of r.evidence) if (e.file?.includes(".ultra11y/pages/")) expect(e.file, `${stage} ${r.unit} ${r.criterion}`).toContain(`/${page}/`);
      }
  });

  it("gives a page what the second reading decided on one of its places, with its reason and its evidence", async () => {
    const { judge, decisions, "first-draft": stage } = first.run.units[unit]!;
    expect(judge!.places).toMatchObject({ "cases-page-2-html:initial": "cases-page-2-html" });
    const named = async (place: string, places = judge!.places) => {
      const said = structuredClone(judge!);
      const [ruled] = said.reading!.entries.find((e) => e.criterion === "8.6")!.decisions!;
      const file = ".ultra11y/pages/cases-page-2-html/dom.html";
      const own = {
        ...ruled!,
        cells: [`rgaa:8.6.1@${place}`],
        reason: "Read on the second page.",
        evidence: [{ file, line: 5, selector: "title", snippet: "<title>" }],
      };
      said.reading!.entries.find((e) => e.criterion === "8.6")!.decisions = [own];
      said.places = places;
      const { rows } = await measure(truth, { [unit]: stage! }, { [unit]: { judge: said, decisions: { ...decisions!, judge: [] } } });
      const read = (page: string) => {
        const row = rows.find((r) => r.unit === `cases/page-${page}` && r.criterion === "8.6")!;
        return [row.reasons, row.evidence].map((list) => (list as { by: string }[]).filter((x) => x.by === "second-reading"));
      };
      expect(read("1"), place).toEqual([[], []]);
      return read("2");
    };
    const kept = [[expect.objectContaining({ text: "Read on the second page." })], [expect.objectContaining({ line: 5 })]];
    expect(await named("cases-page-2-html:initial")).toEqual(kept);
    expect(await named("menu", { menu: "cases-page-2-html" })).toEqual(kept);
    // A run kept from before has no list of places: the name of the place says its page.
    expect(await named("cases-page-2-html:initial", undefined)).toEqual(kept);
  });

  it("counts what was collected, and says it in the text as well", () => {
    // The reference keeps no screenshot: no capture is complete, and that is said.
    expect(figures.evidence).toEqual({
      collected: ratio(0, 3),
      artefacts: ratio(57, 57),
      reasons: { "not-collected screen.png": 3 },
      axeRan: ratio(3, 3),
      notMeasured: { "control-label-missing": 1, "rendered-nontext-contrast": 2 },
    });
    expect(render({ ...report, passes: [figures] })).toContain(
      "- axe ran on 3/3 (100.0 %) of the captures · not measured: control-label-missing 1, rendered-nontext-contrast 2",
    );
  });

  it("reads a state apart from its page: a defect of the open dialog is not one of the page before it", async () => {
    const nothing: Judge = () => ({ stdout: '{"verdicts":[]}' });
    runPass({
      out: join(out, "states"),
      name: "states",
      plans: planRun({ units: ["b"] }),
      judge: nothing,
      harness: first.manifest.config.harness,
      secondReading: false,
    });
    const run = loadRun(join(out, "states"));
    const { scopes } = run.units.b!.engine!;
    expect([scopes["b/accueil"]!["11.1"]!.status, scopes["b/accueil-recherche"]!["11.1"]!.status]).toEqual(["manual", "NC"]);
    const { cases } = measured((await evaluateRuns(truth, [run])).passes[0]).stages.engine as Measure;
    expect(cases.filter((c) => c.detail === "NC without an occurrence")).toEqual([]);
  });

  // ---- wrong on purpose, by a mechanical change of the frozen answers ----

  /** The frozen conformities the gates accepted on the first draft. */
  const accepted = () => {
    const { decisions } = first.run.units[unit]!;
    return decisions!.adjudicate.filter((v) => v.verdict === "C" && !decisions!.fold!.rejectedCriteria.includes(v.criteriaId!));
  };

  it("loses a conformity whose citations are dropped: the gate refuses it, and the case stays open", () => {
    const [target] = accepted();
    const id = target!.criteriaId!;
    const dropped = play(
      "no-citation",
      answers((a) => Object.assign(a.adjudicate.find((v) => v.criteriaId === id)!, { citations: [] })),
    );
    expect(dropped.run.units[unit]!.decisions!.fold!.rejectedCriteria).toContain(id);
    expect(dropped.run.units[unit]!["first-draft"]!.grid[id]!.status).toBe("manual");
  });

  it("shows every defect turned into « to assess », and counts none of them as found", async () => {
    const flipped = play(
      "flipped",
      answers((a) => {
        for (const v of a.adjudicate) if (v.verdict === "NC") Object.assign(v, { verdict: "manual", reason: "undecidable", findings: [], pages: undefined });
      }),
    );
    const pass = measured((await evaluateRuns(truth, [flipped.run])).passes[0]);
    const found = (p: MeasuredPass, s: "engine" | "first-draft") => (p.stages[s] as Measure).occurrences.recall.n;
    expect(found(pass, "first-draft")).toBe(found(pass, "engine"));
    expect(found(figures, "first-draft")).toBeGreaterThan(found(figures, "engine"));
  });

  it("tells a defect filed under another criterion from a missed one", async () => {
    const [from, to] = ["8.9", "10.1"]; // the criterion the trap catalogue forbids for it
    const moved = play(
      "misfiled",
      answers((a) => {
        const right = a.adjudicate.find((v) => v.criteriaId === from)!;
        const wrong = a.adjudicate.find((v) => v.criteriaId === to)!;
        Object.assign(wrong, JSON.parse(JSON.stringify(right).replaceAll(`${from}.1`, `${to}.1`)), { criteriaId: to });
        Object.assign(right, { verdict: "manual", reason: "undecidable", findings: [], pages: undefined });
      }),
    );
    const outcome = (p: MeasuredPass) => (p.stages["first-draft"] as Measure).cases.find((c) => c.case === "8.9-empty-paragraph-as-spacer")!.outcome;
    expect(outcome(figures)).toBe("defect-found");
    const pass = measured((await evaluateRuns(truth, [moved.run])).passes[0]);
    expect(outcome(pass)).toBe("wrong-attribution");
    expect((pass.stages["first-draft"] as Measure).occurrences.misclassified.n).toBe(1);
  });

  it("ignores an answer about an item of another batch, and a second answer", () => {
    const moved = play("moved", ((call) => {
      const r = answers()(call);
      if (call.batch.id !== "adjudicate-01") return r;
      const { verdicts } = JSON.parse(r.stdout) as { verdicts: Verdict[] };
      return { stdout: JSON.stringify({ verdicts: [...verdicts, { criteriaId: "13.1", verdict: "NA", justification: "Not mine." }, verdicts[0]] }) };
    }) as Judge);
    const ignored = moved.run.units[unit]!.decisions!.adjudicate.filter((d) => d.ignored);
    expect(ignored.map((d) => d.ignored)).toEqual(["not an item of this batch", "answered twice"]);
  });

  it("keeps a second reading that skips an entry partial, and leaves that entry as it was", async () => {
    const [entry] = first.run.units[unit]!.judge!.reading!.entries.filter((e) => e.outcome !== "not-judged");
    const id = `rgaa:${entry!.criterion}`;
    const skipped = play(
      "skipped",
      answers((a) => void (a.judge = [...a.judge.filter((e) => e.id !== id), { id: "rgaa:99.9", decisions: [] }])),
    );
    const reading = measured((await evaluateRuns(truth, [skipped.run])).passes[0]).judge as PresentReading;
    expect([skipped.manifest.complete, reading.status]).toEqual([false, "partial"]);
    expect(reading.notJudged.map((e) => e.criterion)).toContain(entry!.criterion);
    const { grid } = skipped.run.units[unit]!["second-reading"]!;
    const draft = skipped.run.units[unit]!["first-draft"]!.grid;
    expect(grid[entry!.criterion]!.status).toBe(
      draft[entry!.criterion]!.decidedBy === "agent" && ["C", "NA"].includes(draft[entry!.criterion]!.status) ? "manual" : draft[entry!.criterion]!.status,
    );
  });

  it("calls a run with an unreadable answer incomplete, and never fills the gap", () => {
    const broken = play("broken", ((call) => (call.batch.id === "adjudicate-02" ? { stdout: "I could not finish." } : answers()(call))) as Judge);
    expect(broken.manifest.complete).toBe(false);
    const batch = broken.manifest.batches.find((b) => b.batch === "adjudicate-02")!;
    expect(batch.status).toBe("invalid-output");
    const draft = broken.run.units[unit]!["first-draft"]!.grid;
    const engine = broken.run.units[unit]!.engine!.grid;
    for (const id of batch.items) expect(draft[id]!.status, id).toBe(engine[id]!.status);
  });

  it("separates changed evidence from a changed judgement", async () => {
    const root = tmp();
    cpSync(REFERENCE_DIR, join(root, "rgaa-golden"), { recursive: true });
    const other = { ...ref, dir: join(root, "rgaa-golden") };
    const dom = join(unitsOf(other)[unit]![0]!.from, "dom.html");
    writeFileSync(dom, readFileSync(dom, "utf8").replace("</title>", " !</title>"));
    const harness = first.manifest.config.harness;
    runPass({ ref: other, out: join(out, "changed"), name: "changed", plans: planRun({ ref: other, units: [unit] }), judge: answers(), harness });
    const changed = loadRun(join(out, "changed"));
    expect(differences(first.manifest.config, changed.manifest.config)).toContainEqual({ field: `evidence.units.${unit}`, kind: "evidence" });
    const report = await evaluateRuns(truth, [first.run, changed]);
    expect(report.passes.map((p) => p.status)).toEqual(["measured", "not-comparable"]);
  });

  it("prints every figure with its fraction, and says that the truth awaits its human review", async () => {
    const text = render(await evaluateRuns(truth, [first.run]));
    expect(text).toContain("Pending human review");
    expect(text).toMatch(/\| occurrence recall \| \d+\/\d+ /);
    expect(text).toMatch(/rank no model or provider, and are no conformance rate/);
    for (const line of text.split("\n").filter((l) => l.includes(" %)"))) expect(line).toMatch(/\d+\/\d+ \(\d/);
  });
});

describe("the frozen answers", () => {
  it("say where they come from: an open-weights model, when, and on which prompts", () => {
    const { metadata } = frozen;
    expect(metadata.model).toBe("zai/glm-5.3-flash");
    expect(metadata.reportedModels).toEqual(["glm-5.3-flash"]);
    expect(metadata.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const sha of Object.values(metadata.prompts)) expect(sha).toMatch(/^[0-9a-f]{64}$/);
    const asked = Object.keys(metadata.prompts);
    expect(PHASES.filter((p) => asked.some((id) => id.startsWith(p)))).toEqual(PHASES);
    for (const id of Object.keys(metadata.unreadable)) expect(asked).toContain(id);
    const text = readFileSync(FROZEN_FILE, "utf8");
    expect(text).not.toMatch(/\/Users\/|\/home\/|\/private\/|session_id|claude\.ai/);
  });
});

// ---- what costs money, and what is recorded ------------------------------------------------

describe("the command line", () => {
  const call = (args: string[], env: Record<string, string> = {}) => {
    const lines: string[] = [];
    const code = main(args, { env, log: (s) => lines.push(s), error: (s) => lines.push(s) });
    return { code, text: lines.join("\n") };
  };
  // Leaves a trace if it is ever launched.
  const trap = (file: string) => {
    const script = join(tmp(), "judge.mjs");
    writeFileSync(
      script,
      `import { writeFileSync } from "node:fs"; if (!process.argv.includes("--version")) writeFileSync(${JSON.stringify(file)}, "called");\n`,
    );
    return `${process.execPath} ${script}`;
  };
  const base = (command: string) => ["--command", command, "--model", "m", "--units", "cases"];

  it("prints the cost and its basis, and calls nothing without --execute", () => {
    const called = join(tmp(), "called");
    const { code, text } = call([...base(trap(called)), "--price-input", "1", "--price-output", "2"]);
    expect(code).toBe(0);
    expect(text).toMatch(/estimated cost: \d+\.\d{2} USD/);
    expect(text).toMatch(/batch prompts, \d+ bytes, measured/);
    expect(text).toContain("Nothing was called");
    expect(existsSync(called)).toBe(false);
    expect(call(base("x")).text).toContain("estimated cost: unknown");
  });

  it("refuses to pay in CI, without a price, or without a place to write", () => {
    const called = join(tmp(), "called");
    const paid = [...base(trap(called)), "--execute", "--out", join(tmp(), "runs")];
    const prices = ["--price-input", "1", "--price-output", "1"];
    expect(call([...paid, ...prices], { CI: "true" })).toMatchObject({ code: 2, text: expect.stringContaining("never starts in CI") });
    expect(call(paid).code).toBe(2);
    expect(call([...base(trap(called)), "--execute", ...prices]).code).toBe(2);
    expect(call([...base("x"), "--param", "api_key=abc"]).code).toBe(2);
    expect(existsSync(called)).toBe(false);
  });

  it("is started by no workflow and no script of the package, and is not published", () => {
    const workflows = join(REPO, ".github", "workflows");
    for (const f of readdirSync(workflows)) expect(readFileSync(join(workflows, f), "utf8"), f).not.toContain("judgment-run");
    const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { files: string[]; scripts: Record<string, string> };
    expect(JSON.stringify(pkg.scripts)).not.toContain("judgment-run");
    expect(pkg.files).toContain("!scripts/judgment-*");
    expect(pkg.files.some((f) => f.startsWith("tests"))).toBe(false);
  });

  it("stops calling at the cap, and says what was not run", () => {
    let calls = 0;
    const judge: Judge = () => {
      calls++;
      return { stdout: JSON.stringify({ result: '{"verdicts":[]}', total_cost_usd: 1, modelUsage: { "m-1": {} } }) };
    };
    const out = join(tmp(), "capped");
    const run = runPass({
      out,
      name: "capped",
      plans: planRun({ units: ["cases"] }),
      judge,
      harness: { name: "h", version: "1", command: [], model: "m" },
      secondReading: false,
      maxCost: 2,
    });
    expect(calls).toBe(2);
    expect(run.complete).toBe(false);
    expect(run.batches.filter((b) => b.status === "not-run").length).toBe(run.batches.length - 2);
    expect(run.config.harness.reportedModels).toEqual(["m-1"]);
    expect(run.costUsd).toEqual({ reported: 2, calls: 2, of: 2 });
    expect(() => runPass({ out, name: "capped", plans: {}, judge, harness: run.config.harness })).toThrow(/never overwrites/);
  });

  it("records no secret, no session and no path of this machine", () => {
    const env = { PROVIDER_API_KEY: "value-of-the-key", HOME: homedir() };
    const root = tmp();
    const text = scrub(
      `{"session_id":"abc","a":"value-of-the-key","b":"${root}/run","c":"${homedir()}/x","d":"sk-abcdefghijklmnop","e":"Bearer abcdefghijklmnop"}`,
      root,
      env,
    );
    expect(text).toBe('{"session_id":"<removed>","a":"<secret>","b":"<work>/run","c":"~/x","d":"<secret>","e":"Bearer <secret>"}');
    expect(recordedCommand(["judge", "--api-key", "abc", "--model", "m", "--token=abc", "value-of-the-key"], env)).toEqual([
      "judge",
      "--api-key",
      "<secret>",
      "--model",
      "m",
      "--token=<secret>",
      "<secret>",
    ]);
  });

  it("drops a credential from the recorded command whichever way it is passed, and keeps the settings", () => {
    const secret = "EXAMPLE_ONLY_12345";
    const command = (text: string) => recordedCommand(text.split(" "), {}).join(" ");
    const names = ["auth", "cookie", "session", "credential", "api-key", "token", "secret", "password", "passphrase"];
    const forms = names.flatMap((n) => [`--${n} ${secret}`, `--${n}=${secret}`, `${n.toUpperCase().replace("-", "_")}=${secret}`, `--env=X_${n}=${secret}`]);
    for (const form of [
      ...forms,
      `https://user:${secret}@host.example/v1`,
      `--base-url=https://${secret}@host.example/v1`,
      `--url https://host.example/v1?model=m&access_token=${secret}&x=1`,
      `-H "Authorization: Bearer ${secret}" --model m`,
      `-H "X-Api-Key: ${secret}" --model m`,
      `--header=Authorization:${secret}`,
      `--auth "a ${secret}" --model m`,
      `--auth="a ${secret}" --model m`,
      `--header="Authorization: Bearer ${secret}" --model m`,
      `--config {"headers": {"Authorization": "Bearer ${secret}"}}`,
      `--settings={"env":{"API_KEY":"${secret}"}}`,
      // Every way to space and to quote a header, and one whose value has several parts.
      ...[
        "Authorization:Bearer ",
        "Authorization: Bearer ",
        "Authorization:",
        "X-Api-Key:",
        "Cookie: a=b; sid=",
        "Cookie:a=b; c=d; sid=",
        "Authorization: Digest user=u, response=",
      ].flatMap((h) => ['"', "'", ""].flatMap((q) => [`-H ${q}${h}${secret}${q} --model m`, `--header=${q}${h}${secret}${q} --model m`])),
      ...["--cookie ", "--cookie="].flatMap((o) => ['"', "'", ""].map((q) => `${o}${q}a=b; sid=${secret}${q} --model m`)),
      `--config {"Authorization":"Bearer ${secret}"} --model m`,
      `--config '{"headers": {"Authorization": "Bearer ${secret}"}}' --model m`,
      `--config "{\\"Authorization\\": \\"Bearer ${secret}\\"}" --model m`,
      `-H "X-Trace:1" -H "X-Api-Key:${secret}" --model m`,
      `--note don't --api-key ${secret} --model m`,
    ]) {
      const kept = command(`judge ${form} -p`);
      expect(kept, form).not.toContain(secret);
      expect(kept, form).toContain("<secret>");
      expect(kept, form).toMatch(/^judge .*-p$/);
      if (form.endsWith("--model m")) expect(kept, form).toMatch(/ --model m -p$/);
      // The release check has its own rule, which agrees.
      expect(residualCredentials(`judge ${form} -p`), form).not.toEqual([]);
      expect(residualCredentials(kept), form).toEqual([]);
      // Recorded once, read again, it is the same.
      expect(command(kept), form).toBe(kept);
    }
    for (const settings of [
      "judge -p --output-format json --restricted --strict-mcp-config --setting-sources project --no-session-persistence --model m",
      "judge --no-session-persistence run --max-tokens 4096 --max-output-tokens=8192 --effort high --temperature=0.2",
      "judge --base-url https://auth.example.org/v1?version=2",
    ])
      expect(command(settings)).toBe(settings);
    expect(command("judge --session --model m")).toBe("judge --session --model m");
  });

  it("reads an answer in an envelope, in a fence or bare, and takes nothing else for one", () => {
    const answer = '{"verdicts":[{"criteriaId":"1.1","verdict":"manual"}]}';
    const envelope = (result: string) =>
      JSON.stringify({
        result,
        total_cost_usd: 0.5,
        modelUsage: { "m-1": { costBasis: "unknown" } },
        usage: { input_tokens: 1, cache_read_input_tokens: 2, output_tokens: 3 },
      });
    for (const text of [answer, `Here:\n\`\`\`json\n${answer}\n\`\`\`\nDone.`, `Here: ${answer}`, `The probe gave {} and {trap: []}. ${answer}`]) {
      expect(readAnswer(text)).toMatchObject({ answers: [{ criteriaId: "1.1" }], models: [], costUsd: NOT_EXPOSED });
      expect(readAnswer(envelope(text))).toMatchObject({
        answers: [{ criteriaId: "1.1" }],
        models: ["m-1"],
        costUsd: 0.5,
        costBasis: "unknown",
        usage: { input: 3, output: 3 },
      });
    }
    expect(readAnswer('{"entries":[{"id":"rgaa:1.1","decisions":[]}]}').answers).toEqual([{ id: "rgaa:1.1", decisions: [] }]);
    expect(readAnswer("no").answers).toBeUndefined();
    expect(readAnswer('{"answer":1}').answers).toBeUndefined();
  });
});

describe("a paid run, on a harness that calls no model (tests/fixtures/judgment-harness)", () => {
  interface Call {
    batch?: string;
    cwd: string;
    env: string[];
    bytes: number;
    started?: number;
  }
  /** `--execute`, for real: a program of its own on the PATH, its prompt on its standard input. */
  const paid = (harness: string, args: string[], { env = {}, out = join(tmp(), "runs") }: { env?: Record<string, string>; out?: string } = {}) => {
    const bin = tmp();
    cpSync(join(import.meta.dirname, "fixtures", "judgment-harness", "harness.mjs"), join(bin, "fake-harness"));
    chmodSync(join(bin, "fake-harness"), 0o755);
    cpSync(FROZEN_FILE, join(bin, "answers.json"));
    const log = join(bin, "calls");
    const lines: string[] = [];
    const io = (s: string) => void lines.push(s);
    const code = main(
      [
        "--command",
        `fake-harness ${harness}`.trim(),
        "--model",
        "m",
        "--units",
        "cases",
        "--price-input",
        "0",
        "--price-output",
        "0",
        ...args,
        "--out",
        out,
        "--execute",
      ],
      {
        env: {
          PATH: `${bin}:${process.env.PATH}`,
          HOME: homedir(),
          HARNESS_ANSWERS: join(bin, "answers.json"),
          HARNESS_LOG: log,
          PROVIDER_API_KEY: "value-of-the-key",
          ...env,
        },
        log: io,
        error: io,
      },
    );
    const calls = existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l) as Call)
      : [];
    return { code, text: lines.join("\n"), out, calls };
  };

  it("hands a prompt larger than any pipe whole, to a program that only starts to read it later", () => {
    const prompt = "é".repeat(1_500_000);
    const script = 'setTimeout(() => console.log(require("fs").fstatSync(0).isFile(), require("fs").readFileSync(0).length), 300)';
    const answer = harnessJudge({ command: [process.execPath, "-e", script], timeoutMs: 30_000 })({ prompt, root: tmpdir(), env: process.env });
    expect(answer).toEqual({ stdout: `true ${Buffer.byteLength(prompt)}\n` });
  });

  it("starts it for every batch of three passes, records what it says of itself, and no secret", async () => {
    const { code, text, out, calls } = paid("--model m --cost 0 --api-key value-of-the-key", ["--provider", "nobody"]);
    expect(text).toContain("estimated cost: 0.00 USD");
    expect(code).toBe(0);
    const runs = ["pass-1", "pass-2", "pass-3"].map((name) => loadRun(join(out, name)));
    for (const { manifest } of runs) {
      expect(manifest.complete).toBe(true);
      expect(manifest.costUsd).toEqual({ reported: 0, calls: manifest.batches.length, of: manifest.batches.length });
      expect(manifest.config.harness).toEqual({
        name: "fake-harness",
        version: "fake-harness 1.0",
        command: ["fake-harness", "--model", "m", "--cost", "0", "--api-key", "<secret>"],
        model: "m",
        provider: "nobody",
        format: "json envelope",
        reportedModels: ["m"],
      });
    }
    // Each call got its whole prompt, in a directory outside of any checkout.
    const asked = runs.flatMap((r) => r.manifest.batches);
    expect(calls.map((c) => [c.batch, c.bytes])).toEqual(asked.map((b) => [b.batch, b.promptBytes]));
    expect(new Set(calls.map((c) => c.cwd)).size).toBe(3);
    for (const { cwd } of calls) expect(cwd).not.toContain(realpathSync(REPO));
    expect(calls[0]!.env).toContain("PROVIDER_API_KEY");
    for (const f of readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()))
      expect(readFileSync(join(f.parentPath, f.name), "utf8"), f.name).not.toMatch(/value-of-the-key|0f0f0f0f-session/);
    // The same answers as without a process: the evaluator reads three passes of one configuration.
    const report = await evaluateRuns(truth, runs);
    expect(report.groups).toEqual([expect.objectContaining({ passes: ["pass-1", "pass-2", "pass-3"], enoughToQualify: true })]);

    const refused = paid("", [], { env: { CI: "true" } });
    expect(refused).toMatchObject({ code: 2, calls: [], text: expect.stringContaining("never starts in CI") });
  }, 240_000);

  it("calls a pass incomplete when the harness fails, hangs or answers half a document, and says which and why", () => {
    const { code, text, out, calls } = paid("--fault adjudicate-01=exit --fault adjudicate-02=truncated --fault adjudicate-03=hang", [
      "--passes",
      "1",
      "--timeout",
      "0.1",
      "--first-draft-only",
    ]);
    expect(code).toBe(1);
    expect(text).toContain("pass-1: INCOMPLETE");
    const { batches, config, complete } = loadRun(join(out, "pass-1")).manifest;
    expect(complete).toBe(false);
    expect(batches.slice(0, 3)).toEqual([
      expect.objectContaining({ status: "failed", reason: "exit 3: quota exceeded for the key <secret>" }),
      expect.objectContaining({ status: "invalid-output" }),
      expect.objectContaining({ status: "failed", reason: "ETIMEDOUT" }),
    ]);
    expect(batches.slice(3).every((b) => b.status === "answered")).toBe(true);
    // It ignores a polite signal: it is killed at the time given, and what it had started with it.
    expect(batches[2]!.durationMs).toBeLessThan(30_000);
    expect(() => process.kill(calls.find((c) => c.started)!.started!, 0)).toThrow(/ESRCH/);
    expect(config.harness).toMatchObject({ provider: NOT_EXPOSED, reportedModels: [NOT_EXPOSED], format: "json envelope" });
  }, 120_000);

  it("gives up on a harness that answers nothing, and starts no other pass", () => {
    const { code, text, out } = paid("--fault every=deaf", []);
    expect(code).toBe(1);
    expect(text).toContain("pass-1: nothing was answered (exit 4: not signed in)");
    const { batches } = loadRun(join(out, "pass-1")).manifest;
    expect(batches.map((b) => b.status)).toEqual(batches.map((_, i) => (i < 3 ? "failed" : "not-run")));
    expect(batches[3]!.reason).toBe("3 calls in a row failed");
    expect(readdirSync(out)).toEqual(["pass-1"]);
  });

  it("holds the cap on what it reports, or on its tokens when it reports no cost", () => {
    const one = ["--passes", "1", "--first-draft-only"];
    expect(paid("--cost 1", [...one, "--max-cost", "2"]).calls).toHaveLength(2);
    // 10 tokens in, 5 out: 15 USD a call.
    const { calls, out } = paid("", [...one, "--price-input", "1000000", "--price-output", "1000000", "--max-cost", "30"]);
    expect(calls).toHaveLength(2);
    const { batches, costUsd } = loadRun(join(out, "pass-1")).manifest;
    expect(batches[2]).toMatchObject({ status: "not-run", reason: "the 30 USD cap is reached" });
    expect(costUsd).toBe(NOT_EXPOSED); // counted, and never reported for the harness
  }, 120_000);

  it("resumes nothing and overwrites nothing: it says so before the first call", () => {
    const out = join(tmp(), "runs");
    mkdirSync(join(out, "pass-2"), { recursive: true });
    expect(paid("", [], { out })).toMatchObject({ code: 2, calls: [], text: expect.stringContaining("nor resumes it") });
    expect(readdirSync(out)).toEqual(["pass-2"]);
  });
});

describe("the effect of a reading", () => {
  it("is empty between two equal measures", async () => {
    const m = await measure(truth, TRUTHFUL);
    expect(effect(m, m)).toMatchObject({ corrected: { n: 0, d: 0, value: null }, introduced: { n: 0 }, kept: 0 });
  });
});
