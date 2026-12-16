// FORM ERRORS (#262): which errors of entry a journey provoked in a form, and what the form then said.
//
// RGAA 11.10 asks seven questions, in two moments, and 11.11 two more:
//
//   before validation  11.10.1  a mandatory field says so, in a visible text that names it or by `required`
//                      11.10.2  one that has the attribute says it in its label, or in a linked passage
//                      11.10.5  a mandatory type or format is told beside the field, or tied to it
//   after validation   11.10.3  a field left empty: the visible error names it, or aria-invalid="true"
//                      11.10.4  with aria-invalid: the error is in its label, or in a linked passage
//                      11.10.6  a wrong format: the visible error names the field, or aria-invalid="true"
//                      11.10.7  with aria-invalid: the format is told in its label, or in a linked passage
//   the help           11.11.1  the error suggests the type and the format, where it is needed
//                      11.11.2  the error gives an example of the value expected, where it is needed
//
// A `required` attribute or an empty live region says nothing of the second moment: no error, no proof.
//
// MEASURED: the fields left empty or refused, the texts that appeared and what ties them to a field.
// SUPPOSED, off words: that a text is an error, that it tells a format, that it gives an example.
// NEVER CHARGED: a server that fails, a request that was held back, a scenario nobody ran. Each is said
// to be missing, and the tests it would have answered stay open.
import { controlsByForm, formOf, isEntry, isForm, isSearchForm, shapeIn } from "./forms.js";
import { type El, ancestors, attr, descendants, textContent } from "./parse/html.js";
import { messageKind } from "./status-messages.js";
import type { ContextObservation, FormField, FormObservation, FormText } from "./types.js";

/** The three ways to make a form say that something is wrong. */
export const SCENARIOS = ["empty", "format", "server"] as const;
export type Scenario = (typeof SCENARIOS)[number];

/** Did the application itself fail, or was it kept from answering? What it says then is about the
 *  service, and no error of entry. */
export const isServiceFailure = (o: FormObservation): boolean => o.sent === "held" || !!o.unanswered || (o.status ?? 0) >= 500;

/** The texts that came with the refusal. One that came with none (a counter, the strength of a
 *  password) is no error, unless its words say so. */
export const errorsOf = (f: FormField): FormText[] => {
  // A help the page shows on the focus, or that a button opens, refuses nothing. Sending the form is another
  // matter: what it shows then is its answer.
  const said = (f.said ?? []).filter((t) => !t.revealed || f.invalid || f.native || f.marked || messageKind(t) === "error");
  return f.invalid || f.breaks || f.marked || (f.empty && f.required) ? said : said.filter((t) => messageKind(t) === "error");
};
/** The form shows that this field is refused: by a text, a state, the browser's own message, or only by
 *  the way it looks. */
export const isRefused = (f: FormField): boolean => !!f.invalid || !!f.native || !!f.marked || errorsOf(f).length > 0;

/** The texts away from the fields that may tell of an error: « Courriel envoyé » names one and refuses nothing. */
const told = (o: FormObservation): NonNullable<FormObservation["errors"]> =>
  (o.errors ?? []).filter((e) => !["result", "progress"].includes(messageKind(e) ?? ""));
const named = (o: FormObservation, f: FormField): string[] =>
  told(o)
    .filter((e) => e.names?.includes(f.selector))
    .map((e) => e.text);
/** A text alone, when the service failed, may be about the service. */
const inTrouble = (o: FormObservation, f: FormField): boolean =>
  f.kept ? false : isServiceFailure(o) ? !!(f.invalid || f.native || f.marked) : isRefused(f) || named(o, f).length > 0;

/** Mandatory, sent empty, and perhaps nothing to say so. */
const leftEmpty = (o: FormObservation, f: FormField): boolean => !o.typed && !!f.empty && !!f.required;

/** One message for the whole form, tied to no field and naming none. The entry was refused all the same:
 *  what the message is about is read off what was sent. */
