import { isLinkableUrl } from "./util.js";

/** THE TEXT OF A REPORT, whatever wrote its line ends: a checkout, an editor, or both in turn. Every
 *  reader of a report goes through it first. Anchored on the end of a line, they read nothing at all in
 *  one that ends on a carriage return: no claim, so nothing left to verify. */
export const reportText = (text: string): string => text.replace(/\r\n?/g, "\n").replace(/^\uFEFF/gm, "");

// MARKDOWN-SAFE TEXT — because a report about HTML has to be able to SAY "h1".
//
// The message catalogue names elements the way a developer reads them: `<h1>`, `<button>`,
// `<th>`, `<dl>`. Rendered into Markdown that is HTML, and GitHub renders it as HTML: the tag
// is parsed and vanishes. Measured on a real pull-request comment, the recommendation
//
//     Recommandation : plusieurs <h1> dans la page (2). […] mais « un seul <h1> par page »
//     n'est une règle ni en HTML, ni en accessibilité, ni en SEO.
//
// reached its reader as « Recommandation : plusieurs / dans la page (2) […] mais « un seul  par
// page » » — a sentence about a tag, with the tag removed, twice. The same happened to every
// constat naming an element: « Limite du composant  non perceptible ».
//
// The fix belongs at the RENDERING boundary, not in the catalogue. The same strings go to a
// terminal (where `<h1>` is exactly right), to a ticket and to HTML
// (which escapes on its own, src/html.ts). Only the Markdown surfaces need the tag put beyond
// the reach of the HTML parser, and a code span is how Markdown says "this is literal".
const CODE_SPAN = /`[^`]*`/g;
// A tag, as a message actually writes one: `<h1>`, `</canvas>`, `<input type=image>`,
// `<div role="img" aria-label="…">`. The name must follow `<` IMMEDIATELY, which is what keeps
// prose like "ratio < 3:1" and "a < b > c" untouched, and the `>` must be present, which keeps
// "x<y" untouched too.
// A doctype too: `<!DOCTYPE html>` is markup to a Markdown renderer, and a message about the
// missing doctype lost the very word it was about.
const TAG = /(?<!\\)(?:<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>|<!DOCTYPE(?:\s[^<>]*)?>)/gi;
// WHAT THE AUDITED PAGE SAYS IS NEVER A LINK OF OURS. A message quotes names, texts and selectors of
// the page, and `[reset your password](https://…)` or `![](…)` is a name like any other: in a report
// or a ticket it would be a live link or a picture. The one thing every inline link and image needs
// is `](`, whatever it nests; an autolink and a comment need their `<`.
const LIVE = /\](?=\()|(?<!\\)<(?=!--|[a-z][\w+.-]*:)/gi;

/** One message, safe to drop into Markdown: every bare HTML tag becomes a code span, and no link or
 *  image of the audited page stays one.
 *
 *  Idempotent by construction — a tag already inside backticks is skipped, because the text is
 *  split on code spans first and only the gaps are rewritten. That matters: several callers
 *  compose (a message joined into a table cell, then into a details block), and double-wrapping
 *  would produce ``` ``<h1>`` ``` and render the backticks themselves. */
export function mdText(s: string): string {
  let out = "";
  let last = 0;
  CODE_SPAN.lastIndex = 0;
  for (let m = CODE_SPAN.exec(s); m; m = CODE_SPAN.exec(s)) {
    out += escapeTags(s.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + escapeTags(s.slice(last));
}

function escapeTags(s: string): string {
  return s.replace(TAG, (tag) => `\`${tag}\``).replace(LIVE, (c) => (c === "<" ? "\\<" : "]\\"));
}

/** AUDITED TEXT, WORD FOR WORD: a component's name, a page's, a control's label. Wherever one goes into
 *  a heading, a table cell or the text of a link, it reads as it is and formats nothing. Only what
 *  Markdown would interpret is escaped: « Réserver (2 places) – l'étape d'après » is left alone. So is
 *  a bare address: the link some renderers make of it goes where it says, and nowhere else. */
export function mdName(s: string): string {
  return (
    s
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[\\`*[\]|~]|<(?=[a-z/!?])|&(?=#?\w+;)/gi, "\\$&")
      // Some renderers take the escape off a bracket inside the text of a link, then read it again.
      .replace(/\]\(/g, "]\\(")
      // `first_name` is no emphasis: an underscore only opens or closes one at the edge of a word.
      .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
  );
}

/** A locator, a selector or an address as code. A code span has no escape, and the gates read ours
 *  between single backticks (src/verify.ts): a backtick inside would end it, so it becomes a quote. */
export const mdCode = (s: string): string => `\`${s.replace(/`/g, "'").replace(/\s+/g, " ")}\``;

/** Audited text in a line of HTML of ours, such as a `<summary>`: Markdown reads nothing there, HTML does. */
export const mdHtml = (s: string): string => s.replace(/\s+/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Markdown already safe, as one table cell: one line, and no pipe to split the row on. */
export const mdCell = (md: string): string => md.replace(/\s*\n\s*/g, " ").replace(/(?<!\\)\|/g, "\\|");

/** A Markdown link whose text and destination survive whatever a page name or URL contains.
 *  The destination goes between angle brackets — CommonMark's form for one with spaces or
 *  parentheses. */
export function mdLink(text: string, url: string): string {
  const label = mdName(text);
  if (!isLinkableUrl(url)) return label;
  const dest = url.replace(/</g, "%3C").replace(/>/g, "%3E");
  return `[${label}](<${dest}>)`;
}

// What holds no reference: an escaped backtick or `<`, which opens nothing; a block and a span of code; a
// tag; the address of a link, ours or bare.
const SETTLED = [
  /\\[\\`<]/,
  /^[ \t>]*(?<fence>`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t>]*\k<fence>|(?![\s\S]))/,
  /(?<!`)(?<span>`+)(?!`)(?:(?!\n\s*\n)[\s\S])*?(?<!`)\k<span>(?!`)/,
  /<[/!a-z][^>\n]*>/,
  /\]\((?:<[^>\n]*>|[^)\s]*)\)/,
  /(?:https?:\/\/|www\.)\w[^\s<>)]*/,
];
// What a tracker makes of a sign: `@name`, and Jira's `[~name]`, notify somebody; `#12`, GitLab's `!12`
// and its neighbours, and `GH-12` link an item of the tracker. Not a character reference (`&#39;`), nor a
// colour of six digits.
const REFERS = [/(?<![a-z0-9_])@(?=[\p{L}\p{N}_])/u, /\[(?=~)/, /(?<!&)#(?!\d{6}(?!\w))(?=\d+(?!\w))/, /[!$%&~](?=\d+(?!\w))/, /\bGH-(?=\d)/];
const sourceOf = (xs: RegExp[]): string => xs.map((x) => x.source).join("|");
const IN_A_BODY = new RegExp(`${sourceOf(SETTLED)}|(?<sign>${sourceOf(REFERS)})`, "gimu");
const NO_WIDTH = "\u200b";

/** THE BODY OF A TICKET NOTIFIES NOBODY, AND LINKS NO OTHER ITEM. « Suivez @marie » on the audited page is
 *  an account of the tracker once written there, and « offre #12 » its issue 12. None of ours is a
 *  reference either, so the whole body goes through: it reads the same, with a space of no width after the
 *  sign. Never a title: it is what finds a ticket again, and it notifies nobody. */
export const mdUnlinked = (body: string): string => body.replace(IN_A_BODY, (all, ...rest) => (rest.at(-1).sign ? all + NO_WIDTH : all));
