import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type AdjudicationFile, type AdjudicationItem, applyAdjudication, buildAdjudicationWorklist } from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import {
  emptyLedger,
  entriesFrom,
  portableFile,
  evidenceAnchorsOf,
  evidenceFingerprint,
  identityFile,
  isLedger,
  type LedgerEntry,
  ledgerPath,
  mergeLedger,
  pruneLedger,
  readLedger,
  replayLedger,
  verdictStillHolds,
  writeLedger,
} from "../src/ledger.js";
import { PAGES_DIR } from "../src/snapshot.js";
import type { AuditResult } from "../src/types.js";
import { markupDecides } from "./clearing.js";
import { wholeCapture, writeSnapshot } from "./complete-capture.js";

const dir = mkdtempSync(join(tmpdir(), "u11y-ledger-"));

/** The shape `entriesFrom` persists for a finding — only its presence matters below. */
type AgentFindingLike = AdjudicationItem["findings"][number];

const PAGE_HTML = `<!doctype html>
<html lang="en">
<head><title>Shop</title></head>
<body>
<main>
<h1>Welcome</h1>
<img src="hero.png" alt="A hiker on a ridge at sunrise">
<a href="/pricing">Read more</a>
<label for="email">Email</label><input id="email" type="email">
</main>
</body>
</html>
`;

/** A page written under its own name, so each test owns its file and can rewrite it. */
function page(name: string, html = PAGE_HTML): string {
  const f = join(dir, name);
  writeFileSync(f, html);
  return f;
}

const auditOf = (f: string) => runAudit({ inputs: [f] });

const file = (items: AdjudicationItem[], auditDate = "2026-08-17"): AdjudicationFile => ({
  tool: "ultra11y",
  kind: "adjudication",
  schemaVersion: 2,
  standard: "wcag",
  auditDate,
  items,
});

/** Fill a worklist the way a well-behaved adjudicator would: clear the criteria that carry
 *  evidence (citing it), and leave the rest explicitly manual. */
function adjudicate(items: AdjudicationItem[], maxCleared = 6): AdjudicationItem[] {
  let cleared = 0;
  return items.map((i) => {
    if (i.evidence.length && markupDecides(i, "wcag") && cleared < maxCleared) {
      cleared++;
      return { ...i, verdict: "C" as const, justification: "Assessed conforming against the harvested evidence.", citations: [i.evidence[0]!] };
    }
    return { ...i, verdict: "manual" as const, reason: "undecidable" };
  });
}

/** Adjudicate an audit and record the accepted verdicts, exactly as `verify --apply --ledger`
 *  does — the fold decides what is allowed into the ledger, never the caller. */
function recordLedger(f: string, cwd = process.cwd()) {
  const audit = auditOf(f);
  const adj = file(adjudicate(buildAdjudicationWorklist(audit)));
  const r = applyAdjudication(audit, adj, { cwd });
  const refused = new Set(r.rejectedCriteria);
  const accepted = new Set(adj.items.map((i) => i.criteriaId).filter((id) => !refused.has(id)));
  return { audit, adj, applied: r, ledger: mergeLedger(undefined, "wcag", entriesFrom(adj, accepted, audit.date)) };
}

const gridOf = (a: { criteria: { id: string; status: string; decidedBy?: string }[] }) =>
  a.criteria
    .map((c) => `${c.id}=${c.status}/${c.decidedBy ?? "engine"}`)
    .sort()
    .join("\n");

describe("evidenceFingerprint", () => {
  const ev = (over: Partial<{ file: string; line: number; selector: string; snippet: string }> = {}) => ({
    file: "a.html",
    line: 7,
    selector: "img",
    snippet: '<img alt="x">',
    ...over,
  });

  it("ignores line numbers — a reformatting must not invalidate a verdict", () => {
    expect(evidenceFingerprint([ev()])).toBe(evidenceFingerprint([ev({ line: 412 })]));
  });

  it("ignores order — the harvester's traversal is not a property of the code", () => {
    const a = ev();
    const b = ev({ selector: "a", snippet: "<a>x</a>" });
    expect(evidenceFingerprint([a, b])).toBe(evidenceFingerprint([b, a]));
  });

  it("changes when the snippet, the selector, the file or the count changes", () => {
    const base = evidenceFingerprint([ev()]);
    expect(evidenceFingerprint([ev({ snippet: '<img alt="y">' })])).not.toBe(base);
    expect(evidenceFingerprint([ev({ selector: "figure" })])).not.toBe(base);
    expect(evidenceFingerprint([ev({ file: "b.html" })])).not.toBe(base);
    expect(evidenceFingerprint([ev(), ev({ selector: "a" })])).not.toBe(base);
  });

  it("normalises whitespace, so a re-indent is not a change", () => {
    expect(evidenceFingerprint([ev({ snippet: '<img    alt="x">' })])).toBe(evidenceFingerprint([ev({ snippet: '<img\n  alt="x">' })]));
  });

  it("ignores the checkout prefix of a page snapshot, but keeps its page identity", () => {
    const a = ev({ file: `/tmp/runner-a/repo/${PAGES_DIR}/accueil/dom.html` });
    const b = ev({ file: `/home/runner/work/repo/${PAGES_DIR}/accueil/dom.html` });
    const other = ev({ file: `/home/runner/work/repo/${PAGES_DIR}/contact/dom.html` });
    expect(evidenceFingerprint([a])).toBe(evidenceFingerprint([b]));
    expect(evidenceFingerprint([a])).not.toBe(evidenceFingerprint([other]));
  });

  it("ignores a capture header's transport URL but not the captured page identity", () => {
    const atA = ev({
      file: `${PAGES_DIR}/accueil/dom.html`,
      snippet: '<!-- ultra11y:capture v="1" page="accueil" url="http://127.0.0.1:8932/" -->',
    });
    const atB = ev({
      file: `${PAGES_DIR}/accueil/dom.html`,
      snippet: '<!-- ultra11y:capture v="1" page="accueil" url="https://ci.example.test/" -->',
    });
    const other = ev({ ...atB, file: `${PAGES_DIR}/contact/dom.html` });
    expect(evidenceFingerprint([atA])).toBe(evidenceFingerprint([atB]));
    expect(evidenceFingerprint([atA])).not.toBe(evidenceFingerprint([other]));
  });
});

