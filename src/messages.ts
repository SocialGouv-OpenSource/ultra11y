// Language-neutral message catalog for rule findings (Phase 3 of the modular
// auditor/lang work). Every RuleFinding/CrossFinding (src/rules/*.ts) now carries a
// `msgId` (+ optional `params`) instead of a baked string; this catalog resolves it
// to fr/en prose at RENDER time — mirroring how src/wcag.ts resolves SC titles by
// lang. `toFinding()`/`crossToFinding()` (src/rules/rule.ts, cross-rule.ts) still
// BAKE the English resolution into `Finding.message`/`remediation` (canonical,
// AI-facing, back-compat with any consumer that only reads those fields) and
// additionally attach `msg: { id, params }` so a `--lang fr` render can resolve the
// authored French original instead.
//
// The fr strings below are the ORIGINAL author strings, moved here verbatim from the
// rule modules (not rewritten); the en strings are faithful technical translations
// written for this catalog. Params carry raw DATA (tag names, attribute values,
// counts, small enums) — never pre-rendered phrases — so each language's template
// controls its own wording/word order.
import { formatRatio, toHex } from "./color.js";
import type { ContrastException, ContrastMeasure, ContrastUnresolved, Lang } from "./types.js";

export type MsgParams = Record<string, string | number>;
type Tpl = (p: MsgParams) => string;
interface MsgEntry {
  message: Record<Lang, Tpl>;
  remediation: Record<Lang, Tpl>;
}

// What activates an unnamed button, and so which RGAA test its missing name fails (src/buttons.ts).
// A finding recorded before `fn` existed, or an unnamed image button, keeps the plain wording.
const BUTTON_KIND: Record<string, Record<Lang, string>> = {
  submit: { fr: "Bouton d'envoi d'un formulaire", en: "Submit button of a form" },
  reset: { fr: "Bouton de réinitialisation d'un formulaire", en: "Reset button of a form" },
  "form-script": { fr: "Commande scriptée placée dans un formulaire", en: "Scripted control placed in a form" },
  script: { fr: "Commande hors formulaire", en: "Control outside any form" },
};
const buttonKind = (p: MsgParams, lang: Lang): string => BUTTON_KIND[p.fn ?? ""]?.[lang] ?? (lang === "fr" ? "Bouton" : "Button");
const buttonTest = (p: MsgParams, lang: Lang): string => {
  if (!BUTTON_KIND[p.fn ?? ""]) return "";
  const test = p.fn === "submit" || p.fn === "reset" ? "11.9.1" : "7.1.1";
  return lang === "fr" ? ` (test RGAA ${test})` : ` (RGAA test ${test})`;
};

/** Another control does what this unnamed one does: the reader is told what is left to check. */
const twinNote = (p: MsgParams, lang: Lang): string => {
  if (p.twin === undefined) return "";
  return lang === "fr"
    ? ` Un autre composant de la page, « ${p.twin} » (${p.twinSelector}, ligne ${p.twinLine}), déclare la même action : s'il est accessible, il satisfait le test 7.1.1 pour ce composant, ce qui reste à vérifier.`
    : ` Another control of the page, "${p.twin}" (${p.twinSelector}, line ${p.twinLine}), declares the same action: if it is accessible, it meets test 7.1.1 for this one, which remains to be checked.`;
};

/** The stresses a page is put under (src/probes.ts), as a sentence starts with them. */
const STRESSED: Record<string, Record<Lang, string>> = {
  reflow: { fr: "Dans une fenêtre de 320 px de large", en: "In a window 320px wide" },
  vertical: { fr: "Dans une fenêtre de 256 px de haut", en: "In a window 256px high" },
  "zoom-text": { fr: "Avec le texte agrandi à 200 %", en: "With the text enlarged to 200 %" },
  "zoom-page": { fr: "Avec la page zoomée à 200 %", en: "With the page zoomed to 200 %" },
  spacing: {
    fr: "Avec l'espacement du texte augmenté (lignes 1,5, paragraphes 2, lettres 0,12, mots 0,16)",
    en: "With the text spacing raised (lines 1.5, paragraphs 2, letters 0.12, words 0.16)",
  },
};

/** The name the browser computed for the element, appended to the proof when the capture recorded
 *  it (`ax`, absent otherwise: nothing is then said of a tree nobody read). */
const axName = (p: MsgParams): Record<Lang, string> =>
  p.ax === undefined
    ? { fr: "", en: "" }
    : p.ax === ""
      ? { fr: " L'arbre d'accessibilité du navigateur ne lui donne aucun nom.", en: " The browser's accessibility tree gives it no name." }
      : {
          fr: ` L'arbre d'accessibilité du navigateur ne lui donne pour nom que son placeholder (« ${p.ax} »).`,
          en: ` The browser's accessibility tree gives it no name but its placeholder ("${p.ax}").`,
        };

// ---- the contrast measure in words (src/rules/rendered.ts) ----
// The record carries codes and numbers; every sentence about one, in a finding, in the judge's
// brief or in the report, is written from the tables below.
type Pair = Record<Lang, string>;
const SPECIAL_CASE: Record<ContrastException, Pair> = {
  inactive: { fr: "composant inactif", en: "inactive component" },
  "text-identified": {
    fr: "composant identifié par son texte, dont la limite n'est pas nécessaire",
    en: "component identified by its text, whose boundary is not needed",
  },
  "browser-default": { fr: "apparence par défaut du navigateur, non modifiée", en: "browser default rendering, left unchanged" },
  decorative: { fr: "texte décoratif", en: "decorative text" },
  logo: { fr: "texte d'un logo", en: "text of a logo" },
  mechanism: { fr: "mécanisme de la page donnant un contraste suffisant", en: "page mechanism giving a sufficient contrast" },
  "large-bold": {
    fr: "texte en gras entre 18,5px et 18,66px, agrandi pour le RGAA seulement",
    en: "bold text between 18.5px and 18.66px, large for RGAA only",
  },
  "same-colour": { fr: "texte de la couleur même de son fond, donc non visible", en: "text of the very colour of its background, hence not visible" },
  "text-shadow": { fr: "ombre portée autour du texte", en: "shadow around the text" },
  glyph: { fr: "icône dont la couleur n'est pas prouvée", en: "icon whose colour is not proven" },
  frame: { fr: "limite dessinée par un autre élément", en: "boundary drawn by another element" },
};
const NOT_MEASURED: Record<ContrastUnresolved, Pair> = {
  "background-image": { fr: "image de fond", en: "background image" },
  gradient: { fr: "dégradé", en: "gradient" },
  overlap: { fr: "autre élément peint derrière", en: "another element painted behind" },
  "pseudo-element": { fr: "pseudo-élément peint derrière", en: "pseudo-element painted behind" },
  opacity: { fr: "opacité sur un fond non résolu", en: "opacity over an unresolved background" },
  "no-opaque-background": { fr: "aucun fond opaque dans la capture", en: "no opaque background in the capture" },
  "colour-syntax": { fr: "couleur absente de la capture ou de syntaxe non lue", en: "colour missing from the capture, or in a syntax not read" },
  effect: { fr: "filtre ou mode de fusion", en: "filter or blend mode" },
  "transparent-text": { fr: "texte transparent", en: "transparent text" },
  shadow: { fr: "ombre floue", en: "blurred shadow" },
  glyph: { fr: "icône dont la couleur n'est pas prouvée", en: "icon whose colour is not proven" },
  "native-rendering": { fr: "rendu du navigateur, non décrit par la capture", en: "browser rendering, not described by the capture" },
};
const DIFFERS: Record<string, Pair> = {
  "other-colours": { fr: "les couleurs calculées ici atteignent le seuil", en: "the colours computed here reach the threshold" },
  "special-case": { fr: "un cas particulier du critère s'applique", en: "a special case of the criterion applies" },
  "background-settled": { fr: "le fond n'a pas pu être établi ici", en: "the background could not be settled here" },
  "not-reported": { fr: "axe-core n'a rien signalé", en: "axe-core reported nothing" },
};
const PART: Record<string, Pair> = {
  text: { fr: "texte", en: "text" },
  fill: { fr: "fond du composant", en: "component fill" },
  border: { fr: "bordure", en: "border" },
  outline: { fr: "contour", en: "outline" },
  shadow: { fr: "ombre", en: "shadow" },
  glyph: { fr: "icône", en: "icon" },
  frame: { fr: "cadre d'un autre élément", en: "frame of another element" },
};
const RESOLVED: Record<string, Pair> = {
  opaque: { fr: "fond opaque", en: "opaque background" },
  composited: { fr: "couleurs composées avec les transparences", en: "colours composited through the transparencies" },
  screenshot: { fr: "fond lu sur la capture d'écran", en: "background read on the screenshot" },
};

/** The values of a measure as message parameters: data, never phrases. */
export function contrastParams(m: ContrastMeasure, control = ""): MsgParams {
  return {
    ratio: formatRatio(m.ratio ?? 0),
    min: m.threshold,
    ...(m.subject === "text" ? { textSize: m.threshold === 3 ? "large" : "normal" } : { control }),
    part: m.part ?? "text",
    ...(m.foreground && m.background ? { fg: toHex(m.foreground), bg: toHex(m.background) } : {}),
    ...(m.fontSize !== undefined ? { size: m.fontSize, weight: m.fontWeight ?? 400 } : {}),
    ...(m.resolved ? { resolved: m.resolved } : {}),
    ...(m.exception ? { exception: m.exception } : {}),
    ...(m.axe?.why ? { axe: m.axe.why } : {}),
    ...(m.axe?.verdict === "undecided" ? { axeUndecided: m.axe.reason ?? "?" } : {}),
  };
}

const values = (p: MsgParams, lang: Lang): string => {
  const size = p.size === undefined ? "" : lang === "fr" ? `, ${p.size}px, graisse ${p.weight}` : `, ${p.size}px, weight ${p.weight}`;
  const how = RESOLVED[String(p.resolved)]?.[lang];
  return `${PART[String(p.part)]?.[lang] ?? p.part} ${p.fg} ${lang === "fr" ? "sur" : "on"} ${p.bg}${size}${how ? `, ${how}` : ""}`;
};
const confronted = (p: MsgParams, lang: Lang): string => {
  if (p.axeUndecided !== undefined) return lang === "fr" ? `axe-core n'a pas pu trancher (${p.axeUndecided})` : `axe-core could not decide (${p.axeUndecided})`;
  if (p.axe === undefined) return "";
  return p.axe === "not-reported"
    ? DIFFERS["not-reported"]![lang]
    : `${lang === "fr" ? "axe-core relève un échec" : "axe-core reports a failure"}: ${DIFFERS[String(p.axe)]?.[lang] ?? p.axe}`;
};

/** What a reader needs to check the ratio. Empty on a finding written before the record existed. */
function contrastDetail(p: MsgParams, lang: Lang): string {
  if (p.fg === undefined) return "";
  const doubt = p.exception === undefined ? "" : SPECIAL_CASE[p.exception as ContrastException]?.[lang];
  const axe = confronted(p, lang);
  return [
    ` ${lang === "fr" ? "Mesuré" : "Measured"}: ${values(p, lang)}.`,
    doubt ? (lang === "fr" ? ` À vérifier, un cas particulier peut s'appliquer : ${doubt}.` : ` To check, a special case may apply: ${doubt}.`) : "",
    axe ? ` ${axe[0]!.toUpperCase()}${axe.slice(1)}.` : "",
  ]
    .join("")
    .replace(/(Mesuré|échec):/g, "$1 :");
}

export const contrastCause = (cause: ContrastUnresolved, lang: Lang): string => NOT_MEASURED[cause][lang];

/** One measure on one line: what was measured, against what, and what it gives. */
export function contrastLine(m: ContrastMeasure, lang: Lang): string {
  const fr = lang === "fr";
  const p = contrastParams(m);
  const noun =
    m.subject === "text" ? (fr ? "couleur calculée du texte" : "computed text colour") : fr ? "couleurs calculées du composant" : "computed component colours";
  const subject = m.elementState ? `${noun} [${m.elementState}]` : noun;
  const threshold = fr ? `seuil ${m.threshold}:1` : `threshold ${m.threshold}:1`;
  const axe = confronted(p, lang).replace("échec:", "échec :");
  const tail = axe ? `; ${axe}` : "";
  if (m.outcome === "unmeasured")
    return `${subject} — ${fr ? "NON MESURÉ, cause :" : "NOT MEASURED, cause:"} ${contrastCause(m.unresolved ?? "colour-syntax", lang)} (${threshold})${tail}`;
  const special = m.exception ? SPECIAL_CASE[m.exception][lang] : "";
  if (m.outcome === "exempt") return `${subject} — ${fr ? "hors du critère, cas particulier :" : "outside the criterion, special case:"} ${special}${tail}`;
  const doubt = special ? `; ${fr ? "cas particulier possible :" : "possible special case:"} ${special}` : "";
  const verdict = m.outcome === "pass" ? (fr ? "suffisant" : "sufficient") : fr ? "INSUFFISANT" : "INSUFFICIENT";
  return `${subject} ${values(p, lang).replace(/^(text|texte) /, "")} — ${p.ratio}:1 (${threshold}, ${verdict})${doubt}${tail}`;
}

/** Why a link told apart by colour alone fails 10.6.1: its contrast with the text, or, when that
 *  reaches 3:1, the state (« hover », « focus » or both) that brings nothing but a colour. */
function missingCue(missing: string | number | undefined, lang: Lang): string {
  if (!missing)
    return lang === "fr"
      ? " — invisible pour qui ne perçoit pas cette différence de couleur"
      : " — invisible to anyone who does not perceive that colour difference";
  const states = String(missing).split("+");
  return lang === "fr"
    ? ` — et rien d'autre qu'une couleur ne le signale ${states.map((s) => (s === "hover" ? "au survol" : "au focus")).join(" ni ")}`
    : ` — and nothing but a colour signals it on ${states.join(" or ")}`;
}

/** Said of obsolete markup where nothing says that the page is HTML. */
const UNKNOWN_DOCTYPE = {
  fr: " À vérifier : rien n'établit ici que le type de document de la page est HTML, et HTML 4 ou XHTML peuvent l'accepter.",
  en: " To check: nothing here establishes that the document type of the page is HTML, and HTML 4 or XHTML may accept it.",
};

/** Said of a set of fields that is not grouped, or has no legend, when its fields may name it themselves. */
const OWN_NAMES = {
  fr: " Chaque champ porte toutefois un intitulé ou un attribut (title, aria-label, aria-labelledby, aria-describedby) qui peut suffire à dire à quel groupe il appartient : à juger.",
  en: " Each field does carry a label or an attribute (title, aria-label, aria-labelledby, aria-describedby) that may be enough to tell which group it belongs to: to be judged.",
};

