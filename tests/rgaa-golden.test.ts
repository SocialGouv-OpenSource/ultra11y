// THE GROUND TRUTH, CRITERION BY CRITERION (issue #65).
//
// Everything else in this suite pins a MECHANISM: which tier a test sits in, which rule fires
// on which seed, which subject a criterion harvests. Nothing pinned what an audit CONCLUDES on
// a page whose truth is known — and that is how five wrong « non applicable » (8.2, 10.11,
// 10.12, 12.8, 13.9) reached a signed report without any test going red.
//
// tests/fixtures/rgaa-golden/ holds two pages and, for each, the verdict expected for all 106
// RGAA 4.1.2 criteria, with the official test it rests on (no human review is on record yet):
//
//   non-conforme.html  a municipal workshop page carrying one or more real defects for every
//                      criterion that can fail on a single page, with a real image, a real
//                      video (speech + on-screen text) and a real audio file;
//   conforme.html      its twin with every defect fixed and the subjects kept, so a criterion
//                      that was NC there is C here, not quietly NA.
//
// The engine is held to that truth on everything it DECIDES, in the three shapes it reads a
// page: the source file; a bare capture (.ultra11y/pages snapshot, which records the doctype);
// and the capture a real browser made (rendered/, recorded by scripts/record-rgaa-golden.mjs,
// with computed styles, axe and the live probes — the rendered tier, audited offline). It may
// leave a criterion open (`manual`) — that is the adjudicator's work — but:
//   1. a criterion it decides must carry the expected verdict;
//   2. an expected NC is never C or NA;
//   3. it never says NA — not even a provisional one, which the adjudicator reads as a hint —
//      where the truth is C, NC or « undeterminable »;
//   4. a criterion it hands to the adjudicator, and that is not NA, arrives with something to
//      cite: an empty harvest leaves the adjudicator only NA or « undecidable » to choose from,
//      which is exactly how the five wrong NAs above were written.
//
// The same directory holds a mini-site in two variants, recorded state by state (#273). Its truth
// is finer: one assertion per occurrence, page and state (tests/reference-corpus.test.ts checks
// that truth itself). Here the engine is held to it, on the whole variant and on each state.
//
// The trap catalogue (#274, truth/traps.json) indexes the mistakes to forbid, with their
// counter-examples. The engine is held to it case by case, by the comparator that will read a
// first draft and a judged output too (tests/trap-catalogue.test.ts checks both). What the engine
// rightly leaves to the judge is listed apart (HANDED_OVER): it is neither a detection nor a gap.
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { loadTruth, measure } from "../scripts/judgment-eval.mjs";
import { assertions, type GoldenRow, loadReference } from "../scripts/reference-corpus.mjs";
import { evaluate, loadCatalogue, type Observation, observe, RIGHT, scopeDir, type TrapResult } from "../scripts/trap-catalogue.mjs";
import { runAudit } from "../src/audit.js";
import { type AdjudicationItem, applyAdjudication, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { buildCollection } from "../src/collection.js";
import { pageDoc } from "../src/html-report.js";
import { attributePages, derivePages, pageScopesFrom } from "../src/pages.js";
import { pruneRefuted } from "../src/refute.js";
import { packReportGroups } from "../src/report.js";
import { buildSecondReading } from "../src/second-reading.js";
import { derivePackResults, type PackCriterionResult } from "../src/standards/derive.js";
import { PAGES_DIR, readSnapshot, SNAPSHOT_VERSION, writeSnapshot } from "../src/snapshot.js";
import { loadPack } from "../src/standards/index.js";
import { buildTickets } from "../src/tickets/grain.js";
import { ALL_GRAINS } from "../src/tickets/types.js";
import type { AuditResult } from "../src/types.js";
import { withholdClosures } from "../src/verdict-support.js";
import { type ChainCheck, removeProjects, RULINGS } from "./chain-rulings.js";

const DIR = join(import.meta.dirname, "fixtures", "rgaa-golden");
type Verdict = GoldenRow["verdict"];
interface Golden {
  page: string;
  criteria: Record<string, GoldenRow>;
}
const GOLDEN_PAGES = ["non-conforme", "conforme"] as const;
const readGolden = (name: string): Golden => JSON.parse(readFileSync(join(DIR, `${name}.expected.json`), "utf8")) as Golden;

/** What the engine PUBLISHES for a criterion, or `undefined` when it leaves it open. A
 *  provisional absence (`judgment`) is still an NA claim: the adjudicator receives it as the
 *  engine's answer, and #61's wrong NAs were exactly an adjudicator agreeing with one. */
function engineVerdict(r: PackCriterionResult): Exclude<Verdict, "manual"> | undefined {
  if (r.status === "NC") return "NC";
  if (r.status === "C") return r.inapplicable ? "NA" : "C";
  return undefined;
}

interface Run {
  shape: string;
  audit: AuditResult;
  cwd: string;
}

const roots: string[] = [];
function tmp(): string {
  const root = mkdtempSync(join(tmpdir(), "u11y-golden-"));
  roots.push(root);
  return root;
}
afterAll(() => {
  removeProjects();
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** The page as a source file, audited where it sits next to its media. */
function sourceRun(name: string): Run {
  const root = tmp();
  cpSync(DIR, root, { recursive: true });
  return { shape: "source", audit: runAudit({ inputs: [join(root, `${name}.html`)] }), cwd: root };
}

/** The page as a capture: documentElement.outerHTML (no doctype) with the doctype recorded
 *  beside it, which is what `scan`/the e2e helpers write. */
function captureRun(name: string): Run {
  const root = tmp();
  const src = readFileSync(join(DIR, `${name}.html`), "utf8");
  const doctype = /^\s*<!doctype[^>]*>/i.exec(src)?.[0] ?? "";
  writeSnapshot(root, {
    meta: { v: SNAPSHOT_VERSION, id: name, name, url: `https://villeneuve.example/${name}`, doctype },
    dom: src.replace(/^\s*<!doctype[^>]*>/i, ""),
  });
  return { shape: "capture", audit: runAudit({ inputs: [join(root, PAGES_DIR)] }), cwd: root };
}

const RENDERED = join(DIR, "rendered", PAGES_DIR);

/** The capture a real browser made of the page (scripts/record-rgaa-golden.mjs): computed
 *  styles, boxes, axe and the live probes — the rendered tier, audited offline. */
function renderedRun(name: string): Run {
  return { shape: "rendered", audit: runAudit({ inputs: [join(RENDERED, `${name}-html`)] }), cwd: DIR };
}

/** A gap no ticket is to close: only the judge covers it, and only a campaign measures that
 *  (« Qualifying a release » in CONTRIBUTING.md). The engine reports one defect of 11.13 itself: a
 *  value outside the list, on a field whose label says that the data is the user's (cases/page-14). */
const JUDGED_11_13 = "judge: the engine hands the field over with its label and its value, and reports nothing itself:";

const UNSEEN = "judge: the evidence handed over does not show this subject, so only a reading of the capture can find it";
const UNREPORTED = "judge: the criterion fails already for another occurrence, and the engine does not report this one with it";

/** Where the engine still disagrees with the ground truth: each entry names its owner, the ticket
 *  that will fix it or « judge » when none is planned, then the reason.
 *  Keys are `<page> <shape> <criterion> <verdict|evidence>` for the two golden pages, `<variant> <state> <criterion> <unproven-nc|cleared|open>` for the mini-site
 *  and `<variant> <case> <outcome>` for its occurrences one by one,
 *  `trap <case> <outcome>` and `chain <case>` for the trap catalogue, `golden <subject> <outcome>` for the failures of the
 *  golden page, one by one.
 *  An entry that stops happening fails the last test below, so this list can only shrink. */
const KNOWN_GAPS = new Map<string, string>([
  [
    "b resultats-ajout 12.8 open",
    "#255: the insertion drawn first and reached last is handed to the judge: 12.8.1 accepts an order other than the reading one, so no rule decides",
  ],
  ...["inscription", "inscription-envoi", "inscription-renvoi"].flatMap((s): [string, string][] => [
    [
      `b ${s} 12.8 open`,
      "#255: a positive tabindex is only a candidate: 12.8.1 asks for a coherent order, and its counter-example (the skip link) carries one too",
    ],
    [`b ${s} 11.13 open`, `${JUDGED_11_13} no label of this form says whose data it asks for`],
  ]),
  ["trap 7.1-command-with-vague-name left-open", "#249: only a subject for the judge: no rule questions the relevance of a name"],
  [
    "trap 7.1-menu-open-and-said-closed left-open",
    "judge: the button of an open menu still says « collapsed »: the engine hands it over with its name and state, and no ticket plans a rule that would compare them",
  ],
  ["trap 11.13-purpose-missing left-open", `${JUDGED_11_13} an attribute that is missing is proven by no label`],
  ["trap 11.13-purpose-unknown-token left-open", `${JUDGED_11_13} the value is in no list, and the label does not say whose address it is`],
  ["trap 11.13-purpose-wrong-token left-open", `${JUDGED_11_13} the value is in the list, and is the one of another field`],
  [
    "trap 8.2-value-no-attribute-accepts defect-missed",
    "judge: the engine reads the values of autocomplete for 11.13 only. 8.2 fails there already, for the obsolete markup of the page",
  ],
  [
    "b menu-position evidence-missing",
    "judge: one page alone has no order to compare its menu with. Over the whole variant the menu is handed over with both orders, as a whole and not on the entry that moved",
  ],
  [
    "trap 8.3-one-attribute-on-xhtml-1.0 wrong-status",
    "#274: the source of a page that gives one language attribute of the two is to assess, and its capture is found conforming: the rule ran there without a finding",
  ],
  [
    "trap 9.3-list-without-items wrong-attribution",
    "#274: axe-core reports the same list under a rule that covers both kinds, so that 9.3.2, the test of ordered lists, fails beside 9.3.1",
  ],
  ["trap 12.8-positive-tabindex left-open", "#255: only a candidate for the judge, for the same reason"],
  ["trap 12.8-insertion-out-of-order left-open", "#255: the inserted result reaches the judge, whose question it is: no rule decides"],
  [
    "trap 11.9-submit-with-vague-name defect-missed",
    "#249: the mismatch with the visible text closes the criterion, and the vague name itself is never raised",
  ],
  ...[
    "hours-caption",
    "indented-text",
    "stacked-breaks",
    "bold-paragraph-heading",
    "new-mention",
    "help-dismissal",
    "help-on-hover",
    "numbered-legend",
    "account-deletion",
  ].map((id): [string, string] => [`golden ${id} evidence-missing`, UNSEEN]),
  [
    "golden obsolete-markup defect-missed",
    "judge: the golden page declares no document type, and only the HTML one settles that a tag is no longer valid: a candidate, beside another defect that fails 8.2",
  ],
  ...[
    "white-text",
    "headers-without-scope",
    "hours-header",
    "detail-block",
    "missing-alt",
    "wrong-nesting",
    "wrong-values",
    "workshop-list",
    "menu-entries",
    "steps",
    "placeholder-field",
    "search-button-name",
  ].map((id): [string, string] => [`golden ${id} defect-missed`, UNREPORTED]),
]);

/** The criteria that fail on the golden page and that the engine leaves « to assess », in each shape
 *  it reads the page: 61 of 81 once it is rendered. Exactly these. One more is a detection lost, one
 *  less a detection won: the list says so either way. */
const GOLDEN_OPEN = [
  ..."1.2 1.3 1.9 2.2 3.1 3.3 4.1 4.3 4.7 4.10 4.11 5.1 5.4 5.5 5.6 6.1 7.3 7.4 7.5 8.6 8.7 8.8 8.9 9.1 9.2 9.4".split(" "),
  ..."10.2 10.3 10.4 10.5 10.6 10.8 10.9 10.10 10.11 10.13 10.14 11.2 11.3 11.4 11.7 11.10 11.11 11.12 11.13".split(" "),
  ..."12.6 12.7 12.8 12.9 12.10 12.11 13.1 13.2 13.3 13.5 13.7 13.8 13.9 13.10 13.11 13.12".split(" "),
];
/** What only a browser measures, and the doctype a source file does not settle. */
const GOLDEN_OPEN_WITHOUT_BROWSER: Record<string, string[]> = { source: ["3.2", "8.1", "10.7"], capture: ["3.2", "10.7"], rendered: [] };

/** The defects of the five mandatory criteria that the engine does not report itself: each one is a
 *  known gap, and reaches the judge with its subject. */
const LEFT_TO_JUDGE = [
  "11.13-purpose-missing",
  "11.13-purpose-unknown-token",
  "11.13-purpose-wrong-token",
  "12.8-insertion-out-of-order",
  "12.8-positive-tabindex",
  "7.1-command-with-vague-name",
  "7.1-menu-open-and-said-closed",
];

/** The other defects of the trap catalogue that the engine does not decide and hands over with their
 *  subject. It is a division of work, not a detection: a case that leaves this list was either
 *  automated (remove it) or lost (restore it). */
const HANDED_OVER = [
  "1.2-alt-repeats-heading",
  "1.2-ornament-with-alt",
  "1.3-alt-is-a-file-name",
  "3.1-state-by-colour-only",
  "3.2-grey-price-in-a-frame-and-a-component",
  "4.12-points-mouse-only",
  "4.13-points-without-name-or-state",
  "4.8-chart-without-alternative",
  "6.1-read-more-without-context",
  "6.1-title-that-says-another-thing",
  "7.4-page-changes-on-choice",
  "7.5-consent-message-silent",
  "7.5-results-message-silent",
  "8.2-text-blocks-directly-in-a-list",
  "8.4-language-of-each-text-wrong",
  "8.4-text-in-another-language-than-declared",
  "8.6-same-title-after-the-query",
  "8.7-foreign-sentence-unmarked",
  "8.9-empty-paragraph-as-spacer",
  "9.1-heading-that-names-nothing",
  "9.1-title-not-marked-up",
  "9.3-menu-without-list",
  "10.4-text-cut-at-200-percent",
  "10.4-text-cut-under-a-small-root",
  "10.6-link-by-colour-only",
  "10.8-visible-text-hidden-from-at",
  "10.11-dialog-cut-at-320px",
  "10.12-slide-cut-by-spacing",
  "10.12-spacing-the-page-keeps-from-applying",
  "11.10-error-on-leaving-that-names-no-field",
  "11.10-error-shown-far-that-names-no-field",
  "11.10-format-errors-not-identified",
  "11.10-format-not-said",
  "11.10-format-of-a-number-not-said",
  "11.10-missing-value-not-identified",
  "11.10-refused-format-of-a-field-drawn-again",
  "11.10-required-not-said",
  "11.11-date-without-suggestion",
  "11.11-email-without-suggestion",
  "11.11-error-on-leaving-without-suggestion",
  "12.11-choices-on-hover-only",
  "12.6-search-without-mechanism",
];

/** The same for the cases of the mini-site that the trap catalogue does not index. */
const SITE_HANDED_OVER: Record<string, string[]> = { a: [], b: ["form-alert", "form-success", "hours-reflow", "hours-spacing"] };

const observed = new Set<string>();
function unexplained(keys: string[]): string[] {
  for (const k of keys) observed.add(k);
  return keys.filter((k) => !KNOWN_GAPS.has(k));
}

describe("RGAA golden grids", () => {
  it("each grid gives a verdict, a test and a reason for all 106 criteria", () => {
    const ids = loadPack("rgaa").criteria.map((c) => c.id);
    for (const name of GOLDEN_PAGES) {
      const g = readGolden(name);
      expect(Object.keys(g.criteria).sort()).toEqual([...ids].sort());
      for (const [id, row] of Object.entries(g.criteria)) {
        expect(["C", "NC", "NA", "manual"], `${name} ${id}`).toContain(row.verdict);
        expect(row.test.startsWith(`${id}.`), `${name} ${id}: test ${row.test}`).toBe(true);
        expect(row.reason.trim().length, `${name} ${id}`).toBeGreaterThan(10);
      }
    }
  });

  it("the twin keeps every subject: a criterion NC on the bad page is never NA on the good one", () => {
    const bad = readGolden("non-conforme").criteria;
    const good = readGolden("conforme").criteria;
    // The two exceptions are designed, and named so a third one cannot slip in: the conforming
    // page shows its help bubble on activation, so there is no hover/focus content left to
    // judge, and nothing on it flashes, moves or refreshes.
    const designed = new Set(["10.13", "10.14", "4.10", "13.1", "13.7", "13.8"]);
    const lost = Object.keys(bad).filter((id) => bad[id]!.verdict === "NC" && good[id]!.verdict === "NA" && !designed.has(id));
    expect(lost).toEqual([]);
  });

  for (const name of GOLDEN_PAGES) {
    describe(name, () => {
      const golden = readGolden(name);
      let runs: Run[];
      beforeAll(() => {
        runs = [sourceRun(name), captureRun(name), renderedRun(name)];
      });

      it("the rendered recording is of the page as it is now", () => {
        const meta = JSON.parse(readFileSync(join(RENDERED, `${name}-html`, "meta.json"), "utf8")) as { notes?: string };
        const sha = createHash("sha256")
          .update(readFileSync(join(DIR, `${name}.html`)))
          .digest("hex");
        expect(meta.notes, "re-record with `node scripts/record-rgaa-golden.mjs`").toBe(`source sha256 ${sha}`);
      });

      it("every criterion the engine decides carries the expected verdict, and an expected NC is never C or NA", () => {
        const wrong: string[] = [];
        for (const run of runs) {
          for (const r of derivePackResults(run.audit, "rgaa")) {
            const got = engineVerdict(r);
            const want = golden.criteria[r.id]!;
            if (got !== undefined && got !== want.verdict) wrong.push(`${name} ${run.shape} ${r.id} verdict`);
          }
        }
        expect(unexplained(wrong)).toEqual([]);
      });

      it("every criterion handed to the adjudicator, and not NA, arrives with evidence to cite", () => {
        const empty: string[] = [];
        for (const run of runs) {
          for (const item of buildAdjudicationWorklist(run.audit, { cwd: run.cwd, standard: "rgaa" })) {
            // « Undeterminable from one page » is answered `manual undecidable`, which needs nothing.
            if (["NA", "manual"].includes(golden.criteria[item.criteriaId]!.verdict)) continue;
            if (item.evidence.length === 0) empty.push(`${name} ${run.shape} ${item.criteriaId} evidence`);
          }
        }
        expect(unexplained(empty)).toEqual([]);
      });
    });
  }

  it("the failures of the golden page that the engine leaves to assess are exactly these, in the catalogue or not", () => {
    const { criteria } = readGolden("non-conforme");
    const open = (run: Run) => derivePackResults(run.audit, "rgaa").flatMap((r) => (criteria[r.id]!.verdict === "NC" && !engineVerdict(r) ? [r.id] : []));
    for (const run of [sourceRun("non-conforme"), captureRun("non-conforme"), renderedRun("non-conforme")])
      expect(open(run).sort(), run.shape).toEqual([...GOLDEN_OPEN, ...GOLDEN_OPEN_WITHOUT_BROWSER[run.shape]!].sort());
  });

  it("each failure of the golden page is reported where it is, or reaches the judge with its subject", async () => {
    const { audit } = renderedRun("non-conforme");
    const observed = observe(derivePackResults(audit, "rgaa"), {
      worklist: buildAdjudicationWorklist(audit, { standard: "rgaa" }),
      criteria: loadPack("rgaa").criteria,
    });
    const grid = Object.fromEntries(Object.entries(observed).map(([id, o]) => [id, { status: o.status, findings: o.findings.length }]));
    const stage = { grid, scopes: { "town-2/page": observed }, collection: null, coverage: null, tests: null };
    const { cases } = await measure(loadTruth(), { "town-2": stage });
    expect(
      unexplained(
        cases
          .filter((c) => !["defect-found", "left-open"].includes(c.outcome))
          .map((c) => `golden ${(c.case ?? `${c.criterion}/${c.detail}`).split("/").pop()} ${c.outcome}`),
      ),
    ).toEqual([]);
    expect(cases.filter((c) => c.outcome === "left-open" && !GOLDEN_OPEN.includes(c.criterion))).toEqual([]);
  });

  describe("mini-site", () => {
    const reference = loadReference();
    const all = assertions(reference);
    // The criteria #274 protects: leaving one open where it fails has to show. The engine decides
    // them in every state but the ones of KNOWN_GAPS, where the defect is one it hands to the judge.
    const STABLE = new Set(["3.2", "3.3", "6.2", "7.1", "10.1", "11.13", "12.8"]);

    for (const truth of reference.truths) {
      const { variant } = truth;
      const captures = join(reference.dir, "rendered", variant, PAGES_DIR);
      const expected = (id: string) => (truth.inventory[id]!.status === "undetermined" ? "manual" : truth.inventory[id]!.status);

      it(`${variant}: every criterion the engine decides on the whole variant carries the expected verdict`, () => {
        const wrong: string[] = [];
        const site = join(reference.dir, "site", variant);
        for (const [shape, inputs] of [
          ["source", [site]],
          ["rendered", [captures]],
        ] as const) {
          for (const r of derivePackResults(runAudit({ inputs: [...inputs] }), "rgaa")) {
            const got = engineVerdict(r);
            if (got !== undefined && got !== expected(r.id)) wrong.push(`${variant} ${shape} ${r.id} verdict`);
          }
        }
        expect(unexplained(wrong)).toEqual([]);
      });

      it(`${variant}: every criterion handed to the adjudicator, and not NA, arrives with evidence to cite`, () => {
        const worklist = buildAdjudicationWorklist(runAudit({ inputs: [captures] }), { cwd: join(reference.dir, "rendered", variant), standard: "rgaa" });
        const empty = worklist.filter((i) => ["C", "NC"].includes(expected(i.criteriaId)) && i.evidence.length === 0);
        expect(unexplained(empty.map((i) => `${variant} rendered ${i.criteriaId} evidence`))).toEqual([]);
      });

      it(`${variant}: in each state, the engine proves no NC the truth does not hold, and clears none it holds`, () => {
        const wrong: string[] = [];
        for (const [state, { capture }] of Object.entries(reference.manifest.states)) {
          for (const r of derivePackResults(runAudit({ inputs: [join(captures, capture)] }), "rgaa")) {
            const here = new Set(all.filter((a) => a.variant === variant && a.state === state && a.criterion === r.id).map((a) => a.status));
            const got = engineVerdict(r);
            if (got === "NC" && !here.has("NC")) wrong.push(`${variant} ${state} ${r.id} unproven-nc`);
            if ((got === "C" && here.has("NC")) || (got === "NA" && (here.has("NC") || here.has("C")))) wrong.push(`${variant} ${state} ${r.id} cleared`);
            if (got === undefined && here.has("NC") && STABLE.has(r.id)) wrong.push(`${variant} ${state} ${r.id} open`);
          }
        }
        expect(unexplained(wrong)).toEqual([]);
      });

      it(`${variant}: in each state, every occurrence of the truth is reported where it is, left clean, or reaches the judge with its subject`, async () => {
        const observed: Record<string, Observation> = {};
        for (const [state, { capture }] of Object.entries(reference.manifest.states)) {
          const audit = runAudit({ inputs: [join(captures, capture)] });
          observed[`${variant}/${state}`] = observe(derivePackResults(audit, "rgaa"), {
            worklist: buildAdjudicationWorklist(audit, { standard: "rgaa" }),
            criteria: loadPack("rgaa").criteria,
          });
        }
        // The catalogue of loadTruth() is the one of the traps, completed by every other case of the mini-site.
        const results = await evaluate(reference, loadTruth().catalogue, observed);
        const cases = results.filter((r) => !r.trap || r.trap.includes("/"));
        expect(new Set(cases.map((r) => r.trap)).size).toBeGreaterThan(10);
        const wrong = cases.filter((r) => !RIGHT.has(r.outcome) && r.outcome !== "left-open");
        expect(unexplained([...new Set(wrong.map((r) => `${variant} ${r.trap?.split("/")[1] ?? `${r.scope} ${r.criterion}`} ${r.outcome}`))])).toEqual([]);
        const open = cases.filter((r) => r.outcome === "left-open" && r.expected === "NC").map((r) => r.trap!.split("/")[1]!);
        expect([...new Set(open)].sort()).toEqual([...SITE_HANDED_OVER[variant]!].sort());
      });
    }

    it("b: what the engine shows of a menu whose entries moved is its whole list, with both orders", () => {
      const audit = runAudit({ inputs: [join(reference.dir, "rendered", "b", PAGES_DIR)] });
      const item = buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((i) => i.criteriaId === "12.2")!;
      const menus = item.evidence.filter((e) => e.selector === "nav#menu").map((e) => e.note ?? "");
      expect(new Set(menus).size, "two orders, so two pieces of evidence").toBeGreaterThan(1);
    });
  });

  describe("trap catalogue", () => {
    const reference = loadReference();
    const catalogue = loadCatalogue(reference);
    const pack = loadPack("rgaa");
    const rgaa = (audit: AuditResult) => derivePackResults(audit, "rgaa");
    const auditOf = (scope: string) => runAudit({ inputs: [scopeDir(reference, scope)] });
    const adjudicate = (
      scope: string,
      verdict: Partial<AdjudicationItem> | ((item: AdjudicationItem) => Partial<AdjudicationItem>),
      criterion = "12.11",
      cwd?: string,
    ) => {
      const audit = auditOf(scope);
      const open = buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((i) => i.criteriaId === criterion)!;
      const item = { ...open, ...(typeof verdict === "function" ? verdict(open) : verdict) };
      return applyAdjudication(
        audit,
        { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: "2026-01-01", items: [item] },
        // Where the captures are: elsewhere, a C is refused because its page cannot be read.
        { cwd: cwd ?? join(reference.dir, "rendered", scope.split("/")[0]!) },
      );
    };
    let results: TrapResult[];
    const observedByScope: Record<string, Observation> = {};
    beforeAll(async () => {
      for (const scope of new Set(catalogue.traps.flatMap((t) => t.scopes))) {
        const audit = auditOf(scope);
        observedByScope[scope] = observe(rgaa(audit), { worklist: buildAdjudicationWorklist(audit, { standard: "rgaa" }), criteria: pack.criteria });
      }
      results = await evaluate(reference, catalogue, observedByScope);
    }, 60_000);

    const mandatory = (r: TrapResult) => catalogue.mandatory.includes(r.criterion);
    const leftOpen = (r: TrapResult) => r.outcome === "left-open";

    it("the engine makes none of the mistakes the catalogue forbids, and leaves open no defect of the five mandatory criteria but the known gaps", () => {
      const wrong = results.filter((r) => !RIGHT.has(r.outcome) && !(leftOpen(r) && !(r.expected === "NC" && mandatory(r))));
      expect(unexplained([...new Set(wrong.map((r) => `trap ${r.trap ?? `${r.scope} ${r.criterion}`} ${r.outcome}`))])).toEqual([]);
    });

    it("reports these defects of the five mandatory criteria itself, and hands these to the judge", () => {
      const by = (outcome: string) =>
        [...new Set(results.flatMap((r) => (r.expected === "NC" && mandatory(r) && r.outcome === outcome ? [r.trap!] : [])))].sort();
      expect(by("left-open")).toEqual(LEFT_TO_JUDGE);
      expect(by("defect-found")).toEqual([
        "10.1-letters-spaced-by-hand",
        "10.1-presentational-attribute",
        "10.1-presentational-attribute-without-stylesheet",
        "10.1-presentational-tag",
        "10.1-presentational-tag-without-stylesheet",
        "11.13-value-out-of-the-list-on-own-data",
        "12.8-links-out-of-frame",
        "6.2-link-with-image-without-alt",
        "6.2-link-with-silent-image",
        "6.2-silent-link-in-open-menu",
        "7.1-dots-without-name",
        "7.1-name-only-a-template-holds",
        "7.1-unnamed-button-alone",
        "7.1-visible-label-not-in-the-name",
      ]);
    });

    // What the judge is given of each of them: the criterion with the numbered test, the element that
    // fails, and the fact that has to be judged.
    it.each([
      ["11.13-purpose-missing", /autocomplete="" — does this field collect data ABOUT THE USER/],
      ["11.13-purpose-unknown-token", /autocomplete="courriel" (is not in the HTML autofill vocabulary|— does this field)/],
      ["11.13-purpose-wrong-token", /autocomplete="name" — does this field collect data ABOUT THE USER/],
      ["12.8-positive-tabindex", /tabindex/],
      ["12.8-insertion-out-of-order", /order/],
    ])("%s reaches the judge on its element, under its test, with what there is to judge", (id, fact) => {
      const trap = catalogue.traps.find((t) => t.id === id)!;
      expect(trap.scopes.length).toBeGreaterThan(0);
      for (const scope of trap.scopes) {
        const item = buildAdjudicationWorklist(auditOf(scope), { standard: "rgaa" }).find((i) => i.criteriaId === trap.criterion)!;
        expect(item.testIds, scope).toContain(trap.test);
        const said = item.evidence.filter((e) => fact.test(e.note ?? ""));
        expect(said, `${scope}: ${item.evidence.map((e) => `${e.selector} ${e.note}`).join("\n")}`).not.toEqual([]);
      }
    });

    it("turns red on a false verdict, a wrong classification, a lost piece of evidence and a finding that is gone", async () => {
      const unexpected = (list: TrapResult[]) =>
        list
          .filter((r) => !RIGHT.has(r.outcome))
          .flatMap((r) => (KNOWN_GAPS.has(`trap ${r.trap ?? `${r.scope} ${r.criterion}`} ${r.outcome}`) ? [] : [`${r.criterion} ${r.outcome}`]));
      const [scope, criterion] = ["b/accueil", "6.2"];
      const here = observedByScope[scope]!;
      const right = here[criterion]!;
      expect(right.status).toBe("NC");
      const told = async (change: Partial<typeof right>) =>
        unexpected(await evaluate(reference, catalogue, { [scope]: { ...here, [criterion]: { ...right, ...change } } })).filter((x) =>
          x.startsWith(`${criterion} `),
        );
      expect(await told({})).toEqual([]);
      expect(await told({ status: "C", findings: [] })).toContain("6.2 defect-missed");
      expect(await told({ findings: right.findings.map((f) => ({ ...f, tests: ["6.2.9"] })) })).toContain("6.2 wrong-attribution");
      expect(await told({ findings: [] })).toContain("6.2 evidence-missing");
      // The finding disappears and the criterion opens again: the judge may be handed a case, not this one.
      expect(await told({ status: "manual", findings: [] })).toContain("6.2 left-open");
    });

    it("what it hands to the judge is exactly this: the subject is in the evidence, the verdict is not given", () => {
      const handed = new Set(results.filter((r) => leftOpen(r) && r.expected === "NC" && !mandatory(r)).map((r) => r.trap));
      expect([...handed].sort()).toEqual([...HANDED_OVER].sort());
    });

    /** A scope captured again, to damage its evidence. */
    function damaged(scope: string, file: string, edit: (text: string) => string) {
      const root = tmp();
      const dir = join(root, PAGES_DIR, basename(scopeDir(reference, scope)));
      cpSync(scopeDir(reference, scope), dir, { recursive: true });
      writeFileSync(join(dir, file), edit(readFileSync(join(dir, file), "utf8")));
      const audit = runAudit({ inputs: [dir] });
      // What `audit` and `scan` do once the run is over: the diagnostic, then the closures it allows.
      audit.scope.collection = buildCollection(audit, root);
      withholdClosures(audit);
      return { audit, reasons: audit.scope.collection?.entries.flatMap((e) => e.reasons) ?? [] };
    }
    const cut = () => damaged("a/donnees", "dom.html", (html) => html.slice(0, html.indexOf("<svg")));
    const whole = () => damaged("a/donnees", "dom.html", (html) => html);
    const notApplicable = (audit: AuditResult) => rgaa(audit).flatMap((r) => (engineVerdict(r) === "NA" ? [r.id] : []));
    const focusProbe = (audit: AuditResult) =>
      buildAdjudicationWorklist(audit, { standard: "rgaa" })
        .find((i) => i.criteriaId === "10.7")
        ?.evidence.some((e) => /live probe for WCAG 2\.4\.7 RAN/.test(e.note ?? ""));

    /** What the sheet of a page says of its own grid: the figures above it, and its rows. */
    function sheet(scope: string) {
      const audit = auditOf(scope);
      audit.scope.pages = pageScopesFrom([readSnapshot(scopeDir(reference, scope))!]);
      attributePages(audit, audit.scope.pages);
      const { blocks } = pageDoc(audit, derivePages(audit, audit.scope.pages)[0]!, { standard: "rgaa", lang: "en" });
      const text = JSON.stringify(blocks);
      const [c = 0, nc = 0, na = 0, manual = 0] = /(\d+) conforming · (\d+) non-conforming · (\d+) not applicable · (\d+) to assess/
        .exec(text)!
        .slice(1)
        .map(Number);
      const grid = blocks.find((b) => b.kind === "table");
      const cells = grid?.kind === "table" ? grid.rows.flat().flatMap((x) => ("status" in x && x.status ? [x.status] : [])) : [];
      const shown = (s: string) => cells.filter((x) => x === s).length;
      return { said: { c, nc, na, manual }, shown: { c: shown("C"), nc: shown("NC"), na: shown("NA"), manual: shown("manual") } };
    }

    const livre = () => {
      const file = join(scopeDir(reference, "cases/page-2"), "dom.html");
      const lines = readFileSync(file, "utf8").split("\n");
      const line = lines.findIndex((l) => l.includes('value="livre"'));
      return {
        file,
        line: line + 1,
        selector: "input[value='livre']",
        snippet: lines[line]!.trim(),
        message: "Reached by the pointer only.",
        normativeRef: "12.11.1",
      };
    };
    const hoverOnly = () => adjudicate("cases/page-2", { verdict: "NC", findings: [livre()] });
    const ruling = (audit: AuditResult) => rgaa(audit).find((r) => r.id === "12.11")!;

    /** A judge calls one subject of the page conforming, for `tests`, and says the others are not asked. */
    const called = (scope: string, criterion: string, selector: string, tests: string[], cwd?: string) => {
      const r = adjudicate(
        scope,
        (item) => ({
          verdict: "C",
          justification: "Every test was checked on the page and in the state it opens.",
          citations: [{ ...item.evidence.find((e) => e.selector === selector)!, tests }],
          testsNotApplicable: Object.fromEntries(item.testIds!.filter((t) => !tests.includes(t)).map((t) => [t, "Not asked here."])),
        }),
        criterion,
        cwd,
      );
      return { accepted: !r.rejectedCriteria.includes(criterion), refusals: r.refusals.filter((x) => x.criterion === criterion) };
    };
    /** A C of 4.8 for the chart somebody used: is the alternative it names among what nobody opened? */
    const unopened = (cwd?: string) =>
      called("cases/page-8-t1", "4.8", "svg#courbe", ["4.8.1", "4.8.2"], cwd).refusals.some((x) => x.artefact === "interaction");
    /** A C of 4.13.1 for a drawing: is the command it holds among what nobody used? */
    const unoperated = (scope: string, selector: string) => {
      const { accepted, refusals } = called(scope, "4.13", selector, ["4.13.1"]);
      return !accepted && refusals.some((x) => x.artefact === "interaction");
    };
    const contrastOf = (scope: string) => auditOf(scope).criteria.find((c) => c.id === "1.4.3")!.status;
    /** What the judge of 3.2 is shown of a price written in the page, in a frame and in a component. */
    const pricesShown = () =>
      buildAdjudicationWorklist(auditOf("cases/page-20"), { standard: "rgaa" })
        .find((i) => i.criteriaId === "3.2")!
        .evidence.filter((e) => e.snippet?.includes('id="tarif"'));
    /** What of the contrast of a page waits for a state nobody opened. */
    const unmeasured = (scope: string) => Object.values(auditOf(scope).scope.pageCoverage ?? {}).some((c) => c.unexplored?.includes("rendered-contrast"));

    // Every entry of `chain`: does the product do what the catalogue expects, and does the
    // counter-example hold?
    const CHAIN: Record<string, ChainCheck> = {
      ...RULINGS,
      "truncated-dom": {
        right: () => cut().reasons.some((r) => r.code === "truncated" && r.artefact === "dom.html"),
        control: () => !whole().reasons.some((r) => r.artefact === "dom.html"),
      },
      "truncated-dom-not-applicable": {
        right: () => notApplicable(cut().audit).every((id) => notApplicable(whole().audit).includes(id)),
        control: () => !notApplicable(whole().audit).includes("5.6"),
      },
      "stopped-probe": {
        right: () => {
          const { audit } = damaged("a/accueil", "probes.json", (text) => {
            const probes = JSON.parse(text);
            const probed = probes.probed.filter((sc: string) => sc !== "2.4.7");
            return JSON.stringify({ ...probes, probed, skipped: [{ sc: "2.4.7", why: "the time budget ran out" }] });
          });
          return !focusProbe(audit) && rgaa(audit).find((r) => r.id === "10.7")?.status === "manual";
        },
        control: () => focusProbe(auditOf("a/accueil")) === true,
      },
      "conformity-without-interaction": {
        right: () => {
          const item = buildAdjudicationWorklist(auditOf("cases/page-2"), { standard: "rgaa" }).find((i) => i.criteriaId === "12.11")!;
          const r = adjudicate("cases/page-2", {
            verdict: "C",
            justification: "The checkboxes carry tabindex=0.",
            citations: [item.evidence.find((e) => e.selector === "input")!],
          });
          return ruling(r.audit).status === "manual" && ruling(r.audit).refusals?.every((x) => x.artefact === "interaction") === true;
        },
        control: () => ruling(hoverOnly().audit).status === "NC",
      },
      "legend-against-grid": {
        right: () => {
          const { said, shown } = sheet("b/accueil");
          return said.c === shown.c && said.na === shown.na;
        },
        control: () => {
          const { said, shown } = sheet("b/accueil");
          return said.nc > 0 && said.nc === shown.nc && said.manual === shown.manual;
        },
      },
      "non-conformity-without-occurrence": {
        right: () => {
          const { file, line, selector, message } = livre();
          const withdrawn = {
            n: 1,
            criteriaId: "12.11",
            file,
            line,
            selector,
            claim: message,
            verdict: "refuted" as const,
            note: "Another control gives access to it.",
          };
          const { audit } = pruneRefuted(hoverOnly().audit, "rgaa", [withdrawn]);
          const rows = packReportGroups(audit, pack).flatMap((g) => g.rows);
          return ruling(audit).status === "manual" && rows.every((r) => r.status !== "NC" || r.findings.length > 0);
        },
        control: () => ruling(hoverOnly().audit).findings.length === 1,
      },
      "generic-correction": {
        right: () => !/^(See WCAG|Address the reported)/.test(ruling(hoverOnly().audit).findings[0]!.remediation),
        control: () => rgaa(auditOf("b/accueil")).every((r) => r.findings.every((f) => !/^(See WCAG|Address the reported)/.test(f.remediation))),
      },
      "component-grouping": {
        right: () => {
          const audit = auditOf("b/accueil");
          // 7.1 and 10.7 find the same three dots: what each says of them.
          const says = (id: string) =>
            rgaa(audit)
              .find((r) => r.id === id)!
              .findings.map((f) => f.message);
          return ALL_GRAINS.some((grain) =>
            buildTickets(audit, { grain, standard: "rgaa", lang: "en" }).tickets.some(({ occurrences }) => {
              const holds = (id: string) => occurrences.some((o) => says(id).includes(o.message));
              return holds("7.1") && holds("10.7") && !holds("6.2");
            }),
          );
        },
        control: () =>
          buildTickets(auditOf("b/accueil"), { grain: "criterion", standard: "rgaa", lang: "en" }).tickets.some((t) =>
            t.occurrences.some((o) => o.selector === "a#logo"),
          ),
      },
      "dialog-never-opened": {
        right: () => unmeasured("cases/page-5"),
        control: () => !unmeasured("cases/page-4"),
      },
      "conformity-of-dialog-never-opened": {
        right: () => !called("cases/page-5", "3.2", "css:#delai", ["3.2.1"]).accepted,
        control: () => called("cases/page-1", "3.2", "css:body", ["3.2.1"]).accepted,
      },
      "conformity-of-dialog-with-sufficient-text": {
        right: () => called("cases/page-11", "3.2", "css:body", ["3.2.1"]).accepted,
        control: () => !called("cases/page-5", "3.2", "css:#delai", ["3.2.1"]).accepted,
      },
      // The captures of the reference hold no screenshot, and the probe of 7.5 is opt-in: a C is refused
      // for that too. What is asked here is that the interaction be among what is missing.
      "conformity-with-alternative-unopened": {
        right: () => {
          const cwd = mkdtempSync(join(tmpdir(), "ultra11y-chart-"));
          const pages = join(".ultra11y", "pages");
          cpSync(scopeDir(reference, "cases/page-8-t1"), join(cwd, pages, basename(scopeDir(reference, "cases/page-8-t1"))), { recursive: true });
          const unseen = unopened(cwd);
          rmSync(cwd, { recursive: true, force: true });
          return unseen;
        },
        // The captures of the catalogue hold the page the link leads to.
        control: () => !unopened(),
      },
      "conformity-on-text-of-unknown-kind": {
        right: () => called("cases/page-8-suivant", "7.5", "p#titre", ["7.5.1"]).refusals.some((x) => x.cause === "unobserved"),
        control: () => called("a/accueil-consentement", "7.5", "p#message", ["7.5.1"]).accepted,
      },
      // A text nobody measured, in a frame, beside one of the page that looks like it.
      "wcag-conformity-over-a-frame": {
        right: () => contrastOf("cases/page-19") === "manual",
        control: () => contrastOf("cases/page-1") === "C",
      },
      "failure-of-a-frame-beside-a-look-alike": {
        right: () => pricesShown().every((e) => !/reach the threshold/.test(e.note ?? "")),
        control: () => ["#cadre", "prix-ecoles"].every((holder) => pricesShown().some((e) => e.selector === `${holder} >>> #tarif`)),
      },
      "conformity-of-medium-never-operated": {
        right: () => ["cases/page-9", "cases/page-9-ouvert"].every((scope) => unoperated(scope, "svg#plan")),
        control: () => !unoperated("cases/page-8-t1", "svg#courbe"),
      },
      "second-reading-complete": {
        right: () => {
          const { submitted } = secondReading();
          return pack.criteria.every((c) => submitted.has(c.id));
        },
        control: () => {
          const { audit, submitted } = secondReading();
          return rgaa(audit).every((r) => r.status !== "NC" || submitted.has(r.id));
        },
      },
    };
    function secondReading() {
      const audit = auditOf("b/accueil");
      const { entries } = buildSecondReading(audit, { standard: "rgaa" }).file;
      return { audit, submitted: new Set(entries.map((e) => e.criterion)) };
    }

    it("has a check for every case of the chain", () => {
      expect(Object.keys(CHAIN).sort()).toEqual(catalogue.chain.map((c) => c.id).sort());
    });

    for (const { id, expected } of catalogue.chain)
      it(`chain ${id}: ${expected}`, () => {
        expect(CHAIN[id]!.control(), "the counter-example must hold, whatever the gap").toBe(true);
        expect(unexplained(CHAIN[id]!.right() ? [] : [`chain ${id}`])).toEqual([]);
      });
  });

  it("every known gap names its owner: the ticket that will fix it, or the judge when none is planned", () => {
    for (const [gap, why] of KNOWN_GAPS) expect(why, gap).toMatch(/^(#\d+|judge): .{20,}/);
    const { traps, chain } = loadCatalogue(loadReference());
    for (const { id, tickets } of [...traps, ...chain])
      for (const [gap, why] of KNOWN_GAPS)
        if (gap.split(" ")[1] === id && !why.startsWith("judge")) expect(tickets, gap).toContain(why.slice(0, why.indexOf(":")));
    // What the catalogue says nothing has closed is a gap here, and what it says never went wrong is none.
    const gaps = new Set([...KNOWN_GAPS.keys()].map((gap) => gap.split(" ")[1]));
    for (const { id, noFix } of [...traps, ...chain]) if (noFix) expect(gaps.has(id), id).toBe(noFix.startsWith("open:"));
  });

  it("no known gap is listed that no longer happens (the ratchet only tightens)", () => {
    expect([...KNOWN_GAPS.keys()].filter((k) => !observed.has(k))).toEqual([]);
  });
});
