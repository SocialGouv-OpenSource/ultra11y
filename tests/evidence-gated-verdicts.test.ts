// #242 — NO CONFORMITY WITHOUT THE EVIDENCE FOR IT.
//
// Reproduced first: a page at rest, a complete capture, and an agent's C on RGAA 4.12 (« is the
// chart operable with the keyboard? ») and 7.5 (« are status messages announced? ») citing a DOM
// anchor that resolves. Both folded. The anchor proved that a <canvas> exists; nobody had pressed
// a key, and no message had ever been shown.
//
// Every capture here is synthetic and written by the code's own writer: no browser, no model.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AdjudicationFile,
  type AdjudicationItem,
  type Evidence,
  adjudicationContract,
  applyAdjudication,
  buildAdjudicationWorklist,
  formatAdjudication,
  withEvidenceGaps,
} from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { main } from "../src/cli.js";
import { buildCollection, requiredEvidence } from "../src/collection.js";
import { JOURNEYS_DIR } from "../src/journey.js";
import { entriesFrom, mergeLedger, replayLedger } from "../src/ledger.js";
import { renderPackReport } from "../src/report.js";
import { PAGES_DIR, type Snapshot } from "../src/snapshot.js";
import type { packAuditDocument } from "../src/standards/document.js";
import { derivePackResults, loadPack } from "../src/standards/index.js";
import type { AuditResult, JourneyRecord, VerdictRefusal, VerdictRefusalCause, ContextObservation } from "../src/types.js";
import { refusalText, unsupportedVerdicts } from "../src/verdict-support.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";

// One document with the subject of each of the ten criteria: a chart, a live region, a control that
// opens something, a form with its errors, links to focus, text to space and to reflow.
const DOM = `<html lang="fr"><head><title>Ventes</title></head><body><main><h1>Ventes</h1>
<p>Les ventes du mois, par jour et par région.</p>
<canvas id="chart" class="chart" aria-label="Ventes par jour"></canvas>
<svg role="img" aria-label="Répartition par région"><rect width="10" height="10"></rect></svg>
<button type="button" aria-haspopup="dialog">Filtrer</button>
<div role="status" aria-live="polite">12 résultats</div>
<form action="/envoi"><label for="courriel">Courriel (obligatoire)</label><input id="courriel" type="email" required aria-describedby="erreur"><p id="erreur" class="error">Format attendu : nom@exemple.fr</p><button type="submit">Envoyer</button></form>
<a href="/detail">Voir le détail</a>
</main><script>document.querySelector("button").addEventListener("click", () => {});</script></body></html>`;

const PROBED = ["1.4.4", "1.4.10", "1.4.12", "1.4.13", "2.1.2", "2.4.7", "2.4.11"];
const without = (sc: string) => wholeProbes({ probed: PROBED.filter((x) => x !== sc) });
const timedOut = (sc: string) =>
  wholeProbes({ probed: PROBED.filter((x) => x !== sc), skipped: [{ sc, why: "the probe budget of 20000ms ran out after 3 of the 40 focusable elements" }] });

const REST = "ventes";
const OPENED = "filtres-00-start";
const CLICKED = "filtres-01-click";