export const MSG_CATALOG: Record<string, MsgEntry> = {
  // ---- Document rules (src/rules/pdf.ts) ----
  "pdf-untagged": {
    message: {
      fr: (p) =>
        `Document PDF non balisé (PDF ${p.version}) — ${p.marked === "yes" ? "/MarkInfo déclare le balisage" : "pas de /MarkInfo << /Marked true >>"}, ${p.structTree === "yes" ? "un arbre de structure existe" : "pas d'arbre de structure (/StructTreeRoot)"} : une technologie d'assistance lit un flux de texte sans titres, listes ni tableaux.`,
      en: (p) =>
        `Untagged PDF document (PDF ${p.version}) — ${p.marked === "yes" ? "/MarkInfo declares it marked" : "no /MarkInfo << /Marked true >>"}, ${p.structTree === "yes" ? "a structure tree exists" : "no structure tree (/StructTreeRoot)"}: assistive technology reads a flat stream of text with no headings, lists or tables.`,
    },
    remediation: {
      fr: () =>
        `Produisez un PDF balisé (PDF/UA-1) depuis l'outil source, ou proposez une version alternative accessible (HTML ou document balisé) ; vérifiez le résultat avec veraPDF ou PAC. En JavaScript, utilisez PDFKit (https://github.com/foliojs/pdfkit) : options \`subset: 'PDF/UA'\`, \`tagged: true\`, \`displayTitle: true\`, \`lang\`, un titre dans \`info\`, des polices TrueType ou OpenType incorporées, et tout le contenu balisé ou marqué comme artefact. PDFKit ne balise ni les annotations (dont les liens) ni les formulaires : pour ces contenus, prévoyez une version alternative accessible.`,
      en: () =>
        `Produce a tagged PDF (PDF/UA-1) from the source tool, or offer an accessible alternative version (HTML or a tagged document); check the result with veraPDF or PAC. In JavaScript, use PDFKit (https://github.com/foliojs/pdfkit): options \`subset: 'PDF/UA'\`, \`tagged: true\`, \`displayTitle: true\`, \`lang\`, a title in \`info\`, embedded TrueType or OpenType fonts, and all content tagged or marked as an artifact. PDFKit does not tag annotations (links included) or forms: for those, provide an accessible alternative version.`,
    },
  },
  "pdf-lang-missing": {
    message: {
      fr: () => `Le document PDF ne déclare pas de langue (/Lang absent du catalogue) — la synthèse vocale ne sait pas dans quelle langue le lire.`,
      en: () => `The PDF document declares no language (no /Lang in the catalog) — speech synthesis cannot tell which language to read it in.`,
    },
    remediation: {
      fr: () => `Déclarez la langue du document (ex. /Lang (fr-FR)) dans l'outil qui produit le PDF.`,
      en: () => `Declare the document language (e.g. /Lang (en-GB)) in the tool that produces the PDF.`,
    },
  },
  "pdf-title-missing": {
    message: {
      fr: (p) =>
        p.titleState === "not-displayed"
          ? `Le document PDF a un titre (« ${p.title} ») mais /ViewerPreferences /DisplayDocTitle n'est pas vrai — le lecteur affiche le nom du fichier à la place.`
          : `Le document PDF n'a pas de titre (ni /Title dans les métadonnées, ni dc:title XMP).`,
      en: (p) =>
        p.titleState === "not-displayed"
          ? `The PDF document has a title ("${p.title}") but /ViewerPreferences /DisplayDocTitle is not true — the viewer shows the file name instead.`
          : `The PDF document has no title (no /Title in its metadata, no XMP dc:title).`,
    },
    remediation: {
      fr: () => `Renseignez un titre pertinent dans les métadonnées du document et activez l'affichage du titre (DisplayDocTitle).`,
      en: () => `Set a relevant title in the document metadata and turn on title display (DisplayDocTitle).`,
    },
  },
  "pdf-no-text": {
    message: {
      fr: (p) =>
        `Document PDF sans texte extractible (${p.pages} page(s), ${p.images} image(s), aucune police ni opérateur de texte) — un document numérisé dont le contenu est inaccessible à une technologie d'assistance.`,
      en: (p) =>
        `PDF document with no extractable text (${p.pages} page(s), ${p.images} image(s), no font and no text operator) — a scanned document whose content assistive technology cannot reach.`,
    },
    remediation: {
      fr: () =>
        `Fournissez le document source en texte réel (ou passez-le en reconnaissance de caractères puis balisez-le), ou proposez une version alternative accessible.`,
      en: () => `Provide the source document as real text (or OCR it and then tag it), or offer an accessible alternative version.`,
    },
  },
  "pdf-structure-shallow": {
    message: {
      fr: (p) =>
        p.gap === "table-no-th"
          ? `Le document PDF est balisé, mais ${p.without} tableau(x) sur ${p.tables} n'a(ont) aucune cellule d'en-tête (TH).`
          : `Le document PDF est balisé, mais son arbre de structure (${p.elements} élément(s)) ne contient aucun titre (H, H1–H6).`,
      en: (p) =>
        p.gap === "table-no-th"
          ? `The PDF document is tagged, but ${p.without} of its ${p.tables} table(s) have no header cell (TH).`
          : `The PDF document is tagged, but its structure tree (${p.elements} element(s)) holds no heading (H, H1–H6).`,
    },
    remediation: {
      fr: (p) =>
        p.gap === "table-no-th"
          ? `Balisez les cellules d'en-tête des tableaux de données en TH (avec /Scope), si le tableau en a.`
          : `Balisez les intertitres du document en titres (H1–H6), s'il en comporte.`,
      en: (p) =>
        p.gap === "table-no-th"
          ? `Tag data-table header cells as TH (with /Scope), where the table has them.`
          : `Tag the document's headings as H1–H6, where it has any.`,
    },
  },
  "document-language-missing": {
    message: {
      fr: () => `La page n'a pas de langue par défaut sur <html> et au moins un texte visible n'hérite d'aucun attribut lang/xml:lang.`,
      en: () => `The page has no default language on <html>, and at least one visible text node inherits no lang/xml:lang attribute.`,
    },
    remediation: {
      fr: () => `Déclarez lang sur <html>, ou sur chaque texte (ou l'un de ses ancêtres) conformément au test RGAA 8.3.1.`,
      en: () => `Declare lang on <html>, or on every text node (or one of its ancestors) as allowed by RGAA test 8.3.1.`,
    },
  },
  "html-lang-xml-lang-mismatch": {
    message: {
      fr: (p) => `lang="${p.lang}" et xml:lang="${p.xmlLang}" se contredisent sur <html>.`,
      en: (p) => `lang="${p.lang}" and xml:lang="${p.xmlLang}" conflict on <html>.`,
    },
    remediation: {
      fr: () => `Utilisez le même code de langue valide et pertinent dans les deux attributs, ou conservez seulement lang en HTML5.`,
      en: () => `Use the same valid and relevant language tag in both attributes, or keep only lang in HTML5.`,
    },
  },
  "duplicate-attribute": {
    message: {
      fr: (p) => `L'attribut ${p.attr} est déclaré plusieurs fois sur la même balise — le code généré est invalide.`,
      en: (p) => `The ${p.attr} attribute is declared more than once on the same tag — the generated markup is invalid.`,
    },
    remediation: {
      fr: (p) => `Conservez une seule déclaration de ${p.attr}.`,
      en: (p) => `Keep a single ${p.attr} declaration.`,
    },
  },
  "presentational-children-focusable": {
    message: {
      fr: (p) => `Un descendant focalisable est placé dans role="${p.role}", dont les enfants sont présentatifs — l'arbre d'accessibilité est contradictoire.`,
      en: (p) => `A focusable descendant sits inside role="${p.role}", whose children are presentational — the accessibility tree conflicts.`,
    },
    remediation: {
      fr: () => `Placez l'élément interactif hors du composant, ou implémentez l'interaction sur le composant ARIA lui-même.`,
      en: () => `Move the interactive element outside the component, or implement the interaction on the ARIA component itself.`,
    },
  },
  "decorative-marked-exposed": {
    message: {
      fr: (p) => `Ce <${p.tag}> est explicitement décoratif mais reste exposé par son nom ou sa présence dans l'ordre de tabulation.`,
      en: (p) => `This <${p.tag}> is explicitly decorative but remains exposed by its name or sequential focusability.`,
    },
    remediation: {
      fr: () => `Retirez le nom et la focalisation de l'élément décoratif, ou retirez son marquage décoratif s'il porte réellement une fonction.`,
      en: () => `Remove the decorative element's name and focusability, or remove the decorative marking if it actually has a function.`,
    },
  },
  "menuitem-empty-name": {
    message: {
      fr: () => `Cet élément de menu n'a aucun nom accessible.`,
      en: () => `This menu item has no accessible name.`,
    },
    remediation: {
      fr: () => `Fournissez un texte visible ou un nom accessible pertinent à l'élément de menu.`,
      en: () => `Give the menu item visible text or a relevant accessible name.`,
    },
  },
  "text-spacing-important": {
    message: {
      fr: (p) => `${p.property}: ${p.value} !important empêche l'espacement RGAA requis (minimum ${p.minimum}).`,
      en: (p) => `${p.property}: ${p.value} !important prevents the required RGAA spacing override (minimum ${p.minimum}).`,
    },
    remediation: {
      fr: (p) => `Retirez !important de ${p.property}, ou utilisez une valeur au moins égale au seuil requis.`,
      en: (p) => `Remove !important from ${p.property}, or use a value at least equal to the required threshold.`,
    },
  },
  "table-scope-invalid": {
    message: {
      fr: (p) => `scope="${p.scope}" n'est pas une valeur d'association d'en-tête valide.`,
      en: (p) => `scope="${p.scope}" is not a valid header-association value.`,
    },
    remediation: {
      fr: () => `Utilisez scope="row", "col", "rowgroup" ou "colgroup" selon la portée réelle de l'en-tête.`,
      en: () => `Use scope="row", "col", "rowgroup", or "colgroup" according to the header's actual reach.`,
    },
  },
  // ---- Theme 1 — Images (src/rules/images.ts) ---------------------------------
  "img-alt-missing": {
    message: {
      fr: (p) => `<${p.tag}> sans attribut alt ni nom accessible — alternative textuelle manquante.`,
      en: (p) => `<${p.tag}> has no alt attribute or accessible name — missing text alternative.`,
    },
    remediation: {
      fr: () => `Ajoutez alt="…" (description si l'image porte de l'information, alt="" si elle est décorative).`,
      en: () => `Add alt="…" (a description if the image conveys information, alt="" if it is decorative).`,
    },
  },
  "area-alt-missing": {
    message: {
      fr: () => `Zone cliquable d'une image réactive (<area href>) sans alternative textuelle : rien n'indique où elle mène.`,
      en: () => `Clickable zone of an image map (<area href>) with no text alternative: nothing says where it leads.`,
    },
    remediation: {
      fr: () => `Donnez à la zone un alt qui indique sa destination ; c'est aussi le nom que le lien aura pour les technologies d'assistance.`,
      en: () => `Give the zone an alt that states its destination; it is also the name the link will have for assistive technologies.`,
    },
  },
  "img-alt-missing-link": {
    message: {
      fr: (p) => `<${p.tag}> sans alternative textuelle dans un lien sans intitulé — c'est l'intitulé du lien qui manque.`,
      en: (p) => `<${p.tag}> has no text alternative inside a link with no name — what is missing is the link's name.`,
    },
    remediation: {
      fr: () =>
        `Intitulez le lien, pas l'image : si elle est son seul contenu, son alt indique la destination du lien ; si un lien voisin mène au même endroit, réunissez les deux en un seul lien contenant le texte et l'image avec alt="".`,
      en: () =>
        `Name the link, not the picture: if the image is its only content, its alt states where the link goes; if a neighbouring link leads to the same place, merge the two into one link holding the text and the image with alt="".`,
    },
  },
  "img-alt-missing-button": {
    message: {
      fr: (p) => `<${p.tag}> sans alternative textuelle dans un bouton sans intitulé — c'est l'intitulé du bouton qui manque.`,
      en: (p) => `<${p.tag}> has no text alternative inside a button with no name — what is missing is the button's name.`,
    },
    remediation: {
      fr: () =>
        `Intitulez le bouton par l'action qu'il déclenche : un alt sur l'image si elle est son seul contenu, ou un texte dans le bouton et alt="" sur l'image.`,
      en: () => `Name the button after the action it triggers: an alt on the image if it is the only content, or text in the button and alt="" on the image.`,
    },
  },
  "img-alt-missing-decorative": {
    message: {
      fr: (p) =>
        `<${p.tag}> sans attribut alt dans un lien ou un bouton qui a déjà un intitulé (texte, aria-label, aria-labelledby ou title) — l'image n'y ajoute rien, elle est décorative et doit être ignorée.`,
      en: (p) =>
        `<${p.tag}> has no alt attribute inside a link or button that already has a name (text, aria-label, aria-labelledby or title) — the image adds nothing to it, so it is decorative and must be ignored.`,
    },
    remediation: {
      fr: () => `Ajoutez alt="" (ou aria-hidden="true") ; si l'image apporte une information que l'intitulé n'a pas, décrivez-la dans alt="…".`,
      en: () => `Add alt="" (or aria-hidden="true"); if the image carries information the name does not, describe it in alt="…".`,
    },
  },
  "autocomplete-token-invalid": {
    message: {
      fr: (p) => `autocomplete="${p.value}" n'appartient pas au vocabulaire HTML — la finalité du champ n'est pas identifiable.`,
      en: (p) => `autocomplete="${p.value}" is not in the HTML autofill vocabulary — the field's purpose is not identifiable.`,
    },
    remediation: {
      fr: () => `Utilisez un token de la liste WCAG « Input Purposes » (par ex. given-name, email, tel, postal-code, current-password).`,
      en: () => `Use a token from the WCAG "Input Purposes" list (e.g. given-name, email, tel, postal-code, current-password).`,
    },
  },
  "credential-entry-blocked.paste": {
    message: {
      fr: (p) => `Le collage est bloqué sur ce champ <input type="${p.type}"> — la saisie du secret devient un test de mémoire.`,
      en: (p) => `Paste is blocked on this <input type="${p.type}"> — entering the secret becomes a memory test.`,
    },
    remediation: {
      fr: () => `Retirez le gestionnaire qui annule l'événement paste : les gestionnaires de mots de passe doivent pouvoir remplir le champ.`,
      en: () => `Remove the handler cancelling the paste event: password managers must be able to fill the field.`,
    },
  },
  "credential-entry-blocked.autocomplete": {
    message: {
      fr: (p) => `autocomplete="off" sur un champ d'identification (<input type="${p.type}">) — le remplissage automatique est désactivé.`,
      en: (p) => `autocomplete="off" on a credential field (<input type="${p.type}">) — automatic filling is disabled.`,
    },
    remediation: {
      fr: () => `Déclarez la finalité réelle (autocomplete="username" / "current-password" / "one-time-code") au lieu de "off".`,
      en: () => `Declare the real purpose (autocomplete="username" / "current-password" / "one-time-code") instead of "off".`,
    },
  },
  "on-input-context-change": {
    message: {
      fr: (p) => `Changer la valeur de ce <${p.tag}> déclenche seul un changement de contexte (envoi/navigation).`,
      en: (p) => `Changing this <${p.tag}>'s value alone triggers a change of context (submit/navigation).`,
    },
    remediation: {
      fr: () => `Attendez une action explicite (bouton « Valider »), ou annoncez le changement avant qu'il ne survienne.`,
      en: () => `Wait for an explicit action (a "Submit" button), or announce the change before it happens.`,
    },
  },
  "label-in-name-mismatch": {
    message: {
      fr: (p) => `Le libellé visible « ${p.visible} » n'est pas contenu dans le nom accessible « ${p.name} » — la commande vocale échoue.`,
      en: (p) => `The visible label "${p.visible}" is not contained in the accessible name "${p.name}" — voice control fails.`,
    },
    remediation: {
      fr: (p) => `Faites commencer aria-label par le texte visible (« ${p.visible} … »), ou retirez aria-label et laissez le texte nommer le contrôle.`,
      en: (p) => `Start aria-label with the visible text ("${p.visible} …"), or drop aria-label and let the text name the control.`,
    },
  },
  "field-label-in-name-mismatch": {
    message: {
      fr: (p) =>
        `L'étiquette visible du champ « ${p.visible} » n'est pas contenue dans son nom accessible « ${p.name} » : l'aria-label la remplace (test RGAA 11.2.5).`,
      en: (p) => `The field's visible label "${p.visible}" is not contained in its accessible name "${p.name}": the aria-label replaces it.`,
    },
    remediation: {
      fr: () => `Retirez l'aria-label pour que le <label> nomme le champ, ou faites-le contenir l'étiquette visible.`,
      en: () => `Drop the aria-label so the <label> names the field, or make it contain the visible label.`,
    },
  },
  "headers-attr-dangling": {
    message: {
      fr: (p) => `headers="${p.ids}" ne désigne aucune cellule d'en-tête de ce tableau — l'association n'existe pas.`,
      en: (p) => `headers="${p.ids}" points at no header cell of this table — the association does not exist.`,
    },
    remediation: {
      fr: () => `Faites pointer headers vers les id de <th> du MÊME tableau, ou utilisez scope="col"/"row".`,
      en: () => `Point headers at the ids of <th> cells in the SAME table, or use scope="col"/"row".`,
    },
  },
  "th-no-data-cells": {
    message: {
      fr: () => `Cet en-tête n'est référencé par aucune cellule de données alors que le tableau utilise headers — il n'en-tête rien.`,
      en: () => `This header is referenced by no data cell although the table uses headers — it heads nothing.`,
    },
    remediation: {
      fr: () => `Ajoutez son id au headers des cellules qu'il en-tête, ou retirez-le s'il ne sert qu'à la mise en forme.`,
      en: () => `Add its id to the headers of the cells it heads, or remove it if it is purely presentational.`,
    },
  },
  "dl-structure.foreign-child": {
    message: {
      fr: (p) => `<${p.tag}> comme enfant direct de <dl> — seuls <dt>, <dd> (et <div> les groupant) sont admis.`,
      en: (p) => `<${p.tag}> as a direct child of <dl> — only <dt>, <dd> (and a grouping <div>) are allowed.`,
    },
    remediation: {
      fr: () => `Déplacez le contenu dans un <dd>, ou sortez-le de la liste de définitions.`,
      en: () => `Move the content into a <dd>, or take it out of the description list.`,
    },
  },
  "dl-structure.orphan": {
    message: {
      fr: (p) => `<${p.tag}> hors de tout <dl> — la relation terme/description n'est pas exposée.`,
      en: (p) => `<${p.tag}> outside any <dl> — the term/description relationship is not exposed.`,
    },
    remediation: {
      fr: (p) => `Enveloppez les paires <dt>/<dd> dans un <dl> (le <${p.tag}> seul n'a aucune sémantique).`,
      en: (p) => `Wrap the <dt>/<dd> pairs in a <dl> (a lone <${p.tag}> carries no semantics).`,
    },
  },
  "invalid-aria-attr": {
    message: {
      fr: (p) => `Attribut ${p.attr} inconnu de WAI-ARIA — il est ignoré par les navigateurs et n'expose rien.`,
      en: (p) => `${p.attr} is not a WAI-ARIA attribute — browsers ignore it, so it exposes nothing.`,
    },
    remediation: {
      fr: (p) => `Corrigez l'orthographe de ${p.attr} (par ex. aria-labelledby, aria-describedby) ou retirez l'attribut.`,
      en: (p) => `Fix the spelling of ${p.attr} (e.g. aria-labelledby, aria-describedby) or remove the attribute.`,
    },
  },
  "invalid-aria-value": {
    message: {
      fr: (p) => `${p.attr}="${p.value}" n'est pas une valeur admise — l'état est traité comme absent.`,
      en: (p) => `${p.attr}="${p.value}" is not an allowed value — the state is treated as absent.`,
    },
    remediation: {
      fr: (p) => `Utilisez une valeur définie par WAI-ARIA pour ${p.attr} (par ex. true/false, ou un entier pour aria-level).`,
      en: (p) => `Use a value WAI-ARIA defines for ${p.attr} (e.g. true/false, or an integer for aria-level).`,
    },
  },
  "invalid-aria-value.dangling-required": {
    message: {
      fr: (p) => `role="${p.role}" exige ${p.attr}, mais ${p.attr}="${p.value}" ne désigne aucun élément de la page — la relation requise n'existe pas.`,
      en: (p) => `role="${p.role}" requires ${p.attr}, but ${p.attr}="${p.value}" names no element of the page — the required relationship does not exist.`,
    },
    remediation: {
      fr: (p) => `Faites pointer ${p.attr} vers l'id d'un élément présent dans la page.`,
      en: (p) => `Point ${p.attr} at the id of an element present in the page.`,
    },
  },
  "aria-prohibited-attr.unsupported": {
    message: {
      fr: (p) => `${p.attrs} n'est pas pris en charge par le rôle ${p.role} — la propriété est ignorée et l'état voulu n'est pas restitué.`,
      en: (p) => `${p.attrs} is not supported by the ${p.role} role — the property is dropped and the intended state never reaches the user.`,
    },
    remediation: {
      fr: (p) => `Retirez ${p.attrs}, ou donnez à l'élément le rôle qui porte cette propriété.`,
      en: (p) => `Remove ${p.attrs}, or give the element the role that carries this property.`,
    },
  },
  "aria-required-attr": {
    message: {
      fr: (p) => `role="${p.role}" sans ${p.attrs} — l'état requis par ce rôle n'est pas exposé.`,
      en: (p) => `role="${p.role}" without ${p.attrs} — the state this role requires is not exposed.`,
    },
    remediation: {
      fr: (p) => `Ajoutez ${p.attrs} et tenez la valeur à jour, ou utilisez l'élément natif équivalent qui gère l'état seul.`,
      en: (p) => `Add ${p.attrs} and keep it in sync, or use the native element, which manages the state on its own.`,
    },
  },
  "aria-required-parent": {
    message: {
      fr: (p) => `role="${p.role}" hors de son conteneur requis (${p.parents}) — le rôle n'est pas exposé.`,
      en: (p) => `role="${p.role}" outside its required container (${p.parents}) — the role is not exposed.`,
    },
    remediation: {
      fr: (p) => `Placez l'élément dans un conteneur ${p.parents}, ou reliez-le via aria-owns.`,
      en: (p) => `Put the element inside a ${p.parents} container, or wire it up with aria-owns.`,
    },
  },
  "aria-prohibited-attr": {
    message: {
      fr: (p) => `role="${p.role}" interdit un nom d'auteur, mais ${p.attrs} en fournit un — restitution imprévisible.`,
      en: (p) => `role="${p.role}" prohibits an author-provided name, yet ${p.attrs} supplies one — restitution is unpredictable.`,
    },
    remediation: {
      fr: (p) => `Retirez ${p.attrs}, ou donnez à l'élément un rôle qui accepte d'être nommé.`,
      en: (p) => `Remove ${p.attrs}, or give the element a role that accepts a name.`,
    },
  },
  "img-alt-missing.title-only": {
    message: {
      fr: (p) => `<${p.tag}> sans alt : le nom accessible vient du seul title, restitué de façon peu fiable (survol uniquement).`,
      en: (p) => `<${p.tag}> has no alt: its accessible name comes from title alone, which is restituted unreliably (hover only).`,
    },
    remediation: {
      fr: () => `Recommandation : déplacez le texte du title vers alt="…" (alt="" si l'image est décorative).`,
      en: () => `Recommendation: move the title text into alt="…" (alt="" if the image is decorative).`,
    },
  },
  "decorative-alt-misuse.empty-but-named": {
    message: {
      fr: () => `Image décorative (alt="") mais nommée par aria-label/title — incohérence décoratif/informatif.`,
      en: () => `Decorative image (alt="") but named via aria-label/title — decorative/informative inconsistency.`,
    },
    remediation: {
      fr: () => `Si l'image est décorative, retirez aria-label/title ; sinon donnez un alt descriptif.`,
      en: () => `If the image is decorative, remove aria-label/title; otherwise give it a descriptive alt.`,
    },
  },
  "decorative-alt-misuse.role-but-alt": {
    message: {
      fr: (p) => `Image en role="${p.role}" mais porteuse d'un alt non vide — déclarée décorative pourtant nommée.`,
      en: (p) => `Image with role="${p.role}" but carrying a non-empty alt — declared decorative yet named.`,
    },
    remediation: {
      fr: (p) => `Retirez role="${p.role}" si l'image est informative, ou videz l'alt si elle est décorative.`,
      en: (p) => `Remove role="${p.role}" if the image is informative, or empty the alt if it is decorative.`,
    },
  },
  "canvas-fallback-missing": {
    message: {
      fr: () => `<canvas> sans contenu alternatif ni nom accessible.`,
      en: () => `<canvas> has no fallback content or accessible name.`,
    },
    remediation: {
      fr: () => `Placez un contenu de repli entre <canvas>…</canvas> ou ajoutez role="img" + aria-label.`,
      en: () => `Place fallback content between <canvas>…</canvas>, or add role="img" + aria-label.`,
    },
  },
  "input-image-alt-missing": {
    message: {
      fr: () => `<input type="image"> sans alt ni nom accessible — le bouton image n'a pas d'alternative textuelle.`,
      en: () => `<input type="image"> has no alt or accessible name — the image button has no text alternative.`,
    },
    remediation: {
      fr: () => `Ajoutez alt="…" décrivant l'action du bouton (ex. alt="Rechercher").`,
      en: () => `Add alt="…" describing the button's action (e.g. alt="Search").`,
    },
  },
  "object-embed-no-name": {
    message: {
      fr: (p) => `<${p.tag}> sans nom accessible ni contenu de repli — média embarqué sans alternative textuelle.`,
      en: (p) => `<${p.tag}> has no accessible name or fallback content — embedded media with no text alternative.`,
    },
    remediation: {
      fr: () => `Ajoutez aria-label/title décrivant le contenu (et un contenu de repli textuel dans <object>…</object>), ou aria-hidden="true" si décoratif.`,
      en: () => `Add aria-label/title describing the content (and text fallback content inside <object>…</object>), or aria-hidden="true" if decorative.`,
    },
  },
  "figure-caption-unassociated": {
    message: {
      fr: (p) => {
        const m = String(p.missing).split(",");
        const parts = [
          m.includes("role") ? `pas de role="figure" ou "group"` : "",
          m.includes("aria-label") ? "pas d'aria-label" : "",
          m.includes("aria-label-mismatch") ? "un aria-label différent de la légende" : "",
        ].filter(Boolean);
        return `<figure> légendée (« ${p.caption} ») : ${parts.join(", ")} — la légende n'est pas reliée à l'image (test RGAA 1.9.1).`;
      },
      en: (p) => {
        const m = String(p.missing).split(",");
        const parts = [
          m.includes("role") ? `no role="figure" or "group"` : "",
          m.includes("aria-label") ? "no aria-label" : "",
          m.includes("aria-label-mismatch") ? "an aria-label that differs from the caption" : "",
        ].filter(Boolean);
        return `Captioned <figure> ("${p.caption}"): ${parts.join(", ")} — the caption is not tied to the image.`;
      },
    },
    remediation: {
      fr: (p) => `Ajoutez role="figure" et aria-label="${p.caption}" sur la balise <figure>, identique au contenu du <figcaption>.`,
      en: (p) => `Add role="figure" and aria-label="${p.caption}" to the <figure>, identical to the <figcaption> content.`,
    },
  },
  "chart-no-accessible-name": {
    message: {
      fr: (p) => `Graphique (<${p.tag}> ${p.cls}) sans nom accessible — alternative textuelle manquante.`,
      en: (p) => `Chart (<${p.tag}> ${p.cls}) has no accessible name — missing text alternative.`,
    },
    remediation: {
      fr: () => `Enveloppez le graphique dans <div role="img" aria-label="…"> décrivant la tendance (ou ajoutez un <title>/aria-label).`,
      en: () => `Wrap the chart in <div role="img" aria-label="…"> describing the trend (or add a <title>/aria-label).`,
    },
  },

  // ---- Theme 2 — Frames (src/rules/frames.ts) ---------------------------------
  "iframe-title-missing": {
    message: {
      fr: () => `<iframe> sans attribut title — le cadre n'a pas de titre.`,
      en: () => `<iframe> has no title attribute — the frame has no title.`,
    },
    remediation: {
      fr: () => `Ajoutez un title décrivant le contenu du cadre, ex. title="Carte de localisation".`,
      en: () => `Add a title describing the frame's content, e.g. title="Location map".`,
    },
  },

  // ---- Theme 3 — Colours (src/rules/colors.ts) --------------------------------
  "contrast-literal": {
    message: {
      fr: (p) =>
        `Contraste insuffisant : ratio ${p.ratio}:1 entre le texte et son fond (minimum ${p.min}:1 pour du texte ${p.textSize === "large" ? "large" : "normal"}).`,
      en: (p) =>
        `Insufficient contrast: ${p.ratio}:1 ratio between the text and its background (minimum ${p.min}:1 for ${p.textSize === "large" ? "large" : "normal"} text).`,
    },
    remediation: {
      fr: (p) => `Assombrissez le texte ou éclaircissez le fond pour atteindre au moins ${p.min}:1 (contraste calculé sur des couleurs inline littérales).`,
      en: (p) => `Darken the text or lighten the background to reach at least ${p.min}:1 (contrast computed from literal inline colours).`,
    },
  },

  // ---- Rendered tier (src/rules/rendered.ts) — decided from a page snapshot's signals -----
  // These say WHERE the measurement came from, because that is what makes them auditable: a
  // computed style, or a region of the screenshot. An auditor can go and re-check either.
  "rendered-contrast": {
    message: {
      fr: (p) =>
        `Contraste insuffisant au rendu : ratio ${p.ratio}:1 entre le texte et son fond effectif (minimum ${p.min}:1 pour du texte ${p.textSize === "large" ? "large" : "normal"}).${contrastDetail(p, "fr")}`,
      en: (p) =>
        `Insufficient contrast at render: ${p.ratio}:1 between the text and its effective background (minimum ${p.min}:1 for ${p.textSize === "large" ? "large" : "normal"} text).${contrastDetail(p, "en")}`,
    },
    remediation: {
      fr: (p) => `Assombrissez le texte ou éclaircissez le fond pour atteindre au moins ${p.min}:1 (mesuré sur les styles calculés de la page rendue).`,
      en: (p) => `Darken the text or lighten the background to reach at least ${p.min}:1 (measured from the rendered page's computed styles).`,
    },
  },
  "rendered-contrast-pixel": {
    message: {
      fr: (p) =>
        `Contraste insuffisant mesuré sur la capture d'écran : ratio ${p.ratio}:1 (minimum ${p.min}:1 pour du texte ${p.textSize === "large" ? "large" : "normal"}). Le fond vient d'une image, d'un dégradé ou d'un autre élément, invisible aux styles calculés.${contrastDetail(p, "fr")}`,
      en: (p) =>
        `Insufficient contrast measured on the screenshot: ${p.ratio}:1 (minimum ${p.min}:1 for ${p.textSize === "large" ? "large" : "normal"} text). The background comes from an image, a gradient or another element, which computed styles cannot express.${contrastDetail(p, "en")}`,
    },
    remediation: {
      fr: (p) =>
        `Garantissez au moins ${p.min}:1 sur toute la zone : ajoutez un fond opaque sous le texte, un voile, ou une ombre portée. Le fond a été mesuré sur les pixels de la zone occupée par le texte.`,
      en: (p) =>
        `Guarantee at least ${p.min}:1 across the whole area: add an opaque backing behind the text, a scrim, or a text shadow. The background was measured on the pixels of the text's own box.`,
    },
  },
  "axe-contrast-disagreement": {
    message: {
      fr: (p) => `${p.help} (axe : color-contrast). ultra11y ne conclut pas comme axe-core sur cet élément : ${DIFFERS[String(p.why)]?.fr ?? p.why}.`,
      en: (p) => `${p.help} (axe: color-contrast). ultra11y does not conclude like axe-core on this element: ${DIFFERS[String(p.why)]?.en ?? p.why}.`,
    },
    remediation: {
      fr: () => `Relevez les deux couleurs réellement affichées sur l'élément, puis corrigez-les si leur contraste est sous le seuil.`,
      en: () => `Read the two colours actually displayed on the element, then fix them if their contrast is below the threshold.`,
    },
  },
  "rendered-link-colour-only": {
    message: {
      fr: (p) =>
        `Lien dans un bloc de texte distingué par la COULEUR SEULE (écart de ${p.ratio}:1 avec le texte environnant, sans soulignement, bordure, fond ni icône)${missingCue(p.missing, "fr")}.`,
      en: (p) =>
        `Link inside a text block distinguished by COLOUR ALONE (${p.ratio}:1 apart from the surrounding text, with no underline, border, background or icon)${missingCue(p.missing, "en")}.`,
    },
    remediation: {
      fr: () =>
        `Ajoutez un indice non chromatique : text-decoration: underline (le plus simple), une bordure basse, ou une graisse nettement supérieure. À défaut, un contraste d'au moins 3:1 avec le texte environnant ET un indice au survol/focus.`,
      en: () =>
        `Add a non-colour cue: text-decoration: underline (simplest), a bottom border, or a distinctly heavier weight. Failing that, at least 3:1 contrast with the surrounding text AND a cue on hover/focus.`,
    },
  },

  "rendered-nontext-contrast": {
    message: {
      fr: (p) =>
        `Limite du composant <${p.control}> non perceptible : rien de ce qu'il dessine (fond, bordure, contour, icône) n'atteint 3:1 ; le mieux contrasté est à ${p.ratio}:1.${contrastDetail(p, "fr")}`,
      en: (p) =>
        `The <${p.control}> boundary is not perceivable: nothing it draws (fill, border, outline, icon) reaches 3:1; the best contrasted part is at ${p.ratio}:1.${contrastDetail(p, "en")}`,
    },
    remediation: {
      fr: () =>
        `Donnez au composant une bordure visible contrastant à 3:1 avec le fond environnant, ou un fond distinct du fond environnant à 3:1. Un box-shadow ou un outline visible conviennent aussi.`,
      en: () =>
        `Give the control a visible border at 3:1 against the surrounding background, or a fill distinct from it at 3:1. A visible box-shadow or outline also qualifies.`,
    },
  },
  "rendered-focus-not-visible": {
    message: {
      fr: (p) =>
        `La feuille de styles supprime l'indicateur de focus (\`${p.selector}\`) et aucune règle \`:focus\` ne le remplace — un utilisateur au clavier ne peut plus savoir où il se trouve.`,
      en: (p) =>
        `The stylesheet removes the focus indicator (\`${p.selector}\`) and no \`:focus\` rule puts one back — a keyboard user can no longer tell where they are.`,
    },
    remediation: {
      fr: () =>
        `Ne supprimez jamais outline sans remplacement. Si le style par défaut ne convient pas, remplacez-le : \`:focus-visible { outline: 2px solid <couleur contrastée>; outline-offset: 2px }\`.`,
      en: () =>
        `Never remove outline without a replacement. If the default does not fit, replace it: \`:focus-visible { outline: 2px solid <contrasting colour>; outline-offset: 2px }\`.`,
    },
  },
  "rendered-orientation-lock": {
    message: {
      fr: (p) =>
        `Le contenu est verrouillé dans une seule orientation : \`@media ${p.media}\` applique \`transform: ${p.transform}\` au document — l'utilisateur ne peut pas consulter la page dans l'orientation de son choix.`,
      en: (p) =>
        `Content is locked to a single orientation: \`@media ${p.media}\` applies \`transform: ${p.transform}\` to the document — the user cannot view the page in the orientation they need.`,
    },
    remediation: {
      fr: () =>
        `Supprimez la rotation et rendez la mise en page responsive dans les deux orientations. Un verrouillage n'est admis que si l'orientation est essentielle (piano, chèque bancaire).`,
      en: () =>
        `Remove the rotation and make the layout work in both orientations. Locking is only acceptable where the orientation is essential (a piano keyboard, a bank cheque).`,
    },
  },

  // ---- Theme 5 — Data tables (src/rules/tables.ts) ----------------------------
  "data-table-no-headers.no-th": {
    message: {
      fr: () => `Tableau de données sans <th> — en-têtes de colonne/ligne non déclarés.`,
      en: () => `Data table with no <th> — column/row headers are not declared.`,
    },
    remediation: {
      fr: () => `Déclarez les en-têtes avec <th>, et associez-les via scope="col"/"row" (ou headers/id).`,
      en: () => `Declare headers with <th>, and associate them via scope="col"/"row" (or headers/id).`,
    },
  },
  "data-table-no-headers.no-assoc": {
    message: {
      fr: () => `Tableau de données avec <th> mais sans scope/headers — association cellule↔en-tête absente.`,
      en: () => `Data table with <th> but no scope/headers — the cell↔header association is missing.`,
    },
    remediation: {
      fr: () => `Ajoutez scope="col"/"row" sur les <th> (ou headers="…"/id sur cellules complexes).`,
      en: () => `Add scope="col"/"row" on the <th> elements (or headers="…"/id for complex cells).`,
    },
  },
  "table-caption-missing": {
    message: {
      fr: () => `Tableau de données sans <caption> ni nom accessible — titre du tableau absent.`,
      en: () => `Data table with no <caption> or accessible name — the table has no title.`,
    },
    remediation: {
      fr: () => `Ajoutez un <caption> en première position du <table> (ou aria-label/aria-labelledby).`,
      en: () => `Add a <caption> as the first child of the <table> (or aria-label/aria-labelledby).`,
    },
  },
  "layout-table-data-markup": {
    message: {
      fr: (p) => `Tableau de mise en forme (role="${p.role}") utilisant du balisage de données (th/caption/scope).`,
      en: (p) => `Layout table (role="${p.role}") using data markup (th/caption/scope).`,
    },
    remediation: {
      fr: () => `Retirez th/caption/scope/headers d'un tableau de présentation, ou faites-en un vrai tableau de données.`,
      en: () => `Remove th/caption/scope/headers from a presentation table, or turn it into a real data table.`,
    },
  },
  "sortable-header-no-aria-sort": {
    message: {
      fr: () => `En-tête de colonne triable sans aria-sort — l'état de tri (croissant/décroissant) n'est pas restitué.`,
      en: () => `Sortable column header with no aria-sort — the sort state (ascending/descending) is not conveyed.`,
    },
    remediation: {
      fr: () => `Ajoutez aria-sort="none|ascending|descending" sur le <th> trié, et masquez le glyphe de tri (aria-hidden="true").`,
      en: () => `Add aria-sort="none|ascending|descending" on the sorted <th>, and hide the sort glyph (aria-hidden="true").`,
    },
  },
  "table-empty-data-cell": {
    message: {
      fr: () => `Cellule de données vide (ou réduite à « - ») : restituée « vide » par les lecteurs d'écran.`,
      en: () => `Empty data cell (or reduced to "-"): announced as "blank" by screen readers.`,
    },
    remediation: {
      fr: () => `Ajoutez un texte masqué (classe sr-only) précisant l'absence de valeur, ex. « Non renseigné ».`,
      en: () => `Insert hidden text (an sr-only class) stating the absence of a value, e.g. "Not provided".`,
    },
  },

  // ---- Theme 6/7 — Links & buttons (src/rules/links.ts) -----------------------
  "link-empty-name": {
    message: {
      fr: () => `Lien sans intitulé — aucun nom accessible.`,
      en: () => `Link with no label — no accessible name.`,
    },
    remediation: {
      fr: () => `Donnez un intitulé textuel au lien (texte visible, ou aria-label si vraiment nécessaire).`,
      en: () => `Give the link a text label (visible text, or aria-label if truly necessary).`,
    },
  },
  "button-empty-name": {
    message: {
      fr: (p) => `${buttonKind(p, "fr")} sans intitulé — aucun nom accessible${buttonTest(p, "fr")}.${twinNote(p, "fr")}`,
      en: (p) => `${buttonKind(p, "en")} with no label — no accessible name${buttonTest(p, "en")}.${twinNote(p, "en")}`,
    },
    remediation: {
      fr: () => `Donnez un intitulé au bouton (texte, value, ou aria-label).`,
      en: () => `Give the button a label (text, value, or aria-label).`,
    },
  },
  "icon-only-control-unnamed": {
    message: {
      fr: (p) =>
        `${p.kind === "link" ? "Lien" : buttonKind(p, "fr")} avec une icône seule (img/svg/i) sans nom accessible${buttonTest(p, "fr")}.${twinNote(p, "fr")}`,
      en: (p) =>
        `${p.kind === "link" ? "Link" : buttonKind(p, "en")} with an icon only (img/svg/i) and no accessible name${buttonTest(p, "en")}.${twinNote(p, "en")}`,
    },
    remediation: {
      fr: (p) =>
        p.kind === "link"
          ? `Donnez un intitulé au lien : un texte (visible ou masqué visuellement), ou une alternative de l'icône qui indique la destination. Si un lien voisin mène au même endroit, réunissez les deux en un seul lien et gardez alt="" sur l'image : ne répétez pas le texte voisin dans alt.`
          : `Ajoutez un alt/aria-label sur l'icône ou un texte masqué visuellement (classe visually-hidden).`,
      en: (p) =>
        p.kind === "link"
          ? `Give the link a name: text (visible or visually hidden), or an alternative on the icon that states the destination. If a neighbouring link leads to the same place, merge the two into one link and keep alt="" on the image: do not repeat the neighbouring text in alt.`
          : `Add an alt/aria-label on the icon, or a visually-hidden text (visually-hidden class).`,
    },
  },
  "control-name-title-only": {
    message: {
      fr: (p) =>
        `${p.kind === "link" ? "Lien" : p.kind === "field" ? "Champ de formulaire" : "Bouton"} dont le seul nom accessible vient de l'attribut title — title n'est pas restitué de façon fiable (survol uniquement).`,
      en: (p) =>
        `${p.kind === "link" ? "Link" : p.kind === "field" ? "Form field" : "Button"} whose only accessible name comes from the title attribute — title is not reliably conveyed (hover only).`,
    },
    remediation: {
      fr: () => `Donnez un intitulé via texte visible ou aria-label ; réservez title à une information complémentaire.`,
      en: () => `Give it a label via visible text or aria-label; reserve title for supplementary information.`,
    },
  },

  // ---- Theme 7 — Scripts / ARIA (src/rules/scripts-aria.ts) -------------------
  "invalid-aria-role": {
    message: {
      fr: (p) => `Rôle ARIA invalide : "${p.roles}" n'est pas un rôle WAI-ARIA valide.`,
      en: (p) => `Invalid ARIA role: "${p.roles}" is not a valid WAI-ARIA role.`,
    },
    remediation: {
      fr: () => `Utilisez un rôle ARIA valide ou un élément HTML natif équivalent.`,
      en: () => `Use a valid ARIA role, or an equivalent native HTML element.`,
    },
  },
  "aria-ref-missing-id": {
    message: {
      fr: (p) => `${p.attr} référence un id inexistant : ${p.ids}.`,
      en: (p) => `${p.attr} references a non-existent id: ${p.ids}.`,
    },
    remediation: {
      fr: () => `Corrigez la référence ou ajoutez l'élément cible avec l'id attendu.`,
      en: () => `Fix the reference, or add the target element with the expected id.`,
    },
  },
  "aria-ref-missing-id.duplicate-id": {
    message: {
      fr: (p) =>
        `${p.attr} désigne id="${p.id}", porté par plusieurs éléments : la référence atteint le premier et restitue ${p.got ? `« ${p.got} »` : "un texte vide"} au lieu de « ${p.meant} ».`,
      en: (p) =>
        `${p.attr} points at id="${p.id}", carried by several elements: the reference reaches the first one and conveys ${p.got ? `"${p.got}"` : "no text"} instead of "${p.meant}".`,
    },
    remediation: {
      fr: (p) => `Donnez un id unique à l'élément qui contient « ${p.meant} » et faites pointer ${p.attr} vers lui.`,
      en: (p) => `Give the element containing "${p.meant}" a unique id and point ${p.attr} at it.`,
    },
  },
  "redundant-aria": {
    message: {
      fr: (p) => `role="${p.role}" est redondant : <${p.tag}> a déjà ce rôle implicite.`,
      en: (p) => `role="${p.role}" is redundant: <${p.tag}> already has this implicit role.`,
    },
    remediation: {
      fr: () => `Retirez l'attribut role redondant et laissez la sémantique native.`,
      en: () => `Remove the redundant role attribute and let the native semantics apply.`,
    },
  },
  "clickable-noninteractive": {
    message: {
      fr: (p) =>
        `<${p.tag}> avec onClick mais ${p.focusIssue === "no-tabindex" ? "non focalisable (tabindex absent)" : "sans rôle interactif"} — contrôle non accessible au clavier/AT.`,
      en: (p) =>
        `<${p.tag}> has onClick but ${p.focusIssue === "no-tabindex" ? "is not focusable (no tabindex)" : "has no interactive role"} — control not accessible via keyboard/AT.`,
    },
    remediation: {
      fr: () => `Utilisez <button>/<a> natif, ou ajoutez role + tabindex="0" + gestion clavier (Enter/Espace).`,
      en: () => `Use a native <button>/<a>, or add role + tabindex="0" + keyboard handling (Enter/Space).`,
    },
  },
  "aria-required-children": {
    message: {
      fr: (p) => `role="${p.role}" sans enfant requis (${p.req}) — structure ARIA incomplète.`,
      en: (p) => `role="${p.role}" with no required child (${p.req}) — incomplete ARIA structure.`,
    },
    remediation: {
      fr: () => `Ajoutez les éléments enfants au rôle approprié, ou utilisez les éléments HTML natifs.`,
      en: () => `Add child elements with the appropriate role, or use native HTML elements.`,
    },
  },
  "aria-required-children.forbidden-child": {
    message: {
      fr: (p) => `role="${p.role}" possède un élément de rôle ${p.child}, qu'il n'admet pas (attendus : ${p.req}) — structure ARIA invalide.`,
      en: (p) => `role="${p.role}" owns an element with role ${p.child}, which it does not allow (expected: ${p.req}) — invalid ARIA structure.`,
    },
    remediation: {
      fr: () => `Sortez cet élément du conteneur, ou donnez-lui un rôle que le conteneur admet.`,
      en: () => `Move that element out of the container, or give it a role the container allows.`,
    },
  },
  "aria-hidden-focusable": {
    message: {
      fr: () => `aria-hidden="true" sur (ou contenant) un élément focalisable — piège pour les technologies d'assistance.`,
      en: () => `aria-hidden="true" on (or containing) a focusable element — a trap for assistive technology.`,
    },
    remediation: {
      fr: () => `Retirez aria-hidden, ou rendez l'élément non focalisable (tabindex="-1", disabled).`,
      en: () => `Remove aria-hidden, or make the element non-focusable (tabindex="-1", disabled).`,
    },
  },
  "nested-interactive": {
    message: {
      fr: (p) => `Élément interactif <${p.tag}> imbriqué dans un autre élément interactif — non restitué correctement.`,
      en: (p) => `Interactive element <${p.tag}> nested inside another interactive element — not conveyed correctly.`,
    },
    remediation: {
      fr: () => `Ne pas imbriquer des contrôles interactifs (lien/bouton) ; mettez-les côte à côte.`,
      en: () => `Do not nest interactive controls (link/button); place them side by side instead.`,
    },
  },
  "live-region-conflict.invalid-value": {
    message: {
      fr: (p) => `aria-live="${p.value}" invalide — seules les valeurs off, polite, assertive sont restituées.`,
      en: (p) => `aria-live="${p.value}" is invalid — only the values off, polite, assertive are honoured.`,
    },
    remediation: {
      fr: () => `Utilisez aria-live="polite" (associé à aria-atomic="true") — ou role="alert" pour une erreur ; toute autre valeur est ignorée.`,
      en: () => `Use aria-live="polite" (paired with aria-atomic="true") — or role="alert" for an error; any other value is ignored.`,
    },
  },
  "live-region-conflict.mismatch": {
    message: {
      fr: (p) => `role="${p.role}" implique aria-live="${p.want}" mais aria-live="${p.live}" — message de statut restitué de façon incohérente.`,
      en: (p) => `role="${p.role}" implies aria-live="${p.want}" but aria-live="${p.live}" — status message conveyed inconsistently.`,
    },
    remediation: {
      fr: (p) =>
        p.want === "assertive"
          ? `Laissez role="${p.role}" gérer la restitution (retirez aria-live) ou utilisez aria-live="assertive".`
          : `Alignez aria-live sur "${p.want}" (avec aria-atomic="true"), cohérent avec role="${p.role}", ou retirez-le.`,
      en: (p) =>
        p.want === "assertive"
          ? `Let role="${p.role}" drive the announcement (remove aria-live), or use aria-live="assertive".`
          : `Align aria-live with "${p.want}" (with aria-atomic="true"), consistent with role="${p.role}", or remove it.`,
    },
  },
  "status-message-not-assertive": {
    message: {
      fr: () => `Conteneur d'erreur/alerte en aria-live="polite" — un message d'erreur doit être restitué de façon assertive.`,
      en: () => `Error/alert container with aria-live="polite" — an error message must be conveyed assertively.`,
    },
    remediation: {
      fr: () =>
        `Utilisez role="alert" seul (restitution assertive immédiate) plutôt qu'aria-live="polite" ; ne déplacez pas aussi le focus vers ce conteneur — soit un mécanisme aria-live/role="alert", soit un déplacement du focus, jamais les deux.`,
      en: () =>
        `Use role="alert" alone (immediate assertive restitution) rather than aria-live="polite"; do not also move focus to that container — a live region OR a focus move, never both.`,
    },
  },

  // ---- Theme 8 — Mandatory elements (src/rules/mandatory.ts) ------------------
  "html-lang-missing": {
    message: {
      fr: () => `<html> sans attribut lang — la langue par défaut de la page n'est pas déclarée.`,
      en: () => `<html> has no lang attribute — the page's default language is not declared.`,
    },
    remediation: {
      fr: () => `Ajoutez lang sur <html>, ex. <html lang="fr">.`,
      en: () => `Add lang on <html>, e.g. <html lang="en">.`,
    },
  },
  "title-missing-empty": {
    message: {
      fr: (p) => (p.titleState === "empty" ? `<title> vide — le titre de la page est absent de contenu.` : `<title> absent — la page n'a pas de titre.`),
      en: (p) => (p.titleState === "empty" ? `<title> is empty — the page title has no content.` : `<title> is missing — the page has no title.`),
    },
    remediation: {
      fr: () => `Ajoutez un <title> non vide et pertinent dans <head>.`,
      en: () => `Add a non-empty, relevant <title> in <head>.`,
    },
  },
  "duplicate-id": {
    message: {
      fr: (p) => `id="${p.id}" dupliqué — un id doit être unique dans la page (HTML invalide).`,
      en: (p) => `id="${p.id}" duplicated — an id must be unique in the page (invalid HTML).`,
    },
    remediation: {
      fr: () => `Donnez un id unique à chaque élément ; ajustez les références (label[for], aria-*).`,
      en: () => `Give each element a unique id; adjust references accordingly (label[for], aria-*).`,
    },
  },
  "inline-lang-change-missing": {
    message: {
      fr: (p) => `Attribut lang vide sur <${p.tag}> — changement de langue mal indiqué.`,
      en: (p) => `Empty lang attribute on <${p.tag}> — the language change is not properly indicated.`,
    },
    remediation: {
      fr: () => `Renseignez un code de langue valide (ex. lang="en") ou retirez l'attribut.`,
      en: () => `Provide a valid language code (e.g. lang="en") or remove the attribute.`,
    },
  },
  "lang-invalid": {
    message: {
      fr: (p) =>
        `Code de langue invalide lang="${p.lang}" sur <${p.tag}> — n'est pas un code BCP 47 valide.${p.doubt ? " C'est un code ISO 639-2 d'une langue qui en a un de deux lettres : HTML attend ce dernier, le test 8.4.1 du RGAA accepte les deux. Reste à dire s'il est pertinent." : ""}`,
      en: (p) =>
        `Invalid language code lang="${p.lang}" on <${p.tag}> — not a valid BCP 47 code.${p.doubt ? " It is the ISO 639-2 code of a language that has a two-letter one: HTML expects the latter, RGAA test 8.4.1 accepts both. Whether it is relevant is still to be told." : ""}`,
    },
    remediation: {
      fr: () => `Utilisez un code de langue valide (ex. "fr", "en", "fr-CA").`,
      en: () => `Use a valid language code (e.g. "en", "fr", "en-US").`,
    },
  },

  // ---- Theme 9 — Headings (src/rules/headings.ts) -----------------------------
  "heading-order-skip": {
    message: {
      fr: (p) => `Saut de niveau de titre : <h${p.level}> après <h${p.prev}> (niveau h${p.expected} attendu).`,
      en: (p) => `Heading level skip: <h${p.level}> after <h${p.prev}> (level h${p.expected} expected).`,
    },
    remediation: {
      fr: () => `Ne sautez pas de niveau : enchaînez les titres sans omettre de palier.`,
      en: () => `Do not skip a level: chain heading levels without omitting a step.`,
    },
  },
  // ADVISORY (non-normative): "start the page at h1" is not required by HTML, WCAG, or
  // SEO — a single, well-structured heading hierarchy (covered normatively by
  // heading-order-skip) is what matters. Worded as a recommendation, not a constat.
  "h1-missing": {
    message: {
      fr: () =>
        `Recommandation : la page ne commence par aucun <h1>. Un <h1> décrivant le contenu principal aide au repérage, mais démarrer à h1 n'est requis ni par HTML, ni par l'accessibilité, ni par le SEO.`,
      en: () =>
        `Recommendation: the page starts with no <h1>. An <h1> naming the main content aids orientation, but starting at h1 is not required by HTML, accessibility, or SEO.`,
    },
    remediation: {
      fr: () => `Envisagez d'ajouter un <h1> décrivant le contenu principal ; la hiérarchie des titres (sans saut de niveau) reste l'exigence normative.`,
      en: () => `Consider adding an <h1> describing the page's main content; a heading hierarchy with no level skip stays the normative requirement.`,
    },
  },
  // ADVISORY (non-normative): "a single h1 per page" is not a rule in HTML, accessibility,
  // or SEO. Multiple h1 are valid (HTML5 sectioning) — worded as a recommendation.
  "h1-multiple": {
    message: {
      fr: (p) =>
        `Recommandation : plusieurs <h1> dans la page (${p.count}). Un titre de niveau 1 unique clarifie souvent la structure, mais « un seul <h1> par page » n'est une règle ni en HTML, ni en accessibilité, ni en SEO.`,
      en: (p) =>
        `Recommendation: multiple <h1> in the page (${p.count}). A single level-1 heading often clarifies structure, but "one h1 per page" is not a rule in HTML, accessibility, or SEO.`,
    },
    remediation: {
      fr: () => `Envisagez de conserver un unique <h1> et de hiérarchiser le reste avec h2…h6 ; ce n'est pas une non-conformité.`,
      en: () => `Consider keeping a single <h1> and structuring the rest with h2…h6; this is not a non-conformity.`,
    },
  },
  "list-structure.invalid-child": {
    message: {
      fr: (p) => `<${p.childTag}> enfant direct de <${p.parentTag}> — une liste ne doit contenir que des <li>.`,
      en: (p) => `<${p.childTag}> is a direct child of <${p.parentTag}> — a list must only contain <li>.`,
    },
    remediation: {
      fr: (p) => `Enveloppez le contenu dans des <li>, ou utilisez un autre élément que <${p.parentTag}>.`,
      en: (p) => `Wrap the content in <li> elements, or use a different element than <${p.parentTag}>.`,
    },
  },
  "list-structure.li-outside-list": {
    message: {
      fr: (p) => `<li> hors d'une liste (<${p.parentTag}> parent) — structure de liste invalide.`,
      en: (p) => `<li> outside a list (<${p.parentTag}> parent) — invalid list structure.`,
    },
    remediation: {
      fr: () => `Placez chaque <li> directement dans un <ul>, <ol> ou <menu>.`,
      en: () => `Place each <li> directly inside a <ul>, <ol> or <menu>.`,
    },
  },
  "empty-heading": {
    message: {
      fr: (p) => `Titre <${p.tag}> de niveau ${p.level} vide — un titre sans intitulé désoriente la navigation au clavier/lecteur d'écran.`,
      en: (p) => `Empty level-${p.level} <${p.tag}> heading — a heading with no label disorients keyboard/screen-reader navigation.`,
    },
    remediation: {
      fr: () => `Donnez un intitulé textuel au titre, ou retirez-le s'il est purement décoratif.`,
      en: () => `Give the heading a text label, or remove it if it is purely decorative.`,
    },
  },

  // ---- Theme 10 — Presentation / zoom (src/rules/presentation.ts) -------------
  "meta-viewport-zoom-block": {
    message: {
      fr: (p) =>
        `<meta viewport> bloque le zoom (${p.blockedBy === "user-scalable" ? "user-scalable=no" : `maximum-scale=${p.maxScale}`}) — agrandissement à 200% empêché.`,
      en: (p) =>
        `<meta viewport> blocks zoom (${p.blockedBy === "user-scalable" ? "user-scalable=no" : `maximum-scale=${p.maxScale}`}) — 200% zoom is prevented.`,
    },
    remediation: {
      fr: () => `Retirez user-scalable=no et maximum-scale (ou maximum-scale ≥ 2) du content du viewport.`,
      en: () => `Remove user-scalable=no and maximum-scale (or set maximum-scale ≥ 2) from the viewport content.`,
    },
  },
  "presentational-element": {
    message: {
      fr: (p) => `<${p.tag}> est une balise de présentation — la mise en forme doit passer par CSS (test RGAA 10.1.1).`,
      en: (p) => `<${p.tag}> is a presentational element — styling belongs in CSS (RGAA test 10.1.1).`,
    },
    remediation: {
      fr: (p) => `Remplacez <${p.tag}> par un élément porteur de sens (ou un <span>/<div> neutre) et déplacez la mise en forme dans la feuille de styles.`,
      en: (p) => `Replace <${p.tag}> with a meaningful element (or a neutral <span>/<div>) and move the styling to the stylesheet.`,
    },
  },
  "presentational-attribute": {
    message: {
      fr: (p) => `Attribut de présentation ${p.attr} sur <${p.tag}> — la mise en forme doit passer par CSS (test RGAA 10.1.2).`,
      en: (p) => `Presentational attribute ${p.attr} on <${p.tag}> — styling belongs in CSS (RGAA test 10.1.2).`,
    },
    remediation: {
      fr: (p) => `Retirez ${p.attr} de <${p.tag}> et exprimez la même mise en forme dans la feuille de styles.`,
      en: (p) => `Remove ${p.attr} from <${p.tag}> and express the same styling in the stylesheet.`,
    },
  },
  // src/rules/obsolete-markup.ts — the document type of the page decides (RGAA 8.2.1).
  "obsolete-markup.element": {
    message: {
      fr: (p) => `<${p.tag}> n'est plus une balise de HTML (test RGAA 8.2.1).${p.doubt ? UNKNOWN_DOCTYPE.fr : ""}`,
      en: (p) => `<${p.tag}> is no longer an element of HTML (RGAA test 8.2.1).${p.doubt ? UNKNOWN_DOCTYPE.en : ""}`,
    },
    remediation: {
      fr: (p) => `Remplacez <${p.tag}> par un élément que HTML prévoit pour ce contenu ; la mise en forme relève de CSS.`,
      en: (p) => `Replace <${p.tag}> with an element HTML has for this content; styling belongs in CSS.`,
    },
  },
  "obsolete-markup.attribute": {
    message: {
      fr: (p) => `Attribut que HTML n'accepte plus sur <${p.tag}> : ${p.attrs} (test RGAA 8.2.1).${p.doubt ? UNKNOWN_DOCTYPE.fr : ""}`,
      en: (p) => `Attribute HTML no longer accepts on <${p.tag}>: ${p.attrs} (RGAA test 8.2.1).${p.doubt ? UNKNOWN_DOCTYPE.en : ""}`,
    },
    remediation: {
      fr: (p) => `Retirez de <${p.tag}> : ${p.attrs}. S'il s'agit de mise en forme, exprimez-la dans la feuille de styles.`,
      en: (p) => `Remove from <${p.tag}>: ${p.attrs}. If it is styling, express it in the stylesheet.`,
    },
  },
  "presentational-spacing": {
    message: {
      fr: (p) =>
        p.how === "spelled-out"
          ? `Mot dont les lettres sont séparées par des espaces — restitué lettre à lettre par un lecteur d'écran (test RGAA 10.1.3).`
          : `Suite d'espaces insécables utilisée comme mise en page (test RGAA 10.1.3).`,
      en: (p) =>
        p.how === "spelled-out"
          ? `A word whose letters are separated by spaces — a screen reader reads it out letter by letter (RGAA test 10.1.3).`
          : `A run of non-breaking spaces used as layout (RGAA test 10.1.3).`,
    },
    remediation: {
      fr: (p) =>
        p.how === "spelled-out"
          ? `Écrivez le mot normalement et obtenez l'espacement avec letter-spacing en CSS.`
          : `Remplacez les espaces insécables par une mise en page CSS (grille, colonnes, marges).`,
      en: (p) =>
        p.how === "spelled-out"
          ? `Write the word normally and get the spacing from CSS letter-spacing.`
          : `Replace the non-breaking spaces with CSS layout (grid, columns, margins).`,
    },
  },
  "css-generated-content-informative": {
    message: {
      fr: (p) => `Contenu généré en CSS porteur de texte (content: "${p.text}") : invisible pour les technologies d'assistance.`,
      en: (p) => `CSS generated content carrying text (content: "${p.text}"): invisible to assistive technologies.`,
    },
    remediation: {
      fr: () => `Déplacez ce texte informatif dans le DOM ; réservez content aux éléments purement décoratifs.`,
      en: () => `Move this informative text into the DOM; keep content for purely decorative elements.`,
    },
  },

  // ---- Theme 11 — Forms (src/rules/forms.ts) ----------------------------------
  "control-label-missing": {
    message: {
      fr: (p) => `Champ de formulaire <${p.tag}> sans étiquette — aucun label associé.${axName(p).fr}`,
      en: (p) => `Form field <${p.tag}> has no label — no associated label.${axName(p).en}`,
    },
    remediation: {
      fr: () => `Associez un <label for="…"> (ou enveloppez le champ d'un <label>, ou aria-label/aria-labelledby).`,
      en: () => `Associate a <label for="…"> (or wrap the field in a <label>, or use aria-label/aria-labelledby).`,
    },
  },
  "control-label-missing.duplicate-id": {
    message: {
      fr: (p) =>
        `Champ <${p.tag}> sans étiquette : id="${p.id}" est dupliqué, et l'étiquette « ${p.label} » est associée au premier élément qui le porte (<${p.owner}>), pas à ce champ.${axName(p).fr}`,
      en: (p) =>
        `Field <${p.tag}> has no label: id="${p.id}" is duplicated, and the label "${p.label}" is associated with the first element carrying it (<${p.owner}>), not with this field.${axName(p).en}`,
    },
    remediation: {
      fr: () => `Donnez à ce champ un id unique et sa propre étiquette <label for="…">.`,
      en: () => `Give this field a unique id and its own <label for="…">.`,
    },
  },
  "control-label-missing.silent-label": {
    message: {
      fr: (p) =>
        `Champ <${p.tag}> sans étiquette : la balise <label> qui lui est associée ${p.label ? `est masquée aux technologies d'assistance (« ${p.label} »)` : "est vide"}.${axName(p).fr}`,
      en: (p) =>
        `Field <${p.tag}> has no label: the <label> associated with it is ${p.label ? `hidden from assistive technologies ("${p.label}")` : "empty"}.${axName(p).en}`,
    },
    remediation: {
      fr: (p) =>
        p.label
          ? `Affichez cette étiquette, ou masquez-la visuellement seulement (classe sr-only), sans display:none, visibility:hidden ni aria-hidden.`
          : `Écrivez dans ce <label> un texte qui indique la saisie attendue.`,
      en: (p) =>
        p.label
          ? `Show this label, or hide it visually only (an sr-only class), without display:none, visibility:hidden or aria-hidden.`
          : `Write in this <label> a text that says what to enter.`,
    },
  },
  "control-label-missing.label-elsewhere": {
    message: {
      fr: (p) =>
        `Champ <${p.tag}> sans étiquette : le <label> qui l'entoure (« ${p.label} ») ${p.id ? `désigne for="${p.id}", ${p.owner ? `l'id d'un autre élément (<${p.owner}>)` : "qu'aucun élément ne porte"}` : p.owner ? `est associé au premier champ qu'il contient (<${p.owner}>), pas à celui-ci` : "a un attribut for vide"}.${axName(p).fr}`,
      en: (p) =>
        `Field <${p.tag}> has no label: the <label> around it ("${p.label}") ${p.id ? `points at for="${p.id}", ${p.owner ? `the id of another element (<${p.owner}>)` : "which no element carries"}` : p.owner ? `is associated with the first field it contains (<${p.owner}>), not with this one` : "has an empty for attribute"}.${axName(p).en}`,
    },
    remediation: {
      fr: () => `Donnez à ce champ un id unique et une étiquette dont l'attribut for porte cet id.`,
      en: () => `Give this field a unique id and a label whose for attribute holds that id.`,
    },
  },
  "control-label-missing.dangling-for": {
    message: {
      fr: (p) => `Champ <${p.tag}> sans étiquette : le <label> voisin (« ${p.label} ») porte for="${p.id}", qui n'est l'id d'aucun élément.${axName(p).fr}`,
      en: (p) => `Field <${p.tag}> has no label: the <label> beside it ("${p.label}") has for="${p.id}", which is the id of no element.${axName(p).en}`,
    },
    remediation: {
      fr: () => `Si cette étiquette est la sienne, donnez à l'attribut for la valeur de l'id du champ ; sinon, ajoutez au champ sa propre étiquette.`,
      en: () => `If this label is meant for it, set its for attribute to the field's id; otherwise, give the field its own label.`,
    },
  },
  "control-label-missing.duplicate-reference": {
    message: {
      fr: (p) =>
        `Champ <${p.tag}> sans étiquette : aria-labelledby désigne id="${p.id}", dupliqué, et atteint le premier élément qui le porte, vide, au lieu de « ${p.meant} ».${axName(p).fr}`,
      en: (p) =>
        `Field <${p.tag}> has no label: aria-labelledby points at id="${p.id}", which is duplicated, and reaches the first element carrying it, which is empty, instead of "${p.meant}".${axName(p).en}`,
    },
    remediation: {
      fr: (p) => `Donnez un id unique à l'élément qui contient « ${p.meant} » et faites pointer aria-labelledby vers lui.`,
      en: (p) => `Give the element containing "${p.meant}" a unique id and point aria-labelledby at it.`,
    },
  },
  "placeholder-as-label": {
    message: {
      fr: (p) => `placeholder="${p.value}" utilisé comme seule étiquette — le placeholder n'est pas un label.`,
      en: (p) => `placeholder="${p.value}" used as the only label — a placeholder is not a label.`,
    },
    remediation: {
      fr: () => `Ajoutez un <label> réel ; le placeholder ne doit que compléter, pas remplacer l'étiquette.`,
      en: () => `Add a real <label>; the placeholder should only supplement, not replace, the label.`,
    },
  },
  "fieldset-legend-missing": {
    message: {
      fr: (p) => `<fieldset> sans <legend> (ou légende vide) — regroupement de champs sans légende.${p.doubt ? OWN_NAMES.fr : ""}`,
      en: (p) => `<fieldset> has no <legend> (or an empty one) — a field group with no legend.${p.doubt ? OWN_NAMES.en : ""}`,
    },
    remediation: {
      fr: () => `Ajoutez un <legend> non vide en premier enfant du <fieldset>.`,
      en: () => `Add a non-empty <legend> as the first child of the <fieldset>.`,
    },
  },
  "form-field-multiple-labels": {
    message: {
      fr: (p) => `Champ <${p.tag}> référencé par ${p.count} <label for="${p.id}"> — étiquettes multiples ambiguës.`,
      en: (p) => `Field <${p.tag}> referenced by ${p.count} <label for="${p.id}"> — ambiguous multiple labels.`,
    },
    remediation: {
      fr: () => `Un seul <label> doit cibler le champ ; fusionnez ou retirez les étiquettes superflues.`,
      en: () => `A single <label> should target the field; merge or remove the superfluous labels.`,
    },
  },
  "select-has-option": {
    message: {
      fr: () => `<select> sans aucune <option> — liste de choix vide.`,
      en: () => `<select> has no <option> at all — empty choice list.`,
    },
    remediation: {
      fr: () => `Ajoutez des <option> (et un <optgroup>/option par défaut si pertinent).`,
      en: () => `Add <option> elements (and an <optgroup>/default option if relevant).`,
    },
  },
  "label-for-dangling": {
    message: {
      fr: (p) => `<label for="${p.id}"> ne cible aucun élément — aucun champ n'a id="${p.id}".`,
      en: (p) => `<label for="${p.id}"> targets no element — no field has id="${p.id}".`,
    },
    remediation: {
      fr: (p) => `Donnez au champ id="${p.id}", corrigez l'attribut for, ou enveloppez le champ dans le <label>.`,
      en: (p) => `Give the field id="${p.id}", fix the for attribute, or wrap the field inside the <label>.`,
    },
  },
  "label-for-invalid": {
    message: {
      fr: (p) => `Code source invalide : <label for="${p.id}"> ne désigne aucun champ de la page (l'attribut for doit porter l'id d'un champ).`,
      en: (p) => `Invalid source code: <label for="${p.id}"> designates no field of the page (the for attribute must hold the id of a field).`,
    },
    remediation: {
      fr: () => `Donnez à l'attribut for l'id du champ étiqueté, ou retirez-le si l'étiquette entoure son champ.`,
      en: () => `Set the for attribute to the id of the labelled field, or remove it if the label wraps its field.`,
    },
  },
  "aria-invalid-no-description": {
    message: {
      fr: (p) => `<${p.tag}> a aria-invalid="true" mais aucun aria-describedby/aria-errormessage — l'erreur est signalée sans être reliée à son message.`,
      en: (p) => `<${p.tag}> has aria-invalid="true" but no aria-describedby/aria-errormessage — the error is signalled without being linked to its message.`,
    },
    remediation: {
      fr: () => `Reliez le message d'erreur au champ via aria-describedby (ou aria-errormessage) pointant vers le texte d'erreur.`,
      en: () => `Link the error message to the field via aria-describedby (or aria-errormessage) pointing at the error text.`,
    },
  },
  "error-not-associated": {
    message: {
      fr: (p) => `Message d'erreur (id="${p.id}") relié à aucun champ — aucun aria-describedby/aria-errormessage ne le référence.`,
      en: (p) => `Error message (id="${p.id}") linked to no field — no aria-describedby/aria-errormessage references it.`,
    },
    remediation: {
      fr: (p) =>
        `Sur le champ concerné, ajoutez aria-describedby="${p.id}" (ou aria-errormessage) et aria-invalid="true" ; restituez l'erreur via role="alert" (pas aria-live="polite"), sans à la fois déplacer le focus et recourir à aria-live/role="alert".`,
      en: (p) =>
        `On the relevant field, add aria-describedby="${p.id}" (or aria-errormessage) and aria-invalid="true"; announce the error via role="alert" (not aria-live="polite"), without both moving focus and using a live region.`,
    },
  },
  "field-purpose-incomplete.autocomplete": {
    message: {
      fr: (p) =>
        `Champ d'identification (${p.type === "email" || p.type === "tel" ? `type="${p.type}"` : "name/id"}) sans autocomplete — objet du champ non exposé.`,
      en: (p) =>
        `Identification field (${p.type === "email" || p.type === "tel" ? `type="${p.type}"` : "name/id"}) with no autocomplete — the field's purpose is not exposed.`,
    },
    remediation: {
      // No trailing criterion reference: every rendering already states the criterion this
      // remediation belongs to, and under a country standard the hard-coded « WCAG 1.3.5 »
      // named a referential the rest of the deliverable no longer mentions.
      fr: () => `Ajoutez un autocomplete approprié (ex. email, tel, name, postal-code, street-address).`,
      en: () => `Add an appropriate autocomplete (e.g. email, tel, name, postal-code, street-address).`,
    },
  },
  "field-purpose-incomplete.aria-required": {
    message: {
      fr: (p) => `Widget personnalisé (role="${p.role}") requis sans aria-required — l'état requis n'est pas restitué.`,
      en: (p) => `Custom widget (role="${p.role}") is required but has no aria-required — the required state is not conveyed.`,
    },
    remediation: {
      fr: () => `Ajoutez aria-required="true" sur le widget personnalisé requis.`,
      en: () => `Add aria-required="true" on the required custom widget.`,
    },
  },
  "disabled-context-content.fieldset": {
    message: {
      fr: () => `<fieldset disabled> encapsulant des champs en lecture seule — le contenu risque d'être ignoré par les technologies d'assistance.`,
      en: () => `<fieldset disabled> wrapping read-only fields — the content may be ignored by assistive technologies.`,
    },
    remediation: {
      fr: () => `Remplacez le conteneur désactivé par un <div> (ou aria-disabled="true" + gestion clavier en JS) afin que le contenu reste restitué.`,
      en: () => `Replace the disabled container with a <div> (or aria-disabled="true" + JS keyboard handling) so the content stays exposed.`,
    },
  },
  "disabled-context-content.inert": {
    message: {
      fr: () => `Conteneur [inert] encapsulant des champs de formulaire — leur contenu est retiré de l'arbre d'accessibilité.`,
      en: () => `[inert] container wrapping form fields — their content is taken out of the accessibility tree.`,
    },
    remediation: {
      fr: () => `Retirez [inert] du conteneur en lecture seule (ou aria-disabled="true" + JS) pour que le contenu reste restitué.`,
      en: () => `Take [inert] off the read-only container (or use aria-disabled="true" + JS) so the content stays exposed.`,
    },
  },
  "radio-checkbox-group-ungrouped": {
    message: {
      fr: (p) =>
        `${p.count} champs ${p.type} partageant name="${p.name}" hors de tout <fieldset>/role="radiogroup"/role="group" — regroupement absent.${p.doubt ? OWN_NAMES.fr : ""}`,
      en: (p) =>
        `${p.count} ${p.type} fields sharing name="${p.name}" outside any <fieldset>/role="radiogroup"/role="group" — grouping is missing.${p.doubt ? OWN_NAMES.en : ""}`,
    },
    remediation: {
      fr: () => `Regroupez ces champs de même nature dans un <fieldset> avec <legend> (ou un role="radiogroup"/role="group" nommé).`,
      en: () => `Group these same-nature fields in a <fieldset> with a <legend> (or a named role="radiogroup"/role="group").`,
    },
  },
  "date-fields-ungrouped": {
    message: {
      fr: (p) => `${p.count} champs de date adjacents hors de tout <fieldset>/role="group" — champs de même nature non regroupés.`,
      en: (p) => `${p.count} adjacent date fields outside any <fieldset>/role="group" — same-nature fields left ungrouped.`,
    },
    remediation: {
      fr: () => `Regroupez les champs de date (jour/mois/année, début/fin) dans un <fieldset> avec une <legend> décrivant la période.`,
      en: () => `Group the date fields (day/month/year, start/end) in a <fieldset> with a <legend> describing the period.`,
    },
  },

  // ---- Theme 12 — Navigation & landmarks (src/rules/navigation.ts) ------------
  "bypass-blocks-missing": {
    message: {
      fr: () =>
        `La page répète un bloc de navigation avant son contenu sans aucun moyen de le contourner : ni titre hors de la navigation, ni région (main, aside, section…) autour du contenu, ni lien d'évitement.`,
      en: () =>
        `The page repeats a navigation block before its content with no way to bypass it: no heading outside the navigation, no landmark (main, aside, section…) around the content, and no skip link.`,
    },
    remediation: {
      fr: () => `Placez le contenu principal dans <main>, ouvrez-le par un titre, et/ou ajoutez en tête de page un lien d'évitement vers lui.`,
      en: () => `Wrap the main content in <main>, start it with a heading, and/or add a skip link to it at the top of the page.`,
    },
  },
  "skip-link-target-missing": {
    message: {
      fr: (p) => `Lien interne href="${p.href}" — la cible #${p.id} n'existe pas dans la page (lien d'évitement/ancre cassé).`,
      en: (p) => `Internal link href="${p.href}" — target #${p.id} does not exist in the page (broken skip link/anchor).`,
    },
    remediation: {
      fr: (p) => `Ajoutez un élément avec id="${p.id}" (ex. <main id="${p.id}">) ou corrigez l'ancre.`,
      en: (p) => `Add an element with id="${p.id}" (e.g. <main id="${p.id}">) or fix the anchor.`,
    },
  },
  "positive-tabindex": {
    message: {
      fr: (p) => `tabindex="${p.value}" positif — force un ordre de tabulation incohérent avec l'ordre du DOM.`,
      en: (p) => `Positive tabindex="${p.value}" — forces a tab order inconsistent with DOM order.`,
    },
    remediation: {
      fr: () => `Utilisez tabindex="0" (ou pas de tabindex) et ordonnez via le DOM ; réservez les valeurs >0.`,
      en: () => `Use tabindex="0" (or no tabindex) and order via the DOM; reserve values >0.`,
    },
  },
  "missing-main-landmark": {
    message: {
      fr: () => `Aucun repère <main> dans la page — le contenu principal n'est pas identifié (et la cible d'un lien d'évitement manque).`,
      en: () => `No <main> landmark in the page — the main content is not identified (and a skip link's target is missing).`,
    },
    remediation: {
      fr: () => `Enveloppez le contenu principal dans un <main id="content"> (unique par page).`,
      en: () => `Wrap the main content in a <main id="content"> (unique per page).`,
    },
  },
  "multiple-main-landmark": {
    message: {
      fr: (p) => `Plusieurs balises <main> dans la page (${p.count}) — une seule doit être visible.`,
      en: (p) => `Multiple <main> tags in the page (${p.count}) — only one may be visible.`,
    },
    remediation: {
      fr: () => `Conservez un unique <main> visible : attribut \`hidden\` sur les autres, ou <section>/<aside> à leur place.`,
      en: () => `Keep a single visible <main>: the \`hidden\` attribute on the others, or <section>/<aside> instead.`,
    },
  },
  "rendered-multiple-main": {
    message: {
      fr: (p) => `${p.count} balises <main> visibles en même temps dans la page — une seule doit l'être.`,
      en: (p) => `${p.count} <main> tags are visible at the same time in the page — only one may be.`,
    },
    remediation: {
      fr: () => `Conservez un unique <main> visible : attribut \`hidden\` sur les autres, ou <section>/<aside> à leur place.`,
      en: () => `Keep a single visible <main>: the \`hidden\` attribute on the others, or <section>/<aside> instead.`,
    },
  },
  "landmark-redundant.nested": {
    message: {
      fr: (p) =>
        `La même zone est exposée deux fois avec le rôle « ${p.role} » : ${p.zone} entoure ${p.twin} (ligne ${p.line}). Redondant, pas non conforme : un seul repère suffit.`,
      en: (p) =>
        `The same zone is exposed twice with the role "${p.role}": ${p.zone} wraps ${p.twin} (line ${p.line}). Redundant, not a failure: one landmark is enough.`,
    },
    remediation: {
      fr: () => `Ne gardez le rôle que sur un des deux éléments.`,
      en: () => `Keep the role on one of the two elements only.`,
    },
  },
  "landmark-redundant.repeated": {
    message: {
      fr: (p) =>
        `Deux zones exposées avec le rôle « ${p.role} » que rien ne distingue : ${p.zone} et ${p.twin} (ligne ${p.line}). Redondant, pas non conforme en soi.`,
      en: (p) =>
        `Two zones exposed with the role "${p.role}" and nothing to tell them apart: ${p.zone} and ${p.twin} (line ${p.line}). Redundant, not a failure by itself.`,
    },
    remediation: {
      fr: () =>
        `N'exposez qu'une seule des deux zones à la fois, ou donnez à chacune un nom distinct (aria-label ou aria-labelledby) si leur fonction diffère.`,
      en: () => `Expose only one of the two at a time, or give each a distinct name (aria-label or aria-labelledby) when their purpose differs.`,
    },
  },
  "nav-landmark-missing": {
    message: {
      fr: (p) => `Groupe de ${p.count} liens de navigation dans <${p.region}> sans repère de navigation (<nav> ou role="navigation") dans la page.`,
      en: (p) => `A cluster of ${p.count} navigation links in <${p.region}> with no navigation landmark (<nav> or role="navigation") in the page.`,
    },
    remediation: {
      fr: () => `Encapsulez les liens de navigation dans un <nav> (ou role="navigation") pour exposer un repère de navigation.`,
      en: () => `Wrap the navigation links in a <nav> (or role="navigation") to expose a navigation landmark.`,
    },
  },
  "nav-landmark-unnamed": {
    message: {
      fr: () => `Plusieurs repères de navigation dans la page ; celui-ci n'a ni aria-label ni aria-labelledby pour le distinguer.`,
      en: () => `Several navigation landmarks in the page; this one has neither aria-label nor aria-labelledby to tell them apart.`,
    },
    remediation: {
      fr: () => `Donnez à chaque <nav> un aria-label (ou aria-labelledby) distinct, ex. « Menu principal » / « Fil d'Ariane ».`,
      en: () => `Give each <nav> a distinct aria-label (or aria-labelledby), e.g. "Primary" / "Breadcrumb".`,
    },
  },

  // ---- Theme 4/13 — Multimedia (src/rules/multimedia.ts) ----------------------
  "autoplay-media.muted-video": {
    message: {
      fr: () => `<video autoplay> démarre automatiquement — contenu en mouvement non contrôlé.`,
      en: () => `<video autoplay> starts automatically — uncontrolled moving content.`,
    },
    remediation: {
      fr: () => `Évitez l'autoplay ou fournissez un contrôle pause/stop accessible (et controls).`,
      en: () => `Avoid autoplay, or provide an accessible pause/stop control (and controls).`,
    },
  },
  "autoplay-media.audible": {
    message: {
      fr: (p) => `<${p.tag} autoplay> démarre automatiquement ${p.tag === "audio" ? "du son" : "une vidéo sonore"} — non contrôlable par l'utilisateur.`,
      en: (p) => `<${p.tag} autoplay> automatically starts ${p.tag === "audio" ? "sound" : "a video with sound"} — not controllable by the user.`,
    },
    remediation: {
      fr: () => `Retirez autoplay, ou ajoutez un contrôle de lecture (controls + pause/stop) facilement accessible.`,
      en: () => `Remove autoplay, or add an easily accessible playback control (controls + pause/stop).`,
    },
  },
  "media-no-track": {
    message: {
      fr: () => `<video> sans élément <track> — aucune piste de sous-titres/légendes synchronisées.`,
      en: () => `<video> has no <track> element — no synchronized captions/subtitles track.`,
    },
    remediation: {
      fr: () => `Ajoutez <track kind="captions" src="…" srclang="fr" label="Français"> (ou subtitles) pour le média synchronisé.`,
      en: () => `Add <track kind="captions" src="…" srclang="en" label="English"> (or subtitles) for the synchronized media.`,
    },
  },

  // ---- Theme 13 — Timing & moving content (src/rules/timing.ts) ---------------
  "meta-refresh-redirect": {
    message: {
      fr: (p) =>
        `<meta http-equiv="refresh" content="${p.content}"> impose un délai de ${p.seconds}s — rafraîchissement/redirection temporisé non contrôlable.`,
      en: (p) => `<meta http-equiv="refresh" content="${p.content}"> imposes a ${p.seconds}s delay — an uncontrollable timed refresh/redirect.`,
    },
    remediation: {
      fr: () => `Supprimez le meta refresh temporisé, ou laissez l'utilisateur contrôler/désactiver/prolonger le délai.`,
      en: () => `Remove the timed meta refresh, or let the user control/disable/extend the delay.`,
    },
  },
  "blink-marquee": {
    message: {
      fr: (p) => `<${p.tag}> — contenu en mouvement/clignotant automatique sans mécanisme de pause.`,
      en: (p) => `<${p.tag}> — automatic moving/blinking content with no pause mechanism.`,
    },
    remediation: {
      fr: (p) => `Remplacez <${p.tag}> par du contenu statique, ou fournissez un contrôle pause/stop/masquer.`,
      en: (p) => `Replace <${p.tag}> with static content, or provide a pause/stop/hide control.`,
    },
  },

  // ---- Cross-file rules (src/rules/cross-registry.ts) -------------------------
  "cross-icon-only-unnamed": {
    message: {
      fr: (p) => `<${p.tag}> rend un contrôle à icône seule mais est utilisé sans nom accessible (aucun aria-label/title/texte passé).`,
      en: (p) => `<${p.tag}> renders an icon-only control but is used with no accessible name (no aria-label/title/text passed).`,
    },
    remediation: {
      fr: (p) => `Passez un nom au composant à cet endroit, p. ex. <${p.tag} aria-label="…" /> (le composant ${p.defName} rend une icône sans texte).`,
      en: (p) => `Pass a name to the component at this usage, e.g. <${p.tag} aria-label="…" /> (the component ${p.defName} renders an icon with no text).`,
    },
  },
  "cross-prop-drilled-name-lost": {
    message: {
      fr: (p) => `<${p.tag} ${p.passed}="…"> mais ${p.defName} ne transmet pas ce nom au contrôle rendu — le nom accessible est perdu.`,
      en: (p) => `<${p.tag} ${p.passed}="…"> but ${p.defName} does not forward this name to the rendered control — the accessible name is lost.`,
    },
    remediation: {
      fr: (p) => `Dans ${p.defName}, transmettez ${p.passed} (ou {...props}) au <button>/<a> rendu, ou nommez le contrôle directement.`,
      en: (p) => `In ${p.defName}, forward ${p.passed} (or {...props}) to the rendered <button>/<a>, or name the control directly.`,
    },
  },

  // ---- Dynamic tier (src/scan.ts mergeDynamic) ---------------------------------
  // `scan --merge` folds axe-core/probe findings into a static AuditResult. Their
  // MESSAGE is either ultra11y's own authored prose (the 320px reflow check) or the
  // rendering engine's own text (axe-core's English violation help, or a probe's own
  // detail string) — never ultra11y prose in the latter case. Only the REMEDIATION
  // is always ultra11y-authored. Both entries below give these findings a `msg.id`
  // (set in mergeDynamic) so a LATER `report`/`prd --lang` re-render can still
  // resolve the OTHER language, instead of staying stuck in whatever language was
  // baked at merge/scan time.
  // `widening` — the selectors of the boxes the probe found wider than the viewport. Absent on a
  // finding recorded before the probe named causes, or by a producer that did not look: the sentence then states
  // the scroll and nothing else, never a cause nobody measured.
  "dyn-reflow": {
    message: {
      fr: (p) =>
        `Défilement horizontal à 320px de large${p.widening ? ` — la page est élargie par ${String(p.widening)}` : ""}${
          p.clippedText === undefined
            ? ""
            : p.clippedCapped !== undefined
              ? ` ; mesure du contenu hors viewport INCOMPLÈTE (arrêtée après ${String(p.clippedCapped)} nœuds de texte) : au moins ${String(p.clippedText)} bloc(s) de texte et ${String(p.clippedControls)} contrôle(s) ou élément(s) remplacé(s) posés au-delà du viewport`
              : p.clippedText === "0" && p.clippedControls === "0"
                ? " ; aucun texte ni contrôle n'est posé au-delà du viewport : seules des boîtes débordent"
                : ` ; ${String(p.clippedText)} bloc(s) de texte et ${String(p.clippedControls)} contrôle(s) ou élément(s) remplacé(s) posés au-delà du viewport`
        }.`,
      en: (p) =>
        `Horizontal scrolling at 320px width${p.widening ? ` — the page is widened by ${String(p.widening)}` : ""}${
          p.clippedText === undefined
            ? ""
            : p.clippedCapped !== undefined
              ? `; the measure of content beyond the viewport is INCOMPLETE (stopped after ${String(p.clippedCapped)} text nodes): at least ${String(p.clippedText)} text block(s) and ${String(p.clippedControls)} control(s) or replaced element(s) lie beyond the viewport`
              : p.clippedText === "0" && p.clippedControls === "0"
                ? "; no text or control lies beyond the viewport: only boxes overflow"
                : `; ${String(p.clippedText)} text block(s) and ${String(p.clippedControls)} control(s) or replaced element(s) lie beyond the viewport`
        }.`,
    },
    remediation: {
      fr: (p) =>
        `Retirez ce qui impose une largeur${p.widening ? ` à ${String(p.widening)}` : ""} (largeur fixe, min-width, texte insécable) pour que la page tienne dans 320px ; seuls un tableau de données, une carte ou un schéma gardent leur propre défilement horizontal.`,
      en: (p) =>
        `Remove what forces a width${p.widening ? ` on ${String(p.widening)}` : ""} (fixed width, min-width, unbreakable text) so the page fits in 320px; only a data table, a map or a diagram keeps a horizontal scroll of its own.`,
    },
  },
  // What a stress takes away (src/probes.ts `lossExpr`): content that was whole, is cut under it,
  // and that no scrolling leads to. `before` is "false" when the page was already that narrow.
  "dyn-content-lost": {
    message: {
      fr: (p) =>
        `${STRESSED[String(p.stress)]?.fr ?? ""}, ${p.items}${Number(p.more) ? ` et ${p.more} autre(s)` : ""} ${Number(p.more) || String(p.items).includes("», «") ? "sont coupés" : "est coupé"} de ${p.px} px ${
          p.axis === "x" ? "en largeur" : "en hauteur"
        } par ${p.by} (${p.box} px en ${p.at}, fenêtre de ${p.win} px), et aucun défilement n'y mène.${p.before === "true" ? " Tout y était entièrement visible au rendu normal." : ""}${p.zoomed ? ` La page zoomée à 200 % (fenêtre de ${p.zoomed} px) ne perd rien.` : ""}`,
      en: (p) =>
        `${STRESSED[String(p.stress)]?.en ?? ""}, ${p.items}${Number(p.more) ? ` and ${p.more} more` : ""} ${Number(p.more) || String(p.items).includes("», «") ? "are" : "is"} cut by ${p.px}px ${
          p.axis === "x" ? "in width" : "in height"
        } by ${p.by} (${p.box}px at ${p.at}, window ${p.win}px), and no scrolling leads to it.${p.before === "true" ? " All of it was visible in the normal rendering." : ""}${p.zoomed ? ` The page zoomed to 200 % (window ${p.zoomed}px) loses nothing.` : ""}`,
    },
    remediation: {
      fr: () =>
        `Laissez la boîte suivre la taille de la fenêtre et de son texte : max-width: 100%, hauteur libre (min-height plutôt que height), overflow: auto plutôt que hidden.`,
      en: () =>
        `Let the box follow the size of the window and of its text: max-width: 100%, a free height (min-height, not height), overflow: auto, not hidden.`,
    },
  },
  // The same measure, where it cannot tell a loss from a design: evidence for a person, never a
  // finding.
  "dyn-content-unsure": {
    message: {
      fr: (p) => {
        const what = `${p.items}${Number(p.more) ? ` et ${p.more} autre(s)` : ""}`;
        if (p.kind === "overhang")
          return `La page défile horizontalement à cause de ${p.items}, sans que du texte ou un contrôle hors tableau de données soit perdu.`;
        if (p.kind === "one-zoom")
          return `Avec la page zoomée à 200 % (fenêtre de ${p.win} px), ${what} est coupé par ${p.by}, mais le texte agrandi seul ne perd rien${Number(p.fixed) ? ` ; ${p.fixed} texte(s) en pixels n'ont pas grandi` : ", et il suffit d'une façon d'agrandir"}.`;
        const where = `${p.by}, ${STRESSED[String(p.stress)]?.fr.toLowerCase() ?? ""}`;
        if (p.kind === "vertical") return `Texte vertical plus haut que la fenêtre de ${p.win} px (256px de haut) : ${what}.`;
        if (p.kind === "sideways") return `Il faut faire défiler ${where}, horizontalement pour atteindre ${what}.`;
        if (p.kind === "slide") return `${what} sort entièrement de ${where} : une commande y mène-t-elle ?`;
        return `${what}, absent du rendu normal, est coupé par ${where}.`;
      },
      en: (p) => {
        const what = `${p.items}${Number(p.more) ? ` and ${p.more} more` : ""}`;
        if (p.kind === "overhang") return `The page scrolls sideways because of ${p.items}, with no text or control lost outside a data table.`;
        if (p.kind === "one-zoom")
          return `With the page zoomed to 200 % (window ${p.win}px), ${what} is cut by ${p.by}, but the text enlarged alone loses nothing${Number(p.fixed) ? `; ${p.fixed} text(s) in pixels did not grow` : ", and one way to enlarge is enough"}.`;
        const where = `${p.by} ${STRESSED[String(p.stress)]?.en.toLowerCase() ?? ""}`;
        if (p.kind === "vertical") return `Vertical text taller than the ${p.win}px window (256px high): ${what}.`;
        if (p.kind === "sideways") return `${where} has to be scrolled sideways to reach ${what}.`;
        if (p.kind === "slide") return `${what} is wholly out of ${where}: does a control lead to it?`;
        return `${what}, not shown by the normal rendering, is cut by ${where}.`;
      },
    },
    remediation: {
      fr: () => `Vérifiez sur la page affichée que ce contenu reste consultable.`,
      en: () => `Check on the displayed page that this content can still be read.`,
    },
  },
  // The control with the focus, compared with itself at rest (src/probes.ts FOCUS_PAINT).
  "dyn-focus-no-indicator": {
    message: {
      fr: (p) =>
        `Le focus clavier ne produit aucun changement visible (outline/box-shadow/bordure/fond) — focus non visible. Arrêt de Tab n° ${p.stop}, dessiné de la même façon avant et pendant le focus${p.look ? ` : ${p.look}` : ""}, sans rien de plus sur ses voisins ni sur ce qui le contient.`,
      en: (p) =>
        `Keyboard focus produces no visible change (outline/box-shadow/border/background): the focus cannot be seen. Tab stop ${p.stop}, drawn the same way before and under focus${p.look ? `: ${p.look}` : ""}, with nothing more on its neighbours or on what holds it.`,
    },
    remediation: {
      fr: () => `Laissez l'outline du navigateur, ou dessinez un indicateur au focus (:focus-visible) d'un contraste d'au moins 3:1.`,
      en: () => `Keep the outline of the browser, or draw an indicator on focus (:focus-visible) with a contrast of at least 3:1.`,
    },
  },
  "dyn-focus-clipped": {
    message: {
      fr: (p) =>
        `Arrêt de Tab n° ${p.stop} : l'indicateur de focus est dessiné autour du contrôle, et ${p.by}, qui a la même taille, semble le couper des quatre côtés.`,
      en: (p) => `Tab stop ${p.stop}: the focus indicator is drawn around the control, and ${p.by}, of the same size, seems to cut it on all four sides.`,
    },
    remediation: {
      fr: () => `Vérifiez sur la page affichée que l'indicateur de focus se voit ; sinon, dessinez-le à l'intérieur (outline-offset négatif).`,
      en: () => `Check on the displayed page that the focus indicator can be seen; if not, draw it inside (a negative outline-offset).`,
    },
  },
  "dyn-focus-unseen": {
    message: {
      fr: (p) =>
        `Arrêt de Tab n° ${p.stop} : rien n'affiche cet élément pendant qu'il a le focus, son indicateur n'a donc pas pu être jugé (l'ordre de tabulation est en cause, pas le style du focus).`,
      en: (p) =>
        `Tab stop ${p.stop}: nothing shows this element while it has the focus, so its indicator could not be judged (the focus order is at fault, not the focus style).`,
    },
    remediation: {
      fr: () => `Retirez cet élément de la tabulation tant qu'il n'est pas affiché, ou affichez-le quand il prend le focus.`,
      en: () => `Take this element out of the tab order while it is not shown, or show it when it takes the focus.`,
    },
  },
  "dyn-focus-far": {
    message: {
      fr: (p) =>
        `Arrêt de Tab n° ${p.stop} : ni le contrôle ni ce qui l'entoure de près ne change au focus, mais ${p.by}, bien plus large, est dessiné autrement : est-ce l'indicateur de focus, et le voit-on ?`,
      en: (p) =>
        `Tab stop ${p.stop}: neither the control nor what is close around it changes on focus, but ${p.by}, much further out, is drawn differently: is it the focus indicator, and can it be seen?`,
    },
    remediation: {
      fr: () => `Vérifiez sur la page affichée que l'on voit quel contrôle a le focus ; sinon, dessinez l'indicateur sur le contrôle lui-même.`,
      en: () => `Check on the displayed page that one can see which control has the focus; if not, draw the indicator on the control itself.`,
    },
  },
  // Where Tab stopped while nothing showed it (src/probes.ts FOCUS_STOP_PROBE).
  "dyn-focus-hidden": {
    message: {
      fr: (p) =>
        `La touche Tab donne le focus à un élément que rien n'affiche, même pendant qu'il a le focus (arrêt n° ${p.position} : ${p.sequence}).${
          p.item ? ` Il se trouve dans ${p.item}, hors de vue, alors que ${p.beside} est affiché.` : ""
        }${p.ariaHidden ? ` ${p.ariaHidden} le retire aussi aux technologies d'assistance (aria-hidden="true").` : ""}`,
      en: (p) =>
        `Tab moves focus to an element that nothing shows, even while it has the focus (stop ${p.position}: ${p.sequence}).${
          p.item ? ` It sits in ${p.item}, out of sight, while ${p.beside} is shown.` : ""
        }${p.ariaHidden ? ` ${p.ariaHidden} also removes it from assistive technology (aria-hidden="true").` : ""}`,
    },
    remediation: {
      fr: () =>
        `Retirez le contenu inactif de la tabulation et des technologies d'assistance tant qu'il n'est pas affiché (attribut inert ou hidden, visibility: hidden), puis rendez-le à l'affichage.`,
      en: () =>
        `Take the inactive content out of the tab order and of assistive technology while it is not shown (the inert or hidden attribute, visibility: hidden), and bring it back when it is.`,
    },
  },
  // ---- Journey observations (`journey run`, src/journey-run.ts) ----
  // Worded once, in the run's language, into the probe hit's `detail` — the same channel the
  // live probes use — so a snapshot re-audited offline carries the sentence the replay wrote.
  "journey-keyboard-unreachable": {
    message: {
      fr: (p) =>
        `${p.control} n'a jamais reçu le focus : ${p.tabs} appui(s) sur Tab ont parcouru tout l'ordre de tabulation sans l'atteindre. L'étape « ${p.step} » n'est pas réalisable au clavier seul (elle a été jouée au pointeur pour poursuivre le parcours).`,
      en: (p) =>
        `${p.control} never received focus: ${p.tabs} Tab press(es) walked the whole tab order without reaching it. The step "${p.step}" cannot be performed with the keyboard alone (it was played with the pointer so the journey could go on).`,
    },
    remediation: {
      fr: () => `Utilisez un élément natif (<button>, <a href>) ou donnez au composant tabindex="0", un rôle et la gestion des touches Entrée et Espace.`,
      en: () => `Use a native element (<button>, <a href>), or give the component tabindex="0", a role and Enter/Space key handling.`,
    },
  },
  "journey-keyboard-trap": {
    message: {
      fr: (p) =>
        `Piège clavier : le focus reste sur ${p.region} (${p.count} élément(s)) — ni Tab ni Maj+Tab ne permettent d'en sortir, alors que la page compte ${p.total} élément(s) focalisable(s).`,
      en: (p) =>
        `Keyboard trap: focus stays within ${p.region} (${p.count} element(s)) — neither Tab nor Shift+Tab moves it out, while the page has ${p.total} focusable element(s).`,
    },
    remediation: {
      fr: () => `Laissez Tab et Maj+Tab sortir du composant, ou annoncez une touche standard (Échap) qui rend le focus à la page.`,
      en: () => `Let Tab and Shift+Tab leave the component, or announce a standard key (Escape) that hands focus back to the page.`,
    },
  },
  "journey-dialog-focus-in": {
    message: {
      fr: (p) =>
        `La boîte de dialogue ${p.dialog} s'est ouverte (« ${p.action} »), mais le focus est resté sur ${p.focus} : il n'a pas été déplacé dans la boîte.`,
      en: (p) => `The dialog ${p.dialog} opened ("${p.action}"), but focus stayed on ${p.focus}: it was not moved into the dialog.`,
    },
    remediation: {
      fr: () => `À l'ouverture, déplacez le focus sur le premier élément pertinent de la boîte de dialogue (ou sur la boîte elle-même, tabindex="-1").`,
      en: () => `On opening, move focus to the first relevant element of the dialog (or to the dialog itself, tabindex="-1").`,
    },
  },
  "journey-dialog-focus-out": {
    message: {
      fr: (p) =>
        `La boîte de dialogue modale ${p.dialog} est ouverte, mais ${p.key === "Tab" ? "Tab" : "Maj+Tab"} en sort : le focus atteint ${p.to}, dans la page située derrière. L'ordre de tabulation d'une fenêtre modale ne doit considérer que ses propres éléments.`,
      en: (p) =>
        `The modal dialog ${p.dialog} is open, but ${p.key} walks out of it: focus reaches ${p.to}, in the page behind. The tab order of a modal window should only go through its own elements.`,
    },
    remediation: {
      fr: () =>
        `Ouvrez la boîte avec showModal(), ou rendez le reste de la page inerte (attribut inert) tant qu'elle est ouverte. Si elle n'est pas modale, retirez aria-modal.`,
      en: () =>
        `Open the dialog with showModal(), or make the rest of the page inert (inert attribute) while it is open. If it is not modal, remove aria-modal.`,
    },
  },
  "journey-dialog-focus-return": {
    message: {
      fr: (p) =>
        `La boîte de dialogue ${p.dialog} s'est fermée (« ${p.action} »), mais le focus n'est pas revenu sur ${p.trigger} qui l'avait ouverte : il était sur ${p.from}, il est sur ${p.focus}.`,
      en: (p) =>
        `The dialog ${p.dialog} closed ("${p.action}"), but focus did not return to ${p.trigger}, which opened it: it was on ${p.from}, it is on ${p.focus}.`,
    },
    remediation: {
      fr: () => `À la fermeture, rendez le focus à l'élément qui a ouvert la boîte de dialogue.`,
      en: () => `On closing, return focus to the element that opened the dialog.`,
    },
  },
  "journey-context-change": {
    message: {
      fr: (p) => {
        const what =
          p.change === "page"
            ? `une autre page s'affiche`
            : p.change === "window"
              ? `une fenêtre s'ouvre (${p.to})`
              : `un script déplace le focus sur ${p.focus}`;
        const on = p.on === "focus" ? "La prise de focus" : p.on === "input" ? "La saisie" : "Le choix d'une valeur";
        const states = p.change === "page" ? ` Avant : « ${p.title} » (${p.from}). Après : « ${p.now} » (${p.to}).` : "";
        return `${on} dans ${p.control} suffit (« ${p.action} ») : ${what}, sans bouton ni lien, et aucun texte proche ne l'annonce.${states}`;
      },
      en: (p) => {
        const what =
          p.change === "page" ? `another page is shown` : p.change === "window" ? `a window opens (${p.to})` : `a script moves the focus to ${p.focus}`;
        const on = p.on === "focus" ? "Taking the focus" : p.on === "input" ? "Typing" : "Choosing a value";
        const states = p.change === "page" ? ` Before: "${p.title}" (${p.from}). After: "${p.now}" (${p.to}).` : "";
        return `${on} in ${p.control} is enough ("${p.action}"): ${what}, with no button or link, and no text near it says so.${states}`;
      },
    },
    remediation: {
      fr: () => `Confiez ce changement à un bouton explicite, ou annoncez-le par un texte placé avant le champ.`,
      en: () => `Leave that change to an explicit button, or announce it in a text placed before the field.`,
    },
  },
  "journey-error-unassociated": {
    message: {
      fr: (p) =>
        `Message d'erreur affiché après l'action « ${p.step} » (« ${p.text} ») sans lien programmatique avec ${p.field} : ni aria-describedby, ni aria-errormessage, ni <label> ne le relient au champ.`,
      en: (p) =>
        `Error message shown after the action "${p.step}" ("${p.text}") with no programmatic link to ${p.field}: no aria-describedby, aria-errormessage or <label> ties it to the field.`,
    },
    remediation: {
      fr: () => `Reliez le message au champ par aria-describedby (ou aria-errormessage avec aria-invalid="true"), ou placez-le dans son <label>.`,
      en: () => `Tie the message to its field with aria-describedby (or aria-errormessage with aria-invalid="true"), or put it inside its <label>.`,
    },
  },
  "journey-status-message": {
    message: {
      fr: (p) =>
        `Après l'action « ${p.step} », le texte « ${p.text} » est apparu hors de tout conteneur aria-live (ou role=status|alert|log) — probablement non restitué aux technologies d'assistance.`,
      en: (p) =>
        `After the action "${p.step}", the text "${p.text}" appeared outside any live region (aria-live / role=status|alert|log) — likely not announced to assistive technology.`,
    },
    remediation: {
      fr: () => `Si ce texte est un message de statut, placez-le dans un conteneur role="status" (ou aria-live="polite") présent avant la mise à jour.`,
      en: () => `If this text is a status message, render it inside a role="status" (or aria-live="polite") container that exists before the update.`,
    },
  },
  "dyn-remediation": {
    // Covers axe-core findings and the residual-criteria probes (focus-visible,
    // text-spacing, hover, reflow-zoom). Their message is authored by the engine
    // itself, not by ultra11y — it passes through UNCHANGED in both languages (never
    // translated; axe-core only ever speaks English), carried verbatim via `params.
    // message`. This is the documented "axe's own English messages stay as-is".
    message: {
      fr: (p) => String(p.message ?? ""),
      en: (p) => String(p.message ?? ""),
    },
    remediation: {
      fr: () => `Vérifié au rendu par axe-core ; corrigez l'élément cité.`,
      en: () => `Verified at render time by axe-core; fix the cited element.`,
    },
  },
};

