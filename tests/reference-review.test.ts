// THE HUMAN REVIEW OF THE FROZEN REFERENCE (scripts/reference-review.mjs, #273, #274): what the page
// asks, what its answers record, and what is refused. Every test works on a private copy and under a
// made-up name: nothing here reviews anything. The page itself is driven in
// tests/reference-review.e2e.test.ts.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTruth } from "../scripts/judgment-eval.mjs";
import { goldenPage, integrityIssues, loadReference, PENDING, REFERENCE_DIR, type Reference, sealRevision, truthFiles } from "../scripts/reference-corpus.mjs";
import {
  type Answer,
  type AnswerFile,
  applyAnswers,
  main,
  type ReviewData,
  renderPage,
  reviewData,
  reviewStatus,
  STRINGS,
} from "../scripts/reference-review.mjs";
import { loadCatalogue } from "../scripts/trap-catalogue.mjs";
import { AGENT_VARIABLES } from "../src/agent-session.js";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const REVIEWER = { by: "Reviewer One", env: {}, date: "2026-01-02" };
const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});
/** A private copy of the reference, with no review on record. */
function copy(): Reference {
  const root = mkdtempSync(join(tmpdir(), "u11y-review-"));
  roots.push(root);
  cpSync(REFERENCE_DIR, join(root, "rgaa-golden"), { recursive: true });
  cpSync(join(REFERENCE_DIR, "..", "full-audit-app"), join(root, "full-audit-app"), { recursive: true });
  const ref = loadReference(join(root, "rgaa-golden"));
  for (const { file, data, entries } of truthFiles(ref)) {
    for (const e of entries) delete e.row.review;
    data.review = PENDING;
    writeFileSync(join(ref.dir, file), `${JSON.stringify(data, null, 2)}\n`);
  }
  delete ref.manifest.entries;
  sealRevision(ref, "A copy without any review.");
  delete ref.manifest.entries;
  writeFileSync(join(ref.dir, "reference.json"), `${JSON.stringify(ref.manifest, null, 2)}\n`);
  return loadReference(ref.dir);
}
const entriesOf = (ref: Reference) => new Map(truthFiles(ref).flatMap((f) => f.entries.map((e) => [e.key, e])));
/** What the page would export for these answers. */
function answersOf(ref: Reference, given: Record<string, Answer | [Answer, string]>): AnswerFile {
  const entries = entriesOf(ref);
  return {
    format: "ultra11y-reference-review",
    standard: ref.manifest.standard,
    revision: ref.manifest.revisions.at(-1)!.revision,
    answers: Object.fromEntries(
      Object.entries(given).map(([key, a]) => [
        key,
        { answer: Array.isArray(a) ? a[0] : a, comment: Array.isArray(a) ? a[1] : "", sha: entries.get(key)?.sha ?? "0".repeat(64) },
      ]),
    ),
  };
}
const bytes = (ref: Reference) => [...truthFiles(ref).map((f) => f.file), "reference.json"].map((f) => readFileSync(join(ref.dir, f), "utf8")).join("");
/** The truth without its reviews. */
const verdicts = (ref: Reference) => truthFiles(ref).flatMap((f) => f.entries.map((e) => [e.key, e.sha]));
const CASE = "a/case/entrance-drawing";
const TRAP = "trap/6.2-link-with-image-without-alt";

