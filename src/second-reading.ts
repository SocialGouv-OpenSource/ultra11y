// THE SECOND READING (#278): the first draft is written once, then a distinct session judges ALL of
// it on the same evidence. Nothing is collected again.
//
// `adjudicate` produces a draft and the report's trial (src/verify.ts) attacks what it claims. What
// neither looked at was the rest: the engine's own conformities, the « not applicable », the open
// criteria, and the failure nobody reported. Here every criterion of the scope is an entry, whoever
// ruled it and whatever was ruled.
//
//   `buildSecondReading`   the manifest: the draft frozen, one entry per criterion, one id per cell
//                          (test × page and state, the ids of src/test-record.ts) and per finding,
//                          and a hash over all of it, the evidence's identity included;
//   `applySecondReading`   the judge's decisions, checked against a manifest rebuilt from the same
//                          draft, then applied.
//
// THE JUDGE GRANTS NOTHING THE EVIDENCE DOES NOT. A revision goes through the very fold an
// adjudication does (`applyAdjudication`), a withdrawal through the trial's (`pruneRefuted`), and a
// confirmed conformity is held to the gate again (`withholdUnsupported`). Two models agreeing is not
// a measure. The other way round, a non-conformity the engine proved and a verdict a named human
// ruled both stand: the disagreement is recorded beside them.
//
// NOTHING IS ERASED. Each entry keeps the draft it read; the records keep their `earlier` verdicts.
// An entry whose answer is missing or cannot be taken is « not judged » and named, the reading is
// partial, and a conformity only a model had claimed goes back to « to assess », as any conformity
// that stood no trial does (src/refute.ts).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AdjudicationFile,
  type AdjudicationItem,
  type AdjudicationScope,
  type AgentFinding,
  type Evidence,
  adjudicationLimits,
  applyAdjudication,
  citableFile,
  earlierOf,
  evidenceFallback,
  formatAdjudication,
  formatAdjudicationContract,
  hydrateAdjudication,
  normalizeVerdict,
  readAdjudicationScope,
  readCitation,
  verdictOf,
  recomputeTallies,
  scopedAdjudicationWorklist,
  scopedPageFilter,
  withEvidenceGaps,
} from "./adjudicate.js";
import { findingId } from "./baseline.js";
import { readCorrection } from "./correction.js";
import { groundFinding } from "./grounding.js";
import { type VerdictLedger, entriesFrom, evidenceFingerprint, identityFile, mergeLedger, pruneLedger } from "./ledger.js";
import { humanlyDecided, judgedFindingId, namedIn, reviewFindingId } from "./human-overlay.js";
import { pagesOf, shownStatus } from "./pages.js";
import { type PruneResult, pruneRefuted, reconciled, withholdUnsupported } from "./refute.js";
import { PAGES_DIR } from "./snapshot.js";
import { type StandardId, finalVerdicts, isCore } from "./standards/index.js";
import { SOURCES_STATE, type TestCell, type TestRecord, namingCell, placeIdOf, refsOf, testRecord } from "./test-record.js";
import type { AuditResult, Correction, Finding, JudgeDecision, Lang, SecondReading, SecondReadingEntry, Severity, Status } from "./types.js";
import { VERSION } from "./types.js";
import { testsOf } from "./verdict-support.js";
import { type VerifyItem, clearingClaims } from "./verify.js";
import { automatability } from "./wcag.js";

export const SECOND_READING_FILE = "JUDGE.todo.json";
export const SECOND_READING_CONTRACT = "JUDGE.contract.md";
/** The draft the reading is about, frozen beside it: a resumed reading starts from it again. */
export const FIRST_DRAFT_FILE = "audit-first-draft.json";
export const SECOND_READING_BRIEFS = "judge";

/** Where a test is read: a page in one of its states, or the sources. */
export interface ReadingPlace {
  /** The part of a cell id after `@`. */
  id: string;
  page?: string;
  state: string;
  parent?: string;
  collection?: string;
  /** The identity of the capture, as the collection recorded it. */
  evidence?: string;
}

export interface ReadingEntry {
  /** `rgaa:11.1`. Its cells are `<standard>:<test>@<place>`, for each of its tests and every place. */
  id: string;
  criterion: string;
  title?: string;
  tests: string[];
  proposal: SecondReadingEntry["first"];
  evidence: { fingerprint: string; count: number };
  /** The judge's. */
  decisions: RawDecision[];
}

/** A decision as the judge writes it. Read from untrusted JSON. */
export interface RawDecision {
  cells?: string[];
  findings?: string[];
  decision: string;
  reason: string;
  evidence?: (Evidence | string)[];
  /** With `revised` on cells: the new verdict, in the shape of an adjudication. */
  revision?: Partial<Omit<AdjudicationItem, "criteriaId" | "evidence">>;
  /** With `revised` on findings: the test it really fails, or its right severity, wording or correction.
   *  Without any of them the finding is withdrawn. */
  normativeRef?: string;
  severity?: Severity;
  message?: string;
  /** What to change instead (#269), whole; `null` when the one proposed is wrong and none is sure. */
  correction?: Correction | null;
}

export interface SecondReadingFile {
  tool: "ultra11y";
  kind: "second-reading";
  schemaVersion: 1;
  standard: StandardId;
  auditDate: string;
  /** Over everything below but the decisions and `judge`. */
  manifest: string;
  scope?: AdjudicationScope;
  judge?: Record<string, unknown>;
  places: ReadingPlace[];
  entries: ReadingEntry[];
}

export const isSecondReadingFile = (v: unknown): v is SecondReadingFile =>
  !!v && typeof v === "object" && (v as { kind?: unknown }).kind === "second-reading" && Array.isArray((v as { entries?: unknown }).entries);

/** A finding's id here: the one it has everywhere, free of this machine's paths for a source too. */
export const readingFindingId = (f: Finding, root = "."): string => reviewFindingId({ ...f, file: identityFile(f.file, root) });

const isEngines = (ruleId: string): boolean => !ruleId.startsWith("agent:");

/** The draft's core criteria, open again: a pack's are offered by id, the core's by what is residual. */
function reopened(audit: AuditResult, standard: StandardId, ids: readonly string[]): AuditResult {
  if (!isCore(standard)) return audit;
  const open = new Set(ids);
  const known = new Set(audit.residualRisks.map((r) => r.criteriaId));
  return {
    ...audit,
    criteria: audit.criteria.map((c) => (open.has(c.id) ? { ...c, status: "manual" as const } : c)),
    residualRisks: [
      ...audit.residualRisks,
      ...ids.filter((id) => !known.has(id)).map((id) => ({ criteriaId: id, reason: "", automatability: automatability(id) ?? ("judgment" as const) })),
    ],
  };
}

function withoutFindings(audit: AuditResult, standard: StandardId, gone: (f: Finding) => boolean): AuditResult {
  const left = <T extends { findings: Finding[] }>(c: T): T => (c.findings.some(gone) ? { ...c, findings: c.findings.filter((f) => !gone(f)) } : c);
  if (isCore(standard)) return { ...audit, criteria: audit.criteria.map(left) };
  const pa = audit.packAdjudication;
  return pa?.standard === standard ? { ...audit, packAdjudication: { ...pa, criteria: pa.criteria.map(left) } } : audit;
}

