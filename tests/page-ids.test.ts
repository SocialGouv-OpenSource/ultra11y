// Which directory a page is recorded under (src/page-ids.ts): two pages never share one, and a page keeps its own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pageIds, requestedPage } from "../src/page-ids.js";
import { mergeDynamic, mergeSnapshotAudit, type RunnerOutput, writeRunnerSnapshot } from "../src/scan.js";
import { runAudit } from "../src/audit.js";
import { namesPage, PAGES_DIR, type SnapshotMeta, writeSnapshot } from "../src/snapshot.js";
import type { DynamicResult } from "../src/types.js";

const S = "https://site.example";
const SUFFIXED = (base: string) => new RegExp(`^${base}-[0-9a-f]{8}$`);
let root: string;
let said: string[];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-ids-"));
  said = [];
  vi.spyOn(console, "error").mockImplementation((m: string) => void said.push(m));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const page = (text: string) => `<html lang="fr"><head><title>${text}</title></head><body><p>${text}</p></body></html>`;
const store = (id: string, url: string, more: Partial<SnapshotMeta> = {}) =>
  writeSnapshot(root, { meta: { v: 1, id, name: id, url, runner: "scan", ...more }, dom: page(id) });
/** One scan: what each address is recorded as, the address the page ended at beside it when it moved. */
const scan = (...urls: (string | [asked: string, ended: string])[]) => {
  const ids = pageIds(root);
  return urls.map((u) => {
    const [asked, ended] = typeof u === "string" ? [u, u] : u;
    const out = { url: ended, violations: [], reflow: { horizontalScroll: false }, snapshot: { dom: page(asked), title: asked } } as unknown as RunnerOutput;
    return writeRunnerSnapshot(root, out, asked, undefined, { ids });
  });
};
const recorded = (id: string | undefined) => JSON.parse(readFileSync(join(root, PAGES_DIR, id!, "meta.json"), "utf8")) as SnapshotMeta;
const declare = (pages: { id: string; url: string }[]) =>
  writeFileSync(join(root, ".ultra11yrc.json"), JSON.stringify({ sample: { pages: pages.map((p) => ({ name: p.id, ...p })) } }));

describe("two pages whose addresses give one name", () => {
  it("are recorded apart in one scan, and the second is said", () => {
    for (const [a, b, name] of [
      ["/liste?page=1", "/liste?page=2", "liste"],
      ["/a-b", "/a/b", "a-b"],
      ["/app#/un", "/app#/deux", "app"],
    ] as const) {
      const [one, two] = scan(S + a, S + b);
      expect(one).toBe(name);
      expect(two).toMatch(SUFFIXED(name));
      expect([recorded(one).url, recorded(two).url]).toEqual([S + a, S + b]);
      expect(said.at(-1)).toContain(`"${two}"`);
    }
  });

  it("are recorded apart by two scans, and keep their names in whatever order they are read again", () => {
    const [one] = scan(`${S}/liste?page=1`);
    const [two] = scan(`${S}/liste?page=2`);
    expect(two).not.toBe(one);
    expect(scan(`${S}/liste?page=2`, `${S}/liste?page=1`)).toEqual([two, one]);
    expect(scan(`${S}/liste?page=1`)).toEqual(["liste"]);
    expect(readdirSync(join(root, PAGES_DIR)).sort()).toEqual([one, two].sort());
  });

  it("may be the same path of two sites", () => {
    const [one, two] = scan(`${S}/`, "https://autre.example/");
    expect([one, two]).toEqual(["accueil", expect.stringMatching(SUFFIXED("accueil"))]);
  });
});

