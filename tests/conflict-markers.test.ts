import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// The pages under `site/` are published as they are committed, and `check:site` compares only
// their generated parts: a merge left unresolved in the prose around them goes online unseen.
describe("conflict markers", () => {
  it("are in no tracked file", () => {
    const r = spawnSync("git", ["grep", "-nIE", "^(<{7}|>{7}|[|]{7})( |$)"], { encoding: "utf8" });
    // `git grep` exits 1 when it finds nothing, and above 1 when it could not search.
    expect(r.stdout).toBe("");
    expect(r.status).toBe(1);
  });
});
