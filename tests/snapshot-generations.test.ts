// A page collected again while it is being read (src/snapshot.ts): a reader holds one collection whole, or
// says that it could not. `node:fs` is watched here to act at the exact moment between two reads.
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const watched = vi.hoisted(() => ({ after: undefined as ((path: string) => void) | undefined }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const then = <F extends (path: string, ...rest: never[]) => unknown>(fn: F): F =>
    ((path: string, ...rest: never[]) => {
      try {
        return fn(path, ...rest);
      } finally {
        // Not while the interruption itself reads or writes.
        const act = watched.after;
        watched.after = undefined;
        act?.(String(path));
        watched.after ??= act;
      }
    }) as F;
  const over = { readFileSync: then(fs.readFileSync as never), statSync: then(fs.statSync as never) };
  return { ...fs, ...over, default: { ...fs, ...over } };
});

import { runAudit } from "../src/audit.js";
import { captureStanding } from "../src/collection.js";
import { parseHtml } from "../src/parse/html.js";
import { PAGES_DIR, SNAPSHOT_VERSION, readSnapshot, withSignals, writeSnapshot } from "../src/snapshot.js";

let root = "";
let dir = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-gen-"));
  dir = join(root, PAGES_DIR, "a");
});
afterEach(() => {
  watched.after = undefined;
  rmSync(root, { recursive: true, force: true });
});

/** The same elements each time: nothing but the collection itself tells one from another. */
const collect = (name: string, hits = 0): void =>
  void writeSnapshot(root, {
    meta: { v: SNAPSHOT_VERSION, id: "a", name, url: "https://example.com/a", capturedAt: `2026-01-01T00:00:00.${name.padStart(3, "0")}Z` },
    dom: `<html lang="fr"><head><title>${name}</title></head><body><main><h1>${name}</h1><button>${name}</button><img src="${name}.png"></main></body></html>`,
    probes: {
      focusVisible: Array.from({ length: hits }, () => ({ selector: "button", html: `<button>${name}</button>`, detail: `seen on ${name}` })),
      probed: ["2.4.7"],
    } as never,
    axe: { violations: [], ran: true },
  });
/** Run `then` once, right after `file` of the page was read. */
const onceRead = (file: string, then: () => void): void => {
  let done = false;
  watched.after = (path) => {
    if (done || !path.endsWith(join("a", file))) return;
    done = true;
    then();
  };
};
const dom = () => join(dir, "dom.html");
const audited = (warn: string[] = []) => runAudit({ inputs: [dom()], onWarn: (m) => void warn.push(m) });

describe("a page collected again while it is read", () => {
  it("is audited with the measures of its own DOM, whenever the change comes", () => {
    const told = new Set<string>();
    for (let n = 1; n <= 40; n++) {
      collect("1", 1);
      let left = n;
      watched.after = (path) => {
        if (path.startsWith(dir) && --left === 0) collect("2", 1);
      };
      const found = audited().findings;
      watched.after = undefined;
      const of = (rule: string, at: RegExp) => found.filter((f) => f.ruleId === rule).map((f) => at.exec(f.snippet ?? "")?.[1]);
      told.add(`DOM ${of("img-alt-missing", /(\d)\.png/)} measures ${of("dyn-focus-visible", />(\d)</)}`);
    }
    expect([...told].sort()).toEqual(["DOM 1 measures 1", "DOM 2 measures 2"]);
  });

  it("is read whole when the change comes between two of its files", () => {
    for (const file of ["meta.json", "styles.json", "probes.json", "manifest.json"]) {
      collect("1", 1);
      onceRead(file, () => collect("2", 1));
      const s = readSnapshot(dir)!;
      expect([s.meta.name, s.dom.includes("<h1>2</h1>"), s.probes!.focusVisible![0]!.detail], file).toEqual(["2", true, "seen on 2"]);
    }
  });

  it("is judged on the measures of its own DOM", () => {
    collect("1", 1);
    onceRead("dom.html", () => collect("2", 0));
    const read = () => parseHtml(readFileSync(dom(), "utf8"), dom());
    const doc = withSignals(read(), read);
    expect([doc!.source.includes("<h1>2</h1>"), doc!.signals!.probes!.focusVisible]).toEqual([true, []]);
  });

  it("is not said to mix two collections by the diagnostic", () => {
    collect("1", 1);
    onceRead("dom.html", () => collect("2", 1));
    expect(captureStanding(root, "a").sound).toBe(true);
  });

  it("is waited for while nothing is in its place", () => {
    collect("1", 1);
    const aside = join(root, ".ultra11y", ".snapshot-x");
    mkdirSync(aside);
    const during = (from: number, read: () => unknown): unknown => {
      let looks = 0;
      const look = (): void => {
        if (looks === from) renameSync(dir, join(aside, "old"));
        if (looks === from + 3) renameSync(join(aside, "old"), dir);
        looks++;
      };
      look();
      watched.after = (path) => void (path.startsWith(dir) && look());
      const told = read();
      watched.after = undefined;
      while (looks <= from + 3) look();
      return told;
    };
    expect(during(0, () => readSnapshot(dir)?.meta.name)).toBe("1");
    // From the moment the audit knows of the page.
    for (let from = 1; from <= 30; from++)
      expect(
        during(from, () => audited().findings.filter((f) => f.ruleId === "dyn-focus-visible").length),
        String(from),
      ).toBe(1);
  });

  it("is reported unread when it never holds still, and nothing of it is mixed", () => {
    collect("1", 1);
    let n = 1;
    watched.after = (path) => {
      if (path.startsWith(dir)) collect(String(++n), 1);
    };
    const warned: string[] = [];
    const r = audited(warned);
    expect([r.findings.filter((f) => f.file?.includes("dom.html")), r.scope.pagesAudited ?? []]).toEqual([[], []]);
    expect(warned.join()).toMatch(/dom\.html.*collected again.*not audited/);
    expect(readSnapshot(dir)).toBeNull();
  });
});

describe("a snapshot without a manifest", () => {
  it("is still read, with its measures", () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "meta.json"), JSON.stringify({ v: 1, id: "a", name: "Ancien", url: "https://example.com/a" }));
    writeFileSync(dom(), `<html lang="fr"><head><title>x</title></head><body><button>x</button></body></html>`);
    writeFileSync(
      join(dir, "probes.json"),
      JSON.stringify({ focusVisible: [{ selector: "button", html: "<button>x</button>", detail: "d" }], probed: ["2.4.7"] }),
    );
    expect(readSnapshot(dir)!.probes!.focusVisible).toHaveLength(1);
    expect(audited().findings.map((f) => f.ruleId)).toContain("dyn-focus-visible");
  });
});
