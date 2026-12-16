// THE ROOT CAUSES BEHIND THE DEFECTS OF AN AUDIT (#268).
//
// A grid says which criteria fail, and one carousel makes five of them fail on every page that shows
// it: five entries to read and one component to fix. This module names that component, lists every
// defect it holds and proposes one plan for it.
//
// A VIEW, NEVER A VERDICT. It reads `finalVerdicts`, takes each defect into at most ONE group, and
// changes neither a status nor a count: grids, rates and per-criterion units never read it.
//
// What puts two defects together is a place: the same component (src/components.ts), the same
// component file, or the same element repeated by a template. Never two texts that read alike. Each
// group says which of these it rests on and how sure that is, and a person may confirm, split or
// merge it (`grouping` in `.ultra11yrc.json`).
import { createHash } from "node:crypto";
import { findingId } from "./baseline.js";
import { GENERATED_ID } from "./components.js";
import { fixesOf } from "./correction.js";
import { mdCode, mdName } from "./md.js";
import { pageResolver } from "./pages.js";
import { pageAddress } from "./same-page.js";
import { snapshotPageId } from "./snapshot.js";
import { finalVerdicts } from "./standards/derive.js";
import type { StandardId } from "./standards/index.js";
import type { AuditResult, ComponentRegion, Finding, GroupingDecision, Lang, PageScope, Severity } from "./types.js";
import { repoRelative } from "./util.js";

export type CauseKind = ComponentRegion["kind"] | "source" | "element";
export type CauseBasis = ComponentRegion["basis"] | "source" | "element";
/** `confirmed`: a person said so. The three others are the engine's. */
export type CauseConfidence = "confirmed" | "high" | "medium" | "low";

export interface CauseEntry {
  criteriaId: string;
  finding: Finding;
}

export interface RootCause {
  /** Stable from one run to the next: what a decision and a ticket title name. */
  id: string;
  kind: CauseKind;
  basis: CauseBasis;
  confidence: CauseConfidence;
  /** What a reader looks for: `section#une`, `src/Carousel.tsx`. */
  locator: string;
  label?: string;
  severity: Severity;
  /** The non-conformities, one entry per criterion that counts the defect. */
  defects: CauseEntry[];
  /** What the engine noticed in the same place and proves nothing by itself. Never counted. */
  signals: CauseEntry[];
  /** The criteria the defects make fail, in the standard's order. */
  criteria: string[];
  pages: PageScope[];
  states: PageScope[];
  /** The files the group was seen in: the only place there is when the audit has no page. */
  files: string[];
  facts?: ComponentRegion["facts"];
  /** The groups a person merged into this one. */
  merged: string[];
  decision?: GroupingDecision;
}

export interface CauseReport {
  causes: RootCause[];
  /** Groups a person split: their defects are only in the per-criterion detail. */
  split: { id: string; locator: string; decision: GroupingDecision }[];
  /** Decisions about a group this audit does not hold. */
  unknown: GroupingDecision[];
}

const SEV_RANK: Record<Severity, number> = { bloquant: 0, majeur: 1, mineur: 2 };
const KIND_RANK: Record<CauseKind, number> = { carousel: 0, dialog: 1, form: 2, source: 3, element: 4 };

// ---- where a defect is -------------------------------------------------------------------

const COMPONENT_FILE = /\.(?:[jt]sx|vue|svelte|astro)$/i;
// A route or a layout holds a whole page: two defects in it have nothing else in common.
const PAGE_FILE =
  /(?:^|\/)(?:(?:page|layout|template|error|loading|not-found|_app|_document|app)\.\w+$|(?:pages|views|routes)\/)|(?:Page|View|Screen|Layout)\.\w+$/i;

const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];

/** Each region with the one that holds it. Regions are elements, so one either holds another whole or
 *  does not touch it, and `componentRegions` lists them in document order. */
const nesting = new WeakMap<ComponentRegion[], number[]>();
function holdersOf(regions: ComponentRegion[]): number[] {
  let holders = nesting.get(regions);
  if (!holders) {
    holders = [];
    let open = -1;
    for (const [i, r] of regions.entries()) {
      while (open >= 0 && regions[open]!.end < r.end) open = holders[open]!;
      holders.push(open);
      open = i;
    }
    nesting.set(regions, holders);
  }
  return holders;
}

