import type { FileChanges } from "./signed-commit.mjs";
export declare function verifyConditions(pluginConfig: { assets?: string[]; message?: string }, context: { env: Record<string, string | undefined> }): void;
export declare function prepare(
  pluginConfig: { assets: string[]; message: string },
  context: {
    cwd: string;
    env: Record<string, string | undefined>;
    nextRelease: { version: string; gitTag: string; notes: string; gitHead: string };
    branch: { name: string };
    logger: { log(msg: string): void };
  },
  deps?: {
    changedFiles: (cwd: string, pathspecs?: string[]) => FileChanges;
    commitChanges: (opts: Record<string, unknown>) => Promise<string>;
    git: (cwd: string, args: string[]) => string;
  },
): Promise<void>;