// ---- Cross-file RelatedSite notes (src/rules/cross-registry.ts) -------------------
// Mirrors MSG_CATALOG's fr/en split, but for `Finding.related.note` — the short label
// describing the OTHER site (e.g. a component definition) a cross-file finding points
// at. Unlike message/remediation these carry no params, so entries are plain strings.
// The fr strings are the ORIGINAL author strings, moved here verbatim; the en strings
// are faithful technical translations written for this catalog.
export const NOTE_CATALOG: Record<string, Record<Lang, string>> = {
  "related.icon-component-def": {
    fr: "définition du composant à icône seule",
    en: "icon-only component definition",
  },
  "related.name-drop-def": {
    fr: "contrôle qui ne reçoit pas le nom passé",
    en: "control that does not receive the passed name",
  },
  "related.untitled-page": {
    fr: "page à laquelle rien ne donne de titre",
    en: "page that nothing gives a title",
  },
};

function entryFor(id: string | undefined): MsgEntry | undefined {
  return id === undefined ? undefined : MSG_CATALOG[id];
}

/** Resolve a finding's message by lang: the finding's own localized `i18n` pair first
 *  (declarative pack rules, which cannot register into the compiled catalog), then the
 *  catalog template when `f.msg` is present and known, else the baked `f.message`
 *  (back-compat with old JSON / unknown ids). */
