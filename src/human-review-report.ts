// The human review (src/human-review.ts) in words: the list an auditor is handed, one brief per
// criterion, and what every document says of what was decided. One wording for all of them: a sample
// must never read like a validation, nor a proposal like a decision.
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import type { AdjudicationItem } from "./adjudicate.js";
import { SOURCES_PLACE, isValidated, recordedPlaces } from "./human-overlay.js";
import {
  HUMAN_REVIEW_BRIEFS,
  HUMAN_REVIEW_CONTRACT,
  HUMAN_REVIEW_FILE,
  type BuiltHumanReview,
  type HumanReviewEntry,
  type HumanReviewFile,
} from "./human-review.js";
import type { Block, Run } from "./html.js";
import { mdCell, mdText } from "./md.js";
import { pagesOf } from "./pages.js";
import { PAGES_DIR } from "./snapshot.js";
import { formatReadingEntry } from "./second-reading.js";
import { type StandardId, finalVerdicts, getCriterion, isCore, loadPack } from "./standards/index.js";
import { reasonsText } from "./test-record-report.js";
import { testRecord } from "./test-record.js";
import type {
  AuditResult,
  Auditor,
  DecidedBy,
  HumanDecision,
  HumanMark,
  HumanOutdatedCause,
  HumanReviewRecord,
  HumanReviewSession,
  Lang,
  Status,
} from "./types.js";

