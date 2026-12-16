// The cases of the trap catalogue's `chain` that no single page shows: a ruling and the pages it
// answers for, a verdict replayed, a claim and the evidence it brings (tests/rgaa-golden.test.ts runs
// them). Every capture is synthetic, and every answer a script's.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AdjudicationFile,
  type AdjudicationItem,
  admitAdjudication,
  applyAdjudication,
  buildAdjudicationWorklist,
  resolveAdjudicationScope,
} from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { buildCollection } from "../src/collection.js";
import { recordHumanVerdicts } from "../src/human-review.js";
import { entriesFrom, mergeLedger, replayLedger } from "../src/ledger.js";
import { attributePages, derivePages, pageView, pagesOf } from "../src/pages.js";
import { type El, parseHtml } from "../src/parse/html.js";
import { pruneRefuted } from "../src/refute.js";
import { renderPackReportDocuments } from "../src/report.js";
import { applySecondReading, buildSecondReading, type RawDecision } from "../src/second-reading.js";
import { PAGES_DIR, type Snapshot } from "../src/snapshot.js";
import { finalVerdicts, loadPack } from "../src/standards/index.js";
import type { AuditResult, Finding, JourneyRecord } from "../src/types.js";
import { buildWorklist } from "../src/verify.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";
import { AUDITOR_ONE, BY_HAND, answered, firstLine, only, proposedAudit, review, rowOf } from "./reviewed-audit.js";

/** `right`: the product does what the catalogue expects. `control`: the counter-example holds. */
export interface ChainCheck {
  right: () => boolean;
  control: () => boolean;
}

const roots: string[] = [];
export const removeProjects = () => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
};
const folder = (): string => {
  const root = mkdtempSync(join(tmpdir(), "u11y-chain-"));
  roots.push(root);
  return root;
};

interface Project {
  root: string;
  audit: AuditResult;
}
// One element a line: a snippet goes to the end of its line, and the heading is no part of the title.
const html = (name: string, h1 = name, more = "") =>
  `<html lang="fr"><head>\n<title>${name}</title>\n</head><body><main>\n<h1>${h1}</h1>\n<p>Ouvert du mardi au samedi.</p>${more}</main></body></html>`;
const project = (captures: Snapshot[], journeys: JourneyRecord[] = []): Project => {
  const root = folder();
  for (const c of captures) writeSnapshot(root, c);
  return { root, audit: auditCaptures(root, journeys) };
};
const horaires = () => project(["horaires", "agenda"].map((id) => wholeCapture(id, html(id))));

const item = ({ root, audit }: Project, id: string, pages?: string[]): AdjudicationItem =>
  buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root, reopen: [id], ...(pages ? { pages } : {}) }).find((i) => i.criteriaId === id)!;
const on = (it: AdjudicationItem, page: string) => it.evidence.find((e) => e.file.includes(`/${page}/`))!;
const clears = (it: AdjudicationItem, page: string): AdjudicationItem => ({
  ...it,
  verdict: "C",
  justification: `Every test was checked on ${page}.`,
  citations: [{ ...on(it, page), tests: it.testIds }],
});
const fails = (it: AdjudicationItem, page: string): AdjudicationItem => {
  const { file, line, selector, snippet } = on(it, page);
  return {
    ...it,
    verdict: "NC",
    justification: `It fails on ${page}.`,
    findings: [{ file, line, selector, snippet, message: `It fails on ${page}.`, normativeRef: it.testIds![0]! }],
  };
};
const fileOf = (it: AdjudicationItem, scope?: AdjudicationFile["scope"]): AdjudicationFile =>
  ({
    tool: "ultra11y",
    kind: "adjudication",
    schemaVersion: 2,
    standard: "rgaa",
    auditDate: "2026-01-01",
    ...(scope ? { scope } : {}),
    items: [it],
  }) as AdjudicationFile;
/** The ruling folded, what the ledger keeps of it, and the audit it leaves. */
const fold = ({ root, audit }: Project, it: AdjudicationItem, scope?: AdjudicationFile["scope"]) => {
  const adj = fileOf(it, scope);
  const r = applyAdjudication(audit, adj, { cwd: root, reopen: [it.criteriaId] });
  const accepted = !r.rejectedCriteria.includes(it.criteriaId);
  return { ...r, accepted, entries: accepted ? entriesFrom(adj, new Set([it.criteriaId]), "2026-01-01", root, pagesOf(audit)) : [] };
};
/** The status of a criterion on one page. */
const onPage = (from: AuditResult, page: string, id: string) => {
  const audit = structuredClone(from);
  attributePages(audit, pagesOf(audit));
  const view = derivePages(audit, pagesOf(audit)).find((p) => p.id === page)!;
  return finalVerdicts(pageView(audit, view), "rgaa", page).find((v) => v.id === id)!;
};