/** What the draft states on one criterion. */
function proposalOf(
  audit: AuditResult,
  record: TestRecord,
  cells: readonly TestCell[],
  criterion: string,
  occurrences: readonly Finding[],
  places: ReadonlySet<string>,
  root: string,
): ReadingEntry["proposal"] {
  const row = record.criteria.find((c) => c.id === criterion)!;
  const ruling = isCore(record.standard)
    ? audit.criteria.find((c) => c.id === criterion)
    : audit.packAdjudication?.standard === record.standard
      ? audit.packAdjudication.criteria.find((c) => c.id === criterion)
      : undefined;
  const published = { status: row.verdict.status, ...(row.verdict.by ? { by: row.verdict.by } : {}) };
  const same = (a: { status: Status; by?: string }, b: { status: Status; by?: string }): boolean => a.status === b.status && a.by === b.by;
  const at: NonNullable<ReadingEntry["proposal"]["places"]> = {};
  const proposed: NonNullable<ReadingEntry["proposal"]["places"]> = {};
  for (const c of cells) {
    const place = placeIdOf(c.id);
    if (!places.has(place)) continue;
    const here = { status: c.verdict.status, ...(c.verdict.by ? { by: c.verdict.by } : {}) };
    if (!same(here, published)) at[place] = here;
    if (!same(c.firstVerdict, here)) proposed[place] = c.firstVerdict;
  }
  const reason = (ruling as { reason?: string } | undefined)?.reason;
  return {
    ...published,
    ...(same(row.firstVerdict, published) ? {} : { proposed: row.firstVerdict }),
    ...(row.verdict.justification ? { justification: row.verdict.justification } : {}),
    ...(reason ? { reason } : {}),
    ...(ruling?.citations?.length ? { citations: ruling.citations.map((c) => ({ ...c, file: identityFile(c.file, root) })) } : {}),
    ...(Object.keys(at).length ? { places: at } : {}),
    ...(Object.keys(proposed).length ? { placesProposed: proposed } : {}),
    findings: occurrences.map((f) => ({
      id: readingFindingId(f, root),
      ruleId: f.ruleId,
      file: identityFile(f.file, root),
      line: f.line,
      selector: f.selectorHint,
      message: f.message,
      severity: f.severity,
      ...(f.normativeRef ? { normativeRef: f.normativeRef } : {}),
      ...(f.correction ? { correction: f.correction } : {}),
    })),
  };
}

export interface BuiltReading {
  file: SecondReadingFile;
  /** The harvest behind each entry, for the briefs. */
  items: AdjudicationItem[];
  /** The draft's occurrences, by the id the manifest gives them. */
  findings: Map<string, { criterion: string; finding: Finding }>;
  /** How many more each criterion has where a limited reading does not look. */
  outside: Map<string, number>;
}

/** The manifest of a draft: a pure function of the audit, its captures and the scope. */
export function buildSecondReading(audit: AuditResult, opts: { standard: StandardId; cwd?: string; scope?: AdjudicationScope }): BuiltReading {
  const { standard, scope } = opts;
  const root = opts.cwd ?? ".";
  const record = testRecord(audit, standard);
  const all = record.criteria.map((c) => c.id);
  const listed = scopedAdjudicationWorklist(reopened(audit, standard, all), { ...scope, standard, ...(opts.cwd ? { cwd: opts.cwd } : {}), reopen: all }).items;
  const items = withEvidenceGaps(listed, audit, { standard, ...(opts.cwd ? { cwd: opts.cwd } : {}), ...(scope ? { scope } : {}) });
  const byId = new Map(items.map((it) => [it.criteriaId, it]));

  const inScope = scopedPageFilter(scope);
  const states = new Map(record.states.map((s) => [`${s.page ?? ""}\0${s.state}`, s]));
  const cellsOf = new Map<string, TestCell[]>(all.map((id) => [id, []]));
  for (const c of record.cells) cellsOf.get(c.criterion)!.push(c);
  const cellPlaces = new Map(record.cells.map((c) => [placeIdOf(c.id), c]));
  const places = [...cellPlaces].flatMap(([id, c]): ReadingPlace[] => {
    if (inScope && c.page !== undefined && !inScope(c.page)) return [];
    const s = states.get(`${c.page ?? ""}\0${c.state}`);
    return [
      {
        id,
        ...(c.page !== undefined ? { page: c.page } : {}),
        state: c.state,
        ...(s?.parent ? { parent: s.parent } : {}),
        ...(s?.collection ? { collection: s.collection } : {}),
        ...(s?.evidence ? { evidence: s.evidence } : {}),
      },
    ];
  });
  const placeIds = new Set(places.map((p) => p.id));

  const findings: BuiltReading["findings"] = new Map();
  const outside: BuiltReading["outside"] = new Map();
  const changed = new Set(scope?.diff?.changed.map((f) => identityFile(f, root)));
  const pageOf = (f: Finding): string | undefined => f.page ?? captureOf(f.file);
  // A scoped reading answers for what its scope holds: the pages it names, the files that changed.
  const mine = (f: Finding): boolean => {
    const page = pageOf(f);
    return !inScope || (page !== undefined && inScope(page)) || changed.has(identityFile(f.file, root));
  };
  const entries = finalVerdicts(audit, standard).flatMap((v): ReadingEntry[] => {
    const item = byId.get(v.id);
    const occurrences = [...new Map(v.occurrences.filter(mine).map((f) => [readingFindingId(f, root), f])).values()];
    // Under a diff, a criterion the change says nothing of is not part of what was asked.
    if (!item || (scope?.diff && !item.evidence.length && !occurrences.length)) return [];
    const elsewhere = v.occurrences.filter((f) => !mine(f)).length;
    if (elsewhere) outside.set(v.id, elsewhere);
    for (const f of occurrences) findings.set(readingFindingId(f, root), { criterion: v.id, finding: f });
    return [
      {
        id: `${standard}:${v.id}`,
        criterion: v.id,
        ...(item.title ? { title: item.title } : {}),
        tests: testsOf(standard, v.id),
        proposal: proposalOf(audit, record, cellsOf.get(v.id) ?? [], v.id, occurrences, placeIds, root),
        evidence: { fingerprint: evidenceFingerprint(item.evidence, root), count: item.evidence.length },
        decisions: [],
      },
    ];
  });
  const limited = scope && Object.keys(scope).length ? { scope } : {};
  const manifest = `sha256:${createHash("sha256")
    .update(JSON.stringify({ v: 1, version: VERSION, standard, ...limited, places, entries }))
    .digest("hex")}`;
  const file: SecondReadingFile = {
    tool: "ultra11y",
    kind: "second-reading",
    schemaVersion: 1,
    standard,
    auditDate: audit.date,
    manifest,
    ...limited,
    judge: { session: "", model: "", parameters: {} },
    places,
    entries,
  };
  const offered = new Set(entries.map((e) => e.criterion));
  return { file, items: items.filter((it) => offered.has(it.criteriaId)), findings, outside };
}

/** The page a capture's file belongs to, whichever of its files it is. */
const captureOf = (file: string): string | undefined => new RegExp(`(?:^|/)${PAGES_DIR.replace(".", "\\.")}/([^/]+)/`).exec(file.replace(/\\/g, "/"))?.[1];

// ---- what the judge is handed -------------------------------------------------------------------

