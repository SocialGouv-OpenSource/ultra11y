// THE TEST RECORD IN WORDS (#276) — one model of what a reader is shown, and its two renderings.
//
// The report gets the summary: the counts with their denominators, the three stages kept apart, and
// links to the non-conformities, the failures, the missing evidence and what is left to judge. The
// rows go to the annex, to the page sheets and to the JSON, which alone carries one per cell:
// everywhere else the tests that share one story share one line, and every test id is written.
import { relative } from "node:path";
import { INITIAL_STATE } from "./collection.js";
import type { Block, Cell, Column, Run } from "./html.js";
import { mdCell, mdText } from "./md.js";
import { type StandardId, isCore, loadPack } from "./standards/index.js";
import {
  type CellReading,
  type CellReason,
  type CellReasonCode,
  type CellVerdict,
  type PublishedVerdict,
  type ExecutionCounts,
  type ExecutionStatus,
  type ReadingRecord,
  SOURCES_STATE,
  isWithoutSubject,
  type StateRecord,
  type TestCell,
  type TestMethod,
  type TestRecord,
  type TestRecordSummary,
} from "./test-record.js";
import type { DecidedBy, Lang, Status } from "./types.js";
import { causeLabel } from "./verdict-support.js";

type ReadingScope = NonNullable<ReadingRecord["scope"]>;

