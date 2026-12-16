// `report` — render an AuditResult into a dated compliance report (Markdown). The
// CANONICAL, gated report is WCAG 2.2 Level AA (renderReport). A country standards
// pack (RGAA, …) gets a DERIVED report (renderPackReport) projected from the same
// WCAG-keyed result. Both keep the honest structure: per-guideline/theme synthesis,
// non-conformities, conforming + not-applicable lists, and the manual worklist
// (never silently C).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type {
  ContextObservation,
  DialogObservation,
  AuditResult,
  Auditor,
  ContrastMeasure,
  ContrastScope,
  ContrastTally,
  DecidedBy,
  Finding,
  HumanMark,
  JourneyScope,
  Lang,
  PageResult,
  PageScope,
  RenderScope,
  RouteCoverage,
  Severity,
  Status,
  VerdictRefusal,
} from "./types.js";
import { isAnotherPage } from "./context-change.js";
import { actedPages, byPage } from "./acted-pages.js";
import { describeScenarios, formsOf, provoked, refusedFields, scenariosOf } from "./form-errors.js";
import { isSilent, regionName } from "./status-messages.js";
import { isAdjudicated } from "./types.js";
import { guidelineTitle, scTitle } from "./wcag.js";
import { prdUnits, partitionUnits, type PrdUnit } from "./prd.js";
import { causeAnchor, causeLinkText, causesSection, causesTitle, criterionAnchor, partOfLabel } from "./cause-render.js";
import { type RootCause, rootCauses } from "./causes.js";
import { auditorUnitModel, globalStatement, renderAuditorUnit, type AuditorCropLookup } from "./auditor.js";
import { fixesOf, fixLines } from "./correction.js";
import { contrastCause, resolveMessage } from "./messages.js";
import {
  basisLabel,
  derivePages,
  occurrencesByPage,
  type OffPageKind,
  pageLabel,
  type PageResolver,
  pageResolver,
  pageView,
  renderPageGrid,
  renderRedirected,
  samplePages,
} from "./pages.js";
import { humanNotes } from "./sample-propose.js";
import { keepPicture } from "./pictures.js";
import { pageAddress } from "./same-page.js";
import { PAGES_DIR, pageScreenshot } from "./snapshot.js";
import { pageCriterionRows, pageFindings, pageRate, pageStanding } from "./pages-report.js";
import { automaticPassRate, automaticRate, conformanceRate, type ConformanceRate, meanRatePct, type Tally, tallyRows } from "./rates.js";
import { type ConformityStatus, conformityNotice, conformityProof, conformityStatus, runTally, unavailableReason } from "./conformity.js";

export { conformanceRate, type ConformanceRate, tallyRows };
import { mdCell, mdCode, mdHtml, mdLink, mdName, mdText, reportText } from "./md.js";
import { duplicatesModel } from "./duplicates.js";
import { collectionLines, collectionModel } from "./collection.js";
import { type TestRecord, type TestRecordSummary, testRecord } from "./test-record.js";
import { answeredBy } from "./human-overlay.js";
import { aidNotice, auditorName, humanReviewAnnex, humanReviewSection, humanReviewTitle, openBecause, reviewedOwner } from "./human-review-report.js";
import { testRecordAnnex, testRecordFileName, testRecordJson, testRecordSection, testRecordTitle } from "./test-record-report.js";
import { refusalsText } from "./verdict-support.js";
import { renderAppMap } from "./app-map.js";
import { isLinkableUrl } from "./util.js";
import { renderSnapshotAnnex } from "./render-snapshot-report.js";
import {
  type StandardId,
  CORE,
  isCore,
  loadPack,
  finalVerdicts,
  packCriteriaForFinding,
  type RetiredFinding,
  retiredFindings,
  localize,
  packTestIds,
  titlePlain as packTitlePlain,
  themeName,
  type PackCriterionResult,
  type StandardPack,
} from "./standards/index.js";

const ICON: Record<Severity, string> = { bloquant: "🔴", majeur: "🟠", mineur: "🟡" };

/** One step of the summary's road map: [what to do, the rest of the sentence]. */
type Step = readonly [string, string];
const SEV_ORDER: Severity[] = ["bloquant", "majeur", "mineur"];

/** How many findings the « Constats par page » summary lists for one page before it stops. The
 *  section is a summary — the page's own sheet carries the full list — but a cap that stops
 *  silently is indistinguishable from a page that simply had nothing more, so the stop is
 *  announced. */
const PER_PAGE_MAX = 30;

// « Taux moyen de conformité » — what the mean is a mean OF, said once per language so the header
// line and the summary fact cannot word it differently.
const averageOfFr = (n: number) =>
  n > 1
    ? `moyenne des taux de conformité (conformes ÷ décidés) des ${n} pages de l'échantillon`
    : "taux de conformité (conformes ÷ décidés) de l'unique page de l'échantillon";
const averageOfEn = (n: number) =>
  n > 1
    ? `mean of the per-page conformity rates (conforming ÷ decided) over the ${n} sampled pages`
    : "conformity rate (conforming ÷ decided) of the single sampled page";

