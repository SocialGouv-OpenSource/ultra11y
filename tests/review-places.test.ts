// THE PLACES A REVIEW ANSWERS FOR. What belongs to no capture has a place of its own, which no page can
// take: a page called `sources` used to share it, and kept its validation through a new capture. The
// auditor is made up and the captures are synthetic.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { conformityStatus } from "../src/conformity.js";
import { SOURCES_PLACE } from "../src/human-overlay.js";
import { humanReviewAnnex } from "../src/human-review-report.js";
import type { AuditResult } from "../src/types.js";
import { auditCaptures, wholeCapture, writeSnapshot } from "./complete-capture.js";
import { answered, reread, review, rowOf } from "./reviewed-audit.js";

let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "u-places-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const dom = (title: string): string =>
  `<html lang="fr"><head><title>${title}</title></head><body><main><h1>${title}</h1><a href="/plan">Plan du site</a></main></body></html>`;
const capture = (id: string, capturedAt: string): void =>
  void writeSnapshot(root, wholeCapture(id, dom(id), {}, { url: `https://example.test/${id}`, capturedAt }));
/** Two pages, whole, and every criterion validated by a named person. */
function validated(page: string): AuditResult {
  for (const id of ["accueil", page]) capture(id, "2026-02-01T10:00:00.000Z");
  const r = review(auditCaptures(root), root, answered);
  expect(r.issues).toEqual([]);
  expect(conformityStatus(r.audit, "rgaa").status).toBe("available");
  return r.audit;
}
/** The record as it was written when the sources and a page of that name had one place. */
function asBefore(audit: AuditResult): AuditResult {
  const old = structuredClone(audit);
  for (const r of old.humanReview!.records) {
    const { [SOURCES_PLACE]: sources, ...on } = r.on;
    r.on = { ...on, sources: sources! };
  }
  return old;
}

describe("a page called `sources`", () => {
  it.each(["contact", "sources"])("captured again (%s), its decisions are outdated and the rate is withheld", (page) => {
    const audit = validated(page);
    expect(conformityStatus(reread(audit, root), "rgaa").status).toBe("available");
    capture(page, "2026-03-01T10:00:00.000Z");
    const now = reread(audit, root);
    expect(conformityStatus(now, "rgaa").status).toBe("unavailable");
    expect(rowOf(now, "8.6").human).toMatchObject({ state: "outdated", why: ["evidence"], places: [page] });
  });

  it("never takes a validation recorded when it shared its place with the sources", () => {
    const old = reread(asBefore(validated("sources")), root);
    expect(conformityStatus(old, "rgaa").status).toBe("unavailable");
    expect(rowOf(old, "8.6").human).toMatchObject({ state: "outdated", why: ["evidence"] });
    // Reviewed again, it is.
    const again = review(old, root, answered);
    expect(conformityStatus(again.audit, "rgaa").status).toBe("available");
  });

  it("is no reason to doubt an earlier record where there is none", () => {
    const audit = validated("contact");
    const old = reread(asBefore(audit), root);
    expect(conformityStatus(old, "rgaa").status).toBe("available");
    // And it reads the same: every page, the sources being none.
    const text = (a: AuditResult): string => humanReviewAnnex(a, "rgaa", "en").join("\n");
    expect(text(old)).toBe(text(reread(audit, root)));
  });

  it("holds in a review limited to it, whether or not its capture has an identity", () => {
    for (const id of ["accueil", "sources"]) capture(id, "2026-02-01T10:00:00.000Z");
    const audit = auditCaptures(root);
    for (const e of audit.scope.collection!.entries) delete e.evidence;
    const r = review(audit, root, (e, it) => (e.proposal.status === "manual" ? undefined : answered(e, it)), { scope: { pages: ["sources"] } });
    expect(r.issues).toEqual([]);
    expect(r.audit.humanReview!.records.length).toBeGreaterThan(0);
    expect(rowOf(r.audit, "8.3").human).toMatchObject({ state: "partial", places: ["accueil"] });
  });
});