describe("recording the answers", () => {
  it("writes who, when and which revision on the entries agreed with, seals it, and changes no verdict", () => {
    const ref = copy();
    const { revision } = ref.manifest.revisions.at(-1)!;
    const before = verdicts(ref);
    const r = applyAnswers(ref, answersOf(ref, { [CASE]: "agree", "conforme/criterion/1.4": "agree", [TRAP]: "agree" }), REVIEWER);
    expect(r).toMatchObject({ agreed: [CASE, "conforme/criterion/1.4", TRAP], left: [], stale: [], sealed: revision + 1 });

    const after = loadReference(ref.dir);
    const review = { reviewedBy: "Reviewer One", date: "2026-01-02", revision };
    const entries = entriesOf(after);
    for (const key of r.agreed) expect(entries.get(key)!.row.review, key).toEqual(review);
    expect([...entries.values()].filter((e) => e.row.review)).toHaveLength(3);
    expect(verdicts(after)).toEqual(before);
    expect(integrityIssues(after)).toEqual([]);
    expect(after.manifest.revisions.at(-1)!.change).toMatch(/^Human review: 3 entries agreed with .* No expected verdict changed\.$/);
    // The grid says of itself that nobody reviewed it: that is no longer so.
    expect(readFileSync(join(ref.dir, "conforme.expected.json"), "utf8")).not.toContain("No human review");
    expect(readFileSync(join(ref.dir, "non-conforme.expected.json"), "utf8")).toContain("No human review");
  });

  it("leaves pending what was disagreed with or could not be told, with the comment, and writes nothing for it", () => {
    const ref = copy();
    const before = bytes(ref);
    const r = applyAnswers(
      ref,
      answersOf(ref, { [CASE]: ["disagree", "The alternative is too long."], "b/case/logo-link": ["cannot-tell", "The name is not shown."] }),
      REVIEWER,
    );
    expect(r.left).toEqual([
      { key: CASE, answer: "disagree", comment: "The alternative is too long." },
      { key: "b/case/logo-link", answer: "cannot-tell", comment: "The name is not shown." },
    ]);
    expect(r.sealed).toBeUndefined();
    expect(bytes(ref)).toBe(before);
  });

  it("takes a partial review, then another, and the same answers again without sealing anything", () => {
    const ref = copy();
    const first = answersOf(ref, { [CASE]: "agree" });
    applyAnswers(ref, first, REVIEWER);
    const before = bytes(ref);
    const again = loadReference(ref.dir);
    expect(applyAnswers(again, first, { ...REVIEWER, by: "Reviewer Two" })).toMatchObject({ agreed: [], already: [CASE] });
    expect(bytes(ref)).toBe(before);
    expect(applyAnswers(again, answersOf(ref, { [CASE]: "agree", "b/case/entrance-drawing": "agree" }), REVIEWER).agreed).toEqual(["b/case/entrance-drawing"]);
    expect(integrityIssues(loadReference(ref.dir))).toEqual([]);
  });

  it("refuses an answer given on another truth, and keeps the others", () => {
    const ref = copy();
    const answers = answersOf(ref, { [CASE]: "agree", "b/case/entrance-drawing": "agree", "a/case/never-written": "agree" });
    const file = join(ref.dir, "truth", "a.json");
    writeFileSync(file, readFileSync(file, "utf8").replace("which no text gives; its alt says so.", "which no text gives."));
    sealRevision(ref, "The reason of a case is worded again.");
    const r = applyAnswers(loadReference(ref.dir), answers, REVIEWER);
    expect(r.stale.map((s) => s.key)).toEqual([CASE, "a/case/never-written"]);
    expect(r.agreed).toEqual(["b/case/entrance-drawing"]);
    expect(entriesOf(ref).get(CASE)!.review).toBe(PENDING);
  });

  it.each<[string, (a: AnswerFile) => unknown, object, RegExp]>([
    ["a missing name", (a) => a, { by: "  " }, /who reviewed\?/],
    ["the session of a coding agent", (a) => a, { env: { [AGENT_VARIABLES[0]!]: "1" } }, /a coding agent runs this session/],
    ["a file that is not the page's", () => ({ answers: {} }), {}, /not a file of answers/],
    [
      "answers about another version of the standard",
      (a) => ({ ...a, standard: { key: "rgaa", version: "4.1" } }),
      {},
      /rgaa 4\.1, the reference is rgaa 4\.1\.2/,
    ],
  ])("refuses %s, and writes nothing", (_, file, opts, message) => {
    const ref = copy();
    const before = bytes(ref);
    const r = applyAnswers(ref, file(answersOf(ref, { [CASE]: "agree" })), { ...REVIEWER, ...opts });
    expect(r.refused).toMatch(message);
    expect(bytes(ref)).toBe(before);
  });

  it("refuses a reference that moved since its last revision", () => {
    const ref = copy();
    const answers = answersOf(ref, { [CASE]: "agree" });
    writeFileSync(join(ref.dir, "site", "a", "extra.html"), "<p>");
    expect(applyAnswers(ref, answers, REVIEWER).refused).toContain("site/a/extra.html: not in the manifest");
  });
});

