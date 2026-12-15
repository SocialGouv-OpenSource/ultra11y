// #242 — THE ENGINE'S OWN CONFORMITIES REST ON EVIDENCE TOO.
//
// Reproduced first: one page of the frozen reference, its dom.html cut at 900 bytes, and `audit`
// published RGAA 11.5 and 11.9 « not applicable » over a page that has forms. Emptied, it closed
// eight criteria. The collection diagnostic of the same run said `truncated`, then `empty`.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAudit } from "../src/audit.js";
import { main } from "../src/cli.js";
import { derivePages, pageView } from "../src/pages.js";
import { renderPackReport } from "../src/report.js";
import { mergeSnapshotAudit } from "../src/scan.js";
import { PAGES_DIR } from "../src/snapshot.js";
import { unwrapAudit } from "../src/standards/document.js";
import { derivePackResults, loadPack } from "../src/standards/index.js";
import type { AuditResult } from "../src/types.js";
import { withholdClosures } from "../src/verdict-support.js";

const CAPTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "rgaa-golden", "rendered", "b", PAGES_DIR);
const HOME = "accueil-00-start";
const RESULTS = "recherche-00-start";
const FOUR = ["2.1", "5.8", "8.3", "8.5"];

const here = process.cwd();
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-closures-"));
  process.chdir(root);
});
afterEach(() => {
  process.chdir(here);
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const at = (page: string, file: string): string => join(root, PAGES_DIR, page, file);
const place = (page: string): void => {
  mkdirSync(join(root, PAGES_DIR), { recursive: true });
  cpSync(join(CAPTURES, page), join(root, PAGES_DIR, page), { recursive: true });
};
const cut = (page: string): void => writeFileSync(at(page, "dom.html"), readFileSync(at(page, "dom.html")).subarray(0, 900));

/** What `audit --json` publishes, read back as every `--in` consumer does. */
async function audit(standard = "rgaa", ...flags: string[]): Promise<AuditResult> {
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((m?: unknown) => void out.push(String(m)));
  vi.spyOn(console, "error").mockImplementation(() => {});
  await main(["audit", ".", "--standard", standard, "--json", ...flags]);
  return unwrapAudit(JSON.parse(out.join("\n"))) as AuditResult;
}
/** The criteria published conforming: the ones whose absence an agent still has to confirm are open. */
const closed = (a: AuditResult, page?: string): string[] => {
  const view = page ? pageView(a, derivePages(a, a.scope.pages!).find((p) => p.id === page)!) : a;
  return derivePackResults(view, "rgaa", page)
    .filter((r) => r.status === "C" && !r.judgment)
    .map((r) => r.id);
};
const row = (a: AuditResult, id: string) => derivePackResults(a, "rgaa").find((r) => r.id === id)!;
const coreClosed = (a: AuditResult): string[] => a.criteria.filter((c) => c.status === "C").map((c) => c.id);

describe("a conformity the engine derives needs the document it was searched in", () => {
  it("whole: the four closures stand, for the run and on the page", async () => {
    place(HOME);
    const a = await audit();
    expect(closed(a)).toEqual(FOUR);
    expect(closed(a, HOME)).toEqual(FOUR);
    expect(coreClosed(a)).toContain("1.2.1");
  });

  it.each([
    ["cut short", () => cut(HOME), "truncated"],
    ["empty", () => writeFileSync(at(HOME, "dom.html"), ""), "empty"],
    [
      "another page's",
      () => {
        cpSync(join(CAPTURES, RESULTS, "dom.html"), at(HOME, "dom.html"));
      },
      "mismatch",
    ],
  ])("%s: nothing is concluded from it, and each criterion says why", async (_name, damage, cause) => {
    place(HOME);
    damage();
    const a = await audit();
    expect(closed(a)).toEqual([]);
    expect(closed(a, HOME)).toEqual([]);
    expect(coreClosed(a)).toEqual([]);
    for (const id of [...FOUR, "11.5", "11.9"]) expect(row(a, id).status, id).not.toBe("C");
    expect(row(a, "2.1")).toMatchObject({ status: "manual" });
    expect(row(a, "2.1").inapplicable).toBeUndefined();
    expect(row(a, "2.1").refusals).toContainEqual(
      expect.objectContaining({ criterion: "2.1", verdict: "NA", tests: ["2.1.1"], page: HOME, cause, artefact: "dom.html" }),
    );
    // The core grid keeps the same reason, and counts the criterion as still to assess.
    const core = a.criteria.find((c) => c.id === "1.2.1")!;
    expect(core).toMatchObject({ status: "manual", refusals: [expect.objectContaining({ page: HOME }), ...(core.refusals ?? []).slice(1)] });
    expect(a.residualRisks.map((r) => r.criteriaId)).toContain("1.2.1");
    expect(a.guidelines.find((g) => g.key === "1.2")!.c).toBe(0);
    // …and the report shows it, once for all the criteria it holds back.
    const md = renderPackReport(a, loadPack("rgaa"), "fr");
    expect(md).toContain("Conformités proposées et refusées, faute de preuves collectées");
    expect(md).toMatch(new RegExp(`^- [^\\n]*2\\.1, [^\\n]*page ${HOME}[^\\n]*dom\\.html`, "m"));
  });

  it("keeps what the cut document does prove: a non-conformity stands", async () => {
    place(HOME);
    writeFileSync(at(HOME, "dom.html"), `<html><head><title>x</title></head><body><p>Texte</p><img src="a.png"><a href="/x"></a>`);
    const a = await audit();
    expect(row(a, "6.2").status).toBe("NC");
    expect(row(a, "6.2").findings.length).toBeGreaterThan(0);
    expect(row(a, "2.1").status).toBe("manual");
  });

  it("one good page and one cut: the run concludes nothing, the good page keeps its own", async () => {
    place(HOME);
    place(RESULTS);
    const whole = await audit();
    expect(closed(whole)).toEqual(expect.arrayContaining(["2.1"]));
    cut(RESULTS);
    const a = await audit();
    expect(closed(a)).toEqual([]);
    expect(closed(a, HOME)).toEqual(FOUR);
    expect(closed(a, RESULTS)).toEqual([]);
    expect(row(a, "2.1").refusals!.map((r) => r.page)).toEqual(expect.not.arrayContaining([HOME]));
    // The core page grid says the same.
    const pages = derivePages(a, a.scope.pages!);
    const on = (page: string) => pages.find((p) => p.id === page)!.criteria.find((c) => c.id === "1.2.1")!;
    expect(on(HOME)).toMatchObject({ status: "C", inapplicable: true });
    expect(on(RESULTS).status).toBe("manual");
  });

  it("a page whose folder holds another page's document counts, whatever page that document names", async () => {
    place(HOME);
    cpSync(join(root, PAGES_DIR, HOME), join(root, PAGES_DIR, "copie"), { recursive: true });
    // Not byte for byte the same file, which the audit would read once.
    writeFileSync(at("copie", "dom.html"), readFileSync(at(HOME, "dom.html"), "utf8").replace("</body>", "<p>Copie</p></body>"));
    expect(closed(await audit())).toEqual([]);
  });

  it("a declared page nobody captured holds the run's closures, not the captured page's", async () => {
    place(HOME);
    writeFileSync(
      join(root, ".ultra11yrc.json"),
      JSON.stringify({ sample: { pages: [{ id: "absente", name: "Absente", url: "http://127.0.0.1/absente", kind: "other" }] } }),
    );
    const a = await audit();
    expect(closed(a)).toEqual([]);
    expect(row(a, "2.1").refusals).toEqual([expect.objectContaining({ page: "absente", cause: "not-collected" })]);
    expect(closed(a, HOME)).toEqual(FOUR);
  });
});

describe("what the search never read takes nothing away", () => {
  it("no manifest (an older capture, another producer's): the DOM, whole, is enough", async () => {
    place(HOME);
    for (const f of [
      "manifest.json",
      "styles.json",
      "boxes.json",
      "css.json",
      "axe.json",
      "probes.json",
      "scripts.json",
      "axtree.json",
      "sr.json",
      "media.json",
    ])
      rmSync(at(HOME, f), { force: true });
    expect(closed(await audit())).toEqual(FOUR);
    cut(HOME);
    expect(closed(await audit())).toEqual([]);
  });

  it("a measure that was not taken keeps the closures", async () => {
    place(HOME);
    expect(existsSync(at(HOME, "screen.png"))).toBe(false);
    rmSync(at(HOME, "axe.json"));
    expect(closed(await audit())).toEqual(FOUR);
  });

  it("an audit of sources alone is unchanged", async () => {
    writeFileSync(join(root, "page.html"), `<!doctype html><html lang="fr"><head><title>Page</title></head><body><main><h1>Page</h1></main></body></html>`);
    const a = await audit();
    const raw = runAudit({ inputs: ["."] });
    expect(closed(a)).toEqual(closed(raw));
    expect(closed(a).length).toBeGreaterThan(4);
    expect(coreClosed(a)).toEqual(coreClosed(raw));
  });
});

describe("a closure set aside comes back with its evidence", () => {
  it("once the page is captured again, and is asked again of the captures at hand", async () => {
    place(HOME);
    const whole = await audit();
    const good = structuredClone(whole.scope.collection!);
    cut(HOME);
    const held = await audit();
    expect(coreClosed(held)).toEqual([]);
    // Folding a new reading starts from what the engine derived, not from what was set aside.
    const merged = mergeSnapshotAudit(held, runAudit({ inputs: [join(CAPTURES, HOME, "dom.html")] }));
    merged.scope.collection = good;
    withholdClosures(merged);
    expect(merged.criteria.find((c) => c.id === "1.2.1")).toMatchObject({ status: "C", inapplicable: true });
    expect(merged.residualRisks.map((r) => r.criteriaId)).not.toContain("1.2.1");
    // Twice is the same as once.
    const once = structuredClone(held);
    withholdClosures(once);
    expect(once).toEqual(held);
  });

  it("check reads the captures as they are now: a page cut since the audit reopens its criteria", async () => {
    place(HOME);
    const file = join(root, "audit.json");
    await audit("rgaa", "--out", file);
    const undecided = async (): Promise<string[]> => {
      const out: string[] = [];
      vi.spyOn(console, "log").mockImplementation((m?: unknown) => void out.push(String(m)));
      await main(["check", "--in", file, "--standard", "rgaa", "--require-decided", "--json"]);
      return (JSON.parse(out.join("\n")) as { decided: { undecided: string[] } }).decided.undecided;
    };
    expect(await undecided()).not.toContain("2.1");
    cut(HOME);
    expect(await undecided()).toContain("2.1");
  });
});
