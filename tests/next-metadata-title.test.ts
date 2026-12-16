// #149 — a Next.js App Router layout sets the document <title> through the metadata API and
// renders `<html><head>` through a shell component it imports. The shell's title-less <head>
// is not a missing title; a shell no metadata route renders still is.
import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildAudit, runAudit } from "../src/audit.js";
import { parseSource } from "../src/parse/source.js";
import { parseJsxAst } from "../src/parse/jsx-ast.js";
import { jsxAstToDoc } from "../src/parse/jsx-bridge.js";
import { runRules } from "../src/rules/registry.js";
import { extractGraphNode, type FileGraphNode } from "../src/graph/imports.js";
import { buildGraph, documentTitleOf } from "../src/graph/graph.js";
import { isAppRouteFile, metadataTitle } from "../src/rules/next-metadata.js";
import { finalVerdicts } from "../src/standards/derive.js";
import type { AuditResult, Finding } from "../src/types.js";

const FX = "tests/fixtures/next-metadata-layout";
const has = (fs: Finding[], ruleId: string, endsWith: string): boolean => fs.some((f) => f.ruleId === ruleId && f.file.endsWith(endsWith));
const status = (r: AuditResult, sc: string) => r.criteria.find((c) => c.id === sc);
const rulesOn = (file: string) => runRules(parseSource(readFileSync(file, "utf8"), file)).map((f) => f.ruleId);

function node(src: string, file: string): FileGraphNode {
  const ast = parseJsxAst(src)!;
  return extractGraphNode(ast, jsxAstToDoc(ast, src, file), file);
}

/** A page that nothing gives a title: a layout alone in scope is judged on none, and is left to assess. */
const UNTITLED = "export default function Page() { return <h1>Bonjour</h1>; }";

describe("the Next.js metadata signal", () => {
  it("recognises metadata / generateMetadata carrying a title", () => {
    expect(metadataTitle(`export const metadata: Metadata = { title: { default: "A", template: "%s - A" } };`)).toBe("written");
    expect(metadataTitle(`export async function generateMetadata() { return { title: "A" }; }`)).toBe("written");
    expect(metadataTitle(`export const generateMetadata = async () => ({ title: "A" });`)).toBe("written");
    expect(metadataTitle(`export const metadata = { description: "no title here" };`)).toBe("none");
    expect(metadataTitle(`const title = { title: "not exported metadata" };`)).toBe("none");
  });

  it.each([
    // proven: a text whatever the page
    [`export const metadata = { title: "A" };`, "written"],
    [`export const metadata = { title: "A" } satisfies Metadata;`, "written"],
    [`export const metadata = { "title": \`\${name} | Site\` };`, "written"],
    [`const name = "A"; const seo = { title: name }; export const metadata = seo;`, "written"],
    [`const metadata = { title: "A" }; export { metadata };`, "written"],
    [`const base = { title: "A" }; export const metadata = { ...base, description: "x" };`, "written"],
    [`export const metadata = { ...base, title: { absolute: "A" } };`, "written"],
    [`export const metadata = { title: { template: "%s | A", default: "A" } };`, "written"],
    [`export async function generateMetadata({ params }) { const title = "A"; return { title }; }`, "written"],
    [`export async function generateMetadata() { if (x) return { title: "A" }; return { title: "B" }; }`, "written"],
    // proven empty, or absent
    [`export const metadata = { title: "" };`, "empty"],
    [`export const metadata = { title: undefined };`, "empty"],
    [`export const metadata = { title: { default: " ", template: "%s" } };`, "empty"],
    [`export const metadata = { description: "Page" }; const card = { title: "Card" };`, "none"],
    [`export const metadata = { openGraph: { title: "Carte" } };`, "none"],
    [`export async function generateMetadata() { const crumbs = list.map((x) => { return { title: "A" }; }); return { description: crumbs }; }`, "none"],
    [`const metadata = { title: "A" };`, "none"],
    // only the page rendered says
    [`import { title } from "./site"; export const metadata = { title };`, "unresolved"],
    [`export const metadata = { title: t("home") };`, "unresolved"],
    [`export const metadata = { title: "A", ...shared };`, "unresolved"],
    [`export const metadata = { [key]: "A" };`, "unresolved"],
    [`export const metadata = { title: { template: "%s | A" } };`, "unresolved"],
    [`export const metadata = buildMetadata({ title: "A" });`, "unresolved"],
    [`export { metadata } from "./seo";`, "unresolved"],
    [`import { metadata } from "./seo"; export { metadata };`, "unresolved"],
    [`export const metadata = { title: "A" }; metadata.title = read();`, "unresolved"],
    [`export async function generateMetadata({ title }) { return { title }; }`, "unresolved"],
    [`const title = "A"; export async function generateMetadata({ title }) { return { title }; }`, "unresolved"],
    [`export async function generateMetadata() { if (!post) return {}; return { title: "A" }; }`, "unresolved"],
    [`export async function generateMetadata() { const post = await read(); return { title: post.title }; }`, "unresolved"],
  ] as const)("reads the exported object alone: %s", (source, state) => {
    expect(metadataTitle(source)).toBe(state);
  });

  it("knows the App Router route files", () => {
    expect(isAppRouteFile("app/layout.tsx")).toBe(true);
    expect(isAppRouteFile("src/app/(site)/blog/page.jsx")).toBe(true);
    expect(isAppRouteFile("apps/web/app/layout.js")).toBe(true);
    expect(isAppRouteFile("src/RootShell.tsx")).toBe(false);
    expect(isAppRouteFile("app/components/layout-grid.tsx")).toBe(false);
  });

  it("is stored on the graph node, not re-read by the rule", () => {
    expect(node(readFileSync(`${FX}/app/layout.tsx`, "utf8"), "app/layout.tsx").routeTitle?.exported).toBe("written");
    expect(node(readFileSync(`${FX}/plain/app/layout.tsx`, "utf8"), "plain/app/layout.tsx").routeTitle?.exported).toBe("none");
  });

  it("the single-file rule alone still raises the shell's title-less <head>", () => {
    expect(rulesOn(`${FX}/src/RootShell.tsx`)).toContain("title-missing-empty");
    expect(rulesOn(`${FX}/dsfr/src/DsfrShell.tsx`)).toContain("title-missing-empty");
  });
});