// THE POINT OF THE WHOLE MECHANISM. A CI job has no model in the loop, so before the ledger it
// could only ever publish « to assess » for every judgment criterion. Replaying has to land the
// same grid a session landed — and it has to do it by re-proving each verdict, not by trusting
// the file.
describe("replayLedger — parity with the adjudicated audit, without a model", () => {
  it("reproduces the adjudicated grid exactly on a fresh audit", () => {
    const f = page("parity.html");
    const { applied, ledger } = recordLedger(f);

    const fresh = auditOf(f); // what CI computes from scratch
    const rp = replayLedger(fresh, ledger, { cwd: process.cwd() });
    const replayed = applyAdjudication(fresh, rp.adj, { cwd: process.cwd(), residualReasons: rp.residualReasons });

    expect(gridOf(replayed.audit)).toBe(gridOf(applied.audit));
    expect(replayed.audit.automaticPassRatePct).toBe(applied.audit.automaticPassRatePct);
    expect(replayed.audit.residualRisks.length).toBe(applied.audit.residualRisks.length);
    expect(replayed.applied).toBe(applied.applied);
    expect(replayed.rejected).toBe(0);
    expect(rp.stale).toEqual([]);
    expect(rp.missing).toEqual([]);
  });

  it("survives a pure line shift — a comment at the top must not refuse every verdict", () => {
    // Regression: the fingerprint is line-independent but the fold's citation check is exact
    // (`file:line` against the criterion's own anchors). Without re-anchoring, inserting one
    // line refused every stored verdict in the file as fabricated.
    const f = page("shift.html");
    const { ledger } = recordLedger(f);

    // The inserted text must be inert: it has to shift lines WITHOUT adding evidence to any
    // criterion, or the verdict is legitimately stale and the test proves nothing. (The
    // original wording said "below", which the sensory-characteristics harvest reads as a
    // candidate instruction — so 1.3.3 really had gained an anchor.)
    writeFileSync(f, PAGE_HTML.replace('<html lang="en">', '<html lang="en">\n<!-- inert line shift -->'));
    const shifted = auditOf(f);
    const rp = replayLedger(shifted, ledger, { cwd: process.cwd() });
    const r = applyAdjudication(shifted, rp.adj, { cwd: process.cwd(), residualReasons: rp.residualReasons });

    expect(rp.stale).toEqual([]);
    expect(r.rejected).toBe(0);
    expect(r.applied).toBeGreaterThan(0);
  });

  it("reanchors snapshot citations when the same audit is replayed in another checkout", () => {
    const snapshot = (root: string): string => {
      writeSnapshot(root, wholeCapture("accueil", PAGE_HTML));
      return join(root, PAGES_DIR, "accueil", "dom.html");
    };
    const firstRoot = mkdtempSync(join(tmpdir(), "u11y-ledger-first-"));
    const secondRoot = mkdtempSync(join(tmpdir(), "u11y-ledger-second-"));
    const first = snapshot(firstRoot);
    const second = snapshot(secondRoot);
    const { ledger } = recordLedger(first, firstRoot);
    // Claude commonly omits this optional field. The evidence content and location still
    // identify the unique anchor, so checkout portability must not depend on it.
    const image = ledger.entries.find((entry) => entry.criteriaId === "1.1.1");
    if (image?.citations) image.citations = image.citations.map((citation) => ({ ...citation, selector: "" }));
    const audit = auditOf(second);
    const rp = replayLedger(audit, ledger, { cwd: secondRoot });
    const applied = applyAdjudication(audit, rp.adj, { cwd: secondRoot, residualReasons: rp.residualReasons });

    expect(rp.stale).toEqual([]);
    expect(applied.rejected).toBe(0);
    expect(applied.applied).toBeGreaterThan(0);
  });

  it("moves grounded off-harvest snapshot citations to the current checkout", () => {
    const snapshot = (root: string): string => {
      writeSnapshot(root, wholeCapture("accueil", PAGE_HTML));
      return join(root, PAGES_DIR, "accueil", "dom.html");
    };
    const firstRoot = mkdtempSync(join(tmpdir(), "u11y-ledger-off-harvest-first-"));
    const secondRoot = mkdtempSync(join(tmpdir(), "u11y-ledger-off-harvest-second-"));
    const first = snapshot(firstRoot);
    const second = snapshot(secondRoot);
    const original = auditOf(first);
    const items = buildAdjudicationWorklist(original).map((item) =>
      item.criteriaId === "2.4.4"
        ? {
            ...item,
            verdict: "C" as const,
            justification: "The link remains understandable in its surrounding page structure.",
            // A grounded neighbour in the audited page, deliberately not a 2.4.4 harvest
            // anchor. This is the exact shape that used to retain the first machine's path.
            citations: [{ file: first, line: 6, selector: "main", snippet: "<main>" }],
          }
        : { ...item, verdict: "manual" as const, reason: "undecidable" as const },
    );
    const adj = file(items);
    const folded = applyAdjudication(original, adj, { cwd: firstRoot });
    expect(folded.rejectedCriteria).not.toContain("2.4.4");
    const accepted = new Set(adj.items.map((item) => item.criteriaId).filter((id) => !folded.rejectedCriteria.includes(id)));
    const ledger = mergeLedger(undefined, "wcag", entriesFrom(adj, accepted, original.date));

    const audit = auditOf(second);
    const rp = replayLedger(audit, ledger, { cwd: secondRoot });
    const moved = rp.adj.items.find((item) => item.criteriaId === "2.4.4")?.citations?.[0];
    const applied = applyAdjudication(audit, rp.adj, { cwd: secondRoot, residualReasons: rp.residualReasons });

    expect(typeof moved).toBe("object");
    expect(typeof moved === "string" ? moved : moved?.file).toBe(second);
    expect(rp.stale).toEqual([]);
    expect(applied.rejectedCriteria).not.toContain("2.4.4");
  });

  // THE BUDGET LEVER, end to end. The exact fingerprint made the ledger amortise nothing on a
  // living application: measured on egapro, replaying the committed 48-entry ledger against the
  // run of 31/08 expired 27 of them. A verdict that expires every run is a verdict paid for
  // every run.
  it("KEEPS a verdict when part of the code it whitened was DELETED — a conformity covers its parts", () => {
    // TWO links, so removing one leaves the criteria that read links with a strictly SMALLER
    // evidence set rather than an empty one. That is the case the relaxation is for: nothing
    // added, nothing rewritten, less to look at than the adjudicator already cleared. Each in its own
    // paragraph: the sentence around a link is what it was read with, and a shorter one is another.
    const TWO = PAGE_HTML.replace('<a href="/pricing">Read more</a>', '<p><a href="/pricing">Read more</a></p>\n<p><a href="/contact">Talk to sales</a></p>');
    const f = page("shrunk.html", TWO);
    const { ledger } = recordLedger(f);
    expect(replayLedger(auditOf(f), ledger, { cwd: process.cwd() }).stale, "nothing changed yet").toEqual([]);

    writeFileSync(f, TWO.replace('\n<p><a href="/contact">Talk to sales</a></p>', ""));
    const after = auditOf(f);
    const rp = replayLedger(after, ledger, { cwd: process.cwd() });

    expect(rp.stale, "a smaller evidence set is still covered by the verdict that whitened the larger one").toEqual([]);
    expect(rp.fresh.length).toBeGreaterThan(0);
    // …and the replayed verdicts still go through the SAME fold, with the same refusals.
    const r = applyAdjudication(after, rp.adj, { cwd: process.cwd(), residualReasons: rp.residualReasons });
    expect(r.audit.criteria.filter((c) => c.decidedBy === "agent").length).toBeGreaterThan(0);
  });

  it("REOPENS one whose evidence went to nothing, rather than replaying a verdict over an empty harvest", () => {
    // The other half, and the one that cost this rule an iteration: the fold's citation gate
    // does NOT catch this on its own — a `C` replayed onto a criterion with no anchors left was
    // published as an agent conformity. « Nobody looked » is not « nothing left to fail ».
    const f = page("emptied.html");
    const { ledger } = recordLedger(f);
    writeFileSync(f, PAGE_HTML.replace('<a href="/pricing">Read more</a>\n', ""));
    const after = auditOf(f);
    const rp = replayLedger(after, ledger, { cwd: process.cwd() });

    expect(rp.stale, "the criteria whose only subject was the deleted link must reopen").toContain("2.4.5");
    expect(rp.residualReasons["2.4.5"]).toMatch(/EMPTY/);
    const r = applyAdjudication(after, rp.adj, { cwd: process.cwd(), residualReasons: rp.residualReasons });
    expect(r.audit.criteria.find((c) => c.id === "2.4.5")!.decidedBy).not.toBe("agent");
  });

  it("still expires it when something was ADDED", () => {
    const f = page("grown.html");
    const { ledger } = recordLedger(f);
    writeFileSync(f, PAGE_HTML.replace("</main>", '<img src="b.png" alt="A second, entirely new picture">\n</main>'));
    const rp = replayLedger(auditOf(f), ledger, { cwd: process.cwd() });
    expect(rp.stale, "code the adjudicator never read must reopen the criterion it belongs to").toContain("1.1.1");
    expect(rp.residualReasons["1.1.1"]).toMatch(/NEW since the verdict was recorded/);
  });

  it("drops a verdict as stale when the evidence it read changed, and says so", () => {
    const f = page("stale.html");
    const { ledger } = recordLedger(f);
    expect(ledger.entries.find((e) => e.criteriaId === "1.1.1")?.verdict).toBe("C");

    writeFileSync(f, PAGE_HTML.replace('alt="A hiker on a ridge at sunrise"', 'alt="img"'));
    const after = auditOf(f);
    const rp = replayLedger(after, ledger, { cwd: process.cwd() });

    expect(rp.stale).toContain("1.1.1");
    expect(rp.fresh).not.toContain("1.1.1");
    expect(rp.residualReasons["1.1.1"]).toMatch(/STALE/);
    // An EDITED alt text is a removal and an addition at once — the old anchor is gone and a
    // new one is there — so it expires the verdict under the subset rule exactly as it did
    // under the exact fingerprint. The reason now names WHAT changed rather than only that
    // something did, which is the difference between « re-adjudicate » and « re-adjudicate,
    // and here is the piece nobody has read ».
    expect(rp.residualReasons["1.1.1"]).toMatch(/NEW since the verdict was recorded/i);

    // …and the criterion is back to « to assess », carrying that reason rather than a blank.
    const r = applyAdjudication(after, rp.adj, { cwd: process.cwd(), residualReasons: rp.residualReasons });
    expect(r.audit.criteria.find((c) => c.id === "1.1.1")!.status).toBe("manual");
    expect(r.audit.residualRisks.find((x) => x.criteriaId === "1.1.1")!.reason).toMatch(/STALE/);
  });

  it("names an open criterion the ledger never covered, instead of calling it a coverage gap", () => {
    const f = page("missing.html");
    const { audit, ledger } = recordLedger(f);
    const dropped = ledger.entries[0]!.criteriaId;
    const thin = { ...ledger, entries: ledger.entries.slice(1) };

    const rp = replayLedger(audit, thin, { cwd: process.cwd() });
    expect(rp.missing).toContain(dropped);
    expect(rp.residualReasons[dropped]).toMatch(/never been adjudicated/i);

    // An absence the caller declared is not a gate violation: the rest still folds.
    const r = applyAdjudication(audit, rp.adj, { cwd: process.cwd(), residualReasons: rp.residualReasons });
    expect(r.rejected).toBe(0);
    expect(r.issues).toEqual([]);
    expect(r.audit.residualRisks.find((x) => x.criteriaId === dropped)!.reason).toMatch(/never been adjudicated/i);
  });

  it("reports an entry the engine now decides itself as obsolete, and never folds it", () => {
    const f = page("obsolete.html");
    const { audit, ledger } = recordLedger(f);
    // 3.1.1 (Language of Page) is engine-decided on this page — it is not open, so a stored
    // verdict for it must be ignored rather than allowed to overwrite the engine.
    const withIntruder = mergeLedger(ledger, "wcag", [
      { criteriaId: "3.1.1", verdict: "NC", evidenceFingerprint: "sha256:whatever", evidenceCount: 0, date: "2026-08-17", decidedBy: "agent" },
    ]);

    const rp = replayLedger(audit, withIntruder, { cwd: process.cwd() });
    expect(rp.obsolete).toContain("3.1.1");
    expect(rp.adj.items.some((i) => i.criteriaId === "3.1.1")).toBe(false);

    const r = applyAdjudication(audit, rp.adj, { cwd: process.cwd(), residualReasons: rp.residualReasons });
    expect(r.audit.criteria.find((c) => c.id === "3.1.1")!.decidedBy).not.toBe("agent");
  });
});

