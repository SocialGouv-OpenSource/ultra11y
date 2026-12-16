// THE FROZEN REFERENCE ITSELF (#273): its truth is verifiable, and nothing in it moves unseen.
//
// tests/rgaa-golden.test.ts holds the engine to the reference. This file holds the reference to
// the official tests and to its own captures: every anchor resolves, every absence is proven,
// every state was reached, what cannot be determined says so, and the bytes are those of the last
// sealed revision.
import { afterAll, describe, expect, it, vi } from "vitest";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertions,
  type GoldenRow,
  integrityIssues,
  loadReference,
  PENDING,
  REFERENCE_DIR,
  type Reference,
  serveReference,
  truthFiles,
  truthIssues,
} from "../scripts/reference-corpus.mjs";
import { CASE_PAGES, CASE_STATES, CASE_UNITS, scopeDir } from "../scripts/trap-catalogue.mjs";
import { validateJourney } from "../src/journey.js";
import { evidenceId, type SnapshotManifest, sha256 } from "../src/snapshot.js";
import { loadPack } from "../src/standards/index.js";

const pack = loadPack("rgaa");
const TESTS = Object.fromEntries(pack.criteria.map((c) => [c.id, Object.keys(c.tests ?? {}).map((t) => `${c.id}.${t}`)]));
const reference = loadReference();
const all = assertions(reference);

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

// Each check parses the whole corpus again, on a machine that may be busy.
vi.setConfig({ testTimeout: 30_000 });

/** A private copy of the reference, to break on purpose. */
function copy(): Reference {
  const root = mkdtempSync(join(tmpdir(), "u11y-reference-"));
  roots.push(root);
  cpSync(REFERENCE_DIR, join(root, "rgaa-golden"), { recursive: true });
  cpSync(join(REFERENCE_DIR, "..", "full-audit-app"), join(root, "full-audit-app"), { recursive: true });
  return loadReference(join(root, "rgaa-golden"));
}
const truthOf = (ref: Reference, variant: string) => ref.truths.find((t) => t.variant === variant)!;
const caseOf = (ref: Reference, variant: string, id: string) => truthOf(ref, variant).cases.find((c) => c.id === id)!;
const captureOf = (ref: Reference, variant: string, state: string) =>
  join(ref.dir, "rendered", variant, ".ultra11y", "pages", ref.manifest.states[state]!.capture);

