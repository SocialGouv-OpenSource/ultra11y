// WHAT A JUDGE RULES ON ONCE. Anchors that share a content class are shown as one, and its ruling is
// applied to all of them: the class has to hold everything that decides the test. Each case is two
// elements the standard asks two questions about, and its counter-example two that are one decision.
import { describe, expect, it } from "vitest";
import { SUBJECTS } from "../src/adjudicate-subjects.js";
import { parseSource } from "../src/parse/source.js";
import { page } from "./rules/helpers.js";

/** The classes of a subject on two pages that hold one element each. */
const classes = (subject: string, ...bodies: string[]): number =>
  new Set(bodies.flatMap((body, i) => SUBJECTS[subject]!([parseSource(page(body), `p${i}.html`)])).map((x) => x.cls)).size;
const said = (subject: string, body: string): string => SUBJECTS[subject]!([parseSource(page(body), "p.html")])[0]?.ev.note ?? "";

const ICON = '<img src="home.svg" alt="Accueil">';
const FIELD = (attrs = "", more = "") => `<label for="f">Ville</label><input id="f" name="ville"${attrs}>${more}`;
const SELECT = (inside: string) => `<label for="s">Lieu</label><select id="s" name="lieu">${inside}</select>`;
const TABLE = (cells: string, attrs = "") => `<table${attrs}><tr>${cells}</tr></table>`;

describe("two questions are two classes", () => {
  it.each<[subject: string, what: string, a: string, b: string]>([
    ["links", "a text link and an image link (6.1.1, 6.1.2)", '<a href="/">Accueil</a>', `<a href="/">${ICON}</a>`],
    ["links", "an image link and a composite one (6.1.2, 6.1.3)", `<a href="/">${ICON}</a>`, '<a href="/"><img src="home.svg" alt=""><span>Accueil</span></a>'],
    ["links", "a link and a component of the same address (6.1, 7.1)", '<a href="/">Accueil</a>', '<a href="/" role="button">Accueil</a>'],
    ["links", "two components of two roles", '<a href="/" role="tab">Accueil</a>', '<a href="/" role="button">Accueil</a>'],
    [
      "links",
      "a text link and one beside a picture that says nothing (6.1.1, 6.1.3)",
      '<a href="/">Accueil</a>',
      '<a href="/"><img src="home.svg" alt="">Accueil</a>',
    ],
    ["images", "an image that names a link and one that names a button (6.1, 7.1)", `<a href="/">${ICON}</a>`, `<button type="button">${ICON}</button>`],
    ["controls", "a field that is required and one that is not (11.10)", FIELD(), FIELD(" required")],
    [
      "controls",
      "two fields described by two texts (11.10)",
      FIELD(' aria-describedby="h"', '<p id="h">Format : 75001</p>'),
      FIELD(' aria-describedby="h"', '<p id="h">Facultatif</p>'),
    ],
    [
      "controls",
      "two long labels that begin alike (11.2)",
      `<label>${"Nom de la personne à contacter en cas d’"}urgence<input></label>`,
      `<label>${"Nom de la personne à contacter en cas d’"}absence<input></label>`,
    ],
    [
      "controls",
      "a list whose options are grouped and one whose options are not (11.8)",
      SELECT("<option>Lyon</option><option>Paris</option>"),
      SELECT('<optgroup label="Sud"><option>Lyon</option></optgroup><option>Paris</option>'),
    ],
    ["autocomplete", "two fields without a name that two labels tell apart (11.13)", "<label>Votre nom<input></label>", "<label>Nom du produit<input></label>"],
    ["errors", "two fields in error (11.10)", '<label>Nom<input aria-invalid="true"></label>', '<label>Date<input aria-invalid="true"></label>'],
    ["lists", "a list and one whose role takes the list away (9.3)", "<ul><li>Pain</li></ul>", '<ul role="presentation"><li>Pain</li></ul>'],
    ["tables", "two tables without a header cell (5.1, 5.3, 5.4)", TABLE("<td>Ville</td><td>Habitants</td>"), TABLE("<td>Bonjour</td><td>Au revoir</td>")],
    [
      "tables",
      "two tables described by two texts (5.1)",
      `${TABLE("<th>Ville</th>", ' aria-describedby="d"')}<p id="d">Villes en colonnes</p>`,
      `${TABLE("<th>Ville</th>", ' aria-describedby="d"')}<p id="d">Villes en lignes</p>`,
    ],
    [
      "landmarks",
      "two zones named by two texts (12.6)",
      '<nav aria-labelledby="n"><p id="n">Menu</p></nav>',
      '<nav aria-labelledby="n"><p id="n">Aide</p></nav>',
    ],
    ["aria", "two components with two names (7.1)", '<div role="tab" aria-label="Plan">x</div>', '<div role="tab" aria-label="Aide">x</div>'],
    ["aria", "an element hidden and one that is not (10.8)", '<p aria-hidden="true">x</p>', '<p aria-hidden="false">x</p>'],
    ["liveRegions", "two messages (7.5)", '<p role="status">3 résultats</p>', '<p role="status">Envoyé</p>'],
    [
      "pointerHandlers",
      "a clickable block a keyboard reaches and one it does not (7.1, 7.3)",
      '<div onclick="go()">Ouvrir</div>',
      '<div onclick="go()" onkeydown="go()" role="button" tabindex="0">Ouvrir</div>',
    ],
    [
      "temporalMedia",
      "two videos given by their sources (4.1)",
      '<video controls><source src="a.mp4"></video>',
      '<video controls><source src="b.mp4"></video>',
    ],
    [
      "temporalMedia",
      "a video with captions and the same without (4.3)",
      '<video src="a.mp4"></video>',
      '<video src="a.mp4"><track kind="captions" src="a.vtt" srclang="fr"></video>',
    ],
    [
      "temporalMediaControls",
      "a player that starts alone and one that waits (4.10, 4.11)",
      '<video controls src="a.mp4"></video>',
      '<video controls autoplay src="a.mp4"></video>',
    ],
    ["motion", "two videos given by their sources (13.8)", '<video autoplay><source src="a.mp4"></video>', '<video autoplay><source src="b.mp4"></video>'],
    [
      "flashes",
      "a drawing that moves and one that does not (13.7)",
      "<svg><circle r='1'/></svg>",
      '<svg><circle r="1"><animate attributeName="fill" dur="0.1s" repeatCount="indefinite"/></circle></svg>',
    ],
    ["colourPairs", "a text in two sizes (3.2)", '<p style="color:#777;background:#fff">x</p>', '<p style="color:#777;background:#fff;font-size:32px">x</p>'],
    ["hiddenContent", "a text hidden from everyone and one hidden from sight (10.8)", "<p hidden>Aide</p>", '<p class="sr-only">Aide</p>'],
    ["newWindow", "a link and a form that open a window (13.2)", '<a href="/" target="_blank">x</a>', '<form target="_blank"></form>'],
  ])("%s: %s", (subject, _what, a, b) => {
    expect(classes(subject, a)).toBeGreaterThan(0);
    expect(classes(subject, a, b)).toBeGreaterThan(Math.max(classes(subject, a), classes(subject, b)));
  });
});