const L = {
  fr: {
    sep: " : ",
    title: "Revue et validation humaines",
    annexTitle: "M. Revue et validation humaines",
    aid: "ultra11y est un outil d'assistance à l'audit. Il prépare les détections et les preuves, et une IA peut en juger le brouillon : rien de cela n'est une certification, et aucune conclusion de conformité ne peut en être déduite sans la validation complète de la grille par un auditeur compétent, nommé.",
    validation:
      "Une **validation** porte sur toute la grille : chaque statut y reçoit la décision d'un auditeur nommé, ceux du moteur compris. Elle seule peut ouvrir droit à un taux.",
    sampling:
      "Une **revue de qualité par échantillonnage** lit toutes les non-conformités, puis un tirage reproductible du reste. Elle dit si les propositions sont fiables, ne dit rien de ce qui n'a pas été tiré, et n'ouvre jamais droit à un taux, quelle que soit sa taille.",
    unread: "Ce qui n'a pas été lu n'est la décision de personne.",
    stays:
      "Le nom de l'auditeur est déclaré, pas authentifié. Une décision contestant le moteur retire le constat des non-conformités sans jamais rendre le critère conforme : il redevient « à évaluer ».",
    mode: { validation: "validation", sampling: "revue de qualité sur échantillon" },
    decision: { confirmed: "confirmé", contested: "contesté", revised: "tranché par l'auditeur", open: "laissé ouvert" } as Record<HumanDecision, string>,
    state: {
      confirmed: "validé",
      contested: "contesté, à évaluer",
      open: "laissé ouvert",
      sampled: "vu sur échantillon, non validé",
      partial: "vu sur une partie des pages, non validé",
      outdated: "à revalider",
    } as Record<HumanMark["state"], string>,
    why: { standard: "autre version du référentiel", evidence: "preuve modifiée", status: "statut modifié", findings: "constat nouveau" } as Record<
      HumanOutdatedCause,
      string
    >,
    again: "À valider de nouveau",
    superseded: "remplacée par une décision ultérieure",
    by: { engine: "moteur", scan: "scan", agent: "IA", human: "auditeur" } as Record<DecidedBy, string>,
    nobody: "personne",
    status: { C: "C", NC: "NC", NA: "NA", manual: "à évaluer" } as Record<Status, string>,
    proposedBy: { engine: "proposé par le moteur", scan: "mesuré par le scan", agent: "proposé par l'IA", human: "proposé par un auditeur" } as Record<
      DecidedBy,
      string
    >,
    auditor: "auditeur",
    onPages: (xs: string[], n: number) => `${xs.map((x) => `\`${x}\``).join(", ")}${n > xs.length ? ` et ${n - xs.length} autre(s)` : ""}`,
    everywhere: "tout le périmètre",
    sources: "code source",
    sessionColumns: ["Session", "Nature", "Auditeur", "Référentiel", "Date", "Périmètre", "Décisions", "Non lus"],
    recordColumns: ["Critère revu", "Proposition", "Décision", "Auditeur", "Date", "Motif", "Portée", "Preuves examinées", "Ce qu'il en reste"],
    unsaid: "non précisées",
    counts: (s: HumanReviewSession) =>
      `${s.counts.confirmed} confirmée(s), ${s.counts.contested} contestée(s), ${s.counts.revised} tranchée(s), ${s.counts.open} laissée(s) ouverte(s)`,
    unreadOf: (n: number, total: number) => `${n}/${total}`,
    selection: (seed: string, size: number, drawn: number, unread: number) =>
      `toutes les NC, puis ${drawn} cas tirés sur ${size} demandés (graine \`${seed}\`), dont ${unread} non lu(s)`,
    population: (i: number, s: number, o: number) => `Population du tirage : ${i} cas en état interactif, ${s} cas sensible(s), ${o} autre(s).`,
    drawn: "Cas tirés",
    contestedFindings: (n: number) => `${n} constat(s) contesté(s)`,
    line: (c: Record<HumanMark["state"], number>, total: number) =>
      `Revue humaine : ${c.confirmed}/${total} critère(s) validé(s), ${c.sampled} vu(s) sur échantillon, ${c.partial} vu(s) en partie, ${c.contested} contesté(s), ${c.open} laissé(s) ouvert(s), ${c.outdated} à revalider`,
    detail: "détail",
    notice: {
      contested: (who: string, date: string) => `contesté par ${who} le ${date}`,
      open: (who: string, date: string) => `examiné et laissé ouvert par ${who} le ${date}`,
      outdated: (who: string, date: string) => `à revalider : la décision de ${who} du ${date} reposait sur autre chose`,
    },
    // --- the list ------------------------------------------------------------------------------
    listTitle: { validation: "Validation humaine de la grille", sampling: "Revue de qualité par échantillonnage" },
    standing: (n: number) => `${n} cas déjà décidé(s) sur des preuves inchangées : ils ne sont pas redemandés.`,
    how: "Comment répondre",
    contract: (file: string) => [
      `Remplissez \`${file}\` vous-même. Rien n'y est prérempli, et une entrée sans \`decision\` reste « non lue ».`,
      "",
      "- `auditor` : votre nom (requis) et votre organisation. L'outil ne le devine jamais.",
      "- `decision`, avec une `reason` dans vos mots, toujours requise :",
      "  - `confirmed` : le statut proposé tient. Les constats qui ne tiennent pas se listent dans `contested` ; `pages` règle les pages qu'une non-conformité laisse ouvertes.",
      "  - `contested` : le statut proposé ne tient pas, et rien ne le remplace. Le critère redevient « à évaluer ».",
      "  - `revised` : votre propre verdict, dans `revision` (`verdict` C, NC ou NA, `citations`, `findings`, `pages`). Il passe la même porte de preuves que les autres ; ce que vous avez observé vous-même se dit dans `complementaryEvidence`.",
      "  - `open` : examiné, pas de conclusion.",
      `  Le format d'un verdict et des citations est dans \`${HUMAN_REVIEW_CONTRACT}\`.`,
      "- `examined` : `[{ file, line, selector, snippet }]`, les preuves que vous avez ouvertes (recommandé, et requis pour une C).",
      "",
      "Ne laissez pas un agent répondre à votre place : la commande refuse une session qui s'annonce comme un agent et une raison copiée d'un modèle, mais elle n'authentifie personne.",
    ],
    ncs: "1. Non-conformités",
    attention: "2. Collectes en erreur, preuves partielles et critères ouverts",
    rest: "3. Autres statuts proposés",
    none: "Rien.",
    findings: (n: number) => `${n} constat(s)`,
    previously: "précédente décision",
    readHere: "à lire sur",
    places: "Où sont les preuves",
    brief: "fiche",
    only: "Cette entrée ne porte que sur",
  },
  en: {
    sep: ": ",
    title: "Human review and validation",
    annexTitle: "M. Human review and validation",
    aid: "ultra11y is an aid to auditing. It prepares detections and evidence, and an AI may judge the draft: none of that is a certification, and no conclusion on conformity can be drawn from it without the complete validation of the grid by a competent, named auditor.",
    validation:
      "A **validation** covers the whole grid: every status gets the decision of a named auditor, the engine's included. Only a validation can entitle anybody to a rate.",
    sampling:
      "A **quality review by sampling** reads every non-conformity, then a reproducible draw among the rest. It says whether the proposals can be trusted, says nothing of what was not drawn, and never entitles anybody to a rate, however large it is.",
    unread: "What was not read is nobody's decision.",
    stays:
      "The auditor's name is declared, not authenticated. A decision contesting the engine takes the finding out of the non-conformities and never makes the criterion conforming: it goes back to “to assess”.",
    mode: { validation: "validation", sampling: "quality review of a sample" },
    decision: { confirmed: "confirmed", contested: "contested", revised: "ruled by the auditor", open: "left open" } as Record<HumanDecision, string>,
    state: {
      confirmed: "validated",
      contested: "contested, to assess",
      open: "left open",
      sampled: "seen in a sample, not validated",
      partial: "seen on some of the pages, not validated",
      outdated: "to validate again",
    } as Record<HumanMark["state"], string>,
    why: { standard: "another version of the standard", evidence: "evidence changed", status: "status changed", findings: "new finding" } as Record<
      HumanOutdatedCause,
      string
    >,
    again: "To validate again",
    superseded: "replaced by a later decision",
    by: { engine: "engine", scan: "scan", agent: "AI", human: "auditor" } as Record<DecidedBy, string>,
    nobody: "nobody",
    status: { C: "C", NC: "NC", NA: "NA", manual: "to assess" } as Record<Status, string>,
    proposedBy: { engine: "proposed by the engine", scan: "measured by the scan", agent: "proposed by the AI", human: "proposed by an auditor" } as Record<
      DecidedBy,
      string
    >,
    auditor: "auditor",
    onPages: (xs: string[], n: number) => `${xs.map((x) => `\`${x}\``).join(", ")}${n > xs.length ? ` and ${n - xs.length} more` : ""}`,
    everywhere: "the whole scope",
    sources: "source code",
    sessionColumns: ["Session", "Kind", "Auditor", "Standard", "Date", "Scope", "Decisions", "Not read"],
    recordColumns: ["Reviewed criterion", "Proposal", "Decision", "Auditor", "Date", "Reason", "Covers", "Evidence examined", "What is left of it"],
    unsaid: "not stated",
    counts: (s: HumanReviewSession) =>
      `${s.counts.confirmed} confirmed, ${s.counts.contested} contested, ${s.counts.revised} ruled, ${s.counts.open} left open`,
    unreadOf: (n: number, total: number) => `${n}/${total}`,
    selection: (seed: string, size: number, drawn: number, unread: number) =>
      `every NC, then ${drawn} case(s) drawn out of ${size} asked (seed \`${seed}\`), ${unread} of them not read`,
    population: (i: number, s: number, o: number) => `Population of the draw: ${i} case(s) in an interactive state, ${s} sensitive, ${o} other.`,
    drawn: "Cases drawn",
    contestedFindings: (n: number) => `${n} finding(s) contested`,
    line: (c: Record<HumanMark["state"], number>, total: number) =>
      `Human review: ${c.confirmed}/${total} criteria validated, ${c.sampled} seen in a sample, ${c.partial} seen in part, ${c.contested} contested, ${c.open} left open, ${c.outdated} to validate again`,
    detail: "detail",
    notice: {
      contested: (who: string, date: string) => `contested by ${who} on ${date}`,
      open: (who: string, date: string) => `examined and left open by ${who} on ${date}`,
      outdated: (who: string, date: string) => `to validate again: the decision of ${who} on ${date} rested on something else`,
    },
    listTitle: { validation: "Human validation of the grid", sampling: "Quality review by sampling" },
    standing: (n: number) => `${n} case(s) already decided on unchanged evidence: they are not asked again.`,
    how: "How to answer",
    contract: (file: string) => [
      `Fill in \`${file}\` yourself. Nothing in it is filled in for you, and an entry without a \`decision\` stays “not read”.`,
      "",
      "- `auditor`: your name (required) and your organisation. The tool never guesses it.",
      "- `decision`, with a `reason` in your own words, always required:",
      "  - `confirmed`: the proposed status holds. Findings that do not are listed in `contested`; `pages` settles the pages a non-conformity leaves open.",
      "  - `contested`: the proposed status does not hold, and nothing takes its place. The criterion goes back to “to assess”.",
      "  - `revised`: your own verdict, in `revision` (`verdict` C, NC or NA, `citations`, `findings`, `pages`). It goes through the same evidence gate as any other; what you observed yourself goes in `complementaryEvidence`.",
      "  - `open`: examined, no conclusion.",
      `  The shape of a verdict and of its citations is in \`${HUMAN_REVIEW_CONTRACT}\`.`,
      "- `examined`: `[{ file, line, selector, snippet }]`, the evidence you opened (recommended, and required for a C).",
      "",
      "Do not let an agent answer for you: the command refuses a session that announces itself as one and a reason copied from a model, but it authenticates nobody.",
    ],
    ncs: "1. Non-conformities",
    attention: "2. Failed collections, partial evidence and open criteria",
    rest: "3. Other proposed statuses",
    none: "Nothing.",
    findings: (n: number) => `${n} finding(s)`,
    previously: "previous decision",
    readHere: "to read on",
    places: "Where the evidence is",
    brief: "brief",
    only: "This entry is only about",
  },
} as const;
type Strings = (typeof L)[Lang];