const journey = (over: Partial<JourneyRecord> = {}): JourneyRecord => ({
  name: "filtres",
  file: `${JOURNEYS_DIR}/filtres.json`,
  keyboard: true,
  status: "done",
  steps: [
    { n: 0, action: "goto", label: "goto /ventes", status: "done", page: OPENED },
    { n: 1, action: "click", label: 'click button "Filtrer"', status: "done", page: CLICKED },
  ],
  ...over,
});

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-evidence-gate-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** One message of each kind, seen after the action: a region nothing was written in says nothing (#257). */
const SAID: ContextObservation["messages"] = ["12 résultats", "Erreur : format attendu", "Chargement…"].map((text, i) => ({
  selector: `p#etat-${i}`,
  text,
  at: 40,
}));

/** The field of the form, given a value on the way: a click elsewhere says nothing of it (#256). */
const TYPED: ContextObservation = {
  journey: "filtres",
  step: 1,
  action: "input",
  by: 'fill label "Courriel"',
  selector: "input#courriel",
  name: 'textbox "Courriel"',
  before: { url: "https://example.test/ventes", title: "Ventes", focus: 'textbox "Courriel"' },
  after: { url: "https://example.test/ventes", title: "Ventes", focus: 'textbox "Courriel"' },
  messages: SAID,
};

/** The form made to refuse an entry, left empty then wrong: no error seen, nothing to conclude (#262). */
const REFUSED: ContextObservation[] = [{ empty: true as const }, {}].map((entry) => ({
  ...TYPED,
  action: "activation",
  form: { selector: "form", fields: [{ selector: "input#courriel", name: "Courriel", kind: "email", required: "attribute", invalid: true, ...entry }] },
}));

const capture = (id: string, over: Partial<Snapshot> = {}): void => {
  const step = id === OPENED ? 0 : id === CLICKED ? 1 : undefined;
  writeSnapshot(
    root,
    wholeCapture(
      id,
      DOM,
      over,
      step === undefined
        ? {}
        : { url: `https://example.test/${REST}`, runner: "journey", journey: { name: "filtres", step, action: step ? "click" : "goto", keyboard: true } },
    ),
  );
};
/** The page, and the journey that opens its filters. */
const collect = (over: { rest?: Partial<Snapshot>; clicked?: Partial<Snapshot> } = {}): AuditResult => {
  capture(REST, over.rest);
  capture(OPENED);
  capture(CLICKED, { probes: wholeProbes({ contexts: [TYPED, ...REFUSED] }), ...over.clicked });
  return auditCaptures(root, [journey()]);
};

const file = (items: AdjudicationItem[], standard = "rgaa"): AdjudicationFile => ({
  tool: "ultra11y",
  kind: "adjudication",
  schemaVersion: 2,
  standard,
  auditDate: "2026-01-01",
  items,
});
const worklist = (audit: AuditResult) => buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root });
const itemOf = (audit: AuditResult, id: string): AdjudicationItem => {
  const it = worklist(audit).find((i) => i.criteriaId === id);
  if (!it) throw new Error(`${id} is not open on this fixture`);
  return it;
};
/** The criterion's first anchor, as it stands in a given capture: the document is the same in each. */
const anchorIn = (it: AdjudicationItem, page: string): Evidence => {
  const { file: f, line, selector, snippet } = it.evidence[0]!;
  // A digest is anchored on the capture's own header line, which names its page.
  const there = f.replace(/pages\/[^/]+\/dom\.html$/, `pages/${page}/dom.html`);
  const same = line > 1 ? snippet : readFileSync(there, "utf8").split("\n")[0]!;
  return { file: there, line, selector, snippet: same, tests: it.testIds };
};
const clears = (it: AdjudicationItem, ...pages: string[]): AdjudicationItem => ({
  ...it,
  verdict: "C",
  justification: "Every test was checked on the page and in the state it opens.",
  citations: pages.map((p) => anchorIn(it, p)),
});
const fold = (audit: AuditResult, ...items: AdjudicationItem[]) => applyAdjudication(audit, file(items), { cwd: root });
const statusOf = (audit: AuditResult, id: string) => derivePackResults(audit, "rgaa").find((c) => c.id === id)?.status;
const causes = (refusals: VerdictRefusal[]): VerdictRefusalCause[] => [...new Set(refusals.map((r) => r.cause))];

const INTERACTION_TESTS = ["4.12", "4.13", "7.4", "7.5", "11.10", "11.11"];
const PROBES: Record<string, string> = { "10.7": "2.4.7", "10.11": "1.4.10", "10.12": "1.4.12" };
const TEN = ["4.8", ...INTERACTION_TESTS, ...Object.keys(PROBES)];

