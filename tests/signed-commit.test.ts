import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { prepare, verifyConditions } from "../scripts/semantic-release-signed-commit.mjs";
import { changedFiles, commitChanges, fileMode, parsePorcelainZ, renderMessage } from "../scripts/signed-commit.mjs";

const HEAD = "a".repeat(40);

function fixtureRepo() {
  const dir = mkdtempSync(join(tmpdir(), "signed-commit-"));
  const g = (...args: string[]) =>
    execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: dir });
  g("init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "a\n");
  writeFileSync(join(dir, "run.sh"), "#!/bin/sh\n");
  chmodSync(join(dir, "run.sh"), 0o755);
  writeFileSync(join(dir, "c.txt"), "c\n");
  g("add", "-A");
  g("commit", "-q", "-m", "init");
  return dir;
}

type Call = { method: string; url: string; body?: any };

function fakeGitHub({ verified = true, failOn }: { verified?: boolean; failOn?: string } = {}) {
  const calls: Call[] = [];
  let blobs = 0;
  const fetchImpl = async (url: string, init: { method: string; body?: string }) => {
    const call = { method: init.method, url, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const reply = (status: number, payload: unknown) => ({ ok: status < 400, status, text: async () => JSON.stringify(payload) });
    if (failOn && url.includes(failOn)) return reply(422, { message: "Repository rule violations found" });
    if (init.method === "GET" && url.includes("/git/commits/")) return reply(200, { sha: HEAD, tree: { sha: "t".repeat(40) } });
    if (url.endsWith("/git/blobs")) return reply(201, { sha: `blob${++blobs}` });
    if (url.endsWith("/git/trees")) return reply(201, { sha: "newtree" });
    if (url.endsWith("/git/commits")) return reply(201, { sha: "c".repeat(40), verification: { verified, reason: verified ? "valid" : "unsigned" } });
    if (init.method === "PATCH") return reply(200, { object: { sha: "c".repeat(40) } });
    return reply(404, { message: "unexpected call" });
  };
  return { calls, fetchImpl };
}

describe("parsePorcelainZ", () => {
  it("splits writes and deletions, renames included", () => {
    const out = " M a.txt\0?? new file.txt\0 D gone.txt\0D  staged-del.txt\0R  new.txt\0old.txt\0AD temp.txt\0";
    expect(parsePorcelainZ(out)).toEqual({ changed: ["a.txt", "new file.txt", "new.txt"], deleted: ["gone.txt", "old.txt", "staged-del.txt"] });
  });

  it("refuses unmerged paths", () => {
    expect(() => parsePorcelainZ("UU conflict.txt\0")).toThrow(/unmerged path "conflict.txt"/);
  });
});

describe("changedFiles and fileMode on a real repository", () => {
  it("lists modified, untracked and deleted files, and keeps the executable bit", () => {
    const dir = fixtureRepo();
    try {
      writeFileSync(join(dir, "a.txt"), "a2\n");
      writeFileSync(join(dir, "run.sh"), "#!/bin/sh\necho hi\n");
      mkdirSync(join(dir, "sub"));
      writeFileSync(join(dir, "sub", "b.txt"), "b\n");
      rmSync(join(dir, "c.txt"));
      expect(changedFiles(dir)).toEqual({ changed: ["a.txt", "run.sh", "sub/b.txt"], deleted: ["c.txt"] });
      expect(changedFiles(dir, ["sub"])).toEqual({ changed: ["sub/b.txt"], deleted: [] });
      expect(fileMode(dir, "run.sh")).toBe("100755");
      expect(fileMode(dir, "a.txt")).toBe("100644");
      symlinkSync("a.txt", join(dir, "link"));
      expect(() => fileMode(dir, "link")).toThrow(/not a regular file/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("renderMessage", () => {
  it("fills the release placeholders", () => {
    expect(renderMessage("chore(release): ${nextRelease.version} [skip ci]\n\n${nextRelease.notes}", { version: "1.2.3", notes: "notes" })).toBe(
      "chore(release): 1.2.3 [skip ci]\n\nnotes",
    );
  });

  it("refuses an unknown placeholder instead of leaving it literal", () => {
    expect(() => renderMessage("v${nextRelease.channel}", { version: "1.2.3" })).toThrow(/unknown or empty placeholder/);
  });
});

describe("commitChanges", () => {
  it("uploads blobs, builds the tree on the expected head, commits without author and fast-forwards the branch", async () => {
    const dir = fixtureRepo();
    try {
      writeFileSync(join(dir, "run.sh"), "#!/bin/sh\necho hi\n");
      const { calls, fetchImpl } = fakeGitHub();
      const sha = await commitChanges({
        token: "t",
        repo: "o/r",
        branch: "main",
        expectedHead: HEAD,
        message: "m",
        changed: ["run.sh", "a.txt"],
        deleted: ["c.txt"],
        cwd: dir,
        fetchImpl,
      });
      expect(sha).toBe("c".repeat(40));
      expect(calls.map((c) => `${c.method} ${c.url.replace("https://api.github.com", "")}`)).toEqual([
        `GET /repos/o/r/git/commits/${HEAD}`,
        "POST /repos/o/r/git/blobs",
        "POST /repos/o/r/git/blobs",
        "POST /repos/o/r/git/trees",
        "POST /repos/o/r/git/commits",
        "PATCH /repos/o/r/git/refs/heads/main",
      ]);
      expect(Buffer.from(calls[1]!.body.content, "base64").toString()).toBe("#!/bin/sh\necho hi\n");
      expect(calls[3]!.body).toEqual({
        base_tree: "t".repeat(40),
        tree: [
          { path: "run.sh", mode: "100755", type: "blob", sha: "blob1" },
          { path: "a.txt", mode: "100644", type: "blob", sha: "blob2" },
          { path: "c.txt", mode: "100644", type: "blob", sha: null },
        ],
      });
      expect(calls[4]!.body).toEqual({ message: "m", tree: "newtree", parents: [HEAD] });
      expect(calls[5]!.body).toEqual({ sha: "c".repeat(40), force: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves the branch untouched when GitHub did not sign the commit", async () => {
    const dir = fixtureRepo();
    try {
      const { calls, fetchImpl } = fakeGitHub({ verified: false });
      await expect(
        commitChanges({ token: "t", repo: "o/r", branch: "main", expectedHead: HEAD, message: "m", changed: ["a.txt"], deleted: [], cwd: dir, fetchImpl }),
      ).rejects.toThrow(/did not sign commit/);
      expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("surfaces the status and body of a refused branch update", async () => {
    const dir = fixtureRepo();
    try {
      const { fetchImpl } = fakeGitHub({ failOn: "/git/refs/" });
      await expect(
        commitChanges({ token: "t", repo: "o/r", branch: "main", expectedHead: HEAD, message: "m", changed: ["a.txt"], deleted: [], cwd: dir, fetchImpl }),
      ).rejects.toThrow(/PATCH \/repos\/o\/r\/git\/refs\/heads\/main failed with HTTP 422: .*Repository rule violations/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses to run without a token or changes", async () => {
    await expect(
      commitChanges({ token: undefined, repo: "o/r", branch: "main", expectedHead: HEAD, message: "m", changed: ["a"], deleted: [], cwd: "." }),
    ).rejects.toThrow(/no token/);
    await expect(
      commitChanges({ token: "t", repo: "o/r", branch: "main", expectedHead: HEAD, message: "m", changed: [], deleted: [], cwd: "." }),
    ).rejects.toThrow(/nothing to commit/);
  });
});

describe("semantic-release plugin", () => {
  const context = () => ({
    cwd: "/repo",
    env: { GITHUB_TOKEN: "t", GITHUB_REPOSITORY: "o/r" },
    nextRelease: { version: "9.7.2", gitTag: "v9.7.2", notes: "n", gitHead: HEAD },
    branch: { name: "main" },
    logger: { log: () => {} },
  });

  it("commits the assets on the captured head and moves gitHead to the release commit", async () => {
    const ctx = context();
    const gitCalls: string[][] = [];
    let opts: any;
    await prepare({ assets: ["package.json"], message: "chore(release): ${nextRelease.version} [skip ci]" }, ctx, {
      changedFiles: () => ({ changed: ["package.json"], deleted: [] }),
      commitChanges: async (o) => {
        opts = o;
        return "r".repeat(40);
      },
      git: (_cwd, args) => {
        gitCalls.push(args);
        return "";
      },
    });
    expect(opts).toMatchObject({ expectedHead: HEAD, branch: "main", repo: "o/r", message: "chore(release): 9.7.2 [skip ci]" });
    expect(gitCalls).toEqual([
      ["fetch", "--no-tags", "origin", "r".repeat(40)],
      ["reset", "--hard", "r".repeat(40)],
    ]);
    expect(ctx.nextRelease.gitHead).toBe("r".repeat(40));
  });

  it("creates no commit and keeps gitHead when no asset changed", async () => {
    const ctx = context();
    let committed = false;
    await prepare({ assets: ["package.json"], message: "m" }, ctx, {
      changedFiles: () => ({ changed: [], deleted: [] }),
      commitChanges: async () => {
        committed = true;
        return "x";
      },
      git: () => "",
    });
    expect(committed).toBe(false);
    expect(ctx.nextRelease.gitHead).toBe(HEAD);
  });

  it("verifyConditions requires a token, the repository and the assets", () => {
    expect(() => verifyConditions({ assets: ["a"], message: "m" }, { env: {} })).toThrow(/GITHUB_TOKEN/);
    expect(() => verifyConditions({ assets: ["a"], message: "m" }, { env: { GITHUB_TOKEN: "t" } })).toThrow(/GITHUB_REPOSITORY/);
    expect(() => verifyConditions({ assets: [], message: "m" }, { env: { GITHUB_TOKEN: "t", GITHUB_REPOSITORY: "o/r" } })).toThrow(/assets/);
  });
});
