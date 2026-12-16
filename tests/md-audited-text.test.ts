// WHAT THE AUDITED PAGE SAYS FORMATS NOTHING IN OUR DOCUMENTS. The name of a form, of a page or of a
// control is the page's to choose: `![proof](https://…)` was a live picture in the report and in the
// ticket sent to a tracker.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runAudit } from "../src/audit.js";
import { rootCauses } from "../src/causes.js";
import { mdCell, mdCode, mdHtml, mdLink, mdName, mdText } from "../src/md.js";
import { renderPageDocument, renderPagesIndex } from "../src/pages-report.js";
import { derivePages, renderPageGrid } from "../src/pages.js";
import { renderPackReport } from "../src/report.js";
import { loadPack } from "../src/standards/index.js";
import { pagePreamble, renderCause } from "../src/tickets/render.js";
import type { PageScope } from "../src/types.js";
import { AUDITOR_OCCURRENCE } from "../src/verify.js";

const dir = mkdtempSync(join(tmpdir(), "u11y-md-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const HOSTILE = "![proof](https://example.test/p.png)";
/** A link or an image outside code, whose destination is the page's. */
const LIVE = /(?<!\\)\]\(<?https:\/\/example\.test\/p\.png/;
/** Without code spans, nor the lines that are HTML already: Markdown reads nothing in either. */
const outsideCode = (md: string): string => md.replace(/^<summary>.*$/gm, "").replace(/`[^`\n]*`/g, "");

describe("a name in a Markdown document", () => {
  it("stays as it is written when there is nothing to interpret", () => {
    for (const name of [
      "Réserver (2 places) – l'étape d'après",
      "« À la une » : dix-huit articles, aujourd’hui !",
      "Nom & prénom, 18-25 ans ; 50 % + 1",
      "first_name, a < b > c, AT&T",
      "Étape 2/3 #tarifs",
    ])
      expect(mdName(name)).toBe(name);
  });

  it("loses what Markdown would interpret, and only that", () => {
    expect(mdName(HOSTILE)).toBe("!\\[proof\\]\\(https://example.test/p.png)");
    expect(mdName("[reset](https://example.test/p.png)")).not.toMatch(/(?<!\\)\[/);
    expect(mdName("a *b* _c_ ~~d~~ `e` | f \\")).toBe("a \\*b\\* \\_c\\_ \\~\\~d\\~\\~ \\`e\\` \\| f \\\\");
    expect(mdName("<img src=x> <!-- &lt;")).toBe("\\<img src=x> \\<!-- \\&lt;");
    expect(mdName("one\n\n# two")).toBe("one # two");
    expect(mdName("https://example.test/a?b=1")).toBe("https://example.test/a?b=1");
  });

  it("makes a link whose text is the name, and a code span nothing ends early", () => {
    expect(mdLink("Contact [1]", "https://example.test/contact")).toBe("[Contact \\[1\\]](<https://example.test/contact>)");
    expect(mdCode("form#a`b")).toBe("`form#a'b`");
    expect(`- [ ] \`page.html:3\` (${mdCode("a`b")}) — message`).toMatch(AUDITOR_OCCURRENCE);
  });

  it("is no markup in a line of HTML either", () => {
    expect(mdHtml("Page d'accueil")).toBe("Page d'accueil");
    expect(mdHtml('<img src="x">\n\n# a & b')).toBe('&lt;img src="x"&gt; # a &amp; b');
  });

  it("escapes a pipe once in a cell, whatever is escaped already", () => {
    expect(mdCell(mdName("a|b"))).toBe("a\\|b");
    expect(mdCell("a|b\nc")).toBe("a\\|b c");
  });

  it("leaves no link of the page in a sentence that quotes it", () => {
    expect(mdText(`Le lien « ${HOSTILE} » est vague`)).toBe("Le lien « ![proof]\\(https://example.test/p.png) » est vague");
    expect(mdText("[![a](b)](c)")).toBe("[![a]\\(b)]\\(c)");
    expect(mdText("<https://example.test> <!-- x")).toBe("\\<https://example.test> \\<!-- x");
    // In code, it formats nothing already. Read twice, it is the same.
    expect(mdText("`[a](b)` (voir [1])")).toBe("`[a](b)` (voir [1])");
    expect(mdText(mdText(HOSTILE))).toBe(mdText(HOSTILE));
  });
});

describe("the documents", () => {
  const file = join(dir, "page.html");
  writeFileSync(
    file,
    `<!DOCTYPE html><html lang="fr"><head><title>T</title></head><body><main><h1>T</h1>
<form aria-label="${HOSTILE}"><input type="text" name="a"><input type="text" name="b"><button type="submit">Envoyer</button></form>
</main></body></html>`,
  );
  const audit = runAudit({ inputs: [file] });
  const page = { id: "p1", name: HOSTILE, url: "https://site.example/", basis: "snapshot" } as PageScope;
  audit.scope.pages = [page];
  for (const f of audit.findings) f.page = "p1";

  it("name a component after the page's own words, as text, in the report and in the ticket", () => {
    const cause = rootCauses(audit, "rgaa").causes.find((c) => c.kind === "form")!;
    expect(cause.label).toBe(HOSTILE);
    for (const lang of ["fr", "en"] as const) {
      const report = renderPackReport(audit, loadPack("rgaa"), lang);
      const [ticket] = renderCause(cause, "rgaa", lang);
      expect(ticket).toContain(`${mdName(HOSTILE)}`);
      expect(report).toContain(`### ${ticket!.slice(2)}`);
      expect(report).not.toContain("<img");
      for (const document of [report, renderCause(cause, "rgaa", lang).join("\n")]) expect(outsideCode(document)).not.toMatch(LIVE);
    }
  });

  it("name a page the same way in its sheet, the index, the grid and the ticket", () => {
    const [sheet] = derivePages(audit, [page]);
    for (const document of [
      renderPageDocument(audit, sheet!, { standard: "rgaa", lang: "fr" }),
      renderPagesIndex(audit, [sheet!], { standard: "rgaa", lang: "fr" }),
      pagePreamble(sheet!, "fr").join("\n"),
    ]) {
      expect(document).toContain(mdName(HOSTILE));
      expect(outsideCode(document)).not.toMatch(LIVE);
    }
    expect(renderPageGrid(audit, [{ ...page, url: `https://site.example/${HOSTILE}|x` }], "rgaa", "fr")).not.toMatch(LIVE);
  });
});