/** One page captured at two sizes, the second one measured or not: is its C refused, and for that? */
const twoSizes = (spacing: "measured" | "timed out") => {
  const probed = wholeProbes().probed!;
  const cut = wholeProbes({
    probed: probed.filter((sc) => sc !== "1.4.12"),
    skipped: [{ sc: "1.4.12", why: "the probe budget of 20000ms ran out after 3 of the 40 focusable elements" }],
  });
  const p = project([
    wholeCapture("horaires", html("horaires")),
    wholeCapture("horaires-600", html("horaires"), spacing === "measured" ? {} : { probes: cut }, {
      url: "https://example.test/horaires",
      viewport: { width: 1280, height: 600 },
    }),
    wholeCapture("agenda", html("agenda")),
  ]);
  const { accepted, refusals } = fold(p, clears(item(p, "10.12", ["horaires"]), "horaires"), { pages: ["horaires"] });
  return { accepted, missing: refusals.some((r) => r.page === "horaires-600" && r.cause === "timeout") };
};

/** A C of 4.8 once the button of the chart was pressed: the table it names shows, or stays hidden. */
const chartOpened = (table: "shown" | "hidden") => {
  const here = { url: "https://example.test/prets", title: "Prêts", focus: "<body>" };
  const chart = `<svg id="courbe" role="group" aria-label="Prêts"><g id="t1" role="button" tabindex="0" aria-label="T1 : 120 prêts"></g></svg><button id="chiffres" aria-controls="donnees">Données</button><table id="donnees"${table === "hidden" ? " hidden" : ""}><tr><th>T1</th><td>120</td></tr></table>`;
  const capture = wholeCapture(
    "prets-01",
    html("Prêts", "Prêts", chart),
    {
      probes: wholeProbes({
        contexts: [{ journey: "prets", step: 1, action: "activation", selector: "button#chiffres", by: "", name: "", before: here, after: here }],
      }),
    },
    { runner: "journey", url: here.url, journey: { name: "prets", step: 1, action: "click", keyboard: true } },
  );
  // What `scan` measures of each element: without it, nothing says that the table is displayed.
  const hidden = new Set(["table", "tbody", "tr", "th", "td"]);
  capture.styles!.entries = capture.styles!.entries.map((e) => ({
    ...e,
    css: { display: table === "hidden" && hidden.has(e.tag) ? "none" : "block", visibility: "visible", opacity: "1" },
  }));
  const p = project(
    [capture],
    [{ name: "prets", file: "prets.json", keyboard: true, status: "done", steps: [{ n: 1, action: "click", label: "", status: "done", page: "prets-01" }] }],
  );
  const it = item(p, "4.8");
  return fold(p, {
    ...it,
    verdict: "C",
    justification: "The table beside the chart holds the same figures.",
    citations: [{ ...it.evidence.find((e) => e.selector === "svg#courbe")!, tests: ["4.8.1", "4.8.2"] }],
    testsNotApplicable: Object.fromEntries(it.testIds!.filter((t) => !["4.8.1", "4.8.2"].includes(t)).map((t) => [t, "Not asked here."])),
  }).refusals.some((r) => r.artefact === "interaction");
};

/** A title ruled relevant beside one heading: does it still hold beside another? */
const replayedBeside = (before: string, after: string): boolean => {
  const p = project([wholeCapture("facture", html("Espace personnel", before))]);
  const ledger = mergeLedger(undefined, "rgaa", fold(p, clears(item(p, "8.6"), "facture")).entries);
  if (ledger.entries.length !== 1) throw new Error("the verdict was not recorded");
  writeSnapshot(p.root, wholeCapture("facture", html("Espace personnel", after)));
  return replayLedger(auditCaptures(p.root), ledger, { cwd: p.root, standard: "rgaa" }).fresh.includes("8.6");
};

/** 1.1 fails on the home page by the engine. A person who read the contact page leaves it open. */
const abstained = (): Project => {
  const p = proposedAudit();
  roots.push(p.root);
  const adj = fileOf(
    {
      ...item(p, "1.1"),
      verdict: "manual",
      reason: "undecidable",
      justification: BY_HAND,
      decidedBy: "human",
      auditor: AUDITOR_ONE,
    } as AdjudicationItem,
    { criteria: ["1.1"] },
  );
  const r = applyAdjudication(p.audit, adj, { cwd: p.root });
  recordHumanVerdicts(p.audit, r.audit, adj, new Set(["1.1"]), { cwd: p.root });
  return { root: p.root, audit: r.audit };
};