export function resolveMessage(
  f: { message: string; msg?: { id: string; params?: MsgParams }; i18n?: { message: Partial<Record<Lang, string>> } },
  lang: Lang,
): string {
  const localized = f.i18n?.message?.[lang];
  if (localized) return localized;
  const entry = entryFor(f.msg?.id);
  return entry ? entry.message[lang](f.msg?.params ?? {}) : f.message;
}

/** What to change for an axe-core rule that no rule of the engine words without a measure. */
export const AXE_REMEDIATION: Record<string, Record<Lang, string>> = {
  "color-contrast": {
    fr: "Changez la couleur du texte ou celle de son fond jusqu'à un contraste d'au moins 4,5:1, ou 3:1 pour un texte d'au moins 24px (18,5px en gras).",
    en: "Change the colour of the text or of its background until the contrast is at least 4.5:1, or 3:1 for text of at least 24px (18.5px in bold).",
  },
};

/** Resolve a finding's remediation by lang — mirrors resolveMessage. What a document PRINTS goes
 *  through src/correction.ts `fixesOf`, which also knows the findings that have none. */
export function resolveRemediation(
  f: { remediation: string; msg?: { id: string; params?: MsgParams }; i18n?: { remediation: Partial<Record<Lang, string>> } },
  lang: Lang,
): string {
  const localized = f.i18n?.remediation?.[lang];
  if (localized) return localized;
  const entry = entryFor(f.msg?.id);
  if (entry) return entry.remediation[lang](f.msg?.params ?? {});
  return f.remediation;
}

/** Resolve a cross-file RelatedSite's note by lang: NOTE_CATALOG entry when `noteId` is
 *  present and known, else the baked `note` (back-compat with old JSON / unknown ids). */
export function resolveNote(related: { note: string; noteId?: string }, lang: Lang): string {
  const entry = related.noteId ? NOTE_CATALOG[related.noteId] : undefined;
  return entry ? entry[lang] : related.note;
}