describe.each(TEN)("RGAA %s: evidence absent, partial, of another state or viewport, then complete", (id) => {
  const interactive = INTERACTION_TESTS.includes(id);
  const probe = PROBES[id];

  const refused = (audit: AuditResult, pages: string[], cause: VerdictRefusalCause, over: Partial<AdjudicationItem> = {}) => {
    const r = fold(audit, { ...clears(itemOf(audit, id), ...pages), ...over });
    expect(r.rejectedCriteria, "a C was accepted").toContain(id);
    expect(causes(r.refusals), r.issues.join("\n")).toContain(cause);
    const it = r.refusals.find((x) => x.cause === cause)!;
    expect(it).toMatchObject({ criterion: id, verdict: "C" });
    expect(it.tests.length).toBeGreaterThan(0);
    for (const t of it.tests) expect(t.startsWith(`${id}.`), t).toBe(true);
    expect(it.page).toBeTruthy();
    expect(it.state).toBeTruthy();
    // Open again, with the reason on the record — never a silent loss, and never an NC.
    expect(statusOf(r.audit, id)).toBe("manual");
    expect(r.audit.packAdjudication!.criteria.find((c) => c.id === id)!.refusals).toEqual(r.refusals.filter((x) => x.criterion === id));
    return it;
  };

  it("refuses it when the evidence was never collected", () => {
    if (interactive) {
      capture(REST);
      refused(auditCaptures(root), [REST], "not-collected");
    } else if (probe) refused(collect({ rest: { probes: without(probe) } }), [REST], "not-collected");
    else refused(collect({ rest: { screenshotBase64: undefined } }), [REST], "not-collected");
  });

  it("refuses it when the collection ran out of time or was cut short", () => {
    if (interactive) {
      capture(REST);
      capture(OPENED);
      const steps = [
        journey().steps[0]!,
        { n: 1, action: "click", label: 'click button "Filtrer"', status: "failed" as const, reason: "timed out: button not found within 5000 ms" },
      ];
      const r = refused(auditCaptures(root, [journey({ status: "failed", reason: "step 1: timed out", steps })]), [REST], "timeout");
      expect(r).toMatchObject({ state: "filtres#1", detail: "timed out: button not found within 5000 ms" });
    } else if (probe)
      expect(refused(collect({ rest: { probes: timedOut(probe) } }), [REST], "timeout")).toMatchObject({ page: REST, artefact: `probe:${probe}` });
    else {
      const audit = collect();
      const png = join(root, PAGES_DIR, REST, "screen.png");
      writeFileSync(png, readFileSync(png).subarray(0, 40));
      audit.scope.collection = buildCollection(audit, root);
      refused(audit, [REST], "truncated");
    }
  });

  it("refuses the evidence of another state", () => {
    // The page at rest is cited for what only the opened state shows…
    if (interactive) expect(refused(collect(), [REST], "state-at-rest")).toMatchObject({ page: REST, state: "initial", artefact: "interaction" });
    // …or the page's own measure is taken for the state's.
    else {
      const lacking = probe ? { probes: without(probe) } : { screenshotBase64: undefined };
      expect(refused(collect({ clicked: lacking }), [REST], "not-collected")).toMatchObject({ page: CLICKED, state: "filtres#1" });
    }
  });

  it("refuses a claim about a viewport nothing was measured at", () => {
    const audit = collect();
    const it = itemOf(audit, id);
    const cited = { ...anchorIn(it, interactive ? CLICKED : REST), viewport: 390 };
    const r = refused(audit, [REST], "mismatch", { citations: [cited] });
    expect(r.detail).toContain("not 390px");
  });

  it("accepts it once everything was collected, and cited for what it shows", () => {
    const audit = collect();
    const r = fold(audit, clears(itemOf(audit, id), REST, CLICKED));
    expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
    expect(r.refusals).toEqual([]);
    expect(statusOf(r.audit, id)).toBe("C");
    expect(unsupportedVerdicts(r.audit, "rgaa", root).size).toBe(0);
  });
});