/** 8.6 fails on the first page by a model; a person then reviews the second one alone. */
const reviewed = (failingPage: "horaires" | "agenda") => {
  const p = horaires();
  const draft = { root: p.root, audit: fold(p, fails(item(p, "8.6"), "horaires")).audit };
  const r = review(
    draft.audit,
    draft.root,
    () => {
      const { findings } = fails(item(draft, "8.6"), failingPage);
      return { decision: "revised", reason: BY_HAND, revision: { verdict: "NC", justification: BY_HAND, findings } };
    },
    { scope: { criteria: ["8.6"], pages: ["agenda"] } },
  );
  return {
    ...r,
    says: rowOf(r.audit, "8.6")
      .occurrences.map((f) => f.message)
      .sort(),
  };
};

/** 12.1 ruled for the whole site by a person, the criterion being open before. */
const missingRuled = () => {
  const { root, audit } = proposedAudit();
  roots.push(root);
  const citations = [{ file: `${PAGES_DIR}/accueil/dom.html`, line: 1, selector: "html", snippet: firstLine(root, "accueil").slice(0, 50) }];
  const revision = { verdict: "NC", justification: BY_HAND, siteWide: "12.1.1", citations };
  return {
    before: rowOf(audit, "12.1"),
    after: rowOf(review(audit, root, only({ "12.1": { decision: "revised", reason: BY_HAND, revision } })).audit, "12.1"),
  };
};

/** The review of a change that reaches the first page, or both: the status of the second one. */
const changeReviewed = (reaches: string[]) => {
  const p = horaires();
  for (const s of p.audit.scope.pages!) if (reaches.includes(s.id)) s.sources = ["src/gabarit.html"];
  const scope = resolveAdjudicationScope(p.audit, { criteria: ["8.6"], diff: { since: "main", changed: ["src/gabarit.html"] } }, p.root);
  const it = buildAdjudicationWorklist(p.audit, { standard: "rgaa", cwd: p.root, ...scope }).find((i) => i.criteriaId === "8.6")!;
  const r = fold(p, clears(it, "horaires"), scope);
  return { accepted: r.accepted, first: onPage(r.audit, "horaires", "8.6").status, second: onPage(r.audit, "agenda", "8.6").status };
};

/** Two pages ruled one after the other, then replayed from the ledger. */
const replayedPages = (...ruled: string[]) => {
  const p = horaires();
  let now = p.audit;
  let ledger = mergeLedger(undefined, "rgaa", []);
  for (const page of ruled) {
    const r = fold({ root: p.root, audit: now }, clears(item({ root: p.root, audit: now }, "8.6", [page]), page), { pages: [page] });
    now = r.audit;
    ledger = mergeLedger(ledger, "rgaa", r.entries);
  }
  const fresh = auditCaptures(p.root);
  const rp = replayLedger(fresh, ledger, { cwd: p.root, standard: "rgaa" });
  const { audit } = applyAdjudication(fresh, rp.adj, { cwd: p.root, residualReasons: rp.residualReasons, withdrawn: rp.withdrawn, reopen: rp.reopen });
  return ["horaires", "agenda"].map((page) => onPage(audit, page, "8.6").status).join(" ");
};

/** The first page fails; then something is said of the second one, or of the first one again. */
const ruledAfterFailure = (page: "horaires" | "agenda") => {
  const p = horaires();
  const first = { root: p.root, audit: fold(p, fails(item(p, "8.6", ["horaires"]), "horaires"), { pages: ["horaires"] }).audit };
  const open = { ...item(first, "8.6", [page]), verdict: "manual" as const, reason: "undecidable" as const, justification: "Not settled.", findings: [] };
  return onPage(fold(first, open, { pages: [page] }).audit, "horaires", "8.6").status;
};

/** A C of 8.8 on a page that declares no language change: on what the file brings, or on the page. */
const broughtEvidence = () => {
  const root = folder();
  writeFileSync(join(root, "page.html"), `<!doctype html>${html("Horaires")}`);
  const p = { root, audit: runAudit({ inputs: [join(root, "page.html")] }) };
  const invented = { file: "-", line: 1, selector: "title", snippet: "<title>Horaires</title>", note: "invented" };
  const adj = fileOf({
    ...item(p, "8.8"),
    evidence: [invented],
    evidenceComplete: true,
    verdict: "C",
    justification: "Read.",
    citations: [{ ...invented, tests: item(p, "8.8").testIds }],
  } as AdjudicationItem);
  admitAdjudication(adj, p.audit, { cwd: root });
  return applyAdjudication(p.audit, adj, { cwd: root }).rejectedCriteria.includes("8.8");
};