const T = {
  fr: {
    title: (id: string) => `# Seconde lecture : ${id}`,
    draft: "## Ce que le premier jet affirme",
    status: "Statut",
    by: "décidé par",
    nobody: "personne",
    proposed: "Proposé avant refus",
    elsewhere: "Statuts propres à une page ou un état",
    why: "Justification du premier jet",
    cites: "Preuves citées par le premier jet",
    findings: "Constats à juger un par un",
    fix: "Correction proposée (action / résultat attendu / vérification)",
    cells: "Cellules",
    evidence: "## Le critère, ses tests et les preuves collectées",
    contract: [
      "# Contrat de la seconde lecture",
      "",
      "Vous jugez le premier jet, sans l'avoir écrit. Chaque entrée de `JUDGE.todo.json` est un critère : remplissez ses `decisions`. Rien n'est collecté à nouveau : tout est dans les captures et les sources déjà auditées.",
      "",
      "Lisez les tests officiels de la fiche et ouvrez les preuves. Ne jugez pas sur la seule justification du premier jet.",
      "",
      "- **C ou NA proposé** : cherchez activement un contre-exemple, sur chaque page et chaque état.",
      "- **NC proposée** : le constat existe-t-il, est-il classé sous le bon test, en manque-t-il des occurrences, la correction est-elle juste ?",
      "- **À évaluer** : les preuves permettent-elles de conclure ? Sinon, dites ce qui manque.",
      "- Un défaut que personne n'a relevé est une révision comme une autre.",
      "",
      "Une décision : `{ cells, findings, decision, reason, evidence, revision? }`.",
      "",
      "- `cells` : les cellules qu'elle couvre, `<référentiel>:<test>@<lieu>`. `*` vaut pour tous les lieux, et `rgaa:11.1.*@*` pour tous les tests du critère. `findings` : des identifiants, en toutes lettres. Chaque cellule et chaque constat reçoit une décision et une seule ; une même décision peut en couvrir plusieurs.",
      "- `decision` : `confirmed`, `revised` ou `undecided`. `reason` est toujours requis.",
      "- `evidence` : `[{ file, line, selector, snippet }]`, ouvertes par vous, sur les pages des cellules nommées. Requise, sauf pour `undecided` et pour confirmer « à évaluer ».",
      "- `revised` sur des cellules : `revision` est le nouveau verdict du critère, au format décrit plus bas. Ses `findings` s'ajoutent aux constats conservés. Une C ou une NA couvre toutes les cellules, et suppose que tous les constats du premier jet soient retirés ; `manual` suppose qu'aucun ne soit `confirmed`.",
      "- `revised` sur des constats : `normativeRef` les reclasse sous le test réellement en échec, d'un autre critère au besoin ; `severity`, `message` ou `correction` les corrigent (`correction: null` quand celle du premier jet est fausse et qu'aucune n'est sûre) ; sans aucun des quatre, ils sont retirés.",
      "",
      "Un accord n'est pas une preuve. La porte refuse toute C ou NA que la collecte n'étaye pas, même confirmée. Une non-conformité établie par le moteur et un verdict humain restent en place : contestez-les, le désaccord est consigné. Dans le doute, `undecided`.",
      "",
      "## Les lieux",
      "",
    ],
    revision: "\n---\n\nLe format d'une `revision` :\n",
  },
  en: {
    title: (id: string) => `# Second reading: ${id}`,
    draft: "## What the first draft states",
    status: "Status",
    by: "decided by",
    nobody: "nobody",
    proposed: "Proposed before a refusal",
    elsewhere: "Statuses of one page or state",
    why: "The draft's justification",
    cites: "Evidence the draft cites",
    findings: "Findings to judge one by one",
    fix: "Proposed correction (action / expected result / check)",
    cells: "Cells",
    evidence: "## The criterion, its tests and the evidence collected",
    contract: [
      "# Contract of the second reading",
      "",
      "You judge the first draft; you did not write it. Each entry of `JUDGE.todo.json` is a criterion: fill in its `decisions`. Nothing is collected again: everything is in the captures and sources already audited.",
      "",
      "Read the official tests in the brief and open the evidence. Do not judge on the draft's justification alone.",
      "",
      "- **C or NA proposed**: actively look for a counter-example, on every page and every state.",
      "- **NC proposed**: does the finding exist, is it filed under the right test, are occurrences missing, is the fix right?",
      "- **To assess**: does the evidence allow a conclusion? If not, say what is missing.",
      "- A defect nobody reported is a revision like any other.",
      "",
      "One decision: `{ cells, findings, decision, reason, evidence, revision? }`.",
      "",
      "- `cells`: the cells it covers, `<standard>:<test>@<place>`. `*` stands for every place, and `rgaa:11.1.*@*` for every test of the criterion. `findings`: ids, spelled out. Each cell and each finding gets one decision and one only; one decision may cover several.",
      "- `decision`: `confirmed`, `revised` or `undecided`. `reason` is always required.",
      "- `evidence`: `[{ file, line, selector, snippet }]`, opened by you, on the pages of the cells named. Required, except for `undecided` and to confirm “to assess”.",
      "- `revised` on cells: `revision` is the criterion's new verdict, in the shape described below. Its `findings` are added to those kept. A C or an NA covers every cell, and needs every finding of the draft withdrawn; `manual` needs none of them `confirmed`.",
      "- `revised` on findings: `normativeRef` files them again under the test that really fails, another criterion's if need be; `severity`, `message` or `correction` correct them (`correction: null` when the draft's is wrong and none is sure); with none of the four, they are withdrawn.",
      "",
      "An agreement is not evidence. The gate refuses any C or NA the collection does not support, confirmed or not. A non-conformity the engine proved and a human's verdict stay in place: contest them, the disagreement is recorded. When in doubt, `undecided`.",
      "",
      "## The places",
      "",
    ],
    revision: "\n---\n\nThe shape of a `revision`:\n",
  },
} as const;

const SEP: Record<Lang, string> = { fr: " : ", en: ": " };

/** One entry's brief: what is proposed, then the criterion and its evidence as an adjudicator reads them. */
export function formatReadingEntry(
  e: ReadingEntry,
  item: AdjudicationItem,
  standard: StandardId,
  lang: Lang,
  cwd?: string,
  /** For another reader than the judge: a title of its own, and where its contract is. */
  as: { title?: string; contract?: string } = {},
): string {
  const t = T[lang];
  const sep = SEP[lang];
  const p = e.proposal;
  const said = (v: { status: Status; by?: string }): string => `\`${v.status}\`${v.by ? ` (${t.by} ${v.by})` : ""}`;
  const places = (m: ReadingEntry["proposal"]["places"]): string =>
    Object.entries(m ?? {})
      .map(([at, v]) => `\`@${at}\` ${said(v)}`)
      .join(", ");
  const out = [
    as.title ?? t.title(e.id),
    "",
    t.draft,
    "",
    `- ${t.status}${sep}${p.by ? said(p) : `\`${p.status}\` (${t.by} ${t.nobody})`}`,
    ...(p.proposed ? [`- ${t.proposed}${sep}${said(p.proposed)}`] : []),
    ...(p.places ? [`- ${t.elsewhere}${sep}${places(p.places)}`] : []),
    ...(p.justification ? [`- ${t.why}${sep}${p.justification.replace(/\s+/g, " ")}`] : []),
    ...(p.citations?.length
      ? [`- ${t.cites}${sep}${p.citations.map((c) => `\`${c.file}:${c.line}\`${c.tests?.length ? ` (${c.tests.join(", ")})` : ""}`).join(", ")}`]
      : []),
    `- ${t.cells}${sep}${e.tests.map((x) => `\`${standard}:${x}@*\``).join(", ")}`,
    "",
    ...(p.findings.length
      ? [
          `${t.findings}${sep}`,
          "",
          ...p.findings.map(
            (f) =>
              `- \`${f.id}\` ${f.normativeRef ? `(${f.normativeRef}) ` : ""}\`${f.file}:${f.line}\` (\`${f.selector}\`) [${f.severity}, \`${f.ruleId}\`] — ${f.message.replace(/\s+/g, " ")}${f.correction ? `\n  - ${t.fix}${sep}${[f.correction.action, f.correction.expected, f.correction.check].join(" / ").replace(/\s+/g, " ")}` : ""}`,
          ),
          "",
        ]
      : []),
    t.evidence,
    "",
    formatAdjudication([item], lang, standard, { preamble: false, sharedContract: as.contract ?? SECOND_READING_CONTRACT, ...(cwd ? { cwd } : {}) }),
  ];
  return out.join("\n");
}

export interface WrittenReading {
  todoPath: string;
  contractPath: string;
  briefsDir: string;
  /** Entries still without an answer: the others were carried from the same manifest. */
  pending: number;
}

/** Is there an answer on this entry? Whether it can be taken is `applySecondReading`'s business. */
export const isAnswered = (e: Pick<ReadingEntry, "decisions">): boolean => Array.isArray(e.decisions) && e.decisions.length > 0;

