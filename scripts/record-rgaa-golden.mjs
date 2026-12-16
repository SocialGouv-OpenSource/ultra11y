#!/usr/bin/env node
// Re-record the RENDERED captures of the frozen RGAA reference (tests/fixtures/rgaa-golden), and
// seal the result as a new revision.
//
// tests/rgaa-golden.test.ts audits the reference as a real browser captured it — computed styles,
// boxes, axe results and the live probes (focus walk, keyboard trap, reflow, text spacing…). That
// cannot be produced inside the test without a browser, so it is recorded here, once, and
// committed: the two golden pages and the pages of the trap catalogue with `scan`, and every
// declared state of the mini-site, on each variant, with `journey run`.
//
//   node scripts/record-rgaa-golden.mjs pages --change "…"   the two golden pages
//   node scripts/record-rgaa-golden.mjs cases --change "…"   the pages of the trap catalogue
//        … cases --only page-4,page-7 --change "…"           those pages, and the states they hold
//   node scripts/record-rgaa-golden.mjs site --change "…"    the states of the mini-site
//   node scripts/record-rgaa-golden.mjs seal --change "…"    nothing recorded: the truth alone changed
//
// `--change` says what changed and why: it becomes the new entry of `revisions` in reference.json.
// Recording needs the local Playwright browser (`ultra11y status --browser`). Keep a revision out
// of the pull requests that fix the engine.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { REFERENCE_DIR as dir, reseal, sealRevision, serveReference } from "./reference-corpus.mjs";
import { CASE_PAGES, CASE_STATES } from "./trap-catalogue.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGES = ["non-conforme", "conforme"];
// The origins the recordings are rewritten to, so a re-record does not churn on the port.
const PAGES_ORIGIN = "http://villeneuve.test";
const SNAPSHOTS = join(".ultra11y", "pages");

const [mode] = process.argv.slice(2);
const change = process.argv[process.argv.indexOf("--change") + 1];
if (!["pages", "cases", "site", "seal"].includes(mode) || !process.argv.includes("--change") || !change?.trim()) {
  console.error('usage: node scripts/record-rgaa-golden.mjs pages|cases|site|seal [--only page-4,page-7] --change "<what changed, and why>"');
  process.exit(2);
}

const flag = process.argv.indexOf("--only");
const only = flag < 0 ? undefined : process.argv[flag + 1]?.split(",");
/** Is this page asked for, or the page this state belongs to? */
const asked = (name) => !only || only.some((p) => name === p || name.startsWith(`${p}-`));

const manifest = JSON.parse(readFileSync(join(dir, "reference.json"), "utf8"));

async function ultra11y(args) {
  const code = await new Promise((ok) => {
    const child = spawn(process.execPath, [join(repo, "scripts", "ultra11y.mjs"), ...args], { stdio: ["ignore", "ignore", "inherit"] });
    child.on("exit", ok);
  });
  if (code !== 0) throw new Error(`ultra11y ${args[0]} exited ${code}`);
}

/** Copy one recorded snapshot into the reference, without its screenshots: they are the bulk of
 *  the bytes and decide nothing the reference asserts. */
function keep(from, to, origin, frozenOrigin) {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
  for (const f of readdirSync(to)) {
    const p = join(to, f);
    if (f.endsWith(".png")) rmSync(p);
    else writeFileSync(p, readFileSync(p, "utf8").replaceAll(origin, frozenOrigin));
  }
}

/** `pages` by path from the reference, kept under `rendered`. */
async function recordPages(root, pages, rendered) {
  const { origin, close } = await serveReference(0, dir);
  try {
    await ultra11y(["scan", ...pages.map((p) => `${origin}/${p}.html`), "--runtime", "local", "--root", root, "--out", join(root, "out")]);
  } finally {
    await close();
  }
  for (const page of pages) {
    const id = `${page.replaceAll("/", "-")}-html`;
    const to = join(rendered, SNAPSHOTS, id);
    keep(join(root, SNAPSHOTS, id), to, origin, PAGES_ORIGIN);
    const meta = JSON.parse(readFileSync(join(to, "meta.json"), "utf8"));
    meta.notes = `source sha256 ${createHash("sha256").update(readFileSync(join(dir, `${page}.html`))).digest("hex")}`;
    writeFileSync(join(to, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
    reseal(to);
    console.log(`recorded ${id}`);
  }
}

/** The states the journeys of `cases/` reach, kept as they are: a state is only itself. */
async function recordCaseStates(root) {
  const states = Object.entries(CASE_STATES).filter(([name]) => asked(name));
  if (!states.length) return;
  cpSync(join(dir, "cases", ".ultra11y"), join(root, ".ultra11y"), { recursive: true });
  const { origin, close } = await serveReference(0, dir);
  try {
    await ultra11y(["journey", "run", "--all", "--root", root, "--base-url", `${origin}/cases/`, "--lang", "en"]);
  } finally {
    await close();
  }
  for (const [name, capture] of states) {
    const to = join(dir, "rendered", "cases", SNAPSHOTS, capture);
    keep(join(root, SNAPSHOTS, capture), to, origin, PAGES_ORIGIN);
    reseal(to);
    console.log(`recorded ${name} as ${capture}`);
  }
  const runs = join(".ultra11y", "journey-runs.json");
  writeFileSync(join(dir, "rendered", "cases", runs), readFileSync(join(root, runs), "utf8").replaceAll(origin, PAGES_ORIGIN));
}

async function recordSite(root) {
  const frozen = manifest.environment.origin;
  for (const variant of manifest.variants) {
    const project = join(root, variant);
    mkdirSync(project);
    cpSync(join(dir, "site", ".ultra11y"), join(project, ".ultra11y"), { recursive: true });
    const { origin, close } = await serveReference();
    try {
      await ultra11y(["journey", "run", "--all", "--root", project, "--base-url", `${origin}/${variant}/`, "--lang", "en"]);
    } finally {
      await close();
    }
    const to = join(dir, "rendered", variant, ".ultra11y");
    rmSync(to, { recursive: true, force: true });
    mkdirSync(to, { recursive: true });
    for (const [state, s] of Object.entries(manifest.states)) {
      const from = join(project, SNAPSHOTS, s.capture);
      if (!existsSync(from)) throw new Error(`${variant}: state ${state} was not captured as ${s.capture}`);
      keep(from, join(to, "pages", s.capture), origin, frozen);
      reseal(join(to, "pages", s.capture));
    }
    writeFileSync(join(to, "journey-runs.json"), readFileSync(join(project, ".ultra11y", "journey-runs.json"), "utf8").replaceAll(origin, frozen));
    console.log(`recorded ${Object.keys(manifest.states).length} states of ${variant}`);
  }
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  manifest.environment.browser = `chromium ${browser.version()}`;
  manifest.environment.engine = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).version;
  await browser.close();
}

const root = mkdtempSync(join(tmpdir(), "u11y-golden-rec-"));
try {
  if (mode === "pages") await recordPages(root, PAGES, join(dir, "rendered"));
  if (mode === "cases") {
    const pages = CASE_PAGES.filter(asked).map((p) => `cases/${p}`);
    if (pages.length) await recordPages(root, pages, join(dir, "rendered", "cases"));
    await recordCaseStates(root);
  }
  if (mode === "site") await recordSite(root);
} finally {
  rmSync(root, { recursive: true, force: true });
}

const revision = sealRevision({ dir, manifest }, change);
console.log(revision ? `sealed revision ${revision}` : `unchanged: still revision ${manifest.revisions.at(-1).revision}`);