/** « No second navigation system on the whole site », said from some pages or from all of them. */
const missingEverywhere = (pages?: string[]) => {
  const p = horaires();
  const it = item(p, "12.1", pages);
  const cited = it.evidence[0] ?? item(p, "8.6").evidence[0]!;
  return fold(
    p,
    { ...it, verdict: "NC", siteWide: "12.1.1", justification: "No second navigation system.", findings: [], citations: [cited] },
    pages ? { pages } : undefined,
  ).accepted;
};

// ---- a verdict beside another one, on another page or in another state ---------------------

const withPages = (it: AdjudicationItem, pages: Record<string, object>): AdjudicationItem => ({ ...it, pages }) as unknown as AdjudicationItem;
/** A site of one page a letter. */
const letters = (...ids: string[]) => project(ids.map((id) => wholeCapture(id, html(id))));
/** A second reader who upholds the whole draft, but for what is said of one criterion. */
const readAgain = ({ root, audit }: Project, id: string, decide: (found: { id: string; file: string }[]) => RawDecision[]): AuditResult => {
  const { file } = buildSecondReading(audit, { standard: "rgaa", cwd: root });
  const evidence = [on(item({ root, audit }, "8.6"), pagesOf(audit)[0]!.id)];
  for (const e of file.entries)
    e.decisions =
      e.criterion === id
        ? decide(e.proposal.findings)
        : [
            {
              cells: [`rgaa:${e.criterion}.*@*`],
              findings: e.proposal.findings.map((f) => f.id),
              decision: "confirmed",
              reason: "It holds.",
              evidence,
            },
          ];
  return applySecondReading(audit, file, { cwd: root }).audit;
};
const findingOn = (p: Project, page: string) => fails(item(p, "8.6"), page).findings![0]!;
const leftOpen = (p: Project): RawDecision => ({
  cells: ["rgaa:8.6.*@*"],
  decision: "revised",
  reason: "Nothing settles it.",
  evidence: [on(item(p, "8.6"), "a")],
  revision: { verdict: "manual", reason: "undecidable" },
});

/** One link charged twice, for its words and for its picture; some of it is then refuted. */
const refutedBeside = (...refuted: string[]) => {
  const p = project([wholeCapture("accueil", html("Accueil", "Accueil", '\n<p><a id="plan" href="/plan">ici</a></p>\n'))]);
  const said = fails(item(p, "6.1"), "accueil");
  const [one] = said.findings!;
  const both = [
    { ...one!, message: "The link does not say where it goes.", normativeRef: "6.1.1" },
    { ...one!, message: "The vector image of the link has no alternative.", normativeRef: "6.1.5" },
  ];
  const { audit } = fold(p, { ...said, findings: both });
  const { report, annex } = renderPackReportDocuments(audit, loadPack("rgaa"), "en");
  const answers = buildWorklist(`${report}\n${annex}`, "rgaa", Number.POSITIVE_INFINITY).map((i) => ({
    ...i,
    verdict: refuted.some((r) => i.claim.includes(r)) ? ("refuted" as const) : ("supported" as const),
    note: "Read again.",
  }));
  const left = finalVerdicts(pruneRefuted(audit, "rgaa", answers, "en", [], p.root).audit, "rgaa").find((v) => v.id === "6.1")!;
  return { status: left.status, says: left.occurrences.map((f: Finding) => f.message).join() };
};

/** The title of one page fails. The second reader leaves the criterion open, and says this of the finding. */
const openOver = (finding: "confirmed" | "revised") => {
  const p = letters("a", "b");
  const draft = { root: p.root, audit: fold(p, fails(item(p, "8.6"), "a")).audit };
  const read = readAgain(draft, "8.6", (found) => [
    leftOpen(p),
    { findings: found.map((f) => f.id), decision: finding, reason: "Read again.", evidence: [on(item(p, "8.6"), "a")] },
  ]);
  return rowOf(read, "8.6").status;
};

/** 8.6 fails on the first page, and on the second one in what was said of that page alone. */
const failedByPage = (): Project => {
  const p = letters("a", "b");
  const { justification, findings } = fails(item(p, "8.6"), "b");
  return { root: p.root, audit: fold(p, withPages(fails(item(p, "8.6"), "a"), { b: { verdict: "NC", justification, findings } })).audit };
};
/** The findings of these pages are withdrawn, and the criterion is left open. */
const withdrawnOn = (...pages: string[]) => {
  const p = failedByPage();
  const read = readAgain(p, "8.6", (found) => [
    {
      findings: found.filter((f) => pages.some((page) => f.file.includes(`/${page}/`))).map((f) => f.id),
      decision: "revised",
      reason: "It is right.",
      evidence: [on(item(p, "8.6"), "a")],
    },
    leftOpen(p),
  ]);
  return rowOf(read, "8.6").status;
};

