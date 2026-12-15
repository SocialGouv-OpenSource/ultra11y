export interface FileChanges {
  changed: string[];
  deleted: string[];
}
export declare function parsePorcelainZ(out: string): FileChanges;
export declare function changedFiles(cwd: string, pathspecs?: string[]): FileChanges;
export declare function fileMode(cwd: string, path: string): "100644" | "100755";
export declare function renderMessage(template: string, nextRelease: { version?: string; gitTag?: string; notes?: string }): string;
export declare function commitChanges(opts: {
  token: string | undefined;
  repo: string | undefined;
  branch: string;
  expectedHead: string;
  message: string;
  changed: string[];
  deleted: string[];
  cwd: string;
  fetchImpl?: (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
}): Promise<string>;