const L = {
  fr: {
    title: (std: string) => `Rapport d'audit d'accessibilité — ${std}`,
    wcagStd: "WCAG 2.2 niveau AA",
    date: "Date",
    tool: "Outil",
    // TWO NOTES, BECAUSE THERE ARE TWO KINDS OF RUN — and the header used to publish the
    // first one over both. A sweep that captured thirty-seven real pages, measured them in a
    // browser and had an adjudicator rule on the result introduced itself as a preliminary
    // static pass, which is the one thing it was not.
    toolNote: "moteur statique — audit préliminaire, critères de jugement à adjuger par l'agent IA (statique, gaté), rendu via `scan`",
    toolNoteRendered: (pages: number, adjudicated: number) =>
      `moteur statique + tier rendu — ${pages} page(s) capturée(s) auditée(s) sur leur DOM réel${adjudicated > 0 ? `, ${adjudicated} critère(s) de jugement adjugé(s) par l'agent IA (gaté)` : ", aucun critère de jugement adjugé"}`,
    scope: "Périmètre",
    files: "fichier(s)",
    automatic: "Vérifications automatiques (moteur seul)",
    automaticNote: (c: number, nc: number) => `${c} critère(s) validé(s) sans jugement, ${nc} non conforme(s) — ce n'est pas un taux de conformité`,
    // THE HEADLINE OF A COUNTRY-STANDARD DELIVERABLE. Worded as the standard words it, with
    // both operands in the open — a reader who cannot recompute the number cannot defend it.
    conformanceRate: (std: string) => `Taux de conformité ${std}`,
    validation: "Validation",
    averageRate: "Taux moyen de conformité",
    averageRateOf: averageOfFr,
    averageRateFact: (pct: number, n: number) => `${pct} % — ${averageOfFr(n)}`,
    averageRateNone: "non calculable — aucune page de l'échantillon n'a de critère décidé (conforme ou non conforme)",
    averageRateExcluded: (k: number) => ` ; ${k} page(s) sans critère décidé, hors moyenne`,
    averageRateOutside: (states: number, routes: number, captures: number) =>
      ` ; hors moyenne : ${[states ? `${states} état(s) de parcours` : "", routes ? `${routes} route(s) hors échantillon` : "", captures ? `${captures} autre(s) capture(s) d'une même page` : ""].filter(Boolean).join(", ")}`,
    conformanceNone: (na: number) =>
      `non calculable — aucun critère applicable dans ce périmètre (${na} critère(s) conforme(s) faute de sujet, aucun autre décidé ni ouvert). Un dénominateur vide n'est pas un taux de 100 %.`,
    conformanceNa: (na: number) => `${na} critère(s) non applicable(s) exclu(s) du dénominateur`,
    decidedLine: "Décidés",
    decidedNote: (c: number, nc: number, na: number, open: number) =>
      `${c} conforme(s), ${nc} non conforme(s), ${na} conforme(s) faute de sujet, ${open} à évaluer`,
    provenance: "Provenance des décisions",
    provenanceNote: (engine: number, scan: number, agent: number, human = 0) =>
      `${engine} moteur · ${scan} navigateur · ${agent} adjudication${human ? ` · ${human} auditeur humain` : ""}`,
    warn: "Ce rapport couvre le sous-ensemble de critères vérifiables automatiquement. Les critères « à évaluer » (rendu / jugement) sont adjugés par l'agent IA (`verify --manual`, de façon gatée) ; le rendu passe par `scan` (voir la section 5).",
    derived: (std: string) =>
      `Rapport ${std}. Chaque critère est jugé sur ses propres tests ; la vérification d'intégrité (\`check\`/\`verify\`) opère sur le même périmètre.`,
    contents: "Sommaire",
    synthTitle: (by: string) => `1. Synthèse par ${by}`,
    byGuideline: "règle WCAG",
    byTheme: "thématique",
    th: (head: string) => [head, "C", "NC", "NA", "À évaluer"],
    naSubset: (n: number) => `**NA est inclus dans C** (critère conforme faute de sujet), jamais en plus : C + NC + « À évaluer » = ${n} critères.`,
    total: "Total",
    ncTitle: "2. Non-conformités (par priorité)",
    recTitle: "Recommandations (non normatives)",
    recNote: "Bonnes pratiques sans test normatif : ce ne sont PAS des non-conformités et elles n'entrent dans aucun taux.",
    sev: { bloquant: "Bloquant", majeur: "Majeur", mineur: "Mineur" } as Record<Severity, string>,
    none: "Aucune non-conformité détectée par le moteur statique.",
    cTitle: "3. Critères conformes (C)",
    cAgentTitle: "Conformes par adjudication de l'agent (jugement, non prouvé par le moteur)",
    cAgentNote:
      "Ces critères ont été tranchés par l'agent IA à partir des évidences citées, non décidés par le moteur déterministe. Ils sont gatés (chaque verdict cite une évidence résolvable) mais restent un jugement d'IA, qui ne vaut pas validation : aucun taux de conformité n'en est tiré.",
    cHumanTitle: "Conformes par décision de l'auditeur (jugement humain, non prouvé par le moteur)",
    cHumanNote:
      "Ces critères ont été tranchés par un auditeur humain nommé, à partir des évidences citées et sous le même gate que l'agent (chaque verdict cite une évidence résolvable). L'auditeur est le second lecteur : ces verdicts ne passent pas par la contre-expertise automatique (`verify --report`).",
    pageRatesTitle: "Critères par page",
    pageRatesNote: "Une ligne par page : la base sur laquelle elle a été jugée, et ses critères par statut.",
    pageCol: "Page",
    urlCol: "URL",
    basisCol: "Base",
    countsCol: "Critères",
    conformanceCol: "Taux de conformité (conformes ÷ décidés)",
    pageRatesNotePack:
      "Une ligne par page auditée : son adresse et son taux de conformité — critères conformes ÷ critères décidés (conformes + non conformes) sur cette page, entre parenthèses. Le « taux moyen de conformité » de l'en-tête est la moyenne de ces taux.",
    naTitle: "4. Critères conformes faute de sujet",
    naNote:
      "Rien de ce type dans le périmètre audité (aucun tableau, média ou champ, selon le critère) : conformes, mais sans rien à vérifier. Chaque ligne dit ce qui a été cherché, pour que l'affirmation reste réfutable.",
    manualTitle: "5. Critères à évaluer (jugement / rendu)",
    manualWarn:
      "Jugement : `verify --manual` (l'agent décide depuis la source, de façon gatée) ; rendu : `scan`. Aucun critère n'est marqué « conforme » sans justification enregistrée et gatée.",
    refusedTitle: "Conformités proposées et refusées, faute de preuves collectées ou à la contre-expertise",
    testsToRule: "tests à trancher",
    manualSummary: (criteria: number, tests: number) =>
      `**${criteria} critère(s) / ${tests} test(s) restent à trancher.** Leur statut et leur répartition S/R/J figurent dans la grille exhaustive (section E).`,
    manualHowTo: "Worklist complète (énoncés des tests, notes techniques, glossaire) : `verify --manual --in <audit.json> --out <dir>`.",
    // These three justifications appear ONLY in a pack report (the core has no derivation to
    // explain), so they are worded in the pack's terms: they used to describe the engine's
    // internals — « mappé sur des SC hors WCAG 2.2 AA », « les CS WCAG auxquels il est
    // rattaché » — inside a document whose reader is auditing to another referential entirely.
    outOfScope: "Hors du périmètre décidable par le moteur pour ce référentiel — vérification manuelle.",
    scopedOut: "Les non-conformités relevées concernent des éléments hors du périmètre de ce critère — à évaluer séparément.",
    judgment: "L’énoncé du critère demande davantage que ce que le moteur peut établir — à trancher.",
    nothing: "Aucun.",
    dedup: "Dédup",
    canonical: "fichier(s) canonique(s) audité(s)",
    duplicate: "doublon(s) identique(s) ignoré(s)",
    truncated: (l: number, t: number, s: number) =>
      `Périmètre tronqué : ${l}/${t} fichiers audités (priorité d'abord), ${s} ignoré(s). Élargir avec --max-files.`,
    rendered: (n: number, libs: string) =>
      `Verdict source préliminaire : ${n} fichier(s) rendent des composants de bibliothèque (${libs}) dont le HTML produit n'est pas visible en analyse statique. Auditez la sortie de build (\`render\` / \`audit <dist>\`) ou \`scan\` avant de conclure.`,
    // THE FACT SURVIVES, THE INSTRUCTION DOES NOT. Those source files really do render opaque
    // components — but « auditez la sortie de build avant de conclure » is spent advice in a
    // document whose scope line says the produced HTML of N pages was read.
    renderedAudited: (n: number, libs: string, pages: number) =>
      `${n} fichier(s) rendent des composants de bibliothèque (${libs}) invisibles en analyse statique. ${pages} page(s) ont été capturées et auditées sur leur DOM réel ; ce que ces composants produisent AILLEURS, sur une page non capturée, reste un angle mort.`,
    sourceTemplate: (n: number, exts: string) =>
      `Verdict source préliminaire : ${n} composant(s) ${exts} audité(s) en SOURCE (template). Les slots, snippets et liaisons dynamiques (:attr, {@render}) sont invisibles en analyse statique — auditez le rendu (\`render\` / \`scan\`) avant de conclure.`,
    sourceTemplateAudited: (n: number, exts: string, pages: number) =>
      `${n} composant(s) ${exts} audité(s) en SOURCE (template) — slots et liaisons dynamiques invisibles en analyse statique. ${pages} page(s) ont été capturées et auditées sur leur DOM réel ; ce qu'ils rendent sur une page non capturée reste un angle mort.`,
    captures: (n: number) => `${n} fichier(s) de capture rendus audités à pleine fidélité (DOM réel) — le vrai HTML produit, pas l'appel de composant.`,
    blindSpots: (n: number) =>
      `${n} composant(s) sans capture rendue (angles morts) — audités sur source opaque uniquement ; rendez-les avec le moteur ultra11y (\`render\`), ou auditez la page qui les montre (\`scan\`).`,
    // Task 5 — partial-audit advisory (owner decision: scan stays opt-in but strongly advised).
    // The list names ONLY the needs-rendering criteria still untested (real coverage).
    partialAudit: (list: string) =>
      `Audit partiel — les critères « à restituer » (${list}) n'ont pas été testés. Lancez \`ultra11y scan --sample\` (Playwright + axe + sondes) sur l'échantillon, puis fusionnez avec \`scan --merge\`.`,
    // #100 — a browser pass DID run: re-advising `scan --sample` sends the reader in a circle.
    partialAuditScanned: (list: string, notes: string) =>
      `Audit partiel — un passage navigateur a eu lieu, mais les critères « à restituer » (${list}) n'y ont pas été mesurés. ${notes}`,
    partialAuditLive:
      "Régions live : elles ne se mesurent qu'avec les interactions actives, qu'un scan authentifié (`--storage-state`) ou `--no-interact` coupe — enregistrez ces pages avec la fixture Playwright (`checkA11y` / `sweepSample`) ou relancez `scan` avec les interactions.",
    partialAuditRendered:
      "Couleur, contraste et focus se mesurent sur les captures : chacune doit porter une empreinte de styles (`styles.json`) acceptée par le moteur ; une capture dont l'empreinte est absente ou refusée ne mesure rien — recapturez-la avec une version à jour.",
    partialAuditProbes:
      "Zoom, reflow, espacement, survol, piège clavier et focus masqué se mesurent par les sondes : relancez `scan --sample` (ou la fixture avec `probes: true`) sur les pages qui n'ont pas été sondées.",
    // Task 5 — « Constats par page » (Ara-style per-sample-page synthesis).
    perPageTitle: "Constats par page",
    perPageNote: "Pour chaque page de l'échantillon : sa capture d'écran et les critères non conformes relevés sur cette page.",
    pageKindsNote:
      "Les lignes marquées « état de parcours » (un état d'une page, enregistré par un parcours rejoué), « autre capture de la page » (un état ou un viewport capturé à la même adresse) ou « hors échantillon » (une route capturée que l'échantillon ne déclare pas) ne sont pas des pages de l'échantillon : leurs constats comptent pour leur critère — et, pour un état, pour la page de l'échantillon dont il est un état —, mais elles n'entrent ni dans le nombre de pages auditées ni dans le taux moyen.",
    pageNcCriteria: (n: number) => `${n} critère(s) non conforme(s) sur cette page`,
    transverseNote: (list: string) => `Éléments transverses audités sur chaque page : ${list}.`,
    authYes: "🔒 authentification requise",
    authNo: "🌐 public",
    ncCount: "non-conformité(s)",
    perPageMore: (hidden: number, total: number) =>
      `✂️ ${hidden} autre(s) constat(s) sur cette page ne sont pas listés ici (${total} au total) — voir la fiche de page.`,
    advCount: "recommandation(s)",
    screenshotAlt: (n: string) => `Capture d'écran de la page ${n}`,
    renderedPages: (n: number) => `Pages rendues réellement testées : ${n}`,
    noRenderedPages: "aucune page n'a été rendue ; les tests `rendered` n'ont donc pas été exécutés dans ce run",
    automationContract: "Contrat d'automatisation RGAA",
    automationCounts: (s: number, sc: number, r: number, rc: number, j: number, jc: number) =>
      `${s} test(s) static sur ${sc} critère(s) · ${r} rendered sur ${rc} · ${j} judgment sur ${jc}`,
    staticCriteria: "Critères avec au moins un test static",
    renderedCriteria: "Critères avec au moins un test rendered",
    exhaustiveTitle: "Grille exhaustive des critères",
    exhaustiveNote:
      "Une ligne par critère. S/R/J indique le nombre de tests static, rendered et judgment du contrat ; le statut reste « à évaluer » tant que les tests non conclusifs n'ont pas été adjugés.",
    criterionCol: "Critère",
    statusCol: "Statut",
    automationCol: "Tests S / R / J",
    decidedByCol: "Décidé par",
    owner: { engine: "moteur", scan: "scan", agent: "IA", human: "auditeur", pending: "à adjuger" },
    // THE SUMMARY — what a reader who stops after one screen must take away: the level, what to
    // fix, and what separates the site from the next level.
    methodTitle: "Méthode, couverture et avertissements",
    conformanceShort: (v: number, a: number) => `critères validés ÷ critères applicables (${v} ÷ ${a})`,
    denominatorLine: "Calcul du taux",
    summaryTitle: "Résumé",
    levelHead: (std: string, label: string) => `Niveau de conformité ${std} : ${label}`,
    unvalidatedHead: (std: string) => `Audit ${std} : non validé — taux indisponible`,
    unvalidatedNote: (why: string) => `${why}. Ce rapport est un diagnostic : il ne donne ni taux ni niveau de conformité.`,
    levelNone: (std: string) => `Niveau de conformité ${std} : non calculable`,
    levelNoneNote: "aucun critère applicable dans ce périmètre.",
    verdictHead: (std: string, state: string) => `Conformité ${std} : ${state}`,
    verdictFailed: (nc: number) => [`non atteinte`, `${nc} critère(s) non conforme(s).`],
    verdictMet: ["atteinte", "tous les critères du périmètre audité sont conformes."],
    rateLabel: "Taux de conformité",
    rateValue: (pct: number, v: number, a: number) => `${pct} % — ${v} critère(s) validé(s) sur ${a} applicable(s)`,
    tallyLabel: (n: number) => `Bilan des ${n} critères`,
    tallyValue: (c: number, nc: number, na: number, open: number) => `${c} conforme(s) · ${nc} non conforme(s) · ${na} non applicable(s) · ${open} à évaluer`,
    scaleLabel: "Échelle",
    scaleBelow: (label: string, min: number) => `${label} sous ${min} %`,
    scaleFrom: (label: string, min: number) => `${label} dès ${min} %`,
    scaleAll: (label: string) => `${label} à 100 %`,
    fixTitle: "Ce qu'il faut corriger",
    fixIntro: (n: number) => `${n} critère(s) non conforme(s), du plus au moins bloquant.`,
    fixDetail: "Le détail par page est en section 2.",
    globalShort: "portée globale",
    offStandard: "constat WCAG que ce référentiel ne compte pas",
    fixCols: ["Priorité", "Critère", "Occurrences", "Correction attendue"],
    fixNone: "Aucune non-conformité relevée : rien à corriger à ce stade.",
    moreFixes: (n: number) => `(+${n} autre(s) correction(s))`,
    pagesCol: "Pages",
    allPages: (n: number) => `toutes les pages (${n}/${n})`,
    morePages: (n: number) => `+${n} autre(s)`,
    offPage: (n: number) => `${n} sans page`,
    offPageComponent: (n: number) => `${n} dans un composant non servi`,
    offPageDocument: (n: number) => `${n} dans un document téléchargeable`,
    atLeast: "(au moins)",
    noPagesNote:
      "Aucune URL : cet audit porte sur le code source, aucune page du site n'a été analysée. Les anomalies ne peuvent donc pas encore être situées sur des pages ; l'annexe technique indique comment compléter l'analyse.",
    noPagesNoteTech:
      "Aucune page dans le périmètre : pour situer chaque anomalie sur une URL, lancez `ultra11y scan --sample --merge <audit.json>` (échantillon déclaré dans `.ultra11yrc.json`, avec les `sources` de chaque page) ou capturez les pages dans `.ultra11y/pages/` avant l'audit.",
    approximateNote:
      "« (au moins) » : l'anomalie est dans un fichier source déclaré par plusieurs pages ; elle n'est rattachée qu'à la première, la liste des pages peut donc être incomplète.",
    fixAdvisory: (n: number) => `S'y ajoute(nt) ${n} recommandation(s) non normative(s), sans effet sur le statut des critères.`,
    nextTitle: "Pour atteindre un meilleur niveau",
    nextTitleCore: "Prochaines étapes",
    // Each step is [what to do, why it matters]: the first half is emphasized by every renderer.
    stepFix: (nc: number, pct: number, v: number, a: number, level?: string): Step => [
      `Corriger les ${nc} critère(s) non conforme(s)`,
      ` : le taux passe à ${pct} % (${v} ÷ ${a})${level ? `, soit « ${level} »` : ""}.`,
    ],
    stepFixCore: (nc: number): Step => [`Corriger les ${nc} critère(s) non conforme(s)`, ` listés ci-dessus, puis refaire l'audit.`],
    stepOpenCore: (open: number): Step => [
      `Faire évaluer les ${open} critère(s) restants`,
      ` : ils demandent un jugement ou un test sur les pages affichées. Tant qu'ils ne sont pas évalués, la conformité ne peut pas être établie.`,
    ],
    stepRecollect: [
      "Recapturer les pages dont les preuves ont changé, puis relancer l'audit",
      " : le diagnostic de collecte les nomme. La grille validée portait sur d'autres preuves que celles présentes ; elle est à revalider ensuite.",
    ],
    stepValidate: [
      "Faire valider la grille complète par un auditeur nommé",
      ", verdicts du moteur compris, sur chaque page de l'échantillon. Le taux et le niveau de conformité ne sont publiés qu'à cette condition.",
    ] as Step,
    stepTop: [
      "Niveau le plus élevé atteint",
      " : aucune non-conformité ni critère ouvert. Rejouez l'audit à chaque évolution du site pour le maintenir.",
    ] as Step,
    ncVerify:
      "Chaque bloc donne le constat, la correction attendue et les occurrences à cocher. Contrôlez chaque occurrence (inspecteur, lecteur d'écran), corrigez, puis rejouez l'audit.",
    showCriteria: (n: number) => `Voir les ${n} critère(s)`,
    annexTitle: "Annexe — grille exhaustive des critères",
    // THE READER'S REPORT and ITS TECHNICAL ANNEX.
    pagesAudited: "Pages auditées",
    journeyStatesAudited: "États de parcours",
    pageStatesAudited: "Autres captures d'une même page",
    outOfSampleAudited: "Routes hors échantillon",
    morePagesAudited: (n: number) => `+${n} autre(s)`,
    sourceOnlyScope: (files: number) => `code source uniquement (${files} fichier(s)) — aucune page du site n'a été analysée`,
    annexPointer: (href: string) => `📎 Emplacements dans le code, méthode et commandes : [annexe technique](${href})`,
    partialAuditBusiness: (list: string) =>
      `Audit partiel : les points qui se vérifient sur les pages affichées (${list}) n'ont pas encore été testés. L'annexe technique indique comment compléter l'analyse.`,
    scopeCaveat: "Le périmètre analysé est incomplet (fichiers non analysés ou composants jamais affichés) : voir l'annexe technique.",
    ncIntro:
      "Pour chaque critère : le problème constaté, les pages où il apparaît et la correction attendue. Les emplacements précis dans le code sont dans l'annexe technique.",
    problem: "Problème constaté",
    pagesConcerned: "Pages concernées",
    pagesConcernedAtLeast: "Pages concernées (au moins)",
    everyPage: (n: number) => `Toutes les pages auditées (${n})`,
    morePagesConcerned: (n: number) => `+${n} autre(s) page(s) — voir la grille par page`,
    orphanOccurrences: (n: number) => `${n} occurrence(s) sans page identifiée (dans le code source)`,
    orphanComponent: (n: number) => `${n} occurrence(s) dans un composant non servi (rendu isolément, servi par aucune page auditée)`,
    orphanDocument: (n: number) => `${n} occurrence(s) dans un document téléchargeable`,
    whereCode: "Où",
    inCodeOnly: (n: number) => `${n} occurrence(s) dans le code source — emplacements dans l'annexe technique`,
    expectedFix: "Correction attendue",
    occShort: (n: number) => `${n} occurrence(s)`,
    suggestion: "Suggestion",
    pageCountsNote: "Une ligne par page auditée : son adresse et ses critères par statut. Ces nombres ne sont pas un taux de conformité.",
    manualBusiness: (n: number) =>
      `**${n} critère(s) restent à évaluer.** Ils demandent un jugement (pertinence d'une alternative, d'un intitulé, d'un titre…) ou un test sur les pages affichées. Tant qu'ils ne sont pas évalués, aucun taux ni niveau de conformité ne peut être publié ; la marche à suivre est dans l'annexe technique.`,
    annexDocTitle: (std: string, date: string) => `Annexe technique — audit ${std} du ${date}`,
    annexBack: (href: string) =>
      `Complète le rapport [${href}](${href}) : emplacements dans le code, méthode de l'audit et commandes. Le rapport, lui, s'adresse à tous les lecteurs.`,
    annexNcTitle: "A. Non-conformités — emplacements dans le code",
    annexRecTitle: "B. Recommandations — emplacements dans le code",
    annexPagesTitle: "C. Pages — base de jugement et constats",
    annexManualTitle: "D. Critères à évaluer — marche à suivre",
    annexGridTitle: "E. Grille exhaustive des critères",
    axeEngine: "Moteur axe-core",
    axeOrigin: (origin: string) =>
      origin === "ultra11y"
        ? "copie épinglée d'ultra11y"
        : origin === "unpinned"
          ? "copie d'ultra11y, mais pas à la version épinglée"
          : "copie du projet audité — celle d'ultra11y n'était pas résolvable",
    contrasts: "Contrastes mesurés au rendu",
    contrastTally: (subject: "text" | "component", t: ContrastTally) =>
      `${subject === "text" ? "textes" : "composants"} : ${t.pass} suffisant(s), ${t.fail} insuffisant(s), ${t.exempt} hors du critère (cas particulier), ${t.unmeasured} non mesuré(s)`,
    contrastOpenTitle: "Contrastes non mesurés",
    contrastOpen:
      "Le moteur n'a pas pu établir les deux couleurs de ces éléments. Aucune valeur n'est estimée et aucune conformité n'en est déduite : relevez les couleurs sur la page affichée.",
    contrastSubject: { text: "texte", component: "composant" },
    contrastMore: (n: number) => `et ${n} autre(s), dont la liste complète par état est dans l'audit JSON (\`scope.contrast\`)`,
    axeMixed:
      "Plusieurs versions d'axe-core ont produit les verdicts axe de cet audit : d'un niveau à l'autre, leurs résultats ne sont pas strictement comparables.",
    annexRetiredTitle: "K. Constats retirés — historique",
    retiredNote: "Ces constats ont été relevés puis retirés : ils ne comptent dans aucun total ni dans aucune section de ce rapport.",
    retiredHead: "| Critère | Emplacement | Constat retiré | Motif |",
    retiredOutcome: {
      refuted: "réfuté à la contre-expertise",
      unsupported: "non étayé à la contre-expertise",
      superseded: "remplacé par un verdict ultérieur",
      contested: "contesté par un auditeur nommé",
    },
    annexRoutesTitle: "F. Routes de l'application — couverture",
    routesIntro: (n: number) =>
      `${n} route(s) connue(s) : l'inventaire (\`.ultra11y/routes.json\`), l'échantillon et les pages enregistrées. Chacune est listée avec la façon dont elle a été observée ; aucune n'est omise.`,
    routesHead: "| Route | Échantillon | Observée | Page | Remarque |",
    routeInSample: "échantillon RGAA",
    routeOutOfSample: "hors échantillon",
    routeObserved: {
      captured: "capturée (tests E2E)",
      scanned: "scannée (navigateur ultra11y)",
      source: "code source seulement",
      "not-reached": "non atteinte",
    } as Record<string, string>,
    routeWhy: (reason: string, detail?: string) =>
      reason === "redirect"
        ? `redirigée vers ${detail ?? "une autre adresse"}`
        : reason === "http-status"
          ? `a répondu HTTP ${detail ?? "?"}`
          : reason === "error"
            ? `échec du navigateur${detail ? ` : ${detail}` : ""}`
            : `au-delà de --max-routes${detail ? ` ${detail}` : ""}`,
    routesTodo: (n: number) =>
      `${n} route(s) non atteinte(s). Pour les couvrir : \`ultra11y scan --sample --all-routes --merge <audit.json>\`, ou un test Playwright avec \`ultra11y/playwright\` pour celles qui exigent un état (session, parcours).`,
    annexJourneysTitle: "H. Parcours utilisateur — couverture",
    journeysIntro: (n: number, done: number, failed: number, notRun: number) =>
      `${n} parcours écrit(s) dans \`.ultra11y/journeys/\` et rejoué(s) par \`ultra11y journey run\` (axe-core et sondes à chaque étape) : ${done} terminé(s), ${failed} en échec avec la raison, ${notRun} non joué(s). Chaque étape est listée, avec l'état de page enregistré ; aucune n'est omise.`,
    journeysHead: "| Parcours | Étape | Action | Statut | Page | Remarque |",
    journeyStatus: { done: "terminée", failed: "en échec", "not-run": "non jouée" } as Record<string, string>,
    journeyKeyboard: (k: string) =>
      k === "focus"
        ? "atteinte au clavier"
        : k === "unreachable"
          ? "non atteignable au clavier — jouée au pointeur"
          : "piège clavier sur le chemin — jouée au pointeur",
    journeyMode: (keyboard: boolean) => (keyboard ? "clavier seul" : "pointeur"),
    journeyDialog: (o: DialogObservation) =>
      o.event === "opened"
        ? `${o.name} ouverte${o.modal === "no" ? " (non modale)" : ""}, focus ${o.kept ? "dedans" : "dehors"}${o.tab?.why ? `, parcours au clavier non terminé : ${o.tab.why}` : o.tab?.left ? `, ${o.tab.left.key} en sort vers ${o.tab.left.to}` : ""}`
        : o.event === "open"
          ? `${o.name} toujours ouverte`
          : `${o.name} fermée${o.kept === undefined ? "" : o.kept ? ", focus rendu au déclencheur" : `, focus non rendu au déclencheur (sur ${o.focus})`}`,
    journeyContext: (o: ContextObservation, page: boolean) => {
      const on = { focus: "prise de focus sur", hover: "survol de", input: "saisie dans", selection: "choix d'une valeur dans", activation: "activation de" }[
        o.action
      ];
      const what = [
        page ? `autre page (${o.before.url} → ${o.after.url})` : "",
        o.opened !== undefined ? `fenêtre ouverte (${o.opened})` : "",
        o.moved ? `focus déplacé sur ${o.after.focus}` : "",
        o.content && !page && !o.dialog ? `texte modifié sur place (${o.content})` : "",
        ...(o.messages ?? []).map(
          (m) =>
            `message « ${m.text} » ${isSilent(m) ? "hors de toute région live" : `dans une région live (${regionName(m)})`}${m.focused ? ", focus déplacé dessus" : ""}${m.left ? `, erreur affichée en quittant ${m.left}, sans lien avec ce champ` : ""}`,
        ),
        ...(o.reveals ? [`texte affiché : ${o.reveals.map((t) => `« ${t} »`).join(", ")}`] : []),
        ...(o.form && provoked(o.form).length ? [`champs refusés : ${refusedFields(o.form).join(", ") || "aucun (erreur du serveur)"}`] : []),
      ].filter(Boolean);
      return what.length ? `${on} ${o.name} : ${what.join(", ")}${o.warning ? ` ; texte proche : « ${o.warning} »` : ""}` : "";
    },
    journeyForms: "Scénarios d'erreur, par page et par formulaire :",
    journeysTodo: (n: number) =>
      `${n} parcours non terminé(s). Corrigez l'étape en échec (ou le localisateur), puis \`ultra11y journey run <nom> --keyboard --merge <audit.json>\`.`,
    annexRendersTitle: "G. Composants rendus par le moteur ultra11y",
    rendersIntro: (n: number, rendered: number, skipped: number, notAttempted: number, tools: string) =>
      `${n} unité(s) trouvée(s) dans le code (composants exportés, pages du framework, stories) : ${rendered} rendue(s), ${skipped} en échec avec la raison, ${notAttempted} non tentée(s)${tools ? ` — ${tools}` : ""}. Le react-dom/server du projet rend, hors de ses tests, les composants qui ne prennent pas de props et les stories avec leurs args ; un composant qui prend des props n'est rendu que par ses stories. Aucun fichier de test ni instantané n'est lu. Un rendu serveur ne calcule aucun style (\`styles="none"\`) : les critères de rendu restent à évaluer sur ces captures.`,
    rendersHead: "| Unité | Fichier | Type | Statut | Raison |",
    renderKind: { component: "composant", page: "page", story: "story" } as Record<string, string>,
    renderStatus: { rendered: "rendue", skipped: "échec", "not-attempted": "non tentée" } as Record<string, string>,
    renderReason: {
      provider: "fournisseur de contexte manquant (routeur, store, thème…)",
      props: "prend des props et n'a pas de story",
      "browser-api": "API du navigateur au rendu",
      data: "chargement de données (fetch, suspense, composant serveur asynchrone)",
      transpile: "erreur de transpilation",
      module: "import introuvable",
      timeout: "délai dépassé",
      empty: "ne rend rien",
      error: "erreur",
      "via-story": "rendu par ses stories",
      "unsupported-renderer": "moteur de rendu non pris en charge (React seulement)",
      "no-renderer": "react / react-dom introuvables",
      "no-transpiler": "aucun transpileur (esbuild, typescript, sucrase)",
    } as Record<string, string>,
    rendersTodo: (n: number) =>
      `${n} unité(s) sans rendu. Pour les couvrir : une story avec ses args et ses décorateurs, ou la page qui les montre dans le navigateur (\`ultra11y/playwright\`, \`scan\`). Jusque-là, leur HTML rendu n'a pas été audité.`,
  },
  en: {
    title: (std: string) => `Accessibility audit report — ${std}`,
    wcagStd: "WCAG 2.2 Level AA",
    date: "Date",
    tool: "Tool",
    toolNote: "static engine — preliminary audit; judgment criteria adjudicated by the AI agent (statically, gated), rendering via `scan`",
    toolNoteRendered: (pages: number, adjudicated: number) =>
      `static engine + rendered tier — ${pages} captured page(s) audited on their real DOM${adjudicated > 0 ? `; ${adjudicated} judgment criterion/criteria adjudicated by the AI agent (gated)` : "; no judgment criterion adjudicated"}`,
    scope: "Scope",
    files: "file(s)",
    automatic: "Automatic checks (engine alone)",
    automaticNote: (c: number, nc: number) => `${c} criteria validated without a judgement, ${nc} non-conforming — this is not a conformity rate`,
    conformanceRate: (std: string) => `${std} conformity rate`,
    validation: "Validation",
    averageRate: "Average conformity rate",
    averageRateOf: averageOfEn,
    averageRateFact: (pct: number, n: number) => `${pct}% — ${averageOfEn(n)}`,
    averageRateNone: "not computable — no page of the sample has a decided criterion (conforming or non-conforming)",
    averageRateExcluded: (k: number) => `; ${k} page(s) with no decided criterion, left out of the mean`,
    averageRateOutside: (states: number, routes: number, captures: number) =>
      `; left out of the mean: ${[states ? `${states} journey state(s)` : "", routes ? `${routes} route(s) outside the sample` : "", captures ? `${captures} other capture(s) of one page` : ""].filter(Boolean).join(", ")}`,
    conformanceNone: (na: number) =>
      `not computable — no applicable criterion in this scope (${na} conforming for want of a subject, none other decided or open). An empty denominator is not a rate of 100%.`,
    conformanceNa: (na: number) => `${na} criterion/criteria not applicable, excluded from the denominator`,
    decidedLine: "Decided",
    decidedNote: (c: number, nc: number, na: number, open: number) =>
      `${c} conforming, ${nc} non-conforming, ${na} conforming for want of a subject, ${open} to assess`,
    provenance: "Where the decisions came from",
    provenanceNote: (engine: number, scan: number, agent: number, human = 0) =>
      `${engine} engine · ${scan} browser · ${agent} adjudication${human ? ` · ${human} human auditor` : ""}`,
    warn: "This report covers the subset of criteria checkable automatically. The “to assess” criteria (rendering / judgment) are adjudicated by the AI agent (`verify --manual`, gated); rendering goes through `scan` (see section 5).",
    derived: (std: string) =>
      `${std} report. Every criterion is judged on its own tests; the integrity gates (\`check\`/\`verify\`) operate on the same scope.`,
    contents: "Contents",
    synthTitle: (by: string) => `1. Synthesis by ${by}`,
    byGuideline: "WCAG guideline",
    byTheme: "theme",
    th: (head: string) => [head, "C", "NC", "NA", "To assess"],
    naSubset: (n: number) => `**NA is included in C** (conforming for want of a subject), never on top of it: C + NC + “To assess” = ${n} criteria.`,
    total: "Total",
    ncTitle: "2. Non-conformities (by priority)",
    recTitle: "Recommendations (non-normative)",
    recNote: "Good practices with no normative test: these are NOT non-conformities and enter no rate.",
    sev: { bloquant: "Blocking", majeur: "Major", mineur: "Minor" } as Record<Severity, string>,
    none: "No non-conformity detected by the static engine.",
    cTitle: "3. Conforming criteria (C)",
    cAgentTitle: "Conforming by agent adjudication (judgement, not proven by the engine)",
    cAgentNote:
      "These criteria were ruled on by the AI agent from the evidence it cited, not decided by the deterministic engine. They are gated (every verdict cites resolvable evidence) but remain an AI judgement, which is not a validation: no conformity rate is drawn from them.",
    cHumanTitle: "Conforming by auditor decision (human judgement, not proven by the engine)",
    cHumanNote:
      "These criteria were ruled on by a named human auditor from the evidence they cited, under the agent's gate (every verdict cites resolvable evidence). The auditor is the second reader: these verdicts are not sent to the automatic refutation trial (`verify --report`).",
    pageRatesTitle: "Criteria per page",
    pageRatesNote: "One row per page: the basis it was judged on, and its criteria per status.",
    pageCol: "Page",
    urlCol: "URL",
    basisCol: "Basis",
    countsCol: "Criteria",
    conformanceCol: "Conformity rate (conforming ÷ decided)",
    pageRatesNotePack:
      "One row per audited page: its address and its conformity rate — conforming criteria ÷ decided criteria (conforming + non-conforming) on that page, in brackets. The header’s “average conformity rate” is the mean of these rates.",
    naTitle: "4. Conforming for want of a subject",
    naNote:
      "Nothing of that kind in the audited scope (no table, media or form control, depending on the criterion): conforming, with nothing to verify. Each line says what was looked for, so the claim stays falsifiable.",
    manualTitle: "5. Criteria to assess (judgment / rendering)",
    manualWarn:
      "Judgment: `verify --manual` (the agent decides from source, gated); rendering: `scan`. No criterion is marked “conforming” without a recorded, gated justification.",
    refusedTitle: "Conformities proposed and refused, for want of collected evidence or on review",
    testsToRule: "tests to rule on",
    manualSummary: (criteria: number, tests: number) =>
      `**${criteria} criterion(ia) / ${tests} test(s) remain to be ruled on.** Their status and S/R/J split are in the exhaustive grid (section E).`,
    manualHowTo: "Full worklist (test wording, technical notes, glossary): `verify --manual --in <audit.json> --out <dir>`.",
    outOfScope: "Outside what the engine can decide for this standard — manual verification.",
    scopedOut: "The failures found concern elements outside this criterion's scope — assess separately.",
    judgment: "The criterion asks more than the engine can establish — rule on it.",
    nothing: "None.",
    dedup: "Dedup",
    canonical: "canonical file(s) audited",
    duplicate: "identical duplicate(s) skipped",
    truncated: (l: number, t: number, s: number) => `Scope truncated: ${l}/${t} files audited (highest-priority first), ${s} skipped. Widen with --max-files.`,
    rendered: (n: number, libs: string) =>
      `Preliminary source verdict: ${n} file(s) render component-library components (${libs}) whose produced HTML is invisible to static analysis. Audit the build output (\`render\` / \`audit <dist>\`) or \`scan\` before concluding.`,
    renderedAudited: (n: number, libs: string, pages: number) =>
      `${n} file(s) render component-library components (${libs}) invisible to static analysis. ${pages} page(s) were captured and audited on their real DOM; what those components produce ELSEWHERE, on a page nobody captured, remains a blind spot.`,
    sourceTemplate: (n: number, exts: string) =>
      `Preliminary source verdict: ${n} ${exts} component(s) audited as SOURCE (template). Slots, snippets and dynamic bindings (:attr, {@render}) are invisible to static analysis — audit the rendered output (\`render\` / \`scan\`) before concluding.`,
    sourceTemplateAudited: (n: number, exts: string, pages: number) =>
      `${n} ${exts} component(s) audited as SOURCE (template) — slots and dynamic bindings invisible to static analysis. ${pages} page(s) were captured and audited on their real DOM; what they render on a page nobody captured remains a blind spot.`,
    captures: (n: number) => `${n} rendered capture file(s) audited at full fidelity (real DOM) — the true produced HTML, not the component call.`,
    blindSpots: (n: number) =>
      `${n} component(s) without a rendered capture (blind spots) — audited from opaque source only; render them with ultra11y's engine (\`render\`), or audit the page that shows them (\`scan\`).`,
    // Task 5 — partial-audit advisory (owner decision: scan stays opt-in but strongly advised).
    // The list names ONLY the needs-rendering criteria still untested (real coverage).
    partialAudit: (list: string) =>
      `Partial audit — the needs-rendering criteria (${list}) were not tested. Run \`ultra11y scan --sample\` (Playwright + axe + probes) on the sample, then merge with \`scan --merge\`.`,
    partialAuditScanned: (list: string, notes: string) =>
      `Partial audit — a browser pass ran, but the needs-rendering criteria (${list}) were not measured by it. ${notes}`,
    partialAuditLive:
      "Live regions: they are only measured with interactions on, which an authenticated scan (`--storage-state`) or `--no-interact` turns off — record those pages with the Playwright fixture (`checkA11y` / `sweepSample`) or re-run `scan` with interactions.",
    partialAuditRendered:
      "Colour, contrast and focus are measured on the captures: each needs a style digest (`styles.json`) the engine accepts; a capture whose digest is missing or refused measures nothing — recapture it with an up-to-date version.",
    partialAuditProbes:
      "Zoom, reflow, spacing, hover, keyboard trap and focus obscured are measured by the probes: re-run `scan --sample` (or the fixture with `probes: true`) on the pages that were not probed.",
    // Task 5 — « Findings per page » (Ara-style per-sample-page synthesis).
    perPageTitle: "Findings per page",
    perPageNote: "For each sample page: its screenshot and the criteria found non-conforming on that page.",
    pageKindsNote:
      "Rows marked “journey state” (a state of a page, recorded by a replayed journey), “another capture of the page” (a state or a viewport captured at the same address) or “outside the sample” (a captured route the sample does not declare) are not pages of the sample: their findings count against their criterion — and, for a state, against the sample page it is a state of — but they enter neither the audited page count nor the mean rate.",
    pageNcCriteria: (n: number) => `${n} non-conforming criterion/criteria on this page`,
    transverseNote: (list: string) => `Transverse elements audited on every page: ${list}.`,
    authYes: "🔒 authentication required",
    authNo: "🌐 public",
    ncCount: "non-conformity(ies)",
    perPageMore: (hidden: number, total: number) => `✂️ ${hidden} further finding(s) on this page are not listed here (${total} in total) — see its page sheet.`,
    advCount: "recommendation(s)",
    screenshotAlt: (n: string) => `Screenshot of the ${n} page`,
    renderedPages: (n: number) => `Rendered pages actually tested: ${n}`,
    noRenderedPages: "no page was rendered; the `rendered` tests were therefore not executed in this run",
    automationContract: "RGAA automation contract",
    automationCounts: (s: number, sc: number, r: number, rc: number, j: number, jc: number) =>
      `${s} static test(s) across ${sc} criterion(ia) · ${r} rendered across ${rc} · ${j} judgment across ${jc}`,
    staticCriteria: "Criteria with at least one static test",
    renderedCriteria: "Criteria with at least one rendered test",
    exhaustiveTitle: "Exhaustive criteria grid",
    exhaustiveNote:
      "One row per criterion. S/R/J is the number of static, rendered and judgment tests in the contract; a status stays “to assess” until non-conclusive tests have been adjudicated.",
    criterionCol: "Criterion",
    statusCol: "Status",
    automationCol: "S / R / J tests",
    decidedByCol: "Decided by",
    owner: { engine: "engine", scan: "scan", agent: "AI", human: "auditor", pending: "to adjudicate" },
    methodTitle: "Method, coverage and caveats",
    conformanceShort: (v: number, a: number) => `validated criteria ÷ applicable criteria (${v} ÷ ${a})`,
    denominatorLine: "How the rate is computed",
    summaryTitle: "Summary",
    levelHead: (std: string, label: string) => `${std} conformity level: ${label}`,
    unvalidatedHead: (std: string) => `${std} audit: not validated — rate unavailable`,
    unvalidatedNote: (why: string) => `${why}. This report is a diagnosis: it states neither a conformity rate nor a level.`,
    levelNone: (std: string) => `${std} conformity level: not computable`,
    levelNoneNote: "no applicable criterion in this scope.",
    verdictHead: (std: string, state: string) => `${std} conformance: ${state}`,
    verdictFailed: (nc: number) => [`not met`, `${nc} non-conforming criterion/criteria.`],
    verdictMet: ["met", "every criterion in the audited scope conforms."],
    rateLabel: "Conformity rate",
    rateValue: (pct: number, v: number, a: number) => `${pct}% — ${v} validated out of ${a} applicable criterion/criteria`,
    tallyLabel: (n: number) => `The ${n} criteria`,
    tallyValue: (c: number, nc: number, na: number, open: number) => `${c} conforming · ${nc} non-conforming · ${na} not applicable · ${open} to assess`,
    scaleLabel: "Scale",
    scaleBelow: (label: string, min: number) => `${label} below ${min}%`,
    scaleFrom: (label: string, min: number) => `${label} from ${min}%`,
    scaleAll: (label: string) => `${label} at 100%`,
    fixTitle: "What to fix",
    fixIntro: (n: number) => `${n} non-conforming criterion/criteria, most blocking first.`,
    fixDetail: "The per-page detail is in section 2.",
    globalShort: "global scope",
    offStandard: "a WCAG finding this standard does not count",
    fixCols: ["Priority", "Criterion", "Occurrences", "Expected fix"],
    fixNone: "No non-conformity found: nothing to fix at this stage.",
    moreFixes: (n: number) => `(+${n} more fix(es))`,
    pagesCol: "Pages",
    allPages: (n: number) => `all pages (${n}/${n})`,
    morePages: (n: number) => `+${n} more`,
    offPage: (n: number) => `${n} on no page`,
    offPageComponent: (n: number) => `${n} in a component no page serves`,
    offPageDocument: (n: number) => `${n} in a downloadable document`,
    atLeast: "(at least)",
    noPagesNote:
      "No URL: this audit read source code, and no page of the site was analysed. The defects therefore cannot be located on pages yet; the technical annex explains how to complete the analysis.",
    noPagesNoteTech:
      "No page in scope: to locate each defect on a URL, run `ultra11y scan --sample --merge <audit.json>` (sample declared in `.ultra11yrc.json`, with each page's `sources`) or capture the pages into `.ultra11y/pages/` before the audit.",
    approximateNote:
      "“(at least)”: the defect is in a source file several pages declare; it is attributed to the first of them only, so the page list may be incomplete.",
    fixAdvisory: (n: number) => `Plus ${n} non-normative recommendation(s), with no effect on any criterion's status.`,
    nextTitle: "Reaching a better level",
    nextTitleCore: "Next steps",
    stepFix: (nc: number, pct: number, v: number, a: number, level?: string): Step => [
      `Fix the ${nc} non-conforming criterion/criteria`,
      `: the rate rises to ${pct}% (${v} ÷ ${a})${level ? `, i.e. “${level}”` : ""}.`,
    ],
    stepFixCore: (nc: number): Step => [`Fix the ${nc} non-conforming criterion/criteria`, ` listed above, then run the audit again.`],
    stepOpenCore: (open: number): Step => [
      `Have the ${open} remaining criterion/criteria assessed`,
      `: they need a judgment or a test on the displayed pages. Until they are, conformance cannot be established.`,
    ],
    stepRecollect: [
      "Capture again the pages whose evidence changed, then re-run the audit",
      ": the collection diagnostic names them. The validated grid rested on other evidence than what is there now; it is to be validated again afterwards.",
    ],
    stepValidate: [
      "Have the complete grid validated by a named auditor",
      ", the engine's verdicts included, on every page of the sample. The conformity rate and level are published on that condition only.",
    ] as Step,
    stepTop: ["Highest level reached", ": no non-conformity and no open criterion. Re-run the audit whenever the site changes to keep it."] as Step,
    ncVerify:
      "Each block gives the finding, the expected fix and the occurrences to tick. Check each occurrence (inspector, screen reader), fix, then re-run the audit.",
    showCriteria: (n: number) => `Show the ${n} criterion/criteria`,
    annexTitle: "Appendix — exhaustive criteria grid",
    pagesAudited: "Pages audited",
    journeyStatesAudited: "Journey states",
    pageStatesAudited: "Other captures of one page",
    outOfSampleAudited: "Routes outside the sample",
    morePagesAudited: (n: number) => `+${n} more`,
    sourceOnlyScope: (files: number) => `source code only (${files} file(s)) — no page of the site was analysed`,
    annexPointer: (href: string) => `📎 Code locations, method and commands: [technical annex](${href})`,
    partialAuditBusiness: (list: string) =>
      `Partial audit: the points checked on displayed pages (${list}) have not been tested yet. The technical annex explains how to complete the analysis.`,
    scopeCaveat: "The analysed scope is incomplete (files not analysed, or components never displayed): see the technical annex.",
    ncIntro: "For each criterion: the problem found, the pages it appears on and the expected fix. The exact code locations are in the technical annex.",
    problem: "Problem found",
    pagesConcerned: "Pages concerned",
    pagesConcernedAtLeast: "Pages concerned (at least)",
    everyPage: (n: number) => `Every audited page (${n})`,
    morePagesConcerned: (n: number) => `+${n} more page(s) — see the per-page grid`,
    orphanOccurrences: (n: number) => `${n} occurrence(s) on no known page (in the source code)`,
    orphanComponent: (n: number) => `${n} occurrence(s) in a component no page serves (rendered on its own, served by no audited page)`,
    orphanDocument: (n: number) => `${n} occurrence(s) in a downloadable document`,
    whereCode: "Where",
    inCodeOnly: (n: number) => `${n} occurrence(s) in the source code — locations in the technical annex`,
    expectedFix: "Expected fix",
    occShort: (n: number) => `${n} occurrence(s)`,
    suggestion: "Suggestion",
    pageCountsNote: "One row per audited page: its address and its criteria per status. These counts are not a conformity rate.",
    manualBusiness: (n: number) =>
      `**${n} criterion/criteria still to assess.** They need a judgment (is an alternative, a label, a title relevant…) or a test on the displayed pages. Until they are assessed, no conformity rate or level can be published; the procedure is in the technical annex.`,
    annexDocTitle: (std: string, date: string) => `Technical annex — ${std} audit of ${date}`,
    annexBack: (href: string) =>
      `Completes the report [${href}](${href}): code locations, audit method and commands. The report itself is written for every reader.`,
    annexNcTitle: "A. Non-conformities — code locations",
    annexRecTitle: "B. Recommendations — code locations",
    annexPagesTitle: "C. Pages — basis of judgment and findings",
    annexManualTitle: "D. Criteria to assess — procedure",
    annexGridTitle: "E. Exhaustive criteria grid",
    axeEngine: "axe-core engine",
    axeOrigin: (origin: string) =>
      origin === "ultra11y"
        ? "ultra11y's pinned copy"
        : origin === "unpinned"
          ? "ultra11y's own copy, but not at the pinned version"
          : "the audited project's copy — ultra11y's own was not resolvable",
    contrasts: "Contrasts measured at render",
    contrastTally: (subject: "text" | "component", t: ContrastTally) =>
      `${subject === "text" ? "texts" : "components"}: ${t.pass} sufficient, ${t.fail} insufficient, ${t.exempt} outside the criterion (special case), ${t.unmeasured} not measured`,
    contrastOpenTitle: "Contrasts not measured",
    contrastOpen:
      "The engine could not settle the two colours of these elements. No value is estimated and no conformity is drawn from them: read the colours on the displayed page.",
    contrastSubject: { text: "text", component: "component" },
    contrastMore: (n: number) => `and ${n} more; the audit JSON lists them per state (\`scope.contrast\`)`,
    axeMixed: "More than one axe-core version produced this audit's axe verdicts: from one tier to another, their results are not strictly comparable.",
    annexRetiredTitle: "K. Withdrawn findings — history",
    retiredNote: "These findings were reported, then withdrawn: they enter no total and no section of this report.",
    retiredHead: "| Criterion | Location | Withdrawn finding | Reason |",
    retiredOutcome: {
      refuted: "refuted on review",
      unsupported: "unsupported on review",
      superseded: "replaced by a later verdict",
      contested: "contested by a named auditor",
    },
    annexRoutesTitle: "F. Application routes — coverage",
    routesIntro: (n: number) =>
      `${n} known route(s): the inventory (\`.ultra11y/routes.json\`), the sample and the recorded pages. Each is listed with how it was observed; none is omitted.`,
    routesHead: "| Route | Sample | Observed | Page | Note |",
    routeInSample: "RGAA sample",
    routeOutOfSample: "beyond the sample",
    routeObserved: {
      captured: "captured (E2E tests)",
      scanned: "scanned (ultra11y browser)",
      source: "source code only",
      "not-reached": "not reached",
    } as Record<string, string>,
    routeWhy: (reason: string, detail?: string) =>
      reason === "redirect"
        ? `redirected to ${detail ?? "another address"}`
        : reason === "http-status"
          ? `answered HTTP ${detail ?? "?"}`
          : reason === "error"
            ? `the browser failed${detail ? `: ${detail}` : ""}`
            : `beyond --max-routes${detail ? ` ${detail}` : ""}`,
    routesTodo: (n: number) =>
      `${n} route(s) not reached. To cover them: \`ultra11y scan --sample --all-routes --merge <audit.json>\`, or a Playwright test with \`ultra11y/playwright\` for those that need a state (a session, a funnel).`,
    annexJourneysTitle: "H. User journeys — coverage",
    journeysIntro: (n: number, done: number, failed: number, notRun: number) =>
      `${n} journey(s) written in \`.ultra11y/journeys/\` and replayed by \`ultra11y journey run\` (axe-core and the probes at every step): ${done} done, ${failed} failed with the reason, ${notRun} not run. Every step is listed, with the page state it recorded; none is omitted.`,
    journeysHead: "| Journey | Step | Action | Status | Page | Note |",
    journeyStatus: { done: "done", failed: "failed", "not-run": "not run" } as Record<string, string>,
    journeyKeyboard: (k: string) =>
      k === "focus"
        ? "reached with the keyboard"
        : k === "unreachable"
          ? "not reachable by keyboard — played with the pointer"
          : "keyboard trap on the way — played with the pointer",
    journeyMode: (keyboard: boolean) => (keyboard ? "keyboard only" : "pointer"),
    journeyDialog: (o: DialogObservation) =>
      o.event === "opened"
        ? `${o.name} opened${o.modal === "no" ? " (not modal)" : ""}, focus ${o.kept ? "inside" : "outside"}${o.tab?.why ? `, keyboard walk not finished: ${o.tab.why}` : o.tab?.left ? `, ${o.tab.left.key} leaves it for ${o.tab.left.to}` : ""}`
        : o.event === "open"
          ? `${o.name} still open`
          : `${o.name} closed${o.kept === undefined ? "" : o.kept ? ", focus back on its trigger" : `, focus not back on its trigger (on ${o.focus})`}`,
    journeyContext: (o: ContextObservation, page: boolean) => {
      const on = {
        focus: "taking the focus on",
        hover: "passing the pointer over",
        input: "typing in",
        selection: "choosing a value in",
        activation: "activating",
      }[o.action];
      const what = [
        page ? `another page (${o.before.url} → ${o.after.url})` : "",
        o.opened !== undefined ? `window opened (${o.opened})` : "",
        o.moved ? `focus moved to ${o.after.focus}` : "",
        o.content && !page && !o.dialog ? `text changed in place (${o.content})` : "",
        ...(o.messages ?? []).map(
          (m) =>
            `message "${m.text}" ${isSilent(m) ? "outside any live region" : `in a live region (${regionName(m)})`}${m.focused ? ", focus moved onto it" : ""}${m.left ? `, error shown as ${m.left} was left, tied to no field` : ""}`,
        ),
        ...(o.reveals ? [`text displayed: ${o.reveals.map((t) => `"${t}"`).join(", ")}`] : []),
        ...(o.form && provoked(o.form).length ? [`fields refused: ${refusedFields(o.form).join(", ") || "none (error of the server)"}`] : []),
      ].filter(Boolean);
      return what.length ? `${on} ${o.name}: ${what.join(", ")}${o.warning ? `; text near it: "${o.warning}"` : ""}` : "";
    },
    journeyForms: "Error scenarios, by page and form:",
    journeysTodo: (n: number) =>
      `${n} journey(s) not completed. Fix the failing step (or its locator), then \`ultra11y journey run <name> --keyboard --merge <audit.json>\`.`,
    annexRendersTitle: "G. Components rendered by ultra11y's engine",
    rendersIntro: (n: number, rendered: number, skipped: number, notAttempted: number, tools: string) =>
      `${n} unit(s) found in the code (exported components, framework pages, stories): ${rendered} rendered, ${skipped} failed with the reason, ${notAttempted} not attempted${tools ? ` — ${tools}` : ""}. The project's own react-dom/server renders, outside its tests, the components that take no props and the stories with their args; a component that takes props is rendered through its stories only. No test file or snapshot is read. A server render computes no style (\`styles="none"\`): the rendering criteria stay to assess on these captures.`,
    rendersHead: "| Unit | File | Kind | Status | Reason |",
    renderKind: { component: "component", page: "page", story: "story" } as Record<string, string>,
    renderStatus: { rendered: "rendered", skipped: "failed", "not-attempted": "not attempted" } as Record<string, string>,
    renderReason: {
      provider: "missing context provider (router, store, theme…)",
      props: "takes props and has no story",
      "browser-api": "browser API at render time",
      data: "data fetching (fetch, suspense, async server component)",
      transpile: "transpile error",
      module: "unresolved import",
      timeout: "timed out",
      empty: "renders nothing",
      error: "error",
      "via-story": "rendered through its stories",
      "unsupported-renderer": "unsupported renderer (React only)",
      "no-renderer": "react / react-dom not resolvable",
      "no-transpiler": "no transpiler (esbuild, typescript, sucrase)",
    } as Record<string, string>,
    rendersTodo: (n: number) =>
      `${n} unit(s) without a render. To cover them: a story with its args and decorators, or the page that shows them in the browser (\`ultra11y/playwright\`, \`scan\`). Until then, their rendered HTML has not been audited.`,
  },
} as const;