describe("the ledger records only what the fold accepted", () => {
  it("never stores a refused verdict — it would be laundered back on the next replay", () => {
    const f = page("refused.html");
    const audit = auditOf(f);
    // A C verdict citing evidence it was never shown: the fabrication check refuses it.
    const items = buildAdjudicationWorklist(audit).map((i) =>
      i.criteriaId === "2.4.4"
        ? { ...i, verdict: "C" as const, justification: "looks fine", citations: [{ file: f, line: 999, selector: "a", snippet: "invented" }] }
        : { ...i, verdict: "manual" as const, reason: "undecidable" },
    );
    const adj = file(items);
    const r = applyAdjudication(audit, adj, { cwd: process.cwd() });
    expect(r.rejectedCriteria).toContain("2.4.4");

    const refused = new Set(r.rejectedCriteria);
    const accepted = new Set(adj.items.map((i) => i.criteriaId).filter((id) => !refused.has(id)));
    const entries = entriesFrom(adj, accepted, audit.date);
    expect(entries.some((e) => e.criteriaId === "2.4.4")).toBe(false);
  });

  it("skips an unadjudicated item", () => {
    const f = page("null.html");
    const audit = auditOf(f);
    const adj = file(buildAdjudicationWorklist(audit)); // every verdict null
    const all = new Set(adj.items.map((i) => i.criteriaId));
    expect(entriesFrom(adj, all, audit.date)).toEqual([]);
  });
});