describe("one page under several addresses", () => {
  it("keeps its name through a slash, a scheme, a www or a place in the page", () => {
    scan(`${S}/contact`);
    for (const url of [`${S}/contact/`, "http://www.site.example/contact", `${S}/contact#plan`]) expect(scan(url), url).toEqual(["contact"]);
    expect(said).toEqual([]);
  });

  it("is told from another by the address asked for, when it writes another one over it", () => {
    const [one, two] = scan([`${S}/liste?page=1`, `${S}/liste`], [`${S}/liste?page=2`, `${S}/liste`]);
    expect(recorded(one)).toMatchObject({ url: `${S}/liste`, requested: `${S}/liste?page=1` });
    expect(two).not.toBe(one);
    expect(scan([`${S}/liste?page=2`, `${S}/liste`])).toEqual([two]);
    // Sent to another path, it is the page it was sent to.
    expect(requestedPage(`${S}/nouveau`, `${S}/ancien`)).toBeUndefined();
    expect(requestedPage(`${S}/contact/`, `${S}/contact`)).toBeUndefined();
  });

  it("is the same page on another port of this machine, and says what it replaces", () => {
    scan("http://localhost:3000/contact");
    expect(scan("http://127.0.0.1:4100/contact")).toEqual(["contact"]);
    expect(said.join()).toContain("http://localhost:3000/contact");
    // Two servers read by one scan are two sites.
    const [one, two] = scan("http://localhost:3000/aide", "http://localhost:4100/aide");
    expect([one, two]).toEqual(["aide", expect.stringMatching(SUFFIXED("aide"))]);
    // And neither stands for the site that is served to everyone.
    expect(scan(`${S}/contact`)[0]).toMatch(SUFFIXED("contact"));
  });

  it("is the same file in another checkout, and two files of one name are two pages", () => {
    mkdirSync(join(root, "a"));
    mkdirSync(join(root, "b"));
    for (const d of ["a", "b"]) writeFileSync(join(root, d, "index.html"), page(d));
    store("index", "/elsewhere/checkout/a/index.html");
    expect(pageIds(root).of(join(root, "a", "index.html"))).toBe("index");
    expect(pageIds(root).of(join(root, "b", "index.html"))).toMatch(SUFFIXED("index"));
  });
});

describe("a name somebody else gave", () => {
  it("is the sample's, whatever is recorded first", () => {
    declare([{ id: "liste", url: `${S}/liste?page=2` }]);
    expect(scan(`${S}/liste?page=1`)[0]).toMatch(SUFFIXED("liste"));
    expect(scan(`${S}/liste?page=2`)).toEqual(["liste"]);
    const out = { url: `${S}/liste?page=3`, violations: [], reflow: { horizontalScroll: false }, snapshot: { dom: page("3") } } as unknown as RunnerOutput;
    expect(writeRunnerSnapshot(root, out, out.url, { id: "liste", name: "Liste", url: out.url })).toBe("liste");
    expect(said.at(-1)).toContain(`${S}/liste?page=2`);
  });

  it("is never a journey's state taken for the page, nor the page for the state", () => {
    store("achat-01-panier", `${S}/achat/01/panier`, { journey: { name: "achat", step: 1, action: "click", keyboard: false } });
    expect(scan(`${S}/achat/01/panier`)[0]).toMatch(SUFFIXED("achat-01-panier"));
    expect(pageIds(root).state("achat-01-panier", "achat", 1)).toBe("achat-01-panier");
    store("devis-02", `${S}/devis/02`);
    const ids = pageIds(root);
    expect(ids.state("devis-02", "devis", 2)).toMatch(SUFFIXED("devis-02"));
    expect(ids.state("devis-03", "devis", 3)).toBe("devis-03");
  });

  it("is not taken by a page nobody could read", () => {
    const ids = pageIds();
    ids.of(`${S}/liste?page=1`);
    expect(ids.of(`${S}/liste?page=2`)).toMatch(SUFFIXED("liste"));
    expect(ids.of(`${S}/autre`)).toBe("autre");
  });

  it("still names the page when it carries the suffix, and no state called after it", () => {
    const [, two] = scan(`${S}/liste?page=1`, `${S}/liste?page=2`);
    expect(namesPage(two!, `${S}/liste?page=2`)).toBe(true);
    expect(namesPage("liste-filtres", `${S}/liste`)).toBe(false);
  });
});

describe("what follows the name", () => {
  it("a finding of the second page goes to its capture, not to the first one's", () => {
    const [one, two] = scan(`${S}/liste?page=1`, `${S}/liste?page=2`);
    const found = {
      criteriaId: "2.4.7",
      axeRule: "focus-visible",
      impact: "serious",
      severity: "majeur",
      message: "m",
      selector: "a",
      snippet: "<a>",
      engine: "focus-visible",
    };
    const dynamic = {
      tool: "ultra11y",
      engine: "e",
      target: "t",
      date: "2026-01-01",
      findings: [
        { ...found, page: `${S}/liste?page=1` },
        { ...found, page: `${S}/liste?page=2`, pageId: two },
      ],
    };
    const merged = mergeDynamic(runAudit({ inputs: [] }), dynamic as unknown as DynamicResult, "fr");
    expect(merged.findings.map((f) => f.page)).toEqual([undefined, two]);
    // Neither is taken for the other's as the captures come in.
    const whole = mergeSnapshotAudit(merged, runAudit({ inputs: [one, two].map((id) => join(root, PAGES_DIR, id!, "dom.html")) }));
    expect(whole.findings.filter((f) => f.ruleId.startsWith("dyn-")).map((f) => f.page)).toEqual([undefined, two]);
  });
});