/** 8.6 fails on the first page and was cleared on the two others. A second reader then says this. */
const clearedBeside = (then: (p: Project, found: string[]) => RawDecision[]) => {
  const p = letters("a", "b", "c");
  const cleared = (page: string) => {
    const { verdict, justification, citations } = clears(item(p, "8.6"), page);
    return { verdict, justification, citations };
  };
  const draft = { root: p.root, audit: fold(p, withPages(fails(item(p, "8.6"), "a"), { b: cleared("b"), c: cleared("c") })).audit };
  const read = readAgain(draft, "8.6", (found) =>
    then(
      draft,
      found.map((f) => f.id),
    ),
  );
  return (page: string) => onPage(read, page, "8.6").status;
};
const failureAdded = () =>
  clearedBeside((p, findings) => [
    { findings, decision: "confirmed", reason: "It is wrong.", evidence: [on(item(p, "8.6"), "a")] },
    {
      cells: ["rgaa:8.6.*@*"],
      decision: "revised",
      reason: "The second page fails too.",
      evidence: [on(item(p, "8.6"), "b")],
      revision: { verdict: "NC", findings: [findingOn(p, "b")] },
    },
  ]);
const pageDoubted = () =>
  clearedBeside((p, findings) => [
    { cells: ["rgaa:8.6.*@a:initial", "rgaa:8.6.*@c:initial"], findings, decision: "confirmed", reason: "It holds.", evidence: [on(item(p, "8.6"), "c")] },
    { cells: ["rgaa:8.6.*@b:initial"], decision: "undecided", reason: "The title may be the one of the section." },
  ]);

/** « No image here », said of a page without a citation, while its narrow state shows this. */
const absentBeside = (narrow: string) => {
  const p = project([wholeCapture("accueil", html("Accueil")), wholeCapture("accueil-320", html("Accueil", "Accueil", narrow))]);
  p.audit.scope.pages = p.audit.scope.pages!.map((s) => (s.id === "accueil-320" ? { ...s, parent: "accueil", kind: "page-state" as const } : s));
  const open = { ...item(p, "1.3"), verdict: "manual" as const, reason: "undecidable" as const, justification: "Not settled." };
  return fold(p, withPages(open, { accueil: { verdict: "NA", justification: "No image here." } })).accepted;
};

/** Two pages of one address, and the state a step of a journey opened there. Its failure is given to
 *  which of them? */
const chargedTo = (pages: Record<string, Partial<Snapshot["meta"]>>, state: Partial<Snapshot["meta"]>): string[] => {
  const id = "payer-01-click";
  const journey = { name: "payer", step: 1, action: "click", keyboard: true } as const;
  const p = project(
    [
      ...Object.entries(pages).map(([page, meta]) => wholeCapture(page, html(page), {}, meta)),
      wholeCapture(id, html("Paiement"), {}, { ...state, runner: "journey", journey }),
    ],
    [{ name: "payer", file: "payer.json", keyboard: true, status: "done", steps: [{ n: 1, action: "click", label: "", status: "done", page: id }] }],
  );
  const { audit } = fold(p, fails(item(p, "8.6"), id));
  return Object.keys(pages).filter((page) => onPage(audit, page, "8.6").status === "NC");
};
const ROUTES = { panier: { url: "https://example.test/#/panier" }, paiement: { url: "https://example.test/#/paiement" } };
const SESSIONS = { visiteur: { url: "https://example.test/compte", auth: false }, membre: { url: "https://example.test/compte", auth: true } };