export function writeSecondReading(built: BuiltReading, audit: AuditResult, outDir: string, lang: Lang, cwd?: string): WrittenReading {
  const { file } = built;
  const todoPath = join(outDir, SECOND_READING_FILE);
  const contractPath = join(outDir, SECOND_READING_CONTRACT);
  const briefsDir = join(outDir, SECOND_READING_BRIEFS);
  mkdirSync(briefsDir, { recursive: true });
  // An interrupted reading goes on where it stopped, and only on the very same draft and evidence.
  let before: SecondReadingFile | undefined;
  if (existsSync(todoPath)) {
    try {
      const old = JSON.parse(readFileSync(todoPath, "utf8")) as unknown;
      if (isSecondReadingFile(old) && old.manifest === file.manifest) before = old;
    } catch {
      // Unreadable: it carries nothing.
    }
  }
  const answers = new Map((before?.entries ?? []).filter(isAnswered).map((e) => [e.id, e.decisions]));
  const entries = file.entries.map((e) => ({ ...e, decisions: answers.get(e.id) ?? [] }));
  writeFileSync(todoPath, `${JSON.stringify({ ...file, ...(before?.judge ? { judge: before.judge } : {}), entries }, null, 2)}\n`);
  const t = T[lang];
  const inScope = scopedPageFilter(file.scope);
  const pages = pagesOf(audit)
    .filter((p) => !inScope || inScope(p.id))
    .map(({ id, name, url }) => ({ id, name, url }));
  writeFileSync(
    contractPath,
    [
      ...t.contract,
      ...file.places.map((p) => `- \`@${p.id}\`${p.page ? ` — \`${PAGES_DIR}/${p.page}/\`` : ""}${p.collection ? ` — ${p.collection}` : ""}`),
      t.revision,
      formatAdjudicationContract(built.items, lang, file.standard, pages.length ? { pages } : {}),
    ].join("\n"),
  );
  const items = new Map(built.items.map((it) => [it.criteriaId, it]));
  for (const e of entries) writeFileSync(join(briefsDir, `${e.criterion}.md`), formatReadingEntry(e, items.get(e.criterion)!, file.standard, lang, cwd));
  return { todoPath, contractPath, briefsDir, pending: entries.filter((e) => !isAnswered(e)).length };
}

// ---- what the judge answered ---------------------------------------------------------------------

const texts = (v: unknown): string[] | undefined =>
  v === undefined || v === null ? [] : Array.isArray(v) && v.every((x) => typeof x === "string") ? v.map((x) => x.trim()) : undefined;

interface Answer {
  decisions: (JudgeDecision & { revision?: RawDecision["revision"]; severity?: Severity; message?: string; correction?: Correction | null })[];
  issues: string[];
}

/** Check one entry's answer against the manifest. With an issue, nothing of it is applied. */
function readAnswer(
  entry: ReadingEntry,
  raw: unknown,
  built: BuiltReading,
  opts: { cwd?: string; citable: (file: string) => boolean; human: ReadonlySet<string>; byTest: ReadonlyMap<string, ReadingEntry>; harvest: Evidence[] },
): Answer {
  const issues: string[] = [];
  const out: Answer["decisions"] = [];
  const { standard, places } = built.file;
  const cells = entry.tests.flatMap((test) => places.map((p) => ({ id: `${standard}:${test}@${p.id}`, page: p.page })));
  const ownRefs = new Set(cells.flatMap((c) => refsOf(c.id)));
  const ownFindings = new Set(entry.proposal.findings.map((f) => f.id));
  const taken = new Map<string, number>();
  const all = Array.isArray(raw) ? raw : [];
  if (raw !== undefined && !Array.isArray(raw)) issues.push("`decisions` must be an array");
  else if (!all.length) issues.push("no decision");
  all.forEach((d: unknown, i) => {
    const say = (m: string): void => void issues.push(`decision #${i + 1}: ${m}`);
    if (!d || typeof d !== "object" || Array.isArray(d)) return say("not an object");
    const r = d as Record<string, unknown>;
    const decision = typeof r.decision === "string" ? r.decision.trim().toLowerCase() : "";
    if (decision !== "confirmed" && decision !== "revised" && decision !== "undecided") return say(`unknown decision ${JSON.stringify(r.decision)}`);
    const reason = typeof r.reason === "string" ? r.reason.trim() : "";
    if (!reason) say("a reason is required");
    const refs = texts(r.cells);
    const asked = texts(r.findings);
    if (!refs || !asked) return say("`cells` and `findings` are arrays of ids");
    const ids = asked.flatMap((id) => {
      const about = namedIn(id, ownFindings);
      if (about.length > 1) say(`${id} names several findings of one line: ${about.join(", ")}`);
      return about.length === 1 ? about : [id];
    });
    if (!refs.length && !ids.length && cells.length) return say("names neither a cell nor a finding");
    const naming = new Set(refs);
    const named = cells.filter((c) => refsOf(c.id).some((ref) => naming.has(ref)));
    for (const ref of refs) if (!ownRefs.has(ref)) say(`unknown cell ${ref}`);
    for (const id of ids) if (!namedIn(id, ownFindings).length) say(`unknown finding ${id}`);
    for (const x of new Set([...named.map((c) => c.id), ...ids])) taken.set(x, (taken.get(x) ?? 0) + 1);

    // THE EVIDENCE: something the audit read, on a page the decision is about, that says what it quotes.
    const cited = r.evidence === undefined || r.evidence === null ? [] : Array.isArray(r.evidence) ? r.evidence : undefined;
    if (!cited) say("`evidence` must be an array");
    const pages = new Set((named.length ? named : cells).flatMap((c) => c.page ?? []));
    const evidence = (cited ?? []).flatMap((c: unknown) => {
      const e = typeof c === "string" || (c && typeof c === "object") ? readCitation(c as Evidence | string) : null;
      if (!e || typeof e.file !== "string" || typeof e.line !== "number") {
        say("a piece of evidence is { file, line, selector?, snippet? }");
        return [];
      }
      const page = captureOf(e.file);
      if (page !== undefined && !pages.has(page)) say(`evidence ${e.file}:${e.line} belongs to another page than the ones named`);
      else if (!opts.citable(e.file)) say(`evidence ${e.file}:${e.line} is not a file this audit read`);
      else {
        const g = groundFinding({ file: e.file, line: e.line, selector: e.selector, snippet: e.snippet }, { cwd: opts.cwd });
        // Retyped from the brief: the harvested anchor vouches for it, as at the adjudication gate.
        const { fallback } = evidenceFallback(opts.harvest, e, adjudicationLimits(opts.cwd).citationDrift);
        if (!g.ok && !(fallback && groundFinding(fallback, { cwd: opts.cwd }).ok)) say(g.issue ?? `evidence ${e.file}:${e.line} does not resolve`);
      }
      const { file, line, selector = "", snippet = "", tests } = e;
      return [{ file, line, selector, snippet, ...(tests?.length ? { tests } : {}) }];
    });
    const staysOpen = decision === "confirmed" && entry.proposal.status === "manual" && !ids.length;
    if (decision !== "undecided" && !staysOpen && !evidence.length) say("evidence is required");

    const kept = { cells: refs, findings: ids, decision, reason, evidence } as const;
    if (decision !== "revised") return void out.push({ ...kept });
    if (named.length && ids.length) return say("a revision names cells or findings, not both");
    if (ids.length) {
      const ref = typeof r.normativeRef === "string" && r.normativeRef.trim() ? r.normativeRef.trim() : undefined;
      const target = ref ? opts.byTest.get(ref) : undefined;
      if (ref && !target) return say(`normativeRef ${ref} is not a test of this reading`);
      if (target && target !== entry && opts.human.has(target.criterion))
        return say(`${target.criterion} was ruled by a named human: the finding cannot be filed there`);
      const severity = r.severity as Severity | undefined;
      if (severity !== undefined && !["bloquant", "majeur", "mineur"].includes(severity)) return say(`unknown severity ${JSON.stringify(r.severity)}`);
      const message = typeof r.message === "string" && r.message.trim() ? r.message.trim() : undefined;
      // Held to what a first draft's is (src/correction.ts), against each defect it is given for.
      const given = r.correction as unknown;
      if (given)
        for (const id of ids) {
          const f = built.findings.get(id)?.finding;
          if (!f) continue; // already reported as unknown
          const read = readCorrection(given, { message: message ?? f.message, selector: f.selectorHint, snippet: f.snippet });
          if ("refused" in read) return say(`the correction is ${read.refused === "generic" ? "fit for any defect" : "incomplete"}: ${read.parts.join(", ")}`);
        }
      return void out.push({
        ...kept,
        ...(ref ? { normativeRef: ref } : {}),
        ...(severity ? { severity } : {}),
        ...(message ? { message } : {}),
        ...(given ? { correction: given as Correction } : given === null ? { correction: null } : {}),
      });
    }
    const revision = r.revision as RawDecision["revision"] | undefined;
    const proposed = revision && typeof revision === "object" ? normalizeVerdict(revision.verdict) : undefined;
    if (!proposed) return say("a revision of the status carries `revision.verdict` (C, NC, NA or manual)");
    out.push({ ...kept, proposed, revision });
  });

  const twice = [...taken].filter(([, n]) => n > 1).map(([x]) => x);
  if (twice.length) issues.push(`decided more than once: ${shown(twice)}`);
  const left = [...cells.map((c) => c.id), ...entry.proposal.findings.map((f) => f.id)].filter((x) => !taken.has(x));
  if (left.length && all.length) issues.push(`left without a decision: ${shown(left)}`);
  const revisions = out.filter((d) => d.proposed);
  if (revisions.length > 1) issues.push("a criterion has one verdict: say what differs by page in `revision.pages`");
  const to = revisions[0];
  if (to && (to.proposed === "C" || to.proposed === "NA")) {
    if (out.some((d) => d !== to && d.cells.length)) issues.push(`a ${to.proposed} answers for every cell of the criterion`);
    const elsewhere = built.outside.get(entry.criterion);
    if (elsewhere) issues.push(`a ${to.proposed} leaves ${elsewhere} finding(s) standing outside this reading`);
    const gone = new Set(out.flatMap((d) => (d.decision === "revised" ? d.findings : [])));
    const standing = entry.proposal.findings.filter((f) => !isEngines(f.ruleId) && !gone.has(f.id));
    if (standing.length) issues.push(`a ${to.proposed} leaves findings standing: ${shown(standing.map((f) => f.id))}`);
  }
  // One failure upheld is a non-conformity: the criterion cannot be left open over it.
  if (to?.proposed === "manual") {
    const upheld = new Set(out.flatMap((d) => (d.decision === "confirmed" ? d.findings : [])));
    const standing = entry.proposal.findings.filter((f) => !isEngines(f.ruleId) && upheld.has(f.id));
    if (standing.length) issues.push(`a manual leaves confirmed findings standing: ${shown(standing.map((f) => f.id))}`);
  }
  return { decisions: out, issues };
}