const refusedWhole = (o: FormObservation): boolean => !o.typed && !isServiceFailure(o) && unnamed(o).some((text) => messageKind({ text }) === "error");
const refused = (o: FormObservation, f: FormField): boolean => inTrouble(o, f) || (refusedWhole(o) && (leftEmpty(o, f) || (!f.empty && !!f.breaks)));

/** Words about the entry, and words about the service, the session or the consent: what comes at the same
 *  moment as an error of the field may be about something else. */
const OF_ENTRY = /\bchamps?\b|saisi|renseign|rempli|compl[ée]t|format|\bfields?\b|\bentr(?:y|ies)\b|\bfill|\benter\b/i;
const OF_SERVICE =
  /cookie|consent|r[ée]seau|connexion|connect[ée]|hors ligne|serveur|\bservice|\bsession|brouillon|sauvegard|enregistrement|charg(?:er|ement|é)|notification|network|connection|offline|\bserver|\bdraft|autosav|\bsav(?:e|ing)\b|\bload/i;

/** Does a text away from the fields say that an entry is refused? Read off its words: a counter, a saved
 *  draft, a notice or a service that fails do not. */
export function refusesEntry(e: { text: string; error?: true }): boolean {
  const kind = messageKind({ text: e.text });
  if (kind === "error") return OF_ENTRY.test(e.text) || !OF_SERVICE.test(e.text);
  return kind === undefined && !!e.error && OF_ENTRY.test(e.text);
}

/** The errors shown as a field was left that name no field, when that field has none of its own. The moment
 *  alone relates them to it: an observation, for whoever judges. One that was there before may be about any
 *  other field, and is told only when none has its own. */
export function farErrors(o: FormObservation): NonNullable<FormObservation["errors"]> {
  const own = (f: FormField): boolean => errorsOf(f).length > 0 || !!f.native || named(o, f).length > 0;
  const left = o.fields.filter((f) => f.left);
  if (!o.typed || !left.length || left.some(own)) return [];
  return (o.errors ?? []).filter((e) => !e.names?.length && refusesEntry(e) && !(e.before && o.fields.some(own)));
}
/** The field just left, by its name. */
export const leftNames = (o: FormObservation): string =>
  o.fields
    .filter((f) => f.left)
    .map((f) => f.name)
    .join(", ");

/** One such error, as whoever judges reads it. */
export const describeFar = (o: FormObservation, e: NonNullable<FormObservation["errors"]>[number]): string => {
  const invalid = o.fields.some((f) => f.left && f.invalid);
  return [
    `"${e.text}" ${e.before ? "was already there" : "appeared"} as the focus left ${leftNames(o)}`,
    "it stands away from the fields, holds the label of none (names no field), and NOTHING ties it to the one just left",
    invalid ? 'that field has aria-invalid="true"' : 'that field has no aria-invalid="true"',
    ...(e.before ? ["the probes had gone through every field before: another one may have shown it"] : []),
    "whether it is an error of that field, and lets one tell which field is wrong (11.10.3, .6), is for you to tell",
  ].join("; ");
};

/** A value was sent, and it is that one. A field drawn again that cannot be told from the others answers
 *  neither scenario. */
const wrongValue = (f: FormField): boolean => !f.empty && !f.unmatched;

/** What an action provoked: `empty`, a mandatory field left empty and refused; `format`, a value refused. */
export function provoked(o: FormObservation): Scenario[] {
  const bad = o.fields.filter((f) => refused(o, f));
  const out: Scenario[] = [];
  if (bad.some((f) => f.empty)) out.push("empty");
  if (bad.some(wrongValue) || (!bad.length && refusedWhole(o) && !o.fields.some((f) => f.unmatched))) out.push("format");
  if (o.sent !== "held" && (o.status ?? 0) >= 400) out.push("server");
  return out;
}

