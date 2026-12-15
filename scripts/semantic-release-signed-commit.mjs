// Local semantic-release plugin: commit the release assets through the GitHub API (signed by GitHub),
// in place of @semantic-release/git, whose `git push` produces an unsigned commit that the
// "require signed commits" ruleset rejects.
//
// semantic-release tags `nextRelease.gitHead`, which it captures BEFORE the prepare step. Like
// @semantic-release/git, this plugin points it at the release commit it creates, so the tag lands on
// that commit. The commit is then fetched and checked out, so the tag push and the publish steps work
// on the same tree.
//
// .releaserc.json:  ["./scripts/semantic-release-signed-commit.mjs", { "assets": [...], "message": "..." }]
import { execFileSync } from "node:child_process";
import { changedFiles, commitChanges, renderMessage } from "./signed-commit.mjs";

const runGit = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8" });

export function verifyConditions(pluginConfig, { env }) {
  if (!(env.GITHUB_TOKEN || env.GH_TOKEN)) throw new Error("semantic-release-signed-commit: GITHUB_TOKEN (or GH_TOKEN) is required");
  if (!env.GITHUB_REPOSITORY) throw new Error("semantic-release-signed-commit: GITHUB_REPOSITORY (owner/name) is required");
  if (!Array.isArray(pluginConfig.assets) || pluginConfig.assets.length === 0) throw new Error("semantic-release-signed-commit: `assets` must list the paths to commit");
  if (typeof pluginConfig.message !== "string" || !pluginConfig.message) throw new Error("semantic-release-signed-commit: `message` is required");
}

export async function prepare(pluginConfig, context, deps = { changedFiles, commitChanges, git: runGit }) {
  const { cwd, env, nextRelease, branch, logger } = context;
  const { changed, deleted } = deps.changedFiles(cwd, pluginConfig.assets);
  if (!changed.length && !deleted.length) {
    logger.log("No release asset changed: no release commit");
    return;
  }
  const sha = await deps.commitChanges({
    token: env.GITHUB_TOKEN || env.GH_TOKEN,
    repo: env.GITHUB_REPOSITORY,
    branch: branch.name,
    expectedHead: nextRelease.gitHead,
    message: renderMessage(pluginConfig.message, nextRelease),
    changed,
    deleted,
    cwd,
  });
  deps.git(cwd, ["fetch", "--no-tags", "origin", sha]);
  deps.git(cwd, ["reset", "--hard", sha]);
  nextRelease.gitHead = sha;
  logger.log(`Release commit ${sha} created through the API (verified), ${changed.length} file(s) written, ${deleted.length} deleted`);
}