const shown = (xs: readonly string[]): string => `${xs.slice(0, 6).join(", ")}${xs.length > 6 ? `, +${xs.length - 6}` : ""}`;

export interface ApplyReadingResult {
  /** Nothing was applied, and why: the file is about another draft. */
  refused?: string;
  audit: AuditResult;
  reading?: SecondReading;
  /** For the ledger: the trial's outcome, and the revisions the fold accepted. */
  pruned?: PruneResult;
  trial?: VerifyItem[];
  folded?: { adj: AdjudicationFile; accepted: ReadonlySet<string> };
}

/** What one pass of the revisions gave. `wrong`: the entries whose answer the fold turned down. */
interface Revised {
  wrong: Map<string, string[]>;
  /** The criteria whose contested verdict is not the judge's to change. */
  kept: Map<string, "engine" | "human">;
  /** Finding id → the entry that took it back, and why. */
  withdrawn: Map<string, { criterion: string; reason: string }>;
  adj: AdjudicationFile;
  fold?: ReturnType<typeof applyAdjudication>;
  accepted: Set<string>;
  refusals: Map<string, NonNullable<SecondReadingEntry["refusals"]>>;
}

/** Every revision, and every finding to file again, as one adjudication through the ordinary fold. */
function reviseDraft(
  audit: AuditResult,
  built: BuiltReading,
  answers: ReadonlyMap<string, Answer>,
  human: ReadonlySet<string>,
  byTest: ReadonlyMap<string, ReadingEntry>,
  opts: { scope?: AdjudicationScope; cwd?: string },
): Revised {
  const { standard } = built.file;
  const cwd = opts.cwd;
  const kept: Revised["kept"] = new Map();
  const withdrawn: Revised["withdrawn"] = new Map();
  const folds = new Map<string, AdjudicationItem>();
  const movedFrom = new Map<string, Set<string>>(); // criterion folded → the other entries it takes findings from
  const itemOf = (criteriaId: string, over: Partial<AdjudicationItem>): AdjudicationItem =>
    ({
      criteriaId,
      automatability: "judgment",
      verdict: null,
      justification: "",
      reason: null,
      findings: [],
      ...over,
      evidence: [],
      decidedBy: "agent",
    }) as AdjudicationItem;
  const usable = built.file.entries.filter((e) => !answers.get(e.criterion)!.issues.length);
  for (const e of usable) {
    const { decisions } = answers.get(e.criterion)!;
    if (human.has(e.criterion)) {
      if (decisions.some((d) => d.decision !== "confirmed")) kept.set(e.criterion, "human");
      continue;
    }
    const to = decisions.find((d) => d.proposed);
    if (!to) continue;
    // ONE PROVEN FAILURE IS A NON-CONFORMITY, whoever reads it again.
    if (to.proposed !== "NC" && e.proposal.status === "NC" && e.proposal.findings.some((f) => isEngines(f.ruleId))) {
      kept.set(e.criterion, "engine");
      continue;
    }
    const verdict = verdictOf(to.revision, "agent");
    const findings = Array.isArray(verdict.findings) ? [...verdict.findings] : [];
    folds.set(e.criterion, itemOf(e.criterion, { ...verdict, findings, verdict: to.proposed!, justification: verdict.justification?.trim() || to.reason }));
  }
  const file = (target: string, f: AgentFinding): void => {
    const into = folds.get(target);
    if (into?.verdict === "NC") into.findings!.push(f);
    // A failure shown there outweighs the conformity its own reader proposed.
    else folds.set(target, itemOf(target, { verdict: "NC", findings: [f] }));
  };
  for (const e of usable) {
    if (human.has(e.criterion)) continue;
    const again = (f: Finding, over: Partial<AgentFinding> = {}): AgentFinding => ({
      file: f.file,
      line: f.line,
      selector: f.selectorHint,
      snippet: f.snippet,
      message: f.message,
      severity: f.severity,
      normativeRef: f.normativeRef ?? e.tests[0]!,
      ...(f.correction ? { correction: f.correction } : {}),
      ...over,
    });
    for (const d of answers.get(e.criterion)!.decisions) {
      if (d.decision !== "revised") continue;
      for (const id of d.findings) {
        const f = built.findings.get(id)!.finding;
        if (isEngines(f.ruleId)) {
          kept.set(e.criterion, "engine");
          continue;
        }
        withdrawn.set(id, { criterion: e.criterion, reason: d.reason });
        if (!d.normativeRef && !d.severity && !d.message && d.correction === undefined) continue;
        const target = d.normativeRef ? byTest.get(d.normativeRef)!.criterion : e.criterion;
        file(
          target,
          again(f, {
            ...(d.normativeRef ? { normativeRef: d.normativeRef } : {}),
            ...(d.severity ? { severity: d.severity } : {}),
            ...(d.message ? { message: d.message } : {}),
            ...(d.correction !== undefined ? { correction: d.correction ?? undefined } : {}),
          }),
        );
        if (target !== e.criterion) movedFrom.set(target, (movedFrom.get(target) ?? new Set()).add(e.criterion));
      }
    }
  }
  const ids = [...folds.keys()];
  const adj: AdjudicationFile = {
    tool: "ultra11y",
    kind: "adjudication",
    schemaVersion: 1,
    standard,
    auditDate: audit.date,
    scope: { ...opts.scope, criteria: ids },
    items: [...folds.values()],
  };
  const refusals: Revised["refusals"] = new Map();
  const wrong: Revised["wrong"] = new Map();
  if (!ids.length) return { wrong, kept, withdrawn, adj, accepted: new Set(), refusals };
  // What the judge took back is not of the draft any more, wherever it is located: nothing carries it over.
  const base = withoutFindings(reopened(audit, standard, ids), standard, (f) => withdrawn.has(readingFindingId(f, cwd ?? ".")));
  hydrateAdjudication(adj, base, { ...(cwd ? { cwd } : {}), reopen: ids });
  const fold = applyAdjudication(base, adj, { cwd, reopen: ids });
  for (const r of fold.refusals) refusals.set(r.criterion, [...(refusals.get(r.criterion) ?? []), r]);
  for (const id of fold.rejectedCriteria) {
    // What the evidence does not support was judged, and stays open. Anything else was not an answer:
    // that of whoever filed a finding there, or else the criterion's own.
    if (refusals.has(id)) continue;
    const why = fold.issues.filter((x) => x.startsWith(`criterion ${id}:`) || x.startsWith(`criterion ${id},`));
    for (const from of movedFrom.get(id) ?? [id])
      wrong.set(from, [...(wrong.get(from) ?? []), ...(why.length ? why : [`criterion ${id}: the revision was refused`])]);
  }
  const rejected = new Set(fold.rejectedCriteria);
  return { wrong, kept, withdrawn, adj, fold, accepted: new Set(ids.filter((id) => !rejected.has(id))), refusals };
}