/** The innermost component around a finding. A form inside a dialog belongs to the dialog: opening,
 *  naming and leaving it are one piece of work. */
function regionOf(f: Finding, regions: ComponentRegion[] | undefined): ComponentRegion | undefined {
  if (!regions?.length) return undefined;
  const at = f.element?.start ?? f.sourceStart;
  // Without an offset, only the lines strictly between its two tags are surely inside.
  const startsBefore = (r: ComponentRegion): boolean => (at === undefined ? r.line < f.line : r.start <= at);
  const endsAfter = (r: ComponentRegion): boolean => (at === undefined ? f.line < r.endLine : at < r.end);
  let low = 0;
  for (let high = regions.length; low < high; ) {
    const middle = (low + high) >> 1;
    if (startsBefore(regions[middle]!)) low = middle + 1;
    else high = middle;
  }
  const holders = holdersOf(regions);
  let own: ComponentRegion | undefined;
  for (let i = low - 1; i >= 0; i = holders[i]!) {
    const r = regions[i]!;
    if (!endsAfter(r)) continue;
    own ??= r;
    if (own.kind !== "form" || r.kind === "dialog") return r;
  }
  return own;
}

/** The component file a finding is fixed in, when one is known. */
function componentFile(f: Finding): string | undefined {
  const fromCapture = f.origin?.sourceFile !== undefined && snapshotPageId(f.origin.capture) === undefined;
  const file = fromCapture ? f.origin!.sourceFile! : f.file;
  return COMPONENT_FILE.test(file) && !PAGE_FILE.test(file) ? file : undefined;
}

// What a page sets on the element for itself, and what a capture adds.
const OWN_TO_PAGE = /\s(?:style|data-u11y-[\w-]+|aria-current|tabindex)=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const IDENTIFYING = /\s(?:id|href|src|name)=(?:"([^"]+)"|'([^']+)'|([^\s"'>]+))/gi;

