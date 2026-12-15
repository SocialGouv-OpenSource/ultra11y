// The synthetic site of #268, and its corrected twin. Two pages carry one carousel whose cards hold
// four links to one address, whose position buttons say nothing but by colour, with a positive
// tabindex, links left reachable in the slides nobody sees and a command in another language. Beside
// it: a logo link with no name (another component), a lone unnamed button, a dialog and a form with
// defects of their own.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAudit } from "../src/audit.js";
import { pageScopesFrom } from "../src/pages.js";
import { PAGES_DIR, readSnapshots } from "../src/snapshot.js";
import type { AuditResult } from "../src/types.js";

const card = (n: number): string => `<li class="card"${n > 1 ? ' aria-hidden="true"' : ""}>
<a href="/news/${n}"><img src="/img/${n}.jpg"></a>
<h3><a href="/news/${n}">Atelier numéro ${n}</a></h3>
<a href="/news/${n}">Une présentation de l'atelier numéro ${n}</a>
<a href="/news/${n}">Lire la suite</a>
</li>`;

export const CAROUSEL = `<section id="news" class="news-carousel" aria-label="À la une">
<button type="button" class="next" aria-label="Next slide" tabindex="3">›</button>
<ul class="cards">
${[1, 2, 3].map(card).join("\n")}
</ul>
<div class="dots">
<button type="button" class="dot is-active" style="background:#005"></button>
<button type="button" class="dot" style="background:#ccc"></button>
<button type="button" class="dot" style="background:#ccc"></button>
</div>
</section>`;

export const LOGO = '<a id="logo" href="/"><img src="/logo.svg" alt=""></a>';
const DIALOG = `<dialog id="search" open aria-label="Recherche">
<form id="search-form" action="/search">
<input type="search" id="q" name="q">
<button type="submit"></button>
</form>
</dialog>`;
const FORM = `<form id="contact" action="/contact">
<input type="text" id="nom" name="nom">
<input type="email" id="courriel" name="courriel">
<button type="submit">Envoyer</button>
</form>`;

const CORRECTED = `<section id="news" class="news-carousel" aria-label="À la une">
<button type="button" class="next" aria-label="Diapositive suivante">›</button>
<ul class="cards">
<li class="card"><h3><a href="/news/1">Atelier numéro 1</a></h3><img src="/img/1.jpg" alt=""><p>Une présentation de l'atelier numéro 1</p></li>
<li class="card" hidden><h3><a href="/news/2">Atelier numéro 2</a></h3><img src="/img/2.jpg" alt=""><p>Une présentation de l'atelier numéro 2</p></li>
</ul>
<div class="dots">
<button type="button" class="dot is-active" aria-current="true">Diapositive 1 sur 2</button>
<button type="button" class="dot">Diapositive 2 sur 2</button>
</div>
</section>`;

const page = (title: string, main: string, header = LOGO): string =>
  `<!doctype html>
<html lang="fr">
<head><title>${title}</title></head>
<body>
<header>${header}</header>
<main>
<h1>${title}</h1>
<h2>Actualités</h2>
${main}
</main>
</body>
</html>`;

export const FAULTY = {
  home: page("Accueil", `${CAROUSEL}\n${DIALOG}`),
  agenda: page("Agenda", `<p>Les rendez-vous du mois.</p>\n<button type="button"></button>\n${CAROUSEL}\n${FORM}`),
};
export const FIXED = {
  home: page("Accueil", CORRECTED, '<a id="logo" href="/"><img src="/logo.svg" alt="Accueil"></a>'),
  agenda: page("Agenda", CORRECTED, '<a id="logo" href="/"><img src="/logo.svg" alt="Accueil"></a>'),
};

/** The three dots of the carousel, as axe-core names them on the same page. */
const AXE = [
  {
    id: "button-name",
    impact: "critical",
    help: "Buttons must have discernible text",
    tags: ["wcag2a", "wcag412"],
    nodes: [1, 2, 3].map((n) => ({ target: [`.dot:nth-child(${n})`], html: '<button type="button" class="dot">' })),
  },
];

/** Record pages as snapshots and audit them. `states`: other captures of one page, by its name. */
export function auditPages(
  pages: Record<string, string>,
  opts: { axe?: boolean; states?: Record<string, { of: string; html: string }> } = {},
): { root: string; audit: () => AuditResult } {
  const root = mkdtempSync(join(tmpdir(), "u11y-causes-"));
  const record = (id: string, url: string, html: string): void => {
    const dir = join(root, PAGES_DIR, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "meta.json"), JSON.stringify({ v: 1, id, name: id, url }));
    writeFileSync(join(dir, "dom.html"), `<!-- ultra11y:capture v=1 page=${id} url=${url} -->\n${html}\n`);
    if (opts.axe) writeFileSync(join(dir, "axe.json"), JSON.stringify({ ran: true, violations: AXE }));
  };
  const url = (name: string): string => `https://example.test/${name}`;
  for (const [name, html] of Object.entries(pages)) record(name, url(name), html);
  for (const [name, s] of Object.entries(opts.states ?? {})) record(name, url(s.of), s.html);
  return {
    root,
    audit: () => {
      const audit = runAudit({ inputs: [join(root, PAGES_DIR)] });
      audit.scope.pages = pageScopesFrom(readSnapshots(root));
      return audit;
    },
  };
}
