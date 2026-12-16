// WHAT A CORRECTION IS, AND WHAT TO SAY WHEN THERE IS NONE (#269).
//
// A correction says three things: what the user gets, what to change on this element, how to see that
// it is done. An adjudicator may give one with its finding. Without one, or with a sentence that would
// fit any defect, the non-conformity stands and the documents ask a person precise questions where
// the correction would be.
//
// Every surface reads `fixesOf`: the report, the HTML, the tickets and the component groups cannot
// word one correction in two ways.
import { AXE_STATIC_TWIN, PROBE_STATIC_TWIN } from "./axe-map.js";
import { mdText } from "./md.js";
import { AXE_REMEDIATION, MSG_CATALOG, resolveRemediation } from "./messages.js";
import type { Correction, Finding, Lang } from "./types.js";

const PARTS = ["expected", "action", "check"] as const;
type Part = (typeof PARTS)[number];

// ---- is this text a correction? ----------------------------------------------------------
//
// NOT a list of forbidden sentences. The grammar and the audit's own vocabulary (« fix », « the
// reported non-conformity », « conforme au critère ») say nothing of one defect in particular: they
// are taken out, in both languages, and what is left is counted. Under two things said, the text
// would fit any defect. An action must also name something of the defect: a code name, a quoted text,
// a measure, or a word of the finding's own message, selector or markup.
//
//   refused   « Address the reported non-conformity. », « Corrigez l'élément cité », « Rendre la page
//             conforme au RGAA », « See WCAG 1.1.1 », « Fix `a.card` »
//   accepted  « Remove `aria-label` », « Ajouter sous le graphique un tableau de ses trois valeurs »

const GRAMMAR =
  /^(?:the|this|that|these|those|and|but|for|with|without|from|into|onto|over|under|its?|their|them|they|you|your|our|are|was|were|been|being|have|has|had|will|can|could|may|might|must|should|shall|not|each|every|all|any|some|one|when|where|which|who|what|how|than|then|there|here|also|only|such|same|other|after|before|once|now|anyone|everyone|les|des|une|aux|dans|pour|avec|sans|sur|sous|par|cette|cet|ces|ses|son|leurs?|votre|vos|notre|nos|est|sont|etre|soit|soient|ete|ont|avoir|peut|peuvent|pouvoir|doit|doivent|devoir|faut|que|qui|quoi|dont|elles?|ils?|lui|tout|tous|toutes?|chaque|plus|moins|tres|bien|comme|ainsi|alors|donc|car|puis|apres|avant|lors|quand|ici|meme|autres?|aucune?|encore|chacune?|afin|selon)$/;
const AUDIT =
  /^(?:non$|fix|correct|corrig|adress|address|resol|resou|solv|remed|repair|repar|handl|trait|improv|amelior|ensur|assur|veill|mak(?:e|es|ing)$|rend(?:re|ez|s|u|er|ered)?$|faire$|fait(?:es)?$|appl(?:y|ied|iqu)|need|besoin|necess|issue|problem|defect|defaut|anomal|nonconform|conform|complian|comply|compl(?:ies|ied)$|respect|violat|fail|echou|echec|pass(?:e|es|ed|ent)?$|meet|satisf|valid|accessib|a11y|standard|referenti|rgaa|wcag|eaa$|criteri|criter|critere|test|rule|regle|requir|exig|guideline|recommend|recommand|norm(?:e|es|ati\w+)?$|audit|report|rapport|signal|relev|find|found|constat|cit(?:e|ed|ee|es|ees)$|concern|element|page|site|user|utilisat|person|appropri|proper|adequat|adapt|suitabl|good$|best$|bonne|practic|pratiqu|see$|voir$|voyez$|refer|check|verif|controle|again$|longer$|run$|rerun|relanc|rejou|axe$|core$|ultra11y|tool|outil|follow|suiv|possible|work|fonctionn)/;