// Every criterion an automated tier can CREDIT, with the labels the partial-audit banner names
// them by. Two tiers contribute, and `scope.scan.testedScs` is the single coverage stamp for
// both — so the banner only ever names criteria that genuinely lack a verdict, and disappears
// once they are all covered:
//
//   - the SNAPSHOT tier (src/rules/rendered.ts), offline from a recorded page: 1.3.4, 1.4.1,
//     1.4.3, 1.4.11, 2.4.7;
//   - the LIVE-BROWSER tier (src/scan-local.ts: the 1.4.10 reflow, plus
//     zoom / spacing / focus / hover, and live regions when interactions are on).
//
// This listed six, all from the live-browser tier, and that was wrong in both directions at
// once: an audit that had ingested 35 snapshots and measured contrast and focus visibility from
// them was still told the rendering criteria "were not tested", while the criteria those
// snapshots really did decide were absent from the list and so could never be reported covered.
//
// The needs-rendering criteria NO tier measures (1.4.5, 2.3.1, 2.5.8 — 2.1.2 left them when the
// keyboard-trap probe landed, 2.4.11 when the focus-obscured probe joined the same walk of the
// tab ring) are
// deliberately NOT here: listing them would make the banner permanent and un-actionable, since
// no run could ever clear it. They carry a per-criterion reason instead (src/audit.ts
// RESIDUAL_TRAIL) saying that no automated tier decides them, and what does.
const NEEDS_RENDERING: readonly { sc: string; label: Record<Lang, string> }[] = [
  { sc: "1.3.4", label: { fr: "verrou d’orientation", en: "orientation lock" } },
  { sc: "1.4.1", label: { fr: "information par la couleur", en: "use of colour" } },
  { sc: "1.4.3", label: { fr: "contraste du texte", en: "text contrast" } },
  { sc: "1.4.4", label: { fr: "zoom 200 %", en: "200% zoom" } },
  { sc: "1.4.10", label: { fr: "reflow 320 px", en: "320px reflow" } },
  { sc: "1.4.11", label: { fr: "contraste des composants", en: "non-text contrast" } },
  { sc: "1.4.12", label: { fr: "espacement du texte", en: "text spacing" } },
  { sc: "1.4.13", label: { fr: "contenu au survol", en: "content on hover" } },
  { sc: "2.1.2", label: { fr: "piège au clavier", en: "keyboard trap" } },
  { sc: "2.4.7", label: { fr: "visibilité du focus", en: "focus visibility" } },
  { sc: "2.4.11", label: { fr: "focus masqué", en: "focus obscured" } },
  { sc: "4.1.3", label: { fr: "régions live", en: "live regions" } },
];