/** What the tool is, and is not: in every document and on the command line. */
export const aidNotice = (lang: Lang): string => L[lang].aid;

export const auditorName = (a: Auditor): string => [a.name, a.organisation].filter(Boolean).join(", ");

/** What is left of a decision, in one clause. */
export function markText(mark: HumanMark, lang: Lang): string {
  const t = L[lang];
  const why = mark.why?.map((w) => t.why[w]).join(", ");
  const at = mark.places?.length ? placesText(mark.places, t) : "";
  return `${t.state[mark.state]}${why || at ? ` (${[why, at].filter(Boolean).join(" ; ")})` : ""}`;
}

/** Who decided, beside who had proposed. A row only carries an auditor's name first once they have
 *  validated it: `check` reads that cell to know whether a grid is human (src/check.ts). */
export function reviewedOwner(mark: HumanMark, proposer: string, lang: Lang): string {
  const t = L[lang];
  if (!isValidated(mark)) return `${proposer} — ${markText(mark, lang)}`;
  const who = `${t.auditor} (${(mark.auditors ?? [mark.auditor]).map(auditorName).join(" ; ")})`;
  return mark.decision === "confirmed" && mark.proposedBy ? `${who} — ${t.proposedBy[mark.proposedBy]}` : who;
}

/** Why a criterion somebody decided on is still to assess. */
export function openBecause(mark: HumanMark, lang: Lang): string {
  const t = L[lang];
  const state = mark.state === "contested" || mark.state === "open" ? mark.state : "outdated";
  return `${t.notice[state](auditorName(mark.auditor), mark.date)}${t.sep}${mark.reason}`;
}

