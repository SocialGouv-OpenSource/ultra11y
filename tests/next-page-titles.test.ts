// The <title> of an App Router page comes from its own metadata, or from the nearest layout that
// gives one. A layout whose <head> has no title is therefore judged on the `page.*` files below it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runAudit } from "../src/audit.js";
import { finalVerdicts } from "../src/standards/derive.js";

const ROOT = `export default function Layout({ children }) { return <html lang="fr"><body>{children}</body></html>; }`;
const BARE = `export const metadata = { description: "Page" };\n${ROOT}`;
const NESTED = `export default function Nested({ children }) { return <section>{children}</section>; }`;
const page = (body: string) => `export default function Page({ name }) { ${body} }`;
const PAGE = page("return <main><h1>Bonjour</h1></main>;");
const meta = (title: string, body = PAGE) => `export const metadata = { title: ${title} };\n${body}`;
const TITLED = meta('"Billets"');
const UNREAD = `import { title } from "./seo";\n${meta("title")}`;
const REDIRECT = page('redirect("/fr");');
const EMPTY_TITLE_LAYOUT = `export default function L({ children }) { return <html lang="fr"><head><title></title></head><body>{children}</body></html>; }`;

type Files = Record<string, string>;
type Case = [name: string, files: Files, expected: "C" | "NC" | "manual", page?: string];
const below = (files: Files): Files => ({ "app/layout.tsx": BARE, ...files });
const CASES: Case[] = [
  ["one titled page", below({ "app/billets/page.tsx": TITLED }), "C"],
  ["a layout with no metadata at all", { "app/layout.tsx": ROOT, "app/billets/page.tsx": TITLED }, "C"],
  ["a layout whose own title is empty", { "app/layout.tsx": meta('""', ROOT), "app/page.tsx": TITLED }, "C"],
  ["src/app", { "src/app/layout.tsx": BARE, "src/app/page.tsx": TITLED }, "C"],
  [
    "pages in .js, .jsx and .ts",
    below({
      "app/a/page.js": TITLED,
      "app/b/page.jsx": TITLED,
      "app/c/page.ts": 'export const metadata = { title: "C" };\nexport { default } from "../../ui/C";',
    }),
    "C",
  ],
  ["a group and a dynamic segment", below({ "app/(site)/blog/[id]/page.tsx": TITLED }), "C"],
  [
    "a title given by a layout between the two",
    below({ "app/(site)/layout.tsx": meta('{ default: "Ville", template: "%s" }', NESTED), "app/(site)/a/page.tsx": PAGE }),
    "C",
  ],
  ["a segment that is itself called app", below({ "app/(x)/layout.tsx": meta('"Ville"', NESTED), "app/(x)/app/page.tsx": PAGE }), "C"],
  [
    "two root layouts, each with its pages",
    { "app/(a)/layout.tsx": BARE, "app/(a)/page.tsx": TITLED, "app/(b)/layout.tsx": meta('"B"', ROOT), "app/(b)/b/page.tsx": PAGE },
    "C",
  ],
  ["a page that renders its <title>", below({ "app/page.tsx": page("return <><title>Billets</title><h1>A</h1></>;") }), "C"],
  ["the same in .js", below({ "app/page.js": page("return <><title>Billets</title><h1>A</h1></>;") }), "C"],
  ["a <title> in each branch of a condition", below({ "app/page.tsx": page("return name ? <title>A</title> : <><title>B</title></>;") }), "C"],
  [
    "a <title> in each branch of an early return",
    below({ "app/page.tsx": page("if (!name) { return <main><title>Recherche</title></main>; } return <main><title>Résultats</title></main>;") }),
    "C",
  ],
  ["a <title> above an early return that sends elsewhere", below({ "app/page.tsx": page("if (!name) return notFound(); return <title>A</title>;") }), "C"],
  [
    "a <title> that a component of the same file always renders",
    below({ "app/page.tsx": `const Head = () => <title>A</title>;\n${page("const top = <Head />; return <main>{top}<h1>A</h1></main>;")}` }),
    "C",
  ],
  ["a slot that gives the title of its page", below({ "app/vue/page.tsx": PAGE, "app/@info/vue/page.tsx": TITLED }), "C"],
  ["a slot without a title, beside a titled page", below({ "app/vue/page.tsx": TITLED, "app/@info/vue/page.tsx": PAGE }), "C"],
  ["a page that only redirects", below({ "app/page.tsx": REDIRECT, "app/fr/page.tsx": TITLED }), "C"],
  ["a private folder, which has no address", below({ "app/_old/page.tsx": PAGE, "app/page.tsx": TITLED }), "C"],

  ["one page of two without a title", below({ "app/a/page.tsx": TITLED, "app/b/page.tsx": PAGE }), "NC", "app/b/page.tsx"],
  ["an untitled page beside one that cannot be read", below({ "app/a/page.tsx": UNREAD, "app/b/page.tsx": PAGE }), "NC", "app/b/page.tsx"],
  ["an untitled page in .js", below({ "app/[id]/page.js": PAGE }), "NC", "app/[id]/page.js"],
  [
    "a page that cancels the title of a layout",
    below({ "app/(site)/layout.tsx": meta('"Ville"', NESTED), "app/(site)/page.tsx": meta('""') }),
    "NC",
    "app/(site)/page.tsx",
  ],
  ["a <title> that names a graphic", below({ "app/page.tsx": page("return <svg><title>Logo</title></svg>;") }), "NC", "app/page.tsx"],
  ["a page that renders an empty <title>", below({ "app/page.tsx": page("return <><title>{undefined}</title><h1>A</h1></>;") }), "NC", "app/page.tsx"],

  ["no page in scope", below({}), "manual"],
  ["no page but a redirection", below({ "app/page.tsx": REDIRECT }), "manual"],
  ["a title that cannot be read", below({ "app/a/page.tsx": TITLED, "app/b/page.tsx": UNREAD }), "manual", "app/b/page.tsx"],
  ["a <title> that cannot be read", below({ "app/page.tsx": page("return <><title>{name}</title><h1>A</h1></>;") }), "manual", "app/page.tsx"],
  ...(
    [
      ["after &&", page("return <main>{name && <title>Résultats</title>}Recherche</main>;")],
      ["in one arm of a ternary", page("return name ? <title>Résultats</title> : <h1>Recherche</h1>;")],
      ["after an early return", page("if (!name) return <h1>Recherche</h1>; return <><title>Résultats</title><h1>A</h1></>;")],
      ["in a list that may be empty", page("return <main>{name.map((n) => <title key={n}>Résultats</title>)}</main>;")],
      ["in a component rendered on a condition", `const Results = () => <title>Résultats</title>;\n${page("return <main>{name && <Results />}</main>;")}`],
    ] as const
  ).map(([where, source]): Case => [`a <title> written ${where}`, below({ "app/page.tsx": source }), "manual", "app/page.tsx"]),
  [
    "a <title> written on a condition in the layout itself",
    {
      "app/layout.tsx": `export default function L({ children, name }) { return <html lang="fr"><head>{name && <title>A</title>}</head><body>{children}</body></html>; }`,
    },
    "manual",
  ],
  [
    "a <title> in the Head of the Pages Router, which does nothing here",
    below({ "app/page.tsx": `import Head from "next/head";\n${page("return <><Head><title>Billets</title></Head><h1>A</h1></>;")}` }),
    "manual",
    "app/page.tsx",
  ],
  [
    "a title set by a script",
    below({ "app/page.tsx": `"use client";\n${page('useEffect(() => { document.title = "Billets"; }); return <h1>A</h1>;')}` }),
    "manual",
    "app/page.tsx",
  ],
  [
    "a component called for what goes in the <head>",
    below({ "app/page.tsx": `import { Seo } from "../ui/Seo";\n${page('return <><Seo title="Billets" /><h1>A</h1></>;')}` }),
    "manual",
    "app/page.tsx",
  ],
  ["a component called for something else", below({ "app/page.tsx": page("return <><Header /><Heading>A</Heading></>;") }), "NC", "app/page.tsx"],
  [
    "metadata exported through a star",
    below({ "app/page.tsx": 'export * from "../ui/Home";\nexport { default } from "../ui/Home";' }),
    "manual",
    "app/page.tsx",
  ],
  ["a slot alone at its address", below({ "app/page.tsx": TITLED, "app/@modal/(.)photo/page.tsx": PAGE }), "manual", "app/@modal/(.)photo/page.tsx"],
  ["an empty <title> in the layout itself", { "app/layout.tsx": EMPTY_TITLE_LAYOUT, "app/page.tsx": TITLED }, "manual"],
];