/** A ruling recorded, then read back over the same pages captured again. */
const replayedOver = (captures: Snapshot[], p: Project, it: AdjudicationItem): AuditResult => {
  const ledger = mergeLedger(undefined, "rgaa", fold(p, it).entries);
  if (ledger.entries.length !== 1) throw new Error("the verdict was not recorded");
  for (const c of captures) writeSnapshot(p.root, c);
  const now = auditCaptures(p.root);
  const r = replayLedger(now, ledger, { cwd: p.root, standard: "rgaa" });
  return applyAdjudication(now, r.adj, { cwd: p.root, residualReasons: r.residualReasons, withdrawn: r.withdrawn, reopen: r.reopen }).audit;
};
/** « No second navigation system », recorded, then read back once the pages hold this as well. */
const missingThen = (more: string) => {
  const captures = (extra: string) => ["a", "b"].map((id) => wholeCapture(id, html(id, id, `<nav aria-label="Menu"><a href="/a">a</a></nav>${extra}`)));
  const p = project(captures(""));
  const it = item(p, "12.1");
  const said = { ...it, verdict: "NC" as const, siteWide: "12.1.1", justification: "No second navigation system.", findings: [], citations: [it.evidence[0]!] };
  return rowOf(replayedOver(captures(more), p, said), "12.1").status;
};
/** « No link on this page », recorded, then read back once the page holds this. */
const pageWithoutLinkThen = (more: string) => {
  const captures = (extra: string) => [wholeCapture("a", html("a", "a", '<a href="/plan">Plan du site</a>')), wholeCapture("b", html("b", "b", extra))];
  const p = project(captures(""));
  const it = item(p, "6.1");
  const { justification, citations } = clears(it, "a");
  const nowhere = { verdict: "NA", justification: "No link on this page.", citations: [{ ...on(item(p, "8.6"), "b"), tests: it.testIds }] };
  const said = withPages({ ...it, verdict: "C", justification, citations }, { b: nowhere });
  const audit = replayedOver(captures(more), p, said);
  return ["a", "b"].map((page) => onPage(audit, page, "6.1").status).join(" ");
};

/** « Missing from the whole site », said from a source file while the sample declares these pages. */
const missingUncaptured = (...sample: string[]) => {
  const root = folder();
  writeFileSync(join(root, "menu.html"), `<!doctype html>${html("Menu", "Menu", '<nav aria-label="Menu"><a href="/a">a</a></nav>')}`);
  const audit = runAudit({ inputs: [join(root, "menu.html")] });
  if (sample.length) {
    audit.scope.sample = { pages: sample.map((id) => ({ id, name: id, url: `https://example.test/${id}` })) } as AuditResult["scope"]["sample"];
    audit.scope.collection = buildCollection(audit, root);
  }
  const it = item({ root, audit }, "12.1");
  return fold(
    { root, audit },
    { ...it, verdict: "NC", siteWide: "12.1.1", justification: "No second navigation system.", findings: [], citations: [it.evidence[0]!] },
  ).accepted;
};

/** A reading limited to the first page charges a failure to this one. */
const chargedFromOnePage = (page: "a" | "b") => {
  const p = letters("a", "b");
  const { findings } = fails(item(p, "8.6"), page);
  return fold(p, { ...fails(item(p, "8.6", ["a"]), "a"), findings }, { pages: ["a"] }).accepted;
};

/** A text too pale in a dialog that is closed, then open with a colour that passes, at these addresses. */
const dialogAcross = (closed: string, open: string) => {
  const at = (id: string, fragment: string, opened: boolean) => {
    const dom = html("Accueil", "Accueil", `<dialog${opened ? " open" : ""}><p id="aide">Aide</p></dialog>`);
    const inDialog = (el: El | null): boolean => el !== null && (el.tag === "dialog" || inDialog(el.parent));
    const els = parseHtml(dom, "dom.html").elements;
    const css = els.map((el, i) => ({
      i,
      tag: el.tag,
      css: {
        display: inDialog(el) && !opened ? "none" : "block",
        visibility: "visible",
        opacity: "1",
        color: inDialog(el) && !opened ? "rgb(200, 200, 200)" : "rgb(0, 0, 0)",
        backgroundColor: "rgb(255, 255, 255)",
      },
    }));
    return wholeCapture(id, dom, { styles: { v: 1, entries: css } }, { url: `https://example.test/${fragment}` });
  };
  const { audit } = project([at("accueil", closed, false), at("accueil-ouvert", open, true)]);
  return audit.criteria.find((c) => c.id === "1.4.3")!.status;
};

/** A C of 11.10 where a button of the page was used, and the form with these fields never made to fail:
 *  what an error would say is called not applicable. */
const clearedUnfailed = (fields: string) => {
  const id = "devis-01-click";
  const form = `\n<button type="button">Aide</button>\n<form id="devis">\n${fields}\n<button>Envoyer</button></form>`;
  const journey = { name: "devis", step: 1, action: "click", keyboard: true } as const;
  const p = project(
    [wholeCapture(id, html("Devis", "Devis", form), {}, { url: "https://example.test/devis", runner: "journey", journey })],
    [{ name: "devis", file: "devis.json", keyboard: true, status: "done", steps: [{ n: 1, action: "click", label: "", status: "done", page: id }] }],
  );
  const it = clears(item(p, "11.10"), id);
  const before = ["11.10.1", "11.10.2", "11.10.5"];
  return fold(p, {
    ...it,
    citations: [{ ...on(it, id), tests: before }],
    testsNotApplicable: Object.fromEntries(it.testIds!.filter((t) => !before.includes(t)).map((t) => [t, "No error was shown."])),
  }).accepted;
};

