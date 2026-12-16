// HOW THE STANDARD'S OWN TEXT SETTLES THE CASES ADJUDICATORS KEEP GETTING WRONG (#183).
//
// The brief already carries every word of a pack criterion: its tests, the official test
// methodology under each test, the technical note, the particular cases and the glossary
// terms the tests are written in. A field review still found verdicts and severities the
// method does not support, on a handful of criteria, always the same way: the deciding
// sentence was in the brief, but nothing pointed at it, and the model reached for the
// broader reading.
//
//   • 9.4 — a glossary tooltip's definition, a paraphrased law and a page title were ruled
//     « citations », and a `<blockquote>` was proposed inside a `<span>`;
//   • 10.10 — a reference that NAMES its target (by a since-renamed label) was ruled an
//     indication « by position »;
//   • 10.11 — a decorative image overflowing by a few pixels was ruled a loss of
//     information, and a shared header was charged once per page;
//   • 6.1 — placeholder links meaningless to every reader were ruled bloquant, where the
//     criterion's own particular case makes them NA;
//   • 12.3 — the same placeholder links were charged again, majeur, in the site map.
//   • 1.1 / 1.2 — an image that is the only content of an unnamed link was charged as an
//     informative image without alternative, on top of the link's own 6.2 (#247);
//   • 1.2 / 1.3 — a decorative image whose alt copies its neighbour was not seen, and a present
//     alt was taken for a relevant one (#248);
//   • 6.1 / 6.2 / 10.6 — a link explained by its own paragraph was charged for its words, and a
//     menu for lacking an underline (#266);
//   • 7.1 / 11.9 — the name of a carousel or menu button was charged under 11.9, a criterion about
//     the buttons of a form, and a name in another language was charged under 7.1 for that alone
//     (#249);
//   • 8.6 / 8.9 / 12.11 — a title cleared without the state of its page, an empty paragraph
//     never looked at, a hover-only field cleared on its `tabindex` while 7.3 failed it (#285);
//   • 9.1 — a plausible list of levels cleared the criterion, and a title that no heading marks up
//     was never looked at (#263);
//   • 7.4 — a list updated in place, or a search the user submitted, was charged as a change of
//     context (#256);
//   • 7.5 — an empty live region was taken for a message announced, and the three tests for one
//     (#257);
//   • 4.8 / 4.12 / 4.13 — interactive charts were declared conforming although nobody had explored them
//     (#254);
//   • 11.10 / 11.11 — forms were declared conforming although no error had ever been provoked in them
//     (#262);
//   • 8.7 / 8.8 — « add lang » was the advice on a command nobody had translated, which makes it
//     better pronounced and no better understood (#251).
//
// Each entry below is a ruling NOTE, not a new rule: `grounds` holds the standard's own words
// it rests on, copied verbatim from the vendored pack (src/data/standards/rgaa.json and its
// glossary), and tests/adjudication-rulings.test.ts fails the moment a quote stops occurring
// there — so a note can never drift into doctrine the referential does not state. Where a
// note is a REPORTING convention of this tool rather than the standard's (one finding per
// shared component), it says so.
import type { Lang } from "./types.js";

export type LocaleText = { fr: string; en: string };

export interface PackRuling {
  /** How to read the criterion on the recurring cases — one note per case. */
  notes: LocaleText[];
  /** The standard's own words each note rests on, VERBATIM (French, as the pack vendors them). */
  grounds: string[];
}

const q = (fr: string, en: string): LocaleText => ({ fr, en });

/** Pack key → criterion id → ruling notes. Only the criteria a field review showed being
 *  misread are here; every other criterion is read from its brief alone. */