describe("8.5.1 and WCAG 2.4.2: an App Router layout is judged on the pages it wraps", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "u11y-pages-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = (files: Files, graph: boolean) => {
    rmSync(dir, { recursive: true, force: true });
    for (const [file, source] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), source);
    }
    const audit = runAudit({ inputs: [dir], dedup: "off", graph });
    const wcag = audit.criteria.find((c) => c.id === "2.4.2")!;
    return {
      verdicts: [finalVerdicts(audit, "rgaa").find((v) => v.id === "8.5")!.status, wcag.status],
      pages: audit.findings.filter((f) => f.ruleId === "title-missing-empty").map((f) => f.related?.file.slice(dir.length + 1)),
      files: audit.findings.filter((f) => f.ruleId === "title-missing-empty" && !f.related).map((f) => f.file.slice(dir.length + 1)),
      snippet: audit.findings.find((f) => f.ruleId === "title-missing-empty")?.snippet,
      why: wcag.justification ?? "",
    };
  };

  describe.each([false, true])("graph: %s", (graph) => {
    it.each(CASES)("%s", (_name, files, expected, named) => {
      const got = run(files, graph);
      expect(got.verdicts).toEqual([expected, expected]);
      expect(got.pages).toEqual(expected === "NC" ? [named] : []);
      if (expected === "manual") expect(got.why).toContain(named ?? "layout.tsx");
    });
  });

  describe.each([false, true])("under a layout that gives a title, graph: %s", (graph) => {
    const root = (title: string): Files => ({ "app/layout.tsx": meta(title, ROOT) });
    const VILLE = root('"Ville"');
    const under = (files: Files, base = VILLE) => run({ ...base, ...files }, graph);

    it("a page that says nothing, or gives its own, keeps the page titled", () => {
      expect(under({}).verdicts).toEqual(["C", "C"]);
      expect(under({ "app/page.tsx": PAGE, "app/b/page.tsx": TITLED })).toMatchObject({ verdicts: ["C", "C"], files: [] });
    });

    it.each([
      ["an empty string", '""'],
      ["null", "null"],
      ["an empty absolute", '{ absolute: "" }'],
      ["an empty default", '{ default: "", template: "%s" }'],
    ])("a page that cancels it with %s is the one charged", (_name, title) => {
      const got = under({ "app/page.tsx": PAGE, "app/b/page.tsx": meta(title) });
      expect(got).toMatchObject({ verdicts: ["NC", "NC"], files: ["app/b/page.tsx"] });
      expect(got.snippet).toContain("export const metadata = { title:");
    });

    it("each page that cancels it is charged, a .js one too, and a layout between the two once for all its pages", () => {
      const files = {
        "app/a/page.tsx": meta('""'),
        "app/b/page.js": meta('""'),
        "app/(site)/layout.tsx": meta('""', NESTED),
        "app/(site)/c/page.tsx": PAGE,
        "app/(site)/d/page.tsx": PAGE,
        "app/(site)/e/page.tsx": TITLED,
      };
      expect(under(files)).toMatchObject({ verdicts: ["NC", "NC"], files: ["app/(site)/layout.tsx", "app/a/page.tsx", "app/b/page.js"] });
    });

    it("a title nobody can read is to assess, not proven either way", () => {
      const got = under({ "app/page.tsx": PAGE, "app/b/page.tsx": UNREAD });
      expect(got).toMatchObject({ verdicts: ["manual", "manual"], files: [] });
      expect(got.why).toContain("app/b/page.tsx");
      expect(under({ "app/b/page.tsx": UNREAD, "app/c/page.tsx": meta('""') }).files).toEqual(["app/c/page.tsx"]);
    });

    it("the template of a layout above writes something around an empty title", () => {
      const templated = root('{ default: "Ville", template: "%s | Ville" }');
      expect(under({ "app/b/page.tsx": meta('""') }, templated)).toMatchObject({ verdicts: ["manual", "manual"], files: [] });
      // Not around the one of the page that stands beside the layout, nor when it holds the title alone.
      expect(under({ "app/page.tsx": meta('""') }, templated).files).toEqual(["app/page.tsx"]);
      expect(under({ "app/b/page.tsx": meta('""') }, root('{ default: "Ville", template: "%s" }')).files).toEqual(["app/b/page.tsx"]);
    });

    it("a page that only redirects, or that renders its <title>, cancels nothing", () => {
      expect(under({ "app/page.tsx": meta('""', REDIRECT) }).verdicts).toEqual(["C", "C"]);
      expect(under({ "app/page.tsx": meta('""', page("return <><title>Billets</title><h1>A</h1></>;")) }).verdicts).toEqual(["C", "C"]);
    });
  });

  describe("the <html> sits in a shell the layout imports", () => {
    const SHELL = `export function Shell({ children }) { return <html lang="fr"><head /><body>{children}</body></html>; }`;
    const scope = (pages: Files, shell = "ui/Shell.tsx", from = "../ui/Shell"): Files => ({
      [shell]: SHELL,
      "app/layout.tsx": `import { Shell } from "${from}";\nexport default function L({ children }) { return <Shell>{children}</Shell>; }`,
      ...pages,
    });

    it("with the graph: as the layout that renders it", () => {
      expect(run(scope({ "app/a/page.tsx": TITLED }), true).verdicts).toEqual(["C", "C"]);
      expect(run(scope({ "app/a/page.tsx": TITLED, "app/b/page.tsx": PAGE }), true)).toMatchObject({ verdicts: ["NC", "NC"], pages: ["app/b/page.tsx"] });
      expect(run(scope({ "app/a/page.tsx": UNREAD }), true).verdicts).toEqual(["manual", "manual"]);
      expect(run(scope({}), true).verdicts).toEqual(["manual", "manual"]);
    });

    it.each([
      ["ui/Shell.tsx", "../ui/Shell"],
      ["app/_ui/Shell.tsx", "./_ui/Shell"],
    ])("without it, in %s: to assess, unless every layout in scope wraps an untitled page", (shell, from) => {
      const open = run(scope({ "app/a/page.tsx": TITLED }, shell, from), false);
      expect(open.verdicts).toEqual(["manual", "manual"]);
      expect(open.why).toMatch(/Shell\.tsx.*app\/layout\.tsx.*--graph/);
      expect(run(scope({}, shell, from), false).verdicts).toEqual(["manual", "manual"]);
      expect(run(scope({ "app/a/page.tsx": PAGE }, shell, from), false).verdicts).toEqual(["NC", "NC"]);
    });
  });

  it("the global error page, which no metadata reaches, answers for itself", () => {
    const files = { "app/layout.tsx": meta('"Ville"', ROOT), "app/page.tsx": PAGE, "app/global-error.tsx": ROOT };
    for (const graph of [false, true]) expect(run(files, graph).verdicts).toEqual(["NC", "NC"]);
  });
});
