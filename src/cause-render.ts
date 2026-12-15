// A ROOT CAUSE, IN WORDS (#268). One model of lines, read by the Markdown report, the HTML report and
// the tickets: the three cannot give two plans for one component.
import { type CauseReport, type RootCause, causeCorrections, causePlan, causeText, causeTitle, confidenceText, provenanceText } from "./causes.js";
import { mdText } from "./md.js";
import { resolveMessage } from "./messages.js";
import { pageLabel } from "./pages.js";
import { proofsText } from "./proofs.js";
import type { StandardId } from "./standards/index.js";
import type { Finding, Lang, PageScope } from "./types.js";

const L = {
  fr: {
    title: "Composants et causes à traiter en premier",
    intro:
      "Chaque groupe réunit les défauts d'un même composant et propose une correction d'ensemble. Le regroupement aide à corriger : il ne change ni la grille ni le nombre de non-conformités, et le détail par critère suit, complet. Pour confirmer, séparer ou réunir des groupes, voir `grouping` dans `.ultra11yrc.json`.",
    group: "Groupe",
    cause: "Cause présumée",
    basis: "Regroupement",
    confidence: "confiance",
    pages: "Pages",
    states: "États",
    files: "Fichiers",
    criteria: "Critères en défaut",
    plan: "Plan de correction",
    answers: "répond à",
    check: "Vérifier",
    corrections: "Corrections propres à chaque défaut",
    occurrences: (n: number) => `Voir les ${n} défauts de ce groupe`,
    signals: "Aussi relevé dans ce composant, à juger (non compté)",
    split: "Groupes séparés par décision",
    by: "par",
    partOf: "Cause commune",
    more: (n: number) => `et ${n} autre(s)`,
    colon: " :",
  },
  en: {
    title: "Components and causes to fix first",
    intro:
      "Each group gathers the defects of one component and proposes one overall correction. Grouping helps to fix: it changes neither the grid nor the number of non-conformities, and the full detail per criterion follows. To confirm, split or merge groups, see `grouping` in `.ultra11yrc.json`.",
    group: "Group",
    cause: "Presumed cause",
    basis: "Grouping",
    confidence: "confidence",
    pages: "Pages",
    states: "States",
    files: "Files",
    criteria: "Failing criteria",
    plan: "Correction plan",
    answers: "answers",
    check: "Check",
    corrections: "Corrections specific to each defect",
    occurrences: (n: number) => `Show the ${n} defects of this group`,
    signals: "Also noticed in this component, to be judged (not counted)",
    split: "Groups split by decision",
    by: "by",
    partOf: "Shared cause",
    more: (n: number) => `and ${n} more`,
    colon: ":",
  },
} as const;

export const causesTitle = (lang: Lang): string => L[lang].title;
export const causesIntro = (lang: Lang): string => L[lang].intro;
export const partOfLabel = (lang: Lang): string => L[lang].partOf;
/** The anchor a group and the criteria it makes fail link to each other by. */
export const causeAnchor = (cause: Pick<RootCause, "id">): string => `cause-${cause.id}`;
export const criterionAnchor = (criteriaId: string): string => `c-${criteriaId}`;

/** A group's title as the text of a link: the brackets of a page's own words would close it early.
 *  Inside a code span they close nothing, and an escape would show. */
export const causeLinkText = (cause: RootCause, lang: Lang): string =>
  mdText(causeTitle(cause, lang))
    .split("`")
    .map((part, i) => (i % 2 ? part : part.replace(/[[\]]/g, "\\$&")))
    .join("`");

const LISTED_MAX = 10;

export interface CauseModel {
  id: string;
  anchor: string;
  title: string;
  facts: { label: string; value: string }[];
  criteria: { label: string; ids: string[] };
  plan: { title: string; steps: { text: string; check: string; answers?: string }[] };
  corrections: { title: string; rows: { criteriaId: string; fix: string }[] };
  occurrences: { title: string; rows: { criteriaId: string; finding: Finding; text: string }[] };
  signals?: { title: string; rows: { criteriaId: string; finding: Finding; text: string }[] };
}

function listed(names: string[], lang: Lang): string {
  const rest = names.length - LISTED_MAX;
  return rest > 0 ? `${names.slice(0, LISTED_MAX).join(", ")} ${L[lang].more(rest)}` : names.join(", ");
}