/** The scan-tier needs-rendering SCs this audit has NO dynamic verdict for. Coverage =
 *  scope.scan.testedScs (the merge-time stamp); back-compat: a dyn-* probe finding proves
 *  its SC was measured even on an audit merged before the stamp existed. Non-empty ⇒ the
 *  partial-audit advisory shows, naming exactly these criteria. */
export function untestedNeedsRendering(r: AuditResult, established: ReadonlySet<string> = new Set()): string[] {
  const tested = new Set(r.scope.scan?.testedScs ?? []);
  for (const f of r.findings) if (f.ruleId.startsWith("dyn-")) tested.add(f.criteriaId);
  // A CRITERION THE DOCUMENT ITSELF RULES ON IS NOT ONE « NOBODY TESTED ».
  //
  // The banner and the grid are two claims in one document, and they were allowed to
  // contradict each other: egapro's report published « les critères à restituer (régions live)
  // n'ont pas été testés » above a grid ruling RGAA 7.5 non-conformant with three cited
  // findings. A reader cannot act on both.
  //
  // ESTABLISHED, not merely decided. A criterion conforming because nothing contradicted it is
  // exactly what this banner exists to warn about, so silence never clears it — only a verdict
  // something stands behind (an NC carries its findings; an adjudication carries its citations,
  // gated). The caller supplies the set, because the verdicts live at the standard's own
  // granularity, not at the WCAG success criterion's.
  return NEEDS_RENDERING.filter((c) => !tested.has(c.sc) && !established.has(c.sc)).map((c) => c.sc);
}

/** The WCAG success criteria a pack projection has actually SETTLED — an NC (which always
 *  carries its findings) or an agent adjudication (gated on a resolvable citation). A
 *  conformity reached by silence is deliberately not one of them. */
export function establishedScs(derived: readonly PackCriterionResult[]): Set<string> {
  const out = new Set<string>();
  for (const d of derived) {
    if (d.status !== "NC" && !isAdjudicated(d.decidedBy)) continue;
    // THE SC THE CONSTAT CARRIES, not every SC the criterion happens to map to. RGAA 10.7
    // projects from 1.4.1 AND 2.4.7; one `dyn-focus-visible` hit fails it on 2.4.7 alone, and
    // crediting 1.4.1 with it would delete « information par la couleur » from the banner on
    // the strength of a measurement nobody made.
    const carried = new Set(d.findings.map((f) => f.criteriaId).filter((id) => d.scs.includes(id)));
    // A criterion mapped to exactly one SC needs no attribution: there is nowhere else the
    // verdict could be about. This is the ordinary case, and the one 7.5 → 4.1.3 falls in.
    if (carried.size === 0 && d.scs.length === 1) carried.add(d.scs[0]!);
    for (const sc of carried) out.add(sc);
  }
  return out;
}

/** The partial-audit advisory text (no leading `> `) — shared by the report banner and the
 *  CLI warning (src/cli.ts cmdReport) so the two can never drift. Names ONLY the criteria
 *  in `untested` (default: all of them — the no-scan-at-all case). */
export function partialAuditBanner(lang: Lang, untested: string[] = NEEDS_RENDERING.map((c) => c.sc), ctx: { scanned?: boolean } = {}): string {
  const set = new Set(untested);
  const labels = NEEDS_RENDERING.filter((c) => set.has(c.sc)).map((c) => c.label[lang]);
  if (!ctx.scanned) return L[lang].partialAudit(labels.join(", "));
  // A browser pass ran and still left these: name what closes each kind, not « scan again ».
  const notes = [
    set.has("4.1.3") ? L[lang].partialAuditLive : "",
    untested.some((sc) => RENDERED_TIER_SCS.has(sc)) ? L[lang].partialAuditRendered : "",
    untested.some((sc) => sc !== "4.1.3" && !RENDERED_TIER_SCS.has(sc)) ? L[lang].partialAuditProbes : "",
  ].filter(Boolean);
  return L[lang].partialAuditScanned(labels.join(", "), notes.join(" "));
}

// The needs-rendering SCs the RENDERED tier measures from a capture's style/stylesheet digest
// (src/rules/rendered.ts): text contrast, link colour, non-text contrast, orientation lock,
// focus visibility. The others come from the live probes, and 4.1.3 from the interactions.
const RENDERED_TIER_SCS = new Set(["1.3.4", "1.4.1", "1.4.3", "1.4.11", "2.4.7"]);

/** Did any browser pass contribute to this audit — a scan stamp, or audited captures? */
export function ranBrowser(r: AuditResult): boolean {
  // The render engine's captures are server renders (styles="none"): they measured nothing a browser would.
  const captured = (r.scope.captures?.files ?? 0) - (r.scope.renders?.rendered ?? 0);
  return (r.scope.scan?.testedScs?.length ?? 0) > 0 || captured > 0 || (r.scope.pagesAudited?.length ?? 0) > 0;
}

/** THE pack report's partial-audit list — one definition for the document, the CLI warning and
 *  `report --json`, so they can never disagree again (#100): the needs-rendering SCs nothing
 *  measured AND the pack grid does not rule on. */
export function packPartialAudit(r: AuditResult, standard: string): string[] {
  return untestedNeedsRendering(r, establishedScs(finalVerdicts(r, standard)));
}

// A normalized row the renderer is agnostic about: one labelled criterion + its status/findings.
export interface ReportRow {
  id: string;
  label: string; // "1.4.3 — Contrast (Minimum)" or "RGAA 1.1 — …"
  status: Status;
  findings: Finding[];
  justification?: string;
  // Who decided this criterion. Absent/"engine" = the deterministic engine; "agent" = an
  // adjudication (gated, but a judgement call); "scan" = the rendered tier. Rendered so a
  // conformity the engine PROVED is never presented as the same thing as one an agent
  // RULED — see the split in section 3 and the header rate. "human" = the same adjudication by
  // the named `auditor`, reported under their name and never as the AI.
  decidedBy?: DecidedBy;
  auditor?: Auditor;
  /** What a named human decided of it, over the proposal (src/human-overlay.ts, #271). */
  human?: HumanMark;
  /** Conforming because nothing of its kind is in scope — see INAPPLICABLE_STATUS. Section 4
   *  collects these, so section 3 stays the criteria something was actually verified about. */
  inapplicable?: boolean;
  /** Why a conformity proposed for it was refused, whole or on some pages (#242). */
  refusals?: VerdictRefusal[];
}

export interface ReportGroup {
  key: string;
  title: string;
  rows: ReportRow[];
}

/** The §1 synthesis arithmetic over one group's rows is `tallyRows` (src/rates.ts). */
export type ReportTally = Tally;

/** « NA est inclus dans C », for every surface that prints the synthesis table. */
export function naSubsetNote(t: ReportTally, lang: Lang): string {
  return L[lang].naSubset(t.c + t.nc + t.manual);
}

/** The §1 « Total » row: the same arithmetic over every group. */
export function reportTotals(groups: ReportGroup[]): ReportTally {
  return tallyRows(groups.flatMap((g) => g.rows));
}

/** The denominator the headline rate never carried. `automaticPassRatePct` is computed from the
 *  decided set (src/audit.ts) and then thrown away, which is how « 100 % » reached a pull
 *  request over two decided criteria out of a hundred and six. Every surface that prints the
 *  run-wide rate resolves its `(decided/total)` here. */
export function reportCoverage(groups: ReportGroup[]): { decided: number; total: number } {
  const t = reportTotals(groups);
  // c + nc + manual, and NOT + na: `na` counts the conformities reached for want of a subject,
  // which are already inside `c` (see tallyRows). Adding it would put every such criterion in
  // the denominator twice and quietly deflate every rate that reads this.
  return { decided: t.c + t.nc, total: t.c + t.nc + t.manual };
}

/** One page of the sample, rated with `conformanceRate` (src/rates.ts) over its own grid: `open`
 *  stays beside `applicable`, never inside it. */
export interface PageConformance {
  id: string;
  name: string;
  url: string;
  /** Null until the audit is validated (src/conformity.ts): the counts beside it stay. */
  pct: number | null;
  validated: number;
  applicable: number;
  open: number;
}

/** THE RGAA « TAUX MOYEN DE CONFORMITÉ » — the second figure the method asks of a sample.
 *
 *  `conformanceRate` decides each criterion over the WHOLE sample. The method
 *  (accessibilite.numerique.gouv.fr/methode) also asks for the MEAN of the per-page rates, and
 *  the declaration of accessibility reproduces both. Each page's rate is the one its sheet prints
 *  (`conformanceRate` over `pageCriterionRows`, the dossier's projection), so the mean can never
 *  disagree with the pages it is a mean of.
 *
 *  A page with NO decided criterion has no rate: it is listed in `excluded` and left out of the
 *  mean, rather than counted as the 100 % an empty denominator is not. The mean is taken over the
 *  exact ratios and rounded once, so it is not a mean of rounded percentages. NULL as well until the audit is
 *  validated by named humans: `open` then sums the criteria still to assess on these pages. */
export interface AverageRate {
  pct: number | null;
  pages: PageConformance[];
  excluded: string[];
  open: number;
  /** The entries left out because they are not pages of the sample (#232): journey states,
   *  routes outside the declared sample, other captures of a page (absent when there is none). Their own rates exist; they are not part of the mean. */
  outside: { states: number; routes: number; captures?: number };
}

export function averageConformanceRate(
  r: AuditResult,
  pages: PageResult[],
  standard: StandardId,
  lang: Lang,
  conformity: ConformityStatus = conformityStatus(r, standard),
): AverageRate {
  // THE MEAN IS OVER THE SAMPLE'S PAGES. A journey state is a state of one of them and a stray
  // route is outside it: averaging them in weighted the contact form seven times over.
  const captures = pages.filter((p) => p.kind === "page-state").length;
  const outside = {
    ...(captures ? { captures } : {}),
    states: pages.filter((p) => p.kind === "journey-state").length,
    routes: pages.filter((p) => p.kind === "out-of-sample").length,
  };
  const rated = samplePages(pages).map((p) => {
    const rows = pageCriterionRows(r, p, standard, lang);
    const rate = conformanceRate(tallyRows(rows));
    return {
      id: p.id,
      name: p.name,
      url: p.url,
      pct: pageRate(rows, conformity)?.pct ?? null,
      validated: rate.validated,
      applicable: rate.applicable,
      open: rate.open,
    };
  });
  const counted = rated.filter((p) => p.applicable > 0);
  return {
    pct: conformity.status === "available" ? meanRatePct(counted) : null,
    pages: counted,
    excluded: rated.filter((p) => p.applicable === 0).map((p) => p.id),
    open: counted.reduce((n, p) => n + p.open, 0),
    outside,
  };
}

/** The clause naming what the mean leaves out because it is not a sample page. */
function averageOutside(avg: AverageRate, lang: Lang): string {
  const { states, routes, captures = 0 } = avg.outside;
  return states || routes || captures ? L[lang].averageRateOutside(states, routes, captures) : "";
}

/** The average as the one line the header and the `pages` grid print. Only called on a validated
 *  audit: before that there is no mean to speak of. */
export function averageRateLine(avg: AverageRate, lang: Lang): string {
  const s = L[lang];
  const excluded = (avg.excluded.length ? s.averageRateExcluded(avg.excluded.length) : "") + averageOutside(avg, lang);
  return avg.pct === null
    ? `**${s.averageRate}** : ${s.averageRateNone}${excluded}`
    : `**${s.averageRate}** : ${avg.pct}% — ${s.averageRateOf(avg.pages.length)}${excluded}`;
}

/** Who settled each criterion — the engine's own tests, a browser measurement, or an
 *  adjudication. A grid half ruled by a model is not the one the engine proved, and neither is
 *  one a named human validated. */
export function decisionProvenance(rows: ReportRow[]): { engine: number; scan: number; agent: number; human: number } {
  const decided = rows.filter((r) => r.status !== "manual").map((r) => answeredBy(r) ?? "engine");
  const n = (by: DecidedBy): number => decided.filter((x) => x === by).length;
  return { engine: n("engine"), scan: n("scan"), agent: n("agent"), human: n("human") };
}

/** Who decided a row, as the « Décidé par » cell prints it: the named auditor for a human
 *  verdict — « auditeur (Jeanne Dupont, Access42) » — and the tier's own word otherwise. Raw
 *  text: each surface escapes it its own way. `check` keys on the leading word to keep a ruled
 *  conformity out of the automatic rate. */
export function ownerLabel(
  row: Pick<ReportRow, "status" | "decidedBy" | "auditor" | "human">,
  owner: Record<DecidedBy | "pending", string>,
  lang: Lang = "en",
): string {
  const by = row.status === "manual" ? "pending" : (row.decidedBy ?? "engine");
  if (row.human) return reviewedOwner(row.human, owner[by], lang);
  if (by !== "human" || !row.auditor) return owner[by];
  return `${owner.human} (${auditorName(row.auditor)})`;
}

/** One step of a standard's conformity scale, resolved to the report language. */
export interface LevelStep {
  min: number;
  label: string;
}

/** The standard's scale, highest step first. Empty for the WCAG core and for a pack that
 *  publishes none — the summary then states a verdict instead of a level. */
export function conformityScale(standard: StandardId, lang: Lang): LevelStep[] {
  if (isCore(standard)) return [];
  const pack = loadPack(standard);
  return (pack.conformityLevels ?? [])
    .filter((l) => typeof l.min === "number" && l.min >= 0 && l.min <= 100)
    .map((l) => ({ min: l.min, label: localize(pack, l.label, lang) }))
    .filter((l) => l.label)
    .sort((a, b) => b.min - a.min);
}

/** The step `validated ÷ applicable` reaches. EXACT, not on the rounded percentage: « at least
 *  50 % » is a threshold on criteria, and 50 of 101 is 49.5 % however the headline rounds it. */
function levelAt(scale: LevelStep[], validated: number, applicable: number): LevelStep | undefined {
  if (applicable === 0) return undefined;
  return scale.find((l) => validated * 100 >= l.min * applicable);
}

/** The arithmetic of a VALIDATED audit's summary: the level its rate reaches and what fixing the
 *  non-conformities would give. Only called once `conformityStatus` answers `available`, so no
 *  criterion is open and fixing is all that separates the site from the top of the scale. Pure
 *  arithmetic over the tally §1 prints, so the two cannot disagree. */
export interface ReportSummary {
  rate: ConformanceRate;
  level?: LevelStep;
  afterFix?: { validated: number; pct: number; level?: LevelStep };
}

export function reportSummary(tally: ReportTally, scale: LevelStep[]): ReportSummary {
  const rate = conformanceRate(tally);
  const { validated, applicable } = rate;
  const level = levelAt(scale, validated, applicable);
  const summary: ReportSummary = { rate, ...(level ? { level } : {}) };
  const fixed = conformanceRate({ ...tally, c: tally.c + tally.nc, nc: 0 });
  if (tally.nc > 0 && fixed.pct !== null) {
    const after = levelAt(scale, fixed.validated, fixed.applicable);
    summary.afterFix = { validated: fixed.validated, pct: fixed.pct, ...(after ? { level: after } : {}) };
  }
  return summary;
}

export interface AutomationOverview {
  tests: { static: number; rendered: number; judgment: number };
  criteria: { static: string[]; rendered: string[]; judgment: string[] };
  signals: { decisive: string[]; candidate: string[]; advisory: string[] };
}

/** The standard's declared test-level contract. This is a plan, not runtime coverage: the
 *  report prints the latter separately from `scope.pagesAudited`, so a source-only run can
 *  never make planned rendered tests look as though they ran. */
export function automationOverview(standard: StandardId): AutomationOverview | undefined {
  if (isCore(standard)) return undefined;
  const pack = loadPack(standard);
  const tests = { static: 0, rendered: 0, judgment: 0 };
  const criteria = { static: [] as string[], rendered: [] as string[], judgment: [] as string[] };
  const signals = { decisive: [] as string[], candidate: [] as string[], advisory: [] as string[] };
  for (const criterion of pack.criteria) {
    const tiers = Object.values(criterion.automation?.tests ?? {});
    for (const tier of tiers) tests[tier]++;
    for (const tier of ["static", "rendered", "judgment"] as const) if (tiers.includes(tier)) criteria[tier].push(criterion.id);
    const effects = new Set((criterion.automation?.rules ?? []).map((rule) => rule.effect));
    if (effects.has("decisive-nc")) signals.decisive.push(criterion.id);
    if (effects.has("candidate")) signals.candidate.push(criterion.id);
    if (effects.has("advisory")) signals.advisory.push(criterion.id);
  }
  return { tests, criteria, signals };
}

function automationCell(standard: StandardId, id: string): string {
  if (isCore(standard)) return "—";
  const tiers = Object.values(loadPack(standard).criteria.find((criterion) => criterion.id === id)?.automation?.tests ?? {});
  const n = (tier: "static" | "rendered" | "judgment") => tiers.filter((value) => value === tier).length;
  return `${n("static")} / ${n("rendered")} / ${n("judgment")}`;
}