const MAX_PLACES = 4;
const placesText = (places: readonly string[], t: Strings): string =>
  t.onPages(
    places.slice(0, MAX_PLACES).map((p) => (p === SOURCES_PLACE ? t.sources : p)),
    places.length,
  );

function tally(audit: AuditResult, standard: StandardId): { counts: Record<HumanMark["state"], number>; total: number } {
  const counts = { confirmed: 0, contested: 0, open: 0, sampled: 0, partial: 0, outdated: 0 };
  const rows = finalVerdicts(audit, standard);
  for (const { human } of rows) if (human) counts[human.state === "confirmed" && !isValidated(human) ? "sampled" : human.state]++;
  return { counts, total: rows.length };
}

/** Where the human review stands, in one sentence; undefined when there is none. */
export function humanReviewLine(audit: AuditResult, standard: StandardId, lang: Lang): string | undefined {
  if (isCore(standard) || audit.humanReview?.standard !== standard) return undefined;
  const { counts, total } = tally(audit, standard);
  return L[lang].line(counts, total);
}

// ---- what the documents print -------------------------------------------------------------------------

interface ReviewModel {
  title: string;
  line: string;
  intro: string[];
  sessions: string[][];
  /** The draws, so that anybody can make them again. */
  draws: string[];
  records: string[][];
}