/** A list that a script listens to is chosen from on one page; another one carries the same list, and a
 *  journey used something else there. Is the C of 7.4 accepted on that second page? */
const clearedWhereChosen = (chosenOn: "/ventes" | "/depenses") => {
  const list = '\n<select id="tri" onchange="trie()" aria-label="Tri"><option>Un</option></select>\n<button type="button" id="aide">Aide</button>\n';
  const steps = [
    { id: "visite-01", url: "/ventes" },
    { id: "visite-02", url: "/depenses" },
  ].map((s, i) => ({ ...s, n: i + 1 }));
  const p = project(
    steps.map(({ id, url, n }) => {
      const here = { url: `https://example.test${url}`, title: "Prêts", focus: "<body>" };
      const used = chosenOn === url ? ({ action: "selection", selector: "select#tri" } as const) : ({ action: "activation", selector: "button#aide" } as const);
      return wholeCapture(
        id,
        html("Prêts", url, list),
        { probes: wholeProbes({ contexts: [{ journey: "visite", step: n, by: "", name: "", before: here, after: here, ...used }] }) },
        { runner: "journey", url: here.url, journey: { name: "visite", step: n, action: "click", keyboard: true } },
      );
    }),
    [
      {
        name: "visite",
        file: "visite.json",
        keyboard: true,
        status: "done",
        steps: steps.map(({ id, n }) => ({ n, action: "click", label: "", status: "done", page: id })),
      },
    ],
  );
  return !fold(p, clears(item(p, "7.4"), "visite-02")).refusals.some((r) => r.page === "visite-02" && r.artefact === "interaction");
};

/** A C of 7.5.1 on a region of messages that holds a result, and of which this was observed. */
const messageCleared = (region: { said?: { text: string; phase: "interaction" }[] }) => {
  const here = { url: "https://example.test/liste", title: "Liste", focus: "<body>" };
  const id = "liste-01-click";
  const capture = wholeCapture(
    id,
    html("Liste", "Liste", '\n<button id="aide">Aide</button>\n<p id="etat" role="status">3 résultats</p>\n'),
    {
      probes: wholeProbes({
        contexts: [{ journey: "liste", step: 1, action: "activation", selector: "button#aide", by: "", name: "", before: here, after: here }],
      }),
      scripts: { v: 2, collected: "cdp", caps: {}, liveRegions: [{ i: 8, tag: "p", selector: "p#etat", role: "status", changed: true, ...region }] },
    },
    { runner: "journey", url: here.url, journey: { name: "liste", step: 1, action: "click", keyboard: true } },
  );
  const p = project(
    [capture],
    [{ name: "liste", file: "liste.json", keyboard: true, status: "done", steps: [{ n: 1, action: "click", label: "", status: "done", page: id }] }],
  );
  const it = clears(item(p, "7.5"), id);
  return fold(p, {
    ...it,
    citations: [{ ...it.evidence.find((e) => e.selector === "p#etat")!, tests: ["7.5.1"] }],
    testsNotApplicable: { "7.5.2": "None on this page.", "7.5.3": "None on this page." },
  }).accepted;
};