export const PACK_RULINGS: Record<string, Record<string, PackRuling>> = {
  rgaa: {
    "1.1": {
      notes: [
        q(
          "Une image qui est le SEUL contenu d'un lien n'est pas jugée ici : son alternative est l'intitulé du lien, jugée en 6.2 (lien sans intitulé) ou 6.1 (intitulé qui n'explique pas le lien). N'en faites pas une NC 1.1 de plus : ce serait compter deux fois le même défaut. Le signal `axe:image-alt` ne dit pas si l'image est dans un lien : vérifiez-le avant de la citer. Les autres images de la page gardent leur propre jugement : une image autonome porteuse d'information sans alternative reste une NC 1.1.",
          "An image that is the ONLY content of a link is not judged here: its alternative is the link's name, judged under 6.2 (a link with no name) or 6.1 (a name that does not explain the link). Do not add a 1.1 NC for it: that would count one defect twice. The `axe:image-alt` signal does not say whether the image is in a link: check before citing it. The other images of the page keep their own ruling: a standalone informative image with no alternative is still a 1.1 NC.",
        ),
        q(
          "`LEAD` (piste) dans une preuve : un motif d'ouvrir l'image, jamais une NC. Une image déclarée décorative (`alt=\"\"`, `aria-hidden`) n'échoue en 1.1 que si vous établissez, sur l'image elle-même, quelle information elle véhicule et que ni le texte voisin ni la légende ne donnent. Si l'image n'a pas pu être vue et que le contexte ne tranche pas, le rôle est inconnu : `manual`, avec ce qui manque.",
          'A `LEAD` in a piece of evidence is a reason to open the image, never an NC. An image declared decorative (`alt=""`, `aria-hidden`) fails 1.1 only if you establish, on the image itself, which information it carries that neither the neighbouring text nor the caption gives. If the image could not be seen and the context does not settle it, the role is unknown: `manual`, with what is missing.',
        ),
        q(
          "Même règle pour une image qui est le seul contenu d'un bouton : son alternative est l'intitulé du bouton, jugée en 11.9 s'il envoie ou réinitialise un formulaire, en 7.1 s'il est piloté par un script. Un `<input type=\"image\">` reste jugé ici, en 1.1.3.",
          'The same rule for an image that is the only content of a button: its alternative is the button\'s name, judged under 11.9 when it submits or resets a form, under 7.1 when a script drives it. An `<input type="image">` is still judged here, under 1.1.3.',
        ),
      ],
      grounds: [
        "Note 1 : lorsque l’image est le seul contenu d’un lien, son alternative est l’intitulé du lien. Dans ce cas, l’alternative de l’image devrait être évaluée avec la thématique « Liens ».",
        "Image qui véhicule une information nécessaire à la compréhension du contenu auquel elle est associée.",
        "l’alternative de l’image est l’intitulé du bouton",
      ],
    },
    "1.2": {
      notes: [
        q(
          'Une image de décoration avec `alt=""` dans un lien sans intitulé est CONFORME à 1.2.1 : c\'est le lien qui échoue, en 6.2. Ne demandez pas une alternative qui répète le texte ou le titre voisin pour nommer le lien ; la correction est de donner un intitulé au lien, ou de le réunir avec le lien voisin qui mène au même endroit.',
          'A decorative image with `alt=""` in a link with no name PASSES 1.2.1: the link is what fails, under 6.2. Do not ask for an alternative that repeats the neighbouring text or heading in order to name the link; the fix is to name the link, or to merge it with the neighbouring link that leads to the same place.',
        ),
        q(
          "Une image de décoration avec une alternative NON vide échoue à 1.2.1 : une illustration dont l'`alt` recopie le titre ou le texte voisin, un ornement nommé dans un bandeau de consentement. C'est un constat par image, quel que soit le statut de 1.1 pour elle : examinez chaque occurrence, un défaut trouvé sur une autre image ne vaut pas pour celle-ci. La redondance et la taille sont des indices, pas la preuve : établissez que l'image n'ajoute rien, d'après ce qu'elle montre et le contenu voisin. Une image légendée sort de 1.2, et `aria-hidden=\"true\"` ou `role=\"presentation\"` suffit à 1.2.1 même avec un `alt`.",
          'A decorative image with a NON-empty alternative fails 1.2.1: an illustration whose `alt` copies the neighbouring heading or text, a named ornament in a consent banner. It is one finding per image, whatever the status of 1.1 for it: examine every occurrence, a defect found on another image says nothing of this one. Redundancy and size are clues, not the proof: establish that the image adds nothing, from what it shows and the content beside it. A captioned image is outside 1.2, and `aria-hidden="true"` or `role="presentation"` is enough for 1.2.1 even with an `alt`.',
        ),
        q(
          "Recommandez `alt=\"\"` seulement une fois la décoration établie. Tant que le rôle est incertain, n'effacez rien : laissez `manual` et dites ce qu'il faut voir. Une image qui nomme un lien ou un bouton est fonctionnelle, jamais décorative : vider son `alt` ôterait le nom du contrôle.",
          'Recommend `alt=""` only once the decoration is established. While the role is uncertain, erase nothing: leave `manual` and say what has to be seen. An image that names a link or a button is functional, never decorative: emptying its `alt` would remove the name of the control.',
        ),
      ],
      grounds: [
        "Image n’ayant aucune fonction et ne véhiculant aucune information particulière par rapport au contenu auquel elle est associée.",
        "Une image d’illustration n’apportant aucune information nécessaire à la compréhension du texte auquel elle est associée.",
        "Dans ce cas le critère 1.2 est non applicable.",
        'La balise `<img>` possède un attribut `alt` vide (`alt=""`) et est dépourvue de tout autre attribut permettant de fournir une [alternative textuelle](#alternative-textuelle-image) ;',
        "Une manière de traiter ce type de liens est d’inclure l’image dans le lien texte de façon à constituer un lien composite, ce qui évitera la redondance.",
      ],
    },
    "1.3": {
      notes: [
        q(
          "Une alternative présente ne rend pas 1.3 conforme : comparez-la à ce que l'image montre (capture, fichier) et au contenu voisin. Un nom de fichier (« IMG_2041 »), un mot générique (« image ») ou une description d'autre chose échoue à 1.3 si l'image porte de l'information. Sans avoir vu l'image, un `alt` plausible ne prouve rien : `manual`, pas `C` ; le nom du fichier ne remplace pas l'image.",
          "An alternative that is present does not make 1.3 pass: compare it with what the image shows (screenshot, file) and with the content beside it. A file name (« IMG_2041 »), a generic word (« image ») or a description of something else fails 1.3 when the image carries information. Without having seen the image, a plausible `alt` proves nothing: `manual`, not `C`; the file name does not stand in for the image.",
        ),
        q(
          "Un fait, un critère. Pas d'alternative sur une image informative : 1.1 seul. Une alternative sur une image de décoration : 1.2 seul, même si elle est redondante ou mal rédigée. Une alternative non pertinente sur une image informative : 1.3 seul. L'alternative d'une image qui est le seul contenu d'un lien ou d'un bouton est l'intitulé de ce contrôle : jugez-la en 6.1 pour un lien, en 11.9 pour un bouton de formulaire, en 7.1 pour un bouton géré par un script.",
          "One fact, one criterion. No alternative on an informative image: 1.1 alone. An alternative on a decorative image: 1.2 alone, even when it is redundant or badly written. An irrelevant alternative on an informative image: 1.3 alone. The alternative of an image that is the only content of a link or button is the name of that control: judge it under 6.1 for a link, 11.9 for a form button, 7.1 for a script-driven button.",
        ),
      ],
      grounds: [
        "S’il est présent, le contenu de l’attribut `alt` est pertinent ;",
        "Pour une image porteuse d’information, l’alternative textuelle apporte l’information nécessaire à la compréhension du contenu qu’elle véhicule ;",
        "l’alternative de l’image est l’intitulé du bouton.",
      ],
    },
    "4.8": {
      notes: [
        q(
          "Graphique INTERACTIF seulement : un SVG décoratif ou une image informative sans fonction relève du thème 1. Examinez l'alternative, pas sa présence : 4.8.1, un lien ou un bouton juste avant ou juste après, dans le code et à l'écran ; 4.8.2, l'alternative elle-même est accessible (en-têtes, légende, affichée, atteinte au clavier). Les chiffres partagés ne sont qu'un indice : si elle dit la même chose relève de 4.9. Une alternative jamais ouverte, ou sur une page non vue : `manual`.",
          "An INTERACTIVE graphic only: a decorative SVG, or an image that informs and does nothing, belongs to theme 1. Examine the alternative, not its presence: 4.8.1, a link or a button right before or right after, in the code and on screen; 4.8.2, the alternative itself is accessible (headers, caption, displayed, reached with the keyboard). The figures they share are only a hint: whether it says the same is 4.9. An alternative nobody opened, or on a page nobody saw: `manual`.",
        ),
      ],
      grounds: [
        "Contenu qui ne se déroule pas dans le temps, consultable via un plugin",
        "Dans le code HTML, le lien ou bouton doit se situer juste avant ou juste après l’élément auquel il est adjacent.",
      ],
    },
    "4.12": {
      notes: [
        q(
          "Une fonction à la fois : atteindre au clavier et au pointeur (4.12.1), puis activer (4.12.2). Un point qui ne répond qu'à la souris échoue, sauf si une autre commande de la PAGE réalise la même action : un tableau donne les valeurs, pas un zoom ni un filtre. Une fonction que personne n'a essayée reste ouverte.",
          "One function at a time: reached with the keyboard and the pointer (4.12.1), then activated (4.12.2). A point that answers the mouse alone fails, unless another command of the PAGE does the same thing: a table gives the values, not a zoom nor a filter. A function nobody tried stays open.",
        ),
      ],
      grounds: [
        "Soit une fonctionnalité activable par le clavier et tout dispositif de pointage permettant de réaliser la même action est présente dans la page.",
      ],
    },
    "4.13": {
      notes: [
        q(
          "4.13.1 : nom, rôle, valeur et changement d'état de chaque partie, ou une alternative compatible qui offre les MÊMES fonctions. 4.13.2 ne porte que sur la place de cette alternative. L'arbre d'accessibilité montre ce qui est exposé, pas ce qu'un lecteur d'écran restitue : si la conclusion en dépend et que personne ne l'a testé, `manual`.",
          "4.13.1: the name, role, value and change of state of each part, or a compatible alternative that offers the SAME functions. 4.13.2 is only about where that alternative stands. The accessibility tree shows what is exposed, not what a screen reader says: when the conclusion rests on it and nobody tested it, `manual`.",
        ),
      ],
      grounds: [
        "Vérifier que la restitution d’un composant d’interface est correcte pour la ou les technologies d’assistance utilisées.",
        "Le nom, le rôle, la valeur, le paramétrage et les changements d’états des composants d’interfaces sont accessibles aux technologies d’assistance via une API d’accessibilité ;",
      ],
    },
    "6.1": {
      notes: [
        q(
          "Un lien dont l'intitulé ne signifie rien pour PERSONNE — un lien de remplissage (« Inaccessible », « Lien », « XXX ») que ni son intitulé ni son contexte n'expliquent à un lecteur sans limitation fonctionnelle — est le cas « ambigu pour tout le monde » : 6.1.1 à 6.1.4 sont NON APPLICABLES pour ce lien, pas bloquants. Il vaut au plus une recommandation (remplacer ou retirer le lien) ; s'il est cassé, c'est l'affaire d'un autre critère (12.3.2 dans un plan du site, par exemple).",
          "A link whose label means nothing to ANYONE — a placeholder link (« Inaccessible », « Lien », « XXX ») that neither its label nor its context explains to a reader with no functional limitation — is the « ambigu pour tout le monde » case: 6.1.1 to 6.1.4 are NOT APPLICABLE to that link, not blocking. It is worth a recommendation at most (replace or remove the link); if it is broken, another criterion owns that (12.3.2 in a site map, for instance).",
        ),
        q(
          "L'attribut `title` n'est PAS un contexte du lien : le glossaire en énumère six (la phrase, le paragraphe, l'item de liste, le titre précédent, l'en-tête et la cellule de tableau), et `title` n'en fait pas partie. Il n'entre dans l'intitulé que comme dernier recours du nom accessible, quand le lien n'a aucun contenu — un `title` ne rend donc pas explicite un lien dont le contenu est ambigu.",
          "The `title` attribute is NOT a link context: the glossary lists six (the sentence, the paragraph, the list item, the preceding heading, the table header and the table cell), and `title` is not among them. It enters the label only as the last fallback of the accessible name, when the link has no content — so a `title` does not make explicit a link whose content is ambiguous.",
        ),
        q(
          "Lisez l'intitulé AVEC son contexte avant de conclure : chaque preuve donne ceux que le glossaire admet et que la page contient (`sentence`, `paragraph`, `list-item`, `under` pour le titre précédent, `cell`, `header-cell`). Un seul suffit : « Lire la suite » dans un paragraphe qui dit de quoi il s'agit est conforme. Aucun mot n'est une NC par lui-même ; une NC cite l'intitulé, les contextes lus et ce qu'ils ne permettent pas de comprendre. Un texte voisin hors de ces six contextes (la carte d'à côté, un titre placé après le lien) ne compte pas. Un lien SANS nom (`NO NAME`) ne relève pas de 6.1 : 6.2, ou 1.1.2 pour une zone d'image réactive.",
          "Read the label WITH its context before concluding: each piece of evidence gives those the glossary admits and the page holds (`sentence`, `paragraph`, `list-item`, `under` for the preceding heading, `cell`, `header-cell`). One is enough: « Lire la suite » in a paragraph that says what it is about passes. No word is an NC by itself; an NC quotes the label, the contexts read and what they fail to explain. A nearby text outside those six contexts (the card next to it, a heading placed after the link) does not count. A link with NO name (`NO NAME`) is not a matter for 6.1: 6.2, or 1.1.2 for an image-map zone.",
        ),
      ],
      grounds: [
        "Il existe une gestion de cas particuliers pour les tests 6.1.1, 6.1.2, 6.1.3 et 6.1.4 lorsque le lien est [ambigu pour tout le monde](#ambigu-pour-tout-le-monde). Dans cette situation, où il n’est pas possible de rendre le lien explicite dans son contexte, le critère est non applicable.",
        "un lecteur sans limitation fonctionnelle ne connaîtrait pas la fonction d’un lien avant de l’activer",
        "Note 1 : l’un des 6 contextes de lien combiné à l’ intitulé du lien doit permettre de comprendre la fonction et la destination du lien.",
        "sinon, contenu de l’attribut title",
        "L’[intitulé de lien](#intitule-ou-nom-accessible-de-lien) additionné au [contexte du lien](#contexte-du-lien) permet d’en comprendre la fonction et la destination.",
      ],
    },
    "6.2": {
      notes: [
        q(
          "6.2 demande si un nom EXISTE, jamais s'il est clair : un intitulé vague est l'affaire de 6.1. Sont concernés `<a href>` et tout élément `role=\"link\"`. Une zone d'image réactive (`<area>`) sans alternative est une NC 1.1.2 et rien d'autre : ne la facturez pas une seconde fois ici. Dans une carte ou un carrousel où un lien image vide double un lien texte, chaque lien est jugé pour lui-même : le lien image échoue, le lien texte non. La correction est un seul lien contenant le texte et l'image avec `alt=\"\"`, pas un `alt` qui répète le titre.",
          '6.2 asks whether a name EXISTS, never whether it is clear: a vague label is a matter for 6.1. It covers `<a href>` and any element with `role="link"`. An image-map zone (`<area>`) with no alternative is a 1.1.2 NC and nothing else: do not charge it again here. In a card or a carousel where an empty image link doubles a text link, each link is judged for itself: the image link fails, the text link does not. The fix is one link holding the text and the image with `alt=""`, not an `alt` repeating the title.',
        ),
      ],
      grounds: [
        "Pour chaque lien, vérifier que le contenu de l’élément `<a>` (ou d’un élément pourvu d’un attribut WAI-ARIA `role=link`) contient un intitulé (texte ou alternative)",
        "Chaque [zone](#zone-d-une-image-reactive) d’une [image réactive](#image-reactive) (balise `<area>`) [porteuse d’information](#image-porteuse-d-information) a-t-elle une [alternative textuelle](#alternative-textuelle-image) ?",
        "Une manière de traiter ce type de liens est d’inclure l’image dans le lien texte de façon à constituer un lien composite, ce qui évitera la redondance.",
      ],
    },
    "7.1": {
      notes: [
        q(
          'Le nom d\'un bouton est jugé ici quand un SCRIPT l\'actionne : pastille ou pause de carrousel, ouverture de menu, `type="button"`, `role="button"`, y compris dans un formulaire. Un bouton qui envoie ou réinitialise son formulaire est jugé en 11.9 : ne facturez pas le même nom deux fois. Un composant qui cumule deux défauts distincts (nom sans rapport avec l\'action, `aria-expanded` figé) reçoit un constat par défaut.',
          'The name of a button is judged here when a SCRIPT drives it: a carousel dot or pause button, a menu opener, `type="button"`, `role="button"`, inside a form included. A button that submits or resets its form is judged under 11.9: do not charge the same name twice. A component with two distinct defects (a name unrelated to the action, an `aria-expanded` that never changes) gets one finding per defect.',
        ),
        q(
          "Un nom qui existe mais ne dit pas l'action (« Bouton », « OK », « 1 ») relève de 7.1.3 : citez le bouton, son nom accessible et l'action constatée. Un nom dans une autre langue que la page n'est pas à lui seul une NC 7.1 : jugez s'il dit l'action ; le changement de langue relève de 8.7.",
          "A name that exists but does not state the action (« Button », « OK », « 1 ») is a matter for 7.1.3: cite the button, its accessible name and the action observed. A name in another language than the page is not, by itself, a 7.1 NC: judge whether it states the action; the language change belongs to 8.7.",
        ),
      ],
      grounds: [
        "sont à évaluer avec le critère 7.1",
        "Le composant possède un nom pertinent ;",
        "Dans ce cas, le bouton image doit être évalué avec la thématique « Scripts ».",
      ],
    },
    "7.3": {
      notes: [
        q(
          "Un contenu que SEULE la feuille de style révèle au survol (`:hover`), sans gestionnaire d'événement, n'a pas de script à juger ici : si un composant qu'il contient n'est pas atteignable au clavier, c'est une NC 12.11. Quand un script est en cause (un `mouseenter` qui ouvre un panneau), l'action réservée au pointeur échoue en 7.3 ; si le contenu révélé contient des composants hors d'atteinte du clavier, 12.11 ne peut pas être conforme sur ce même fait.",
          "Content that ONLY the stylesheet reveals on hover (`:hover`), with no event handler, has no script to judge here: if a component in it cannot be reached with the keyboard, that is a 12.11 NC. When a script is involved (a `mouseenter` that opens a panel), the pointer-only action fails 7.3; if the revealed content holds components out of the keyboard's reach, 12.11 cannot pass on that same fact.",
        ),
      ],
      grounds: ["Retrouver dans le document, tous les éléments sur lesquels est implémenté un gestionnaire d’événements JavaScript"],
    },
    "7.4": {
      notes: [
        q(
          "NC si la focalisation, la saisie ou le choix d'une valeur suffit à charger une page, ouvrir une fenêtre ou déplacer le focus, sans texte qui l'annonce avant. Ce n'est pas une NC quand l'utilisateur l'a demandé : bouton ou lien explicite, recherche validée par Entrée. Une liste mise à jour sur place n'est un changement de contexte que si le contenu de la page est réorganisé de façon significative. Qu'elle soit annoncée ou non relève de 7.5, jamais de 7.4.",
          "NC when taking the focus, typing or choosing a value is enough to load a page, open a window or move the focus, with no text announcing it beforehand. It is no NC when the user asked for it: an explicit button or link, a search validated with Enter. A list updated in place is a change of context only when the content of the page is significantly rearranged. Whether it is announced belongs to 7.5, never to 7.4.",
        ),
      ],
      grounds: [
        "L’utilisateur est averti par un texte de l’action du script et du type de changement avant son déclenchement ;",
        "Un changement de contenu n’est pas toujours un changement de contexte.",
        "la réorganisation significative du contenu d’une page",
      ],
    },
    "7.5": {
      notes: [
        q(
          "Jugez des messages OBSERVÉS après une action, un par un, chacun sous son test : résultat ou état (7.5.1), suggestion ou erreur (7.5.2), progression (7.5.3). `role=\"status\"` ne vaut pas pour une erreur, ni `aria-live=\"polite\"` sans `aria-atomic` pour un résultat. Une région vide ou jamais mise à jour ne prouve rien. Un message qui reçoit le focus n'est pas un message de statut : voyez 7.4 ou 12.8. Un message présent dans l'arbre d'accessibilité n'est pas pour autant restitué : si seul un vrai lecteur d'écran peut trancher, `manual`.",
          'Judge the messages OBSERVED after an action, one by one, each under its own test: result or state (7.5.1), suggestion or error (7.5.2), progress (7.5.3). `role="status"` does not do for an error, nor `aria-live="polite"` without `aria-atomic` for a result. A region that is empty or was never updated proves nothing. A message that takes the focus is no status message: see 7.4 or 12.8. A message in the accessibility tree is not thereby spoken: when only a real screen reader can tell, `manual`.',
        ),
      ],
      grounds: [
        "il n’y a pas de changement de contexte par exemple un repositionnement du focus sur le message",
        'Un attribut WAI-ARIA `aria-live="polite"` et un attribut WAI-ARIA `aria-atomic="true"` associés à un message de statut peuvent valoir pour un rôle WAI-ARIA `status` ;',
        "Si le message présente une suggestion, ou avertit de l’existence d’une erreur, vérifier que l’élément qui contient le message :",
      ],
    },
    "8.6": {
      notes: [
        q(
          "Un titre se juge contre l'ÉTAT de sa page, affiché à côté de lui (titre principal, requête, nombre de résultats, étape), jamais seul. Comparez-le aussi aux pages que la moisson signale avec le même titre dans un autre état : un titre qui reste celui de la recherche vide alors que la page donne les résultats d'une requête n'identifie pas cette page de manière unique. Un titre générique sur une page qui n'a pas d'autre état n'est pas en défaut pour cela.",
          "A title is judged against the STATE of its page, shown beside it (main heading, query, number of results, step), never alone. Compare it as well with the pages the harvest reports under the same title in another state: a title that stays that of the empty search while the page gives the results of a query does not identify that page uniquely. A generic title on a page that has no other state is not at fault for it.",
        ),
      ],
      grounds: [
        "Contenu de la balise <title> d’une page web permettant d’identifier de manière claire, concise et unique les contenus/la nature de la page",
        "il permet de retrouver la page dans l’historique de navigation ou la liste des onglets",
      ],
    },
    "8.7": {
      notes: [
        q(
          "Les « passages candidats » de la moisson sont des PISTES, jamais des NC : un nom propre, un mot d'origine étrangère présent dans le dictionnaire de la langue de la page, ou un mot passé dans l'usage courant dont la prononciation ne gêne pas la compréhension sont exemptés. Une NC 8.7.1 exige un passage réellement en langue étrangère, sans `lang` sur lui ni sur un parent, dont la restitution vocale serait incompréhensible (« deep linking » lu à la française, une phrase entière en anglais).",
          "The harvest's « candidate passages » are LEADS, never NCs: a proper noun, a foreign-origin word present in the dictionary of the page's language, or a word in common use whose pronunciation causes no misunderstanding is exempt. An 8.7.1 NC needs a passage genuinely in a foreign language, with no `lang` on it or on a parent, whose speech rendering would be unintelligible (« deep linking » read with French phonetics, a whole English sentence).",
        ),
        q(
          "Un libellé d'INTERFACE resté dans une autre langue que la page (menu « Toggle navigation », lecture « Start animation ») est un défaut de localisation : la correction est de le TRADUIRE, pas d'ajouter `lang`, qui ferait mieux prononcer un libellé toujours incompris. Le glossaire cite l'attribut `title` parmi les contenus concernés, pas `aria-label` : quand seul le nom accessible d'une commande est en cause, aucune NC 8.7 n'est établie par ce seul fait. Écrivez une entrée `recommendations[]` ancrée sur la commande : son nom actuel, son action, la traduction proposée. Un libellé VISIBLE est un texte de la page : 8.7.1 s'y applique avec ses cas particuliers, et la correction reste la traduction. Un nom absent ou qui ne dit pas l'action se juge en 7.1 ou 11.9.",
          "An INTERFACE label left in another language than the page (a « Toggle navigation » menu, a « Start animation » control) is a localisation defect: the fix is to TRANSLATE it, not to add `lang`, which would better pronounce a label still not understood. The glossary names the `title` attribute among the contents concerned, not `aria-label`: when only the accessible name of a command is at stake, that alone establishes no 8.7 NC. Write a `recommendations[]` entry anchored on the command: its current name, its action, the translation proposed. A VISIBLE label is a text of the page: 8.7.1 applies to it, with its particular cases, and the fix is still the translation. A name that is missing or does not state the action is judged under 7.1 or 11.9.",
        ),
        q(
          "« Baliser la langue » ne se recommande que pour un passage VOLONTAIREMENT étranger : citation, titre d'œuvre, contenu multilingue, version proposée dans sa langue. Avec une indication de langue sur lui ou un parent, il est conforme ; sans elle, c'est une NC 8.7.1, qu'une recommandation de traduction donnée ailleurs sur la page n'efface pas. Regardez la langue effective : un `lang` qui répète la langue de la page ne signale aucun changement. Sont non applicables un nom propre, un mot du dictionnaire, un terme saisi par l'utilisateur puis rappelé, un passage dont la langue ne peut pas être déterminée. Le code informatique n'est pas un passage. Si l'intention reste incertaine, dites-le au lieu de conclure sur un mot.",
          "« Mark the language » is only advised for a passage INTENTIONALLY foreign: a quotation, the title of a work, multilingual content, a version offered in its own language. With a language indication on it or on a parent it conforms; without one it is an 8.7.1 NC, which a translation recommended elsewhere on the page does not cancel. Look at the effective language: a `lang` that repeats the page's indicates no change. Not applicable: a proper noun, a word of the dictionary, a term the user typed and the page repeats, a passage whose language cannot be determined. Computer code is no passage. If the intention stays uncertain, say so rather than conclude on one word.",
        ),
      ],
      grounds: [
        "Dans chaque page web, chaque texte écrit dans une langue différente de la [langue par défaut](#langue-par-defaut) vérifie-t-il une de ces conditions (hors cas particuliers) ?",
        "Les changements de langue concernent tous les contenus, y compris les valeurs de certains attributs comme title",
        "- Nom propre, le critère est non applicable ;",
        "- Le terme de langue étrangère soumis, via un [champ de formulaire](#champ-de-saisie-de-formulaire) et rappelé dans la page",
        "- Passage de texte dont la langue ne peut pas être déterminée : le critère est non applicable ;",
        "Des mots d’origine étrangère et d’usage courant dont la prononciation ne provoque pas d’incompréhension.",
        "le critère est applicable, uniquement lorsque l’absence d’indication de langue peut provoquer une incompréhension pour la restitution.",
      ],
    },
    "9.2": {
      notes: [
        q(
          '9.2.1 compte des BALISES. Un conteneur `role="main"` autour d\'un unique `<main>` visible n\'en fait pas un second : aucune NC 9.2 ne peut reposer sur ce seul conteneur. À l\'inverse, `role="main"` sans balise `<main>` ne satisfait pas 9.2.1.',
          '9.2.1 counts TAGS. A `role="main"` container around a single visible `<main>` is not a second one: no 9.2 NC can rest on that container alone. Conversely, `role="main"` with no `<main>` tag does not meet 9.2.1.',
        ),
        q(
          "Deux balises `<main>` visibles en même temps sont une NC 9.2.1, citée une fois, ici. Elles ne sont pas une seconde NC sur 12.6 : la zone principale garde son repère.",
          "Two `<main>` tags visible at the same time are a 9.2.1 NC, cited once, here. They are not a second NC on 12.6: the main zone still has its landmark.",
        ),
      ],
      grounds: [
        "utilise une balise `<main>` visible unique",
        "Si le document possède plusieurs éléments `<main>`, vérifier qu’un seul de ces éléments est visible",
        "Lorsque le doctype déclaré dans la page n’est pas le doctype HTML5, ce critère est non applicable.",
      ],
    },
    "8.9": {
      notes: [
        q(
          "Un paragraphe vide n'échoue que s'il sert à créer une marge : c'est sa FONCTION qui décide, pas son vide. Regardez ce qui l'entoure et ce que la page affiche. N'en sont pas : un emplacement qu'un script ou un composant remplit, une zone de message, un point de montage. Avec `role=\"presentation\"`, la méthode l'admet quand cet usage reste justifié.",
          'An empty paragraph fails only when it is there to make a margin: what it is FOR decides, not its emptiness. Look at what surrounds it and at what the page shows. Not spacers: a placeholder that a script or a component fills, a message area, a mount point. With `role="presentation"`, the methodology accepts it when that use remains justified.',
        ),
      ],
      grounds: [
        "des paragraphes vides ou encore des espaces utilisés pour créer des effets de marges",
        "Cela peut être acceptable sur un élément `<blockquote>` ou un paragraphe vide",
        "utilisation de balises HTML pour une finalité différente de celle prévue dans les spécifications",
      ],
    },
    "8.8": {
      notes: [
        q(
          "8.8.1 ne juge que les codes PRÉSENTS : valides, et de la langue réelle du passage (un `lang=\"en\"` sur un texte français échoue). Un passage étranger sans aucune indication relève de 8.7, une commande non traduite d'une recommandation de traduction : ni l'un ni l'autre n'est une NC 8.8.",
          '8.8.1 only judges the codes that are PRESENT: valid, and of the passage\'s actual language (a `lang="en"` on a French text fails). A foreign passage with no indication at all belongs to 8.7, an untranslated command to a translation recommendation: neither is an 8.8 NC.',
        ),
      ],
      grounds: ["Pour chaque passage de texte validé au test 8.7.1, vérifier que :", "Le code de langue est valide ;", "Le code de langue est pertinent."],
    },
    "9.1": {
      notes: [
        q(
          "9.1.1 juge la COHÉRENCE de la hiérarchie, pas son décompte : un saut de niveau, plusieurs `<h1>` ou l'absence de `<h1>` ne sont pas une NC à eux seuls. La NC montre un titre dont le niveau contredit sa place.",
          "9.1.1 judges whether the hierarchy is COHERENT, not its count: a skipped level, several `<h1>` or no `<h1>` is not an NC on its own. The NC shows a heading whose level contradicts its place.",
        ),
        q(
          "Une hiérarchie plausible ne prouve rien sur 9.1.2 : lisez chaque titre avec ce qu'il introduit (`opens`). Un titre vide, ou qui ne dit pas ce que donne sa section, échoue quel que soit son niveau.",
          "A plausible hierarchy proves nothing about 9.1.2: read each heading with what it introduces (`opens`). An empty heading, or one that does not say what its section gives, fails whatever its level.",
        ),
        q(
          "9.1.3 : un « visual title » est une piste mesurée, pas un constat. NC s'il titre ce qui suit ; rien pour une accroche, une étiquette, une légende ou un décor. Statuez sur chacun avant de déclarer C ; leur absence ne prouve rien (un fichier source n'est pas mesuré). Une section sans aucun texte de titre n'échoue pas ici ; un titre visuellement caché compte comme présent.",
          '9.1.3: a "visual title" is a measured lead, not a finding. An NC if it titles what follows; nothing for a tagline, a label, a caption or decoration. Rule on each before answering C; their absence proves nothing (a source file is not measured). A section with no title text at all does not fail here; a visually hidden heading counts as present.',
        ),
        q(
          "Un repère ou une balise de structure absents relèvent de 9.2 et 12.6, jamais de 9.1.",
          "A missing landmark or structure tag belongs to 9.2 and 12.6, never to 9.1.",
        ),
      ],
      grounds: [
        "la présence de sauts hiérarchiques n’invalide pas le critère tant que cette hiérarchie plus lâche reste cohérente",
        "La hiérarchie de titres ne doit pas obligatoirement contenir un titre <h1> .",
        "Pour chaque titre identifié au test 9.1.1, vérifier que son contenu est pertinent",
        "chaque passage de texte constituant un [titre](#titre) est-il structuré",
        "les titres visuellement cachés via CSS sont considérés comme présents et valident le critère 9.1 .",
      ],
    },
    "9.4": {
      notes: [
        q(
          "Une citation, ce sont les mots d'un TIERS, présentés comme reproduits à l'identique, dans le contenu courant de la page. Le glossaire du référentiel ne définit pas « citation » : le mot garde ce sens ordinaire. N'en sont PAS : la définition d'un terme dans une infobulle de glossaire, la paraphrase ou le résumé d'un texte de loi, un titre de page ou de section, une étiquette, un nom de clé ou de champ, un slogan entre guillemets. Au plus une recommandation, jamais une NC.",
          "A citation is the words of a THIRD PARTY, presented as reproduced verbatim, in the page's running content. The standard's glossary does not define « citation », so the word keeps that ordinary sense. NOT a citation: the definition of a term in a glossary tooltip, a paraphrase or summary of a law, a page or section title, a label, a key or field name, a slogan in quotation marks. A recommendation at most, never an NC.",
        ),
        q(
          "Une citation EN LIGNE (dans une phrase) ne peut échouer qu'à 9.4.1 (`<q>`). 9.4.2 porte sur un BLOC de citation : ne le citez jamais pour un texte pris dans un paragraphe.",
          "An INLINE quotation (inside a sentence) can only fail 9.4.1 (`<q>`). 9.4.2 is about a BLOCK of quotation: never cite it for text inside a paragraph.",
        ),
        q(
          "Ne proposez jamais `<blockquote>` là où seul du contenu phrasé est permis (dans un `<span>`, un `<a>`, un `<label>`, un titre ou un `<p>`) : HTML l'y interdit, et la correction serait elle-même une erreur de balisage. Une citation en ligne se corrige par `<q>`.",
          "Never propose `<blockquote>` where only phrasing content is allowed (inside a `<span>`, an `<a>`, a `<label>`, a heading or a `<p>`): HTML forbids it there, and the fix would itself be a markup error. An inline quotation is fixed with `<q>`.",
        ),
      ],
      grounds: [
        "Retrouver dans le document les citations courtes (ou en ligne) ;",
        "Dans chaque page web, chaque citation courte utilise-t-elle une balise `<q>` ?",
        "Dans chaque page web, chaque bloc de citation utilise-t-il une balise `<blockquote>` ?",
      ],
    },
    "10.6": {
      notes: [
        q(
          "10.6 ne concerne que les liens qu'on peut confondre avec le texte qui les entoure. Un menu, un lien d'évitement, un lien seul sur sa ligne ou traité en bouton n'a pas de texte environnant : jamais une NC 10.6. Aucune règle de soulignement universel : une bordure, un soulignement dessiné par une image de fond, un fond ou une icône est un marqueur, et un lien marqué au repos passe. Pour un lien signalé par la couleur seule, les trois conditions se cumulent : 3:1 avec le texte environnant, ET une indication autre que la couleur au survol, ET une au focus. Un lien de la MÊME couleur que le texte, sans marqueur, est concerné et échoue.",
          "10.6 is only about links that can be mistaken for the text around them. A menu, a skip link, a link alone on its line or styled as a button has no surrounding text: never a 10.6 NC. There is no universal underline rule: a border, an underline painted with a background image, a background or an icon is a mark, and a link marked at rest passes. For a link told apart by colour alone the three conditions add up: 3:1 against the surrounding text, AND an indication other than colour on hover, AND one on focus. A link of the SAME colour as the text, with no mark, is covered and fails.",
        ),
        q(
          "La preuve donne la ligne de texte, les marqueurs au repos, le rapport mesuré et les règles `:hover` / `:focus` qui concernent le lien. « Not known » n'est ni une réussite ni un échec : ouvrez la feuille de style, sinon `manual`. Le rapport vaut pour l'état capturé : la méthode le demande aussi pour les états visité, activé, survolé et au focus quand leur couleur diffère.",
          "The evidence gives the line of text, the marks at rest, the measured ratio and the `:hover` / `:focus` rules that concern the link. « Not known » is neither a pass nor a failure: open the stylesheet, otherwise `manual`. The ratio holds for the captured state: the method also asks for it in the visited, active, hover and focus states when their colour differs.",
        ),
      ],
      grounds: [
        "Lien qui peut être confondu avec un texte normal lorsqu’il est signalé uniquement par la couleur",
        "“signalés uniquement par la couleur” signifie que le lien n’est accompagné d’aucun marqueur visuel (icône, soulignement, bordure…). En conséquence, un lien de la même couleur que le texte environnant est concerné par ce critère.",
        "La couleur du lien a un rapport de [contraste](#contraste) supérieur ou égal à 3:1 par rapport au texte environnant ;",
        "Le lien dispose d’une indication visuelle au survol autre qu’un changement de couleur ;",
        "Le lien dispose d’une indication visuelle au focus autre qu’un changement de couleur.",
      ],
    },
    "10.10": {
      notes: [
        q(
          "10.10 n'échoue que si l'information est donnée UNIQUEMENT par la forme, la taille ou la position. Une référence qui NOMME sa cible (« le bouton Outils d'accessibilité », « voir la rubrique Contact ») est précisément le moyen alternatif : elle est conforme, même quand le nom employé est périmé (un bouton renommé depuis). Un nom périmé relève de l'exactitude du contenu : une recommandation, pas une NC 10.10.",
          "10.10 fails only when the information is given ONLY by shape, size or position. A reference that NAMES its target (« the Accessibility tools button », « see the Contact section ») is precisely the alternative means: it passes, even when the name it uses is stale (a button since relabelled). A stale name is a matter of content accuracy: a recommendation, not a 10.10 NC.",
        ),
        q(
          "Une NC 10.10 se cite sur une consigne qui ne renvoie qu'à une forme, une taille ou une position (« cliquez sur le bouton de droite », « l'onglet actif est celui en avant-plan ») sans aucun autre moyen de retrouver l'information.",
          "A 10.10 NC is cited on an instruction that points only at a shape, a size or a position (« click the button on the right », « the active tab is the one in front ») with no other way to recover the information.",
        ),
      ],
      grounds: [
        "vérifier que le moyen alternatif de récupérer cette information est pertinent, c’est-à-dire qu’il permet de transmettre l’information dans tous les contextes de consultation et pour tous les utilisateurs.",
        "l’information ne doit pas être donnée uniquement [par la forme, taille ou position]",
      ],
    },
    "10.11": {
      notes: [
        q(
          "Une NC exige qu'à 320 px une INFORMATION ou une FONCTIONNALITÉ ne soit plus disponible sans défilement horizontal : un texte coupé, un contrôle rogné ou hors d'atteinte. Le petit débordement d'une image décorative, ou d'une boîte seule (fond, bordure) alors que tout son texte et ses contrôles restent disponibles, est une recommandation. Images, graphiques, vidéos, tableaux de données et interfaces à ascenseur horizontal sont des exceptions du critère.",
          "An NC requires that at 320 px some INFORMATION or FUNCTION is no longer available without horizontal scrolling: text cut off, a control clipped or out of reach. A small overflow of a decorative image, or of a box alone (a background, a border) while all its text and controls stay available, is a recommendation. Images, graphics, videos, data tables and interfaces that need a horizontal scrollbar are the criterion's own exceptions.",
        ),
        q(
          "Convention de ce rapport (pas une règle du référentiel) : un composant partagé (en-tête, pied de page, navigation rendus sur chaque page) fait UN constat, ancré sur le composant ou sur la première page où il est observé — pas un par page. Nommez les autres pages dans le message.",
          "A convention of this report (not a rule of the standard): a shared component (a header, footer or navigation rendered on every page) is ONE finding, anchored on the component or on the first page it is observed on — not one per page. Name the other pages in the message.",
        ),
      ],
      grounds: [
        "l’ensemble des informations et des fonctionnalités sont-elles disponibles sans aucun défilement horizontal (hors cas particuliers) ?",
        "sans perte d’information ou de fonctionnalité",
        "- Les images, les graphiques ou les vidéos ;",
      ],
    },
    "11.9": {
      notes: [
        q(
          "Seuls les boutons que le FORMULAIRE actionne sont jugés ici : ceux qui l'envoient ou le réinitialisent, placés dedans ou rattachés par l'attribut `form`. Une commande pilotée par un script (menu, carrousel, `type=\"button\"`) relève de 7.1, même dans un formulaire ; chaque bouton de la moisson dit ce qui l'actionne. Le nom d'un `<input type=\"image\">` ABSENT est une NC 1.1.3, pas 11.9.",
          'Only the buttons the FORM acts on are judged here: those that submit or reset it, placed inside it or tied to it by the `form` attribute. A control a script drives (a menu, a carousel, `type="button"`) belongs to 7.1, even inside a form; each harvested button says what activates it. The MISSING name of an `<input type="image">` is a 1.1.3 NC, not an 11.9 one.',
        ),
      ],
      grounds: [
        "et fait partie d’un formulaire. Dans ce cas, le bouton image doit être évalué avec la thématique « Formulaires » ;",
        "Retrouver dans le document les boutons présents au sein d’un formulaire ;",
        "S’il est présent, le contenu de l’attribut `alt` d’une balise `<input>` de type `image` est pertinent ;",
      ],
    },
    "11.10": {
      notes: [
        q(
          'Deux moments, jugés à part. AVANT la validation : 11.10.1 et 11.10.2 (caractère obligatoire), 11.10.5 (type ou format). APRÈS, sur une erreur PROVOQUÉE : champ vide (11.10.3, 11.10.4), format refusé (11.10.6, 11.10.7). Pour 11.10.3 et 11.10.6, un message visible qui nomme le champ suffit, même lié à rien. Avec `aria-invalid="true"`, 11.10.4 et 11.10.7 exigent en plus le texte dans l\'étiquette ou dans un passage lié ; sans cet attribut, ils sont sans objet. Une bordure rouge sans texte ne valide rien. Service en panne, requête retenue, scénario non joué : ni NC, ni C, `manual`.',
          'Two moments, judged apart. BEFORE the validation: 11.10.1 and 11.10.2 (mandatory), 11.10.5 (type or format). AFTER it, on an error that was PROVOKED: field left empty (11.10.3, 11.10.4), format refused (11.10.6, 11.10.7). For 11.10.3 and 11.10.6 a visible message that names the field is enough, tied to it or not. With `aria-invalid="true"`, 11.10.4 and 11.10.7 also ask for the text in the label or in a linked passage; without that attribute they have no subject. A red border with no text passes nothing. A service that fails, a request held back, a scenario nobody ran: neither NC nor C, `manual`.',
        ),
      ],
      grounds: [
        "Le message d’erreur indiquant l’absence de saisie d’un champ obligatoire est visible et permet d’identifier nommément le champ concerné ;",
        'Les champs obligatoires ayant l’attribut `aria-invalid="true"` vérifient-ils une de ces conditions ?',
        "préalablement à la validation du formulaire",
      ],
    },
    "11.11": {
      notes: [
        q(
          "Jugez l'AIDE que donne chaque erreur, pas son association (11.10) : le type ou le format attendu (11.11.1), un exemple de valeur (11.11.2). « Si nécessaire » : un champ vide sans format attendu n'appelle ni l'un ni l'autre, et un format n'appelle un exemple que s'il ne se comprend pas sans. Dites alors pourquoi dans `testsNotApplicable`. « Champ invalide » seul, sur un format imposé, ne suffit pas. Le message natif du navigateur compte.",
          'Judge the HELP each error gives, not what ties it to the field (11.10): the type or format expected (11.11.1), an example of value (11.11.2). "Where needed": an empty field with no expected format calls for neither, and a format calls for an example only when it is not clear without one. Say why in `testsNotApplicable` then. "Invalid field" alone, on a format that is imposed, is not enough. The browser\'s own message counts.',
        ),
      ],
      grounds: [
        "Pour chaque erreur de saisie, les types et les formats de données sont-ils suggérés, si nécessaire ?",
        "Pour chaque erreur de saisie, des exemples de valeurs attendues sont-ils suggérés, si nécessaire ?",
        "Certains types de contrôles en HTML5 proposent des messages d’aide à la saisie automatique",
      ],
    },
    "12.3": {
      notes: [
        q(
          'Des entrées de remplissage dans un plan du site (un intitulé qui ne nomme aucune page, un `href="#"`) valent AU PLUS une NC mineure sur 12.3.3 — un lien qui ne conduit pas à la page indiquée par son intitulé —, citée une fois sur ces entrées, ou une recommandation. Et seulement APRÈS avoir vérifié où mènent les liens : un lien en erreur relève de 12.3.2, et un plan qui omet des pages reste conforme à 12.3.1 si elles sont atteignables autrement.',
          'Placeholder entries in a site map (a label that names no page, an `href="#"`) are AT MOST one minor (`mineur`) NC on 12.3.3 — a link that does not lead to the page its label indicates —, cited once on those entries, or a recommendation. And only AFTER checking where the links lead: a link in error belongs to 12.3.2, and a site map that omits pages still passes 12.3.1 if they can be reached otherwise.',
        ),
        q(
          "Ce sont les mêmes liens que ceux que 6.1 juge « ambigus pour tout le monde » : ne les facturez pas une seconde fois avec une autre gravité.",
          "These are the very links 6.1 rules « ambigu pour tout le monde »: do not charge them a second time with another severity.",
        ),
      ],
      grounds: [
        "Les liens du [plan du site](#page-plan-du-site) renvoient-ils bien vers les pages indiquées par l’intitulé ?",
        "vérifier qu’ils sont à jour (ni obsolètes ni en erreur) et conduisent à la page indiquée par leur intitulé",
        "Il n'est pas obligatoire que toutes les pages soient présentes dans le plan du site si elles peuvent être atteintes, par exemple, à partir de la page d'accueil d'une rubrique ou d'un catalogue.",
      ],
    },
    "12.6": {
      notes: [
        q(
          "UNE SEULE des cinq conditions suffit pour chaque zone (repère, titre, bouton qui masque, lien d'évitement, lien d'accès rapide). Un repère absent n'est donc pas une NC à lui seul : la NC demande de montrer la zone ET l'absence des quatre autres mécanismes.",
          "ANY ONE of the five conditions is enough for each zone (landmark, heading, button that hides it, skip link, quick access link). A missing landmark is therefore not an NC on its own: the NC has to show the zone AND the absence of the four other mechanisms.",
        ),
        q(
          'Un repère redondant (deux `role="search"` pour la même recherche, un `role="main"` autour de `<main>`) ou plusieurs `<nav>` ne sont pas une NC : chaque zone a son repère. C\'est au plus une recommandation. Jugez chaque zone sur sa propre preuve : une navigation sans nom ne prouve rien sur une zone de recherche.',
          'A redundant landmark (two `role="search"` for the same search, a `role="main"` around `<main>`) or several `<nav>` is not an NC: each zone has its landmark. It is a recommendation at most. Judge each zone on its own evidence: an unnamed navigation proves nothing about a search zone.',
        ),
      ],
      grounds: ["respectent-elles au moins une de ces conditions ?", "correspondant à sa nature"],
    },
    "12.11": {
      notes: [
        q(
          "`tabindex=\"0\"` dans le code ne prouve rien : un composant en `display: none` ou `visibility: hidden` n'est atteint par aucune touche. Une conformité cite un état où le contenu additionnel a été ouvert et montre que ses composants s'atteignent au clavier. Un contenu révélé au survol seulement, qui contient un champ ou un lien et qu'aucun autre chemin ne donne au clavier, est une NC. Sans aucun contenu additionnel sur la page, la réponse est NA, pas C. Ne déclarez pas conforme un élément que vous avez jugé non conforme en 7.3.",
          '`tabindex="0"` in the source proves nothing: no key reaches a component in `display: none` or `visibility: hidden`. A conformity cites a state where the additional content was opened, and shows that its components can be reached with the keyboard. Content revealed on hover only, holding a field or a link that no other path gives to the keyboard, is an NC. With no additional content on the page at all, the answer is NA, not C. Do not clear an element you ruled non-conforming under 7.3.',
        ),
      ],
      grounds: [
        "vérifier que ces composants d’interface sont atteignables au clavier",
        "Retrouver dans le document l’ensemble des contenus additionnels apparaissant au survol, à la prise de focus ou à l’activation d’un composant d’interface",
      ],
    },
  },
};