/** Apply the judge's decisions to the draft they are about. The draft is never mutated. */
export function applySecondReading(audit: AuditResult, file: SecondReadingFile, opts: { cwd?: string; lang?: Lang } = {}): ApplyReadingResult {
  const { cwd } = opts;
  const root = cwd ?? ".";
  const lang = opts.lang ?? "en";
  const { standard } = file;
  const scope = readAdjudicationScope(file.scope);
  const built = buildSecondReading(audit, { standard, ...(cwd ? { cwd } : {}), ...(scope ? { scope } : {}) });
  if (built.file.manifest !== file.manifest)
    return {
      audit,
      refused: `the manifest is not this draft's (${String(file.manifest).slice(0, 19)}…, expected ${built.file.manifest.slice(0, 19)}…): the audit, its captures or the sources changed since it was written`,
    };

  const known = new Map(built.file.entries.map((e) => [e.id, e]));
  const issues: string[] = [];
  const given = new Map<string, unknown[]>();
  for (const e of file.entries as unknown[]) {
    const id = (e as { id?: unknown } | null)?.id;
    if (typeof id !== "string" || !known.has(id)) issues.push(`unknown entry ${JSON.stringify(id)}`);
    else given.set(id, [...(given.get(id) ?? []), (e as { decisions?: unknown }).decisions]);
  }
  const human = new Set([...built.file.entries.filter((e) => e.proposal.by === "human").map((e) => e.criterion), ...humanlyDecided(audit, standard)]);
  const byTest = new Map(built.file.entries.flatMap((e) => e.tests.map((t) => [t, e] as const)));
  const ctx = { cwd, citable: citableFile(audit, cwd), human, byTest };
  const harvest = new Map(built.items.map((it) => [it.criteriaId, it.evidence]));
  const answers = new Map<string, Answer>();
  for (const e of built.file.entries) {
    const got = given.get(e.id) ?? [];
    answers.set(
      e.criterion,
      got.length > 1
        ? { decisions: [], issues: [`answered ${got.length} times`] }
        : got.length
          ? readAnswer(e, got[0], built, { ...ctx, harvest: harvest.get(e.criterion) ?? [] })
          : { decisions: [], issues: ["missing from the file"] },
    );
  }

  // THE REVISIONS. An answer the gate turns down is put aside whole, what else it asked for included,
  // and the others are folded without it.
  let step = reviseDraft(audit, built, answers, human, byTest, { scope, cwd });
  while (step.wrong.size) {
    for (const [id, why] of step.wrong) answers.get(id)!.issues.push(...why);
    step = reviseDraft(audit, built, answers, human, byTest, { scope, cwd });
  }
  const { kept, withdrawn, adj, fold, accepted, refusals } = step;

  // THE WITHDRAWALS, and every conformity that does not stand, through the trial.
  const trial: VerifyItem[] = [];
  const untried: VerifyItem[] = [];
  const opened = new Map<string, string>(); // the engine's conformities nobody upholds any more
  const claim = (e: ReadingEntry, verdict: VerifyItem["verdict"], note: string, pages: readonly string[] = []): VerifyItem => ({
    n: trial.length + untried.length + 1,
    criteriaId: e.criterion,
    file: "",
    line: 0,
    selector: "",
    claim: e.proposal.justification ?? "",
    verdict,
    note,
    kind: "c",
    ...(pages.length ? { doubted: [...pages] } : { uncited: true }),
  });
  const pageAt = new Map(built.file.places.map((p) => [p.id, p.page]));
  const ruled = new Map((audit.packAdjudication?.standard === standard ? audit.packAdjudication.criteria : []).map((c) => [c.id, c]));
  for (const e of built.file.entries) {
    const { decisions, issues: wrong } = answers.get(e.criterion)!;
    const agents = e.proposal.by === "agent";
    const clears = e.proposal.status === "C" || e.proposal.status === "NA";
    // UNDER A CRITERION THAT IS NOT CLEARED AS A WHOLE, each page that is stands on its own, and so does
    // what was said of it: its cells, and those of its states.
    const rec = clears && !accepted.has(e.criterion) ? undefined : ruled.get(e.criterion);
    const cleared = rec && !human.has(e.criterion) ? clearingClaims({ criteriaId: e.criterion, pages: rec.pages }) : [];
    for (const { page, justification } of cleared) {
      const cells = built.file.places.filter((p) => p.page === page || p.parent === page).flatMap((p) => e.tests.map((t) => `${standard}:${t}@${p.id}`));
      if (!cells.length) continue;
      const on = { page: page!, claim: justification ?? "" };
      const doubts = namingCell(decisions.filter((d) => d.decision === "undecided" || (d.proposed && !accepted.has(e.criterion))));
      const open = [...new Set(cells.flatMap(doubts))];
      if (wrong.length) untried.push({ ...claim(e, null, "", [page!]), ...on });
      else if (open.length) trial.push({ ...claim(e, "unsupported", open.map((d) => d.reason).join(" "), [page!]), ...on });
      else if (!accepted.has(e.criterion)) trial.push({ ...claim(e, "supported", decisions.map((d) => d.reason).join(" "), [page!]), ...on });
    }
    if (wrong.length) {
      if (clears && agents) untried.push(claim(e, null, ""));
      continue;
    }
    if (!clears || human.has(e.criterion) || accepted.has(e.criterion)) continue;
    const open = decisions.filter((d) => d.decision === "undecided" || d.proposed);
    if (!open.length) {
      if (agents) trial.push(claim(e, "supported", decisions.map((d) => d.reason).join(" ")));
      continue;
    }
    const why = open.map((d) => d.reason).join(" ");
    if (!agents) opened.set(e.criterion, why);
    else {
      const naming = namingCell(open);
      const cells = e.tests.flatMap((x) => built.file.places.map((p) => `${standard}:${x}@${p.id}`)).filter((c) => naming(c).length > 0);
      const on = [...new Set(cells.map((c) => pageAt.get(placeIdOf(c))))];
      trial.push(claim(e, "unsupported", why, on.every((p) => p !== undefined) ? (on as string[]) : []));
    }
  }
  for (const [id, { criterion, reason }] of withdrawn) {
    const f = built.findings.get(id)!.finding;
    trial.push({
      n: trial.length + untried.length + 1,
      criteriaId: criterion,
      file: f.file,
      line: f.line,
      selector: f.selectorHint,
      claim: f.message,
      verdict: "refuted",
      note: reason,
      id: reviewFindingId(f),
    });
  }
  const held = withholdUnsupported(audit, standard, trial, root);
  for (const it of held) if (it.refusals) refusals.set(it.criteriaId, [...(refusals.get(it.criteriaId) ?? []), ...it.refusals]);
  const pruned = pruneRefuted(audit, standard, held, lang, untried, root);
  const next = pruned.audit;
  if (fold) {
    const flat = new Set(next.findings.map(findingId));
    for (const id of accepted) graft(next, fold.audit, audit, standard, id, flat);
  }
  for (const [id, why] of opened) reopenEngines(next, standard, id, why);
  if (isCore(standard)) recomputeTallies(next);
  delete next.secondReading;

  // THE RECORD. The statuses are read off the audit that was just written, never assumed.
  const after = testRecord(next, standard);
  const now = new Map(after.criteria.map((c) => [c.id, c.verdict.status]));
  const idsIn = (a: AuditResult) => new Map(finalVerdicts(a, standard).map((v) => [v.id, v.occurrences.map((f) => readingFindingId(f, root))]));
  // Against the whole draft: a limited reading was shown only some of its findings, and added none of the others.
  const [drafted, current] = [idsIn(audit), idsIn(next)];
  const entries = built.file.entries.map((e): SecondReadingEntry => {
    const { decisions, issues: wrong } = answers.get(e.criterion)!;
    const refused = refusals.get(e.criterion);
    const why = kept.get(e.criterion);
    const had = new Set(drafted.get(e.criterion));
    const added = accepted.has(e.criterion) ? (current.get(e.criterion) ?? []).filter((id) => !had.has(id)) : [];
    // Contested and upheld, or proposed and refused by the evidence: nobody settled it.
    const dropped = why !== undefined || (!accepted.has(e.criterion) && (refused !== undefined || decisions.some((d) => d.proposed)));
    return {
      criterion: e.criterion,
      first: e.proposal,
      outcome: wrong.length
        ? "not-judged"
        : dropped || decisions.some((d) => d.decision === "undecided")
          ? "undecided"
          : accepted.has(e.criterion) || decisions.some((d) => d.decision === "revised")
            ? "revised"
            : "confirmed",
      decisions: wrong.length
        ? []
        : decisions.map(({ revision: _revision, severity, message, correction, ...d }) => {
            const sameTest = !d.normativeRef || d.findings.every((id) => built.findings.get(id)!.finding.normativeRef === d.normativeRef);
            const corrected = sameTest && (severity !== undefined || message !== undefined || correction !== undefined);
            return { ...d, ...(corrected ? { corrected: true as const } : {}) };
          }),
      result: now.get(e.criterion) ?? "manual",
      ...(added.length ? { added } : {}),
      ...(why ? { kept: why } : {}),
      ...(refused ? { refusals: refused } : {}),
      ...(wrong.length ? { issues: wrong } : {}),
    };
  });
  next.secondReading = {
    v: 1,
    standard,
    manifest: file.manifest,
    date: audit.date,
    ...(declared(file.judge) ? { judge: file.judge! } : {}),
    ...(scope
      ? {
          scope: {
            ...(scope.diff?.since ? { since: scope.diff.since } : {}),
            ...(scope.diff ? { changed: scope.diff.changed.length } : {}),
            ...(scope.criteria ? { criteria: scope.criteria } : {}),
            ...(scope.pages || scope.affectedPages ? { pages: scope.pages ?? scope.affectedPages } : {}),
          },
        }
      : {}),
    ...countReading(entries, built.file, after.criteria.length),
    status: issues.length || entries.some((e) => e.outcome === "not-judged") ? "partial" : "complete",
    places: built.file.places.map((p) => p.id),
    entries,
    ...(issues.length ? { issues } : {}),
    ...(audit.secondReading ? { earlier: [...(audit.secondReading.earlier ?? []), { ...audit.secondReading, earlier: undefined }] } : {}),
  };
  return { audit: next, reading: next.secondReading, pruned, trial: held, ...(fold ? { folded: { adj, accepted } } : {}) };
}