describe("mergeLedger", () => {
  const entry = (criteriaId: string, date: string, verdict: "C" | "NA" = "C") => ({
    criteriaId,
    verdict,
    evidenceFingerprint: `sha256:${criteriaId}`,
    evidenceCount: 1,
    date,
    decidedBy: "agent" as const,
  });

  it("keeps entries a partial refresh did not touch", () => {
    const base = mergeLedger(undefined, "wcag", [entry("1.1.1", "2026-01-01"), entry("2.4.4", "2026-01-01")]);
    const merged = mergeLedger(base, "wcag", [entry("2.4.4", "2026-08-17", "NA")]);

    expect(merged.entries).toHaveLength(2);
    expect(merged.entries.find((e) => e.criteriaId === "1.1.1")!.date).toBe("2026-01-01");
    expect(merged.entries.find((e) => e.criteriaId === "2.4.4")!.verdict).toBe("NA");
  });

  it("starts fresh when the standard changed — an RGAA verdict is not a WCAG one", () => {
    const rgaa = mergeLedger(undefined, "rgaa", [entry("1.1", "2026-01-01")]);
    const merged = mergeLedger(rgaa, "wcag", [entry("1.1.1", "2026-08-17")]);
    expect(merged.standard).toBe("wcag");
    expect(merged.entries.map((e) => e.criteriaId)).toEqual(["1.1.1"]);
  });
});

