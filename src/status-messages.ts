// STATUS MESSAGES (#257): what an action made the page say, and how that text is exposed.
//
// Glossary: « Un message de statut informe l'utilisateur d'un changement de contenu dans la page sans
// interrompre son activité principale (il n'y a pas de changement de contexte par exemple un
// repositionnement du focus sur le message) ». RGAA 7.5 asks three questions, one per kind of message,
// and the method gives each its own equivalents:
//
//   7.5.1  a result, a success, a state   role="status", or aria-live="polite" + aria-atomic="true"
//   7.5.2  a suggestion, an error         role="alert", or aria-live="assertive" + aria-atomic="true"
//   7.5.3  a progress                     role="log", "progressbar" or "status", or aria-live="polite"
//
// MEASURED: that the text appeared, after which action, where, inside which region, whether that
// region was there before it, whether the focus went to it.
// SUPPOSED: its kind, read off its words. It orients whoever judges and decides nothing.
// NEVER CLAIMED: that a screen reader spoke it. The accessibility tree says what is exposed, and
// only a real reader says the rest. A region nothing was ever written in says nothing at all.
import type { ActionMessage } from "./types.js";

export type MessageKind = "result" | "error" | "progress";
export const KIND_TEST: Record<MessageKind, string> = { result: "7.5.1", error: "7.5.2", progress: "7.5.3" };

/** What messages say, French and English, tried in this order: « Aucun résultat » is a result even
 *  when advice follows it, and « Erreur : 3 champs » an error although it counts. */