const L = {
  fr: {
    title: "Tests réellement exécutés",
    annexTitle: "L. Relevé des tests — par critère, page et état",
    line: (c: ExecutionCounts, na: number) =>
      `Tests réellement exécutés : ${c.executed}/${c.total} exécuté(s) (dont ${na} sans sujet) · ${c.partial} partiel(s) · ${c.notExecuted} non exécuté(s) · ${c.error} en erreur.`,
    denominator: (tests: number, places: number, sources: boolean) =>
      `Sont attendus les ${tests} tests du référentiel dans ${places === 1 ? "le seul périmètre audité" : `chacun des ${places} périmètres`} (${sources ? "code source" : "page ou état de page"}${sources && places > 1 ? ", puis page ou état déclaré" : ""}), y compris là où rien n'a été capturé.`,
    note: "Un test est exécuté quand toutes ses preuves ont été collectées et que le moteur ou un juge l'a tranché ; un test sans sujet, recherché sur des preuves complètes, en fait partie. Ces nombres disent ce qui a été fait, jamais si le site est conforme : un critère non conforme le reste même si d'autres de ses tests sont ouverts.",
    level: "Niveau",
    criteria: "Critères",
    tests: "Tests",
    cells: "Tests par page et état",
    criterion: "Critère",
    page: "Page",
    state: "État",
    counts: ["Exécutés", "Partiels", "Non exécutés", "En erreur", "Total"],
    stages: "Étapes du jugement",
    first: "Premier verdict",
    second: "Seconde lecture",
    final: "Statut publié",
    tally: (t: Record<Status, number>) => `${t.C} C · ${t.NC} NC · ${t.NA} NA · ${t.manual} à évaluer`,
    secondTally: (s: TestRecordSummary["secondReading"]) =>
      s.done + s.notJudged
        ? `${s.done}/${s.total} critères jugés : ${s.confirmed} confirmé(s), ${s.revised} révisé(s), ${s.undecided} sans conclusion ; ${s.notJudged} sans réponse exploitable ; ${s.added} constat(s) ajouté(s)`
        : `non faite (0/${s.total} critères)`,
    reading: { "not-done": "non faite", "not-judged": "non jugé", confirmed: "confirmé", revised: "révisé", undecided: "sans conclusion" } as Record<
      CellReading["status"],
      string
    >,
    partialReading: (n: number) => `Seconde lecture partielle : ${n} critère(s) attendu(s) n'ont pas de réponse exploitable.`,
    completeReading: "Seconde lecture complète : chaque critère attendu a reçu une réponse.",
    scopedReading: (expected: number, total: number, s: ReadingScope) =>
      `Elle est limitée à ${expected} critère(s) sur ${total}${s.since ? `, ceux que touche le diff depuis \`${s.since}\`` : s.changed !== undefined ? ", ceux que touche le diff" : ""}${s.pages ? `, sur ${s.pages.length} page(s)` : ""} : elle ne dit rien du reste du site.`,
    readingNote:
      "Le premier jet et son jugement restent enregistrés tous les deux. Une relecture, même complète, n'est ni une preuve de conformité ni une validation humaine ; le juge est déclaré par celui qui a lancé la relecture, sans vérification. Les recommandations ne sont pas relues.",
    outdated: (ids: string) => `Statués à nouveau depuis, donc non relus : ${ids}`,
    differences: "Écarts entre le premier jet et la seconde lecture",
    changeColumns: ["Critère", "Décision", "Premier jet", "Après jugement", "Constats", "Motif"],
    moved: (out: number, added: number) => [out ? `${out} contesté(s)` : "", added ? `${added} ajouté(s)` : ""].filter(Boolean).join(", "),
    kept: { engine: "non-conformité établie par le moteur, maintenue", human: "verdict humain, maintenu" },
    toExamine: "À examiner en premier",
    nc: (n: number, open: string[]) =>
      `${n} critère(s) non conforme(s)${open.length ? ` ; la non-conformité est établie, mais d'autres tests restent ouverts pour ${open.map((x) => `\`${x}\``).join(", ")}` : ""}`,
    failed: "À refaire",
    missing: "Preuve manquante",
    open: (n: number) => `${n} test(s) à juger, preuves complètes`,
    nTests: (n: number) => `${n} test(s)`,
    onPlaces: (n: number) => `${n} pages et états`,
    more: (n: number) => `et ${n} autre(s) motif(s), dans le détail`,
    morePlaces: (n: number) => `et ${n} autre(s) page(s) ou état(s) où il reste des tests à juger, dans le détail`,
    detail: "détail",
    nothing: "Rien à signaler : tous les tests attendus ont été exécutés.",
    allRows: (file: string) => `Le détail par page et par état est dans l'annexe ; une ligne par test, page et état dans [${file}](./${file}).`,
    annexIntro:
      "Ce relevé dit ce qui a été fait, et non ce que l'outil sait faire (sections E et I). La première table a une ligne par critère ; ensuite, pour chaque page et état, les tests de même situation partagent une ligne. Le statut est celui du critère sur cette page : « NC (autre test) » signale qu'un test voisin l'a fait échouer.",
    rows: ["Tests", "Exécution", "Méthode", "Preuves", "Motif", "Premier verdict", "Seconde lecture", "Statut du critère"],
    methods: "Méthodes",
    evidenceIn: "Preuves collectées",
    none: "aucune",
    status: { executed: "exécuté", partial: "partiel", "not-executed": "non exécuté", error: "en erreur" } as Record<ExecutionStatus, string>,
    method: { engine: "moteur", browser: "navigateur", ai: "IA", human: "auditeur" } as Record<TestMethod, string>,
    by: { engine: "moteur", scan: "navigateur", agent: "IA", human: "auditeur" } as Record<DecidedBy, string>,
    verdict: { C: "C", NC: "NC", NA: "NA", manual: "à évaluer" } as Record<Status, string>,
    available: "collectées",
    lacking: "manquantes",
    sibling: "autre test",
    noSubject: "sans sujet",
    initial: "état initial",
    sources: "code source",
    sep: " : ",
    reason: {
      undiagnosed: "collecte non vérifiée par cet audit",
      "not-judged": "personne n'a tranché ce test",
      "nc-open": "non-conformité établie, les autres éléments restent à juger",
      "nc-unplaced": "le critère échoue, sans que rien ne dise si c'est ce test ou un autre",
      abstained: "examiné, non tranché",
    } as Partial<Record<CellReasonCode, string>>,
    onPage: (p: string) => `sur ${p}`,
  },
  en: {
    title: "Tests actually carried out",
    annexTitle: "L. Test record — by criterion, page and state",
    line: (c: ExecutionCounts, na: number) =>
      `Tests actually carried out: ${c.executed}/${c.total} executed (${na} of them with no subject) · ${c.partial} partial · ${c.notExecuted} not executed · ${c.error} in error.`,
    denominator: (tests: number, places: number, sources: boolean) =>
      `Expected: the standard's ${tests} tests in ${places === 1 ? "the one audited place" : `each of ${places} places`} (${sources ? "source code" : "page or page state"}${sources && places > 1 ? ", then declared page or state" : ""}), where nothing was captured included.`,
    note: "A test is executed when all its evidence was collected and the engine or a judge settled it; a test with no subject, searched for on whole evidence, is one of them. These numbers say what was done, never whether the site conforms: a non-conforming criterion stays so even while others of its tests are open.",
    level: "Level",
    criteria: "Criteria",
    tests: "Tests",
    cells: "Tests by page and state",
    criterion: "Criterion",
    page: "Page",
    state: "State",
    counts: ["Executed", "Partial", "Not executed", "In error", "Total"],
    stages: "Stages of the judgment",
    first: "First verdict",
    second: "Second reading",
    final: "Published status",
    tally: (t: Record<Status, number>) => `${t.C} C · ${t.NC} NC · ${t.NA} NA · ${t.manual} to assess`,
    secondTally: (s: TestRecordSummary["secondReading"]) =>
      s.done + s.notJudged
        ? `${s.done}/${s.total} criteria judged: ${s.confirmed} confirmed, ${s.revised} revised, ${s.undecided} with no conclusion; ${s.notJudged} with no usable answer; ${s.added} finding(s) added`
        : `not done (0/${s.total} criteria)`,
    reading: { "not-done": "not done", "not-judged": "not judged", confirmed: "confirmed", revised: "revised", undecided: "no conclusion" } as Record<
      CellReading["status"],
      string
    >,
    partialReading: (n: number) => `Partial second reading: ${n} expected criterion(ia) have no usable answer.`,
    completeReading: "Complete second reading: every expected criterion got an answer.",
    scopedReading: (expected: number, total: number, s: ReadingScope) =>
      `It is limited to ${expected} criterion(ia) of ${total}${s.since ? `, those the diff since \`${s.since}\` reaches` : s.changed !== undefined ? ", those the diff reaches" : ""}${s.pages ? `, on ${s.pages.length} page(s)` : ""}: it says nothing of the rest of the site.`,
    readingNote:
      "The first draft and its judgment both stay on record. A reading, even a complete one, is neither evidence of conformity nor a human validation; the judge is declared by whoever ran the reading, and not verified. Recommendations are not read again.",
    outdated: (ids: string) => `Ruled again since, so not read: ${ids}`,
    differences: "Differences between the first draft and the second reading",
    changeColumns: ["Criterion", "Decision", "First draft", "After judgment", "Findings", "Reason"],
    moved: (out: number, added: number) => [out ? `${out} contested` : "", added ? `${added} added` : ""].filter(Boolean).join(", "),
    kept: { engine: "non-conformity proven by the engine, upheld", human: "human verdict, upheld" },
    toExamine: "To examine first",
    nc: (n: number, open: string[]) =>
      `${n} non-conforming criterion(ia)${open.length ? `; the non-conformity is established, but other tests are still open for ${open.map((x) => `\`${x}\``).join(", ")}` : ""}`,
    failed: "To run again",
    missing: "Missing evidence",
    open: (n: number) => `${n} test(s) to judge, evidence complete`,
    nTests: (n: number) => `${n} test(s)`,
    onPlaces: (n: number) => `${n} pages and states`,
    more: (n: number) => `and ${n} more reason(s), in the detail`,
    morePlaces: (n: number) => `and ${n} more page(s) or state(s) with tests still to judge, in the detail`,
    detail: "detail",
    nothing: "Nothing to report: every expected test was executed.",
    allRows: (file: string) => `The detail by page and state is in the annex; one row per test, page and state in [${file}](./${file}).`,
    annexIntro:
      "This record says what was done, not what the tool can do (sections E and I). The first table has one row per criterion; then, for each page and state, the tests in the same situation share a row. The status is the criterion's on that page: “NC (sibling test)” says that a neighbouring test failed it.",
    rows: ["Tests", "Execution", "Method", "Evidence", "Reason", "First verdict", "Second reading", "Criterion status"],
    methods: "Methods",
    evidenceIn: "Evidence collected",
    none: "none",
    status: { executed: "executed", partial: "partial", "not-executed": "not executed", error: "in error" } as Record<ExecutionStatus, string>,
    method: { engine: "engine", browser: "browser", ai: "AI", human: "auditor" } as Record<TestMethod, string>,
    by: { engine: "engine", scan: "browser", agent: "AI", human: "auditor" } as Record<DecidedBy, string>,
    verdict: { C: "C", NC: "NC", NA: "NA", manual: "to assess" } as Record<Status, string>,
    available: "collected",
    lacking: "missing",
    sibling: "sibling test",
    noSubject: "no subject",
    initial: "initial state",
    sources: "source code",
    sep: ": ",
    reason: {
      undiagnosed: "collection not checked by this audit",
      "not-judged": "nobody settled this test",
      "nc-open": "non-conformity established, the other elements are still to judge",
      "nc-unplaced": "the criterion fails, and nothing says whether this test or another one does",
      abstained: "examined, not settled",
    } as Partial<Record<CellReasonCode, string>>,
    onPage: (p: string) => `on ${p}`,
  },
} as const;

