// A SAVED AUDIT AGAINST THE EVIDENCE THAT IS THERE NOW. Whoever reads one publishes from it: every command
// that takes `--in` is walked here, on an audit a person validated whole, before and after a page's
// capture is deleted. Synthetic captures, made-up auditor, no model, no browser.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { buildCollection, heldToRead } from "../src/collection.js";
import { conformityStatus } from "../src/conformity.js";
import { savedAudit } from "../src/saved-audit.js";
import { packAuditDocument, unwrapAudit } from "../src/standards/document.js";
import type { AuditResult } from "../src/types.js";
import { answered, proposedAudit, recapture, review } from "./reviewed-audit.js";

const SRC = join(import.meta.dirname, "..", "src");
const prev = process.cwd();
let root: string;
let audit: AuditResult;
beforeEach(async () => {
  const proposed = proposedAudit();
  root = proposed.root;
  audit = review(proposed.audit, root, answered).audit;
  process.chdir(root);
  mkdirSync("audits");
  writeFileSync("audits/audit.json", JSON.stringify(packAuditDocument(audit, "rgaa", "fr")));
  writeFileSync("none.json", "[]");
  await run("report", "--in", "audits/audit.json", "--out", "before");
});
afterEach(() => {
  process.chdir(prev);
  rmSync(root, { recursive: true, force: true });
});

async function run(...argv: string[]): Promise<string> {
  const said: string[] = [];
  const spies = (["log", "error"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void said.push(a.join(" "))));
  try {
    await main([...argv, "--standard", "rgaa"]);
    return said.join("\n");
  } finally {
    for (const s of spies) s.mockRestore();
  }
}
const reportOf = (): string => join("before", readdirSync("before").find((f) => /^rgaa-.*\.md$/.test(f) && !/annex/i.test(f))!);
function written(dir: string): string {
  try {
    return (
      readdirSync(dir, { recursive: true, encoding: "utf8" })
        .map((f) => join(dir, f))
        // The site also serves the audit's own files, as they are.
        .filter((f) => statSync(f).isFile() && !f.startsWith(join("out", "files")))
        .map((f) => readFileSync(f, "utf8"))
        .join("\n")
    );
  } catch {
    return "";
  }
}
/** The words a validated rate is published with, in a document or in an audit. */
const RATE = /"status":\s*"available"|grille complète validée par|complete grid validated by/;

/** Every command that reads a saved audit. `rate`: it publishes the conformity, or an audit that does. */
const COMMANDS: { name: string; rate: boolean; argv: () => string[] }[] = [
  { name: "audit --in", rate: true, argv: () => ["audit", "--in", "audits/audit.json", "--json"] },
  { name: "report", rate: true, argv: () => ["report", "--in", "audits/audit.json", "--out", "out"] },
  { name: "report --html", rate: true, argv: () => ["report", "--in", "audits/audit.json", "--out", "out", "--html"] },
  { name: "report --json", rate: true, argv: () => ["report", "--in", "audits/audit.json", "--out", "out", "--json"] },
  { name: "pages", rate: true, argv: () => ["pages", "--in", "audits/audit.json", "--out", "out"] },
  { name: "prd", rate: false, argv: () => ["prd", "--in", "audits/audit.json", "--out", "out"] },
  { name: "tickets", rate: false, argv: () => ["tickets", "--in", "audits/audit.json", "--out", "out", "--dry-run"] },
  { name: "serve --static", rate: true, argv: () => ["serve", "--in", "audits", "--static", "out"] },
  { name: "verify --report", rate: false, argv: () => ["verify", "--in", "audits/audit.json", "--report", reportOf(), "--out", "out"] },
  { name: "verify --manual", rate: false, argv: () => ["verify", "--manual", "--in", "audits/audit.json", "--out", "out"] },
  { name: "verify --judge", rate: true, argv: () => ["verify", "--judge", "--in", "audits/audit.json", "--out", "out"] },
  { name: "verify --review", rate: false, argv: () => ["verify", "--review", "--in", "audits/audit.json", "--out", "out"] },
  {
    name: "verify --summary",
    rate: false,
    argv: () => ["verify", "--summary", "--in", "audits/audit.json", "--verdicts", "none.json", "--report", reportOf(), "--out", "out"],
  },
  {
    name: "verify --apply --prune",
    rate: true,
    argv: () => ["verify", "--apply", "none.json", "--prune", "--in", "audits/audit.json", "--report", reportOf(), "--out", "out"],
  },
];

describe("a validated audit, once a page's capture is gone", () => {
  it("is validated to begin with", () => {
    expect(conformityStatus(audit, "rgaa").status).toBe("available");
  });

  it.each(COMMANDS)("$name publishes no rate from it", async ({ rate, argv }) => {
    const before = (await run(...argv())) + written("out");
    expect(RATE.test(before)).toBe(rate);
    rmSync("out", { recursive: true, force: true });
    rmSync(".ultra11y/pages/contact", { recursive: true });
    const after = (await run(...argv())) + written("out");
    expect(after.length).toBeGreaterThan(0);
    expect(RATE.test(after)).toBe(false);
  });

  it("is refused by `check`, which accepted its report", async () => {
    const check = ["check", "--in", "audits/audit.json", "--report", reportOf()];
    expect(await run(...check)).not.toMatch(RATE);
    rmSync(".ultra11y/pages/contact", { recursive: true });
    expect(await run(...check)).toMatch(/✗ .*grille complète validée par/);
  });

  it("is written back by the trial with what is missing", async () => {
    rmSync(".ultra11y/pages/contact", { recursive: true });
    await run("verify", "--apply", "none.json", "--prune", "--in", "audits/audit.json", "--report", reportOf(), "--out", "out");
    const pruned = unwrapAudit(JSON.parse(readFileSync("out/audit-latest.json", "utf8"))) as AuditResult;
    expect(pruned.scope.collection!.entries.find((e) => e.page === "contact")!.reasons.map((r) => r.code)).toContain("absent");
    expect(conformityStatus(pruned, "rgaa")).toMatchObject({ status: "unavailable" });
  });

  it("has one reader: no command unwraps a saved audit by itself", () => {
    const readers = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(
      (f) => f.endsWith(".ts") && /\bunwrapAudit\(/.test(readFileSync(join(SRC, f), "utf8")),
    );
    // The definition, the reader, and the history, whose earlier audits are shown as they were saved.
    expect(readers.sort()).toEqual(["saved-audit.ts", "serve-history.ts", "standards/document.ts"]);
  });
});

describe("an audit merged into a saved one", () => {
  const entryOf = (a: AuditResult, read: string[]) =>
    heldToRead(buildCollection(a, root)!, savedAudit(structuredClone(a), root).scope.collection, read).entries.find((e) => e.page === "contact");
  const OTHER = '<html lang="fr"><head><title>Contact</title></head><body><main><h1>Contact</h1><p>Un autre texte.</p></main></body></html>';

  it("does not take a capture made since for the one that was read", () => {
    recapture(root, "contact", OTHER);
    expect(entryOf(audit, ["accueil"])!.reasons).toContainEqual({ code: "changed" });
    // Read by this very run, it is the evidence of what it found.
    expect(entryOf(audit, ["contact"])!.reasons).not.toContainEqual({ code: "changed" });
  });

  it("keeps naming the capture that is gone", () => {
    rmSync(".ultra11y/pages/contact", { recursive: true });
    expect(entryOf(audit, ["accueil"])!.reasons.map((r) => r.code)).toContain("absent");
  });
});
