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
import { recordHumanVerdicts } from "../src/human-review.js";
import { entriesFrom, mergeLedger, replayLedger } from "../src/ledger.js";
import { attributePages, derivePages, pageView, pagesOf } from "../src/pages.js";
import { PAGES_DIR, type Snapshot } from "../src/snapshot.js";
import { finalVerdicts } from "../src/standards/index.js";
import type { AuditResult, JourneyRecord } from "../src/types.js";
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
};
function clearedTitle(): [Project, AdjudicationItem] {
  const p = horaires();
  return [p, clears(item(p, "8.6"), "horaires")];
}