type Strings = (typeof L)[Lang];

/** The counts as ONE sentence, the same on the command line, in every document and on every page
 *  sheet. `check` reads it back (src/consistency.ts). */
export function testRecordLine(summary: Pick<TestRecordSummary, "cells" | "withoutSubject">, lang: Lang): string {
  return L[lang].line(summary.cells, summary.withoutSubject);
}

/** What became of the second reading, for the command line. Nothing when nobody read again. */
export function secondReadingLine(record: TestRecord, lang: Lang): string | undefined {
  const t = L[lang];
  return record.reading && `${t.second}${t.sep}${t.secondTally(record.summary.secondReading)}. ${readingLines(record.reading, t)[0]}`;
}

/** The export beside the report. */
export function testRecordFileName(standard: StandardId, date: string): string {
  return `test-record-${isCore(standard) ? "wcag" : standard}-${date}.json`;
}

/** One cell per line: a diff of two records then reads as the cells that moved. */
export function testRecordJson(record: TestRecord): string {
  const { cells, criteria, states, ...head } = record;
  const list = (name: string, rows: readonly unknown[]): string => `"${name}": [\n${rows.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ]`;
  const body = JSON.stringify(head, null, 2).replace(/\n}$/, "");
  return `${body},\n  ${list("criteria", criteria)},\n  ${list("states", states)},\n  ${list("cells", cells)}\n}\n`;
}

