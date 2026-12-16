// CONSISTENCY — can a document's own halves be true together? (#244)
//
// The grid, the section titles, the counters and the details all come from one projection
// (`finalVerdicts`). This is the proof read back off the PRODUCED document, Markdown or HTML: it
// shares no code with the renderers beyond the occurrence grammar, so a renderer that drifts, or a
// hand edit, shows up as two statements that contradict each other.
//
// It never decides who is right. It names the contradiction, and `check` fails on it.
import type { AuditResult, Lang, PageResult, Status } from "./types.js";
import { namedIn, reviewFindingId } from "./human-overlay.js";
import { reportText } from "./md.js";
import { conformanceRate, tallyRows } from "./rates.js";
import { CORE, type FinalVerdict, type StandardId, finalVerdicts, idCaptureSource, isCore, loadPack } from "./standards/index.js";
import { isPagesReport, pageCriterionRows } from "./pages-report.js";
import { derivePages, formatRate, occurrencesByPage, pageCounts, pageLabel, pageMarker, pageResolver, pageView, pagesOf, shownStatus } from "./pages.js";
import { linkedAnnexes } from "./report.js";
import { testRecord } from "./test-record.js";
import { AUDITOR_OCCURRENCE, canonicalFile, CRITERION_LABEL } from "./verify.js";

const M = {
  fr: {
    noPage: "Fiche de page qui ne dit pas de quelle page de l'audit elle est : rien ne permet de la comparer à l'audit. Régénérez-la avec `pages`.",
    noGrid: "Aucune grille de critères reconnue dans ce document : rien ne permet de vérifier ses statuts.",
    status: (id: string, said: string, grid: string) => `Statut contradictoire : le détail présente ${id} comme ${said}, la grille dit ${grid}.`,
    missing: (id: string) => `Non-conformité sans détail : la grille dit ${id} NC, aucune section ne le présente.`,
    hollow: (id: string) => `Non-conformité sans fondement : ${id} n'a ni occurrence ni justification.`,
    counts: (id: string, a: string, b: string) => `Occurrences contradictoires pour ${id} : ${a} à un endroit, ${b} à un autre.`,
    listed: (id: string, said: string, listed: number) => `Occurrences contradictoires pour ${id} : ${said} annoncée(s), ${listed} détaillée(s).`,
    group: (title: string, listed: number) => `Compteur contradictoire : « ${title} » ouvre ${listed} critère(s).`,
    sum: (what: string, said: string, grid: string) => `Synthèse qui ne s'additionne pas (${what}) : ${said}, alors que la grille donne ${grid}.`,
    column: (total: string, rows: string) => `Synthèse qui ne s'additionne pas : total ${total}, somme des lignes ${rows}.`,
    audit: (id: string, said: string, audit: string) => `Document contraire à l'audit : ${id} y est ${said}, l'audit donne ${audit}.`,
    found: (id: string, said: string, audit: string) => `Document contraire à l'audit : ${id} y est relevé sur ${said}, l'audit le relève sur ${audit}.`,
    place: (id: string, page: string, said: string) =>
      `Document contraire à l'audit : ${id} y a ${said} occurrence(s) sur la page « ${page} », ce que l'audit ne dit pas.`,
    standing: (page: string, said: string, audit: string) => `Document contraire à l'audit : la page « ${page} » y affiche ${said}, l'audit donne ${audit}.`,
    stranger: (page: string) => `Document contraire à l'audit : l'audit n'a pas de page « ${page} ».`,
    unlisted: (page: string) => `Document contraire à l'audit : la page « ${page} » de l'audit manque à un tableau des pages.`,
    nowhere: "aucun autre emplacement",
    counted: (c: number, nc: number, na: number, m: number) => `${c} C hors NA · ${nc} NC · ${na} NA · ${m} à évaluer`,
    record: (what: string, said: string, other: string) => `Relevé des tests contradictoire (${what}) : ${said} à un endroit, ${other} à un autre.`,
    recordOf: { total: "total", states: "pages et états", criteria: "critères", detail: "détail", line: "synthèse", audit: "audit" },
    toAssess: "à évaluer",
    occurrences: (n: number) => `${n} occurrence(s)`,
    on: (page: string) => ` [page : ${page}]`,
  },
  en: {
    noPage: "Page sheet that does not say which page of the audit it is about: nothing lets it be compared with the audit. Generate it again with `pages`.",
    noGrid: "No criteria grid recognised in this document: nothing lets its statuses be checked.",
    status: (id: string, said: string, grid: string) => `Contradictory status: the details present ${id} as ${said}, the grid says ${grid}.`,
    missing: (id: string) => `Non-conformity with no details: the grid says ${id} is NC, no section presents it.`,
    hollow: (id: string) => `Unfounded non-conformity: ${id} has neither an occurrence nor a justification.`,
    counts: (id: string, a: string, b: string) => `Contradictory occurrences for ${id}: ${a} in one place, ${b} in another.`,
    listed: (id: string, said: string, listed: number) => `Contradictory occurrences for ${id}: ${said} announced, ${listed} detailed.`,
    group: (title: string, listed: number) => `Contradictory counter: “${title}” opens ${listed} criterion(ia).`,
    sum: (what: string, said: string, grid: string) => `Synthesis that does not add up (${what}): ${said}, while the grid gives ${grid}.`,
    column: (total: string, rows: string) => `Synthesis that does not add up: total ${total}, sum of the rows ${rows}.`,
    audit: (id: string, said: string, audit: string) => `Document at odds with the audit: ${id} is ${said} there, the audit gives ${audit}.`,
    found: (id: string, said: string, audit: string) => `Document at odds with the audit: ${id} is found there on ${said}, the audit finds it on ${audit}.`,
    place: (id: string, page: string, said: string) =>
      `Document at odds with the audit: ${id} has ${said} occurrence(s) there on the page “${page}”, which the audit does not say.`,
    standing: (page: string, said: string, audit: string) =>
      `Document at odds with the audit: the page “${page}” shows ${said} there, the audit gives ${audit}.`,
    stranger: (page: string) => `Document at odds with the audit: the audit has no page “${page}”.`,
    unlisted: (page: string) => `Document at odds with the audit: the page “${page}” of the audit is missing from a table of the pages.`,
    nowhere: "no other location",
    counted: (c: number, nc: number, na: number, m: number) => `${c} C besides NA · ${nc} NC · ${na} NA · ${m} to assess`,
    record: (what: string, said: string, other: string) => `Contradictory test record (${what}): ${said} in one place, ${other} in another.`,
    recordOf: { total: "total", states: "pages and states", criteria: "criteria", detail: "detail", line: "summary", audit: "audit" },
    toAssess: "to assess",
    occurrences: (n: number) => `${n} occurrence(s)`,
    on: (page: string) => ` [page: ${page}]`,
  },
} as const;

