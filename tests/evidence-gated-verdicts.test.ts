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
  resolveAdjudicationScope,
  withEvidenceGaps,
} from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { main } from "../src/cli.js";
import { buildCollection, outdatedPages, recheckCollection, requiredEvidence } from "../src/collection.js";
import { JOURNEYS_DIR } from "../src/journey.js";
import { SOURCES_PLACE } from "../src/human-overlay.js";
import { recordHumanVerdicts } from "../src/human-review.js";
import { type VerdictLedger, entriesFrom, mergeLedger, replayLedger } from "../src/ledger.js";
import { attributePages, derivePages, pageView, pagesOf } from "../src/pages.js";
import { renderPackReport } from "../src/report.js";
import { PAGES_DIR, type Snapshot } from "../src/snapshot.js";
import type { packAuditDocument } from "../src/standards/document.js";
import { derivePackResults, finalVerdicts, loadPack } from "../src/standards/index.js";
import type { AuditResult, JourneyRecord, VerdictRefusal, VerdictRefusalCause, ContextObservation } from "../src/types.js";
import { evidenceBase, evidenceGaps, refusalText, unsupportedVerdicts } from "../src/verdict-support.js";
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

describe("the place a verdict speaks of", () => {
  it("a page where nothing can be acted on is exempt for itself, never for the others", () => {
    const still = '<html lang="fr"><head><title>Mentions</title></head><body><main><h1>Mentions</h1>\n<div role="status">Version 12</div></main></body></html>';
    writeSnapshot(root, wholeCapture("mentions", still));
    // The journey clicked, and no message was ever seen.
    const audit = collect({ clicked: { probes: wholeProbes() } });
    const it = itemOf(audit, "7.5");
    const status = it.evidence.map((e) => ({ ...e })).find((e) => /role="status"/.test(e.snippet))!;
    const quiet = { ...status, file: join(root, PAGES_DIR, "mentions/dom.html"), line: 2, snippet: '<div role="status">', tests: it.testIds };
    for (const citations of [[quiet], [anchorIn(it, CLICKED), quiet]]) {
      const { refusals } = fold(audit, { ...clears(it), citations });
      expect(refusals.map((r) => [r.tests[0], r.cause])).toEqual(it.testIds!.map((t) => [t, "unobserved"]));
      expect(refusals.some((r) => r.page === "mentions")).toBe(false);
    }
    // Seen elsewhere, it stands; and so does the still page where the run has no other place.
    const said = collect();
    expect(fold(said, { ...clears(itemOf(said, "7.5")), citations: [quiet] }).refusals).toEqual([]);
    rmSync(join(root, PAGES_DIR), { recursive: true });
    writeSnapshot(root, wholeCapture("mentions", still));
    const only = auditCaptures(root);
    expect(fold(only, { ...clears(itemOf(only, "7.5")), citations: [quiet] }).refusals).toEqual([]);
  });

  it("a page ruled on its own answers for its captured states, as the run does", () => {
    const audit = collect({ clicked: { probes: without("1.4.12") } });
    writeSnapshot(root, wholeCapture("aide", DOM));
    const both = auditCaptures(root, [journey()]);
    const it = itemOf(both, "10.12");
    const at = anchorIn(it, "aide");
    const nc: AdjudicationItem = {
      ...it,
      verdict: "NC",
      justification: "The text is cut on the help page.",
      findings: [{ file: at.file, line: at.line, selector: at.selector, snippet: at.snippet, message: "The text is cut.", normativeRef: "10.12.1" }],
      pages: { [REST]: { verdict: "C", justification: "Nothing is cut here.", citations: [anchorIn(it, REST)] } },
    };
    const r = fold(both, nc);
    expect(r.refusals).toMatchObject([{ criterion: "10.12", page: CLICKED, state: "filtres#1", cause: "not-collected", artefact: "probe:1.4.12" }]);
    expect(r.audit.packAdjudication!.criteria.find((c) => c.id === "10.12")!.pages?.[REST]).toBeUndefined();
    expect(audit.scope.collection!.entries.find((e) => e.page === CLICKED)!.parent).toBe(REST);
  });

  // Another width of a page is recorded under an id of its own, at the same address: `pagesOf` calls it
  // a state of that page, and so does the evidence. The diagnostic itself names no parent for it.
  const NARROW = "ventes-600";
  const twoWidths = (narrow: Partial<Snapshot>, dom = DOM) => {
    writeSnapshot(root, wholeCapture(REST, dom));
    writeSnapshot(root, wholeCapture(NARROW, dom, narrow, { url: `https://example.test/${REST}`, viewport: { width: 1280, height: 600 } }));
    writeSnapshot(root, wholeCapture("aide", DOM));
    return auditCaptures(root);
  };
  const pageOutcome = (audit: AuditResult, id: string, page: string): AdjudicationItem => {
    const it = itemOf(audit, id);
    const at = anchorIn(it, "aide");
    return {
      ...it,
      verdict: "NC",
      justification: "It fails on the help page.",
      findings: [{ file: at.file, line: at.line, selector: at.selector, snippet: at.snippet, message: "It fails.", normativeRef: `${id}.1` }],
      pages: { [page]: { verdict: "C", justification: "Nothing is wrong here.", citations: [anchorIn(it, page)] } },
    };
  };

  it("a page ruled on its own answers for its other viewports, as the run does", () => {
    const audit = twoWidths({ probes: timedOut("1.4.12") });
    expect(pagesOf(audit).find((p) => p.id === NARROW)).toMatchObject({ kind: "page-state", parent: REST });
    expect(audit.scope.collection!.entries.find((e) => e.page === NARROW)!.parent).toBeUndefined();
    const gap = { criterion: "10.12", page: NARROW, state: "initial", cause: "timeout", artefact: "probe:1.4.12" };
    const r = fold(audit, pageOutcome(audit, "10.12", REST));
    expect(r.refusals).toMatchObject([gap]);
    expect(r.audit.packAdjudication!.criteria.find((c) => c.id === "10.12")!.pages?.[REST]).toBeUndefined();
    expect(fold(audit, clears(itemOf(audit, "10.12"), REST)).refusals).toMatchObject([gap]);
  });

  it("and keeps its C where each of them was measured", () => {
    const audit = twoWidths({});
    const r = fold(audit, pageOutcome(audit, "10.12", REST));
    expect(r.refusals).toEqual([]);
    expect(r.audit.packAdjudication!.criteria.find((c) => c.id === "10.12")!.pages?.[REST]).toMatchObject({ status: "C" });
  });

  it("the evidence of another viewport edited since is the evidence of its page", () => {
    const audit = twoWidths({});
    writeSnapshot(root, wholeCapture(NARROW, DOM.replace("Les ventes", "Des ventes"), {}, { url: `https://example.test/${REST}` }));
    expect([...outdatedPages({ ...audit, scope: { ...audit.scope, collection: recheckCollection(audit, root) } })]).toEqual([REST]);
  });

  it("another viewport is no journey: a page where nothing can be acted on stays exempt", () => {
    const still = '<html lang="fr"><head><title>Ventes</title></head><body><main><h1>Ventes</h1>\n<div role="status">Version 12</div></main></body></html>';
    const audit = twoWidths({}, still);
    const { pages, audit: now } = evidenceBase(audit, root);
    const gaps = evidenceGaps(now, "rgaa", "7.5.1", pages.find((e) => e.page === REST)!, { harvested: true });
    expect(gaps.missing).toEqual([]);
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
    // A person's verdict that names nobody is refused, and never handed to the agent.
    Object.assign(entries[0]!, { decidedBy: "human", auditor: { name: "-" } });
    expect(replay().rejectedCriteria).toEqual(["7.5"]);
    Object.assign(entries[0]!, { auditor: { name: "李" } });
    expect(replay().rejectedCriteria).toEqual([]);
    rmSync(join(root, PAGES_DIR, CLICKED, "manifest.json"));
    expect(replay().rejectedCriteria).toEqual(["7.5"]);
  });
});