// ---- pieces -----------------------------------------------------------------------------------

const countCells = (c: ExecutionCounts): number[] => [c.executed, c.partial, c.notExecuted, c.error, c.total];

const placeOf = (s: { page?: string; state: string }, t: Strings): string =>
  s.state === SOURCES_STATE ? t.sources : s.state === INITIAL_STATE ? s.page! : `${s.page} [${s.state}]`;

const anchorOf = (s: { page?: string; state: string }): string => `tests-${s.page === undefined ? SOURCES_STATE : encodeURIComponent(s.page)}`;

/** As the grid's « decided by »: the auditor who validated it, and nobody while it is to assess. */
const signed = (v: CellVerdict & Pick<PublishedVerdict, "validated">, t: Strings): string => {
  const by = v.status === "manual" ? undefined : v.validated ? "human" : v.by;
  return `${t.verdict[v.status]}${by ? ` (${t.by[by]})` : ""}`;
};

function reasonText(r: CellReason, lang: Lang, artefacts: readonly string[] = r.artefact ? [r.artefact] : []): string {
  const t = L[lang];
  const what = [
    artefacts.map((x) => `\`${x}\``).join(", "),
    r.page ? t.onPage(r.state && r.state !== INITIAL_STATE ? `${r.page} [${r.state}]` : r.page) : "",
    r.detail ? `(${r.detail})` : "",
  ];
  return `${t.reason[r.code] ?? causeLabel(r.code as Parameters<typeof causeLabel>[0], lang)}${what.some(Boolean) ? t.sep + what.filter(Boolean).join(" ") : ""}`;
}

/** A cell's reasons, one clause per cause. « Nobody settled it » goes without saying beside the
 *  evidence that kept anybody from it. */
export function reasonsText(reasons: readonly CellReason[], lang: Lang): string {
  const said = reasons.length > 1 ? reasons.filter((r) => r.code !== "not-judged") : reasons;
  const by = new Map<string, CellReason[]>();
  for (const r of said) {
    const key = JSON.stringify([r.code, r.detail, r.page, r.state, r.artefact === undefined]);
    by.set(key, [...(by.get(key) ?? []), r]);
  }
  return [...by.values()]
    .map((same) =>
      reasonText(
        same[0]!,
        lang,
        same.map((r) => r.artefact).filter((x) => x !== undefined),
      ),
    )
    .join(" ; ");
}

/** The tests of one state that share everything but their number, in the standard's order. */
function grouped(cells: readonly TestCell[]): TestCell[][] {
  const groups = new Map<string, TestCell[]>();
  for (const c of cells) {
    // The reasons given for a verdict are a criterion's own: the annex gives them in D and E.
    const key = JSON.stringify([
      c.execution,
      c.methods,
      c.evidence.available,
      c.evidence.missing,
      c.reasons,
      c.firstVerdict,
      c.verdict.status,
      c.verdict.by,
      c.verdict.validated,
      c.secondReading.status,
      statusOf(c),
    ]);
    const same = groups.get(key);
    if (same) same.push(c);
    else groups.set(key, [c]);
  }
  return [...groups.values()];
}