describe("a review on record", () => {
  it("covers the inventory line once every case it rests on is reviewed, and a trap once its case is", () => {
    const ref = copy();
    const line = entriesOf(ref).get("b/criterion/1.2")!;
    expect(line.follows!.length).toBeGreaterThan(1);
    const trap = "trap/6.2-link-with-silent-image"; // points at b/logo-link
    const [last, ...others] = line.follows!;
    applyAnswers(ref, answersOf(ref, { ...Object.fromEntries(others.map((k) => [k, "agree" as const])), [trap]: "agree" }), REVIEWER);
    let now = entriesOf(ref);
    expect(now.get("b/criterion/1.2")!.review).toBe(PENDING);
    expect(now.get(trap)!.review).toBe(PENDING);
    expect(loadCatalogue(ref).traps.find((t) => `trap/${t.id}` === trap)!.review).toBe(PENDING);

    applyAnswers(ref, answersOf(ref, { [last!]: "agree", "b/case/logo-link": "agree" }), REVIEWER);
    now = entriesOf(ref);
    expect(now.get("b/criterion/1.2")!.review).toMatchObject({ reviewedBy: "Reviewer One" });
    expect(now.get("b/criterion/1.2")!.row.review).toBeUndefined();
    expect(loadCatalogue(ref).traps.find((t) => `trap/${t.id}` === trap)!.review).toMatchObject({ reviewedBy: "Reviewer One" });
    expect(reviewStatus(ref).find((s) => s.file === "truth/b.json")!.following).toBeGreaterThan(0);
  });

  it("goes back to pending when the entry changes, and the integrity check says so", () => {
    const ref = copy();
    const { revision } = ref.manifest.revisions.at(-1)!;
    applyAnswers(ref, answersOf(ref, { [CASE]: "agree", "b/case/entrance-drawing": "agree" }), REVIEWER);
    const file = join(ref.dir, "truth", "a.json");
    writeFileSync(file, readFileSync(file, "utf8").replace("which no text gives; its alt says so.", "which no text gives."));
    expect(integrityIssues(ref)).toContain(`${CASE}: modified since the last sealed revision`);

    sealRevision(ref, "The reason of a case is worded again.");
    expect(integrityIssues(ref)).toEqual([`${CASE}: changed in revision ${revision + 2}, after its review on revision ${revision}: put ${PENDING} back`]);
    expect(entriesOf(ref).get(CASE)!.review).toBe(PENDING);
    expect(entriesOf(ref).get("b/case/entrance-drawing")!.review).not.toBe(PENDING);

    const truth = JSON.parse(readFileSync(file, "utf8"));
    truth.cases[0].review = PENDING;
    writeFileSync(file, `${JSON.stringify(truth, null, 2)}\n`);
    sealRevision(ref, "The case awaits its review again.");
    expect(integrityIssues(ref)).toEqual([]);
  });

  it("is refused when it is incomplete, or written on a whole file older than one of its entries", () => {
    const ref = copy();
    const write = (review: unknown) => {
      const file = join(ref.dir, "truth", "traps.json");
      writeFileSync(file, `${JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), review }, null, 2)}\n`);
      sealRevision(ref, "A review written by hand.");
    };
    write({ reviewedBy: "", date: "2026-01-02", revision: 1 });
    expect(integrityIssues(ref)).toEqual([expect.stringContaining("truth/traps.json: a review names its reviewer")]);
    write({ reviewedBy: "Reviewer One", date: "2026-01-02", revision: 1 });
    expect(integrityIssues(ref)).toContain(
      `${TRAP}: changed in revision ${ref.manifest.revisions.length - 1}, after its review on revision 1: put ${PENDING} back`,
    );
  });

  it("makes a file reviewed for the benchmark once each of its entries is, and not before", () => {
    const ref = copy();
    const asked = truthFiles(ref).flatMap((f) => f.entries.filter((e) => !e.follows).map((e) => e.key));
    const answer = (keys: string[]) => applyAnswers(ref, answersOf(ref, Object.fromEntries(keys.map((k) => [k, "agree"]))), REVIEWER);
    const pendingIn = (unit: string) => loadTruth(ref).grid[unit]!.filter((r) => r.review === PENDING).length;

    expect(pendingIn("a")).toBe(106);
    const [one, ...rest] = asked.filter((k) => k.startsWith("a/"));
    answer(rest);
    expect(pendingIn("a")).toBe(1);
    answer([one!]);
    expect(pendingIn("a")).toBe(0);
    expect(pendingIn("b")).toBe(106);
    expect(reviewStatus(ref)).toContainEqual(expect.objectContaining({ file: "truth/a.json", pending: 0 }));

    answer(asked.filter((k) => !k.startsWith("a/")));
    expect(loadTruth(ref).identity.review.pendingHumanReview.n).toBe(0);
    expect(integrityIssues(ref)).toEqual([]);
  });
});

