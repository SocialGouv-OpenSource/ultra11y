// A page capture holding everything `scan` records, written by the code's own writer: since #242 a
// capture that is not whole clears nothing, so a fixture standing for an audited page has to be one.
import { runAudit } from "../src/audit.js";
import { buildCollection } from "../src/collection.js";
import { attributePages, pageScopesFrom } from "../src/pages.js";
import { parseHtml } from "../src/parse/html.js";
import { PAGES_DIR, type Snapshot, type SnapshotProbes, readSnapshots, writeSnapshot } from "../src/snapshot.js";
import type { AuditResult, JourneyRecord } from "../src/types.js";
import { join } from "node:path";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PROBED = ["1.4.4", "1.4.10", "1.4.12", "1.4.13", "2.1.2", "2.4.7", "2.4.11"];

export const wholeProbes = (over: Partial<SnapshotProbes> = {}): SnapshotProbes => ({ v: 2, reflow: { horizontalScroll: false }, probed: PROBED, ...over });

/** Digests measured on THIS document, so that they align with it. */
export function wholeCapture(id: string, dom: string, over: Partial<Snapshot> = {}, meta: Partial<Snapshot["meta"]> = {}): Snapshot {
  const entries = parseHtml(dom, "snapshot").elements.map((e, i) => ({ i, tag: e.tag }));
  return {
    meta: {
      v: 1,
      id,
      name: id,
      url: `https://example.test/${id}`,
      viewport: { width: 1280, height: 900 },
      capturedAt: "2026-01-01T10:00:00.000Z",
      runner: "scan",
      doctype: "<!DOCTYPE html>",
      ...meta,
    },
    dom,
    styles: { v: 1, entries: entries.map((e) => ({ ...e, css: {} })) },
    boxes: { v: 1, entries: entries.map((e) => ({ ...e, x: 0, y: 0, w: 10, h: 10 })) },
    css: { v: 1, rules: [], unreadable: 0 },
    axtree: { role: "RootWebArea", name: id, children: [] },
    media: {
      v: 1,
      items: [],
      flash: { frames: 45, durationMs: 1500, fps: 30, maxFlashesPerSecond: 0, flashingArea: 0, areaThreshold: 1, outcome: "none" },
    },
    probes: wholeProbes(),
    axe: { violations: [], ran: true },
    scripts: { v: 1, collected: "cdp", caps: {} },
    screenshotBase64: PNG,
    ...over,
  };
}

/** What `audit` records over the captures of a project: pages, journeys and the diagnostic. */
export function auditCaptures(root: string, journeys: JourneyRecord[] = []): AuditResult {
  const snaps = readSnapshots(root);
  const audit = runAudit({ inputs: snaps.map((s) => join(root, PAGES_DIR, s.meta.id, "dom.html")) });
  const pages = pageScopesFrom(snaps);
  audit.scope.pages = pages;
  audit.scope.pagesAudited ??= pages.map((p) => p.id);
  attributePages(audit, pages);
  if (journeys.length) audit.scope.journeys = { manifest: "", journeys };
  audit.scope.collection = buildCollection(audit, root);
  return audit;
}

export { writeSnapshot };