describe("cross-next-metadata-title (audit --graph)", () => {
  const root = runAudit({ inputs: [`${FX}/app`, `${FX}/src`], dedup: "off", graph: true });
  const dsfr = runAudit({ inputs: [`${FX}/dsfr`], dedup: "off", graph: true });
  const plain = runAudit({ inputs: [`${FX}/plain`], dedup: "off", graph: true });

  it("suppresses title-missing-empty on a shell rendered by a layout exporting metadata.title (the #149 repro)", () => {
    expect(has(root.findings, "title-missing-empty", "src/RootShell.tsx")).toBe(false);
  });

  it("follows generateMetadata through a component and a barrel (layout → index.ts → Providers → DsfrShell)", () => {
    expect(has(dsfr.findings, "title-missing-empty", "DsfrShell.tsx")).toBe(false);
    expect(status(dsfr, "2.4.2")?.status).toBe("C");
  });

  it("keeps the finding on a shell no metadata route renders", () => {
    expect(has(root.findings, "title-missing-empty", "src/LangShell.tsx")).toBe(true);
    expect(status(root, "2.4.2")?.status).toBe("NC");
  });

  it("keeps the finding on a shell rendered by a layout with no metadata title", () => {
    expect(has(plain.findings, "title-missing-empty", "PlainShell.tsx")).toBe(true);
    expect(status(plain, "2.4.2")?.status).toBe("NC");
  });
});