/** The ruling notes for one pack criterion, or undefined when it has none. */
export function packRuling(standard: string, criterionId: string): PackRuling | undefined {
  return PACK_RULINGS[standard]?.[criterionId];
}

/** The notes in one language, in order. */
export function packRulingNotes(standard: string, criterionId: string, lang: Lang): string[] {
  return packRuling(standard, criterionId)?.notes.map((n) => n[lang]) ?? [];
}

// THE SEVERITY RUBRIC — the same three words in every surface that asks for a severity.
//
// `severity` used to be optional and undefined: the contract offered the enum and nothing
// else, so the same defect (a duplicate id on a heading and its parent) came back majeur in one
// run and mineur in the others, and placeholder links came back bloquant. The rubric is this
// tool's, not the standard's — RGAA rules conformity, not severity — so it is stated as such.
export const SEVERITY_RUBRIC: Record<"bloquant" | "majeur" | "mineur", LocaleText> = {
  bloquant: q("aucun accès, aucun contournement", "no access, no workaround"),
  majeur: q("accès au prix d'un effort supplémentaire important", "access at the cost of a significant extra effort"),
  mineur: q("une gêne", "a nuisance"),
};

/** The rubric as one line, for a brief or a contract. */
export function severityRubricLine(lang: Lang): string {
  const r = SEVERITY_RUBRIC;
  return lang === "fr"
    ? `**GRAVITÉ** (\`severity\`, sur chaque constat NC) — \`bloquant\` : ${r.bloquant.fr} ; \`majeur\` : ${r.majeur.fr} ; \`mineur\` : ${r.mineur.fr}. Un défaut constaté au même endroit sous deux critères garde UNE gravité, la plus haute, pas une par critère. Une recommandation n'est jamais au-dessus de \`mineur\`.`
    : `**SEVERITY** (\`severity\`, on every NC finding) — \`bloquant\`: ${r.bloquant.en}; \`majeur\`: ${r.majeur.en}; \`mineur\`: ${r.mineur.en}. A defect observed at the same place under two criteria keeps ONE severity, the highest, not one per criterion. A recommendation is never above \`mineur\`.`;
}
