import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

type Step = { id?: string; name?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown>; env?: Record<string, string> };
type Job = { if?: string; "timeout-minutes"?: number; strategy?: { matrix?: Record<string, string[]> }; env?: Record<string, string>; steps?: Step[] };
type Workflow = {
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; "cancel-in-progress"?: boolean };
  jobs: Record<string, Job>;
};

const WORKFLOWS = readdirSync(join(ROOT, ".github/workflows")).filter((f) => f.endsWith(".yml"));
const workflow = (file: string): Workflow => parse(read(`.github/workflows/${file}`)) as Workflow;
const job = (file: string, name: string): Job => {
  const j = workflow(file).jobs[name];
  if (!j) throw new Error(`${file} has no \`${name}\` job`);
  return j;
};
const script = (j: Job): string => (j.steps ?? []).map((s) => `${s.name ?? ""}\n${s.run ?? ""}`).join("\n");

// Issue #165: ultra11y no longer ships a CI integration of its own. Audits in CI run through
// iterion's rgaa-audit bot, which installs the pinned engine and calls its CLI. Nothing here may
// quietly grow a second orchestration back.
describe("no shipped CI integration", () => {
  it("ships no composite action and no GitLab template", () => {
    expect(existsSync(join(ROOT, "action.yml"))).toBe(false);
    expect(existsSync(join(ROOT, "skills/ultra11y/templates/gitlab-ci.yml"))).toBe(false);
  });

  it("drives the engine CLI in every workflow, never a local or published ultra11y action", () => {
    for (const file of WORKFLOWS) {
      for (const [name, j] of Object.entries(workflow(file).jobs)) {
        for (const step of j.steps ?? []) {
          expect(step.uses === "./" || step.uses?.startsWith("SocialGouv-OpenSource/ultra11y") === true, `${file} › ${name} › ${step.name ?? step.uses}`).toBe(
            false,
          );
        }
      }
    }
  });

  it("uses no `[ … ] && …` statement in any workflow — `-e` turns it into a job-killer", () => {
    for (const file of WORKFLOWS) {
      for (const [name, j] of Object.entries(workflow(file).jobs)) {
        for (const step of j.steps ?? []) {
          for (const line of (step.run ?? "").split("\n")) {
            expect(/^\s*\[[^\]]+\]\s*&&/.test(line), `${file} › ${name} › ${step.name}: ${line.trim()}`).toBe(false);
          }
        }
      }
    }
  });
});