describe("a C accounts for every test of the criterion", () => {
  it("names the tests no citation covers, whatever the anchors prove", () => {
    const audit = collect();
    const it = itemOf(audit, "7.5");
    const r = fold(audit, { ...clears(it, CLICKED), citations: [{ ...anchorIn(it, CLICKED), tests: ["7.5.1"] }] });
    expect(r.refusals).toEqual([{ criterion: "7.5", verdict: "C", tests: ["7.5.2", "7.5.3"], cause: "test-unaccounted" }]);
    expect(statusOf(r.audit, "7.5")).toBe("manual");
  });

  it("takes a test out of scope with its reason, and not without one", () => {
    const audit = collect();
    const it = itemOf(audit, "7.5");
    const cited = [{ ...anchorIn(it, CLICKED), tests: ["7.5.1"] }];
    const ok = fold(audit, {
      ...clears(it, CLICKED),
      citations: cited,
      testsNotApplicable: { "7.5.2": "No message suggests an error.", "7.5.3": "Nothing reports a progress." },
    });
    expect(ok.refusals, ok.issues.join("\n")).toEqual([]);
    expect(ok.audit.packAdjudication!.criteria.find((c) => c.id === "7.5")!.testsNotApplicable).toEqual({
      "7.5.2": "No message suggests an error.",
      "7.5.3": "Nothing reports a progress.",
    });
    const bare = fold(audit, { ...clears(it, CLICKED), citations: cited, testsNotApplicable: { "7.5.2": "", "7.5.3": "x" } });
    expect(bare.refusals).toMatchObject([{ tests: ["7.5.2"], cause: "test-unaccounted" }]);
  });

  it("refuses a test of another criterion, and a C whose every test is out of scope", () => {
    const audit = collect();
    const it = itemOf(audit, "7.5");
    const foreign = fold(audit, { ...clears(it, CLICKED), citations: [{ ...anchorIn(it, CLICKED), tests: [...it.testIds!, "7.4.1"] }] });
    expect(foreign.refusals).toMatchObject([{ tests: ["7.4.1"], cause: "unknown-test" }]);
    const none = fold(audit, { ...clears(it, CLICKED), testsNotApplicable: Object.fromEntries(it.testIds!.map((t) => [t, "no message"])) });
    expect(causes(none.refusals)).toEqual(["test-unaccounted"]);
  });

  it("asks nothing more of a criterion with a single test", () => {
    const audit = collect();
    const it = worklist(audit).find((i) => i.testIds?.length === 1 && i.evidence.length && requiredEvidence("rgaa", i.testIds[0]!)!.length === 1)!;
    const { tests: _untagged, ...anchor } = anchorIn(it, REST);
    expect(fold(audit, { ...clears(it, REST), citations: [anchor] }).refusals).toEqual([]);
  });
});

describe("the capture a C rests on is the one on disk, whole", () => {
  it("refuses a capture with no manifest, a page whose DOM was cut, and one changed since the audit", () => {
    const audit = collect();
    const it = itemOf(audit, "7.5");
    const dir = join(root, PAGES_DIR, REST);
    const manifest = readFileSync(join(dir, "manifest.json"), "utf8");
    rmSync(join(dir, "manifest.json"));
    expect(causes(fold(audit, clears(it, CLICKED)).refusals)).toContain("no-manifest");
    writeFileSync(join(dir, "manifest.json"), manifest);

    capture(REST, {});
    writeSnapshot(root, wholeCapture(REST, DOM, {}, { capturedAt: "2026-02-01T10:00:00.000Z" }));
    expect(causes(fold(audit, clears(it, CLICKED)).refusals)).toContain("changed");
  });

  it("asks every page in scope: one whole page does not clear the next", () => {
    capture(REST);
    writeSnapshot(root, wholeCapture("aide", DOM, { probes: timedOut("1.4.12") }));
    const audit = auditCaptures(root);
    const r = fold(audit, clears(itemOf(audit, "10.12"), REST));
    expect(r.refusals).toMatchObject([{ page: "aide", state: "initial", cause: "timeout", artefact: "probe:1.4.12" }]);
  });
});

describe("a failure somewhere, and the pages left open beside it", () => {
  const ncWithPages = (audit: AuditResult): AdjudicationItem => {
    const it = itemOf(audit, "10.12");
    const at = anchorIn(it, REST);
    return {
      ...it,
      verdict: "NC",
      justification: "",
      findings: [{ file: at.file, line: at.line, selector: at.selector, snippet: at.snippet, message: "The text is cut.", normativeRef: "10.12.1" }],
      pages: { aide: { verdict: "C", justification: "Nothing is cut here.", citations: [anchorIn(it, "aide")] } },
    };
  };
  const twoPages = () => {
    capture(REST);
    writeSnapshot(root, wholeCapture("aide", DOM, { probes: without("1.4.12") }));
    return auditCaptures(root);
  };

  it("keeps the NC, and lists the page whose C lacked its measure as open", () => {
    const audit = twoPages();
    const item = ncWithPages(audit);
    const r = fold(audit, item);
    expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
    expect(r.ok).toBe(false);
    expect(r.refusals).toMatchObject([{ criterion: "10.12", page: "aide", cause: "not-collected", artefact: "probe:1.4.12" }]);
    const entry = r.audit.packAdjudication!.criteria.find((c) => c.id === "10.12")!;
    expect(entry).toMatchObject({ status: "NC", refusals: r.refusals });
    expect(entry.pages?.aide).toBeUndefined();
    const md = renderPackReport(r.audit, loadPack("rgaa"), "fr");
    expect(md).toMatch(/Conformités proposées et refusées[\s\S]*- RGAA 10\.12 — [^\n]*test 10\.12\.1, page aide : non collectée — probe:1\.4\.12/);
    // The ledger replays the failure, not the page that was refused.
    const ledger = entriesFrom(file([item]), new Set(["10.12"]), audit.date, root);
    expect(ledger[0]).toMatchObject({ verdict: "NC" });
    expect(ledger[0]!.pages?.aide).toBeUndefined();
  });

  it("an engine's NC outlives a C that is refused, and one that is not", () => {
    const dom = DOM.replace("<h1>", '<img src="a.png"><h1>');
    writeSnapshot(root, wholeCapture(REST, dom));
    const audit = auditCaptures(root);
    expect(statusOf(audit, "1.1")).toBe("NC");
    const r = fold(audit, ...worklist(audit).map((i) => (i.evidence.length ? clears(i, REST) : { ...i, verdict: "manual" as const, reason: "undecidable" })));
    expect(statusOf(r.audit, "1.1")).toBe("NC");
  });
});