const SAYS: readonly [MessageKind, RegExp][] = [
  [
    "progress",
    /^(?:chargement|loading|uploading|sending|searching)\b|^\S+(?: \S+){0,3} en cours\b|patient(?:ez|er)|please wait|in progress|\b\d{1,3} ?%|(?:étape|\bstep) \d+ (?:sur|of)\b/i,
  ],
  ["result", /\b(?:aucun|no|zero|0) (?:[\p{L}]+ )?(?:résultat|result|match|réponse)/iu],
  [
    "error",
    /erreur|échec|échou|invalide|incorrect|obligatoire|manquant|impossible|n['’]a(?: pas|ient pas)? (?:pas )?pu|veuillez|merci de (?:renseigner|saisir|compléter|remplir|corriger|vérifier|indiquer|choisir|sélectionner)|\brequise?s?\b|vouliez-vous|essayez|\berrors?\b|fail(?:ed|ure)|invalid|\brequired\b|\bmissing\b|unable to|could ?n['o]t|please (?:enter|check|select|choose|correct|fill|try)|did you mean|try (?:another|again)/i,
  ],
  [
    "result",
    /\b\d+ (?:[\p{L}'’-]+ ){0,3}(?:résultat|result|élément|item|document|produit|product|offre|réponse|fiche|ligne|page|match)|résultat|(?:enregistr|sauvegard|envoy|ajout|supprim|modifi|copi|valid|confirm|appliqu|annul|tri|filtr)ée?s?(?!\p{L})|mis(?:e|es)? à jour|succ[èe]s|merci\b|thank you|\b(?:saved|sent|added|removed|deleted|updated|copied|applied|sorted|filtered|submitted|completed)\b/iu,
  ],
];

/** The kind a message looks like; undefined when its words say nothing. */
export function messageKind(m: Pick<ActionMessage, "text" | "progress">): MessageKind | undefined {
  return m.progress ? "progress" : SAYS.find(([, says]) => says.test(m.text))?.[0];
}

/** Inserted text that may be anything (a panel that opens, a paragraph beside a list) is a message
 *  only when its words say so. */
export const isMessage = (m: ActionMessage): boolean => !!m.region || !m.unsure || messageKind(m) !== undefined;

/** Does what holds it match what 7.5.1, 7.5.2 or 7.5.3 asks of that kind? `implicit`: through the
 *  role an element has by itself (`<output>`, `<progress>`), where the tests name the attribute. */
export function exposes(m: ActionMessage, kind: MessageKind): "role" | "equivalent" | "implicit" | "no" {
  const r = m.region;
  // aria-live="off" silences whatever the role implies.
  if (!r || r.hidden || r.live === "off") return "no";
  const atomic = r.atomic === "true";
  const roles = { result: ["status"], error: ["alert"], progress: ["log", "progressbar", "status"] }[kind];
  if (r.role !== undefined) return roles.includes(r.role) ? "role" : "no";
  if (r.live === "polite" && (kind === "progress" || (kind === "result" && atomic))) return "equivalent";
  if (r.live === "assertive" && kind === "error" && atomic) return "equivalent";
  return (r.tag === "output" && kind !== "error") || (r.tag === "progress" && kind === "progress") ? "implicit" : "no";
}

/** Nothing would carry it to a screen reader: no region, or one that is silenced or hidden. */
export const isSilent = (m: ActionMessage): boolean => !m.region || !!m.region.hidden || m.region.live === "off";

/** A message 4.1.3 and 7.5 are charged with. A text whose words say no kind is not one for sure: whoever
 *  judges reads it, and nothing is charged. The focus moved onto it is a change of context, which the
 *  glossary sets apart, and an error shown in a form is 3.3.1's finding (`errorUnassociated`). The same
 *  text said beside it in a region is how many pages announce it: that one is carried. */
export const isUnannounced = (m: ActionMessage, all: readonly ActionMessage[] = []): boolean =>
  isSilent(m) &&
  !m.focused &&
  !m.error &&
  messageKind(m) !== undefined &&
  !all.some((x) => !isSilent(x) && (x.text.includes(m.text) || m.text.includes(x.text)));

/** Which of the three tests an observed text can speak for: its own, or none when nothing tells which
 *  kind of message it is, or that it is one. */
export const messageTests = (m: Pick<ActionMessage, "text" | "progress">): string[] => {
  const kind = messageKind(m);
  return kind ? [KIND_TEST[kind]] : [];
};

/** What announces it: `role="status"`, `aria-live="polite"`, `<output>`. */
export const regionName = ({ region: r }: ActionMessage): string => (!r ? "" : r.role ? `role="${r.role}"` : r.live ? `aria-live="${r.live}"` : `<${r.tag}>`);

const NAMES: Record<MessageKind, string> = { result: "a result or a state", error: "an error or a suggestion", progress: "a progress" };
const ASKS: Record<MessageKind, string> = {
  result: 'role="status", or aria-live="polite" with aria-atomic="true"',
  error: 'role="alert", or aria-live="assertive" with aria-atomic="true"',
  progress: 'role="log", "progressbar" or "status", or aria-live="polite"',
};

/** One message as the judge reads it. No timing: it changes from run to run, and stays in the record. */
export function describeMessage(m: ActionMessage): string {
  const kind = messageKind(m);
  const r = m.region;
  const held = !r
    ? "in NO live region"
    : `in <${r.tag}${r.role ? ` role="${r.role}"` : ""}${r.live ? ` aria-live="${r.live}"` : ""}${r.atomic ? ` aria-atomic="${r.atomic}"` : ""}>${
        r.hidden
          ? ", which is hidden from assistive technology"
          : r.before
            ? ", there before it"
            : ", INSERTED with it: only a real reader says whether it is spoken"
      }`;
  const fits =
    kind &&
    { role: "yes", equivalent: "yes, by the equivalent", implicit: `only by the element's own role`, no: `NO, it asks for ${ASKS[kind]}` }[exposes(m, kind)];
  const parts = [
    `"${m.text}"`,
    held,
    kind ? `reads like ${NAMES[kind]} (${KIND_TEST[kind]}): form asked for? ${fits}` : "its kind is for you to tell: 7.5.1, 7.5.2 or 7.5.3",
    ...(m.focused ? ["the script moved the FOCUS onto it: a change of context, not a status message"] : []),
    ...(m.field ? [`tied to ${m.field}`] : []),
    ...(m.left ? [`shown as the focus left ${m.left}; names no field, tied to none`] : []),
    ...(m.gone ? ["gone when the state was captured"] : m.exposed === false ? ["NOT in the accessibility tree of this state"] : []),
  ];
  return parts.join("; ");
}