describe("pruneLedger", () => {
  const entry = (criteriaId: string, verdict: "C" | "NC", findings?: Array<{ file: string; line: number; selector: string; message: string }>) => ({
    criteriaId,
    verdict,
    ...(findings ? { findings } : {}),
    evidenceFingerprint: `sha256:${criteriaId}`,
    evidenceCount: 1,
    date: "2026-08-28",
    decidedBy: "agent" as const,
  });

  it("removes only the withdrawn NC anchor and canonicalizes snapshot checkout prefixes", () => {
    const ledger = mergeLedger(undefined, "rgaa", [
      entry("1.1", "NC", [
        { file: "/runner/a/.ultra11y/pages/home/dom.html", line: 8, selector: "img.hero", message: "bad alt" },
        { file: "src/card.tsx", line: 12, selector: "img.logo", message: "missing alt" },
      ]),
    ]);
    const result = pruneLedger(
      ledger,
      [
        {
          n: 1,
          criteriaId: "1.1",
          file: "/runner/b/.ultra11y/pages/home/dom.html",
          line: 8,
          selector: "img.hero",
          claim: "bad alt",
          verdict: "refuted",
          note: "",
          kind: "nc",
        },
      ],
      [],
      [],
    );
    expect(result.removedFindings).toBe(1);
    expect(result.removedEntries).toBe(0);
    expect(result.ledger.entries[0]!.findings?.map((finding) => finding.message)).toEqual(["missing alt"]);
  });

  it("deletes reopened NC and withdrawn conformity entries so replay cannot resurrect them", () => {
    const ledger = mergeLedger(undefined, "rgaa", [entry("1.1", "NC", []), entry("11.2", "C")]);
    const result = pruneLedger(ledger, [], ["1.1"], ["11.2"]);
    expect(result.removedEntries).toBe(2);
    expect(result.ledger.entries).toEqual([]);
  });
});

