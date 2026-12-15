#!/usr/bin/env node
// Commit working-tree changes to a branch through the GitHub REST Git Data API, so that GitHub signs
// the commit.
//
// Every branch of this repository requires verified signatures. A `git commit` + `git push` from a
// workflow produces an UNSIGNED commit that the ruleset rejects. A commit created through the API by
// the workflow's GITHUB_TOKEN, with no custom author or committer, is signed by GitHub and shows as
// verified. The GraphQL `createCommitOnBranch` mutation also signs, but rejects requests of a few MB,
// and the committed bundles weigh ~4 MB each; blobs uploaded one by one have no such ceiling.
//
// The branch only moves if (a) GitHub returned the new commit as verified and (b) the branch still
// points at the commit the changes were computed against (fast-forward, never forced). Anything else
// fails loudly: nothing is overwritten, and the next scheduled run starts again from the new head.
//
//   node scripts/signed-commit.mjs --branch main --message "<headline>" [--body "<text>"] [--path <pathspec>]...
//
// Token: GITHUB_TOKEN (or GH_TOKEN). Repository: GITHUB_REPOSITORY (owner/name).
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const API = "https://api.github.com";

const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

/**
 * Parse `git status --porcelain=v1 -z --untracked-files=all` into paths to write and paths to delete.
 * With -z, a rename or copy entry is `XY <new>\0<old>\0`.
 */
export function parsePorcelainZ(out) {
  const changed = new Set();
  const deleted = new Set();
  const entries = out.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;
    const x = entry[0];
    const y = entry[1];
    const path = entry.slice(3);
    if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")) {
      throw new Error(`signed-commit: unmerged path "${path}" (${x}${y}); resolve it before committing`);
    }
    if (x === "R" || x === "C") {
      const from = entries[++i];
      if (x === "R") deleted.add(from);
      if (y === "D") continue;
      changed.add(path);
      continue;
    }
    if (x === "A" && y === "D") continue; // added to the index, then removed: not in HEAD, nothing to do
    if (x === "D" || y === "D") {
      deleted.add(path);
      continue;
    }
    changed.add(path);
  }
  for (const path of changed) {
    if (deleted.has(path)) throw new Error(`signed-commit: "${path}" is both written and deleted`);
  }
  return { changed: [...changed].sort(), deleted: [...deleted].sort() };
}

/** Files that differ from HEAD (staged, unstaged or untracked), optionally restricted to pathspecs. */
export function changedFiles(cwd, pathspecs = []) {
  const args = ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"];
  return parsePorcelainZ(git(cwd, pathspecs.length ? [...args, "--", ...pathspecs] : args));
}

/** Git mode of a working-tree file. Symlinks and anything that is not a regular file are refused. */
export function fileMode(cwd, path) {
  const st = lstatSync(join(cwd, path));
  if (!st.isFile()) throw new Error(`signed-commit: "${path}" is not a regular file (symlink or special file)`);
  return st.mode & 0o111 ? "100755" : "100644";
}

/** Fill `${nextRelease.version}`, `${nextRelease.gitTag}` and `${nextRelease.notes}`; any other placeholder is an error. */
export function renderMessage(template, nextRelease) {
  const values = { "nextRelease.version": nextRelease.version, "nextRelease.gitTag": nextRelease.gitTag, "nextRelease.notes": nextRelease.notes };
  return template.replace(/\$\{([^}]+)\}/g, (_, key) => {
    if (!(key in values) || values[key] === undefined) throw new Error(`signed-commit: unknown or empty placeholder \${${key}} in the commit message`);
    return values[key];
  });
}

async function api(fetchImpl, token, method, path, body) {
  const res = await fetchImpl(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`signed-commit: ${method} ${path} failed with HTTP ${res.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : {};
}

/**
 * Create a GitHub-signed commit on top of `expectedHead` with the given file changes and move `branch`
 * to it. Returns the new commit sha.
 */
export async function commitChanges({ token, repo, branch, expectedHead, message, changed, deleted, cwd, fetchImpl = fetch }) {
  if (!token) throw new Error("signed-commit: no token (GITHUB_TOKEN or GH_TOKEN)");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "")) throw new Error(`signed-commit: invalid repository "${repo}"`);
  if (!changed.length && !deleted.length) throw new Error("signed-commit: nothing to commit");
  const base = await api(fetchImpl, token, "GET", `/repos/${repo}/git/commits/${expectedHead}`);
  const entries = [];
  for (const path of changed) {
    const mode = fileMode(cwd, path);
    const content = readFileSync(join(cwd, path)).toString("base64");
    const blob = await api(fetchImpl, token, "POST", `/repos/${repo}/git/blobs`, { content, encoding: "base64" });
    entries.push({ path, mode, type: "blob", sha: blob.sha });
  }
  for (const path of deleted) entries.push({ path, mode: "100644", type: "blob", sha: null });
  const tree = await api(fetchImpl, token, "POST", `/repos/${repo}/git/trees`, { base_tree: base.tree.sha, tree: entries });
  const commit = await api(fetchImpl, token, "POST", `/repos/${repo}/git/commits`, { message, tree: tree.sha, parents: [expectedHead] });
  if (!commit.verification?.verified) {
    throw new Error(
      `signed-commit: GitHub did not sign commit ${commit.sha} (verification: ${JSON.stringify(commit.verification ?? null)}); ` +
        `${branch} is left unchanged. A token with a custom author or a user token produces unsigned commits.`,
    );
  }
  await api(fetchImpl, token, "PATCH", `/repos/${repo}/git/refs/heads/${branch}`, { sha: commit.sha, force: false });
  return commit.sha;
}

function parseArgs(argv) {
  const out = { paths: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === "--branch") (out.branch = v), i++;
    else if (a === "--message") (out.message = v), i++;
    else if (a === "--body") (out.body = v), i++;
    else if (a === "--path") out.paths.push(v), i++;
    else throw new Error(`signed-commit: unknown argument "${a}"`);
  }
  if (!out.branch || !out.message) throw new Error("signed-commit: --branch and --message are required");
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  const { changed, deleted } = changedFiles(cwd, args.paths);
  const expectedHead = git(cwd, ["rev-parse", "HEAD"]).trim();
  const sha = await commitChanges({
    token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
    repo: process.env.GITHUB_REPOSITORY,
    branch: args.branch,
    expectedHead,
    message: args.body ? `${args.message}\n\n${args.body}` : args.message,
    changed,
    deleted,
    cwd,
  });
  console.log(`signed-commit: ${args.branch} -> ${sha} (verified; ${changed.length} written, ${deleted.length} deleted)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