// A code span, a tag, an attribute, a quoted text, a measure: each names one precise thing.
const NAMED =
  /`[^`]+`|<\/?[a-z][^<>]*>|\b(?:aria|data)-[a-z]+\b|\b[a-z-]+="[^"]*"|«[^»]+»|“[^”]+”|"[^"]+"|\b\d+(?:[.,]\d+)?\s?(?::\s?1\b|(?:px|r?em|ms|s)\b|%)/gi;

const plain = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const words = (s: string): string[] => (plain(s).match(/[a-z][a-z0-9]{2,}/g) ?? []).filter((w) => !GRAMMAR.test(w) && !AUDIT.test(w));
/** « valeurs » and « valeur », « links » and « link »: the same word of the same defect. */
const stem = (w: string): string => w.slice(0, 5).replace(/s$/, "");

/** What a text says beyond the grammar and the audit's own vocabulary. */
function said(text: string): { named: string[]; words: Set<string> } {
  const bare = text.replace(/https?:\/\/\S+/gi, " ");
  // « fix the "reported issue" » and `WCAG 1.1.1` name nothing: a quote counts for what it holds.
  const named = (bare.match(NAMED) ?? []).filter((n) =>
    /^[`<]/.test(n) ? !/^`\s*(?:wcag|rgaa|\d)/i.test(n) : /\d/.test(n) || /[=-]/.test(n) || words(n).length > 0,
  );
  return { named, words: new Set(words(bare.replace(NAMED, " ")).map(stem)) };
}

const wouldFitAnyDefect = (text: string): boolean => {
  const s = said(text);
  return new Set(s.named.map(plain)).size + s.words.size < 2;
};

function pointsAt(action: string, f: Pick<Finding, "message" | "snippet"> & { selector?: string }): boolean {
  const s = said(action);
  if (s.named.length) return true;
  const evidence = new Set(words(`${f.message} ${f.selector ?? ""} ${f.snippet}`).map(stem));
  return [...s.words].some((w) => evidence.has(w));
}

export type CorrectionReading =
  | { correction: Correction }
  /** `missing`: none was given. `incomplete`: a part is absent. `generic`: a part would fit any defect. */
  | { refused: "missing" | "incomplete" | "generic"; parts: Part[] };

/** The correction an adjudicator proposed, when it is one. Never a reason to refuse the finding. */
export function readCorrection(raw: unknown, f: { message?: string; selector?: string; snippet?: string }): CorrectionReading {
  if (raw === undefined || raw === null || raw === "") return { refused: "missing", parts: [] };
  const given = typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const part = (p: Part): string => (typeof given[p] === "string" ? (given[p] as string).replace(/\s+/g, " ").trim() : "");
  const correction: Correction = { expected: part("expected"), action: part("action"), check: part("check") };
  const absent = PARTS.filter((p) => !correction[p]);
  if (absent.length) return { refused: "incomplete", parts: absent };
  const evidence = { message: String(f.message ?? ""), snippet: String(f.snippet ?? ""), ...(f.selector ? { selector: String(f.selector) } : {}) };
  const generic = PARTS.filter(
    (p, i) =>
      wouldFitAnyDefect(correction[p]) ||
      (p === "action" && !pointsAt(correction.action, evidence)) ||
      // One sentence written twice says one thing.
      PARTS.slice(0, i).some((q) => plain(correction[q]) === plain(correction[p])),
  );
  return generic.length ? { refused: "generic", parts: generic } : { correction };
}

// ---- what the documents print ------------------------------------------------------------

export interface Fix {
  /** `rule`: the engine's own remediation. `correction`: the adjudicator's, whole. `review`: no
   *  reliable correction is known, and a person is asked for one. */
  kind: "rule" | "correction" | "review";
  text: string;
  /** The same in a table cell. */
  short: string;
}

const L = {
  fr: {
    expected: "Résultat attendu",
    check: "Vérifier",
    review: "À définir par une personne",
    none: (where: string, test: string) => `aucune correction sûre n'est établie pour ${where}${test ? ` (test ${test})` : ""}. Questions : `,
    questions: [
      "que doit percevoir ou pouvoir faire l'utilisateur à cet endroit ?",
      "Quel changement de cet élément le permet, sans répéter ce qui est déjà annoncé ni placer une commande dans une autre ?",
      "Comment le constater sur la page ?",
    ],
    more: (n: number) => ` et ${n} autre(s)`,
    here: "ce défaut",
  },
  en: {
    expected: "Expected result",
    check: "Check",
    review: "To be defined by a person",
    none: (where: string, test: string) => `no reliable correction is established for ${where}${test ? ` (test ${test})` : ""}. Questions: `,
    questions: [
      "what should the user perceive or be able to do here?",
      "Which change to this element allows it, without repeating what is already announced or placing one control inside another?",
      "How can it be seen on the page?",
    ],
    more: (n: number) => ` and ${n} more`,
    here: "this defect",
  },
} as const;

/** What has to be settled first, by subject: RGAA criteria on one side, success criteria on the other. */
const FIRST_QUESTION: { of: RegExp; fr: string; en: string }[] = [
  {
    of: /^(?:1\.\d+|1\.1\.1)$/,
    fr: "l'information de l'image est-elle déjà donnée à côté d'elle, et sinon, quel texte la rend en entier ?",
    en: "is the information of the image already given next to it, and if not, which text gives all of it?",
  },
  {
    of: /^(?:6\.\d+|2\.4\.(?:4|9))$/,
    fr: "un autre lien voisin mène-t-il à la même adresse, et quel intitulé unique dit la destination ?",
    en: "does another link beside it lead to the same address, and which single name says where it goes?",
  },
  {
    of: /^(?:7\.1|11\.9|4\.1\.2)$/,
    fr: "quels nom, rôle et état la commande doit-elle annoncer, et un élément HTML natif les donne-t-il ?",
    en: "which name, role and state should the control announce, and does a native HTML element give them?",
  },
  {
    of: /^(?:8\.[3478]|3\.1\.[12])$/,
    fr: "ce texte doit-il être traduit, ou est-il bien écrit dans une autre langue, qui reste à déclarer ?",
    en: "should this text be translated, or is it rightly written in another language, still to be declared?",
  },
];