/** What tells two non-conforming cells apart: how many occurrences fail this very test. */
const statusOf = (c: TestCell): number => (c.verdict.status === "NC" ? c.occurrences.length : 0);

function rowOf(group: readonly TestCell[], lang: Lang): string[] {
  const t = L[lang];
  const c = group[0]!;
  const ticked = (xs: readonly string[]): string => xs.map((x) => `\`${x}\``).join(", ");
  const evidence = [
    c.evidence.available.length ? `${t.available}${t.sep}${ticked(c.evidence.available)}` : "",
    c.evidence.missing.length ? `${t.lacking}${t.sep}${ticked(c.evidence.missing)}` : "",
  ].filter(Boolean);
  const nc = c.verdict.status === "NC" ? ` — ${c.occurrences.length ? c.occurrences.length : t.sibling}` : "";
  return [
    group.map((x) => `\`${x.test}\``).join(" "),
    t.status[c.execution],
    c.methods.map((m) => t.method[m]).join(", ") || "—",
    evidence.join(" ; ") || "—",
    reasonsText(c.reasons, lang) || (isWithoutSubject(c) ? t.noSubject : "—"),
    signed(c.firstVerdict, t),
    t.reading[c.secondReading.status],
    `${signed(c.verdict, t)}${nc}`,
  ];
}

/** One thing to look at: where, why, how many tests it holds back, and the file behind it. */
interface Lead {
  text: string;
  /** The states it concerns; the first one is where the link goes. */
  at: TestCell[];
}

const MAX_LEADS = 6;

/** The reasons that hold tests back, the widest first, each said once for all the places it hits. */
function leads(record: TestRecord, pick: (c: TestCell) => boolean, lang: Lang): { shown: Lead[]; more: number } {
  const t = L[lang];
  const by = new Map<string, { reason: CellReason; cells: TestCell[] }>();
  for (const c of record.cells) {
    if (!pick(c)) continue;
    for (const r of c.reasons) {
      if (r.code === "not-judged" || r.code === "nc-open" || r.code === "nc-unplaced" || r.code === "abstained" || r.code === "test-unaccounted") continue;
      // What only a rendered page has is one thing to do, however many files it would bring.
      const { artefact: _artefact, ...bare } = r;
      const reason: CellReason = r.code === "source-only" ? bare : r;
      const key = `${r.code}|${reason.artefact ?? ""}|${r.detail ?? ""}`;
      const found = by.get(key);
      if (!found) by.set(key, { reason, cells: [c] });
      else if (found.cells.at(-1) !== c) found.cells.push(c);
    }
  }
  const all = [...by.values()].sort((a, b) => b.cells.length - a.cells.length);
  const shown = all.slice(0, MAX_LEADS).map(({ reason, cells }): Lead => {
    const places = new Set(cells.map((c) => placeOf(c, t)));
    const { page: _page, state: _state, ...said } = reason;
    const file = places.size === 1 && reason.file ? ` — \`${reason.file}\`` : "";
    return { text: `${reasonText(said, lang)} — ${places.size === 1 ? [...places][0] : t.onPlaces(places.size)}, ${t.nTests(cells.length)}${file}`, at: cells };
  });
  return { shown, more: all.length - shown.length };
}

interface Lists {
  nc?: string;
  failed: ReturnType<typeof leads>;
  missing: ReturnType<typeof leads>;
  open: Lead[];
}

function toExamine(record: TestRecord, lang: Lang): Lists {
  const t = L[lang];
  const nc = record.criteria.filter((c) => c.verdict.status === "NC");
  const ready = new Map<string, TestCell[]>();
  for (const c of record.cells) if (c.execution !== "executed" && !c.evidence.missing.length) ready.set(anchorOf(c), [...(ready.get(anchorOf(c)) ?? []), c]);
  return {
    ...(nc.length
      ? {
          nc: t.nc(
            nc.length,
            nc.filter((c) => c.ncOpen).map((c) => c.id),
          ),
        }
      : {}),
    failed: leads(record, (c) => c.execution === "error", lang),
    missing: leads(record, (c) => c.execution !== "error" && c.evidence.missing.length > 0, lang),
    open: [...ready.values()].map((cells) => ({ text: `${placeOf(cells[0]!, t)} — ${t.open(cells.length)}`, at: cells })),
  };
}