describe("the reference corpus", () => {
  it("is the one its last revision sealed", () => {
    expect(integrityIssues(reference), "a deliberate change is sealed with scripts/record-rgaa-golden.mjs, apart from any engine fix").toEqual([]);
  });

  it("keeps each capture's own manifest true after the screenshots are dropped and the origin frozen", () => {
    const dirs = ["", "cases", "a", "b"]
      .map((v) => join(REFERENCE_DIR, "rendered", v, ".ultra11y", "pages"))
      .flatMap((d) => readdirSync(d).map((id) => join(d, id)));
    expect(dirs).toHaveLength(2 + CASE_PAGES.length + Object.keys(CASE_STATES).length + 2 * Object.keys(reference.manifest.states).length);
    for (const dir of dirs) {
      const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as SnapshotManifest;
      expect(m.evidence, dir).toBe(evidenceId(m));
      expect(Object.keys(m.artefacts).sort(), dir).toEqual(
        readdirSync(dir)
          .filter((f) => f !== "manifest.json")
          .sort(),
      );
      for (const [f, a] of Object.entries(m.artefacts)) expect(a.sha256, join(dir, f)).toBe(sha256(readFileSync(join(dir, f))));
    }
  });

  it("has a verifiable truth, for the version of the RGAA the engine ships", async () => {
    expect(reference.manifest.standard).toEqual({ key: pack.key, version: pack.baseVersion });
    expect(await truthIssues(reference, TESTS)).toEqual([]);
  });

  it("is asserted per occurrence, page and state, on both variants", () => {
    expect(new Set(all.map((a) => `${a.variant} ${a.id} ${a.state}`)).size).toBe(all.length);
    for (const a of all) expect(a.page, a.id).toMatch(/\.html$/);
    for (const variant of reference.manifest.variants)
      for (const state of Object.keys(reference.manifest.states))
        expect(
          all.some((a) => a.variant === variant && a.state === state),
          `${variant} ${state}`,
        ).toBe(true);
  });

  it("covers the 32 criteria the trap catalogue needs (#274)", () => {
    expect(Object.keys(reference.coverage.criteria)).toHaveLength(32);
    for (const id of Object.keys(reference.coverage.criteria)) expect(TESTS[id], id).toBeDefined();
  });

  // Only scripts/reference-review.mjs records a review, entry by entry, and it seals it at once.
  it("claims no human review that did not happen", () => {
    const { revisions } = reference.manifest;
    for (const { file, data, entries } of truthFiles(reference)) {
      expect(data.review, file).toBe(PENDING);
      for (const { key, row } of entries)
        if (row.review && row.review !== PENDING) {
          const { revision } = row.review;
          expect(revisions.find((r) => r.revision === revision + 1)?.change, key).toMatch(/^Human review: /);
        }
    }
  });

  it("needs no network and gives no answer away in what an auditor reads", () => {
    const files = ["site", "cases", join("rendered", "a"), join("rendered", "b"), join("rendered", "cases")].flatMap((d) =>
      readdirSync(join(REFERENCE_DIR, d), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => join(e.parentPath, e.name)),
    );
    for (const f of files) {
      expect(f.slice(REFERENCE_DIR.length)).not.toMatch(/conform|defect|valid|wrong|fail|\bnc\b|\bok\b|expected|truth/i);
      // The engine's own measures (axe.json, probes.json…) are evidence, not authored content.
      if (!["site", "cases"].some((d) => f.startsWith(join(REFERENCE_DIR, d))) && !f.endsWith("dom.html")) continue;
      const text = readFileSync(f, "utf8").replace(/<!-- ultra11y:capture [\s\S]*?-->/, "");
      expect(text, f).not.toMatch(/conforme|defect|rgaa|wcag|expected|truth|<!--(?!>)|\/\*|^\s*\/\//im);
      expect(text.replaceAll("http://www.w3.org/2000/svg", "").replaceAll(reference.manifest.environment.origin, ""), f).not.toMatch(/https?:\/\//);
    }
  });

  it("serves its pages locally, and never its truth", async () => {
    const { origin, close } = await serveReference();
    try {
      for (const variant of reference.manifest.variants)
        for (const s of Object.values(reference.manifest.states)) {
          const page = await fetch(`${origin}/${variant}/${s.page}`);
          expect(page.status).toBe(200);
          for (const [, ref] of (await page.text()).matchAll(/(?:src|href)="([^"#]+)/g)) expect((await fetch(new URL(ref!, page.url))).status, ref).toBe(200);
        }
      for (const path of ["/truth/a.json", "/..%2ftruth%2fa.json", "/..%2freference.json", "/.ultra11y/journeys/accueil.json"])
        expect((await fetch(origin + path)).status, path).toBe(404);
    } finally {
      await close();
    }
  });

  it("reaches each state by a step of a valid journey", () => {
    for (const [state, s] of Object.entries(reference.manifest.states)) {
      const { ok, journey } = validateJourney(JSON.parse(readFileSync(join(REFERENCE_DIR, "site", ".ultra11y", "journeys", `${s.journey}.json`), "utf8")));
      expect(ok, s.journey).toBe(true);
      expect(journey!.steps.length, state).toBeGreaterThanOrEqual(s.step);
    }
  });

  it("holds the states of the added pages to the journeys that reach them, and reads each page in one unit", () => {
    const journeys = join(REFERENCE_DIR, "cases", ".ultra11y", "journeys");
    const reached = readdirSync(journeys).flatMap((f) => {
      const { ok, journey } = validateJourney(JSON.parse(readFileSync(join(journeys, f), "utf8")));
      expect(ok, f).toBe(true);
      return [0, ...journey!.steps.map((_, i) => i + 1)].map((step) => `${journey!.name}#${step}`);
    });
    const captured = Object.keys(CASE_STATES).map((name) => {
      const meta = JSON.parse(readFileSync(join(scopeDir(reference, `cases/${name}`), "meta.json"), "utf8"));
      return `${meta.journey.name}#${meta.journey.step}`;
    });
    expect(captured.sort()).toEqual(reached.sort());
    const names = Object.values(CASE_UNITS).flat();
    expect(new Set(names).size).toBe(names.length);
    expect(names.sort()).toEqual([...CASE_PAGES, ...Object.keys(CASE_STATES)].sort());
  });
});

describe("a broken reference is refused", () => {
  it("an anchor that matches nothing, or another number of elements", async () => {
    const ref = copy();
    caseOf(ref, "a", "entrance-drawing").subject!.selector = "#dessin-absent";
    caseOf(ref, "b", "carousel-dots").subject!.count = 3;
    const issues = await truthIssues(ref, TESTS);
    expect(issues).toContain("a entrance-drawing: #dessin-absent matches 0 element(s) in accueil, expected 1");
    expect(issues).toContain("b carousel-dots: .pastille:not(.active) matches 2 element(s) in accueil, expected 3");
  });

  it("a defect of a golden page that names nothing, nothing that is there, or a test of another criterion", async () => {
    const ref = copy();
    const file = join(ref.dir, "non-conforme.expected.json");
    const { criteria, ...page } = JSON.parse(readFileSync(file, "utf8"));
    delete criteria["2.1"].subjects;
    criteria["1.4"].subjects = criteria["1.3"].subjects;
    criteria["6.2"].subjects[0].selector = "a[href='/absent']";
    criteria["5.5"].subjects[0].test = "5.4.1";
    writeFileSync(file, JSON.stringify({ ...page, criteria }));
    const issues = await truthIssues(ref, TESTS);
    expect(issues).toContain("non-conforme 2.1: an NC names the subjects it bears on, and only an NC does");
    expect(issues).toContain("non-conforme 1.4: an NC names the subjects it bears on, and only an NC does");
    for (const copy of ["source", "capture"])
      expect(issues).toContain(`non-conforme nameless-links: a[href='/absent'] matches 0 element(s) in the ${copy}, expected 2`);
    expect(issues).toContain("non-conforme hours-caption: 5.4.1 is not a test of 5.5 in rgaa 4.1.2");
  });

  it("a conformity of a golden page read on nothing, an absence that is not one, and an open verdict that asks for nothing", async () => {
    const ref = copy();
    const broken = async (page: string, change: (criteria: Record<string, GoldenRow>) => void) => {
      const file = join(ref.dir, `${page}.expected.json`);
      const before = readFileSync(file, "utf8");
      const { criteria, ...rest } = JSON.parse(before);
      change(criteria);
      writeFileSync(file, JSON.stringify({ ...rest, criteria }));
      const issues = await truthIssues(ref, TESTS);
      writeFileSync(file, before);
      return issues;
    };
    expect(await broken("conforme", (c) => delete c["2.1"]!.subject)).toEqual(["conforme 2.1: a C names the subjects it was read on, and only a C does"]);
    expect(await broken("conforme", (c) => Object.assign(c["2.1"]!.subject!, { count: 2 }))).toEqual(
      ["source", "capture"].map((of) => `conforme 2.1: iframe[title] matches 1 element(s) in the ${of}, expected 2`),
    );
    expect(await broken("non-conforme", (c) => delete c["1.4"]!.absence)).toEqual(["non-conforme 1.4: NA needs a proof of absence"]);
    expect(await broken("conforme", (c) => Object.assign(c["1.4"]!, { absence: { selector: "video", pattern: "setAttribute" } }))).toEqual([
      "conforme 1.4: video is present in the source",
      "conforme 1.4: video is present in the capture",
      "conforme 1.4: /setAttribute/ matches the source",
    ]);
    // A selector that could match nothing anywhere proves nothing: the twin page has what it looks for.
    expect(await broken("conforme", (c) => Object.assign(c["13.1"]!, { absence: { selector: "meta[http-equiv='rafraichir']" } }))).toEqual([
      "conforme 13.1: what is said to be absent is not on non-conforme either, where the criterion applies",
    ]);
    expect(await broken("conforme", (c) => delete c["8.2"]!.missing)).toEqual(["conforme 8.2: `missing` goes with manual, and only with it"]);
  });

  it("a proof of absence that does not hold", async () => {
    const ref = copy();
    truthOf(ref, "a").inventory["5.1"]!.absence = { selector: "table" };
    truthOf(ref, "a").inventory["13.1"]!.absence = { pattern: "addEventListener" };
    expect(await truthIssues(ref, TESTS)).toEqual([
      "a 5.1: table is present in donnees",
      "a 5.1: table is present in donnees-point",
      "a 13.1: /addEventListener/ matches a/app.js",
    ]);
  });

  it("a truth written for another version of the standard, or for a test that does not exist", async () => {
    const ref = copy();
    truthOf(ref, "a").standard.version = "4.1";
    caseOf(ref, "b", "logo-link").test = "6.2.9";
    delete truthOf(ref, "b").inventory["13.12"];
    const issues = await truthIssues(ref, TESTS);
    expect(issues).toContain("a standard: rgaa 4.1 is not rgaa 4.1.2");
    expect(issues).toContain("b logo-link: 6.2.9 is not a test of 6.2 in rgaa 4.1.2");
    expect(issues).toContain("b 13.12: criterion missing from the inventory");
  });

  it("a state that was not captured, not reached, or not declared", async () => {
    const ref = copy();
    rmSync(captureOf(ref, "a", "accueil-recherche"), { recursive: true });
    cpSync(join(captureOf(ref, "b", "inscription"), "dom.html"), join(captureOf(ref, "b", "inscription-envoi"), "dom.html"));
    delete ref.manifest.states["resultats-ajout"];
    const issues = await truthIssues(ref, TESTS);
    expect(issues).toContain("a accueil-recherche: state has no capture (accueil-03-click-css-ouvrir-recherche)");
    expect(issues).toContain("b inscription-envoi: state not reached: nothing matches #bilan:not(:empty)");
    expect(issues).toContain("a sorted-message: unknown state resultats-ajout");
  });

  it("an undeterminable criterion without what is missing, or quietly turned into C or NA", async () => {
    const silent = copy();
    delete truthOf(silent, "a").inventory["11.12"]!.missing;
    expect(await truthIssues(silent, TESTS)).toEqual(["a 11.12: `missing` goes with undetermined, and only with it"]);

    const turned = copy();
    const { inventory } = truthOf(turned, "a");
    inventory["11.12"] = { status: "NA", test: "11.12.1", reason: "nothing to see" };
    inventory["7.1"] = { status: "C", test: "7.1.3", reason: "the names are there" };
    expect(await truthIssues(turned, TESTS)).toEqual(["a 7.1: C although a case is undetermined", "a 11.12: NA needs a proof of absence"]);
  });

  it("an inventory that contradicts its cases", async () => {
    const ref = copy();
    truthOf(ref, "b").inventory["6.2"] = { status: "C", test: "6.2.1", reason: "every link has a text", subject: { state: "accueil", selector: "#logo" } };
    expect(await truthIssues(ref, TESTS)).toEqual(["b 6.2: NC in the inventory and NC among the cases go together"]);
  });

  it("a criterion of the trap catalogue that lost its failing case", async () => {
    const ref = copy();
    const b = truthOf(ref, "b");
    b.cases = b.cases.filter((c) => c.criterion !== "4.8");
    b.inventory["4.8"] = { status: "NA", test: "4.8.1", reason: "no chart", absence: { selector: "canvas" } };
    expect(await truthIssues(ref, TESTS)).toEqual(["coverage 4.8: needs a failing case and a control, or a stated limit"]);
  });

  it("a review that names no reviewer, or a revision that does not exist", async () => {
    const ref = copy();
    truthOf(ref, "a").review = { reviewedBy: "", date: "2026-01-01", revision: 1 };
    truthOf(ref, "b").review = { reviewedBy: "Auditor", date: "2026-01-01", revision: 99 };
    expect((await truthIssues(ref, TESTS)).map((i) => i.slice(0, 9))).toEqual(["a review:", "b review:"]);
  });

  it("a capture, a page, a journey or a truth modified, added or removed", () => {
    const ref = copy();
    expect(integrityIssues(ref)).toEqual([]);
    const at = (f: string) => join(ref.dir, "..", f);
    const capture = `rgaa-golden/rendered/a/.ultra11y/pages/${ref.manifest.states.accueil!.capture}/styles.json`;
    const journey = "full-audit-app/.ultra11y/journeys/contact.json";
    for (const f of [capture, "rgaa-golden/site/b/style.css", "rgaa-golden/truth/a.json"]) appendFileSync(at(f), " ");
    rmSync(at(journey));
    writeFileSync(at("rgaa-golden/site/a/extra.html"), "<p>");
    expect(existsSync(at(journey))).toBe(false);
    const { revision } = ref.manifest.revisions.at(-1)!;
    expect(integrityIssues(ref).sort()).toEqual(
      [
        `${capture}: modified`,
        "rgaa-golden/site/b/style.css: modified",
        "rgaa-golden/truth/a.json: modified",
        `${journey}: missing`,
        "rgaa-golden/site/a/extra.html: not in the manifest",
        `corpus digest differs from revision ${revision}`,
        `truth digest differs from revision ${revision}`,
      ].sort(),
    );
  });

  it("a manifest whose hashes were refreshed without a new revision", () => {
    const ref = copy();
    ref.manifest.revisions.at(-1)!.corpus = "0".repeat(64);
    expect(integrityIssues(ref)).toEqual([`corpus digest differs from revision ${ref.manifest.revisions.length}`]);
  });
});