const LOCATED_MAX = 3;

const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];
const ended = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`);

function correctionFix(c: Correction, lang: Lang): Fix {
  const t = L[lang];
  const colon = lang === "fr" ? " :" : ":";
  return { kind: "correction", text: `${ended(c.action)} ${t.expected}${colon} ${ended(c.expected)} ${t.check}${colon} ${ended(c.check)}`, short: c.action };
}

/** One question for the defects of one test, whatever their number. */
function reviewFix(findings: Finding[], lang: Lang): Fix {
  const t = L[lang];
  const { criteriaId, normativeRef } = findings[0]!;
  const places = uniq(findings.map((f) => f.selectorHint || (f.file && `${f.file}:${f.line}`)).filter(Boolean));
  const where = places.length
    ? `${places
        .slice(0, LOCATED_MAX)
        .map((p) => `\`${p.replaceAll("`", "'")}\``)
        .join(", ")}${places.length > LOCATED_MAX ? t.more(places.length - LOCATED_MAX) : ""}`
    : t.here;
  const first = FIRST_QUESTION.find((q) => q.of.test(criteriaId))?.[lang];
  const [result, ...rest] = t.questions;
  const questions = [...(first ? [first, result.charAt(0).toUpperCase() + result.slice(1)] : [result]), ...rest].join(" ");
  return { kind: "review", text: `${t.review}${lang === "fr" ? " :" : ":"} ${t.none(where, normativeRef ?? "")}${questions}`, short: t.review };
}

/** The remediation of the engine's rule that asks what another instrument asked, when there is one
 *  and its wording depends on nothing measured. */
function ruleText(ruleId: string, lang: Lang): string | undefined {
  const twins = ruleId.startsWith("axe:") ? AXE_STATIC_TWIN[ruleId.slice(4)] : ruleId.startsWith("dyn-") ? PROBE_STATIC_TWIN[ruleId.slice(4)] : [ruleId];
  const own = ruleId.startsWith("axe:") ? AXE_REMEDIATION[ruleId.slice(4)]?.[lang] : undefined;
  if (own) return own;
  const texts = uniq((twins ?? []).flatMap((id) => MSG_CATALOG[id]?.remediation[lang] ?? []).filter((r) => r.length === 0));
  return texts.length === 1 ? texts[0]!({}) : undefined;
}

/** A rule of axe-core or a probe that says what it measured and not what to change. */
const unworded = (f: Finding): boolean => f.msg?.id === "dyn-remediation";

/** The correction one finding carries, or nothing. */
function fixOf(f: Finding, lang: Lang): Fix | undefined {
  if (f.correction) return correctionFix(f.correction, lang);
  const said = f.ruleId.startsWith("agent:")
    ? // The engine or axe-core found the same defect on the same element: its correction holds.
      f.proofs?.map((p) => ruleText(p.ruleId, lang)).find((t) => t !== undefined)
    : unworded(f)
      ? ruleText(f.ruleId, lang)
      : resolveRemediation(f, lang);
  return said ? { kind: "rule", text: said, short: said } : undefined;
}

/** WHAT TO DO ABOUT THESE FINDINGS, each thing once: the corrections that are known, then one
 *  question per test for the defects that have none. A recommendation without a correction asks
 *  nothing: its own sentence is the advice. */
export function fixesOf(findings: readonly Finding[], lang: Lang): Fix[] {
  const known = new Map<string, Fix>();
  const open = new Map<string, Finding[]>();
  const unsaid: [Finding, string][] = [];
  for (const f of findings) {
    const fix = fixOf(f, lang);
    if (fix) known.set(fix.text, known.get(fix.text) ?? fix);
    else if (!f.advisory) unsaid.push([f, `${f.criteriaId}|${f.normativeRef ?? ""}`]);
  }
  for (const [f, key] of unsaid) {
    // The same criterion already says what to change: a second instrument adds no question to it.
    if (unworded(f) && known.size) continue;
    const list = open.get(key);
    if (list) list.push(f);
    else open.set(key, [f]);
  }
  return [...known.values(), ...[...open.values()].map((list) => reviewFix(list, lang))];
}

/** The corrections under their label, in Markdown: on its line when they are short or alone, as a
 *  list when one of them has its result and its check to give. */
export function fixLines(label: string, fixes: readonly Fix[]): string[] {
  if (!fixes.length) return [];
  const short = fixes.length === 1 ? fixes : fixes.filter((f) => f.kind === "rule");
  const rest = fixes.filter((f) => !short.includes(f));
  return [`**${label}** : ${short.map((f) => mdText(f.text)).join(" ; ")}`.trimEnd(), ...(rest.length ? ["", ...rest.map((f) => `- ${mdText(f.text)}`)] : [])];
}