function exhaustiveGrid(groups: ReportGroup[], standard: StandardId, lang: Lang, title: string): string[] {
  const s = L[lang];
  const rows = groups.flatMap((group) => group.rows);
  // AN APPENDIX, FOLDED. One row per criterion is the index an auditor looks a criterion up in,
  // not something anyone reads through — and printed right under the synthesis it put 106 rows
  // between the reader and the first non-conformity. The table is whole inside the fold, so
  // `check` (which counts the agent conformities in it) and every consumer still read it.
  const out = [
    `## ${title}`,
    "",
    `> ${s.exhaustiveNote}`,
    "",
    "<details>",
    `<summary>${s.showCriteria(rows.length)}</summary>`,
    "",
    `| ${s.criterionCol} | ${s.statusCol} | ${s.automationCol} | ${s.decidedByCol} |`,
    "| --- | :---: | :---: | --- |",
  ];
  for (const row of rows) {
    const owner = cell(ownerLabel(row, s.owner, lang));
    out.push(`| ${row.label} | ${row.inapplicable ? "NA" : row.status === "manual" ? "?" : row.status} | ${automationCell(standard, row.id)} | ${owner} |`);
  }
  out.push("", "</details>", "");
  return out;
}

/** Lines behind a `<details>` toggle. GFM renders Markdown inside one only after a blank line,
 *  hence the empty strings; the lines themselves are untouched, so every gate that reads them
 *  line by line (`check`'s §3/§4 scanners, `verify`'s worklist) reads them exactly as before. */
function folded(summary: string, lines: string[]): string[] {
  return ["<details>", `<summary>${summary}</summary>`, "", ...lines, "", "</details>", ""];
}

/** One table cell: Markdown-safe, single-line, with no pipe to split the row on. */
const cell = (text: string): string => mdCell(mdText(text));

/** The scale in reading order, lowest step first: « Non conforme sous 50 % · Partiellement
 *  conforme dès 50 % · Totalement conforme à 100 % ». */
function scaleText(scale: LevelStep[], lang: Lang): string {
  const s = L[lang];
  const asc = [...scale].sort((a, b) => a.min - b.min);
  return asc
    .map((l, i) => {
      const next = asc[i + 1];
      if (l.min === 0 && next) return s.scaleBelow(l.label, next.min);
      if (l.min === 100) return s.scaleAll(l.label);
      return s.scaleFrom(l.label, l.min);
    })
    .join(" · ");
}

/** THE SUMMARY — one screen that answers the three questions a reader opens the report with:
 *  where does the site stand, what has to be fixed, and what comes next.
 *
 *  It decides nothing. Whether a rate and a level may be stated comes from `conformityStatus`,
 *  their arithmetic from `reportSummary` over the same tally §1 prints; the rows are the §2 units (`prdUnits`), so a criterion listed here is exactly
 *  a criterion detailed there. Resolved to text once, here, and serialized twice — Markdown
 *  below, HTML in src/html-report.ts — so the two deliverables cannot word a level differently. */
export interface SummaryModel {
  title: string;
  /** The level (or, without a scale, the conformance verdict) of a validated audit, and « not
   *  validated » for any other: emphasized part, then its note. */
  headline: readonly [string, string];
  facts: { label: string; value: string }[];
  fix: {
    title: string;
    intro?: string;
    none?: string;
    columns: readonly string[];
    /** The « Pages » column header — present only when the audit has pages in scope. */
    pagesColumn?: string;
    rows: { icon: string; priority: string; criterion: string; occurrences: string; pages?: SummaryPages; fix: string }[];
    /** Under the table: why there is no URL at all, or why a page list may be incomplete. */
    pagesNote?: string;
    advisory?: string;
  };
  next?: { title: string; steps: Step[] };
}

/** Where one non-conformity was found, already cut to what a table cell can hold. */
export interface SummaryPages {
  /** The pages listed by name, most occurrences first. */
  listed: { name: string; url: string }[];
  /** Pages found but not listed. */
  more: number;
  /** Set when the criterion fails on every page in scope: the count of those pages. */
  all?: number;
  /** Occurrences no page claims. */
  orphans: number;
  /** The same occurrences, by what they were found in instead (`PageResolver.offPageKind`). */
  offPage?: Record<OffPageKind, number>;
  approximate: boolean;
}

/** How many pages a summary cell names before it counts the rest. */
const SUMMARY_PAGES_MAX = 3;

export function summaryModel(
  lang: Lang,
  std: string,
  standard: StandardId,
  tot: ReportTally,
  ncUnits: PrdUnit[],
  advisories: number,
  conformity: ConformityStatus,
  resolver?: PageResolver,
  average?: AverageRate,
): SummaryModel {
  const s = L[lang];
  const scale = conformityScale(standard, lang);
  const sum = conformity.status === "available" ? reportSummary(tot, scale) : undefined;
  const leveled = sum?.level !== undefined;

  let headline: readonly [string, string];
  const facts: SummaryModel["facts"] = [];
  if (conformity.status === "available") {
    const proof = `— ${conformityProof(conformity, lang)}.`;
    if (sum?.level) headline = [s.levelHead(std, sum.level.label), proof];
    else {
      const [state, note] = tot.nc > 0 ? s.verdictFailed(tot.nc) : s.verdictMet;
      headline = [s.verdictHead(std, state), `— ${note}`];
    }
    facts.push({ label: s.rateLabel, value: s.rateValue(conformity.pct, conformity.validated, conformity.applicable) });
    // The second rate of the RGAA method, beside the first — see `averageConformanceRate`.
    if (average?.pct != null)
      facts.push({
        label: s.averageRate,
        value: `${s.averageRateFact(average.pct, average.pages.length)}${average.excluded.length ? s.averageRateExcluded(average.excluded.length) : ""}${averageOutside(average, lang)}`,
      });
  } else if (conformity.reason === "nothing-applicable") headline = [s.levelNone(std), `— ${s.levelNoneNote}`];
  else headline = [s.unvalidatedHead(std), `— ${s.unvalidatedNote(unavailableReason(conformity, lang))}`];
  facts.push({ label: s.tallyLabel(tot.c + tot.nc + tot.manual), value: s.tallyValue(Math.max(0, tot.c - tot.na), tot.nc, tot.na, tot.manual) });
  if (leveled) facts.push({ label: s.scaleLabel, value: scaleText(scale, lang) });

  const withPages = resolver !== undefined && resolver.pages.length > 0;
  const rows = ncUnits.map((u) => {
    const m = auditorUnitModel(u, standard, lang);
    // One fix per row: a criterion failed by five different rules would otherwise turn one row
    // of the summary into a paragraph. The count says there are more; §2 carries all of them.
    const fixes = m.fixes;
    const fix = (fixes[0]?.short ?? "") + (fixes.length > 1 ? ` ${s.moreFixes(fixes.length - 1)}` : "");
    const occurrences = m.reach ? s.globalShort : String(m.occurrences);
    if (!withPages) return { icon: m.icon, priority: s.sev[u.severity], criterion: u.label, occurrences, fix };
    if (m.reach) {
      const pages: SummaryPages = { listed: [], more: 0, all: samplePages(resolver.pages).length, orphans: 0, approximate: false };
      return { icon: m.icon, priority: s.sev[u.severity], criterion: u.label, occurrences, pages, fix };
    }
    const found = occurrencesByPage(m.normative, resolver);
    // « Every page » is a finding in itself: the defect lives in something all pages share, and is
    // fixed once. Below four pages, naming them is as short as saying so. Every page OF THE
    // SAMPLE: a journey state or a stray route is not a page the sentence is about.
    const total = samplePages(resolver.pages).length;
    const all = total > SUMMARY_PAGES_MAX && samplePages(found.pages.map((x) => x.page)).length === total ? total : undefined;
    const listed = all ? [] : found.pages.slice(0, SUMMARY_PAGES_MAX).map(({ page }) => ({ name: pageLabel(page, lang), url: page.url }));
    const pages: SummaryPages = {
      listed,
      more: all ? 0 : Math.max(0, found.pages.length - SUMMARY_PAGES_MAX),
      ...(all ? { all } : {}),
      orphans: found.orphans,
      offPage: found.offPage,
      approximate: found.approximate && !all,
    };
    return { icon: m.icon, priority: s.sev[u.severity], criterion: u.label, occurrences, pages, fix };
  });
  const pagesNote = !ncUnits.length ? undefined : !withPages ? s.noPagesNote : rows.some((r) => r.pages?.approximate) ? s.approximateNote : undefined;

  const steps: Step[] = [];
  if (sum?.level) {
    const after = sum.afterFix;
    if (after) {
      const reached = after.level && after.level.min !== sum.level.min ? after.level.label : undefined;
      steps.push(s.stepFix(tot.nc, after.pct, after.validated, sum.rate.applicable, reached));
    } else steps.push(s.stepTop);
  } else {
    if (tot.nc > 0) steps.push(s.stepFixCore(tot.nc));
    if (tot.manual > 0) steps.push(s.stepOpenCore(tot.manual));
    if (conformity.status === "unavailable" && conformity.reason === "stale-evidence") steps.push(s.stepRecollect);
    else if (conformity.validation === "not-validated" && !isCore(standard)) steps.push(s.stepValidate);
  }

  return {
    title: s.summaryTitle,
    headline,
    facts,
    fix: {
      title: s.fixTitle,
      ...(ncUnits.length ? { intro: s.fixIntro(ncUnits.length) } : { none: s.fixNone }),
      columns: s.fixCols,
      ...(withPages ? { pagesColumn: s.pagesCol } : {}),
      rows,
      ...(pagesNote ? { pagesNote } : {}),
      ...(advisories ? { advisory: s.fixAdvisory(advisories) } : {}),
    },
    ...(steps.length ? { next: { title: sum?.level && sum.afterFix ? s.nextTitle : s.nextTitleCore, steps } } : {}),
  };
}

/** The words of a « Pages » cell, before any markup: the listed pages, then what they leave out.
 *  `link` decides how a page is written — a Markdown link, or its bare name. */
export function summaryPagesText(p: SummaryPages | undefined, lang: Lang, link: (name: string, url: string) => string): string {
  const s = L[lang];
  if (!p) return "—";
  const parts: string[] = [];
  if (p.all) parts.push(s.allPages(p.all));
  else if (p.listed.length) parts.push(p.listed.map((x) => link(x.name, x.url)).join(", ") + (p.more ? ` ${s.morePages(p.more)}` : ""));
  if (p.orphans) {
    // Where an occurrence with no page was found instead, when that is known (#232).
    const by = p.offPage ?? { component: 0, document: 0, unknown: p.orphans };
    if (by.component) parts.push(s.offPageComponent(by.component));
    if (by.document) parts.push(s.offPageDocument(by.document));
    if (by.unknown) parts.push(s.offPage(by.unknown));
  }
  if (!parts.length) return "—";
  return parts.join(" · ") + (p.approximate ? ` ${s.atLeast}` : "");
}

function pagesCell(p: SummaryPages | undefined, lang: Lang): string {
  // The links are built on escaped names; only the pipe still needs escaping inside a cell.
  return mdCell(summaryPagesText(p, lang, mdLink));
}

/** The summary as report Markdown. No line takes a gated shape — no header rate, no
 *  `**label** : <id>` line, no checkbox — so no gate can read it as a second claim. */
function renderSummary(m: SummaryModel, lang: Lang): string[] {
  const s = L[lang];
  const out: string[] = [`## ${m.title}`, "", `**${m.headline[0]}** ${m.headline[1]}`, ""];
  for (const f of m.facts) out.push(`- **${f.label}** : ${f.value}`);
  out.push("", `### ${m.fix.title}`, "");
  if (m.fix.none) out.push(m.fix.none, "");
  else {
    out.push(`${m.fix.intro} ${s.fixDetail}`, "");
    const [priority, criterion, occurrences, fix] = m.fix.columns;
    if (m.fix.pagesColumn) {
      out.push(`| ${priority} | ${criterion} | ${occurrences} | ${m.fix.pagesColumn} | ${fix} |`, "| --- | --- | :---: | --- | --- |");
      for (const r of m.fix.rows)
        out.push(`| ${r.icon} ${r.priority} | ${cell(r.criterion)} | ${r.occurrences} | ${pagesCell(r.pages, lang)} | ${cell(r.fix)} |`);
    } else {
      out.push(`| ${priority} | ${criterion} | ${occurrences} | ${fix} |`, "| --- | --- | :---: | --- |");
      for (const r of m.fix.rows) out.push(`| ${r.icon} ${r.priority} | ${cell(r.criterion)} | ${r.occurrences} | ${cell(r.fix)} |`);
    }
    out.push("");
  }
  if (m.fix.pagesNote) out.push(`> ${m.fix.pagesNote}`, "");
  if (m.fix.advisory) out.push(`_${m.fix.advisory}_`, "");
  if (m.next) {
    out.push(`### ${m.next.title}`, "");
    m.next.steps.forEach(([what, rest], i) => out.push(`${i + 1}. **${what}**${rest}`));
    out.push("");
  }
  return out;
}

/** One `##` section of a rendered report, kept WHOLE.
 *
 *  `lines` is exactly what was rendered — heading included — so a consumer that keeps a
 *  section shows the artifact's own words rather than a re-rendering that could disagree with
 *  the document a reader opens next. */
export interface ReportSection {
  heading: string;
  lines: string[];
  get text(): string;
}

/** Split a rendered report into its preamble and its `##` sections.
 *
 *  For any surface with a byte budget. Cutting a rendered document at an OFFSET lands mid-table
 *  (GFM renders the rest as prose) or inside an unterminated fence, where everything after it is
 *  swallowed into code — so a comment that must fit drops whole sections instead, and says which.
 *
 *  Fence-aware on purpose: a report embeds the audited source as evidence, and audited source is
 *  allowed to contain a line starting with `## `. Treating one as a boundary would split a
 *  document in the middle of the proof for a non-conformity. */