/** The names the collection knows them by (src/collection.ts): `error:empty` answers 11.10.3 and .4,
 *  `error:format` .6 and .7, `error:help` 11.11, which an empty field answers only where no field of
 *  the form expects a format. */
export function errorEvents(o: FormObservation): string[] {
  const on = provoked(o);
  const shown = [...on.filter((s) => s !== "server"), ...(on.includes("server") && o.errors?.length ? ["server"] : [])];
  const help = on.includes("format") || (on.includes("empty") && !o.fields.some((f) => f.format));
  return [...shown, ...(help ? ["help"] : [])].map((s) => `error:${s}`);
}

// ---- the forms that still have to be tried -------------------------------------------------------

const TYPED = /^(?:email|url|number|date|month|week|time|datetime-local)$/i;
const LIMITS = ["pattern", "minlength", "min", "max"];
const MANDATORY = /\*|obligatoire|\brequis|\brequired\b|mandatory/i;

/** The forms that can refuse an entry, by what their markup and their words say: those an audit has to
 *  make fail once. A form that shows no sign of it is not listed, which proves nothing about it. A search
 *  is not either (src/forms.ts). */
export function formsToFail(elements: readonly El[]): El[] {
  const byId = new Map<string, El>();
  for (const e of elements) {
    const id = attr(e, "id");
    if (id && !byId.has(id)) byId.set(id, e);
  }
  const owned = controlsByForm(elements, { byId });
  /** What a text is the label of. */
  const labelled = (label: El): El | undefined => {
    const id = attr(label, "for");
    return id === undefined ? descendants(label).find((e) => /^(?:input|select|textarea)$/.test(e.tag)) : byId.get(id);
  };
  const texts = elements.filter((e) => /^(?:label|legend|p)$/.test(e.tag) && MANDATORY.test(textContent(e)));
  return elements.filter(isForm).filter((form) => {
    const own = owned.get(form) ?? [];
    if (isSearchForm(shapeIn(form, own))) return false;
    const fields = own.filter((e) => /^(?:input|select|textarea)$/.test(e.tag) && isEntry({ tag: e.tag, type: (attr(e, "type") ?? "").toLowerCase() }));
    return (
      fields.some(
        (e) =>
          attr(e, "required") !== undefined ||
          attr(e, "aria-required") === "true" ||
          TYPED.test(attr(e, "type") ?? "") ||
          LIMITS.some((a) => attr(e, a) !== undefined),
      ) ||
      // The words about a field go with it, whatever form they stand in.
      (fields.length > 0 &&
        texts.some((t) => {
          const field = t.tag === "label" ? labelled(t) : undefined;
          const owner = field && formOf(field, { byId });
          return owner ? owner === form : ancestors(t).includes(form);
        }))
    );
  });
}

// ---- what was run, and what was not --------------------------------------------------------------

export interface FormScenarios {
  selector: string;
  /** Field names, by scenario; `server` has none. */
  run: Partial<Record<Scenario, string[]>>;
  left: Partial<Record<Scenario, string[]>>;
  /** A request of the form was held back: what the server would have said is unknown. */
  held?: true;
}

const unique = (xs: string[]): string[] => [...new Set(xs)];

/** Every observation of one form, over the steps of one or several journeys, as scenarios. The forms are
 *  those of one page (`byPage`, src/acted-pages.ts): another page may hold one of the same id. */