const levelRows = (s: TestRecordSummary, t: Strings): (string | number)[][] => [
  [t.criteria, ...countCells(s.criteria)],
  [t.tests, ...countCells(s.tests)],
  [t.cells, ...countCells(s.cells)],
];

const stageItems = (s: TestRecordSummary, t: Strings): [string, string][] => [
  [t.first, t.tally(s.firstVerdicts)],
  [t.second, t.secondTally(s.secondReading)],
  [t.final, t.tally(s.verdicts)],
];

/** What the second reading covers and what it does not, one sentence each. */
const readingLines = (r: ReadingRecord, t: Strings): string[] => [
  r.status === "complete" ? t.completeReading : t.partialReading(r.criteria.notJudged),
  ...(r.scope || r.criteria.expected < r.criteria.standard ? [t.scopedReading(r.criteria.expected, r.criteria.standard, r.scope ?? {})] : []),
  ...(r.outdated.length ? [t.outdated(r.outdated.map((x) => `\`${x}\``).join(", "))] : []),
  t.readingNote,
];

/** Its differences: the first draft beside what the judgment left. A confirmation is not one. */
const changeRows = (r: ReadingRecord, t: Strings): string[][] =>
  r.changes.map((c) => [
    c.criterion,
    t.reading[c.outcome],
    signed(c.first, t),
    t.verdict[c.result],
    t.moved(c.contested, c.added) || "—",
    [c.kept ? t.kept[c.kept] : "", c.reason ?? ""].filter(Boolean).join(" — ") || "—",
  ]);

const denominator = (record: TestRecord, t: Strings): string =>
  t.denominator(
    record.summary.tests.total,
    record.states.length,
    record.states.some((s) => s.state === SOURCES_STATE),
  );

const criterionRows = (record: TestRecord, t: Strings): (string | number)[][] => {
  const name = isCore(record.standard) ? "WCAG" : loadPack(record.standard).name;
  return record.criteria.map((c) => [
    `${name} ${c.id}`,
    ...countCells(c.cells),
    c.methods.map((m) => t.method[m]).join(", ") || "—",
    signed(c.firstVerdict, t),
    t.reading[c.secondReading.status],
    signed(c.verdict, t),
  ]);
};
const criterionColumns = (t: Strings): string[] => [t.criterion, ...t.counts, t.methods, t.first, t.second, t.final];
const stateColumns = (t: Strings): string[] => [t.page, t.state, ...t.counts];
const stateCells = (s: StateRecord, t: Strings): (string | number)[] => [
  s.page ?? "—",
  s.state === INITIAL_STATE ? t.initial : s.state === SOURCES_STATE ? t.sources : s.state,
  ...countCells(s.cells),
];
const cellsIn = (record: TestRecord, s: StateRecord): TestCell[] => record.cells.filter((c) => c.page === s.page && c.state === s.state);

// ---- Markdown ---------------------------------------------------------------------------------

const row = (cells: readonly (string | number)[]): string => `| ${cells.map((c) => mdCell(mdText(String(c)))).join(" | ")} |`;
const table = (head: readonly string[], rows: readonly (string | number)[][]): string[] => [row(head), row(head.map(() => "---")), ...rows.map(row), ""];

/** The report's section: the counts, the three stages, and where to look. `annex` is the annex's
 *  file name, which the links to the rows go through. */
export function testRecordSection(record: TestRecord, lang: Lang, annex: string): string[] {
  const t = L[lang];
  const s = record.summary;
  const lists = toExamine(record, lang);
  const out = [
    '<a id="tests-executed"></a>',
    `## 🔎 ${t.title}`,
    "",
    testRecordLine(s, lang),
    "",
    ...table([t.level, ...t.counts], levelRows(s, t)),
    `> ${denominator(record, t)} ${t.note}`,
    "",
    ...stageItems(s, t).map(([label, value]) => `- **${label}**${t.sep}${value}`),
    "",
    ...(record.reading
      ? [
          `> ${readingLines(record.reading, t).map(mdText).join(" ")}`,
          "",
          ...(record.reading.changes.length ? [`${t.differences}${t.sep}${record.reading.changes.length} — [${t.detail}](./${annex}#second-reading)`, ""] : []),
        ]
      : []),
    `### ${t.toExamine}`,
    "",
  ];
  const link = (lead: Lead): string => `${mdText(lead.text)} — [${t.detail}](./${annex}#${anchorOf(lead.at[0]!)})`;
  const items = [
    ...(lists.nc ? [`- ${lists.nc} — [${t.detail}](#non-conformities)`] : []),
    ...([[t.failed, lists.failed] as const, [t.missing, lists.missing] as const] as const).flatMap(([label, { shown, more }]) => [
      ...shown.map((l) => `- ${label}${t.sep}${link(l)}`),
      ...(more ? [`- ${label}${t.sep}${t.more(more)}`] : []),
    ]),
    ...lists.open.slice(0, MAX_LEADS).map((l) => `- ${link(l)}`),
    ...(lists.open.length > MAX_LEADS ? [`- ${t.morePlaces(lists.open.length - MAX_LEADS)}`] : []),
  ];
  out.push(...(items.length ? items : [t.nothing]), "", t.allRows(testRecordFileName(record.standard, record.date)), "");
  return out;
}