describe("a named human may rule beyond the collection, and says on what", () => {
  const HUMAN = { decidedBy: "human" as const, auditor: { name: "Auditor One" } };
  const atRest = () => {
    capture(REST);
    return auditCaptures(root);
  };

  it("accepts their C on a page at rest with what they observed, and leaves the collection incomplete", () => {
    const audit = atRest();
    const before = structuredClone(audit.scope.collection);
    const complementaryEvidence = "Ran the chart with the keyboard alone in Firefox and NVDA.";
    const r = fold(audit, { ...clears(itemOf(audit, "4.12"), REST), ...HUMAN, complementaryEvidence });
    expect(r.refusals, r.issues.join("\n")).toEqual([]);
    expect(r.audit.packAdjudication!.criteria.find((c) => c.id === "4.12")).toMatchObject({ status: "C", decidedBy: "human", complementaryEvidence });
    expect(r.audit.scope.collection).toEqual(before);
    expect(unsupportedVerdicts(r.audit, "rgaa", root).size).toBe(0);
  });

  it("holds them to the same gate without it, and an agent to it whatever it writes", () => {
    const audit = atRest();
    const it = clears(itemOf(audit, "4.12"), REST);
    expect(fold(audit, { ...it, ...HUMAN }).rejectedCriteria).toEqual(["4.12"]);
    expect(fold(audit, { ...it, complementaryEvidence: "I checked." }).rejectedCriteria).toEqual(["4.12"]);
  });
});

describe("an empty harvest is not an absence", () => {
  const PLAIN = '<html lang="fr"><head><title>Mentions</title></head><body><main><h1>Mentions</h1><p>Éditeur.</p></main></body></html>';
  const na = (audit: AuditResult, id: string): AdjudicationItem => ({ ...itemOf(audit, id), verdict: "NA", justification: "No media on the site." });

  it("accepts an NA when what was searched was collected, and refuses it when it was not", () => {
    writeSnapshot(root, wholeCapture("mentions", PLAIN));
    const whole = auditCaptures(root);
    const open = worklist(whole).find((i) => i.criteriaId === "4.1");
    expect(open?.evidence).toEqual([]);
    expect(fold(whole, na(whole, "4.1")).refusals).toEqual([]);

    writeSnapshot(root, wholeCapture("mentions", PLAIN, { media: undefined }));
    const blind = auditCaptures(root);
    const r = fold(blind, na(blind, "4.1"));
    expect(r.rejectedCriteria).toEqual(["4.1"]);
    expect(r.refusals[0]).toMatchObject({ verdict: "NA", page: "mentions", cause: "not-collected", artefact: "media.json" });
    expect(statusOf(r.audit, "4.1")).toBe("manual");
  });
});