describe("one question stays one class", () => {
  it.each<[subject: string, what: string, a: string, b: string]>([
    ["links", "the same link on two pages, under two headings", '<h2>A</h2><p><a href="/">Accueil</a></p>', '<h2>B</h2><p><a href="/">Accueil</a></p>'],
    ["images", "the same image in two links", `<a href="/">${ICON}</a>`, `<a href="/b">${ICON}</a>`],
    ["controls", "the same field under two ids", FIELD(), FIELD().replaceAll('"f"', '"g"')],
    ["controls", "the same help under two ids", FIELD(' aria-describedby="h"', '<p id="h">Aide</p>'), FIELD(' aria-describedby="k"', '<p id="k">Aide</p>')],
    ["errors", "the same field in the same error", '<label>Nom<input aria-invalid="true"></label>', '<label>Nom<input aria-invalid="true" id="z"></label>'],
    [
      "tables",
      "the same table, its rows apart, under the same headers",
      TABLE("<th>Ville</th></tr><tr><td>Lyon</td>"),
      TABLE("<th>Ville</th></tr><tr><td>Paris</td>"),
    ],
    ["aria", "the <main> of two pages: its text is not its name", '<main role="main"><p>Accueil</p></main>', '<main role="main"><p>Aide</p></main>'],
    ["aria", "two references to two ids", '<button aria-controls="a">x</button>', '<button aria-controls="b">x</button>'],
    ["pointerHandlers", "two blocks that run two functions", '<div onclick="a()">Ouvrir</div>', '<div onclick="b()">Ouvrir</div>'],
    ["flashes", "two still drawings", "<svg><circle r='1'/></svg>", "<svg><circle r='2'/></svg>"],
    ["hiddenContent", "the same text hidden the same way", '<p class="sr-only">Aide</p>', '<p class="sr-only big">Aide</p>'],
  ])("%s: %s", (subject, _what, a, b) => {
    expect(classes(subject, a, b)).toBe(classes(subject, a));
  });
});

// What tells two classes apart is of no use to a judge who is not shown it.
it.each<[subject: string, body: string, shown: string]>([
  ["controls", FIELD(' aria-describedby="h"', '<p id="h">Format : 75001</p>'), 'describedby-text="Format : 75001"'],
  ["controls", SELECT('<optgroup label="Sud"><option>Lyon</option></optgroup><option>Paris</option>'), "options: [Sud] Lyon; Paris"],
  ["autocomplete", "<label>Votre nom<input></label>", 'label="Votre nom"'],
  ["errors", '<label>Nom<input aria-invalid="true"></label>', 'name="Nom"'],
  ["lists", '<ul role="presentation"><li>Pain</li></ul>', 'role="presentation"'],
  ["tables", TABLE("<td>Ville</td><td>Habitants</td>"), 'text="Ville Habitants"'],
  ["aria", '<div role="tab" aria-label="Plan">x</div>', 'aria-label="Plan"'],
  ["liveRegions", '<p role="status">3 résultats</p>', 'text="3 résultats"'],
  ["pointerHandlers", '<div onclick="go()" onkeydown="go()" role="button" tabindex="0">Ouvrir</div>', 'role="button" tabindex="0" onkeydown'],
  ["temporalMedia", '<video controls><source src="a.mp4"></video>', 'src="a.mp4"'],
  ["colourPairs", '<p style="color:#777;background:#fff;font-size:32px">x</p>', "font-size=32px"],
])("%s says what tells its classes apart", (subject, body, shown) => {
  expect(said(subject, body)).toContain(shown);
});
