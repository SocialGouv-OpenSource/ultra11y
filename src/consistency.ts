// CONSISTENCY — can a document's own halves be true together? (#244)
//
// The grid, the section titles, the counters and the details all come from one projection
// (`finalVerdicts`). This is the proof read back off the PRODUCED document, Markdown or HTML: it
// shares no code with the renderers beyond the occurrence grammar, so a renderer that drifts, or a
// hand edit, shows up as two statements that contradict each other.
//
// It never decides who is right. It names the contradiction, and `check` fails on it.
import type { AuditResult, Lang, PageResult, Status } from "./types.js";
import { CORE, type FinalVerdict, type StandardId, finalVerdicts, idCaptureSource, isCore, loadPack } from "./standards/index.js";
import { isPagesReport } from "./pages-report.js";
import { derivePages, pageMarker, pageView, pagesOf, shownStatus } from "./pages.js";
import { linkedAnnexes } from "./report.js";
import { testRecord } from "./test-record.js";
import { AUDITOR_OCCURRENCE } from "./verify.js";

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
  const criterion = new RegExp(`^(?:-\\s+)?\\*\\*([^*]+)\\*\\*\\s*:\\s*(${idGrammar})${bound}`);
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
    tests: { lines: [], details: [], levels: [], criteria: [], states: [] },
  });
  const sheets = [blank()];
  let sheet = sheets[0]!;
  let nc = 0; // heading level of the open « Non-conformités » part, 0 outside one
  let stated: Status | undefined;
  let group: Sheet["groups"][number] | undefined;
  let groupLevel = 0;
  let section: Section | undefined;
  let table: { kind: "grid" | "synthesis" | "summary" | "occurrences" | "levels" | "criteria" | "states"; at: number } | undefined;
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
        else if (section && /^Occurrences (?:du critère|of criterion)\s/.test(caption)) table = { kind: "occurrences", at: 0 };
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
      if (table.kind === "occurrences") section!.listed++;
      else if (table.kind === "synthesis") {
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
    if (opened && section?.id !== opened[2]) {
      section = { id: opened[2]!, listed: 0 };
      sheet.sections.push(section);
      continue;
    }
    if (!section) continue;
    if (AUDITOR_OCCURRENCE.test(line)) section.listed++;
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

/** Every contradiction `md` carries, one sentence each. `audit` adds the comparison with the
 *  projection the document was rendered from: the run's for the grid of the run, its own page's for
 *  each sheet of a page. */
export function consistencyIssues(text: string, standard: StandardId = CORE, lang: Lang = "en", audit?: AuditResult): string[] {
  const s = M[lang];
  const html = isHtmlDocument(text);
  const md = html ? linearizeHtml(text) : text;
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
      const said = sheet.sections.find((x) => x.id === v.id)?.said;
      const count = v.occurrences.length ? String(v.occurrences.length) : "global";
      if (truth === "NC" && said !== undefined && said !== count) issues.push(`${s.audit(v.id, say(said), say(count))}${at}`);
    }
  };
  // Only a run-wide grid answers for the run; any other is one page's, and answers for that page.
  if (sheets[0]!.runWide) against(sheets[0]!, finalVerdicts(audit, standard));
  const sheetsOfPages = sheets.filter((x) => (x.grid.size || x.marker) && !x.runWide);
  const pages = new Map(sheetsOfPages.length ? derivePages(audit, pagesOf(audit)).map((p) => [pageMarker(p.id), p]) : []);
  for (const sheet of sheetsOfPages) {
    const page = pages.get(sheet.marker ?? "");
    if (page) against(sheet, finalVerdicts(pageView(audit, page), standard, page.id), page);
    else issues.push(`${s.noPage}${sheet.page ? s.on(sheet.page) : ""}`);
  }
  return [...new Set(issues)];
}