export const RULINGS: Record<string, ChainCheck> = {
  "conformity-with-a-viewport-unmeasured": {
    right: () => twoSizes("timed out").missing && !twoSizes("timed out").accepted,
    control: () => twoSizes("measured").accepted,
  },
  "conformity-with-alternative-still-hidden": { right: () => chartOpened("hidden"), control: () => !chartOpened("shown") },
  "verdict-replayed-beside-another-heading": {
    right: () => !replayedBeside("Vos factures", "Vos contrats"),
    control: () => replayedBeside("Vos factures", "Vos factures"),
  },
  "verdict-replayed-beside-another-number": {
    right: () => !replayedBeside("Facture 123", "Facture 456"),
    control: () => replayedBeside("Boîte de réception (3)", "Boîte de réception (12)"),
  },
  "abstention-over-a-proved-failure": {
    right: () => {
      const { status, human } = rowOf(abstained().audit, "1.1");
      return status === "NC" && human?.state === "open";
    },
    control: () => {
      const { root, audit } = abstained();
      const { status, human } = rowOf(review(audit, root, answered).audit, "1.1");
      return status === "NC" && human?.state === "confirmed";
    },
  },
  "limited-review-and-the-failures-elsewhere": {
    right: () => reviewed("agenda").says.join() === "It fails on agenda.,It fails on horaires.",
    control: () => onPage(reviewed("agenda").audit, "agenda", "8.6").human?.state === "confirmed",
  },
  "failure-added-outside-the-review": {
    right: () => reviewed("horaires").issues.length === 1,
    control: () => reviewed("agenda").issues.length === 0,
  },
  "failure-of-the-whole-site-ruled-by-a-person": {
    right: () => {
      const { status, human } = missingRuled().after;
      return status === "NC" && human?.state === "confirmed";
    },
    control: () => missingRuled().before.status === "manual",
  },
  "change-review-and-unseen-pages": {
    right: () => {
      const r = changeReviewed(["horaires"]);
      return r.accepted && r.first === "C" && r.second === "manual";
    },
    control: () => changeReviewed(["horaires", "agenda"]).second === "C",
  },
  "pages-ruled-one-after-the-other": {
    right: () => replayedPages("horaires", "agenda") === "C C",
    control: () => replayedPages("agenda") === "manual C",
  },
  "ruling-on-one-page-over-another": { right: () => ruledAfterFailure("agenda") === "NC", control: () => ruledAfterFailure("horaires") === "manual" },
  "evidence-brought-by-the-file": { right: broughtEvidence, control: () => fold(...clearedTitle()).accepted },
  "absence-from-the-site-said-from-one-page": { right: () => !missingEverywhere(["horaires"]), control: () => missingEverywhere() },
  "refuted-finding-beside-another": {
    right: () => refutedBeside("does not say").says === "The vector image of the link has no alternative.",
    control: () => refutedBeside("does not say", "no alternative").status === "manual",
  },
  "open-ruling-over-a-confirmed-failure": { right: () => openOver("confirmed") === "NC", control: () => openOver("revised") === "manual" },
  "absence-while-another-state-shows-it": { right: () => !absentBeside('<img src="/r.png" alt="Prêts">'), control: () => absentBeside("") },
  "failure-of-a-state-at-its-route": {
    right: () => chargedTo(ROUTES, ROUTES.panier).join() === "panier",
    control: () => chargedTo(ROUTES, ROUTES.paiement).join() === "paiement",
  },
  "failure-of-a-state-signed-in": {
    right: () => chargedTo(SESSIONS, SESSIONS.visiteur).join() === "visiteur",
    control: () => chargedTo(SESSIONS, SESSIONS.membre).join() === "membre",
  },
  "missing-from-the-site-until-it-was-added": {
    right: () =>
      missingThen('<form role="search" action="/q"><input type="search" name="q" aria-label="Recherche"><button>Chercher</button></form>') === "manual",
    control: () => missingThen("") === "NC",
  },
  "absence-on-a-page-until-a-link-was-added": {
    right: () => pageWithoutLinkThen('<a href="/plan">Plan du site</a>') === "C manual",
    control: () => pageWithoutLinkThen("") === "C C",
  },
  "route-in-the-fragment-is-another-page": {
    right: () => dialogAcross("#/un", "#/deux") === "manual",
    control: () => dialogAcross("#/un", "#/un") === "C" && dialogAcross("", "#aide") === "C",
  },
  "conformity-of-a-form-with-a-search-field": {
    right: () => !clearedUnfailed('<input type="search" aria-label="Produit">\n<input type="email" aria-label="Courriel" required>'),
    control: () => clearedUnfailed('<input type="search" aria-label="Produit" required>'),
  },
  "failure-given-for-one-page-alone": { right: () => withdrawnOn("a") === "NC", control: () => withdrawnOn("a", "b") === "manual" },
  "failure-added-to-a-cleared-page": { right: () => failureAdded()("b") === "NC", control: () => failureAdded()("c") === "C" },
  "cleared-page-the-second-reader-doubts": { right: () => pageDoubted()("b") === "manual", control: () => pageDoubted()("c") === "C" },
  "missing-from-pages-nobody-captured": { right: () => !missingUncaptured("a", "b"), control: () => missingUncaptured() },
  "failure-on-a-page-the-reading-was-not-shown": { right: () => !chargedFromOnePage("b"), control: () => chargedFromOnePage("a") },
  "list-chosen-from-on-another-page": { right: () => !clearedWhereChosen("/ventes"), control: () => clearedWhereChosen("/depenses") },
  "region-that-said-nothing": {
    right: () => !messageCleared({}),
    control: () => messageCleared({ said: [{ text: "3 résultats", phase: "interaction" }] }),
  },
};
function clearedTitle(): [Project, AdjudicationItem] {
  const p = horaires();
  return [p, clears(item(p, "8.6"), "horaires")];
}