function reviewModel(audit: AuditResult, standard: StandardId, lang: Lang): ReviewModel | undefined {
  const review = audit.humanReview;
  const line = humanReviewLine(audit, standard, lang);
  if (!review || !line) return undefined;
  const t = L[lang];
  const name = loadPack(standard).name;
  const sessions = new Map(review.sessions.map((s) => [s.id, s]));
  const marks = new Map(finalVerdicts(audit, standard).map((v) => [v.id, v.human]));
  const latest = new Map(review.records.map((r, i) => [r.criterion, i]));
  const known = new Set(pagesOf(audit).map((p) => p.id));
  const placesOf = (r: HumanReviewRecord): string[] => recordedPlaces(r, known).map((p) => p.place);
  const covers = (r: HumanReviewRecord): string => {
    const pages = placesOf(r).filter((p) => p !== SOURCES_PLACE);
    return pages.length >= known.size ? t.everywhere : placesText(pages, t);
  };
  const left = (r: HumanReviewRecord, i: number): string => {
    // Two decisions on different places both stand: only one that covers the same ones replaces it.
    const later = review.records.slice(i + 1).filter((x) => x.criterion === r.criterion);
    if (later.map(placesOf).some((over) => placesOf(r).every((p) => over.includes(p)))) return t.superseded;
    const mark = marks.get(r.criterion);
    return mark ? markText(mark, lang) : latest.get(r.criterion) === i ? t.state.open : t.superseded;
  };
  const scopeOf = (s: HumanReviewSession): string =>
    [
      s.selection ? t.selection(s.selection.seed, s.selection.size, s.selection.drawn.length, s.selection.unread.length) : "",
      s.scope?.criteria ? `${s.scope.criteria.length} ${lang === "fr" ? "critère(s)" : "criterion(ia)"}` : "",
      s.scope?.pages ? placesText(s.scope.pages, t) : "",
    ]
      .filter(Boolean)
      .join(" ; ") || t.everywhere;
  return {
    title: t.title,
    line,
    intro: [t.validation, t.sampling, t.unread, t.stays],
    sessions: review.sessions.map((s) => [
      `\`${s.id}\``,
      t.mode[s.mode],
      auditorName(s.auditor),
      `${name} ${s.standardVersion}`,
      s.date,
      scopeOf(s),
      t.counts(s),
      t.unreadOf(s.notReviewed.length, s.counts.offered),
    ]),
    draws: review.sessions.flatMap((s) => {
      if (!s.selection) return [];
      const { interactive, sensitive, ordinary } = s.selection.population;
      return [
        `\`${s.id}\` — ${t.population(interactive, sensitive, ordinary)} ${t.drawn}${t.sep}${s.selection.drawn
          .map((u) => `\`${u}\`${s.selection!.unread.includes(u) ? ` (${lang === "fr" ? "non lu" : "not read"})` : ""}`)
          .join(", ")}`,
      ];
    }),
    records: review.records.flatMap((r, i) => {
      const s = sessions.get(r.session);
      if (!s) return [];
      const said = r.decision === "revised" && r.verdict ? `${t.decision.revised}${t.sep}${t.status[r.verdict]}` : t.decision[r.decision];
      return [
        [
          `${name} ${r.criterion}`,
          `${t.status[r.proposal.status]} (${r.proposal.by ? t.by[r.proposal.by] : t.nobody})`,
          `${said}${r.contested?.length ? ` ; ${t.contestedFindings(r.contested.length)}` : ""}${s.mode === "sampling" ? ` (${t.mode.sampling})` : ""}`,
          auditorName(s.auditor),
          s.date,
          [r.reason, ...(r.contested ?? []).filter((c) => c.reason !== r.reason).map((c) => `${c.file}:${c.line}${t.sep}${c.reason}`)].join(" ; "),
          covers(r),
          [
            ...(r.examined ?? []).map((c) => `\`${c.file}:${c.line}\``),
            ...(r.complementaryEvidence && r.complementaryEvidence !== r.reason ? [r.complementaryEvidence] : []),
          ].join(", ") || t.unsaid,
          left(r, i),
        ],
      ];
    }),
  };
}