describe("an audit that read no page rules on the markup, and on nothing a browser would add", () => {
  it("clears a criterion about the markup, refuses one that needs a rendered page, and says so", () => {
    const page = join(root, "page.html");
    writeFileSync(page, `<!doctype html>${DOM}`);
    const audit = runAudit({ inputs: [page] });
    const own = (id: string): AdjudicationItem => {
      const it = itemOf(audit, id);
      return { ...it, verdict: "C", justification: "Read in the source.", citations: [{ ...it.evidence[0]!, tests: it.testIds }] };
    };
    const r = fold(audit, own("6.1"), own("7.4"), own("10.7"));
    expect(r.rejectedCriteria.sort()).toEqual(["10.7", "7.4"]);
    expect(causes(r.refusals)).toEqual(["source-only"]);
    expect(statusOf(r.audit, "6.1")).toBe("C");
    expect(refusalText(r.refusals.find((x) => x.criterion === "10.7")!, "fr")).toBe(
      "test 10.7.1 : exige une page rendue, et cet audit n'en a lu aucune — probe:2.4.7",
    );
  });
});

describe("a refusal is data first, and one sentence in each language", () => {
  const r: VerdictRefusal = {
    criterion: "4.12",
    verdict: "C",
    tests: ["4.12.1", "4.12.2"],
    page: "ventes",
    state: "filtres#1",
    cause: "timeout",
    artefact: "interaction",
    detail: "5000 ms",
  };
  it("names the tests, the page, the state and the cause", () => {
    expect(refusalText(r, "en")).toBe("tests 4.12.1, 4.12.2, page ventes, state filtres#1: timed out — interaction (5000 ms)");
    expect(refusalText(r, "fr")).toMatch(/^tests 4\.12\.1, 4\.12\.2, page ventes, état filtres#1 : .+ — interaction \(5000 ms\)$/);
  });
});

describe("what is missing is said before anyone rules", () => {
  it("in the brief, and the contract states the rule", () => {
    capture(REST);
    const audit = auditCaptures(root);
    const items = withEvidenceGaps(worklist(audit), audit, { standard: "rgaa", cwd: root });
    expect(items.find((i) => i.criteriaId === "4.12")!.evidenceGaps).toMatchObject([{ page: REST, cause: "not-collected", artefact: "interaction" }, {}]);
    expect(items.find((i) => i.criteriaId === "8.6")?.evidenceGaps).toBeUndefined();
    const brief = formatAdjudication(
      items.filter((i) => i.criteriaId === "4.12"),
      "fr",
      "rgaa",
      { preamble: false },
    );
    expect(brief).toContain("PREUVES INSUFFISANTES POUR UN `C` OU UN `NA`");
    expect(adjudicationContract().requires.C).toContain("testsNotApplicable");
  });
});

describe("no entry point lets one through", () => {
  const prev = process.cwd();
  afterEach(() => process.chdir(prev));
  const cli = async (argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((s = "") => void out.push(String(s)));
    const error = vi.spyOn(console, "error").mockImplementation((s = "") => void err.push(String(s)));
    const code = await main(argv);
    log.mockRestore();
    error.mockRestore();
    return { code, out: out.join("\n"), err: err.join("\n") };
  };
  /** An audit whose C was recorded before the gate existed: cited, resolvable, unsupported. */
  const recorded = (id: string): AuditResult => {
    capture(REST);
    const audit = auditCaptures(root);
    const { file: f, line, selector, snippet } = itemOf(audit, id).evidence[0]!;
    audit.packAdjudication = {
      standard: "rgaa",
      criteria: [
        { id, status: "C", justification: "The chart is there.", citations: [{ file: f, line, selector, snippet }], findings: [], decidedBy: "agent" },
      ],
    };
    return audit;
  };

  it("the fold exits 1 on a refused page outcome, and carries the refusals in its JSON", async () => {
    capture(REST);
    writeSnapshot(root, wholeCapture("aide", DOM, { probes: without("1.4.12") }));
    const audit = auditCaptures(root);
    const it = itemOf(audit, "10.12");
    const at = anchorIn(it, REST);
    process.chdir(root);
    writeFileSync("audit.json", JSON.stringify(audit));
    writeFileSync(
      "adj.json",
      JSON.stringify(
        file([
          {
            ...it,
            verdict: "NC",
            findings: [{ file: at.file, line: at.line, selector: at.selector, snippet: at.snippet, message: "Cut.", normativeRef: "10.12.1" }],
            pages: { aide: { verdict: "C", justification: "Fine here.", citations: [anchorIn(it, "aide")] } },
          },
        ]),
      ),
    );
    const apply = ["verify", "--apply", "adj.json", "--in", "audit.json", "--out", "out"];
    const json = await cli([...apply, "--json"]);
    expect(json.code).toBe(1);
    expect(JSON.parse(json.out)).toMatchObject({ ok: false, rejected: 0, applied: 1, refusals: [{ criterion: "10.12", page: "aide" }] });
    const text = await cli([...apply, "--lang", "en"]);
    expect(text.code).toBe(1);
    expect(text.err).toContain("Pages left to assess");
    expect(text.err).toContain("10.12: test 10.12.1, page aide: not collected — probe:1.4.12");
  });

  it("two readers agreeing does not add the measure neither had: the trial withdraws the claim", async () => {
    const audit = recorded("4.12");
    process.chdir(root);
    writeFileSync("audit.json", JSON.stringify(audit));
    expect((await cli(["report", "--in", "audit.json", "--standard", "rgaa", "--out", "r", "--lang", "fr"])).code).toBe(0);
    writeFileSync("report.md", "# Report\n## 2. NC\n");
    const args = ["--report", "report.md", "--in", "audit.json", "--standard", "rgaa", "--lang", "fr"];
    await cli(["verify", ...args, "--max-verify", "0", "--out", "trial"]);
    const todo = JSON.parse(readFileSync("trial/VERIFY.todo.json", "utf8")) as { criteriaId: string; verdict: string; note: string }[];
    expect(todo.map((t) => t.criteriaId)).toEqual(["4.12"]);
    writeFileSync("verdicts.json", JSON.stringify(todo.map((t) => ({ ...t, verdict: "supported", note: "I agree." }))));

    const gate = await cli(["verify", "--apply", "verdicts.json", ...args]);
    expect(gate.code).toBe(1);
    expect(gate.err).toMatch(/4\.12 : .*4\.12\.1/);

    const pruned = await cli(["verify", "--apply", "verdicts.json", ...args, "--prune", "--out", "pruned"]);
    expect(pruned.code, pruned.err).toBe(0);
    const doc = JSON.parse(readFileSync("pruned/audit-latest.json", "utf8")) as ReturnType<typeof packAuditDocument>;
    const row = doc.criteria.find((c) => c.id === "4.12")!;
    expect(row.status).toBe("manual");
    expect(row.justification).toContain("que les preuves collectées n'étayent pas");
    expect(causes(row.refusals!)).toContain("not-collected");

    const summary = await cli(["verify", "--summary", "--verdicts", "verdicts.json", ...args, "--json"]);
    expect(JSON.parse(summary.out)).toMatchObject({ validated: false, gate: { ok: false }, claims: { c: { supported: 0, unsupported: 1 } } });
  });

  it("check fails on a recorded C the evidence does not support, and names it", async () => {
    const audit = recorded("7.5");
    process.chdir(root);
    writeFileSync("audit.json", JSON.stringify(audit));
    const r = await cli(["check", "--in", "audit.json", "--standard", "rgaa", "--require-rendered", "--lang", "en"]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/criterion 7\.5: recorded as conforming or not applicable, and the collected evidence does not support it/);
    const j = JSON.parse((await cli(["check", "--in", "audit.json", "--standard", "rgaa", "--require-rendered", "--json"])).out) as {
      refusals: VerdictRefusal[];
    };
    expect(causes(j.refusals)).toContain("test-unaccounted");
  });

  it("a ledger keeps what a verdict rests on, and its replay is gated like the fold", () => {
    const audit = collect();
    const it = {
      ...clears(itemOf(audit, "7.5"), CLICKED),
      citations: [{ ...anchorIn(itemOf(audit, "7.5"), CLICKED), tests: ["7.5.1", "7.5.2"] }],
      testsNotApplicable: { "7.5.3": "Nothing reports a progress." },
    };
    const entries = entriesFrom(file([it]), new Set(["7.5"]), audit.date, root);
    expect(entries[0]).toMatchObject({ testsNotApplicable: { "7.5.3": "Nothing reports a progress." } });
    const replay = () => {
      const rp = replayLedger(audit, mergeLedger(undefined, "rgaa", entries), { cwd: root, standard: "rgaa" });
      return applyAdjudication(audit, rp.adj, { cwd: root, residualReasons: rp.residualReasons });
    };
    expect(statusOf(replay().audit, "7.5")).toBe("C");
    rmSync(join(root, PAGES_DIR, CLICKED, "manifest.json"));
    expect(replay().rejectedCriteria).toEqual(["7.5"]);
  });
});
