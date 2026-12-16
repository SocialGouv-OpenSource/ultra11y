// ONE FILE, HOWEVER ITS PATH IS WRITTEN. On macOS `/tmp` is `/private/tmp`, and a project may sit behind a
// link anywhere: the shell gives the address it was typed with, the process its own. An audit run by one
// refused the citations, and lost the ledger, written by the other.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type AdjudicationFile,
  type AdjudicationItem,
  applyAdjudication,
  buildAdjudicationWorklist,
  citableFile,
  writeAdjudication,
} from "../src/adjudicate.js";
import { runAudit } from "../src/audit.js";
import { emptyLedger, entriesFrom, mergeLedger, replayLedger } from "../src/ledger.js";
import { fileOnPage } from "../src/pages.js";
import { PAGES_DIR } from "../src/snapshot.js";
import { buildTickets } from "../src/tickets/grain.js";
import type { PageScope } from "../src/types.js";
import { wholeCapture, writeSnapshot } from "./complete-capture.js";

const HTML = `<!DOCTYPE html>
<html lang="fr"><head><title>Page</title></head><body><main><h1>Page</h1>
<form><label for="champ">Votre saisie</label><input id="champ" type="text"><input type="text"></form>
</main></body></html>
`;
const LABEL = { line: 3, selector: "label", snippet: '<label for="champ">Votre saisie</label>' };

const base = realpathSync(mkdtempSync(join(tmpdir(), "u11y-linked-")));
const real = join(base, "project");
const link = join(base, "by-link");
const prev = process.cwd();
beforeAll(() => {
  for (const d of [real, join(base, "elsewhere")]) mkdirSync(d);
  writeFileSync(join(real, "page.html"), HTML);
  writeFileSync(join(base, "elsewhere", "other.html"), HTML);
  symlinkSync(real, link);
  symlinkSync(join(base, "elsewhere"), join(real, "out"));
  writeSnapshot(real, wholeCapture("accueil", HTML));
  process.chdir(real);
});
afterAll(() => {
  process.chdir(prev);
  rmSync(base, { recursive: true, force: true });
});

const audited = (...inputs: string[]) => runAudit({ inputs });
const itemOf = (audit: ReturnType<typeof audited>): AdjudicationItem =>
  buildAdjudicationWorklist(audit, { standard: "rgaa" }).find((i) => i.criteriaId === "11.2")!;
const failing = (audit: ReturnType<typeof audited>, file: string): AdjudicationFile => ({
  tool: "ultra11y",
  kind: "adjudication",
  schemaVersion: 2,
  standard: "rgaa",
  auditDate: audit.date,
  scope: { criteria: ["11.2"] },
  items: [{ ...itemOf(audit), verdict: "NC", justification: "", findings: [{ ...LABEL, file, message: "Vague label.", normativeRef: "11.2.1" }] }],
});

describe("a file reached through a link", () => {
  const spellings = () => ["page.html", join(real, "page.html"), join(link, "page.html")];

  it.each([
    ["the link", () => [join(link, "page.html")]],
    ["its own address", () => [join(real, "page.html")]],
    ["a relative path", () => ["page.html"]],
    ["the folder, by the link", () => [link]],
  ])("is cited by any of its addresses when the audit read it by %s", (_by, inputs) => {
    for (const file of spellings()) {
      const audit = audited(...inputs());
      const r = applyAdjudication(audit, failing(audit, file), { cwd: "." });
      expect(r.rejectedCriteria, `${file}: ${r.issues.join("\n")}`).toEqual([]);
      expect(citableFile(audit)(file), file).toBe(true);
    }
  });

  it("is never a way out of what was audited", () => {
    for (const input of [link, real, "."]) {
      const audit = audited(input);
      for (const file of ["out/other.html", join(link, "out", "other.html"), join(link, "..", "elsewhere", "other.html"), "../elsewhere/other.html"]) {
        const r = applyAdjudication(audit, failing(audit, file), { cwd: "." });
        expect(r.rejectedCriteria, `${input} → ${file}`).toEqual(["11.2"]);
        expect(citableFile(audit)(file), `${input} → ${file}`).toBe(false);
      }
      for (const file of [`${PAGES_DIR}/../../../elsewhere/other.html`, `${link}/${PAGES_DIR}/../../out/other.html`])
        expect(citableFile(audit)(file), file).toBe(false);
    }
  });

  it("is the same capture too", () => {
    const audit = audited(join(link, PAGES_DIR, "accueil", "dom.html"));
    for (const root of [".", real, link]) expect(citableFile(audit)(join(root, PAGES_DIR, "accueil", "dom.html")), root).toBe(true);
  });

  it("is named by its path in the project: in the worklist, the ledger, a page's sources and a ticket", () => {
    const audit = audited(join(link, "page.html"));
    const { todoPath } = writeAdjudication([itemOf(audit)], "brief", { standard: "rgaa", auditDate: audit.date });
    const written = JSON.parse(readFileSync(todoPath, "utf8")) as AdjudicationItem[] | { items: AdjudicationItem[] };
    const [item] = Array.isArray(written) ? written : written.items;
    expect(new Set(item!.evidence.map((e) => e.file))).toEqual(new Set(["page.html"]));
    const [entry] = entriesFrom(failing(audit, join(link, "page.html")), new Set(["11.2"]), audit.date, ".");
    expect(entry!.findings![0]!.file).toBe("page.html");
    expect(entry!.evidenceFiles).toEqual(["page.html"]);
    // Recorded by one address, replayed by another.
    for (const input of spellings()) {
      const replay = replayLedger(audited(input), mergeLedger(emptyLedger("rgaa"), "rgaa", [entry!]), { cwd: ".", standard: "rgaa" });
      expect(replay.fresh, input).toEqual(["11.2"]);
    }
    expect(fileOnPage(join(real, "page.html"), { id: "p", sources: [join(link, "page.html")] } as PageScope)).toBe(true);
    const titles = (input: string) =>
      buildTickets(audited(input), { grain: "file", standard: "rgaa", lang: "fr", baseDir: process.cwd() }).tickets.map((t) => t.title);
    expect(titles(join(link, "page.html"))).toEqual(titles("page.html"));
  });
});