const row = (cells: readonly string[]): string => `| ${cells.map((c) => mdCell(mdText(c))).join(" | ")} |`;
const table = (head: readonly string[], rows: readonly string[][]): string[] => [row(head), row(head.map(() => "---")), ...rows.map(row), ""];

export const humanReviewTitle = (lang: Lang): string => L[lang].title;

/** What the auditor questioned, in their words, then what has to be validated again. */
function pendingLines(audit: AuditResult, standard: StandardId, lang: Lang): string[] {
  const t = L[lang];
  const name = loadPack(standard).name;
  const rows = finalVerdicts(audit, standard);
  const again = rows.filter((v) => v.human?.state === "outdated").map((v) => v.id);
  return [
    ...rows.flatMap((v) =>
      v.human?.state === "contested" || v.human?.state === "open" ? [`**${name} ${v.id}** (${t.status[v.status]})${t.sep}${openBecause(v.human, lang)}`] : [],
    ),
    ...(again.length ? [`**${t.again}** (${again.length})${t.sep}${again.join(", ")}`] : []),
  ];
}

/** The report's own few lines: where the review stands, what it questioned, and where the decisions are. */
export function humanReviewSection(audit: AuditResult, standard: StandardId, lang: Lang, annex: string): string[] {
  const m = reviewModel(audit, standard, lang);
  if (!m) return [];
  const t = L[lang];
  const pending = pendingLines(audit, standard, lang);
  return [
    '<a id="human-review"></a>',
    `## ${t.title}`,
    "",
    `${m.line} — [${t.detail}](./${annex}#human-review-detail)`,
    "",
    ...pending.map((l) => `- ${mdText(l)}`),
    ...(pending.length ? [""] : []),
    `> ${t.validation} ${t.sampling} ${t.unread}`,
    "",
  ];
}

/** Annex M: every session and every decision, the replaced ones included. */
export function humanReviewAnnex(audit: AuditResult, standard: StandardId, lang: Lang): string[] {
  const m = reviewModel(audit, standard, lang);
  if (!m) return [];
  const t = L[lang];
  return [
    '<a id="human-review-detail"></a>',
    `## ${t.annexTitle}`,
    "",
    m.line,
    "",
    `> ${m.intro.join(" ")}`,
    "",
    ...table(t.sessionColumns, m.sessions),
    ...m.draws.flatMap((d) => [`- ${mdText(d)}`]),
    ...(m.draws.length ? [""] : []),
    ...table(t.recordColumns, m.records),
  ];
}