export function scenariosOf(observed: readonly FormObservation[]): FormScenarios[] {
  return unique(observed.map((o) => o.selector)).map((selector) => {
    const own = observed.filter((o) => o.selector === selector);
    const all = own.flatMap((o) => o.fields);
    const bad = own.flatMap((o) => o.fields.filter((f) => refused(o, f)));
    const names = (fs: FormField[]): string[] => unique(fs.map((f) => f.name));
    const empty = names([...bad.filter((f) => f.empty), ...own.flatMap((o) => o.fields.filter((f) => leftEmpty(o, f)))]);
    const format = names(bad.filter(wrongValue));
    const wrong = own.some((o) => provoked(o).includes("format"));
    const server = own.some((o) => provoked(o).includes("server"));
    const lacks = (scenario: string[], fs: FormField[]): string[] => names(fs).filter((n) => !scenario.includes(n));
    const left = {
      empty: lacks(
        empty,
        all.filter((f) => f.required),
      ),
      format: lacks(
        format,
        all.filter((f) => f.format),
      ),
    };
    return {
      selector,
      run: { ...(empty.length ? { empty } : {}), ...(wrong ? { format } : {}), ...(server ? { server: [] } : {}) },
      left: { ...(left.empty.length ? { empty: left.empty } : {}), ...(left.format.length ? { format: left.format } : {}), ...(server ? {} : { server: [] }) },
      ...(own.some((o) => o.sent === "held") ? { held: true as const } : {}),
    };
  });
}

const WORDS = {
  en: {
    empty: "mandatory field left empty",
    format: "wrong format",
    server: "error answered by the server",
    run: "run",
    left: "NOT run",
    none: "none",
    held: "a request was held back (the journey does not authorise it): what the server would answer is unknown",
  },
  fr: {
    empty: "champ obligatoire laissé vide",
    format: "format invalide",
    server: "erreur renvoyée par le serveur",
    run: "joués",
    left: "NON joués",
    none: "aucun",
    held: "une requête a été retenue (le parcours ne l'autorise pas) : la réponse du serveur est inconnue",
  },
};

export function describeScenarios(s: FormScenarios, lang: "fr" | "en"): string {
  const w = WORDS[lang];
  const list = (of: FormScenarios["run"]): string =>
    SCENARIOS.filter((k) => of[k])
      .map((k) => w[k] + (of[k]!.length ? ` (${of[k]!.join(", ")})` : ""))
      .join(", ") || w.none;
  const colon = lang === "fr" ? " :" : ":";
  return `${w.run}${colon} ${list(s.run)} ; ${w.left}${colon} ${list(s.left)}${s.held ? ` ; ${w.held}` : ""}`;
}

// ---- one field, as whoever judges reads it -------------------------------------------------------

const TIES: Record<FormText["in"], string> = {
  label: "in its <label>",
  legend: "in the <legend> of its group",
  labelledby: "in the passage aria-labelledby names",
  description: "in the passage aria-describedby names",
  errormessage: "tied by aria-errormessage alone, which 11.10 does not name",
  beside: "beside it, tied to NOTHING",
};
const quoted = (t: FormText): string => `"${t.text}" (${TIES[t.in]}${t.hidden ? ", HIDDEN" : ""})`;

/** Words that tell a type or a format, and words that give an example: a hint, never a verdict. */
const TELLS_FORMAT =
  /format|au moins|au plus|entre \d|caractères|chiffres|lettres|majuscule|\bj{1,2}\/m{1,2}|adresse (?:e-?mail|électronique|de courriel)|e-?mail address|at least|at most|between \d|characters|digits|letters|\bd{1,2}\/m{1,2}|\bm{1,2}\/d{1,2}|yyyy|aaaa|nombre|number|date|url/i;
const GIVES_EXAMPLE = /exemple|\bex\. ?:?|par ex|\be\.g\.|example|such as|\S+@\S+\.\S+|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|https?:\/\/\S/i;
export const tellsFormat = (text: string): boolean => TELLS_FORMAT.test(text);
export const givesExample = (text: string): boolean => GIVES_EXAMPLE.test(text);

const UNMATCHED = "the page drew the form again: whether it was sent empty or with a wrong value is NOT KNOWN";
const kindOf = (f: FormField): string => `${f.name} (${f.format ?? f.kind})`;
const asked = (f: FormField): string =>
  f.required === "attribute" ? "required by attribute" : f.required === "text" ? "mandatory by its words only, no required attribute" : "not said mandatory";