export function splitReportSections(md: string): { preamble: string[]; sections: ReportSection[] } {
  const lines = md.split("\n");
  const preamble: string[] = [];
  const sections: ReportSection[] = [];
  let current: string[] | null = null;
  let fence: string | null = null;
  const push = (l: string): void => {
    if (current) current.push(l);
    else preamble.push(l);
  };
  for (const line of lines) {
    const f = /^\s*(```+|~~~+)/.exec(line);
    if (f) {
      const mark = f[1]!;
      if (fence === null) fence = mark[0]!.repeat(mark.length);
      else if (mark.startsWith(fence[0]!) && mark.length >= fence.length) fence = null;
      push(line);
      continue;
    }
    if (fence === null && line.startsWith("## ")) {
      current = [line];
      const own = current;
      sections.push({
        heading: line,
        lines: own,
        get text() {
          return own.join("\n");
        },
      });
      continue;
    }
    push(line);
  }
  return { preamble, sections };
}

/** The per-page rate table, as its own report section. Shares every helper with the per-page
 *  dossier's index (src/pages-report.ts), so the number here and the number there are the same
 *  computation and not two that happen to agree today. */
function renderPageRates(r: AuditResult, pages: PageResult[], standard: StandardId, lang: Lang): string[] {
  if (!pages.length) return [];
  const s = L[lang];
  const conformity = conformityStatus(r, standard);
  const rateCol = conformity.status === "available" ? s.conformanceCol : s.countsCol;
  const out: string[] = [`## 📋 ${s.pageRatesTitle}`, "", `> ${s.pageRatesNote}`, ""];
  out.push(`| ${s.pageCol} | ${s.urlCol} | ${s.basisCol} | ${rateCol} |`);
  out.push("| --- | --- | --- | --- |");
  for (const p of pages) {
    const rows = pageCriterionRows(r, p, standard, lang);
    out.push(`| ${mdName(p.name)}${p.auth ? " 🔒" : ""} | ${mdCell(mdCode(p.url))} | ${basisLabel(p.basis, lang)} | ${pageStanding(rows, conformity, lang)} |`);
  }
  out.push("");
  return out;
}

/** What both documents are rendered from — computed once, so the report and its annex cannot
 *  disagree about a unit, a page or a rate. */
interface RenderOpts {
  std: string;
  groupHead: string;
  groups: ReportGroup[];
  standard: StandardId;
  derivedOf?: string;
  partialAudit?: string[];
  /** A pack report's counts and provenance, for the annex. Absent for the core WCAG report. */
  conformance?: { rate: ConformanceRate; provenance: ReturnType<typeof decisionProvenance> };
  // Where this report will be WRITTEN. Only used to resolve the per-page screenshots
  // relatively; absent ⇒ paths relative to the CWD, which is what stdout wants.
  outDir?: string;
  // The annotated crop for an occurrence, when the evidence tier drew one. Absent ⇒ every
  // byte below is what it was before the tier existed (tests/__snapshots__/auditor).
  cropFor?: AuditorCropLookup;
}

/** The two files one `report` run writes: the report a reader opens, and its technical annex. */
export interface ReportDocuments {
  /** `<standard>-<date>.md` — for every reader: level, what to fix, on which pages. */
  report: string;
  /** Its annex — code locations, method, commands, the exhaustive grid. */
  annex: string;
  reportFile: string;
  annexFile: string;
  /** Every test on every page and state, the source of both documents' counts. */
  record: TestRecord;
}

/** `wcag-2026-09-17.md` / `rgaa-2026-09-17.md` — the name every script already globs. */
export function reportFileName(standard: StandardId, date: string): string {
  return `${isCore(standard) ? "wcag" : standard}-${date}.md`;
}

/** The annex's name. Deliberately NOT `<standard>-*.md`: scripts glob `audits/rgaa-*.md` for THE
 *  report, and a second match would hand them the annex as well. */
export function annexFileName(standard: StandardId, date: string, lang: Lang): string {
  return `${lang === "fr" ? "annexe-technique" : "technical-annex"}-${isCore(standard) ? "wcag" : standard}-${date}.md`;
}

/** The first line of an annex. Lets `withReportAnnexes` recognise a document that already carries
 *  its annex — `renderReport`'s joined output saved as one file — instead of looking for a file
 *  that has no reason to exist. */
function annexMarker(file: string): string {
  return `<!-- ultra11y:annex ${file} -->`;
}

/** What ties a report to its annex: two annexes may share their name and every count. */
const annexSeal = (file: string, annex: string): string => `<!-- ultra11y:sealed-annex ${file} ${annexDigest(annex)} -->`;
/** Over the text alone: a checkout that rewrites the line ends, or an editor the last one, changes nothing. */
const annexDigest = (annex: string): string => createHash("sha256").update(reportText(annex).trim()).digest("hex");

const SEALED = {
  fr: {
    none: (file: string) =>
      `Annexe technique invérifiable : ce rapport ne porte pas l'empreinte de son annexe (il date d'une version qui ne l'écrivait pas, ou elle a été retirée), et rien ne prouve que ${file} soit la sienne. Régénérez les deux avec \`ultra11y report\`.`,
    other: (file: string) =>
      `L'annexe technique ${file} n'est pas celle avec laquelle ce rapport a été écrit : celle d'un autre rapport, ou modifiée depuis. Régénérez les deux avec \`ultra11y report\`.`,
  },
  en: {
    none: (file: string) =>
      `Technical annex not verifiable: this report carries no digest of its annex (it was written by a version that wrote none, or it was taken out), and nothing proves that ${file} is its own. Re-run \`ultra11y report\`, which writes both.`,
    other: (file: string) =>
      `The technical annex ${file} is not the one this report was written with: another report's, or changed since. Re-run \`ultra11y report\`, which writes both.`,
  },
} as const;

/** Where each joined annex opens: its marker, on a line of its own. */
const annexMarks = (md: string): RegExpMatchArray[] => [...md.matchAll(/^<!-- ultra11y:annex (\S+) -->[ \t]*$/gm)];

/** Is each annex joined to `md` the one its report was written with? One sentence per annex that is
 *  not, or that nothing allows to say it of. */
export function annexIssues(text: string, lang: Lang): string[] {
  const md = reportText(text);
  const marks = annexMarks(md);
  // Only the report says what its annex is: a digest read further down is the annex's own word.
  const report = md.slice(0, marks[0]?.index);
  return marks.flatMap((mark, i) => {
    const file = mark[1]!;
    const said = [...report.matchAll(/^<!-- ultra11y:sealed-annex (\S+) ([0-9a-f]{64}) -->/gm)].find((s) => s[1] === file)?.[2];
    if (!said) return [SEALED[lang].none(file)];
    return said === annexDigest(md.slice(mark.index, marks[i + 1]?.index)) ? [] : [SEALED[lang].other(file)];
  });
}

/** An annex link, as the report writes it: a bare file name beside the report, nothing else. */
const ANNEX_LINK = /\]\(<?((?:annexe-technique|technical-annex)-[A-Za-z0-9._-]+\.md)>?\)/g;
/** The annexes a report links to, by file name. */
export const linkedAnnexes = (md: string): string[] => [...new Set([...md.matchAll(ANNEX_LINK)].map((m) => m[1]!))];

/** The gated document: the report, then its annex — exactly what `check` and `verify` read off
 *  disk (`withReportAnnexes`). The gates need both halves: the §1–5 structure and the headline
 *  rate are in the report, the occurrence checklist every non-conformity is verified against and
 *  the grid the automatic rate is checked against are in the annex. */
export function joinReportDocuments(report: string, annex: string): string {
  return `${report.trimEnd()}\n\n${annex}`;
}

/** Append the annexes a report on disk links to, so a gate reads the whole deliverable.
 *
 *  FAILS CLOSED. A report whose annex is missing has lost the evidence its non-conformities are
 *  verified against: returning the report alone would give `verify` an empty worklist and let
 *  `check` pass a document nobody can audit. So has one whose annex is empty, or another report's:
 *  an annex opens with the marker of its own name, and is the text the report holds the digest of,
 *  whether it was joined here or before. Only bare `annexe-technique-*.md` /
 *  `technical-annex-*.md` names beside the report are followed — never a path. */
export function withReportAnnexes(text: string, reportPath: string, read: (path: string) => string, lang: Lang = "en"): string {
  const md = reportText(text);
  let out = md;
  const joined = new Set(annexMarks(md).map((m) => m[1]));
  for (const name of linkedAnnexes(md)) {
    if (joined.has(name)) continue;
    const path = join(dirname(reportPath), name);
    let annex: string;
    try {
      annex = reportText(read(path));
    } catch {
      throw new Error(`technical annex not found: ${path} (linked from ${reportPath}) — re-run \`ultra11y report\`, which writes both files.`);
    }
    if (!annex.trimStart().startsWith(annexMarker(name)))
      throw new Error(
        `not the technical annex of this report: ${path} (linked from ${reportPath}) is ${annex.trim() ? "another document" : "empty"} — re-run \`ultra11y report\`, which writes both files.`,
      );
    out = joinReportDocuments(out, annex);
  }
  const [issue] = annexIssues(out, lang);
  if (issue) throw new Error(`${reportPath}: ${issue}`);
  return out;
}

/** The business partial-audit banner: the same criteria as `partialAuditBanner`, without the
 *  commands — those are in the annex, next to the rest of the procedure. */
function partialAuditBusiness(lang: Lang, untested: string[]): string {
  const set = new Set(untested);
  return L[lang].partialAuditBusiness(
    NEEDS_RENDERING.filter((c) => set.has(c.sc))
      .map((c) => c.label[lang])
      .join(", "),
  );
}

/** A page address a reader can click, or read when it cannot be a link. */
function urlText(url: string): string {
  return isLinkableUrl(url) ? `<${url.replace(/</g, "%3C").replace(/>/g, "%3E")}>` : mdCode(url);
}

/** One non-conformity for the report's reader: what is wrong, where (pages and their URLs), and
 *  what to do. The criterion line keeps the `**<criterion>** : <id> — <title>` grammar `check`
 *  projects the NC set from; the file:line checklist `verify` works on is in the annex. */
function renderReaderUnit(
  u: PrdUnit,
  standard: StandardId,
  lang: Lang,
  resolver: PageResolver,
  cropFor?: AuditorCropLookup,
  causes: readonly RootCause[] = [],
): string[] {
  const s = L[lang];
  const m = auditorUnitModel(u, standard, lang);
  const mine = causes.filter((c) => c.criteria.includes(u.criteriaId));
  const out: string[] = [
    ...(mine.length ? [`<a id="${criterionAnchor(u.criteriaId)}"></a>`] : []),
    `#### ${m.icon} ${m.label}`,
    "",
    `**${m.criterion.label}** : ${m.criterion.value}`,
    "",
  ];
  if (mine.length) out.push(`**${partOfLabel(lang)}** : ${mine.map((c) => `[${causeLinkText(c, lang)}](#${causeAnchor(c)})`).join(", ")}`, "");
  out.push(
    `**${s.problem}** : ${m.reach ? m.statement : readerMessages(m.normative, lang).map(mdText).join(" ; ")}${m.reach ? "" : ` (${s.occShort(m.occurrences)})`}`,
    "",
  );
  // One picture of the defect, when the evidence tier drew one: it says more to this reader than
  // any selector. Every other crop hangs off its occurrence in the annex.
  const example = cropFor ? m.normative.map((f) => cropFor(f)).find((c) => c !== undefined) : undefined;
  if (example) out.push(`![${example.alt}](${example.href})`, "");
  if (m.reach) out.push(`**${s.pagesConcerned}** : ${m.reach}`, "");
  else if (resolver.pages.length) {
    const { pages, offPage, approximate } = occurrencesByPage(m.normative, resolver);
    const total = samplePages(resolver.pages).length;
    const lines: string[] = [];
    if (total > 3 && samplePages(pages.map((x) => x.page)).length === total) lines.push(`- ${s.everyPage(total)}`);
    else {
      for (const { page, count } of pages.slice(0, READER_PAGES_MAX)) lines.push(`- ${mdName(pageLabel(page, lang))} : ${urlText(page.url)} (${count})`);
      if (pages.length > READER_PAGES_MAX) lines.push(`- ${s.morePagesConcerned(pages.length - READER_PAGES_MAX)}`);
    }
    if (offPage.component) lines.push(`- ${s.orphanComponent(offPage.component)}`);
    if (offPage.document) lines.push(`- ${s.orphanDocument(offPage.document)}`);
    if (offPage.unknown) lines.push(`- ${s.orphanOccurrences(offPage.unknown)}`);
    out.push(`**${approximate ? s.pagesConcernedAtLeast : s.pagesConcerned}** :`, "", ...lines, "");
  } else {
    out.push(`**${s.whereCode}** : ${s.inCodeOnly(m.occurrences)}`, "");
  }
  if (m.fixes.length) out.push(...fixLines(s.expectedFix, m.fixes), "");
  if (m.outcome) out.push(`**${m.outcome.label}** : ${mdText(m.outcome.value)}`, "");
  return out;
}

/** What a finding says, in the words a reader of the report can use.
 *
 *  axe-core speaks English and names its rule (« Links must have discernible text (axe:
 *  link-name) »), which belongs to the annex. The report
 *  prefers the engine's own French wording of the same defect when the criterion has one, and
 *  falls back to the axe message, stripped of its rule id, when it does not — a criterion is
 *  never left without its problem stated. */
function readerMessages(findings: Finding[], lang: Lang): string[] {
  const own = findings.filter((f) => !f.ruleId.startsWith("axe:"));
  const from = own.length ? own : findings;
  return [...new Set(from.map((f) => resolveMessage(f, lang).replace(/\s*\(axe: [^)]*\)\s*$/, "")))].filter(Boolean);
}

/** The criteria ONE page fails, in the active standard's terms, with the occurrences behind each.
 *  The page sheet's own units, so this list, the sheet and the per-page grid cannot disagree. */
function pageFailingCriteria(r: AuditResult, page: PageResult, standard: StandardId, lang: Lang): { label: string; count: string }[] {
  return partitionUnits(prdUnits(pageView(r, page), standard, lang, page.id)).nc.map((u) => ({
    label: u.label,
    count: u.global ? globalStatement(u, lang) : L[lang].occShort(u.findings.filter((f) => !f.advisory).length),
  }));
}

/** How many pages a reader block lists by URL before counting the rest. */
const READER_PAGES_MAX = 10;

/** One recommendation, in one line, located by page rather than by file. */
function renderReaderAdvisory(u: PrdUnit, lang: Lang, resolver: PageResolver): string {
  const s = L[lang];
  const messages = readerMessages(u.findings, lang);
  const fixes = fixesOf(u.findings, lang);
  let where = s.occShort(u.findings.length);
  if (resolver.pages.length) {
    const { pages } = occurrencesByPage(u.findings, resolver);
    if (pages.length) {
      const shown = pages.slice(0, 3).map(({ page }) => mdLink(page.name, page.url));
      where += ` : ${shown.join(", ")}${pages.length > 3 ? ` ${s.morePages(pages.length - 3)}` : ""}`;
    }
  }
  const suggestion = fixes.length ? ` — _${s.suggestion}_ : ${fixes.map((f) => mdText(f.text)).join(" ; ")}` : "";
  return `- 💡 **${u.label}** — ${messages.map(mdText).join(" ; ")} (${where})${suggestion}`;
}

// Shared renderer over normalized groups/rows — keeps the WCAG and pack reports identical
// in shape. `groupHead` labels the synthesis column ("WCAG guideline" / "theme"). `standard`
// drives the NC section below (`prdUnits`/`renderAuditorUnit` are standard-aware).
//
// TWO DOCUMENTS, ONE DERIVATION. The report is written for a reader who decides and plans — a
// product owner, a project lead, an accessibility referent: where the site stands, what to fix,
// on which pages, at which URL. Everything that serves the person DOING the fix or checking the
// audit — `file:line`, selectors, the tool's method, its automatic rate, its commands, the S/R/J
// contract — is in the annex. Both come out of the same units, pages and tallies, computed once
// here.
/** The « Documents téléchargeables » section, decided ONCE for every renderer — the Markdown
 *  report below and the HTML one (src/html-report.ts) print these rows, never their own. */
export interface DocumentsModel {
  title: string;
  /** The caveat: a row with nothing found is not a pass. */
  note: string;
  columns: string[];
  rows: { cells: string[]; unreadable: boolean }[];
}

/** « Documents téléchargeables » — every PDF the run read, one row each, with the outcome of
 *  every document check. Worded so that a row with nothing found cannot be read as a pass: the
 *  checks prove the absence of gross failures, and PDF/UA conformance is a validator's verdict.
 *  `undefined` when the run read no document. Cells are plain text; each renderer escapes. */
export function documentsModel(r: AuditResult, lang: Lang): DocumentsModel | undefined {
  const docs = r.documents ?? [];
  if (!docs.length) return undefined;
  const fr = lang === "fr";
  const RULES = ["pdf-untagged", "pdf-lang-missing", "pdf-title-missing", "pdf-no-text", "pdf-structure-shallow"] as const;
  const head: Record<(typeof RULES)[number], string> = fr
    ? {
        "pdf-untagged": "Balisé",
        "pdf-lang-missing": "Langue",
        "pdf-title-missing": "Titre affiché",
        "pdf-no-text": "Texte",
        "pdf-structure-shallow": "Structure",
      }
    : {
        "pdf-untagged": "Tagged",
        "pdf-lang-missing": "Language",
        "pdf-title-missing": "Title shown",
        "pdf-no-text": "Text",
        "pdf-structure-shallow": "Structure",
      };
  const mark = (o: string | undefined): string =>
    o === "fail" ? (fr ? "❌ non" : "❌ no") : o === "not-detected" ? (fr ? "— rien relevé" : "— none found") : fr ? "· non vérifié" : "· not checked";
  const rows = docs.map((d) => {
    const name = d.url ?? d.file;
    const label = d.title ? `${name} — « ${d.title.slice(0, 60)} »` : name;
    const linked = d.pages?.length ? d.pages.join(", ") : "—";
    if (!d.readable)
      return {
        unreadable: true,
        cells: [
          label,
          linked,
          fr ? `⚠️ illisible (${d.unreadable ?? "?"}) — à ouvrir et juger à la main` : `⚠️ unreadable (${d.unreadable ?? "?"}) — open and judge it by hand`,
          ...RULES.slice(1).map(() => ""),
        ],
      };
    return { unreadable: false, cells: [label, linked, ...RULES.map((id) => mark(d.checks[id]))] };
  });
  return {
    title: fr ? "Documents téléchargeables" : "Downloadable documents",
    note: fr
      ? "Chaque document PDF lu, avec chacun de ses contrôles. « rien relevé » ne veut pas dire conforme : ces contrôles détectent les défauts grossiers (non balisé, sans langue, sans titre, sans texte), jamais la conformité PDF/UA, que seul un validateur (veraPDF, PAC) établit. Le critère reste à juger : une version alternative accessible peut exister."
      : "Every PDF document read, with each of its checks. « none found » does not mean conforming: these checks find the gross failures (untagged, no language, no title, no text), never PDF/UA conformance, which only a validator (veraPDF, PAC) establishes. The criterion remains to be judged: an accessible alternative version may exist.",
    columns: [fr ? "Document" : "Document", fr ? "Pages qui le lient" : "Linked from", ...RULES.map((id) => head[id])],
    rows,
  };
}

function renderDocuments(r: AuditResult, lang: Lang): string[] {
  const m = documentsModel(r, lang);
  if (!m) return [];
  const docs = r.documents ?? [];
  const out: string[] = [
    '<a id="documents"></a>',
    `## 📎 ${m.title}`,
    "",
    `> ${m.note}`,
    "",
    `| ${m.columns.join(" | ")} |`,
    `| --- | --- |${" --- |".repeat(m.columns.length - 2)}`,
  ];
  m.rows.forEach((row, i) => {
    const d = docs[i]!;
    // The Markdown dresses the same cells: the URL and title escaped, page ids as code.
    const name = mdName(d.url ?? d.file);
    const label = d.title ? `${name} — « ${mdName(d.title.slice(0, 60))} »` : name;
    const linked = d.pages?.length ? d.pages.map((p) => `\`${p}\``).join(", ") : "—";
    if (row.unreadable) {
      out.push(`| ${label} | ${linked} | ${row.cells[2]} |${" |".repeat(m.columns.length - 3)}`);
      return;
    }
    out.push(`| ${label} | ${linked} | ${row.cells.slice(2).join(" | ")} |`);
  });
  out.push("");
  return out;
}

const contrastTotals = (scope: ContrastScope, subject: ContrastMeasure["subject"]): ContrastTally => {
  const total: ContrastTally = { pass: 0, fail: 0, exempt: 0, unmeasured: 0 };
  for (const state of Object.values(scope.states)) for (const k of Object.keys(total) as (keyof ContrastTally)[]) total[k] += state[subject][k];
  return total;
};

const OPEN_CONTRASTS_SHOWN = 30;

/** The elements whose contrast stays unknown (#264): which, why, and in which captured states. */
function renderOpenContrasts(
  scope: ContrastScope | undefined,
  lang: Lang,
  s: { contrastOpenTitle: string; contrastOpen: string; contrastSubject: Record<ContrastMeasure["subject"], string>; contrastMore: (n: number) => string },
): string[] {
  const rows = new Map<string, string[]>();
  for (const [state, { unmeasured }] of Object.entries(scope?.states ?? {}))
    for (const m of unmeasured) {
      const row = `- \`${m.selector}\` (${s.contrastSubject[m.subject]}) : ${contrastCause(m.unresolved ?? "colour-syntax", lang)}`;
      const states = rows.get(row) ?? [];
      if (!states.includes(state)) states.push(state);
      rows.set(row, states);
    }
  if (!rows.size) return [];
  const shown = [...rows].slice(0, OPEN_CONTRASTS_SHOWN).map(([row, states]) => `${row} (${states.join(", ")})`);
  const rest = rows.size - shown.length;
  return [`## ${s.contrastOpenTitle}`, "", `> ${s.contrastOpen}`, "", ...shown, ...(rest > 0 ? [`- ${s.contrastMore(rest)}`] : []), ""];
}

function render(r: AuditResult, lang: Lang, opts: RenderOpts): ReportDocuments {
  const s = L[lang];
  const reportFile = reportFileName(opts.standard, r.date);
  const annexFile = annexFileName(opts.standard, r.date, lang);
  const rows = opts.groups.flatMap((g) => g.rows);
  const tot = reportTotals(opts.groups);
  // Attribute the findings to their pages FIRST — the summary and §2 say where each defect is,
  // and both page sections join on `Finding.page`. A finding merged from a dynamic scan carries
  // only the scanned URL in `file` until `attributePages` resolves it. `audit` and `scan` already
  // do this when they write the JSON, but a report rendered from an audit produced any other way
  // (a sample-only merge, a hand-assembled result) would otherwise show every page as empty —
  // which reads as "clean", the one thing this tool must never say by accident. The resolver's
  // attribution is an idempotent enrichment: it only fills `page` where something establishes it.
  const resolver = pageResolver(r);
  const pageScope = resolver.pages;
  // `prdUnits` once: the summary table, §2 and the annex list the same units, in the same order.
  const { nc: ncUnits, advisory: advisoryUnits } = partitionUnits(prdUnits(r, opts.standard, lang));
  // WHAT THIS RUN DID, read off the run rather than off the engine's capabilities.
  const pagesRead = r.scope.pagesAudited?.length ?? 0;
  const derivedPages = pageScope.length ? derivePages(r, pageScope) : [];
  // THE ONE ANSWER to « may this document state a rate or a level? » (src/conformity.ts).
  const conformity = conformityStatus(r, opts.standard);
  // The RGAA « taux moyen » — published wherever the global conformity rate is, and only there.
  const average =
    conformity.status === "available" && derivedPages.length ? averageConformanceRate(r, derivedPages, opts.standard, lang, conformity) : undefined;

  // ================================ THE REPORT ================================
  const out: string[] = [];
  out.push(`# ${s.title(opts.std)}`, "");
  out.push(`- **${s.date}** : ${r.date}`);
  if (pageScope.length) {
    // THE SAMPLE'S PAGES, COUNTED AS PAGES (#232) — then the journey states and the routes
    // outside the sample, each on its own line: an eleven-page sample is not « 30 pages ».
    const listLine = (label: string, list: PageScope[]) => {
      const names = list.slice(0, 8).map((p) => mdName(p.name));
      return `- **${label}** : ${list.length} — ${names.join(", ")}${list.length > 8 ? ` ${s.morePagesAudited(list.length - 8)}` : ""}`;
    };
    const sample = samplePages(pageScope);
    if (sample.length) out.push(listLine(s.pagesAudited, sample));
    const routes = pageScope.filter((p) => p.kind === "out-of-sample");
    if (routes.length) out.push(listLine(s.outOfSampleAudited, routes));
    const states = pageScope.filter((p) => p.kind === "journey-state");
    if (states.length) out.push(listLine(s.journeyStatesAudited, states));
    const captures = pageScope.filter((p) => p.kind === "page-state");
    if (captures.length) out.push(listLine(s.pageStatesAudited, captures));
  } else {
    out.push(`- **${s.scope}** : ${s.sourceOnlyScope(r.scope.files)}`);
  }
  // THE HEADLINE. A pack report leads with the standard's own formula, both operands in the open,
  // and with who validated the grid — or says that nobody did, with what is missing.
  if (conformity.status === "available") {
    out.push(
      `- **${s.conformanceRate(opts.std)}** : ${conformity.pct}% — ${s.conformanceShort(conformity.validated, conformity.applicable)}`,
      `- **${s.validation}** : ${mdText(conformityProof(conformity, lang))}`,
    );
    // No operands on this line, on purpose: it is a mean of per-page ratios, not one ratio, and
    // `check` reads `(a ÷ b)` in a header bullet as a pair the synthesis table must license. The
    // per-page operands are in the « Critères par page » table.
    if (average) out.push(`- ${averageRateLine(average, lang)}`);
  } else if (conformity.reason === "nothing-applicable") {
    // NO APPLICABLE CRITERION IS NOT A HUNDRED PER CENT.
    out.push(`- **${s.conformanceRate(opts.std)}** : ${s.conformanceNone(tot.na)}`);
  } else out.push(`- **${s.conformanceRate(opts.std)}** : ${conformityNotice(conformity, lang)}`);
  out.push("");
  // The caveats that change what a reader may conclude stay in sight — worded for that reader.
  if (opts.partialAudit?.length) out.push(`> 🚨 ${partialAuditBusiness(lang, opts.partialAudit)}`, "");
  if (r.scope.truncated || r.scope.captureCoverage?.blindSpots.length) out.push(`> ⚠️ ${s.scopeCaveat}`, "");
  if (r.scope.collection && r.scope.collection.status !== "complete")
    out.push(...collectionLines(r.scope.collection, lang, 5).map((l, i) => (i ? `> ${l.trim()}` : `> ⚠️ ${l}\n>`)), "");
  out.push(`> ${aidNotice(lang)}`, "", `> ${s.annexPointer(annexFile)}`, "");
  const sealAt = out.length; // its digest, once the annex is written

  // The report opens on the summary — the level and what to fix — so the index comes right
  // after it, never before. Optional sections are left out when this run has none, so every
  // entry is a link that resolves.
  out.push(...renderSummary(summaryModel(lang, opts.std, opts.standard, tot, ncUnits, advisoryUnits.length, conformity, resolver, average), lang));

  // THE COMPONENTS FIRST (#268): one carousel fixed closes several of the entries below. A view of
  // the same units, which counts nothing.
  const grouped = rootCauses(r, opts.standard, { baseDir: process.cwd() });
  const causes = causesSection(grouped, opts.standard, lang);
  const reviewed = humanReviewSection(r, opts.standard, lang, annexFile);
  const contents: [string, string][] = [
    ...(causes.length ? [["causes", `🧩 ${causesTitle(lang)}`] as [string, string]] : []),
    ["synthesis", s.synthTitle(opts.groupHead)],
    ["tests-executed", `🔎 ${testRecordTitle(lang)}`],
    ...(reviewed.length ? [["human-review", humanReviewTitle(lang)] as [string, string]] : []),
    ["non-conformities", s.ncTitle],
    ...(advisoryUnits.length ? [["recommendations", `💡 ${s.recTitle}`] as [string, string]] : []),
    ...(derivedPages.length ? [["page-rates", `📋 ${s.pageRatesTitle}`] as [string, string]] : []),
    ...(derivedPages.length ? [["page-findings", `📄 ${s.perPageTitle}`] as [string, string]] : []),
    ...(r.documents?.length ? [["documents", `📎 ${lang === "fr" ? "Documents téléchargeables" : "Downloadable documents"}`] as [string, string]] : []),
    ["conforming", s.cTitle],
    ["not-applicable", s.naTitle],
    ["to-assess", s.manualTitle],
  ];
  out.push(`## ${s.contents}`, "", ...contents.map(([id, title]) => `- [${title}](#${id})`), "");

  out.push(...causes);

  // 1. synthesis
  const th = s.th(opts.groupHead);
  out.push('<a id="synthesis"></a>', `## ${s.synthTitle(opts.groupHead)}`, "");
  out.push(`| ${th.join(" | ")} |`);
  out.push(`|${"---|".repeat(th.length)}`);
  for (const g of opts.groups) {
    const t = tallyRows(g.rows);
    out.push(`| ${g.key} ${g.title} | ${t.c} | ${t.nc} | ${t.na} | ${t.manual} |`);
  }
  out.push(`| **${s.total}** | **${tot.c}** | **${tot.nc}** | **${tot.na}** | **${tot.manual}** |`, "");
  // SAY THAT NA IS A SUBSET OF C: anyone adding the four columns would otherwise overshoot the
  // criterion count and conclude the grid is wrong.
  out.push(`> ${naSubsetNote(tot, lang)}`, "");

  // What was really carried out, apart from what was concluded (#276). The rows are in the annex.
  const record = testRecord(r, opts.standard);
  out.push(...testRecordSection(record, lang, annexFile));
  // Who reviewed what: a proposal and a decision are never to be taken for one another (#271).
  out.push(...reviewed);

  // 2. non-conformities by priority — the reader's block: problem, pages, fix. Built from the
  // SAME units `prd`/GitHub issues use, so a criterion here is exactly a backlog item.
  out.push('<a id="non-conformities"></a>', `## ${s.ncTitle}`, "");
  if (ncUnits.length === 0) {
    out.push(s.none, "");
  } else {
    out.push(`> ${s.ncIntro}`, "");
    for (const sev of SEV_ORDER) {
      const group = ncUnits.filter((u) => u.severity === sev);
      if (!group.length) continue;
      out.push(`### ${ICON[sev]} ${s.sev[sev]} (${group.length})`, "");
      for (const u of group) out.push(...renderReaderUnit(u, opts.standard, lang, resolver, opts.cropFor, grouped.causes));
    }
  }

  // Recommendations (non-normative) — UNNUMBERED, outside §2, one line each: they change no level.
  if (advisoryUnits.length) {
    out.push('<a id="recommendations"></a>', `## 💡 ${s.recTitle}`, "", `> ${s.recNote}`, "");
    for (const u of advisoryUnits) out.push(renderReaderAdvisory(u, lang, resolver));
    out.push("");
  }

  // « Critères par page » — each audited page, its URL and its rate or its counts, through
  // `pageStanding`, the per-page dossier's own helper.
  if (derivedPages.length) {
    out.push('<a id="page-rates"></a>', `## 📋 ${s.pageRatesTitle}`, "", `> ${average ? s.pageRatesNotePack : s.pageCountsNote}`, "");
    if (derivedPages.some((p) => p.kind)) out.push(`> ${s.pageKindsNote}`, "");
    out.push(`| ${s.pageCol} | ${s.urlCol} | ${average ? s.conformanceCol : s.countsCol} |`, "| --- | --- | --- |");
    for (const p of derivedPages) {
      const cell = pageStanding(pageCriterionRows(r, p, opts.standard, lang), conformity, lang);
      out.push(`| ${mdName(pageLabel(p, lang))}${p.auth ? " 🔒" : ""} | ${mdCell(urlText(p.url))} | ${cell} |`);
    }
    out.push("");
  }
  if (pageScope.length) {
    // The matrix is one row per criterion times one column per page: folded under its heading.
    const grid = renderPageGrid(r, pageScope, opts.standard, lang);
    const cut = grid.indexOf("\n");
    const body = grid.slice(cut + 1).split("\n");
    if (grid.includes("\n| ")) out.push(grid.slice(0, cut), "", ...folded(s.showCriteria(rows.length), body));
    else out.push(grid);
  }

  // « Constats par page » — each page folds: its screenshot and what fails on it, by criterion.
  // The selectors that used to sit on these lines are in the annex.
  if (derivedPages.length) {
    out.push('<a id="page-findings"></a>', `## 📄 ${s.perPageTitle}`, "", `> ${s.perPageNote}`, "");
    if (r.scope.sample?.transverse?.length) out.push(`> ${s.transverseNote(r.scope.sample.transverse.join(", "))}`, "");
    // Pages the scan refused to record: a silently shorter deliverable reads as a complete one.
    if (r.scope.redirected?.length) out.push(...renderRedirected(r.scope.redirected, lang), "");
    for (const pg of derivedPages) {
      const adv = pageFindings(r, pg, opts.standard).recommendations;
      out.push("<details>", `<summary>${mdHtml(pageLabel(pg, lang))} — <code>${mdHtml(pg.url)}</code> — ${pg.auth ? s.authYes : s.authNo}</summary>`, "");
      // THE PAGE'S OWN VERDICTS, not its raw findings: the criteria the per-page grid rules
      // non-conforming here, each with how many occurrences back it. Raw findings listed an
      // English axe message beside the engine's French one for the same defect, and cited WCAG
      // success criteria inside an RGAA deliverable whenever a finding projected onto none.
      const failing = pageFailingCriteria(r, pg, opts.standard, lang);
      out.push(`- ${s.pageNcCriteria(failing.length)}${adv.length ? ` · ${adv.length} ${s.advCount}` : ""}`);
      // The sample proposal's own reasons are an English engine note (`sample propose`): the
      // reader's document keeps only what a person wrote. The annex keeps the full note.
      const rawNotes = pageScope.find((x) => x.id === pg.id)?.notes;
      const notes = lang === "en" ? rawNotes : humanNotes(rawNotes);
      if (notes) out.push(`- _${mdText(notes)}_`);
      // The screenshot the snapshot already holds, copied next to the report so the directory
      // travels intact — CI uploads `audits/` alone.
      // The whole page when the producer took it (#135) — a reviewer judges the page, not its
      // first screen — the viewport shot otherwise.
      const shot = pageScreenshot(PAGES_DIR, pg.id) ?? join(PAGES_DIR, pg.id, "screen.png");
      if (existsSync(shot)) {
        let href = relative(opts.outDir ?? ".", shot)
          .split("\\")
          .join("/");
        if (opts.outDir) {
          try {
            href = `./assets/${keepPicture(readFileSync(shot), join(opts.outDir, "assets"), pg.id)}`;
          } catch {
            // Unwritable output dir: keep the relative reference rather than lose the image.
          }
        }
        out.push("", `![${s.screenshotAlt(mdName(pg.name))}](${href})`, "");
      }
      for (const { label, count } of failing.slice(0, PER_PAGE_MAX)) out.push(`- ${label} (${count})`);
      // A cap that says nothing reads as a complete list.
      if (failing.length > PER_PAGE_MAX) out.push(`- _${s.perPageMore(failing.length - PER_PAGE_MAX, failing.length)}_`);
      out.push("", "</details>", "");
    }
  }

  out.push(...renderDocuments(r, lang));

  // 3. conforming — split by PROVENANCE. A criterion the deterministic engine decided and one an
  // agent ruled on are both "C", but they are not the same claim. Both lists fold.
  out.push('<a id="conforming"></a>', `## ${s.cTitle}`, "");
  const conform = rows.filter((x) => x.status === "C" && !x.inapplicable);
  const byEngine = conform.filter((x) => !isAdjudicated(answeredBy(x)));
  const byAgent = conform.filter((x) => answeredBy(x) === "agent");
  const byHuman = conform.filter((x) => answeredBy(x) === "human");
  if (!conform.length) out.push(s.nothing, "");
  else {
    if (byEngine.length)
      out.push(
        ...folded(
          s.showCriteria(byEngine.length),
          byEngine.map((x) => `- ${x.label}`),
        ),
      );
    if (byAgent.length) {
      out.push(`### ${s.cAgentTitle}`, "", `> ${s.cAgentNote}`, "");
      out.push(
        ...folded(
          s.showCriteria(byAgent.length),
          byAgent.map((x) => `- ${x.label}${x.justification ? ` — _${mdText(x.justification)}_` : ""}`),
        ),
      );
    }
    if (byHuman.length) {
      out.push(`### ${s.cHumanTitle}`, "", `> ${s.cHumanNote}`, "");
      out.push(
        ...folded(
          s.showCriteria(byHuman.length),
          byHuman.map((x) => `- ${x.label} — ${mdText(ownerLabel(x, s.owner, lang))}${x.justification ? ` — _${mdText(x.justification)}_` : ""}`),
        ),
      );
    }
  }

  // 4. conforming for want of a subject — each with what was looked for, so the claim stays
  // falsifiable rather than merely asserted. Same predicate as tallyRows: the section lists
  // exactly the criteria the synthesis counts as NA.
  out.push('<a id="not-applicable"></a>', `## ${s.naTitle}`, "");
  const na = rows.filter((x) => x.status === "C" && x.inapplicable);
  if (!na.length) out.push(s.nothing, "");
  else {
    out.push(`> ${s.naNote}`, "");
    out.push(
      ...folded(
        s.showCriteria(na.length),
        na.map((x) => `- ${x.label}${x.justification ? ` — _${mdText(x.justification)}_` : ""}`),
      ),
    );
  }

  // 5. what is still open — what it means for the reader; the procedure is in the annex.
  out.push('<a id="to-assess"></a>', `## ${s.manualTitle}`, "");
  const manual = rows.filter((x) => x.status === "manual");
  const pack5 = isCore(opts.standard) ? undefined : loadPack(opts.standard);
  const exhaustiveContract = pack5?.criteria.every((criterion) => criterion.automation !== undefined) === true;
  if (!manual.length) out.push(s.nothing, "");
  else {
    out.push(s.manualBusiness(manual.length), "");
    // A test-level pack's grid (annex, section E) already names every open criterion; repeating
    // ninety titles here doubled the report. The core has no such contract, so it lists them.
    if (!exhaustiveContract)
      out.push(
        ...folded(
          s.showCriteria(manual.length),
          manual.map((x) => `- ${x.label}`),
        ),
      );
  }

  // ================================ THE ANNEX ================================
  const ax: string[] = [annexMarker(annexFile), `# ${s.annexDocTitle(opts.std, r.date)}`, "", `> ${s.annexBack(reportFile)}`, ""];
  // ONE SOURCE FOR ONE FACT: a pack's adjudication count is its provenance, never the core grid's.
  const adjudicated = opts.conformance ? opts.conformance.provenance.agent : r.criteria.filter((c) => c.decidedBy === "agent").length;
  ax.push(`- **${s.tool}** : ultra11y v${r.version} (${pagesRead > 0 ? s.toolNoteRendered(pagesRead, adjudicated) : s.toolNote})`);
  ax.push(`- **${s.scope}** : ${r.scope.files} ${s.files} — ${r.scope.inputs.join(", ")}`);
  if (opts.conformance) {
    const { rate, provenance } = opts.conformance;
    if (conformity.status === "available") ax.push(`- **${s.denominatorLine}** : ${s.conformanceNa(rate.na)}`);
    ax.push(`- **${s.decidedLine}** : ${rate.decided}/${rate.total} — ${s.decidedNote(rate.validated, rate.nc, rate.na, rate.open)}`);
    ax.push(`- **${s.provenance}** : ${s.provenanceNote(provenance.engine, provenance.scan, provenance.agent, provenance.human)}`);
  }
  const automatic = automaticRate(rows);
  ax.push(`- **${s.automatic}** : ${s.automaticNote(automatic.validated, automatic.nc)}`);
  ax.push(`- **${s.renderedPages(pagesRead)}**${pagesRead === 0 ? ` — ${s.noRenderedPages}` : ""}`);
  // Which axe-core produced the axe verdicts — the pinned copy, or a visible fallback. Written
  // `axe-core@<version> (…)`, never `<version> —`: `check` reads "<x.y.z> —" as a cited criterion.
  for (const e of r.scope.axe ?? [])
    ax.push(`- **${s.axeEngine}** : \`axe-core@${e.version}\` (${s.axeOrigin(e.origin)}${e.runner ? ` ; ${e.runner.split(",").join(", ")}` : ""})`);
  for (const subject of r.scope.contrast ? (["text", "component"] as const) : [])
    ax.push(`- **${s.contrasts}** : ${s.contrastTally(subject, contrastTotals(r.scope.contrast!, subject))}`);
  const automation = automationOverview(opts.standard);
  if (automation) {
    ax.push(
      `- **${s.automationContract}** : ${s.automationCounts(
        automation.tests.static,
        automation.criteria.static.length,
        automation.tests.rendered,
        automation.criteria.rendered.length,
        automation.tests.judgment,
        automation.criteria.judgment.length,
      )}`,
      `- **${s.staticCriteria}** : ${automation.criteria.static.map((id) => `\`${id}\``).join(" · ") || "—"}`,
      `- **${s.renderedCriteria}** : ${automation.criteria.rendered.map((id) => `\`${id}\``).join(" · ") || "—"}`,
    );
  }
  if (r.scope.dedup) ax.push(`- **${s.dedup}** : ${r.scope.dedup.canonicalFiles} ${s.canonical}, ${r.scope.dedup.duplicateFiles} ${s.duplicate}`);
  const duplicates = duplicatesModel(r, lang);
  if (duplicates) ax.push(`- **${duplicates.title}** : ${duplicates.intro}`, ...duplicates.lines.map((l) => `  - ${mdText(l)}`));
  ax.push("");
  ax.push(`> ⚠️ ${s.warn}`, "");
  // Partial-audit advisory (owner decision): names EXACTLY the untested criteria, with the
  // command that tests them. Labels only — no criterion-shaped token, so `check` accepts it.
  if (opts.partialAudit?.length) ax.push(`> 🚨 ${partialAuditBanner(lang, opts.partialAudit, { scanned: ranBrowser(r) })}`, "");
  if (!pageScope.length) ax.push(`> 🧭 ${s.noPagesNoteTech}`, "");
  if (opts.derivedOf) ax.push(`> ↪️ ${s.derived(opts.derivedOf)}`, "");
  if (r.scope.truncated) ax.push(`> ✂️ ${s.truncated(r.scope.truncated.limit, r.scope.truncated.total, r.scope.truncated.skipped)}`, "");
  if (r.scope.rendered) {
    const { files, opaqueLibraries } = r.scope.rendered;
    ax.push(`> 🧩 ${pagesRead > 0 ? s.renderedAudited(files, opaqueLibraries.join(", "), pagesRead) : s.rendered(files, opaqueLibraries.join(", "))}`, "");
  }
  if (r.scope.sourceTemplate) {
    const { files, extensions } = r.scope.sourceTemplate;
    ax.push(`> 🧩 ${pagesRead > 0 ? s.sourceTemplateAudited(files, extensions.join(", "), pagesRead) : s.sourceTemplate(files, extensions.join(", "))}`, "");
  }
  if (r.scope.captures) ax.push(`> ✅ ${s.captures(r.scope.captures.files)}`, "");
  if (r.scope.captureCoverage?.blindSpots.length) ax.push(`> ⚠️ ${s.blindSpots(r.scope.captureCoverage.blindSpots.length)}`, "");
  if (new Set((r.scope.axe ?? []).map((e) => e.version)).size > 1) ax.push(`> ⚠️ ${s.axeMixed}`, "");

  ax.push(...renderOpenContrasts(r.scope.contrast, lang, s));

  // A. every non-conformity with its occurrence checklist — the lines `verify` adjudicates.
  ax.push(`## ${s.annexNcTitle}`, "");
  if (ncUnits.length === 0) ax.push(s.none, "");
  else {
    ax.push(`> ${s.ncVerify}`, "");
    for (const sev of SEV_ORDER) {
      const group = ncUnits.filter((u) => u.severity === sev);
      if (!group.length) continue;
      ax.push(`### ${ICON[sev]} ${s.sev[sev]} (${group.length})`, "");
      for (const u of group)
        ax.push(
          ...renderAuditorUnit(u, opts.standard, lang, {
            heading: "####",
            technical: false,
            compact: true,
            ids: true,
            ...(pageScope.length ? { pages: resolver } : {}),
            ...(opts.cropFor ? { cropFor: opts.cropFor } : {}),
          }),
        );
    }
  }
  // B. recommendations with their files — never checkbox-shaped, never in the worklist.
  if (advisoryUnits.length) {
    ax.push(`## ${s.annexRecTitle}`, "", `> ${s.recNote}`, "");
    for (const u of advisoryUnits) ax.push(...renderAuditorUnit(u, opts.standard, lang, { compact: true }));
    ax.push("");
  }
  // C. what each page was judged on — a page with no snapshot cannot be conforming by silence —
  // and, page by page, every finding with its selector. Worklist-inert by shape: two-space
  // indent, no checkbox.
  if (derivedPages.length) {
    const table = renderPageRates(r, derivedPages, opts.standard, lang);
    ax.push(`## ${s.annexPagesTitle}`, "", ...table.slice(2));
    for (const pg of derivedPages) {
      // The occurrences this page's own grid counts, under the criteria it counts them against.
      const { occurrences: nc, recommendations: adv } = pageFindings(r, pg, opts.standard);
      ax.push("<details>", `<summary>${mdHtml(pg.name)} — <code>${mdHtml(pg.url)}</code> — ${pg.auth ? s.authYes : s.authNo}</summary>`, "");
      ax.push(`- ${nc.length} ${s.ncCount}${adv.length ? ` · ${adv.length} ${s.advCount}` : ""}`);
      for (const { finding: f, criteria } of nc.slice(0, PER_PAGE_MAX))
        ax.push(`  - [${criteria.join(", ")}] ${mdCode(f.selectorHint)} — ${mdText(resolveMessage(f, lang))}`);
      // What the engine saw against a success criterion this referential does not have: no criterion
      // of the grid counts it, and it is not silenced either. Under its WCAG id.
      const uncounted = pg.findings.filter(
        (f) => pack5 && !f.advisory && !pack5.criteria.some((c) => c.id === f.criteriaId) && !packCriteriaForFinding(pack5, f).length,
      );
      for (const f of uncounted.slice(0, PER_PAGE_MAX))
        ax.push(`  - [${f.criteriaId}] ${mdCode(f.selectorHint)} — ${mdText(resolveMessage(f, lang))} (${s.offStandard})`);
      // A cap that says nothing reads as a complete list.
      if (nc.length > PER_PAGE_MAX) ax.push(`  - _${s.perPageMore(nc.length - PER_PAGE_MAX, nc.length)}_`);
      ax.push("", "</details>", "");
    }
  }
  // D. the procedure for the open criteria.
  ax.push(`## ${s.annexManualTitle}`, "");
  if (!manual.length) ax.push(s.nothing, "");
  else {
    if (pack5 && exhaustiveContract) {
      const tests = manual.reduce((count, row) => count + packTestIds(pack5, row.id).length, 0);
      ax.push(s.manualSummary(manual.length, tests), "");
    } else {
      const lines = manual.map((x) => {
        const tests = pack5 ? packTestIds(pack5, x.id) : [];
        const testRef = tests.length ? ` — ${tests.length} ${s.testsToRule}` : "";
        return `- ${x.label}${x.justification ? ` — _${mdText(x.justification)}_` : ""}${testRef}`;
      });
      ax.push(...folded(s.showCriteria(manual.length), lines));
    }
    ax.push(`> ${s.manualWarn} ${s.manualHowTo}`, "");
  }
  // …and what was proposed as conforming and refused for want of evidence, so that an open
  // criterion — or the open pages of a non-conforming one — says what is missing.
  const refused = rows.filter((x) => x.refusals?.length);
  if (refused.length) {
    // One cut capture withholds every conformity the engine would have read from it: the reason is
    // said once, with the criteria it holds back.
    const told = new Map<string, ReportRow[]>();
    for (const x of refused) {
      const why = refusalsText(x.decidedBy ? x.refusals! : x.refusals!.map((r) => ({ ...r, tests: [] })), lang, 6);
      told.set(why, [...(told.get(why) ?? []), x]);
    }
    const names = (xs: ReportRow[]): string => (xs.length > 1 ? xs.map((x) => x.id).join(", ") : xs[0]!.label);
    ax.push(`**${s.refusedTitle}**`, "", ...[...told].map(([why, xs]) => `- ${names(xs)}${lang === "fr" ? " : " : ": "}${mdText(why)}`), "");
  }
  // E. the index a criterion is looked up in.
  ax.push(...exhaustiveGrid(opts.groups, opts.standard, lang, s.annexGridTitle));
  // F. every route of the application and how it was observed — never silently omitted.
  if (r.scope.routes?.length) ax.push("", ...renderRoutes(r.scope.routes, lang));
  // G. every unit ultra11y's render engine found, and what it did with it — none omitted.
  if (r.scope.renders?.units.length) ax.push("", ...renderRenderUnits(r.scope.renders, lang));
  // …and what those renders look like in a browser (src/render-snapshot-report.ts).
  if (r.scope.renders?.units.length && r.scope.renders.snapshots) ax.push(...renderSnapshotAnnex(r.scope.renders.snapshots, lang, opts.outDir));
  // H. every journey the agent wrote and every step of it: done, failed with the reason, or not run.
  if (r.scope.journeys?.journeys.length) ax.push("", ...renderJourneys(r.scope.journeys, lang));
  // I. the application map: the pages and states read, the instrument that saw each and what it
  // recorded, the rendered units by route, and per evidence source the criteria it can reach (#208).
  const map = renderAppMap(r, opts.standard, rows, lang);
  if (map.length) ax.push("", ...map);
  // J. was the evidence really collected, per page, state and viewport (#275).
  const collection = collectionModel(r, opts.standard, lang);
  if (collection) {
    const row = (cells: string[]) => `| ${cells.map(cell).join(" | ")} |`;
    ax.push(
      "",
      `## ${collection.title}`,
      "",
      collection.line,
      "",
      `> ${collection.intro}`,
      "",
      row(collection.columns),
      row(collection.columns.map(() => "---")),
    );
    ax.push(...collection.rows.map(row), "");
  }
  // K. what was once reported and no longer is: never in a count above, never forgotten either.
  ax.push(...renderRetired(retiredFindings(r, opts.standard), lang));
  // L. every test, on every page and state, with what was done of it (#276).
  ax.push("", ...testRecordAnnex(record, lang, opts.outDir));
  // M. every decision a named human took of it, the replaced ones included (#271).
  ax.push(...humanReviewAnnex(r, opts.standard, lang));

  const annex = ax.join("\n");
  out.splice(sealAt, 0, annexSeal(annexFile, annex), "");
  return { report: out.join("\n"), annex, reportFile, annexFile, record };
}

/** The annex's history of withdrawn findings (#244). Worklist-inert: table rows, no checkbox. */
function renderRetired(retired: RetiredFinding[], lang: Lang): string[] {
  if (!retired.length) return [];
  const s = L[lang];
  const out = ["", `## ${s.annexRetiredTitle}`, "", `> ${s.retiredNote}`, "", s.retiredHead, "|---|---|---|---|"];
  for (const { finding: f, outcome, note, siteWide } of retired)
    out.push(
      `| ${cell(f.criteriaId)} | ${siteWide ? s.globalShort : `\`${f.file}:${f.line}\` (${mdCell(mdCode(f.selectorHint))})`} | ${cell(resolveMessage(f, lang))} | ${s.retiredOutcome[outcome]}${note ? ` — ${cell(note)}` : ""} |`,
    );
  out.push("");
  return out;
}

/** The annex's route table: every route of `scope.routes`, sample first. Worklist-inert (no
 *  checkbox) and criterion-free, so `check` reads nothing into it. */
export function renderRoutes(routes: readonly RouteCoverage[], lang: Lang): string[] {
  const s = L[lang];
  const out = [`## ${s.annexRoutesTitle}`, "", s.routesIntro(routes.length), "", s.routesHead, "|---|---|---|---|---|"];
  for (const r of routes)
    out.push(
      `| ${mdCell(mdCode(r.path))} | ${r.sample ? s.routeInSample : s.routeOutOfSample} | ${s.routeObserved[r.observed] ?? r.observed} | ${r.page ? mdCell(mdCode(r.page)) : "—"} | ${r.why ? cell(s.routeWhy(r.why.reason, r.why.detail)) : ""} |`,
    );
  const missing = routes.filter((r) => r.observed === "not-reached").length;
  out.push("");
  if (missing) out.push(`> ${s.routesTodo(missing)}`, "");
  return out;
}

/** The annex's journey table: every journey of `scope.journeys`, every step. Worklist-inert and
 *  criterion-free, like the route table. */
export function renderJourneys(journeys: JourneyScope, lang: Lang): string[] {
  const s = L[lang];
  const list = journeys.journeys;
  const count = (st: string) => list.filter((j) => j.status === st).length;
  const out = [
    `## ${s.annexJourneysTitle}`,
    "",
    s.journeysIntro(list.length, count("done"), count("failed"), count("not-run")),
    "",
    s.journeysHead,
    "|---|---|---|---|---|---|",
  ];
  for (const j of list) {
    out.push(
      `| **${cell(j.name)}** (${s.journeyMode(j.keyboard)}) | — | ${mdCell(mdCode(j.file))} | ${s.journeyStatus[j.status] ?? j.status} | — | ${j.reason ? cell(j.reason) : ""} |`,
    );
    for (const st of j.steps) {
      const note = [
        st.reason,
        st.keyboard && st.keyboard !== "focus" ? s.journeyKeyboard(st.keyboard) : "",
        st.observed?.length ? st.observed.join(", ") : "",
        ...(st.dialogs ?? []).map(s.journeyDialog),
        ...(st.contexts ?? []).map((o) => s.journeyContext(o, isAnotherPage(o))),
        st.note,
      ]
        .filter(Boolean)
        .join(" — ");
      out.push(
        `| ${cell(j.name)} | ${st.n} | ${cell(st.label)} | ${s.journeyStatus[st.status] ?? st.status} | ${st.page ? mdCell(mdCode(st.page)) : "—"} | ${cell(note)} |`,
      );
    }
  }
  out.push("");
  const acts = list.flatMap((j) => j.steps.flatMap((st) => st.contexts ?? []));
  const pages = actedPages(acts, {
    gotos: list.flatMap((j) => j.steps.filter((st) => st.action === "goto").map((st) => `${j.name}#${st.n}`)),
    urls: acts.flatMap((o) => [o.before.url, o.after.url]),
    // No capture is at hand here: a page goes by its title.
    faceOf: (p) => ({ url: p.url, title: p.title ?? "", headings: [] }),
  });
  const tried = byPage(
    pages,
    acts.filter((o) => o.form).map((o) => ({ o })),
  );
  // The same form, with the same answers on several pages, is told once.
  const forms = new Map<string, string[]>();
  for (const { at, seen } of tried)
    for (const f of scenariosOf(formsOf(seen.map((x) => x.o)))) {
      const what = `\`${f.selector}\`${lang === "fr" ? " :" : ":"} ${describeScenarios(f, lang)}`;
      forms.set(what, [...(forms.get(what) ?? []), mdCode(pageAddress(at.url))]);
    }
  if (forms.size) out.push(s.journeyForms, "", ...[...forms].map(([what, on]) => `- ${on.join(", ")}, ${what}`), "");
  const open = count("failed") + count("not-run");
  if (open) out.push(`> ${s.journeysTodo(open)}`, "");
  return out;
}

/** A render reason (`RenderUnit.reason`), labelled in `lang` — the annex's words, for the CLI too. */
export function renderReasonLabel(reason: string, lang: Lang): string {
  return L[lang].renderReason[reason] ?? reason;
}

/** The annex's render table: every unit of `scope.renders` (src/render-engine.ts), failures
 *  first. Worklist-inert and criterion-free, like the route table. */
export function renderRenderUnits(renders: RenderScope, lang: Lang): string[] {
  const s = L[lang];
  const tools = [renders.renderer, renders.transpiler].filter(Boolean).join(", ");
  const out = [
    `## ${s.annexRendersTitle}`,
    "",
    s.rendersIntro(renders.units.length, renders.rendered, renders.skipped, renders.notAttempted, tools),
    "",
    s.rendersHead,
    "|---|---|---|---|---|",
  ];
  const rank = { skipped: 0, "not-attempted": 1, rendered: 2 } as const;
  const units = [...renders.units].sort((a, b) => rank[a.status] - rank[b.status] || a.file.localeCompare(b.file) || a.export.localeCompare(b.export));
  for (const u of units) {
    const unit = u.kind === "story" ? `${u.component} · ${u.export}` : u.route !== undefined ? `${u.component} (\`${u.route}\`)` : u.component;
    const why = u.reason ? `${s.renderReason[u.reason] ?? u.reason}${u.detail ? ` — ${u.detail}` : ""}` : "";
    out.push(`| ${cell(unit)} | ${mdCell(mdCode(u.file))} | ${s.renderKind[u.kind] ?? u.kind} | ${s.renderStatus[u.status] ?? u.status} | ${cell(why)} |`);
  }
  const missing = renders.units.filter((u) => u.status !== "rendered" && u.reason !== "via-story").length;
  out.push("");
  if (missing) out.push(`> ${s.rendersTodo(missing)}`, "");
  return out;
}

/** The canonical, gated WCAG 2.2 AA report — both documents. */
export function renderReportDocuments(r: AuditResult, lang: Lang = "en", outDir?: string, cropFor?: AuditorCropLookup): ReportDocuments {
  const s = L[lang];
  return render(r, lang, { std: s.wcagStd, groupHead: s.byGuideline, groups: reportGroups(r, lang), standard: CORE, outDir, ...(cropFor ? { cropFor } : {}) });
}

/** The CORE report's criterion rows, grouped by WCAG guideline. Extracted from `renderReport`
 *  so the HTML renderer and the CI digest project the SAME decisions the Markdown report
 *  projects — they consume the model, never a second derivation of it. */
export function reportGroups(r: AuditResult, lang: Lang = "en"): ReportGroup[] {
  const byGuideline = new Map<string, ReportRow[]>();
  for (const c of r.criteria) {
    const title = scTitle(c.id, lang);
    const row: ReportRow = {
      id: c.id,
      label: title ? `${c.id} — ${title}` : c.id,
      status: c.status,
      findings: c.findings,
      justification: c.justification,
      decidedBy: c.decidedBy,
      ...(c.auditor ? { auditor: c.auditor } : {}),
      ...(c.inapplicable ? { inapplicable: true } : {}),
      ...(c.refusals?.length ? { refusals: c.refusals } : {}),
    };
    (byGuideline.get(c.guideline) ?? byGuideline.set(c.guideline, []).get(c.guideline)!).push(row);
  }
  // `g.title` on the AuditResult's GuidelineTally is the baked-in English title (kept for
  // JSON back-compat); resolve the localized label from the guideline KEY instead so
  // `--lang fr` renders the French guideline name here too.
  return r.guidelines.map((g) => ({ key: g.key, title: guidelineTitle(g.key, lang) ?? g.title, rows: byGuideline.get(g.key) ?? [] }));
}

/** The gated WCAG document: the report followed by its annex, as `check`/`verify` read them. */
export function renderReport(r: AuditResult, lang: Lang = "en", outDir?: string, cropFor?: AuditorCropLookup): string {
  const docs = renderReportDocuments(r, lang, outDir, cropFor);
  return joinReportDocuments(docs.report, docs.annex);
}

/** A PACK report's criterion rows, grouped by theme. The pack twin of `reportGroups`, and
 *  extracted for the same reason: one projection of a status, consumed by every surface. */
export function packReportGroups(r: AuditResult, pack: StandardPack, lang: Lang = "en"): ReportGroup[] {
  const derived = finalVerdicts(r, pack.key);
  const s = L[lang];
  const naReason = lang === "fr" ? "Rien de la nature de ce critère n'est présent dans le périmètre." : "Nothing of this criterion's kind is present in scope.";
  const provisionalNaReason =
    lang === "fr"
      ? "Aucun sujet détecté par le moteur ; l'IA doit confirmer la non-applicabilité de ce critère de jugement."
      : "The engine detected no subject; the AI must confirm that this judgment criterion is not applicable.";
  const byTheme = new Map<number, ReportRow[]>();
  for (const pr of derived) {
    const pc = pack.criteria.find((c) => c.id === pr.id)!;
    const row: ReportRow = {
      id: pr.id,
      // PLAIN, not the official title with its glossary links: `[image porteuse d'information](#…)`
      // points at anchors no report carries, and reads as markup in every grid and list.
      label: `${pack.name} ${pr.id} — ${packTitlePlain(pack, pc, lang)}`,
      status: pr.status,
      findings: pr.findings,
      ...(pr.decidedBy ? { decidedBy: pr.decidedBy } : {}),
      ...(pr.auditor ? { auditor: pr.auditor } : {}),
      ...(pr.human ? { human: pr.human } : {}),
      ...(pr.inapplicable ? { inapplicable: true } : {}),
      ...(pr.refusals?.length ? { refusals: pr.refusals } : {}),
      // outOfScope / scopedOut criteria are "manual" with their own dedicated justification —
      // never mixed with the "nothing of that kind here" reason (see the manual section above).
      ...(pr.human && pr.status === "manual"
        ? { justification: openBecause(pr.human, lang) }
        : pr.provisional
          ? { justification: provisionalNaReason }
          : pr.outOfScope
            ? { justification: s.outOfScope }
            : pr.scopedOut
              ? { justification: s.scopedOut }
              : pr.judgment
                ? { justification: s.judgment }
                : pr.inapplicable
                  ? { justification: naReason }
                  : {}),
    };
    (byTheme.get(pr.theme) ?? byTheme.set(pr.theme, []).get(pr.theme)!).push(row);
  }
  return pack.themes.map((t) => ({ key: `${t.number}.`, title: themeName(pack, t.number, lang) ?? "", rows: byTheme.get(t.number) ?? [] }));
}

/** A derived report for a country standards pack (RGAA, …) — the gated document: the report
 *  followed by its annex, as `check`/`verify` read them. */
export function renderPackReport(r: AuditResult, pack: StandardPack, lang: Lang = "en", outDir?: string, cropFor?: AuditorCropLookup): string {
  const docs = renderPackReportDocuments(r, pack, lang, outDir, cropFor);
  return joinReportDocuments(docs.report, docs.annex);
}

/** The figures `report --json` and an adjudication fold carry (#116, #156), each under the name
 *  of what it is:
 *  - `conformity`            the typed answer to « may a rate be published? » (src/conformity.ts);
 *  - `conformanceRatePct`    the standard's conformity rate, `null` until that answer is yes;
 *  - `automaticPassRatePct`  the engine's own pass rate over the active standard's criteria — a
 *                            diagnosis, never a conformity rate, and published nowhere but in JSON;
 *                            `null` when the engine settled nothing applicable;
 *  - `criteria`              the grid's counts. */
export interface JsonRates {
  conformity: ConformityStatus;
  conformanceRatePct: number | null;
  automaticPassRatePct: number | null;
  criteria: ReportTally & { total: number };
  /** The tests really carried out (src/test-record.ts), with their denominators: coverage, no rate. */
  testRecord: TestRecordSummary;
}

export function jsonRates(r: AuditResult, standard: StandardId): JsonRates {
  const conformity = conformityStatus(r, standard);
  const tally = runTally(r, standard);
  return {
    conformity,
    conformanceRatePct: conformity.status === "available" ? conformity.pct : null,
    automaticPassRatePct: automaticPassRate(isCore(standard) ? r.criteria : finalVerdicts(r, standard)),
    criteria: { ...tally, total: tally.c + tally.nc + tally.manual },
    testRecord: testRecord(r, standard).summary,
  };
}

/** A derived report for a country standards pack (RGAA, …), projected from the WCAG audit — both
 *  documents. */
export function renderPackReportDocuments(
  r: AuditResult,
  pack: StandardPack,
  lang: Lang = "en",
  outDir?: string,
  cropFor?: AuditorCropLookup,
): ReportDocuments {
  const std = `${pack.name} ${pack.baseVersion}`;
  // Owner decision: a pack (RGAA) report is flagged PARTIAL while any needs-rendering
  // criterion lacks a dynamic verdict — the banner names exactly which ones (a scan that
  // skipped a probe leaves its criteria uncovered). The core WCAG report carries its own §5
  // manual worklist and is not flagged here.
  const groups = packReportGroups(r, pack, lang);
  const rows = groups.flatMap((g) => g.rows);
  const tally = reportTotals(groups);
  return render(r, lang, {
    std,
    groupHead: L[lang].byTheme,
    groups,
    derivedOf: std,
    standard: pack.key,
    partialAudit: packPartialAudit(r, pack.key),
    conformance: { rate: conformanceRate(tally), provenance: decisionProvenance(rows) },
    // Forwarded, unlike before: without it the per-page screenshots resolved against the
    // CWD instead of the report's own directory, so a pack report written to `audits/`
    // carried links that only worked when read from the repo root.
    outDir,
    ...(cropFor ? { cropFor } : {}),
  });
}

export interface ReportOpts {
  out: string;
  lang: Lang;
  standard: StandardId;
  /** The evidence tier's crops, when `--evidence` asked for them. The hrefs are relative to
   *  `out`, which is where this report is written — so the Markdown REFERENCES the same files
   *  the composite inlines, instead of the run writing images no document points at. */
  cropFor?: AuditorCropLookup;
}

/** Render and write the report, its technical annex and the test record, side by side. The WCAG report is
 *  canonical (`wcag-<date>.md`); a pack report is a derived `<pack>-<date>.md`. */
export function writeReportFiles(r: AuditResult, opts: ReportOpts): { path: string; annexPath: string; testRecordPath: string } {
  const docs = isCore(opts.standard)
    ? renderReportDocuments(r, opts.lang, opts.out, opts.cropFor)
    : renderPackReportDocuments(r, loadPack(opts.standard), opts.lang, opts.out, opts.cropFor);
  mkdirSync(opts.out, { recursive: true });
  const path = join(opts.out, docs.reportFile);
  const annexPath = join(opts.out, docs.annexFile);
  // The annex first: a report is never on disk pointing at an annex that is not.
  writeFileSync(annexPath, docs.annex);
  writeFileSync(path, docs.report);
  const testRecordPath = join(opts.out, testRecordFileName(opts.standard, r.date));
  writeFileSync(testRecordPath, testRecordJson(docs.record));
  return { path, annexPath, testRecordPath };
}

/** Render and write both documents; returns the report's path. */
export function writeReport(r: AuditResult, opts: ReportOpts): string {
  return writeReportFiles(r, opts).path;
}