describe("documentTitleOf", () => {
  const SHELL = `export function Shell({ children }) { return <html lang="fr"><head /><body>{children}</body></html>; }`;
  const LAYOUT_TITLE = `import { Shell } from "../src/Shell";\nexport const metadata = { title: "Site" };\nexport default function L({ children }) { return <Shell>{children}</Shell>; }`;
  const LAYOUT_BARE = (from: string) => `import { Shell } from "${from}";\nexport default function L({ children }) { return <Shell>{children}</Shell>; }`;

  it("needs EVERY importing route to get a metadata title", () => {
    expect(documentTitleOf(buildGraph([node(SHELL, "src/Shell.tsx"), node(LAYOUT_TITLE, "app/layout.tsx")]), "src/Shell.tsx").title).toBe("written");
    const g = buildGraph([
      node(SHELL, "src/Shell.tsx"),
      node(LAYOUT_TITLE, "app/layout.tsx"),
      node(LAYOUT_BARE("../../src/Shell"), "other/app/layout.tsx"),
      node(UNTITLED, "other/app/page.tsx"),
    ]);
    expect(documentTitleOf(g, "src/Shell.tsx").title).toBe("none");
  });

  it("credits a nested layout whose title comes from the root layout's metadata", () => {
    const ROOT = `export const metadata = { title: { default: "Site", template: "%s" } };\nexport default function R({ children }) { return children; }`;
    const g = buildGraph([node(SHELL, "src/Shell.tsx"), node(ROOT, "app/layout.tsx"), node(LAYOUT_BARE("../../src/Shell"), "app/(group)/layout.tsx")]);
    expect(documentTitleOf(g, "src/Shell.tsx").title).toBe("written");
  });

  it("does not credit a shell nothing imports, nor one imported only outside the App Router", () => {
    const STORY = `import { Shell } from "./Shell";\nexport const metadata = { title: "Story" };\nexport default () => <Shell />;`;
    expect(documentTitleOf(buildGraph([node(SHELL, "src/Shell.tsx")]), "src/Shell.tsx").title).toBe("none");
    expect(documentTitleOf(buildGraph([node(SHELL, "src/Shell.tsx"), node(STORY, "src/Shell.stories.tsx")]), "src/Shell.tsx").title).toBe("none");
  });
});