/** One field after an action: what it said before the validation, then what it says after it. Only a
 *  field that is refused, or mandatory and left empty, has an « after ». */
export function describeField(o: FormObservation, f: FormField): string {
  const errors = errorsOf(f);
  const by = named(o, f);
  const after = [
    ...(f.invalid ? ['aria-invalid="true"'] : ['no aria-invalid="true"']),
    ...errors.map((t) => `error ${quoted(t)}`),
    ...by.map((t) => `error "${t}" (elsewhere in the form, NAMES the field)`),
    ...(f.native ? [`the browser's own message "${f.native}"`] : []),
    ...(f.marked && !errors.length && !by.length && !f.native ? [`only its LOOK changed: ${f.marked}`] : []),
    ...(!errors.length && !by.length && !f.native ? ["NO error text for this field"] : []),
    ...(f.said ?? [])
      .filter((t) => t.revealed && !errors.includes(t))
      .map((t) => `${quoted(t)} hidden until now and shown with nothing sent: a help, unless its words tell you otherwise`),
    ...(f.focused ? ["it has the focus"] : []),
  ];
  return [
    `field ${kindOf(f)}, ${f.unmatched ? `refused, ${UNMATCHED}` : f.empty ? "LEFT EMPTY (11.10.3, .4)" : "VALUE REFUSED (11.10.6, .7)"}`,
    `BEFORE (11.10.1, .2, .5): ${[asked(f), ...(f.told ?? []).map((t) => `told ${quoted(t)}`)].join(", ")}`,
    `AFTER: ${after.join(", ")}`,
  ].join("; ");
}

/** The help an error gives, for 11.11 alone: what the messages suggest, whatever ties them. */
export function describeHelp(o: FormObservation, f: FormField): string {
  const texts = unique([...errorsOf(f).map((t) => t.text), ...named(o, f), ...(f.native ? [f.native] : [])]);
  const yes = (v: boolean): string => (v ? "yes" : "no");
  return [
    `error on ${kindOf(f)}, ${f.unmatched ? UNMATCHED : f.empty ? "left empty" : "value refused"}`,
    texts.length
      ? texts.map((t) => `"${t}"`).join(" + ") + (f.native ? " (the browser's own message counts: technical note)" : "")
      : "NO error text, so no suggestion",
    ...(texts.length
      ? [`seems to suggest a type or format (11.11.1)? ${yes(texts.some(tellsFormat))}`, `to give an example (11.11.2)? ${yes(texts.some(givesExample))}`]
      : []),
    ...(f.told?.length ? [`told before: ${f.told.map((t) => `"${t.text}"`).join(", ")}`] : []),
  ].join("; ");
}

/** The fields an action left refused, or mandatory and empty with nothing to say so. */
export const troubled = (o: FormObservation): FormField[] => o.fields.filter((f) => refused(o, f) || leftEmpty(o, f));

/** What the annex says of the fields an action left refused: their names, and whether a text says why. */
export const refusedFields = (o: FormObservation): string[] => [
  ...o.fields
    .filter((f) => refused(o, f))
    .map((f) => {
      const text = errorsOf(f)[0]?.text ?? named(o, f)[0] ?? f.native;
      return text ? `${f.name} (« ${text} »)` : `${f.name} (—)`;
    }),
  ...(refusedWhole(o) ? unnamed(o).map((text) => `« ${text} »`) : []),
];

/** The texts that tell of an error and name no field: « 2 erreurs dans le formulaire ». */
export const unnamed = (o: FormObservation): string[] =>
  told(o)
    .filter((e) => !e.names?.length)
    .map((e) => e.text);

export const formsOf = (contexts: readonly ContextObservation[] | undefined): FormObservation[] => (contexts ?? []).flatMap((o) => o.form ?? []);