/** The rows of one page and state, folded: their counts, the files behind them, then the tests. */
function stateRows(record: TestRecord, s: StateRecord, lang: Lang, outDir?: string, anchor = false): string[] {
  const t = L[lang];
  const cells = cellsIn(record, s);
  const files = [...new Set(cells.flatMap((c) => c.evidence.files))];
  const named = files.map((f) => {
    const name = f.slice(f.lastIndexOf("/") + 1);
    return outDir === undefined ? `\`${f}\`` : `[\`${name}\`](<${relative(outDir, f).split("\\").join("/")}>)`;
  });
  return [
    // A page's sheet repeats its states' rows: only the annex is linked to.
    ...(anchor ? [`<a id="${anchorOf(s)}"></a>`] : []),
    "<details>",
    `<summary>${placeOf(s, t)} — ${cells.length ? testRecordLine({ cells: s.cells, withoutSubject: cells.filter(isWithoutSubject).length }, lang) : ""}</summary>`,
    "",
    ...(s.dir ? [`${t.evidenceIn}${t.sep}${named.join(" · ") || t.none}`, ""] : []),
    ...table(
      t.rows,
      grouped(cells).map((g) => rowOf(g, lang)),
    ),
    "</details>",
    "",
  ];
}

/** Annex L: the criteria, the pages and states, then every test of every state. */
export function testRecordAnnex(record: TestRecord, lang: Lang, outDir?: string): string[] {
  const t = L[lang];
  return [
    `## ${t.annexTitle}`,
    "",
    testRecordLine(record.summary, lang),
    "",
    `> ${t.annexIntro}`,
    "",
    ...table(criterionColumns(t), criterionRows(record, t)),
    ...(record.reading?.changes.length
      ? ['<a id="second-reading"></a>', `### ${t.differences}`, "", ...table(t.changeColumns, changeRows(record.reading, t))]
      : []),
    ...table(
      stateColumns(t),
      record.states.map((s) => stateCells(s, t)),
    ),
    ...record.states.flatMap((s) => stateRows(record, s, lang, outDir, true)),
  ];
}

/** A page sheet's section, `h` being the sheet's own heading marks. */
export function testRecordSheet(record: TestRecord, lang: Lang, h: string): string[] {
  const t = L[lang];
  return [
    `${h}# ${t.title}`,
    "",
    testRecordLine(record.summary, lang),
    "",
    `> ${t.note}`,
    "",
    ...table(
      stateColumns(t),
      record.states.map((s) => stateCells(s, t)),
    ),
    ...record.states.flatMap((s) => stateRows(record, s, lang)),
  ];
}

// ---- HTML -------------------------------------------------------------------------------------