const runs = (text: string): Run[] =>
  text
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("`") ? { text: part.slice(1, -1), mono: true } : part.startsWith("**") ? { text: part.slice(2, -2), strong: true } : { text: part },
    );

/** The same in the HTML documents; `whole` adds every decision. */
export function humanReviewBlocks(audit: AuditResult, standard: StandardId, lang: Lang, whole: boolean): Block[] {
  const m = reviewModel(audit, standard, lang);
  if (!m) return [];
  const t = L[lang];
  const htmlTable = (caption: string, head: readonly string[], rows: readonly string[][]): Block => ({
    kind: "table",
    caption,
    columns: head.map((text) => ({ text })),
    rows: rows.map((cells) => cells.map((c, i) => ({ text: c.replaceAll("`", ""), ...(i === 0 ? { header: true } : {}) }))),
  });
  const { counts, total } = tally(audit, standard);
  const pending = pendingLines(audit, standard, lang);
  return [
    { kind: "heading", level: 2, text: m.title, id: "human-review" },
    { kind: "para", runs: runs(m.line) },
    ...(pending.length ? [{ kind: "list", items: pending.map(runs) } as Block] : []),
    { kind: "note", tone: counts.confirmed === total ? "info" : "warn", runs: runs(m.intro.join(" ")) },
    htmlTable(m.title, t.sessionColumns, m.sessions),
    ...(whole && m.draws.length ? [{ kind: "list", items: m.draws.map(runs) } as Block] : []),
    { kind: "details", summary: `${m.title}${t.sep}${t.detail}`, blocks: [htmlTable(`${m.title} (${t.detail})`, t.recordColumns, m.records)] },
  ];
}

// ---- the list an auditor is handed ----------------------------------------------------------------------

const FILES = ["dom.html", "screen.png", "sr.json", "axtree.json"];