describe("an adjudication limited to some pages answers for those pages", () => {
  /** `aide` and `ventes` hold the same document; the probe of 10.12 ran out of time on `aide`. */
  const two = (aide: Partial<Snapshot> = { probes: timedOut("1.4.12") }) => {
    capture(REST);
    writeSnapshot(root, wholeCapture("aide", DOM, aide));
    return auditCaptures(root);
  };
  const HUMAN = { decidedBy: "human" as const, auditor: { name: "Auditor One" } };
  const on = (audit: AuditResult, pages: string[], id = "10.12") =>
    buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root, pages }).find((i) => i.criteriaId === id)!;
  const ruleOn = (audit: AuditResult, pages: string[], item: AdjudicationItem) => {
    const adj = { ...file([item]), scope: { pages } };
    const r = applyAdjudication(audit, adj, { cwd: root });
    recordHumanVerdicts(audit, r.audit, adj, new Set([item.criteriaId].filter((id) => !r.rejectedCriteria.includes(id))), { cwd: root });
    return r;
  };
  const cells = (audit: AuditResult, id = "10.12") => {
    attributePages(audit, pagesOf(audit));
    return Object.fromEntries(
      derivePages(audit, pagesOf(audit)).map((p) => [p.id, finalVerdicts(pageView(audit, p), "rgaa", p.id).find((v) => v.id === id)!] as const),
    );
  };
  const statuses = (audit: AuditResult, id?: string) => Object.fromEntries(Object.entries(cells(audit, id)).map(([p, v]) => [p, v.status]));
  const entryOf = (audit: AuditResult, id = "10.12") => audit.packAdjudication!.criteria.find((c) => c.id === id)!;

  it("a C on one page is that page's: the other stays open, and so does the criterion", () => {
    const audit = two();
    const r = ruleOn(audit, [REST], { ...clears(on(audit, [REST]), REST), ...HUMAN });
    expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
    expect(r.issues.filter((i) => i.includes("10.12"))).toEqual([]);
    expect(r.applied).toBe(1);
    expect(statuses(r.audit)).toEqual({ [REST]: "C", aide: "manual" });
    expect(statusOf(r.audit, "10.12")).toBe("manual");
    expect(entryOf(r.audit)).toMatchObject({
      status: "manual",
      scope: [REST],
      pages: { [REST]: { status: "C", justification: expect.stringMatching(/^Every test/) } },
    });
    expect(entryOf(r.audit).justification).toMatch(/Ruled C on 1 page\(s\).*\(ventes\).*still to assess/);
    // The auditor answers for what they were shown, and for nothing else.
    expect(r.audit.humanReview!.records.at(-1)).toMatchObject({ reason: "Every test was checked on the page and in the state it opens." });
    expect(Object.keys(r.audit.humanReview!.records.at(-1)!.on)).toEqual([REST]);
    expect(cells(r.audit)[REST]!.human).toMatchObject({ state: "confirmed" });
    expect(finalVerdicts(r.audit, "rgaa").find((v) => v.id === "10.12")!.human).toMatchObject({ state: "partial", places: ["aide"] });
    expect(unsupportedVerdicts(r.audit, "rgaa", root).size).toBe(0);
    // The other page is still offered, whoever asks.
    expect(itemOf(r.audit, "10.12")).toBeDefined();
  });

  it("the pages ruled one after the other close the criterion, each on its own evidence", () => {
    const audit = two({});
    const first = ruleOn(audit, [REST], clears(on(audit, [REST]), REST)).audit;
    expect(statuses(first)).toEqual({ [REST]: "C", aide: "manual" });
    const r = ruleOn(first, ["aide"], { ...clears(on(first, ["aide"]), "aide"), ...HUMAN });
    expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
    expect(statuses(r.audit)).toEqual({ [REST]: "C", aide: "C" });
    expect(statusOf(r.audit, "10.12")).toBe("C");
    expect(entryOf(r.audit).scope).toBeUndefined();
    // A model's page is never put in the auditor's name, nor the criterion.
    expect(cells(r.audit)).toMatchObject({ [REST]: { decidedBy: "agent" }, aide: { decidedBy: "human", auditor: HUMAN.auditor } });
    expect(entryOf(r.audit).decidedBy).toBe("agent");
    expect(unsupportedVerdicts(r.audit, "rgaa", root).size).toBe(0);
  });

  /** The review of a change to what `ventes` is made of, by itself or limited further. */
  const changed = (audit: AuditResult, over: { pages?: string[] } = {}) => {
    const scope = resolveAdjudicationScope(audit, { ...over, criteria: ["10.12"], diff: { since: "main", changed: ["src/ventes.html"] } }, root);
    const item = buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root, ...scope }).find((i) => i.criteriaId === "10.12")!;
    const adj = { ...file([{ ...clears(item, REST), ...HUMAN }]), scope };
    const r = applyAdjudication(audit, adj, { cwd: root });
    recordHumanVerdicts(audit, r.audit, adj, new Set(["10.12"].filter((id) => !r.rejectedCriteria.includes(id))), { cwd: root });
    return { ...r, scope };
  };
  it.each([
    ["limited to a page as well", { pages: [REST] }],
    ["by itself", {}],
    ["limited to every page, when it reaches one", { pages: [REST, "aide"] }],
  ])("the review of a change %s answers for the pages it was shown", (_label, over) => {
    const audit = two({});
    audit.scope.pages!.find((p) => p.id === REST)!.sources = ["src/ventes.html"];
    const r = changed(audit, over);
    expect(r.scope.affectedPages).toEqual([REST]);
    expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
    expect(statuses(r.audit)).toEqual({ [REST]: "C", aide: "manual" });
    expect(statusOf(r.audit, "10.12")).toBe("manual");
    expect(Object.keys(r.audit.humanReview!.records.at(-1)!.on)).toEqual([REST]);
  });

  it("the review of a change that reaches every page answers for the whole audit", () => {
    const audit = two({});
    for (const p of audit.scope.pages!) p.sources = ["src/ventes.html"];
    const r = changed(audit);
    expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
    expect(statuses(r.audit)).toEqual({ [REST]: "C", aide: "C" });
    expect(statusOf(r.audit, "10.12")).toBe("C");
    expect(Object.keys(r.audit.humanReview!.records.at(-1)!.on).sort()).toEqual([SOURCES_PLACE, "aide", REST].sort());
  });

  it("a page cited through an element like it has its own outcome, and one with nothing of it is not applicable", () => {
    const audit = two({});
    writeSnapshot(
      root,
      wholeCapture("mentions", '<html lang="fr"><head><title>Mentions</title></head><body><main><h1>Mentions</h1><p>Texte.</p></main></body></html>'),
    );
    const three = auditCaptures(root);
    const open = on(three, ["aide", "mentions"], "6.1");
    const link = open.evidence.find((e) => e.file.includes("/aide/"))!;
    const r = ruleOn(three, ["aide", "mentions"], { ...clears(open), citations: [{ ...link, tests: open.testIds }] });
    expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
    expect(entryOf(r.audit, "6.1").pages).toMatchObject({ aide: { status: "C" } });
    expect(statuses(r.audit, "6.1")).toMatchObject({ aide: "C", [REST]: "manual" });
    expect(audit.scope.pages).toHaveLength(2);
  });

  it("a limited worklist shows the states of its pages, and their evidence is asked for", () => {
    const audit = collect({ clicked: { probes: timedOut("1.4.12") } });
    writeSnapshot(root, wholeCapture("aide", DOM));
    const all = auditCaptures(root, [journey()]);
    expect(resolveAdjudicationScope(all, { pages: [REST] }, root).pages).toEqual([OPENED, CLICKED, REST]);
    const r = ruleOn(all, [REST], clears(on(all, [REST]), REST));
    expect(r.refusals).toMatchObject([{ criterion: "10.12", page: CLICKED, cause: "timeout" }]);
    expect(statusOf(r.audit, "10.12")).toBe("manual");
    expect(audit.scope.collection).toBeDefined();
  });

  it("a page list that leaves nothing out is the whole audit, and its C is the run's", () => {
    const audit = two({});
    const r = ruleOn(audit, ["aide", REST], { ...clears(on(audit, ["aide", REST]), REST), ...HUMAN });
    expect(entryOf(r.audit)).toMatchObject({ status: "C" });
    expect(entryOf(r.audit).pages).toBeUndefined();
    expect(Object.keys(r.audit.humanReview!.records.at(-1)!.on).sort()).toEqual([SOURCES_PLACE, "aide", REST].sort());
  });

  it("a non-conformity found on one page is the criterion's, and a C given elsewhere keeps its page", () => {
    const audit = two({});
    const first = ruleOn(audit, [REST], clears(on(audit, [REST]), REST)).audit;
    const it = on(first, ["aide"]);
    const at = anchorIn(it, "aide");
    const r = ruleOn(first, ["aide"], {
      ...it,
      verdict: "NC",
      justification: "Cut.",
      findings: [{ file: at.file, line: at.line, selector: at.selector, snippet: at.snippet, message: "The text is cut.", normativeRef: "10.12.1" }],
    });
    expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
    expect(statusOf(r.audit, "10.12")).toBe("NC");
    expect(statuses(r.audit)).toEqual({ [REST]: "C", aide: "NC" });
  });

  describe("and the ledger keeps them all", () => {
    /** Rule, record as the CLI does, and write the ledger down. */
    const record = (ledger: VerdictLedger | undefined, audit: AuditResult, pages: string[] | undefined, item: AdjudicationItem) => {
      const adj = { ...file([item]), ...(pages ? { scope: { pages } } : {}) };
      const r = applyAdjudication(audit, adj, { cwd: root });
      expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
      const fresh = entriesFrom(adj, new Set([item.criteriaId]), "2026-01-01", root, pagesOf(audit));
      return { audit: r.audit, ledger: JSON.parse(JSON.stringify(mergeLedger(ledger, "rgaa", fresh))) as VerdictLedger };
    };
    const replay = (ledger: VerdictLedger, audit = auditCaptures(root)) => {
      const rp = replayLedger(audit, ledger, { cwd: root, standard: "rgaa" });
      const r = applyAdjudication(audit, rp.adj, { cwd: root, residualReasons: rp.residualReasons, withdrawn: rp.withdrawn, reopen: rp.reopen });
      expect(r.rejectedCriteria, r.issues.join("\n")).toEqual([]);
      return { ...rp, audit: r.audit };
    };
    const titled = (name: string, text = "Les ventes") => DOM.replace("<title>Ventes", `<title>${name}`).replace("Les ventes", text);
    const cite = (it: AdjudicationItem, page: string): AdjudicationItem => {
      const at = it.evidence.find((e) => e.file.includes(`/${page}/`))!;
      return { ...it, verdict: "C", justification: `The title names ${page}.`, citations: [{ ...at, tests: it.testIds }] };
    };
    const titles = () => {
      writeSnapshot(root, wholeCapture(REST, titled("Ventes")));
      writeSnapshot(root, wholeCapture("aide", titled("Aide")));
      return auditCaptures(root);
    };

    it.each([
      ["10.12", () => two({}), (it: AdjudicationItem, page: string) => clears(it, page)],
      ["8.6", titles, cite],
    ] as const)("%s ruled page after page replays as it was ruled, with who ruled each", (id, made, rule) => {
      const audit = made();
      const one = record(undefined, audit, [REST], rule(on(audit, [REST], id), REST));
      expect(statuses(replay(one.ledger).audit, id)).toEqual({ [REST]: "C", aide: "manual" });
      expect(statusOf(replay(one.ledger).audit, id)).toBe("manual");

      const both = record(one.ledger, one.audit, ["aide"], { ...rule(on(one.audit, ["aide"], id), "aide"), ...HUMAN });
      expect(statusOf(both.audit, id)).toBe("C");
      const r = replay(both.ledger);
      expect(r.stale).toEqual([]);
      expect(r.stalePages).toEqual([]);
      expect(statuses(r.audit, id)).toEqual({ [REST]: "C", aide: "C" });
      expect(statusOf(r.audit, id)).toBe("C");
      // As live: a model's page is not the auditor's, nor the other way round.
      expect(entryOf(r.audit, id).decidedBy).toBe(entryOf(both.audit, id).decidedBy);
      expect(cells(r.audit, id)).toMatchObject({ [REST]: { decidedBy: "agent" }, aide: { decidedBy: "human", auditor: HUMAN.auditor } });
    });

    it("the latest verdict on a page wins, and takes nothing from the others", () => {
      const audit = titles();
      const one = record(undefined, audit, [REST], cite(on(audit, [REST], "8.6"), REST));
      const both = record(one.ledger, one.audit, ["aide"], cite(on(one.audit, ["aide"], "8.6"), "aide"));
      const again = record(both.ledger, audit, [REST], { ...cite(on(audit, [REST], "8.6"), REST), justification: "Read again." });
      const pages = again.ledger.entries.find((e) => e.criteriaId === "8.6")!.pages!;
      expect(pages[REST]!.justification).toBe("Read again.");
      expect(pages.aide!.justification).toBe("The title names aide.");
      expect(statusOf(replay(again.ledger).audit, "8.6")).toBe("C");
      // An abstention on a page takes back what was said of it, and of it alone.
      const open = record(both.ledger, audit, ["aide"], {
        ...on(audit, ["aide"], "8.6"),
        verdict: "manual",
        reason: "undecidable",
        justification: "Not sure any more.",
        findings: [],
      });
      expect(statuses(replay(open.ledger).audit, "8.6")).toEqual({ [REST]: "C", aide: "manual" });
    });

    it("who ruled a page is held like who ruled the criterion", () => {
      const audit = titles();
      const one = record(undefined, audit, [REST], cite(on(audit, [REST], "8.6"), REST));
      one.ledger.entries[0]!.pages![REST]!.decidedBy = "human";
      const rp = replayLedger(audit, one.ledger, { cwd: root, standard: "rgaa" });
      expect(applyAdjudication(audit, rp.adj, { cwd: root }).issues.join()).toContain('page ventes: decidedBy must be "agent", or "human" with its auditor');
    });

    it("a page ruled on what its auditor observed beyond the captures replays with it", () => {
      // The probe of 10.12 ran out of time on `aide`: only a person's own observation settles it there.
      const audit = two();
      const one = record(undefined, audit, [REST], clears(on(audit, [REST]), REST));
      const both = record(one.ledger, one.audit, ["aide"], {
        ...clears(on(one.audit, ["aide"]), "aide"),
        ...HUMAN,
        complementaryEvidence: "Spacing raised by hand in the browser.",
      });
      const r = replay(both.ledger);
      expect(statuses(r.audit)).toEqual({ [REST]: "C", aide: "C" });
      // What a person observed on one page says nothing for the model's verdict on the criterion, live or replayed.
      expect([both.audit, r.audit].map((a) => statusOf(a, "10.12"))).toEqual(["manual", "manual"]);
      // Then the model's page again: the auditor's observation stays theirs.
      const third = record(both.ledger, one.audit, [REST], clears(on(audit, [REST]), REST));
      expect(cells(replay(third.ledger).audit)).toMatchObject({ [REST]: { decidedBy: "agent" }, aide: { decidedBy: "human", auditor: HUMAN.auditor } });
      expect(statuses(replay(third.ledger).audit)).toEqual({ [REST]: "C", aide: "C" });
    });

    it("a page that changed is asked again, and the other stands", () => {
      const audit = titles();
      const one = record(undefined, audit, [REST], cite(on(audit, [REST], "8.6"), REST));
      const both = record(one.ledger, one.audit, ["aide"], cite(on(one.audit, ["aide"], "8.6"), "aide"));
      writeSnapshot(root, wholeCapture("aide", titled("Aide et contact")));
      const r = replay(both.ledger);
      expect(r.stalePages).toEqual([{ criterion: "8.6", page: "aide" }]);
      expect(statuses(r.audit, "8.6")).toEqual({ [REST]: "C", aide: "manual" });
      expect(statusOf(r.audit, "8.6")).toBe("manual");
      writeSnapshot(root, wholeCapture(REST, titled("Accueil")));
      expect(replay(both.ledger).stale).toContain("8.6");
    });

    it("a verdict on the whole audit stands beside a page ruled again, and gives way to a failure found there", () => {
      const audit = titles();
      const all = record(undefined, audit, undefined, {
        ...cite(itemOf(audit, "8.6"), REST),
        citations: [REST, "aide"].map((p) => cite(itemOf(audit, "8.6"), p).citations![0]!),
      });
      const again = record(all.ledger, audit, ["aide"], cite(on(audit, ["aide"], "8.6"), "aide"));
      expect(statusOf(replay(again.ledger).audit, "8.6")).toBe("C");
      // The page that was ruled again holds by itself when the rest has changed.
      writeSnapshot(root, wholeCapture(REST, titled("Accueil")));
      const later = replay(again.ledger);
      expect(statuses(later.audit, "8.6")).toEqual({ [REST]: "manual", aide: "C" });
      writeSnapshot(root, wholeCapture(REST, titled("Ventes")));

      const it = on(audit, ["aide"], "8.6");
      const { file: f, line, selector, snippet } = cite(it, "aide").citations![0] as Evidence;
      const failed = record(all.ledger, audit, ["aide"], {
        ...it,
        verdict: "NC",
        justification: "Wrong.",
        findings: [{ file: f, line, selector, snippet, message: "Names another page.", normativeRef: "8.6.1" }],
      });
      expect(statusOf(replay(failed.ledger).audit, "8.6")).toBe("NC");
      // A C on another page does not take the failure back.
      const beside = record(failed.ledger, audit, [REST], cite(on(audit, [REST], "8.6"), REST));
      expect(beside.ledger.entries.find((e) => e.criteriaId === "8.6")).toMatchObject({ verdict: "NC", pages: { [REST]: { status: "C" } } });
      expect(statuses(replay(beside.ledger).audit, "8.6").aide).toBe("NC");
      // A C on the page that failed does, as it does live.
      const mended = record(beside.ledger, audit, ["aide"], cite(on(audit, ["aide"], "8.6"), "aide"));
      expect(mended.ledger.entries.find((e) => e.criteriaId === "8.6")).toMatchObject({
        verdict: "manual",
        pages: { [REST]: { status: "C" }, aide: { status: "C" } },
      });
    });
  });

  it("the WCAG core, which keeps no outcome page by page, takes no C from a limited worklist", () => {
    const audit = two({});
    const scope = { pages: [REST] };
    const it = buildAdjudicationWorklist(audit, { standard: "wcag", cwd: root, ...scope }).find((i) => i.evidence.length > 0)!;
    const r = applyAdjudication(audit, { ...file([clears(it, REST)], "wcag"), scope }, { cwd: root });
    expect(r.rejectedCriteria).toContain(it.criteriaId);
    expect(r.issues.join("\n")).toMatch(/answers for every page of the audit, and this worklist is limited to ventes/);
  });
});