describe("the ledger on disk", () => {
  it("round-trips, and sorts entries so the committed diff is stable", () => {
    const p = join(dir, "verdicts.json");
    const unsorted = mergeLedger(undefined, "wcag", [
      { criteriaId: "2.4.4", verdict: "C", evidenceFingerprint: "sha256:b", evidenceCount: 1, date: "2026-08-17", decidedBy: "agent" },
      { criteriaId: "1.1.1", verdict: "C", evidenceFingerprint: "sha256:a", evidenceCount: 1, date: "2026-08-17", decidedBy: "agent" },
      { criteriaId: "1.10.1", verdict: "NA", evidenceFingerprint: "sha256:c", evidenceCount: 0, date: "2026-08-17", decidedBy: "agent" },
    ]);
    writeLedger(p, unsorted);

    // Numeric collation: 1.1.1 before 1.10.1, which a plain string sort gets wrong.
    expect(readLedger(p)!.entries.map((e) => e.criteriaId)).toEqual(["1.1.1", "1.10.1", "2.4.4"]);
    expect(readFileSync(p, "utf8").endsWith("\n")).toBe(true);
  });

  it("returns undefined for an absent, unparseable or foreign file rather than throwing", () => {
    expect(readLedger(join(dir, "nope.json"))).toBeUndefined();
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{ not json");
    expect(readLedger(bad)).toBeUndefined();
    const foreign = join(dir, "foreign.json");
    writeFileSync(foreign, JSON.stringify({ tool: "ultra11y", kind: "adjudication", items: [] }));
    expect(readLedger(foreign)).toBeUndefined();
  });

  it("recognises its own shape and rejects everything else", () => {
    expect(isLedger(emptyLedger("rgaa"))).toBe(true);
    expect(isLedger({ tool: "ultra11y", kind: "adjudication", items: [] })).toBe(false);
    expect(isLedger(null)).toBe(false);
    expect(isLedger([])).toBe(false);
  });

  it("puts a standard's ledger in a predictable, committable place", () => {
    expect(ledgerPath("rgaa")).toBe(join(".ultra11y/verdicts", "rgaa.json"));
    expect(ledgerPath("wcag", "/repo")).toBe(join("/repo/.ultra11y/verdicts", "wcag.json"));
  });
});

// A COMMITTED LEDGER CARRIES PORTABLE CAPTURE PATHS.
//
// The harvester hands out the paths it was given — absolute when `--cwd` or the inputs were —
// and `entriesFrom` recorded them as such. One ledger committed from a CI runner carried 196
// `/home/runner/work/<repo>/<repo>/.ultra11y/pages/…/dom.html` citations: readable by nobody,
// all of them captures. `canonicalFile` is already the identity every reader keys on, so the
// store now spells captures that way. Without a root, ordinary source files stay exactly as
// harvested; with one, they are written relative to it (see « root-aware file identity »).
describe("portableFile", () => {
  it("names a capture by its published .ultra11y/pages identity, wherever it was written", () => {
    expect(portableFile(`/home/runner/work/x/x/${PAGES_DIR}/accueil/dom.html`)).toBe(`${PAGES_DIR}/accueil/dom.html`);
    expect(portableFile(`C:\\runner\\x\\${PAGES_DIR}\\accueil\\dom.html`)).toBe(`${PAGES_DIR}/accueil/dom.html`);
  });

  it("leaves an ordinary source file exactly as harvested", () => {
    expect(portableFile("/home/runner/work/x/x/src/a.html")).toBe("/home/runner/work/x/x/src/a.html");
    expect(portableFile("src/a.html")).toBe("src/a.html");
  });
});

describe("entriesFrom writes portable capture paths", () => {
  const snapshot = (root: string): string => {
    const path = join(root, PAGES_DIR, "accueil", "dom.html");
    mkdirSync(join(root, PAGES_DIR, "accueil"), { recursive: true });
    writeFileSync(path, `<!-- ultra11y:capture v="1" page="accueil" url="https://example.test/" -->\n${PAGE_HTML}`);
    return path;
  };

  it("records a capture's citations, findings and evidence files by their published identity, and replays them", () => {
    const root = mkdtempSync(join(tmpdir(), "u11y-ledger-portable-"));
    const f = snapshot(root);
    const audit = auditOf(f);
    const adj = file(adjudicate(buildAdjudicationWorklist(audit, { cwd: root })));
    const r = applyAdjudication(audit, adj, { cwd: root });
    const accepted = new Set(adj.items.map((i) => i.criteriaId).filter((id) => !r.rejectedCriteria.includes(id)));
    const entries = entriesFrom(adj, accepted, audit.date);
    expect(entries.length).toBeGreaterThan(0);
    const files = entries.flatMap((e) => [...(e.citations ?? []).map((c) => c.file), ...(e.findings ?? []).map((x) => x.file), ...(e.evidenceFiles ?? [])]);
    expect(files.length).toBeGreaterThan(0);
    expect(
      files.filter((p) => p.startsWith("/")),
      "no absolute capture path survives in a committed ledger",
    ).toEqual([]);
    expect(new Set(files)).toEqual(new Set([`${PAGES_DIR}/accueil/dom.html`]));

    // The round trip: the same ledger replayed from that root holds and grounds.
    const ledger = mergeLedger(undefined, "wcag", entries);
    const rp = replayLedger(auditOf(f), ledger, { cwd: root });
    const applied = applyAdjudication(auditOf(f), rp.adj, { cwd: root, residualReasons: rp.residualReasons });
    expect(rp.stale).toEqual([]);
    expect(applied.rejected).toBe(0);
    expect(applied.applied).toBe(entries.filter((e) => e.verdict !== "manual").length);
  });

  it("writes an accepted item whose extra finding has no file, as the fold left it", () => {
    // The fold validates a finding's `file` for an NC alone; an LLM may attach a finding to a
    // C item, which the fold ignores and the ledger records as it came. The write must not
    // crash on a field nobody checked.
    const f = page("loose-finding.html");
    const audit = auditOf(f);
    const items = adjudicate(buildAdjudicationWorklist(audit)).map((i) =>
      i.verdict === "C" ? { ...i, findings: [{ criteriaId: i.criteriaId, line: 1, message: "noted", normativeRef: "x" } as unknown as AgentFindingLike] } : i,
    );
    const adj = file(items);
    const r = applyAdjudication(audit, adj, { cwd: process.cwd() });
    const accepted = new Set(adj.items.map((i) => i.criteriaId).filter((id) => !r.rejectedCriteria.includes(id)));
    const entries = entriesFrom(adj, accepted, audit.date);
    const loose = entries.find((e) => e.verdict === "C" && e.findings?.length);
    expect(loose, "the C item with the loose finding is recorded").toBeDefined();
    expect(loose?.findings?.[0]).not.toHaveProperty("file");
  });

  it("keeps an ordinary source file as harvested", () => {
    const f = page("as-given.html");
    const audit = auditOf(f);
    const adj = file(adjudicate(buildAdjudicationWorklist(audit)));
    const r = applyAdjudication(audit, adj, { cwd: process.cwd() });
    const accepted = new Set(adj.items.map((i) => i.criteriaId).filter((id) => !r.rejectedCriteria.includes(id)));
    const entries = entriesFrom(adj, accepted, audit.date);
    expect(entries.flatMap((e) => e.evidenceFiles ?? [])).toContain(f);
  });
});

// A COMMITTED LEDGER CARRIES ROOT-RELATIVE SOURCE CITATIONS (#85).
//
// #80 made captures portable and left ordinary source files as harvested, because every reader
// compared them lexically: a store spelled relative to the audited root against a harvest
// spelled absolute staled valid verdicts (the silent-file guard), never moved a stored line
// (re-anchoring) and never pruned a withdrawn finding. The identity is now root-aware on both
// sides, and a ledger recorded before it — fingerprinted over the as-harvested spelling — still
// holds.
describe("root-aware file identity", () => {
  const TWO = PAGE_HTML.replace('<a href="/pricing">Read more</a>', '<p><a href="/pricing">Read more</a></p>\n<p><a href="/contact">Talk to sales</a></p>');
  /** A repository root holding one ordinary source file, harvested by its ABSOLUTE path. */
  const repo = (html = PAGE_HTML) => {
    const root = mkdtempSync(join(tmpdir(), "u11y-ledger-root-"));
    mkdirSync(join(root, "src"));
    const f = join(root, "src", "a.html");
    writeFileSync(f, html);
    return { root, f };
  };
  /** `verify --apply --ledger` from `root` — or, with `legacy`, the writer as it was before. */
  const record = (root: string, f: string, legacy = false) => {
    const audit = auditOf(f);
    const adj = file(adjudicate(buildAdjudicationWorklist(audit, { cwd: root })));
    const r = applyAdjudication(audit, adj, { cwd: root });
    const accepted = new Set(adj.items.map((i) => i.criteriaId).filter((id) => !r.rejectedCriteria.includes(id)));
    return mergeLedger(undefined, "wcag", entriesFrom(adj, accepted, audit.date, legacy ? undefined : root));
  };

  it("names a capture by its published identity, a file under the root relative to it, anything else as given", () => {
    expect(identityFile(`/home/runner/work/x/x/${PAGES_DIR}/accueil/dom.html`, "/repo")).toBe(`${PAGES_DIR}/accueil/dom.html`);
    expect(identityFile("/repo/src/a.html", "/repo")).toBe("src/a.html");
    expect(identityFile("/repo/src/a.html", "/repo/")).toBe("src/a.html");
    expect(identityFile("/elsewhere/src/a.html", "/repo")).toBe("/elsewhere/src/a.html");
    expect(identityFile("src/a.html", "/repo")).toBe("src/a.html");
    expect(identityFile("/repo/src/a.html"), "no root: the as-harvested spelling").toBe("/repo/src/a.html");
    expect(portableFile("/repo/src/a.html", "/repo")).toBe("src/a.html");
  });

  it("records ordinary source citations and evidence files relative to the audited root", () => {
    const { root, f } = repo();
    const ledger = record(root, f);
    const files = ledger.entries.flatMap((e) => [...(e.citations ?? []).map((c) => c.file), ...(e.evidenceFiles ?? [])]);
    expect(files.length).toBeGreaterThan(0);
    expect(new Set(files)).toEqual(new Set(["src/a.html"]));
    // …and the absolute harvest of the same file replays it, fingerprint and all.
    const rp = replayLedger(auditOf(f), ledger, { cwd: root });
    expect(rp.stale).toEqual([]);
    expect(rp.fresh.length).toBe(ledger.entries.length);
  });

  it("silent-file guard: a relative stored file is the absolute file that contributed today", () => {
    const { root, f } = repo();
    const today = buildAdjudicationWorklist(auditOf(f), { cwd: root }).find((i) => i.evidence.length)!.evidence;
    const entry = {
      criteriaId: "x",
      verdict: "C" as const,
      evidenceFingerprint: "v2:sha256:recorded-over-a-larger-set",
      evidenceAnchors: evidenceAnchorsOf(today, root),
      evidenceFiles: ["src/a.html"],
      evidenceCount: today.length + 1,
      date: "2026-10-29",
      decidedBy: "agent" as const,
    };
    expect(verdictStillHolds(entry, today, { harvestComplete: true, fileExists: () => true, root })).toEqual({ holds: true });
  });

  it("KEEPS a relative-store verdict over an absolute harvest whose code shrank", () => {
    const { root, f } = repo(TWO);
    const ledger = record(root, f);
    writeFileSync(f, TWO.replace('\n<p><a href="/contact">Talk to sales</a></p>', ""));
    const rp = replayLedger(auditOf(f), ledger, { cwd: root });
    expect(rp.stale).toEqual([]);
    expect(rp.fresh.length).toBeGreaterThan(0);
  });

  it("re-anchors a relative stored citation onto today's absolute file and shifted line", () => {
    const { root, f } = repo();
    const ledger = record(root, f);
    // Further than the citation drift, so only re-anchoring can save the verdict.
    const pad = `<!--\n${"inert\n".repeat(CITE_SHIFT)}-->`;
    writeFileSync(f, PAGE_HTML.replace('<html lang="en">', `<html lang="en">\n${pad}`));
    const shifted = auditOf(f);
    const rp = replayLedger(shifted, ledger, { cwd: root });
    expect(rp.stale).toEqual([]);
    const stored = ledger.entries.find((e) => e.criteriaId === "1.1.1")!.citations![0]!;
    const moved = rp.adj.items.find((i) => i.criteriaId === "1.1.1")!.citations![0]!;
    expect(typeof moved === "string" ? moved : { file: moved.file, line: moved.line }).toEqual({ file: f, line: stored.line + CITE_SHIFT + 2 });
    const r = applyAdjudication(shifted, rp.adj, { cwd: root, residualReasons: rp.residualReasons });
    expect(r.rejected).toBe(0);
    expect(r.applied).toBeGreaterThan(0);
  });

  it("prunes a relative stored finding the reviewer withdrew from an absolute harvest", () => {
    const root = "/repo";
    const ledger = mergeLedger(undefined, "rgaa", [
      {
        criteriaId: "1.1",
        verdict: "NC",
        findings: [
          { file: "src/card.tsx", line: 12, selector: "img.logo", message: "missing alt" } as AgentFindingLike,
          { file: "src/hero.tsx", line: 3, selector: "img", message: "decorative alt" } as AgentFindingLike,
        ],
        evidenceFingerprint: "sha256:1.1",
        evidenceCount: 2,
        date: "2026-10-29",
        decidedBy: "agent",
      },
    ]);
    const withdrawn = {
      n: 1,
      criteriaId: "1.1",
      file: "/repo/src/card.tsx",
      line: 12,
      selector: "img.logo",
      claim: "missing alt",
      verdict: "refuted" as const,
      note: "",
      kind: "nc" as const,
    };
    const result = pruneLedger(ledger, [withdrawn], [], [], root);
    expect(result.removedFindings).toBe(1);
    expect(result.ledger.entries[0]!.findings?.map((x) => x.file)).toEqual(["src/hero.tsx"]);
  });

  it("keeps a ledger recorded under the legacy as-harvested spelling alive", () => {
    const { root, f } = repo(TWO);
    const legacy = record(root, f, true);
    expect(legacy.entries.flatMap((e) => e.evidenceFiles ?? [])).toContain(f);
    // The fingerprint fast path, in the legacy spelling…
    expect(replayLedger(auditOf(f), legacy, { cwd: root }).stale).toEqual([]);
    // …and the anchor set and file guard, once the code shrank.
    writeFileSync(f, TWO.replace('\n<p><a href="/contact">Talk to sales</a></p>', ""));
    const rp = replayLedger(auditOf(f), legacy, { cwd: root });
    expect(rp.stale).toEqual([]);
    expect(rp.fresh.length).toBeGreaterThan(0);
  });
});

const CITE_SHIFT = 15;

// WHAT THE ANNOTATION SAID IS PART OF WHAT WAS READ. An anchor alone does not say whether the title
// suits the page, or whether the link is understood from its sentence: the harvester writes that in
// the note, and the ledger used to leave it out.
describe("evidence whose anchor did not move, under another context", () => {
  const body = (h1: string, p = "Updated on 2026-01-05, 12 documents."): string =>
    `<!doctype html>\n<html lang="en">\n<head>\n<title>Home</title>\n</head>\n<body>\n<main>\n<h1>${h1}</h1>\n<p>${p}</p>\n</main>\n</body>\n</html>\n`;
  const titled = (audit: AuditResult) =>
    buildAdjudicationWorklist(audit, { standard: "rgaa", cwd: dir })
      .filter((i) => i.criteriaId === "8.6")
      .map((i) => ({ ...i, verdict: "C" as const, justification: "The title names the page.", citations: [i.evidence[0]!] }));
  const recorded = (f: string, over: Partial<LedgerEntry> = {}) => {
    const audit = auditOf(f);
    const adj = { ...file(titled(audit)), standard: "rgaa" } as AdjudicationFile;
    const ledger = mergeLedger(undefined, "rgaa", entriesFrom(adj, new Set(["8.6"]), audit.date, dir));
    return { ...ledger, entries: ledger.entries.map((e) => ({ ...e, ...over })) };
  };
  const replayed = (f: string, ledger: ReturnType<typeof recorded>) => replayLedger(auditOf(f), ledger, { cwd: dir, standard: "rgaa" });

  it("reopens a page title ruled relevant when the page it names became another one", () => {
    const f = page("title-context.html", body("Home"));
    const ledger = recorded(f);
    expect(replayed(f, ledger).fresh).toContain("8.6");
    writeFileSync(f, body("Invoices"));
    const rp = replayed(f, ledger);
    expect(rp.stale).toContain("8.6");
    expect(rp.residualReasons["8.6"]).toMatch(/NEW since the verdict was recorded/);
  });

  it("holds when only a date, a time or a counter moved", () => {
    const f = page("title-figures.html", body("Home: 12 documents on 2026-01-05 at 10:00"));
    const ledger = recorded(f);
    writeFileSync(f, body("Home: 348 documents on 2026-03-17 at 09:41"));
    expect(replayed(f, ledger).fresh).toContain("8.6");
  });

  // The heading of an invoice names that invoice: its number is what the title is judged against.
  it.each([
    ["an invoice number", "Invoice 123", "Invoice 456"],
    ["a number with a sign", "Dossier n° 2042", "Dossier n° 2043"],
    ["a year", "Annual report 2024", "Annual report 2025"],
    ["a chapter", "Chapter 3: refunds", "Chapter 4: refunds"],
    ["an article of law", "Article L123-4", "Article L123-5"],
    ["a reference that looks like a generated one", "Order AB-1001", "Order AB-1002"],
    ["a version", "Release 2.1", "Release 3.0"],
    ["a model", "Repair an iPhone 5s", "Repair an iPhone 6s"],
    ["a quantity named before a lower-case word", "Form 12 for residents", "Form 13 for residents"],
  ])("reopens a title ruled beside %s that is now another", (_label, before, after) => {
    const f = page("title-number.html", body(before));
    const ledger = recorded(f);
    expect(replayed(f, ledger).fresh).toContain("8.6");
    writeFileSync(f, body(after));
    expect(replayed(f, ledger).stale).toContain("8.6");
  });

  it.each([
    ["a time", "Departures at 10:05", "Departures at 11h20"],
    ["a date in words", "News of 5 January 2026", "News of 17 January 2027"],
    ["a date in French", "Menu du 5 août 2026", "Menu du 12 août 2026"],
    ["a date in figures", "Menu 05/01/2026", "Menu 17/03/2026"],
    ["a count of what is listed", "Vos messages : 3 nouveaux messages", "Vos messages : 12 nouveaux messages"],
    ["a counter between brackets", "Inbox (3)", "Inbox (12)"],
    ["a duration", "Read in 4 min", "Read in 12 min"],
    ["a generated identifier", "Session 3f2b8c1e-7a4d-4c1b-9e55-0a1b2c3d4e5f", "Session 9a7b8c1e-7a4d-4c1b-9e55-0a1b2c3d4e6a"],
  ])("holds when only %s moved", (_label, before, after) => {
    const f = page("title-volatile.html", body(before));
    const ledger = recorded(f);
    writeFileSync(f, body(after));
    expect(replayed(f, ledger).fresh).toContain("8.6");
  });

  it("puts a conformity recorded without its context back to review, and still reads the rest of an old ledger", () => {
    const f = page("title-legacy.html", body("Home"));
    const now = recorded(f);
    const anchors = buildAdjudicationWorklist(auditOf(f), { standard: "rgaa", cwd: dir }).find((i) => i.criteriaId === "8.6")!.evidence;
    // As the versions before wrote them: over the file, the selector and the snippet alone.
    const keys = anchors.map((e) => `${e.file.slice(dir.length + 1)}|${e.selector}|${e.snippet.replace(/\s+/g, " ").trim()}`).sort();
    const hash = (s: string) => createHash("sha256").update(s).digest("hex");
    const old = {
      evidenceFingerprint: `sha256:${hash(`${keys.length}\n${keys.join("\n")}`).slice(0, 32)}`,
      evidenceAnchors: keys
        .map((k) => hash(k).slice(0, 16))
        .sort()
        .join(","),
    };
    const legacy = (over: Partial<LedgerEntry> = {}) => ({ ...now, entries: now.entries.map((e) => ({ ...e, ...old, ...over })) });
    const rp = replayed(f, legacy());
    expect(rp.stale).toContain("8.6");
    expect(rp.residualReasons["8.6"]).toMatch(/before the context of the evidence was recorded/);
    // A failure is not undone by what was not recorded, and a named auditor read the page itself.
    expect(replayed(f, legacy({ verdict: "NC" })).fresh).toContain("8.6");
    const human = { decidedBy: "human" as const, auditor: { name: "Auditor One" } };
    expect(replayed(f, legacy(human)).fresh).toContain("8.6");
    // …by the rule it was written under, no wider: an anchor nobody read still reopens it.
    writeFileSync(f, body("Home").replace("<title>Home", "<title>Welcome"));
    expect(replayed(f, legacy(human)).stale).toContain("8.6");
  });
});