const declared = (judge: unknown): judge is Record<string, unknown> =>
  !!judge &&
  typeof judge === "object" &&
  !Array.isArray(judge) &&
  Object.values(judge).some((v) => (v && typeof v === "object" ? Object.keys(v).length > 0 : !!v));

function countReading(entries: readonly SecondReadingEntry[], file: SecondReadingFile, total: number): Pick<SecondReading, "criteria" | "cells" | "findings"> {
  const n = (o: SecondReadingEntry["outcome"]): number => entries.filter((e) => e.outcome === o).length;
  const tests = new Map(file.entries.map((e) => [e.criterion, e.tests.length * file.places.length]));
  const size = (list: readonly SecondReadingEntry[]): number => list.reduce((s, e) => s + (tests.get(e.criterion) ?? 0), 0);
  const judged = entries.filter((e) => e.outcome !== "not-judged");
  const on = (d: JudgeDecision["decision"]): number =>
    judged.reduce((s, e) => s + e.decisions.reduce((k, x) => k + (x.decision === d ? x.findings.length : 0), 0), 0);
  return {
    criteria: {
      expected: entries.length,
      standard: total,
      confirmed: n("confirmed"),
      revised: n("revised"),
      undecided: n("undecided"),
      notJudged: n("not-judged"),
    },
    cells: { expected: size(entries), judged: size(judged) },
    findings: {
      expected: entries.reduce((s, e) => s + e.first.findings.length, 0),
      judged: judged.reduce((s, e) => s + e.first.findings.length, 0),
      confirmed: on("confirmed"),
      revised: on("revised"),
      undecided: on("undecided"),
      added: entries.reduce((s, e) => s + (e.added?.length ?? 0), 0),
    },
  };
}

/** Put one accepted revision on the audit the trial repaired. A non-conformity keeps the findings of
 *  the draft the judge left standing; any other verdict takes the place of the draft's. */
function graft(next: AuditResult, folded: AuditResult, draft: AuditResult, standard: StandardId, id: string, flat: Set<string>): void {
  const merge = <T extends { findings: Finding[]; status?: string }>(rec: T, stands: T | undefined): Finding[] => {
    if (rec.status !== "NC" || stands?.status !== "NC") return rec.findings;
    const had = new Set(stands.findings.map(findingId));
    return [...stands.findings, ...rec.findings.filter((f) => !had.has(findingId(f)))];
  };
  let findings: Finding[] = [];
  if (isCore(standard)) {
    const rec = folded.criteria.find((c) => c.id === id)!;
    const was = draft.criteria.find((c) => c.id === id)!;
    const stands = next.criteria.find((c) => c.id === id);
    // What the engine found there is not the judge's to drop.
    const proven = was.findings.filter((f) => isEngines(f.ruleId) && !f.advisory);
    findings = merge(rec, stands);
    if (rec.status === "NC") findings = [...new Map([...proven, ...findings].map((f) => [findingId(f), f])).values()];
    const earlier = [...(was.earlier ?? []), earlierOf(was, "superseded")];
    next.criteria = next.criteria.map((c) => (c.id === id ? { ...rec, findings, earlier } : c));
    next.residualRisks = next.residualRisks.filter((r) => r.criteriaId !== id);
    if (rec.status === "manual") next.residualRisks.push({ criteriaId: id, reason: rec.justification ?? "", automatability: automatability(id) ?? "judgment" });
  } else {
    const rec = folded.packAdjudication!.criteria.find((c) => c.id === id)!;
    const stands = next.packAdjudication?.standard === standard ? next.packAdjudication.criteria.find((c) => c.id === id) : undefined;
    const { pages: _ruled, ...ruling } = rec;
    const both =
      rec.status === "NC"
        ? reconciled({ findings: merge(rec, stands), pages: { ...stands?.pages, ...rec.pages } }, pagesOf(next), findingId)
        : { findings: rec.findings, ...(rec.pages ? { pages: rec.pages } : {}) };
    findings = both.findings;
    const merged = { ...ruling, ...both };
    const others = next.packAdjudication?.standard === standard ? next.packAdjudication.criteria.filter((c) => c.id !== id) : [];
    next.packAdjudication = { standard, criteria: [...others, merged] };
  }
  for (const f of findings) {
    const key = findingId(f);
    if (flat.has(key)) continue;
    flat.add(key);
    next.findings.push(f);
  }
}