describe("GitHub workflow economy", () => {
  // Issue #279: publishing is the maintainer's decision. Merges accumulate on main until
  // somebody runs the Release workflow there.
  const release = () => job("release.yml", "release");
  const stepIndex = (match: (s: Step) => boolean): number => (release().steps ?? []).findIndex(match);

  it("releases on an explicit dispatch and on nothing else", () => {
    expect(Object.keys(workflow("release.yml").on ?? {})).toEqual(["workflow_dispatch"]);
    expect(read(".github/workflows/release.yml")).not.toContain("workflow_run");
  });

  it("publishes from main only: a branch or a tag dispatch runs no job", () => {
    expect(release().if).toBe("github.ref == 'refs/heads/main'");
    expect(Object.keys(workflow("release.yml").jobs)).toEqual(["release"]);
  });

  it("checks out the dispatched SHA with its full history", () => {
    const checkout = release().steps?.find((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkout?.with).toMatchObject({ ref: "${{ github.sha }}", "fetch-depth": 0 });
  });

  it("runs every gate, unconditionally, before semantic-release", () => {
    const publish = stepIndex((s) => s.run?.includes("semantic-release") === true);
    expect(publish).toBe((release().steps ?? []).length - 1);
    for (const gate of ['node scripts/qualify.mjs --commit "$GITHUB_SHA"', "pnpm run typecheck", "pnpm run lint", "pnpm test", "pnpm run check:build"]) {
      const at = stepIndex((s) => s.run?.includes(gate) === true);
      expect(at, gate).toBeGreaterThan(-1);
      expect(at, gate).toBeLessThan(publish);
    }
    for (const step of release().steps ?? []) {
      expect(step.if, step.name ?? step.uses).toBeUndefined();
      expect((step as { "continue-on-error"?: boolean })["continue-on-error"], step.name ?? step.uses).toBeUndefined();
    }
  });

  // Issue #277: the release is blocked on the qualification of its own SHA; CI only reports it.
  it("qualifies the released SHA, and lets CI report without blocking on a missing campaign", () => {
    const runs = WORKFLOWS.flatMap((f) =>
      Object.values(workflow(f).jobs).flatMap((j) => (j.steps ?? []).flatMap((s) => (s.run?.includes("qualify.mjs") ? [[f, s.run]] : []))),
    );
    expect(runs).toEqual([
      ["ci.yml", "node scripts/qualify.mjs --advisory"],
      ["release.yml", 'node scripts/qualify.mjs --commit "$GITHUB_SHA"'],
    ]);
    const steps = job("ci.yml", "build-test").steps ?? [];
    const offline = steps.find((s) => s.run?.includes("qualify.mjs"));
    expect([offline?.if, offline?.env]).toEqual([undefined, undefined]);
    expect(steps.some((s) => s.run?.includes("test:coverage"))).toBe(true);
    // The commit before, without which an erased result would not show.
    expect(steps.find((s) => s.uses?.startsWith("actions/checkout@"))?.with?.["fetch-depth"]).toBe(2);
  });

  it("refuses to publish when main moved while the gates ran", () => {
    const guard = stepIndex((s) => s.name === "Refuse a SHA that main has left behind");
    const publish = stepIndex((s) => s.run?.includes("semantic-release") === true);
    expect(guard).toBe(publish - 1);

    const run = release().steps?.[guard]?.run ?? "";
    const dir = mkdtempSync(join(tmpdir(), "release-guard-"));
    try {
      const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
      const id = ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"];
      git(dir, "init", "-q", "--bare", "origin.git");
      git(dir, "init", "-q", "-b", "main", "work");
      const work = join(dir, "work");
      git(work, "remote", "add", "origin", join(dir, "origin.git"));
      git(work, ...id, "commit", "-q", "--allow-empty", "-m", "qualified");
      git(work, "push", "-q", "origin", "main");
      const qualified = git(work, "rev-parse", "HEAD");
      const guardExit = () => spawnSync("bash", ["-e", "-c", run], { cwd: work, env: { ...process.env, GITHUB_SHA: qualified }, encoding: "utf8" });
      expect(guardExit().status).toBe(0);

      git(work, ...id, "commit", "-q", "--allow-empty", "-m", "merged meanwhile");
      git(work, "push", "-q", "origin", "main");
      const moved = guardExit();
      expect(moved.status).toBe(1);
      expect(moved.stdout).toContain("::error::");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serialises releases without cancelling one, and publishes over OIDC with no npm token", () => {
    const wf = workflow("release.yml");
    expect(wf.concurrency?.group).toBe("release");
    expect(wf.concurrency?.["cancel-in-progress"] ?? false).toBe(false);
    expect(wf.permissions).toMatchObject({ contents: "write", "id-token": "write" });
    expect(read(".github/workflows/release.yml")).not.toMatch(/secrets\.NPM|NODE_AUTH_TOKEN:/);
  });

  it("no other workflow releases, directly or by dispatching the Release workflow", () => {
    for (const file of WORKFLOWS.filter((f) => f !== "release.yml")) {
      const text = read(`.github/workflows/${file}`);
      expect(text, file).not.toMatch(/gh workflow run ["']?(release\.yml|Release)/);
      for (const [name, j] of Object.entries(workflow(file).jobs)) {
        expect(script(j), `${file} › ${name}`).not.toMatch(/semantic-release|npm publish|pnpm publish|gh release create/);
        expect((j as { uses?: string }).uses ?? "", `${file} › ${name}`).not.toContain("release.yml");
      }
    }
  });

  it("no longer moves a major-version tag: there is no action left for `@vN` to resolve", () => {
    expect(read(".github/workflows/release.yml")).not.toMatch(/git tag -f/);
  });
});

// Issue #284: the browser suites skip themselves without Chromium, and `vitest.browser.config.ts`
// listing one says nothing about CI running it. The journey suite was never executed there.
describe("the browser tier", () => {
  it("runs every suite of vitest.browser.config.ts, with the browser required", () => {
    const suites = [...read("vitest.browser.config.ts").matchAll(/"(tests\/[\w.-]+\.test\.ts)"/g)].map((m) => m[1] ?? "");
    expect(suites.length).toBeGreaterThan(0);
    const runs = (job("ci.yml", "browser-tier").steps ?? []).filter((s) => s.run?.includes("test:browser"));
    for (const step of runs) expect(step.env?.ULTRA11Y_REQUIRE_BROWSER, step.name).toBe("1");
    const executed = runs.flatMap((s) => s.run?.match(/tests\/[\w.-]+\.test\.ts/g) ?? []);
    expect(executed.sort()).toEqual(suites.sort());
    // A step whose part the matrix does not have never runs, and the job is green all the same.
    const parts = job("ci.yml", "browser-tier").strategy?.matrix?.part ?? [];
    expect([...new Set(runs.map((s) => s.if))].sort()).toEqual(parts.map((p) => `matrix.part == '${p}'`).sort());
  });
});

// The repository's own PR gate: changed code, then one rendered page, no model.
describe("the PR accessibility gate", () => {
  const j = () => job("static-rgaa.yml", "static-rgaa");

  it("audits the PR diff under RGAA, leaving the by-design fixtures out", () => {
    const run = script(j());
    expect(run).toContain('--since "origin/$GITHUB_BASE_REF"');
    expect(run).toContain("--exclude 'tests/fixtures/**'");
    expect(run).toMatch(/audit[^\n]*\n?[^\n]*--standard rgaa/);
  });

  it("renders a real page and holds the instrument gate", () => {
    const run = script(j());
    expect(run).toContain("scan http://127.0.0.1:8933/");
    expect(run).toContain("--merge audits/audit-latest.json");
    expect(run).toContain("--require-rendered");
  });

  it("reaches no model and asks for no write scope", () => {
    expect(script(j())).not.toMatch(/\bjudge\b/);
    expect(workflow("static-rgaa.yml").permissions).toEqual({ contents: "read" });
  });

  it("gates LAST, on the source, and only on pull requests", () => {
    const steps = j().steps ?? [];
    const gate = steps.findIndex((s) => s.run?.includes("--fail-on blocking"));
    expect(gate).toBeGreaterThan(steps.findIndex((s) => s.run?.includes("scan http://")));
    expect(steps[gate]?.if).toBe("github.event_name == 'pull_request'");
    expect(steps.slice(gate + 1).every((s) => s.if === "always()")).toBe(true);
  });
});

// Issue #168: the headless `judge` runner, and the paid workflow that drove it, are gone. The
// agent adjudicates through `verify --manual`; in CI, iterion's rgaa-audit bot does.
describe("no paid adjudication workflow", () => {
  it("ships no adjudication workflow", () => {
    expect(existsSync(join(ROOT, ".github/workflows/adjudication.yml"))).toBe(false);
    expect(existsSync(join(ROOT, ".github/workflows/adjudication-compare.yml"))).toBe(false);
  });

  it("calls no removed command or CI output in any workflow", () => {
    for (const file of WORKFLOWS) {
      const text = read(`.github/workflows/${file}`);
      for (const removed of [/\bultra11y\.mjs (judge|mcp|dev|import)\b/, /--format (sarif|github)\b/, /audit --lite\b/, /--runtime docker\b/, /init --ci\b/]) {
        expect(removed.test(text), `${file} matches ${removed}`).toBe(false);
      }
    }
  });
});

// Issue #160: the harness integrations run for real — the OpenCode plugin and the Codex guard
// hook — each in a pinned binary, against a local mock model: no secret, no paid model.
describe("the harness smoke jobs", () => {
  const SMOKES = ["opencode-smoke", "codex-smoke"];

  it.each([
    ["opencode-smoke", "pnpm run test:opencode", "ULTRA11Y_REQUIRE_OPENCODE"],
    ["codex-smoke", "pnpm run test:codex", "ULTRA11Y_REQUIRE_CODEX"],
  ])("%s runs its smoke with the skip turned into a failure", (name, command, required) => {
    const j = job("ci.yml", name);
    const step = (j.steps ?? []).find((s) => s.run?.includes(command));
    expect(step, `${name} never runs ${command}`).toBeDefined();
    expect(step?.env?.[required]).toBe("1");
    expect(j["timeout-minutes"]).toBeLessThanOrEqual(15);
  });

  it("pins every harness version, and checks the one binary fetched outside a registry", () => {
    const oc = job("ci.yml", "opencode-smoke");
    expect(oc.env?.OPENCODE_V1_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(oc.env?.OPENCODE_V2_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(oc.env?.OPENCODE_V2_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(script(oc)).toContain("sha256sum -c -");
    expect(job("ci.yml", "codex-smoke").env?.CODEX_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    for (const name of SMOKES) expect(script(job("ci.yml", name))).not.toMatch(/@latest\b/);
  });

  it("caches the binaries and reaches no secret", () => {
    for (const name of SMOKES) {
      const j = job("ci.yml", name);
      expect(
        (j.steps ?? []).some((s) => s.uses?.startsWith("actions/cache@")),
        `${name} caches nothing`,
      ).toBe(true);
      expect(JSON.stringify(j)).not.toMatch(/secrets\.|OPENAI_API_KEY|ANTHROPIC_API_KEY/);
    }
    expect(workflow("ci.yml").permissions).toEqual({ contents: "read" });
  });

  it("keeps both smokes out of the main vitest run, each behind its own script", () => {
    const config = read("vitest.config.ts");
    expect(config).toContain('"tests/opencode-smoke.e2e.test.ts"');
    expect(config).toContain('"tests/codex-smoke.e2e.test.ts"');
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["test:opencode"]).toContain("vitest.opencode.config.ts");
    expect(pkg.scripts["test:codex"]).toContain("vitest.codex.config.ts");
  });
});