const plain = (text: string): string => text.replaceAll("`", "");
const runs = (text: string): Run[] =>
  text.split(/`([^`]+)`/).flatMap((part, i) => (part === "" ? [] : [i % 2 === 1 ? { text: part, mono: true } : { text: part }]));
const htmlRow = (cells: readonly (string | number)[]): Cell[] =>
  cells.map((c, i) => ({ text: plain(String(c)), ...(i === 0 ? { header: true } : {}), ...(typeof c === "number" ? { align: "end" as const } : {}) }));
const htmlTable = (caption: string, head: readonly string[], rows: readonly (string | number)[][]): Block => ({
  kind: "table",
  caption,
  columns: head.map((text, i): Column => ({ text, ...(typeof rows[0]?.[i] === "number" ? { align: "end" } : {}) })),
  rows: rows.map(htmlRow),
});

const stateBlocks = (record: TestRecord, lang: Lang): Block[] => {
  const t = L[lang];
  return record.states.flatMap((s): Block[] => [
    { kind: "heading", level: 3, text: `${t.title} — ${placeOf(s, t)}`, id: anchorOf(s) },
    {
      kind: "details",
      summary: t.detail,
      blocks: [
        htmlTable(
          `${t.title} — ${placeOf(s, t)}`,
          t.rows,
          grouped(cellsIn(record, s)).map((g) => rowOf(g, lang)),
        ),
      ],
    },
  ]);
};

/** The HTML report's section. `rows` adds the criteria and every state, with links to them: the
 *  composite carries it all, the dashboard the summary only. */
export function testRecordBlocks(record: TestRecord, lang: Lang, rows: boolean): Block[] {
  const t = L[lang];
  const s = record.summary;
  const lists = toExamine(record, lang);
  const item = (label: string, lead: Lead): Run[] => [
    ...runs(label ? `${label}${t.sep}${lead.text}` : lead.text),
    ...(rows ? [{ text: " — " }, { text: t.detail, href: `#${anchorOf(lead.at[0]!)}` }] : []),
  ];
  const items: Run[][] = [
    ...(lists.nc ? [[...runs(lists.nc), ...(rows ? [{ text: " — " }, { text: t.detail, href: "#nc" }] : [])]] : []),
    ...lists.failed.shown.map((l) => item(t.failed, l)),
    ...(lists.failed.more ? [runs(`${t.failed}${t.sep}${t.more(lists.failed.more)}`)] : []),
    ...lists.missing.shown.map((l) => item(t.missing, l)),
    ...(lists.missing.more ? [runs(`${t.missing}${t.sep}${t.more(lists.missing.more)}`)] : []),
    ...lists.open.slice(0, MAX_LEADS).map((l) => item("", l)),
    ...(lists.open.length > MAX_LEADS ? [runs(t.morePlaces(lists.open.length - MAX_LEADS))] : []),
  ];
  return [
    { kind: "heading", level: 2, text: t.title, id: "tests-executed" },
    { kind: "para", runs: [{ text: testRecordLine(s, lang) }] },
    htmlTable(t.title, [t.level, ...t.counts], levelRows(s, t)),
    { kind: "note", tone: "info", runs: runs(`${denominator(record, t)} ${t.note}`) },
    { kind: "heading", level: 3, text: t.stages },
    { kind: "list", items: stageItems(s, t).map(([label, value]) => [{ text: `${label}${t.sep}`, strong: true }, { text: value }]) },
    ...(record.reading
      ? [{ kind: "note", tone: record.reading.status === "complete" ? "info" : "warn", runs: runs(readingLines(record.reading, t).join(" ")) } as Block]
      : []),
    ...(rows && record.reading?.changes.length
      ? [{ kind: "details", summary: t.differences, blocks: [htmlTable(t.differences, t.changeColumns, changeRows(record.reading, t))] } as Block]
      : []),
    { kind: "heading", level: 3, text: t.toExamine },
    items.length ? { kind: "list", items } : { kind: "para", runs: [{ text: t.nothing }] },
    ...(rows
      ? [
          htmlTable(
            `${t.title} — ${t.cells.toLowerCase()}`,
            stateColumns(t),
            record.states.map((x) => stateCells(x, t)),
          ),
          {
            kind: "details",
            summary: `${t.title} — ${t.criteria.toLowerCase()}`,
            blocks: [htmlTable(`${t.title} — ${t.criteria.toLowerCase()}`, criterionColumns(t), criterionRows(record, t))],
          } as Block,
          ...stateBlocks(record, lang),
        ]
      : []),
  ];
}

/** A page sheet's section in HTML. */
export function testRecordSheetBlocks(record: TestRecord, lang: Lang): Block[] {
  const t = L[lang];
  return [
    { kind: "heading", level: 2, text: t.title, id: "tests-executed" },
    { kind: "para", runs: [{ text: testRecordLine(record.summary, lang) }] },
    { kind: "note", tone: "info", runs: runs(t.note) },
    htmlTable(
      `${t.title} — ${t.cells.toLowerCase()}`,
      stateColumns(t),
      record.states.map((s) => stateCells(s, t)),
    ),
    ...stateBlocks(record, lang),
  ];
}

/** `12/258`: a page's tests, for a table of pages. */
export const testRecordCell = (record: TestRecord): string => `${record.summary.cells.executed}/${record.summary.cells.total}`;
export const testRecordTitle = (lang: Lang): string => L[lang].title;