/** The opening tag of an element its attributes identify: `<a id="logo" href="/">`, never `<button>`. */
function identifiedTag(f: Finding): string | undefined {
  const tag = /^\s*(<[a-z][\w-]*(?:"[^"]*"|'[^']*'|[^"'>])*>)/i.exec(f.snippet ?? "")?.[1];
  if (!tag) return undefined;
  const values = [...tag.matchAll(IDENTIFYING)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
  return values.some((v) => v !== "#" && !GENERATED_ID.test(v)) ? tag.replace(OWN_TO_PAGE, "").replace(/\s+/g, " ") : undefined;
}

interface Place {
  key: string;
  kind: CauseKind;
  basis: CauseBasis;
  confidence: Exclude<CauseConfidence, "confirmed">;
  locator: string;
  label?: string;
  facts?: ComponentRegion["facts"];
}

function placeOf(f: Finding, audit: AuditResult, baseDir: string): Place | undefined {
  const source = componentFile(f);
  const region = regionOf(f, audit.scope.components?.[f.file] ?? audit.scope.components?.[f.origin?.capture ?? ""]);
  if (region)
    return {
      key: region.key,
      kind: region.kind,
      basis: region.basis,
      confidence: source ? "high" : region.basis === "declared" ? "medium" : "low",
      locator: region.locator,
      ...(region.label ? { label: region.label } : {}),
      ...(region.facts ? { facts: region.facts } : {}),
    };
  if (source) {
    const file = repoRelative(source, baseDir);
    return { key: `source|${file}`, kind: "source", basis: "source", confidence: "high", locator: file };
  }
  const tag = identifiedTag(f);
  return tag ? { key: `element|${tag}`, kind: "element", basis: "element", confidence: "medium", locator: f.selectorHint } : undefined;
}

const slug = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(-32)
    .replace(/^-+/, "");

function idFor(p: Place): string {
  const name = p.kind === "source" ? p.locator.replace(/^.*\//, "").replace(/\.\w+$/, "") : p.locator.replace(/^[\w-]+(?=[#.[])/, "");
  return [p.kind, slug(name), createHash("sha256").update(p.key).digest("hex").slice(0, 6)].filter(Boolean).join("-");
}

// ---- the groups --------------------------------------------------------------------------

const CONFIDENCE_RANK: Record<CauseConfidence, number> = { low: 0, medium: 1, high: 2, confirmed: 3 };

interface Draft {
  place: Place;
  defects: CauseEntry[];
  signals: CauseEntry[];
  merged: string[];
  decision?: GroupingDecision;
}

/** The components and repeated elements behind several defects, the heaviest first. */
export function rootCauses(audit: AuditResult, standard: StandardId, opts: { baseDir?: string } = {}): CauseReport {
  const verdicts = finalVerdicts(audit, standard);
  const order = new Map(verdicts.map((v, i) => [v.id, i]));
  const drafts = new Map<string, Draft>();
  const add = (list: "defects" | "signals", criteriaId: string, finding: Finding): void => {
    const place = placeOf(finding, audit, opts.baseDir ?? "");
    if (!place) return;
    const id = idFor(place);
    const draft = drafts.get(id) ?? { place, defects: [], signals: [], merged: [] };
    // Two captures of one component may differ in how well they identify it: the weaker one holds.
    if (CONFIDENCE_RANK[place.confidence] < CONFIDENCE_RANK[draft.place.confidence]) draft.place = { ...draft.place, confidence: place.confidence };
    draft[list].push({ criteriaId, finding });
    drafts.set(id, draft);
  };
  for (const v of verdicts) {
    for (const f of v.occurrences) add("defects", v.id, f);
    for (const f of v.status === "NC" ? v.recommendations : [...v.recommendations, ...(v.candidateFindings ?? [])]) add("signals", v.id, f);
  }

  for (const [id, d] of drafts) {
    const elsewhere = uniq([...d.defects, ...d.signals].map((e) => e.finding.file)).length > 1;
    // One defect is its own cause. An element is only a shared one when several documents repeat it.
    if (!d.defects.length || d.defects.length + d.signals.length < 2 || (d.place.kind === "element" && !elsewhere)) drafts.delete(id);
  }

  const { split, unknown } = applyDecisions(drafts, audit.scope.grouping ?? []);
  const resolver = pageResolver(audit);
  const causes = [...drafts].map(([id, d]): RootCause => {
    const entries = [...d.defects, ...d.signals];
    const seen = new Set(entries.flatMap((e) => resolver.pageOf(e.finding)?.id ?? []));
    const shown = resolver.pages.filter((p) => seen.has(p.id));
    const isState = (p: PageScope): boolean => p.kind === "journey-state" || p.kind === "page-state";
    return {
      id,
      kind: d.place.kind,
      basis: d.place.basis,
      confidence: d.decision?.decision === "confirm" || d.merged.length ? "confirmed" : d.place.confidence,
      locator: d.place.locator,
      ...(d.place.label ? { label: d.place.label } : {}),
      severity: d.defects.reduce<Severity>((worst, e) => (SEV_RANK[e.finding.severity] < SEV_RANK[worst] ? e.finding.severity : worst), "mineur"),
      defects: d.defects,
      signals: d.signals,
      criteria: uniq(d.defects.map((e) => e.criteriaId)).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)),
      pages: shown.filter((p) => !isState(p)),
      states: shown.filter(isState),
      files: uniq(entries.map((e) => e.finding.file)),
      ...(d.place.facts ? { facts: d.place.facts } : {}),
      merged: d.merged,
      ...(d.decision ? { decision: d.decision } : {}),
    };
  });
  causes.sort(
    (a, b) =>
      SEV_RANK[a.severity] - SEV_RANK[b.severity] ||
      b.criteria.length - a.criteria.length ||
      b.defects.length - a.defects.length ||
      KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
      a.id.localeCompare(b.id),
  );
  return { causes, split, unknown };
}

/** What a person decided wins over what the engine grouped. */
function applyDecisions(drafts: Map<string, Draft>, decisions: GroupingDecision[]): Pick<CauseReport, "split" | "unknown"> {
  const split: CauseReport["split"] = [];
  const unknown: GroupingDecision[] = [];
  for (const decision of decisions) {
    const draft = drafts.get(decision.group);
    const into = decision.decision === "merge" ? drafts.get(decision.into ?? "") : undefined;
    if (!draft || (decision.decision === "merge" && (!into || into === draft))) {
      unknown.push(decision);
      continue;
    }
    if (decision.decision === "confirm") draft.decision = decision;
    else {
      drafts.delete(decision.group);
      if (!into) split.push({ id: decision.group, locator: draft.place.locator, decision });
      else {
        into.defects.push(...draft.defects);
        into.signals.push(...draft.signals);
        into.merged.push(decision.group, ...draft.merged);
        into.decision = decision;
      }
    }
  }
  return { split, unknown };
}

/** The group that holds a defect, if any: one reading of the groups for a whole list of defects. */
export function causeIndex(causes: readonly RootCause[]): (f: Finding, criteriaId: string) => RootCause | undefined {
  const held = new Map(causes.flatMap((cause) => cause.defects.map((e) => [`${e.criteriaId}\0${findingId(e.finding)}`, cause] as const)));
  return (f, criteriaId) => held.get(`${criteriaId}\0${findingId(f)}`);
}

// ---- what to say of a group --------------------------------------------------------------

/** THE CORRECTIONS OF THE DEFECTS THEMSELVES, one line per criterion: what the plan below does not
 *  cover in general terms, or the questions a person has to answer where none is known (#269). */
export function causeCorrections(cause: RootCause, lang: Lang): { criteriaId: string; fixes: string[] }[] {
  return cause.criteria.flatMap((criteriaId) => {
    const own = cause.defects.filter((e) => e.criteriaId === criteriaId).map((e) => e.finding);
    const fixes = fixesOf(own, lang).map((f) => f.text);
    return fixes.length ? [{ criteriaId, fixes }] : [];
  });
}

export interface PlanStep {
  text: string;
  /** How to see that it is done. */
  check: string;
  /** The failing criteria of the group this step answers. Empty: required by the component all the
   *  same, so that correcting one defect does not leave the next one behind. */
  criteria: string[];
}

interface StepSpec {
  fr: [text: string, check: string];
  en: [text: string, check: string];
  rgaa: string[];
  wcag: string[];
}

function carouselPlan(facts: ComponentRegion["facts"]): StepSpec[] {
  const n = facts?.repeatedLinks ?? 0;
  const total = facts?.items ?? 0;
  return [
    {
      fr: [
        `Structure : reprendre le carrousel comme un seul composant, une région nommée qui contient la liste des diapositives et ses commandes.${n ? ` ${n} carte(s) sur ${total} portent plusieurs liens vers la même adresse (image, titre, texte, appel à l'action) : si son usage le justifie, une carte ne garde qu'un lien, dont le nom est le titre.` : ""}`,
        n
          ? "Chaque carte ne reçoit qu'un seul arrêt de tabulation par destination, et le nom du lien dit où il mène hors de son contexte."
          : "La région est annoncée avec son nom, et la liste avec son nombre de diapositives.",
      ],
      en: [
        `Structure: rebuild the carousel as one component, a named region holding the list of slides and its commands.${n ? ` ${n} card(s) out of ${total} hold several links to one address (image, title, text, call to action): where its use justifies it, a card keeps a single link, named by its title.` : ""}`,
        n
          ? "Each card gets one tab stop per destination, and the name of its link says where it goes out of context."
          : "The region is announced with its name, and the list with its number of slides.",
      ],
      rgaa: ["1.1", "1.2", "1.3", "6.1", "6.2", "9.1", "9.3"],
      wcag: ["1.1.1", "1.3.1", "2.4.4"],
    },
    {
      fr: [
        "Noms : donner à chaque commande (précédent, suivant, position) un nom qui dit son action, dans la langue de la page.",
        "Un lecteur d'écran lit pour chaque bouton une action compréhensible, prononcée dans la langue de la page (« Diapositive 2 sur 3 »).",
      ],
      en: [
        "Names: give every command (previous, next, position) a name that says what it does, in the language of the page.",
        'A screen reader announces an understandable action for each button, spoken in the language of the page ("Slide 2 of 3").',
      ],
      rgaa: ["7.1", "8.7", "8.8", "11.9"],
      wcag: ["2.5.3", "3.1.1", "3.1.2", "4.1.2"],
    },
    {
      fr: [
        "États : dire quelle diapositive est affichée dans le code (`aria-current` sur sa commande) et à l'œil autrement que par la seule couleur, avec un contraste d'au moins 3:1.",
        "En niveaux de gris, la position courante se distingue encore ; un lecteur d'écran l'annonce.",
      ],
      en: [
        "States: say which slide is shown in the code (`aria-current` on its command) and to the eye by more than colour alone, with a contrast of at least 3:1.",
        "In greyscale the current position still stands out; a screen reader announces it.",
      ],
      rgaa: ["3.1", "3.3"],
      wcag: ["1.4.1", "1.4.11"],
    },
    {
      fr: [
        "Focus : rendre le focus visible sur chaque commande et retirer tout `tabindex` positif, pour que l'ordre de tabulation suive l'ordre de lecture.",
        "Au clavier seul, chaque commande s'atteint, se voit et s'active, dans l'ordre où elle est lue.",
      ],
      en: [
        "Focus: make the focus visible on every command and remove any positive `tabindex`, so the tab order follows the reading order.",
        "With the keyboard alone, every command can be reached, seen and activated, in reading order.",
      ],
      rgaa: ["7.3", "10.7", "12.8", "12.9"],
      wcag: ["2.1.1", "2.1.2", "2.4.3", "2.4.7"],
    },
    {
      fr: [
        "Diapositives inactives : les masquer à tous (`hidden` ou `inert`), leurs liens compris.",
        "La touche Tab n'entre jamais dans une diapositive qui n'est pas affichée, et un lecteur d'écran ne la lit pas.",
      ],
      en: [
        "Inactive slides: hide them from everyone (`hidden` or `inert`), their links included.",
        "Tab never enters a slide that is not shown, and a screen reader does not read it.",
      ],
      rgaa: ["10.8", "12.8"],
      wcag: ["1.3.2", "2.4.3"],
    },
    {
      fr: [
        "Lecture : si le carrousel défile seul, proposer une commande de pause placée avant les diapositives ; précédent et suivant fonctionnent à la souris, au clavier et au toucher.",
        "Le défilement s'arrête avec la commande et ne reprend pas sans action de l'utilisateur.",
      ],
      en: [
        "Playing: if the carousel moves by itself, offer a pause command placed before the slides; previous and next work with the mouse, the keyboard and touch.",
        "The motion stops with the command and does not resume without the user's action.",
      ],
      rgaa: ["13.8"],
      wcag: ["2.2.2"],
    },
  ];
}

const DIALOG_PLAN: StepSpec[] = [
  {
    fr: [
      'Structure : un élément `dialog` ou `role="dialog"` avec `aria-modal`, nommé par son titre ; chaque champ et chaque bouton qu\'il contient porte un nom.',
      "À l'ouverture, un lecteur d'écran annonce une boîte de dialogue et son nom, puis chaque commande par le sien.",
    ],
    en: [
      'Structure: a `dialog` element or `role="dialog"` with `aria-modal`, named by its title; every field and button inside it has a name.',
      "On opening, a screen reader announces a dialog and its name, then each control by its own.",
    ],
    rgaa: ["6.2", "7.1", "11.1", "11.2", "11.9"],
    wcag: ["1.3.1", "3.3.2", "4.1.2"],
  },
  {
    fr: [
      "Focus : il entre dans la fenêtre à l'ouverture, n'en sort pas tant qu'elle est ouverte, et revient au bouton d'ouverture à la fermeture ; Échap ferme.",
      "Tout le parcours se fait au clavier, sans jamais atteindre la page derrière la fenêtre.",
    ],
    en: [
      "Focus: it enters the dialog on opening, stays inside while it is open, and returns to the opening button on closing; Escape closes it.",
      "The whole sequence works with the keyboard, without ever reaching the page behind the dialog.",
    ],
    rgaa: ["7.3", "10.7", "12.8", "12.9"],
    wcag: ["2.1.1", "2.1.2", "2.4.3", "2.4.7"],
  },
  {
    fr: [
      "Affichage : le contenu de la fenêtre reste lisible et atteignable à 200 % et sur un écran de 320 px de large.",
      "À 320 px, rien n'est coupé et le bouton de fermeture reste visible.",
    ],
    en: [
      "Display: the content of the dialog stays readable and reachable at 200% and on a screen 320px wide.",
      "At 320px nothing is cut off and the close button stays visible.",
    ],
    rgaa: ["10.4", "10.11", "10.12"],
    wcag: ["1.4.4", "1.4.10", "1.4.12"],
  },
];

const FORM_PLAN: StepSpec[] = [
  {
    fr: [
      "Étiquettes : chaque champ a une étiquette visible reliée par `for` et `id`, et les champs de même nature sont regroupés sous une légende.",
      "Cliquer sur l'étiquette place le focus dans le champ ; un lecteur d'écran lit le nom du champ et de son groupe.",
    ],
    en: [
      "Labels: each field has a visible label tied to it with `for` and `id`, and fields of one kind are grouped under a legend.",
      "Clicking the label puts the focus in the field; a screen reader reads the name of the field and of its group.",
    ],
    rgaa: ["11.1", "11.2", "11.4", "11.5", "11.6", "11.7", "11.8"],
    wcag: ["1.3.1", "2.5.3", "3.3.2"],
  },
  {
    fr: ["Boutons : chaque bouton porte un nom qui dit ce qu'il envoie ou annule.", "Le nom de chaque bouton se comprend lu seul."],
    en: ["Buttons: each button has a name that says what it sends or cancels.", "The name of each button makes sense read alone."],
    rgaa: ["7.1", "11.9"],
    wcag: ["4.1.2"],
  },
  {
    fr: [
      "Saisie : annoncer les champs obligatoires et les formats attendus avant la saisie ; après une erreur, dire quel champ est en cause et comment le corriger, avec `aria-describedby`.",
      "Envoyer le formulaire vide, puis avec un format faux : chaque erreur nomme son champ et propose une correction.",
    ],
    en: [
      "Input: announce required fields and expected formats before typing; after an error, say which field is concerned and how to correct it, with `aria-describedby`.",
      "Send the form empty, then with a wrong format: each error names its field and suggests a correction.",
    ],
    rgaa: ["11.10", "11.11"],
    wcag: ["3.3.1", "3.3.3"],
  },
  {
    fr: [
      "Finalité : les champs sur la personne portent le bon jeton `autocomplete`.",
      "Le navigateur propose de remplir chacun de ces champs avec la bonne donnée.",
    ],
    en: ["Purpose: fields about the person carry the right `autocomplete` token.", "The browser offers to fill each of these fields with the right data."],
    rgaa: ["11.13"],
    wcag: ["1.3.5"],
  },
];

const SHARED_PLAN: Record<"source" | "element", StepSpec[]> = {
  source: [
    {
      fr: [
        "Corriger le composant dans son fichier source, une fois, avec les corrections ci-dessous.",
        "Reconstruire, puis relancer l'audit sur chaque page qui l'emploie : le groupe disparaît partout à la fois.",
      ],
      en: [
        "Correct the component in its source file, once, with the corrections below.",
        "Rebuild, then run the audit again on every page that uses it: the group disappears everywhere at once.",
      ],
      rgaa: [],
      wcag: [],
    },
  ],
  element: [
    {
      fr: [
        "Corriger l'élément dans le gabarit ou le composant qui l'écrit, une fois, avec les corrections ci-dessous.",
        "Relancer l'audit sur chaque page citée : s'il reste un défaut sur l'une d'elles, elle n'emploie pas ce gabarit.",
      ],
      en: [
        "Correct the element in the template or component that writes it, once, with the corrections below.",
        "Run the audit again on every page listed: if a defect remains on one of them, that page does not use this template.",
      ],
      rgaa: [],
      wcag: [],
    },
  ],
};

/** One coherent plan for the component, whole: it names what the component needs beyond the defects
 *  found, and says which of them each step answers. */
export function causePlan(cause: RootCause, standard: StandardId, lang: Lang): PlanStep[] {
  const specs =
    cause.kind === "carousel" ? carouselPlan(cause.facts) : cause.kind === "dialog" ? DIALOG_PLAN : cause.kind === "form" ? FORM_PLAN : SHARED_PLAN[cause.kind];
  return specs.map((spec) => ({
    text: spec[lang][0],
    check: spec[lang][1],
    criteria:
      standard === "rgaa"
        ? cause.criteria.filter((id) => spec.rgaa.includes(id))
        : // Any other standard is joined by the success criterion behind each defect.
          cause.criteria.filter((id) => cause.defects.some((e) => e.criteriaId === id && spec.wcag.includes(e.finding.criteriaId))),
  }));
}

const KIND_NAME: Record<Lang, Record<CauseKind, string>> = {
  fr: { carousel: "Carrousel", dialog: "Fenêtre modale", form: "Formulaire", source: "Composant", element: "Élément répété" },
  en: { carousel: "Carousel", dialog: "Dialog", form: "Form", source: "Component", element: "Repeated element" },
};

/** « Carrousel « À la une » (`section#une`) ». `md`: for a Markdown document, where what the page
 *  calls its component must format nothing. */
export function causeTitle(cause: Pick<RootCause, "kind" | "label" | "locator">, lang: Lang, md = false): string {
  // The gates read a number with a point in a heading as a criterion (src/check.ts): a page's own
  // words that hold one (« Version 2.4 ») are left out, the locator names the component.
  const name = cause.label && !/\d\.\d/.test(cause.label) ? (md ? mdName(cause.label) : cause.label) : "";
  const label = name && (lang === "fr" ? ` « ${name} »` : ` “${name}”`);
  return `${KIND_NAME[lang][cause.kind]}${label} (${mdCode(cause.locator)})`;
}

const CONFIDENCE: Record<Lang, Record<CauseConfidence, string>> = {
  fr: { confirmed: "confirmée par une personne", high: "élevée", medium: "moyenne", low: "faible, à confirmer" },
  en: { confirmed: "confirmed by a person", high: "high", medium: "medium", low: "low, to confirm" },
};
export const confidenceText = (c: CauseConfidence, lang: Lang): string => CONFIDENCE[lang][c];

/** What the group rests on, so that a reader can disagree with it. */
export function provenanceText(cause: RootCause, lang: Lang): string {
  const fr = lang === "fr";
  const f = cause.facts;
  const why: Record<CauseBasis, [fr: string, en: string]> = {
    declared: ["le balisage déclare ce composant (élément ou rôle)", "the markup declares this component (an element or a role)"],
    class: ["reconnu à son nom de classe", "recognised by its class name"],
    structure: [
      `reconnu à sa forme : ${f?.pagers ?? 0} boutons de position à côté de ${f?.items ?? 0} cartes semblables`,
      `recognised by its shape: ${f?.pagers ?? 0} position buttons beside ${f?.items ?? 0} alike cards`,
    ],
    source: ["les défauts sont dans un même fichier de composant", "the defects are in one component file"],
    element: [
      `même balise ouvrante, identifiant ou adresse compris, dans ${cause.files.length} captures ou fichiers`,
      `same opening tag, its id or address included, in ${cause.files.length} captures or files`,
    ],
  };
  const d = cause.decision;
  const decided = d
    ? fr
      ? ` ; ${d.decision === "merge" ? `réuni avec ${cause.merged.join(", ")}` : "confirmé"} par ${d.by} : ${d.reason}`
      : `; ${d.decision === "merge" ? `merged with ${cause.merged.join(", ")}` : "confirmed"} by ${d.by}: ${d.reason}`
    : "";
  return `${why[cause.basis][fr ? 0 : 1]}${decided}`;
}

/** What is presumed to make all of these defects. */
export function causeText(cause: RootCause, lang: Lang): string {
  const n = cause.defects.length;
  const c = cause.criteria.length;
  const addresses = new Set([...cause.pages, ...cause.states].map((p) => pageAddress(p.url)));
  const counted: [n: number, fr: string, en: string][] =
    cause.pages.length + cause.states.length
      ? [
          [cause.pages.length, "page(s)", "page(s)"],
          [cause.states.length, "état(s)", "state(s)"],
        ]
      : [[cause.files.length, "fichier(s)", "file(s)"]];
  const places = counted
    .filter(([k]) => k)
    .map(([k, fr, en]) => `${k} ${lang === "fr" ? fr : en}`)
    .join(lang === "fr" ? " et " : " and ");
  const what: Record<CauseKind, [fr: string, en: string]> = {
    carousel: [
      "ses commandes, ses états et ses diapositives ont été écrits sans modèle d'interaction accessible",
      "its commands, states and slides were written without an accessible interaction model",
    ],
    dialog: ["la fenêtre a été écrite sans gérer le nom, le focus et les commandes", "the dialog was written without handling names, focus and controls"],
    form: ["les champs du formulaire ne suivent pas un même modèle accessible", "the fields of the form do not follow one accessible pattern"],
    source: ["un même composant est repris tel quel partout où il est employé", "one component is reused as it is wherever it is used"],
    element:
      addresses.size === 1
        ? ["un seul élément, encore en défaut dans chaque état relevé de la page", "one element, still at fault in every captured state of the page"]
        : ["un gabarit partagé écrit le même élément à plusieurs endroits", "a shared template writes the same element in several places"],
  };
  return lang === "fr"
    ? `${what[cause.kind][0]} : ${n} défaut(s) sur ${c} critère(s), dans ${places}`
    : `${what[cause.kind][1]}: ${n} defect(s) against ${c} criterion(a), in ${places}`;
}