/** The index: what to look at first, why, and a link to each piece of evidence. */
export function humanReviewIndex(review: BuiltHumanReview, audit: AuditResult, outDir: string, lang: Lang, cwd = "."): (file: HumanReviewFile) => string {
  return (file) => {
    const t = L[lang];
    const { standard } = file;
    const name = loadPack(standard).name;
    const { humanReview: _human, ...bare } = audit;
    const record = testRecord(bare, standard);
    const link = (path: string, text: string): string => `[\`${text}\`](<${relative(outDir, join(cwd, path)).split("\\").join("/")}>)`;
    const places = new Map(file.places.map((p) => [p.id, p]));
    const all = file.places.length;
    const said = (s: { status: Status; by?: DecidedBy }): string => `${t.status[s.status]} (${s.by ? t.by[s.by] : t.nobody})`;
    const proposal = (e: HumanReviewEntry): string => said(e.proposal.provisional ? { status: "NA", by: "engine" } : e.proposal);
    const why = (e: HumanReviewEntry): string[] => {
      const cells = record.cells.filter(
        (c) => c.criterion === e.criterion && c.execution !== "executed" && e.places.includes(c.id.slice(c.id.indexOf("@") + 1)),
      );
      const by = new Map<string, Set<string>>();
      const files = new Map<string, string>();
      for (const c of cells) {
        const text = reasonsText(c.reasons, lang);
        if (!text) continue;
        by.set(text, (by.get(text) ?? new Set()).add(c.id.slice(c.id.indexOf("@") + 1)));
        const proof = c.reasons.find((r) => r.file && existsSync(join(cwd, r.file)))?.file;
        if (proof) files.set(text, proof);
      }
      return [...by].map(
        ([text, at]) =>
          `  - ${mdText(text)} — ${placesText([...at], t)}${files.has(text) ? ` — ${link(files.get(text)!, files.get(text)!.split("/").pop()!)}` : ""}`,
      );
    };
    const item = (e: HumanReviewEntry, detail: boolean): string[] => {
      const crit = getCriterion(loadPack(standard), e.criterion);
      const head = [
        `**${proposal(e)}**`,
        e.proposal.findings.length ? t.findings(e.proposal.findings.length) : "",
        e.places.length < all ? `${t.readHere} ${placesText(e.places, t)}` : "",
        e.previous
          ? `${t.previously}${t.sep}${t.decision[e.previous.decision]}, ${auditorName(e.previous.auditor)}, ${e.previous.date} — ${markText(e.previous as HumanMark, lang)}`
          : "",
        `[${t.brief}](./${HUMAN_REVIEW_BRIEFS}/${e.criterion}.md)`,
      ].filter(Boolean);
      return [`- ${name} ${e.criterion}${crit ? ` — ${mdText(e.title ?? "")}` : ""}${t.sep}${head.join(" ; ")}`, ...(detail ? why(e) : [])];
    };
    const nc = file.entries.filter((e) => e.proposal.status === "NC");
    const doubtful = new Set(record.cells.filter((c) => c.execution === "error" || c.evidence.missing.length).map((c) => c.criterion));
    const attention = file.entries.filter((e) => !nc.includes(e) && (e.proposal.status === "manual" || doubtful.has(e.criterion)) && !e.proposal.provisional);
    const rest = file.entries.filter((e) => !nc.includes(e) && !attention.includes(e));
    const section = (title: string, list: readonly HumanReviewEntry[], detail: boolean): string[] => [
      `## ${title} (${list.length})`,
      "",
      ...(list.length ? list.flatMap((e) => item(e, detail)) : [t.none]),
      "",
    ];
    const { selection } = file;
    return [
      `# ${t.listTitle[file.mode]} — ${name} ${file.standardVersion}`,
      "",
      `> ${file.mode === "sampling" ? t.sampling : t.validation} ${t.unread}`,
      "",
      `> ${t.aid}`,
      "",
      ...(selection
        ? [
            `- ${t.selection(selection.seed, selection.size, selection.drawn.length, selection.unread.length)}`,
            `- ${t.population(selection.population.interactive, selection.population.sensitive, selection.population.ordinary)}`,
          ]
        : []),
      ...(review.standing ? [`- ${t.standing(review.standing)}`] : []),
      "",
      `## ${t.how}`,
      "",
      ...t.contract(HUMAN_REVIEW_FILE),
      "",
      ...section(t.ncs, nc, true),
      ...section(t.attention, attention, true),
      ...section(t.rest, rest, false),
      `## ${t.places}`,
      "",
      ...[...places.values()].map((p) => {
        const dir = p.page === undefined ? undefined : `${PAGES_DIR}/${p.page}`;
        const files = dir ? FILES.filter((f) => existsSync(join(cwd, dir, f))).map((f) => link(`${dir}/${f}`, f)) : [];
        return `- \`@${p.id}\`${p.collection ? ` — ${p.collection}` : ""}${files.length ? ` — ${files.join(" · ")}` : ""}${
          p.page === undefined
            ? ` — ${audit.scope.inputs
                .slice(0, 5)
                .map((f) => link(f, f))
                .join(" · ")}`
            : ""
        }`;
      }),
      "",
    ].join("\n");
  };
}

/** One criterion's brief: the proposal, its tests and its evidence as the second reading shows them. */
export function humanReviewBrief(standard: StandardId, lang: Lang, all: number, cwd?: string): (e: HumanReviewEntry, item: AdjudicationItem) => string {
  const t = L[lang];
  return (e, item) =>
    [
      ...(e.places.length < all ? [`> ${t.only} ${placesText(e.places, t)}.`, ""] : []),
      formatReadingEntry(
        {
          id: e.id,
          criterion: e.criterion,
          ...(e.title ? { title: e.title } : {}),
          tests: item.testIds ?? [],
          proposal: e.proposal,
          evidence: e.evidence,
          decisions: [],
        },
        item,
        standard,
        lang,
        cwd,
        {
          title: `# ${t.title}${t.sep}${e.id}`,
          contract: HUMAN_REVIEW_CONTRACT,
        },
      ),
    ].join("\n");
}