describe("the command", () => {
  async function run(ref: Reference, argv: string[], env: Record<string, string> = {}) {
    const out: string[] = [];
    const say = (line: string) => void out.push(line);
    const code = await main(argv, { dir: ref.dir, env, log: say, error: say });
    return { code, text: out.join("\n") };
  }
  function exported(ref: Reference, given: Parameters<typeof answersOf>[1]): string {
    const file = join(ref.dir, "..", "answers.json");
    writeFileSync(file, JSON.stringify(answersOf(ref, given)));
    return file;
  }

  it("says what was recorded, what was not and why, entry by entry", async () => {
    const ref = copy();
    const file = exported(ref, { [CASE]: "agree", "b/case/logo-link": ["disagree", "The image\nhas a name."], "b/case/poster-image": "cannot-tell" });
    const { code, text } = await run(ref, ["--apply", file, "--by", "Reviewer One"]);
    expect(code).toBe(0);
    expect(text).toMatch(/1 entry recorded as reviewed by Reviewer One\. Revision \d+ is sealed\./);
    expect(text).toContain("b/case/logo-link (disagree): The image has a name.");
    expect(text).toContain("b/case/poster-image (cannot tell): NO COMMENT");
    expect(text).toMatch(/\d+ entries not answered yet/);

    const status = await run(ref, ["--status", "--answers", file]);
    expect(status.text).toMatch(/truth\/a\.json: 2 of \d+ reviewed \(1 through their cases\), \d+ pending, of which 0 disagreed with/);
    expect(status.text).toMatch(/truth\/b\.json: 0 of \d+ reviewed, \d+ pending, of which 1 disagreed with and 1 that could not be told/);
  });

  it("fails without a name, for an agent, on an unreadable file or an answer to another truth", async () => {
    const ref = copy();
    const file = exported(ref, { [CASE]: "agree" });
    expect(await run(ref, ["--apply", file])).toMatchObject({ code: 1, text: expect.stringContaining("--by") });
    expect(await run(ref, ["--apply", file, "--by", "Reviewer One"], { CLAUDECODE: "1" })).toMatchObject({ code: 1, text: expect.stringContaining("Refused") });
    expect((await run(ref, ["--apply", join(ref.dir, "none.json"), "--by", "Reviewer One"])).code).toBe(2);
    expect((await run(ref, ["--lang", "de"])).code).toBe(2);
    const unknown = exported(ref, { "a/case/never-written": "agree" });
    expect(await run(ref, ["--apply", unknown, "--by", "Reviewer One"])).toMatchObject({ code: 1, text: expect.stringContaining("a/case/never-written") });
    expect(integrityIssues(loadReference(ref.dir))).toEqual([]);
  });

  it("is not published", () => {
    expect(JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")).files).toContain("!scripts/reference-review.*");
  });
});

describe("what the page asks", () => {
  let ref: Reference;
  let data: ReviewData;
  beforeAll(async () => {
    ref = copy();
    data = await reviewData(ref, { draw: false });
  });

  it("puts each pending entry on one screen, and never what follows from its cases", () => {
    const shown = data.screens.flatMap((s) => s.keys);
    expect(new Set(shown).size).toBe(shown.length);
    const expected = truthFiles(ref).flatMap((f) => f.entries.filter((e) => !e.follows).map((e) => e.key));
    expect([...shown].sort()).toEqual([...expected].sort());
  });

  it("asks the cases first, twins side by side, then the lines without a case, then what the traps add", () => {
    const phases = data.screens.map((s) => s.phase);
    expect(phases).toEqual([...phases].sort((a, b) => ["cases", "lines", "traps"].indexOf(a) - ["cases", "lines", "traps"].indexOf(b)));
    expect(data.screens[0]!.keys).toEqual([CASE, "b/case/entrance-drawing"]);
    for (const s of data.screens.filter((x) => x.phase === "lines")) for (const k of s.keys) expect(k).toMatch(/\/criterion\//);
    for (const s of data.screens.filter((x) => x.phase === "traps")) for (const k of s.keys) expect(data.entries[k]!.trap!.of, k).toBeDefined();
    // A lone case is never alone on its screen.
    for (const s of data.screens.filter((x) => x.phase !== "lines" && x.keys.length === 1)) expect(data.entries[s.beside!], s.title).toBeDefined();
  });

  it("shows where each failure of a golden page is: the elements, the test and the reason of each", () => {
    for (const { criterion, id } of goldenPage(ref, "non-conforme").cases)
      expect(data.entries[`non-conforme/criterion/${criterion}`]!.subjects, id).toBeDefined();
    const e = data.entries["non-conforme/criterion/1.1"]!;
    expect(e.subjects!.map((x) => [x.selector, x.test])).toEqual([
      ["input[type='image']", "1.1.3"],
      ["img:not([alt])", "1.1.1"],
      ["area:not([alt])", "1.1.2"],
    ]);
    // The official text of each of these tests is on the screen, and the markup of each element.
    expect(e.tests).toEqual(["1.1.3", "1.1.1", "1.1.2"]);
    for (const tag of ["<input", "<img", "<area"]) expect((e.excerpts as string[])[0]).toContain(tag);
    expect(data.entries["conforme/criterion/1.1"]!.subjects).toBeUndefined();
  });

  it("asks nothing again once it is reviewed", async () => {
    const other = copy();
    applyAnswers(other, answersOf(other, { [CASE]: "agree", "b/case/entrance-drawing": "agree" }), REVIEWER);
    const left = await reviewData(loadReference(other.dir), { draw: false });
    expect(left.screens).toHaveLength(data.screens.length - 1);
    expect(left.screens.flatMap((s) => s.keys)).not.toContain(CASE);
  });

  it("speaks French or English through the same strings, and escapes what it holds", () => {
    expect(Object.keys(STRINGS.fr)).toEqual(Object.keys(STRINGS.en));
    for (const lang of ["fr", "en"] as const) {
      const html = renderPage(data, lang);
      expect(html).toContain(`<html lang="${lang}">`);
      expect(html).toContain(`<h1>${STRINGS[lang].title}</h1>`);
      expect(html).not.toMatch(/\{\{\w+\}\}/);
      const held = html.slice(html.indexOf('id="data">') + 10);
      expect(held.slice(0, held.indexOf("</script>"))).not.toContain("<");
    }
  });
});
