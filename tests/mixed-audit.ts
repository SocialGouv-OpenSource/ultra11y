// One audit in which a test can be found executed, partial, absent and in error (#276): two pages,
// and a journey that opens the menu of the first one. Every capture is synthetic, written by the
// code's own writer, and no browser nor model is involved.
import { readFileSync } from "node:fs";
import { type AdjudicationItem, applyAdjudication, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { JOURNEYS_DIR } from "../src/journey.js";
import type { Snapshot } from "../src/snapshot.js";
import type { AuditResult, JourneyRecord } from "../src/types.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";

const dom = (title: string, body: string): string =>
  `<html lang="fr"><head><title>${title}</title></head><body><main><h1>${title}</h1><p>Les horaires de la semaine.</p>${body}</main></body></html>`;
/** An image with no alternative: the engine proves RGAA 1.1 non-conforming there. */
export const HOME = dom("Accueil", '<img src="logo.png"><button type="button" aria-haspopup="menu">Menu</button>');
const CONTACT = dom("Contact", '<a href="/plan">Plan du site</a>');

/** The reflow of the contact page was never measured: the probe ran out of time. */
const CUT_SHORT = wholeProbes({
  probed: ["1.4.4", "1.4.12", "1.4.13", "2.1.2", "2.4.7", "2.4.11"],
  skipped: [{ sc: "1.4.10", why: "the probe budget of 20000ms ran out" }],
});

export const OPENED = "menu-00-start";
export const CLICKED = "menu-01-click";
/** Declared by the journey, and never captured. */
export const CLOSED = "menu-02-press";

const JOURNEY: JourneyRecord = {
  name: "menu",
  file: `${JOURNEYS_DIR}/menu.json`,
  keyboard: true,
  status: "done",
  steps: [
    { n: 0, action: "goto", label: "goto /accueil", status: "done", page: OPENED },
    { n: 1, action: "click", label: 'click button "Menu"', status: "done", page: CLICKED },
    { n: 2, action: "press", label: "press Escape", status: "done", page: CLOSED },
  ],
};

const step = (n: number): Partial<Snapshot["meta"]> => ({
  url: "https://example.test/accueil",
  runner: "journey",
  journey: { name: "menu", step: n, action: n ? "click" : "goto", keyboard: true },
});

export interface MixedOptions {
  /** Also capture the journey's last state. */
  closed?: boolean;
  /** Measure the contact page whole. */
  measured?: boolean;
  capturedAt?: string;
}

export function mixedAudit(root: string, o: MixedOptions = {}): AuditResult {
  const at = o.capturedAt ? { capturedAt: o.capturedAt } : {};
  writeSnapshot(root, wholeCapture("accueil", HOME, {}, at));
  writeSnapshot(root, wholeCapture("contact", CONTACT, o.measured ? {} : { probes: CUT_SHORT }, at));
  writeSnapshot(root, wholeCapture(OPENED, HOME, {}, { ...step(0), ...at }));
  writeSnapshot(root, wholeCapture(CLICKED, HOME, {}, { ...step(1), ...at }));
  if (o.closed) writeSnapshot(root, wholeCapture(CLOSED, HOME, {}, { ...step(2), ...at }));
  return auditCaptures(root, [JOURNEY]);
}

/** Every capture the two pages have, the last state of the journey included. */
export const CAPTURES = ["accueil", "contact", OPENED, CLICKED, CLOSED];

/** A C on one criterion, accounting for its tests and citing the document of each capture named. */
export function cleared(audit: AuditResult, root: string, id: string, pages: string[], over: Partial<AdjudicationItem> = {}): AdjudicationItem {
  const item = buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: root }).find((i) => i.criteriaId === id);
  if (!item) throw new Error(`${id} is not open on this fixture`);
  const citations = pages.map((p) => {
    const file = `.ultra11y/pages/${p}/dom.html`;
    return { file, line: 1, selector: "html", snippet: readFileSync(`${root}/${file}`, "utf8").split("\n")[0]!, tests: item.testIds };
  });
  return { ...item, verdict: "C", justification: "Every test was checked on the pages named.", citations, ...over };
}

export const fold = (audit: AuditResult, root: string, ...items: AdjudicationItem[]): ReturnType<typeof applyAdjudication> =>
  applyAdjudication(audit, { tool: "ultra11y", kind: "adjudication", schemaVersion: 2, standard: "rgaa", auditDate: audit.date, items }, { cwd: root });