/** Everything a document says of one group, in plain text with inline code. */
export function causeModel(cause: RootCause, standard: StandardId, lang: Lang): CauseModel {
  const s = L[lang];
  const names = (pages: PageScope[]): string =>
    listed(
      pages.map((p) => pageLabel(p, lang)),
      lang,
    );
  const row = ({ criteriaId, finding }: RootCause["defects"][number]) => ({
    criteriaId,
    finding,
    text: [resolveMessage(finding, lang), proofsText(finding, lang)].filter(Boolean).join(" — "),
  });
  return {
    id: cause.id,
    anchor: causeAnchor(cause),
    title: causeTitle(cause, lang),
    facts: [
      { label: s.group, value: `\`${cause.id}\`` },
      { label: s.cause, value: causeText(cause, lang) },
      { label: s.basis, value: `${provenanceText(cause, lang)} (${s.confidence} ${confidenceText(cause.confidence, lang)})` },
      ...(cause.pages.length ? [{ label: s.pages, value: names(cause.pages) }] : []),
      ...(cause.states.length ? [{ label: s.states, value: names(cause.states) }] : []),
      ...(cause.pages.length || cause.states.length
        ? []
        : [
            {
              label: s.files,
              value: listed(
                cause.files.map((f) => `\`${f}\``),
                lang,
              ),
            },
          ]),
    ],
    criteria: { label: s.criteria, ids: cause.criteria },
    plan: {
      title: s.plan,
      steps: causePlan(cause, standard, lang).map((p) => ({
        text: p.text,
        check: `${s.check}${s.colon} ${p.check}`,
        ...(p.criteria.length ? { answers: `${s.answers} ${p.criteria.join(", ")}` } : {}),
      })),
    },
    corrections: {
      title: s.corrections,
      rows: causeCorrections(cause, lang).flatMap(({ criteriaId, fixes }) => fixes.map((fix) => ({ criteriaId, fix }))),
    },
    occurrences: { title: s.occurrences(cause.defects.length), rows: cause.defects.map(row) },
    ...(cause.signals.length ? { signals: { title: s.signals, rows: cause.signals.map(row) } } : {}),
  };
}

/** The group in Markdown: its facts, its plan, its corrections. `link` writes a criterion id. */
export function causeBody(cause: RootCause, standard: StandardId, lang: Lang, link: (id: string) => string = (id) => id): string[] {
  const c = L[lang].colon;
  const m = causeModel(cause, standard, lang);
  return [
    ...m.facts.map((f) => `- **${f.label}**${c} ${mdText(f.value)}`),
    // Never « **label** : <id> » at the start of a line: that is how the gates read the criterion
    // a block is about, and a group is about none.
    `- **${m.criteria.label}**${c} ${m.criteria.ids.map(link).join(", ")}`,
    "",
    `**${m.plan.title}**`,
    "",
    ...m.plan.steps.flatMap((p, i) => [`${i + 1}. ${mdText(p.text)}${p.answers ? ` _(${p.answers})_` : ""}`, `   - ${mdText(p.check)}`]),
    "",
    ...(m.corrections.rows.length ? [`**${m.corrections.title}**`, "", ...m.corrections.rows.map((r) => `- ${mdText(r.fix)} _(${r.criteriaId})_`), ""] : []),
  ];
}

/** The section that opens the report: every group, each linked to the criteria it makes fail. */
export function causesSection(report: CauseReport, standard: StandardId, lang: Lang): string[] {
  if (!report.causes.length && !report.split.length) return [];
  const s = L[lang];
  const link = (id: string): string => `[${id}](#${criterionAnchor(id)})`;
  const out = ['<a id="causes"></a>', `## 🧩 ${s.title}`, "", `> ${s.intro}`, ""];
  for (const cause of report.causes) {
    const m = causeModel(cause, standard, lang);
    out.push(`<a id="${m.anchor}"></a>`, `### ${mdText(m.title)}`, "", ...causeBody(cause, standard, lang, link));
    // No `[ ]`: `verify` reads its worklist off the per-criterion checklist, where each of these is.
    const rows = (list: CauseModel["occurrences"]["rows"], ref: (id: string) => string): string[] =>
      list.map((r) => `- \`${r.finding.file}:${r.finding.line}\` (\`${r.finding.selectorHint}\`) ${mdText(r.text)} _(${ref(r.criteriaId)})_`);
    out.push("<details>", `<summary>${m.occurrences.title}</summary>`, "", ...rows(m.occurrences.rows, link), "", "</details>", "");
    // The criterion of a signal may have no block of its own to link to.
    if (m.signals)
      out.push("<details>", `<summary>${m.signals.title} (${m.signals.rows.length})</summary>`, "", ...rows(m.signals.rows, (id) => id), "", "</details>", "");
  }
  if (report.split.length) out.push(`**${s.split}**`, "", ...splitLines(report, lang).map((l) => `- ${l}`), "");
  return out;
}

/** A group a person undid is said, so that its absence does not read as an oversight. */
export function splitLines(report: CauseReport, lang: Lang): string[] {
  return report.split.map((x) => `\`${x.id}\` (\`${x.locator}\`), ${L[lang].by} ${x.decision.by}${L[lang].colon} ${x.decision.reason}`);
}
export const splitTitle = (lang: Lang): string => L[lang].split;