/** The line that says which page a sheet is about (`pageMarker`), the id as it is written there. */
export const PAGE_MARK = /^<!-- ultra11y:page id="[^"]*" -->$/m;

export const isHtmlDocument = (text: string): boolean => /^\s*<!doctype html/i.test(text);

const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" };

/** One of OUR HTML reports (src/html.ts) as the Markdown its sibling would have been: headings,
 *  table rows, list items and `**label** : value` lines. Not a general converter — it reads the few
 *  shapes our renderer emits, so one reader serves both formats. */
export function linearizeHtml(html: string): string {
  const inline = (s: string): string =>
    s
      .replace(/<(strong|b)>([\s\S]*?)<\/\1>/g, (_, _tag, text: string) => `**${text.replace(/\s*:\s*$/, "")}**${/:\s*$/.test(text) ? " : " : ""}`)
      .replace(/<\/?code>/g, "`")
      .replace(/<[^>]*>/g, "")
      .replace(/&(?:lt|gt|quot|#39|amp);/g, (e) => ENTITIES[e]!)
      .replace(/\s+/g, " ")
      .trim();
  const marker = PAGE_MARK.exec(html)?.[0];
  const out: string[] = marker ? [marker] : [];
  const body = html.replace(/<(head|style|script|nav|footer)\b[\s\S]*?<\/\1>/gi, "");
  for (const [, tag, level, inner] of body.matchAll(/<(h([1-6])|caption|tr|li|p|div class="note[^"]*")\b[^>]*>([\s\S]*?)<\/(?:h[1-6]|caption|tr|li|p|div)>/g)) {
    if (level) out.push("", `${"#".repeat(Number(level))} ${inline(inner!)}`, "");
    else if (tag === "tr") {
      const cells = [...inner!.matchAll(/<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/g)].map((c) => inline(c[2]!).replace(/\|/g, "\\|"));
      out.push(`| ${cells.join(" | ")} |`);
      if (inner!.includes('scope="col"')) out.push(`|${cells.map(() => " --- |").join("")}`);
    } else if (tag === "li") out.push(`- ${inline(inner!)}`);
    else out.push("", inline(inner!), "");
  }
  return out.join("\n");
}

/** One non-conformity as a section presents it. */
interface Section {
  id: string;
  /** `3` or `global`; absent when the section states neither. */
  said?: string;
  hollow?: true;
  listed: number;
  /** The occurrences listed, and how many of them the section says each page has. */
  found: Found[];
  pages: Place[];
}

/** An occurrence: the id the document gives it, if it does, and where it says it is. */
interface Found {
  id?: string;
  file: string;
  selector: string;
}

/** What the document says of a page or a state, under the name and the address it prints. */
interface Place {
  name: string;
  url: string;
  said: string;
}

interface Tally {
  c: number;
  nc: number;
  na: number;
  manual: number;
}

/** What one grid's worth of document says: the whole report, or one page's sheet. */
interface Sheet {
  page?: string;
  /** The line that names the page the sheet is about. */
  marker?: string;
  /** The grid names who ruled each criterion: it is the run's, not a page's. */
  runWide?: true;
  grid: Map<string, Status>;
  /** A « Non-conformités » part is there to detail them. The dashboard has none, by design: its
   *  table of what to fix is where it presents them. */
  detailed?: true;
  sections: Section[];
  /** The criteria listed as conforming (§3) and as conforming for want of a subject (§4). */
  stated: { id: string; status: Status }[];
  summary: { id: string; said: string }[];
  /** The synthesis table's rows and its bold total: NA inside C. */
  rows: Tally[];
  total?: Tally;
  /** « X conforme(s) · Y non conforme(s) · Z non applicable(s) · W à évaluer »: disjoint. */
  tallies: Tally[];
  groups: { title: string; said: number; from: number; to: number }[];
  /** The standing of each page, table by table, and the grid of the pages: a status per column. */
  standings: Place[][];
  columns: { id: string; cells: (Status | undefined)[] }[];
  /** The test record (#276), as [executed, partial, not executed, in error, total]. */
  tests: {
    /** The sentence, wherever it is said of the whole sheet, with its « no subject » count. */
    lines: { counts: number[]; withoutSubject: number }[];
    /** The same sentence over the rows of one page and state. */
    details: number[][];
    levels: number[][];
    criteria: number[][];
    states: number[][];
  };
}

const cellsOf = (line: string): string[] =>
  line
    .replace(/^\|/, "")
    .replace(/\|\s*$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());

/** In a code span or as it is: one text. */
const printed = (text: string): string => text.replace(/`/g, "'").replace(/\s+/g, " ").trim();
/** The text of a cell, out of its code span or its brackets. */
const bare = (cell: string): string => cell.replace(/^[`<]|[`>]$/g, "").replace(/\\\|/g, "|");
const foundAt = (file: string, line: string | number, selector: string): Found => ({
  file: printed(`${canonicalFile(file)}:${line}`),
  selector: printed(selector),
});
const nameOf = (text: string): string => printed(text.replace(/\\(.)/g, "$1").replace(/ 🔒$/, ""));
const urlOf = (text: string): string => printed(text.replace(/%3C/g, "<").replace(/%3E/g, ">"));

/** « 99 % (105/106) » or « 7 C (dont 6 NA) · 1 NC · 98 à évaluer »: a page's standing, in either language. */
const STANDING = /(?:\d+ %|—) \(\d+\/\d+\)|\d+ C \((?:dont )?\d+ NA(?: included)?\) · \d+ NC · \d+ (?:à évaluer|to assess)/;
const numbersOf = (standing: string): string => (standing.match(/\d+|—/g) ?? []).join("/");
/** « - Accueil : <url> (2) » in the section for the reader, « [Accueil](<url>) (2) » in the annex. */
const PAGE_ITEM = /^- (.+) : (?:<([^>]*)>|`([^`]*)`) \((\d+)\)$/;
const PAGE_LINK = /\[((?:\\.|[^\]\\])+)\]\(<([^>]*)>\) \((\d+)\)/g;

const STATUS: Record<string, Status> = { C: "C", NC: "NC", NA: "NA", "—": "NA", "?": "manual" };
const statusOf = (cell: string): Status | undefined => STATUS[/^(?:NC|NA|C|—|\?)(?![\p{L}])/u.exec(cell)?.[0] ?? ""];

const FINDING = /^(?:-\s+)?\*\*(?:Constat|Finding|Problème constaté|Problem found)\b[^*]*\*\*\s*:\s*(.*)$/;
const GLOBAL = /^(?:portée globale, sans emplacement|global scope, no location)\s+—\s+\S/;
const TALLY =
  /(\d+) (?:conforme\(s\)|conforming) · (\d+) (?:non conforme\(s\)|non-conforming) · (\d+) (?:non applicable\(s\)|not applicable) · (\d+) (?:à évaluer|to assess)/;

/** `testRecordLine` (src/test-record-report.ts), read back. */
const RECORD =
  /: (\d+)\/(\d+) (?:exécuté\(s\) \(dont (\d+) sans sujet\)|executed \((\d+) of them with no subject\)) · (\d+) (?:partiel\(s\)|partial) · (\d+) (?:non exécuté\(s\)|not executed) · (\d+) (?:en erreur|in error)/;
/** The tables of the record, by their first column. */
const RECORD_TABLE: Record<string, "levels" | "criteria" | "states"> = {
  Niveau: "levels",
  Level: "levels",
  Critère: "criteria",
  Criterion: "criteria",
  Page: "states",
};
const sumOf = (rows: readonly number[][]): number[] => [0, 1, 2, 3, 4].map((i) => rows.reduce((n, r) => n + r[i]!, 0));

const tallyOf = (n: readonly (string | undefined)[]): Tally => ({ c: Number(n[0]), nc: Number(n[1]), na: Number(n[2]), manual: Number(n[3]) });

function readSheets(md: string, idGrammar: string): Sheet[] {
  const perPage = isPagesReport(md);
  const bound = "(?=\\s|—|$)";
  const label = new RegExp(`^(?:\\*\\*)?(?:[A-Za-z][^\\s\\d]*\\s+)?(${idGrammar})${bound}`);
  const criterion = new RegExp(`^(?:-\\s+)?${CRITERION_LABEL}\\s*(${idGrammar})${bound}`);
  const item = new RegExp(`^-\\s+(?:[A-Za-z]+\\s+)?(${idGrammar})\\s*—`);
  const blank = (page?: string): Sheet => ({
    ...(page ? { page } : {}),
    grid: new Map(),
    sections: [],
    stated: [],
    summary: [],
    rows: [],
    tallies: [],
    groups: [],
    standings: [],
    columns: [],
    tests: { lines: [], details: [], levels: [], criteria: [], states: [] },
  });
  const sheets = [blank()];
  let sheet = sheets[0]!;
  let nc = 0; // heading level of the open « Non-conformités » part, 0 outside one
  let stated: Status | undefined;
  let group: Sheet["groups"][number] | undefined;
  let groupLevel = 0;
  let section: Section | undefined;
  let table:
    | { kind: "grid" | "synthesis" | "summary" | "occurrences" | "levels" | "criteria" | "states" | "pages" | "columns"; at: number; by?: number }
    | undefined;
  let caption = "";
  let fence = false;
  const closeGroup = (): void => {
    if (group) group.to = sheet.sections.length;
    group = undefined;
  };

  for (const line of md.split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence) continue;
    if (PAGE_MARK.test(line)) sheet.marker = line;

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const title = heading[2]!;
      table = undefined;
      if (group && level <= groupLevel) closeGroup();
      if (level <= nc) {
        nc = 0;
        section = undefined;
      }
      if (perPage && level === 2) {
        closeGroup();
        sheet = blank(title);
        sheets.push(sheet);
      }
      if (level <= 3 && /^(?:\d+\.\s|A\.\s)?\s*Non-conformit/i.test(title)) {
        nc = level;
        sheet.detailed = true;
        section = undefined;
      }
      if (level === 2) stated = /^3\.\s/.test(title) ? "C" : /^4\.\s/.test(title) ? "NA" : undefined;
      const counted = nc ? /^\S+\s+(?:Bloquant|Majeur|Mineur|Blocking|Major|Minor)\D*\((\d+)\)$/i.exec(title) : null;
      if (counted) {
        group = { title, said: Number(counted[1]), from: sheet.sections.length, to: -1 };
        groupLevel = level;
        sheet.groups.push(group);
      }
      continue;
    }

    if (line.startsWith("|")) {
      const cells = cellsOf(line);
      if (!table) {
        const at = cells.findIndex((c) => /^(?:Statut|Status)$/.test(c));
        const counts = cells.findIndex((c) => /^(?:Exécutés|Executed)$/.test(c));
        const kind = RECORD_TABLE[cells[0]!];
        if (counts > 0 && kind) {
          table = { kind, at: counts };
          continue;
        }
        if (/^(?:Critère|Criterion)$/.test(cells[0]!) && at > 0) {
          table = { kind: "grid", at };
          if (cells.some((c) => /^(?:Décidé par|Decided by)$/.test(c))) sheet.runWide = true;
        } else if (cells.length === 5 && cells[1] === "C" && cells[2] === "NC" && cells[3] === "NA") table = { kind: "synthesis", at: 1 };
        else if (/^(?:Critère|Criterion)$/.test(cells[1] ?? "") && cells[2] === "Occurrences") table = { kind: "summary", at: 2 };
        else if (section && /^Occurrences (?:du critère|of criterion)\s/.test(caption))
          table = {
            kind: "occurrences",
            at: cells.findIndex((c) => /^(?:Emplacement|Location)$/.test(c)),
            by: cells.findIndex((c) => /^(?:Sélecteur|Selector)$/.test(c)),
          };
        else if (cells[0] === "Page" && cells[1] === "URL") {
          table = { kind: "pages", at: 2 };
          sheet.standings.push([]);
        } else if (/^(?:Critère|Criterion)$/.test(cells[0]!) && cells.length > 1) table = { kind: "columns", at: 0 };
        else table = undefined;
        // Any other table: skipped to its end, so one of its rows is never read as a header.
        if (!table) table = { kind: "summary", at: -1 };
        continue;
      }
      if (table.at < 0 || /^[\s|:-]+$/.test(line)) continue;
      if (table.kind === "levels" || table.kind === "criteria" || table.kind === "states") {
        sheet.tests[table.kind].push(cells.slice(table.at, table.at + 5).map(Number));
        continue;
      }
      if (table.kind === "pages") {
        const said = cells.slice(table.at).flatMap((c) => STANDING.exec(c)?.[0] ?? [])[0];
        if (said) sheet.standings.at(-1)!.push({ name: nameOf(cells[0]!), url: urlOf(bare(cells[1]!)), said });
        continue;
      }
      if (table.kind === "columns") {
        // The grid of the pages opens on the standing of each; no other table of criteria does.
        if (!table.by) table = STANDING.test(cells[1]!) ? { ...table, by: cells.length } : { ...table, at: -1 };
        else if (new RegExp(`^${idGrammar}(?= |$)`).test(cells[0]!))
          sheet.columns.push({ id: label.exec(cells[0]!)![1]!, cells: cells.slice(1).map(statusOf) });
        continue;
      }
      if (table.kind === "occurrences") {
        section!.listed++;
        const place = /^(.*):(\d+)$/.exec(bare(cells[table.at] ?? ""));
        if (place) section!.found.push(foundAt(place[1]!, place[2]!, bare(cells[table.by!] ?? "")));
      } else if (table.kind === "synthesis") {
        const numbers = cells.slice(1).map((c) => c.replace(/\*/g, ""));
        if (numbers.some((n) => !/^\d+$/.test(n))) continue;
        if (cells[0]!.startsWith("**")) sheet.total = tallyOf(numbers);
        else sheet.rows.push(tallyOf(numbers));
      } else {
        const id = label.exec(cells[table.kind === "grid" ? 0 : 1] ?? "")?.[1];
        const said = cells[table.at] ?? "";
        const status = statusOf(said);
        if (id && table.kind === "summary") sheet.summary.push({ id, said: /^\d+$/.test(said) ? said : "global" });
        else if (id && status) sheet.grid.set(id, status);
      }
      continue;
    }
    table = undefined;
    if (line.trim()) caption = line;

    const record = RECORD.exec(line);
    if (record) {
      const counts = [record[1], record[5], record[6], record[7], record[2]].map(Number);
      if (line.startsWith("<summary>")) sheet.tests.details.push(counts);
      else sheet.tests.lines.push({ counts, withoutSubject: Number(record[3] ?? record[4]) });
    }
    const tally = TALLY.exec(line);
    if (tally) sheet.tallies.push(tallyOf(tally.slice(1)));
    const listed = stated ? item.exec(line) : null;
    if (listed) sheet.stated.push({ id: listed[1]!, status: stated! });
    if (!nc) continue;
    const opened = criterion.exec(line);
    // « **WCAG** : 1.4.3 » and the like repeat the id of the block they are in.
    if (opened && section?.id !== opened[1]) {
      section = { id: opened[1]!, listed: 0, found: [], pages: [] };
      sheet.sections.push(section);
      continue;
    }
    if (!section) continue;
    const occurrence = AUDITOR_OCCURRENCE.exec(line);
    if (occurrence) {
      const [, file, at, selector, , id] = occurrence;
      section.listed++;
      section.found.push({ ...(id ? { id } : {}), ...foundAt(file!, at!, selector!) });
      continue;
    }
    const listedPage = PAGE_ITEM.exec(line);
    if (listedPage) section.pages.push({ name: nameOf(listedPage[1]!), url: urlOf(listedPage[2] ?? listedPage[3]!), said: listedPage[4]! });
    else if (line.startsWith("**Pages** : "))
      for (const [, name, url, said] of line.matchAll(PAGE_LINK)) section.pages.push({ name: nameOf(name!), url: urlOf(url!), said: said! });
    const finding = FINDING.exec(line)?.[1];
    if (finding === undefined || section.said !== undefined) continue;
    const count = /^(\d+) occurrence\(s\)/.exec(finding) ?? /\((\d+) occurrence\(s\)\)\s*$/.exec(finding);
    if (count && count[1] !== "0") section.said = count[1]!;
    else if (GLOBAL.test(finding)) section.said = "global";
    else section.hollow = true;
  }
  closeGroup();
  return sheets;
}

/** Every count of the test record is made of the same cells: the sentence, its tables and the detail
 *  of each page and state. */
function testRecordIssues(tests: Sheet["tests"], s: (typeof M)[Lang]): string[] {
  const line = tests.lines[0]?.counts;
  if (!line) return [];
  const show = (c: readonly number[]): string => c.join(" / ");
  const out: string[] = [];
  const same = (what: string, a: readonly number[], b: readonly number[]): void => {
    if (show(a) !== show(b)) out.push(s.record(what, show(a), show(b)));
  };
  const every = [...tests.lines.map((l) => l.counts), ...tests.details, ...tests.levels, ...tests.criteria, ...tests.states];
  for (const c of every) same(s.recordOf.total, [c[4]!], [c[0]! + c[1]! + c[2]! + c[3]!]);
  for (const l of tests.lines) same(s.recordOf.line, line, l.counts);
  if (tests.levels.length) same(s.recordOf.line, line, tests.levels.at(-1)!);
  if (tests.states.length) same(s.recordOf.states, line, sumOf(tests.states));
  if (tests.criteria.length) same(s.recordOf.criteria, line, sumOf(tests.criteria));
  if (tests.details.length) same(s.recordOf.detail, line, sumOf(tests.details));
  return out;
}

/** What the report of a run says of each page and state, held to the audit: how each one stands, the
 *  status of each criterion on it, and how many occurrences of a defect it has. Equal totals say
 *  nothing of it: the defect of one page is not its neighbour's.
 *
 *  A page is known by its address and its name. A name the audit does not have is a person's wording:
 *  the address alone then answers. */
function pageIssues(sheet: Sheet, audit: AuditResult, standard: StandardId, lang: Lang, verdicts: FinalVerdict[]): string[] {
  const placed = sheet.sections.some((x) => x.pages.length);
  if (!placed && !sheet.standings.length && !sheet.columns.length) return [];
  const s = M[lang];
  const issues: string[] = [];
  const resolver = pageResolver(audit);
  const names = (p: Parameters<typeof pageLabel>[0]): string[] => [p.name, pageLabel(p, "fr"), pageLabel(p, "en")].map(printed);
  const known = resolver.pages.map((p) => ({ names: names(p), url: printed(p.url) }));
  /** The pages of the audit this can be, among `list`. */
  const meant = <T extends { names: string[]; url: string }>(x: Place, list: T[]): T[] => {
    const here = (p: { names: string[]; url: string }): boolean => p.url === x.url && p.names.includes(x.name);
    return known.some(here) ? list.filter(here) : list.filter((p) => p.url === x.url);
  };

  if (placed)
    for (const v of verdicts) {
      const counts = occurrencesByPage(v.occurrences, resolver).pages.map(({ page, count }) => ({
        names: names(page),
        url: printed(page.url),
        count: String(count),
      }));
      for (const x of sheet.sections.filter((y) => y.id === v.id).flatMap((y) => y.pages))
        if (!meant(x, counts).some((p) => p.count === x.said)) issues.push(s.place(v.id, x.name, x.said));
    }
  if (!sheet.standings.length && !sheet.columns.length) return issues;

  const pages = derivePages(audit, pagesOf(audit)).map((p) => {
    const rows = pageCriterionRows(audit, p, standard, lang);
    const tally = tallyRows(rows);
    const { pct, validated, applicable } = conformanceRate(tally);
    const counted = pageCounts(tally, lang);
    return {
      id: p.id,
      names: names(p),
      url: printed(p.url),
      rows: new Map(rows.map((r) => [r.id, shownStatus(r)])),
      rated: formatRate(pct, validated, applicable),
      counted,
    };
  });
  const standing = (p: (typeof pages)[number], said: string): string => (/ C \(/.test(said) ? p.counted : p.rated);
  for (const table of sheet.standings) {
    for (const x of table) {
      const here = meant(x, pages);
      if (!here.length) issues.push(s.stranger(x.name));
      else if (!here.some((p) => numbersOf(standing(p, x.said)) === numbersOf(x.said))) issues.push(s.standing(x.name, x.said, standing(here[0]!, x.said)));
    }
    for (const p of pages) if (table.filter((x) => x.url === p.url).length < pages.filter((o) => o.url === p.url).length) issues.push(s.unlisted(p.names[0]!));
  }
  // Its columns are in the order of the pages of the audit.
  for (const { id, cells } of sheet.columns)
    if (cells.length === pages.length)
      cells.forEach((said, i) => {
        const truth = pages[i]!.rows.get(id);
        if (said && truth && said !== truth)
          issues.push(`${s.audit(id, said === "manual" ? s.toAssess : said, truth === "manual" ? s.toAssess : truth)}${s.on(pages[i]!.id)}`);
      });
  return issues;
}

/** Every contradiction `md` carries, one sentence each. `audit` adds the comparison with the
 *  projection the document was rendered from: the run's for the grid of the run, its own page's for
 *  each sheet of a page. */
export function consistencyIssues(text: string, standard: StandardId = CORE, lang: Lang = "en", audit?: AuditResult): string[] {
  const s = M[lang];
  const html = isHtmlDocument(text);
  const md = html ? linearizeHtml(reportText(text)) : reportText(text);
  const idGrammar = isCore(standard) ? "\\d{1,2}(?:\\.\\d{1,2}){2}" : idCaptureSource(loadPack(standard));
  const sheets = readSheets(md, idGrammar);
  const issues: string[] = [];
  // The annex is where a report keeps its grid: one that announces an annex has both.
  if ((html || linkedAnnexes(md).length) && !sheets.some((x) => x.grid.size)) issues.push(s.noGrid);
  const name = (st: Status): string => (st === "manual" ? s.toAssess : st);
  const say = (said: string): string => (said === "global" ? "global" : s.occurrences(Number(said)));
  const show = (t: Tally): string => s.counted(t.c, t.nc, t.na, t.manual);

  for (const sheet of sheets) {
    const at = sheet.page ? s.on(sheet.page) : "";
    const add = (issue: string): void => {
      issues.push(`${issue}${at}`);
    };
    const { grid, sections } = sheet;

    if (grid.size) {
      for (const { id, status } of [...sections.map((x) => ({ id: x.id, status: "NC" as const })), ...sheet.stated]) {
        const cell = grid.get(id);
        if (cell && cell !== status) add(s.status(id, name(status), name(cell)));
      }
      const presented = new Set((sheet.detailed ? sections : sheet.summary).map((x) => x.id));
      for (const [id, status] of grid) if (status === "NC" && !presented.has(id)) add(s.missing(id));

      const count = (st: Status): number => [...grid.values()].filter((x) => x === st).length;
      const truth: Tally = { c: count("C"), nc: count("NC"), na: count("NA"), manual: count("manual") };
      const differs = (t: Tally): boolean => show(t) !== show(truth);
      // The synthesis counts NA inside C; the sentence states four disjoint numbers.
      const disjoint = sheet.total && { ...sheet.total, c: sheet.total.c - sheet.total.na };
      if (disjoint && differs(disjoint)) add(s.sum("Total", show(disjoint), show(truth)));
      for (const t of sheet.tallies) if (differs(t)) add(s.sum(String(grid.size), show(t), show(truth)));
    }
    if (sheet.total && sheet.rows.length) {
      const rows = sheet.rows.reduce((a, b) => ({ c: a.c + b.c, nc: a.nc + b.nc, na: a.na + b.na, manual: a.manual + b.manual }));
      const flat = (t: Tally): string => `${t.c} / ${t.nc} / ${t.na} / ${t.manual}`;
      if (flat(rows) !== flat(sheet.total)) add(s.column(flat(sheet.total), flat(rows)));
    }
    for (const issue of testRecordIssues(sheet.tests, s)) add(issue);
    for (const g of sheet.groups) if (g.to - g.from !== g.said) add(s.group(g.title, g.to - g.from));

    for (const id of new Set(sections.map((x) => x.id))) {
      const mine = sections.filter((x) => x.id === id);
      if (mine.some((x) => x.hollow) || (grid.size && mine.every((x) => x.said === undefined))) add(s.hollow(id));
      const said = [...mine.flatMap((x) => x.said ?? []), ...sheet.summary.filter((x) => x.id === id).map((x) => x.said)];
      const other = said.find((x) => x !== said[0]);
      if (other !== undefined) add(s.counts(id, say(said[0]!), say(other)));
      // The reader's section counts and sends to the annex; whichever section details, details all.
      // None at all is the annex that was lost, not a document that has nothing to list.
      const listed = Math.max(...mine.map((x) => x.listed));
      const expected = said[0] === "global" ? 0 : Number(said[0]);
      if (said[0] !== undefined && listed !== expected) add(s.listed(id, say(said[0]), listed));
    }
  }

  if (!audit) return [...new Set(issues)];
  const against = (sheet: Sheet, verdicts: FinalVerdict[], page?: PageResult): void => {
    const at = page ? s.on(page.id) : "";
    const told = sheet.tests.lines[0];
    if (told) {
      const { cells, withoutSubject } = testRecord(audit, standard, page).summary;
      const now = [cells.executed, cells.partial, cells.notExecuted, cells.error, cells.total, withoutSubject].join(" / ");
      const said = [...told.counts, told.withoutSubject].join(" / ");
      if (said !== now) issues.push(`${s.record(s.recordOf.audit, said, now)}${at}`);
    }
    for (const v of verdicts) {
      const truth = shownStatus(v);
      const cell = sheet.grid.get(v.id);
      if (cell && cell !== truth) issues.push(`${s.audit(v.id, name(cell), name(truth))}${at}`);
      const mine = sheet.sections.filter((x) => x.id === v.id);
      const said = mine[0]?.said;
      const count = v.occurrences.length ? String(v.occurrences.length) : "global";
      if (truth !== "NC") continue;
      if (said !== undefined && said !== count) issues.push(`${s.audit(v.id, say(said), say(count))}${at}`);
      // As many, and others: the words around an occurrence are anybody's, which one it is is not.
      const found = mine.flatMap((x) => x.found);
      if (!found.length || found.length !== v.occurrences.length) continue;
      const real = v.occurrences.map((f): Found => ({ id: reviewFindingId(f), ...foundAt(f.file, f.line, f.selectorHint) }));
      const same = (a: Found, b: Found): boolean => a.file === b.file && (a.id ? namedIn(a.id, [b.id!]).length > 0 : a.selector === b.selector);
      const some = (list: Found[]): string => {
        const places = list.slice(0, 3).map((x) => `${x.file} (${x.selector})`);
        return places.length ? `${places.join(", ")}${list.length > 3 ? "…" : ""}` : s.nowhere;
      };
      const foreign = found.filter((x) => !real.some((y) => same(x, y)));
      const lost = real.filter((y) => !found.some((x) => same(x, y)));
      if (foreign.length || lost.length) issues.push(`${s.found(v.id, some(foreign), some(lost))}${at}`);
    }
  };
  // Only a run-wide grid answers for the run; any other is one page's, and answers for that page.
  if (sheets[0]!.runWide) {
    const verdicts = finalVerdicts(audit, standard);
    against(sheets[0]!, verdicts);
    issues.push(...pageIssues(sheets[0]!, audit, standard, lang, verdicts));
  }
  const sheetsOfPages = sheets.filter((x) => (x.grid.size || x.marker) && !x.runWide);
  const pages = new Map(sheetsOfPages.length ? derivePages(audit, pagesOf(audit)).map((p) => [pageMarker(p.id), p]) : []);
  for (const sheet of sheetsOfPages) {
    const page = pages.get(sheet.marker ?? "");
    if (page) against(sheet, finalVerdicts(pageView(audit, page), standard, page.id), page);
    else issues.push(`${s.noPage}${sheet.page ? s.on(sheet.page) : ""}`);
  }
  return [...new Set(issues)];
}