describe("8.5.1: only a proven title credits, one that cannot be read leaves the criterion to assess", () => {
  const layout = (head: string, body = `<html lang="fr"><body>Bonjour</body></html>`) => `${head}\nexport default function Layout() { return ${body}; }`;
  const of = (source: string) => {
    const audit = buildAudit([parseSource(source, "app/layout.tsx"), parseSource(UNTITLED, "app/page.tsx")], ["app"]);
    return [finalVerdicts(audit, "rgaa").find((v) => v.id === "8.5")!.status, status(audit, "2.4.2")!.status];
  };

  it.each([
    [`export const metadata = { description: "Page" }; const card = { title: "Card" };`, "NC"],
    [`export const metadata = { title: "" };`, "NC"],
    [`export const metadata = { title: "Accueil" };`, "C"],
    [`import { title } from "./site"; export const metadata = { title };`, "manual"],
    [`export async function generateMetadata() { return { title: await read() }; }`, "manual"],
  ])("%s", (head, expected) => {
    expect(of(layout(head))).toEqual([expected, expected]);
  });

  const SHELL = `export function Shell({ children }) { return <html lang="fr"><head /><body>{children}</body></html>; }`;
  const route = (head: string) => `import { Shell } from "../src/Shell";\n${layout(head, "<Shell>Bonjour</Shell>")}`;
  const titleOf = (files: Record<string, string>) =>
    documentTitleOf(buildGraph([node(SHELL, "src/Shell.tsx"), ...Object.entries(files).map(([f, s]) => node(s, f))]), "src/Shell.tsx").title;

  it("through the import graph: the nearest route file that speaks of the title has the last word", () => {
    const written = route(`export const metadata = { title: "A" };`);
    const unread = route(`export const metadata = { title: read() };`);
    const empty = route(`export const metadata = { title: "" };`);
    const deep = (s: string) => s.replace("../src", "../../src");
    expect(titleOf({ "app/layout.tsx": written })).toBe("written");
    expect(titleOf({ "app/layout.tsx": unread })).toBe("unresolved");
    expect(titleOf({ "app/layout.tsx": empty, "app/page.tsx": UNTITLED })).toBe("empty");
    expect(titleOf({ "app/layout.tsx": written, "app/a/page.tsx": deep(unread) })).toBe("unresolved");
    expect(titleOf({ "app/layout.tsx": written, "app/a/page.tsx": deep(empty) })).toBe("empty");
    expect(titleOf({ "app/layout.tsx": written, "app/a/page.tsx": deep(route("")) })).toBe("written");
  });

  it("and the audit then concludes nothing, with or without the graph", () => {
    const dir = mkdtempSync(join(tmpdir(), "u11y-metadata-"));
    try {
      mkdirSync(join(dir, "app"));
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src/Shell.tsx"), SHELL);
      writeFileSync(join(dir, "app/page.tsx"), UNTITLED);
      const run = (head: string, graph: boolean) => {
        writeFileSync(join(dir, "app/layout.tsx"), route(head));
        return status(runAudit({ inputs: [dir], dedup: "off", graph }), "2.4.2")!;
      };
      const unread = `export const metadata = { title: read() };`;
      for (const graph of [true, false]) {
        expect(run(unread, graph).status).toBe("manual");
        expect(run(unread, graph).justification).toMatch(/Shell\.tsx/);
        expect(run(`export const metadata = { title: "" };`, graph).status).toBe("NC");
      }
      expect(run(`export const metadata = { title: "A" };`, true).status).toBe("C");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("without a graph: a metadata layout in scope holds the shell back from a decisive 2.4.2 failure", () => {
  const root = runAudit({ inputs: [`${FX}/app`, `${FX}/src`], dedup: "off" });

  it("drops the finding and leaves 2.4.2 open (manual + residual risk), never conforming", () => {
    expect(has(root.findings, "title-missing-empty", "src/RootShell.tsx")).toBe(false);
    const c = status(root, "2.4.2");
    expect(c?.status).toBe("manual");
    expect(c?.justification).toMatch(/RootShell\.tsx/);
    expect(c?.justification).toMatch(/app\/layout\.tsx/);
    expect(c?.justification).toMatch(/--graph/);
    expect(root.residualRisks.some((r) => r.criteriaId === "2.4.2")).toBe(true);
  });

  it("buildAudit over the same docs agrees with runAudit", () => {
    const files = [`${FX}/app/layout.tsx`, `${FX}/src/RootShell.tsx`];
    const r = buildAudit(
      files.map((f) => parseSource(readFileSync(f, "utf8"), f)),
      files,
    );
    expect(has(r.findings, "title-missing-empty", "RootShell.tsx")).toBe(false);
    expect(status(r, "2.4.2")?.status).toBe("manual");
  });

  it("still fails 2.4.2 when no metadata layout is in scope", () => {
    const r = runAudit({ inputs: [`${FX}/src`], dedup: "off" });
    expect(has(r.findings, "title-missing-empty", "src/RootShell.tsx")).toBe(true);
    expect(status(r, "2.4.2")?.status).toBe("NC");
  });

  it("still fails 2.4.2 when the scope's layout sets no metadata title", () => {
    const r = runAudit({ inputs: [`${FX}/plain`], dedup: "off" });
    expect(has(r.findings, "title-missing-empty", "PlainShell.tsx")).toBe(true);
    expect(status(r, "2.4.2")?.status).toBe("NC");
  });
});

describe("language attributes bound to an expression (DSFR shells)", () => {
  const root = runAudit({ inputs: [`${FX}/app`, `${FX}/src`], dedup: "off", graph: true });
  const dsfr = runAudit({ inputs: [`${FX}/dsfr`], dedup: "off", graph: true });

  it("never judges lang={lang} an invalid language tag", () => {
    expect(has(root.findings, "lang-invalid", "src/LangShell.tsx")).toBe(false); // <html lang={lang}>
    expect(has(dsfr.findings, "lang-invalid", "DsfrShell.tsx")).toBe(false); // <DsfrProvider lang={lang}> over text
    expect(rulesOn(`${FX}/dsfr/src/DsfrShell.tsx`)).not.toContain("lang-invalid");
  });

  it("raises no missing-language finding on <html {...getHtmlAttributes({ lang })}>", () => {
    for (const id of ["html-lang-missing", "document-language-missing"]) expect(has(dsfr.findings, id, "DsfrShell.tsx")).toBe(false);
  });

  it("still flags an invalid literal tag, in JSX and in plain HTML", () => {
    expect(has(root.findings, "lang-invalid", "src/BrokenLangShell.tsx")).toBe(true);
    const html = parseSource(`<!doctype html><html lang="{lang}"><head><title>T</title></head><body><p>x</p></body></html>`, "page.html");
    expect(runRules(html).map((f) => f.ruleId)).toContain("lang-invalid");
  });

  it("still flags an <html> nothing gives a language to", () => {
    expect(has(root.findings, "document-language-missing", "src/NoLangShell.tsx")).toBe(true);
    expect(rulesOn(`${FX}/src/NoLangShell.tsx`)).toContain("html-lang-missing");
  });
});