/** A conformity the engine derived and the judge does not uphold: open, in the judge's words. */
function reopenEngines(next: AuditResult, standard: StandardId, id: string, why: string): void {
  if (isCore(standard)) {
    next.criteria = next.criteria.map((c) => {
      if (c.id !== id) return c;
      const { inapplicable: _absence, ...rest } = c;
      return {
        ...rest,
        status: "manual" as const,
        justification: why,
        decidedBy: "agent" as const,
        earlier: [...(c.earlier ?? []), earlierOf(c, "withdrawn")],
      };
    });
    next.residualRisks.push({ criteriaId: id, reason: why, automatability: automatability(id) ?? "judgment" });
    return;
  }
  const others = next.packAdjudication?.standard === standard ? next.packAdjudication.criteria.filter((c) => c.id !== id) : [];
  next.packAdjudication = {
    standard,
    criteria: [...others, { id, status: "manual", reason: "undecidable", justification: why, findings: [], decidedBy: "agent" }],
  };
}

/** Fill the report's trial (src/verify.ts) with what the second reading already said of each claim, so
 *  that nobody is asked the same question twice. A claim it did not judge is left to the refuter. */
export function prefillTrial(audit: AuditResult, standard: StandardId, items: VerifyItem[], root = "."): VerifyItem[] {
  const reading = audit.secondReading?.standard === standard ? audit.secondReading : undefined;
  if (!reading) return items;
  const at = (f: { file: string; line: number }, selector: string): string => `${identityFile(f.file, root)}|${f.line}|${selector.trim()}`;
  const now = new Map(
    finalVerdicts(audit, standard).map((v) => [
      v.id,
      { status: shownStatus(v), findings: v.occurrences.map((f) => ({ at: at(f, f.selectorHint), claim: reviewFindingId(f), id: readingFindingId(f, root) })) },
    ]),
  );
  // A conformity of the whole run speaks for every page and state. Read again on some of them, or on what a
  // change touched of the sources, it was not read again: it stands trial whole.
  const placesRead = new Set(reading.places);
  const everywhere = new Set(testRecord(audit, standard).cells.map((c) => placeIdOf(c.id)));
  const wasReadWhole = [...everywhere].every((p) => placesRead.has(p) && !(p === SOURCES_STATE && reading.scope?.changed !== undefined));
  const read = new Map(
    reading.entries.map((e) => [
      e.criterion,
      {
        e,
        on: new Map([
          ...(e.added ?? []).flatMap((id) => e.decisions.filter((d) => d.proposed).map((d) => [id, d] as const)),
          ...e.decisions.flatMap((d) => d.findings.map((id) => [id, d] as const)),
        ]),
      },
    ]),
  );
  return items.map((it) => {
    const known = read.get(it.criteriaId);
    const v = now.get(it.criteriaId);
    if (it.verdict || !known || !v) return it;
    const { e, on } = known;
    // Ruled again since, or never answered for.
    if (e.outcome === "not-judged" || e.result !== v.status) return it;
    if (it.kind === "c") {
      if (!wasReadWhole || e.outcome === "undecided" || e.result === "NC" || e.result === "manual") return it;
      return { ...it, verdict: "supported" as const, note: e.decisions.map((d) => d.reason).join(" ") };
    }
    // A claim that does not say which finding of its element it is about is left to the refuter.
    const claims = it.id
      ? namedIn(
          it.id,
          v.findings.map((f) => f.claim),
        )
      : [];
    const here = new Set(v.findings.filter((f) => (it.id ? claims.includes(f.claim) : f.at === at(it, it.selector))).map((f) => f.id));
    const all = v.findings.map((f) => f.id);
    const d = here.size === 1 ? [...on].find(([id]) => namedIn(id, all).length === 1 && here.has(namedIn(id, all)[0]!))?.[1] : undefined;
    if (!d || d.decision === "undecided") return it;
    // Contested, and it stands: the engine proved it. The gate stays red until the rule or a human settles
    // it. One whose severity, words or correction were put right was read, and upheld.
    const contested = d.decision === "revised" && d.findings.length > 0 && !d.corrected;
    return { ...it, verdict: contested ? ("refuted" as const) : ("supported" as const), note: d.reason };
  });
}

/** The draft a reading in `outDir` is about, when `audit` is what that reading left and nobody has
 *  ruled since: a partial reading then goes on from the same draft. */
export function readingInProgress(audit: AuditResult, outDir: string, standard: StandardId): { draft: unknown; scope?: AdjudicationScope } | undefined {
  const reading = audit.secondReading;
  if (reading?.standard !== standard) return undefined;
  try {
    const file = JSON.parse(readFileSync(join(outDir, SECOND_READING_FILE), "utf8")) as unknown;
    if (!isSecondReadingFile(file) || file.manifest !== reading.manifest) return undefined;
    const now = new Map(finalVerdicts(audit, standard).map((v) => [v.id, shownStatus(v)]));
    if (reading.entries.some((e) => now.get(e.criterion) !== e.result)) return undefined;
    return { draft: JSON.parse(readFileSync(join(outDir, FIRST_DRAFT_FILE), "utf8")), ...(file.scope ? { scope: readAdjudicationScope(file.scope) } : {}) };
  } catch {
    return undefined;
  }
}

/** Carry the reading into the verdict ledger, so that a replay does not bring the first draft back. */
export function readingLedger(ledger: VerdictLedger, r: ApplyReadingResult, root = "."): VerdictLedger {
  const { pruned, trial = [], folded, audit } = r;
  const repaired = pruned ? pruneLedger(ledger, trial, pruned.reopenedCriteria, pruned.clearedConformities, root, pruned.withdrawn).ledger : ledger;
  if (!folded) return repaired;
  const left = new Map(repaired.entries.map((e) => [e.criteriaId, e]));
  const scopes = pagesOf(audit);
  const fresh = entriesFrom(folded.adj, folded.accepted, audit.date, root, scopes).map((e) => {
    // A non-conformity keeps the findings the judge left standing, and the pages they cleared (`graft`).
    const stands = left.get(e.criteriaId);
    if (e.verdict !== "NC" || e.siteWide || !stands) return e;
    const { pages: _ruled, ...entry } = e;
    const key = (f: AgentFinding): string => judgedFindingId(e.criteriaId, f, identityFile(f.file, root));
    const found = stands.verdict === "NC" ? (stands.findings ?? []) : [];
    const had = new Set(found.map(key));
    const findings = [...found, ...(e.findings ?? []).filter((f) => !had.has(key(f)))];
    return { ...entry, ...reconciled({ findings, pages: { ...stands.pages, ...e.pages } }, scopes, key) };
  });
  return mergeLedger(repaired, ledger.standard, fresh, scopes);
}
