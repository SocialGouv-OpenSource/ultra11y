# Instantanés de page — auditer une vraie page, hors ligne

Une **capture** (`render`) est un *composant* rendu. Un **instantané** est une *page* rendue :
le document entier tel que le navigateur l’a construit, plus les signaux que seul un navigateur
possède (styles calculés, boîtes, arbre d’accessibilité, une capture d’écran), stockés sur disque
pour que le moteur statique puisse le ré-auditer plus tard **sans navigateur**.

Cette différence n’est pas cosmétique. C’est ce qui rend toute une classe de critères décidable.

```
.ultra11y/pages/<page-id>/
  meta.json     page identity: id, name, url, requested?, route?, auth?, viewport?, sources?; and
                `modals?`, which open <dialog>s are modal (what lies behind one is inert)
  dom.html      documentElement.outerHTML, prefixed with the usual capture comment
  styles.json   computed-style digest, joined to the DOM by document-order index
  boxes.json    bounding boxes, same join key
  css.json      the page's own stylesheets (rules + declarations), NOT element-indexed
  axtree.json   the accessibility tree Chromium computed (`scan`, `journey run`); no rule reads it
  sr.json       what a screen reader would announce, in reading order, derived from axtree.json:
                role, accessible name, value, description, states — a simulation from the tree,
                never a real reader; evidence for RGAA 7.1, 7.3, 7.5 and the form criteria
  media.json    the media of the page (video, audio, players, animated content) with their
                tracks as the browser loaded them and the captions, transcripts or descriptions
                found beside them; and, on a scanned page, the flash measure of a 1.5 s viewport
                recording (RGAA 13.7: `none`, `below-threshold`, `over-threshold`, or
                `undersampled` — which measured nothing)
  probes.json   what the LIVE probes measured here — and `probed`, which ones actually ran;
                on a journey step, `contexts` too: what each action changed around the user,
                the messages it made appear (`messages`) and what the form around it
                said of each field (`form`)
  axe.json      the axe pass that ran beside them (`ran: true` is what makes its silence usable);
                `contrast` lists what `color-contrast` failed or could not decide, and why
  scripts.json  what the page's SCRIPTS did during a short capture window: listeners (flagged
                when nothing makes the element keyboard-reachable), inline handlers, ARIA
                mutations, live regions and what they came to say (`said`), timers, moving content,
                scripts and stylesheets loaded.
                From `v: 2`, the listeners for what a field receives too (`change`, `input`…)
  screen.png    viewport screenshot (pixel tier)
  screen-320.png the page at 320px wide, as the reflow probe measured it
  screen-spacing.png  the page under the raised text spacing, only when that took something away
  screen-zoom.png     the page at 200 %, only when enlarging it took something away
  manifest.json the files this collection wrote, each with its SHA-256, and the page, state,
                viewport and date they belong to; `evidence` identifies the whole collection
```

`<page-id>` vient du chemin de l’adresse (`/nous-contacter` → `nous-contacter`), ou de l’échantillon
déclaré, ou de l’option `as`, qui l’emportent. Deux pages différentes ne partagent jamais un
répertoire sans que ce soit dit : `/liste?page=1` garde `liste`, et `/liste?page=2` reçoit `liste-` suivi de huit
caractères tirés de son adresse, annoncés sur stderr et identiques à chaque scan, même lancé séparément.
Rescanner une page remplace son instantané. Ce qui ne fait pas une autre page : la barre oblique
finale, http ou https, `www.`, une ancre, et le port d’un serveur local (le remplacement est alors
signalé). `requested` est l’adresse demandée, quand la page en a écrit une autre par-dessus en se chargeant.

`probes.json` et `axe.json` sont la moitié « mesure », et ce sont eux qui permettent à une page de
CONCLURE plutôt que de simplement signaler. `renderedProvesOn` lit `pageCoverage.scs` / `.axe`,
tous deux dérivés d’eux, si bien qu’une page sans `probes.json` peut lever une non-conformité de
rendu mais ne peut jamais obtenir une conformité de rendu — 1.4.4, 1.4.10 et 1.4.12 n’ont aucune
règle hors ligne, et le juge canonique de 1.4.3 est axe. `probed` n’est écrit que pour une sonde
qui a réellement tourné : une sonde qui a levé une exception, un viewport qui n’a pas voulu se
redimensionner, une surcharge qui n’a pas voulu s’appliquer — aucune d’elles n’y figure, parce
que leur silence n’est pas une mesure.

`scripts.json` est la moitié « comportement » (#190). Les critères de script — RGAA 7.1, 7.3,
7.5, 13.1, 13.8 ; WCAG 2.1.1, 2.2.1, 2.2.2, 4.1.2, 4.1.3 — se jugent sur ce que la page FAIT, ce
que le balisage ne montre pas : un `<div>` avec un écouteur de clic a un balisage identique à un
`<div>`. Une fois le DOM sérialisé, le producteur laisse la page tranquille pendant ~2 s (tout ce
qui change alors a changé de lui-même : un carrousel, un bandeau défilant), puis lance ses sondes
(un `aria-expanded` qu’un bouton bascule apparaît à ce moment-là). Les écouteurs sont lus via CDP
(`DOMDebugger.getEventListeners`) quand le producteur dispose d’une session — `scan` et
`ultra11y/playwright` sous Chromium — et à partir du DOM seul sinon (`ultra11y/cypress` :
gestionnaires `on*` en ligne et propriétés `on*`). Le fichier indique lequel dans `collected`
(`cdp` | `dom` | `none`), chaque liste est plafonnée (`caps`, `truncated`), et les éléments sont
indexés avec le même ordinal d’ordre du document que `styles.json`. Les briefs d’arbitrage de ces
critères le citent comme preuve, élément par élément, après une ligne de couverture qui dit
comment il a été collecté — ainsi une page dont le comportement n’a pas pu être lu n’est jamais
confondue avec une page où il n’y a rien à trouver. `ultra11y/playwright` et `ultra11y/cypress`
acceptent `behaviour: false` pour le sauter, ou `{ windowMs }` pour changer la fenêtre.

`audit` ingère `.ultra11y/pages` automatiquement, exactement comme il ingère
`.ultra11y/captures` (`--no-captures` désactive les deux). Rien de nouveau à lancer :

```
node scripts/ultra11y.mjs audit "src/**/*.tsx" --jsx     # snapshots folded in automatically
```

## La collecte est-elle complète ?

Qu’un fichier existe ne prouve pas que la collecte a réussi. `audit`, `scan --merge` et
`journey run --merge` relisent donc ce qui est sur le disque, sans modèle ni navigateur, et
inscrivent un diagnostic dans l’audit (`scope.collection`). Il porte une entrée par page et par
état attendus : chaque instantané, chaque page de l’échantillon déclaré, chaque étape des parcours
(`.ultra11y/journeys/`), y compris celles qui n’ont jamais été capturées.

| Statut | Sens |
|---|---|
| `complete` | tout ce qu’une capture doit contenir est là et lisible |
| `partial` | une partie manque, est tronquée, périmée, ou n’a pas été mesurée |
| `missing` | la page ou l’état était attendu et n’a pas été capturé |
| `error` | la capture existe mais on ne peut pas s’y fier (illisible, ou d’une autre page) |

Chaque motif nomme la preuve concernée : fichier supprimé, capture d’écran d’un autre état, DOM
coupé, sonde arrêtée par son budget, état jamais atteint, page encore en chargement, fichier laissé
par une collecte précédente. Un instantané sans `manifest.json` (ancien format, collecte
interrompue) est `partial` : refaites la capture. Réécrire un instantané efface d’abord les fichiers
du précédent. Un instantané refait pendant qu’on le lit est relu jusqu’à ce que tous ses fichiers viennent
de la même collecte ; s’il change à chaque lecture, il est signalé et n’est pas audité.

Le repli (`verify --apply`) et `check --in` revérifient les captures sur le disque et affichent ce
diagnostic ; `--json` le donne sous `collection`. Le rapport le résume en tête, et son annexe J liste,
pour chaque page et état, les critères dont les preuves requises n’ont pas été collectées.

Une preuve collectée n’est pas un test exécuté. Le rapport compte à part les tests réellement
exécutés, partiels, non exécutés et en erreur ; l’annexe L et la fiche de chaque page les listent
état par état, avec la preuve manquante et le motif (format : `references/orchestrators.md`).

Le diagnostic qualifie les preuves, jamais les critères : une collecte complète ne vaut pas
conformité, une preuve manquante ne rend rien non applicable, et une non-conformité démontrée reste.
C’est en revanche lui que le repli, la contre-vérification et `check` consultent pour refuser un `C`
ou un `NA` sans preuves, celui du moteur compris (`references/judgment.md`, « Ce qu’un `C` ou un `NA` doit prouver »).
Il ne porte que sur le périmètre déclaré, pas sur tous les états possibles de la page.

## Pourquoi un instantané décide plus qu’une capture

Une capture de composant est un **fragment** : pas de `<html>`, pas de `<head>`. Les règles
`scope: "page"` du moteur sont délibérément sautées sur les fragments (`isFullDocument`), parce
qu’un `<button>` n’a pas à déclarer une langue de page. Un instantané **est** un document complet,
donc ces règles tournent :

| Règle | WCAG | RGAA |
|---|---|---|
| `html-lang-missing` | 3.1.1 | **8.3** |
| `title-missing-empty` | 2.4.2 | **8.5 / 8.6** |
| `missing-main-landmark` | 1.3.1 | 9.2 / 12.6 |

Aucune d’elles ne peut être jugée à partir du rendu d’un composant, et plusieurs ne peuvent pas
non plus l’être à partir de la source dès qu’un framework injecte la coquille du document. C’est
dans l’instantané qu’elles deviennent réelles.

> Ne « corrigez » **pas** cela en enveloppant les captures de composants dans un document
> complet. Un composant rendu seul n’a ni `<html lang>` ni `<title>`, donc chaque capture de
> composant signalerait deux non-conformités bloquantes qui ne décrivent rien qu’un utilisateur
> puisse vivre. Les captures de composants restent des fragments, à dessein.

## Identité de la page

`dom.html` porte le commentaire de provenance ordinaire, avec deux champs supplémentaires :

```html
<!-- ultra11y:capture v="1" source="app/page.tsx" page="accueil" url="https://example.com/" -->
```

Chaque constat levé dessus est estampillé avec `page` (l’id stable) **et** `origin.sourceFile`
(la source qui l’a rendu). C’est sur cette paire que se fait la jointure de la grille des
critères par page, et c’est ce qui permet à un constat trouvé *au moment du rendu* d’être
rapporté *contre le code qui l’a causé*.

Les ids sont dérivés du chemin de l’URL (accents retirés, en minuscules) : `/nous-contacter` →
`nous-contacter`, `/` → `accueil`. Un producteur peut passer un id explicite à la place. Un id
doit correspondre à `[a-z0-9][a-z0-9-]*` — il devient un nom de répertoire, on ne peut donc pas
le laisser remonter l’arborescence.

## La clé de jointure, et pourquoi elle est vérifiée

`styles.json`, `boxes.json`, `axtree.json`, `sr.json` et `media.json` indexent les éléments par
**ordinal d’ordre du document** (document-order), pas par sélecteur CSS — un sélecteur devrait
survivre à la sérialisation et à la ré-analyse, un ordinal non. Chaque entrée répète son `tag`, et
la jointure (`alignedStyles`) vérifie chacune d’elles contre le DOM ré-analysé.

**À la moindre discordance, le condensé entier est refusé**, pas seulement l’entrée fautive. Un
index décalé en silence attribuerait la couleur d’un élément à un autre et fabriquerait une
non-conformité à partir de rien — exactement le mode d’échec que cet outil existe pour empêcher.
Un condensé refusé laisse simplement les critères de rendu à `manual`, ce qui est l’issue
honnête.

Le collecteur est borné (`COLLECT_MAX_ELEMENTS`) ; quand il tronque, `truncated: true` est
enregistré pour que la fin se lise comme *non mesurée*, jamais comme *propre*.

## Le niveau rendu — des critères auxquels seul un navigateur peut répondre, décidés hors ligne

Un instantané porte ce que sait un navigateur et que la source ignore. Six règles le lisent, et
elles tournent dans l’`audit` ordinaire — **sans navigateur, sans serveur lancé**, à partir d’un
artefact commité. C’est tout l’intérêt : la CI les décide sans démarrer l’application.

| Règle | WCAG | RGAA | Lit |
|---|---|---|---|
| `rendered-contrast` | 1.4.3 | **3.2 / 10.5** | la `color` calculée face à l’arrière-plan de l’ancêtre opaque le plus proche |
| `rendered-contrast-pixel` | 1.4.3 | **3.2 / 10.5** | la capture d’écran, là où le CSSOM ne peut pas répondre |
| `rendered-link-colour-only` | 1.4.1 | **10.6** | les styles calculés d’un lien à l’intérieur d’un texte courant |
| `rendered-nontext-contrast` | 1.4.11 | **3.3** | le remplissage calculé d’un contrôle et ses quatre bordures |
| `rendered-focus-not-visible` | 2.4.7 | **10.7** | les règles `:focus` de la feuille de style |
| `rendered-orientation-lock` | 1.3.4 | **13.9** | les règles `@media (orientation:…)` |

**`rendered-contrast` l’emporte sur la règle des littéraux en ligne** à côté de laquelle elle
se trouve : `contrast-literal` ne peut juger que les couleurs écrites en ligne dans le balisage,
elle ne dit donc rien d’une vraie feuille de style. La valeur calculée est la valeur que voit
l’utilisateur, et les seuils du texte de grande taille n’exigent aucune devinette sur les unités
parce que le navigateur a déjà tout résolu en px.

**`rendered-contrast-pixel` existe pour un seul cas** : du texte sur un dégradé, une image de
fond ou un empilement translucide. Là, `background-color` vaut `rgba(0,0,0,0)` et aucune analyse
de style ne retrouvera le vrai arrière-plan — un angle mort documenté de toute vérification
fondée sur le CSSOM, axe-core compris. La capture d’écran est le seul endroit où la réponse
existe. Elle est délibérément étroite : elle ne tourne **que** là où `rendered-contrast` s’est
abstenue, si bien qu’un défaut n’est jamais compté deux fois, et elle ne signale que lorsque la
zone mesurée a une couleur dominante unique. Le contraste face à une photographie n’est pas un
nombre unique, et prétendre le contraire serait un constat fabriqué.

**`rendered-link-colour-only` rend RGAA 10.6 décidable tout court** — il n’avait aucune règle
auparavant. Un lien coloré avec `text-decoration: none` dans un paragraphe est invisible pour
l’analyse de source (la règle vit dans une feuille de style) et pour axe-core. Elle est limitée
aux liens *avec du texte* *à l’intérieur d’un bloc de texte*, là où le critère s’applique ; un
lien de navigation, seul sur sa ligne ou stylé en bouton est hors périmètre par construction. Un
soulignement (même dessiné par une image de fond), une bordure, un arrière-plan, une icône ou une
graisse nettement plus forte suffisent tous à le lever. À partir de 3:1 avec le texte environnant,
elle ne signale le lien que si la feuille de style montre qu’au survol ou au focus rien d’autre
que la couleur ne change (test 10.6.1) ; sinon le lien est montré au juge avec ces faits.

**`rendered-nontext-contrast` donne à RGAA 3.3 sa première règle.** Un contrôle est
distinguable quand son remplissage contraste avec son environnement, **ou** quand une bordure
dessinée contraste avec l’un ou l’autre de ses côtés — trois façons indépendantes de passer,
délibérément généreuses. Ce qui reste est l’échec sans ambiguïté : un champ sans bordure de la
même couleur que la page. Elle s’abstient purement et simplement quand un `box-shadow` ou un
`outline` visible pourrait dessiner la limite à la place.

**Deux critères sont des propriétés de la FEUILLE DE STYLE, pas du style calculé d’un
élément**, et `css.json` est le seul endroit où ils existent. `rendered-focus-not-visible`
attrape la réinitialisation classique `*:focus { outline: none }` — signalée **seulement**
quand aucune règle `:focus` nulle part dans le document ne rétablit d’indicateur, si bien qu’une
réinitialisation ciblée qu’une règle sœur remplace n’est jamais signalée.
`rendered-orientation-lock` attrape une media query qui fait pivoter tout le document d’un quart
de tour ; un élément décoratif tourné en paysage est légitime et n’est pas signalé.

Les deux **s’abstiennent quand `unreadable > 0`** — une feuille de style d’une autre origine que
le navigateur ne nous laisserait pas lire. Le silence y signifie *« je n’ai pas pu regarder »*,
pas *« il n’y a rien »*, et la différence est tout l’enjeu.

RGAA 10.7 était déjà atteignable via la sonde en direct de `scan` (`dyn-focus-visible`), qui
nécessite un navigateur et une application lancée. La voie du CSSOM le décide **hors ligne**.

### Ce que l’état capturé expose, et ce qu’il n’expose pas

Le DOM contient aussi ce que l’état ne montre pas : la copie mobile d’un formulaire, une fenêtre
encore fermée, une diapositive hors du cadre. Pour chaque élément, `audit` distingue donc trois
propriétés indépendantes, lues dans les styles et les boîtes de CETTE capture (les media queries y
sont déjà appliquées) : **visible**, **exposé aux technologies d’assistance**, **atteignable avec
Tab**. Chacune vaut oui, non ou inconnu, et seul un « non » écarte quelque chose.

- Chaque règle retient la propriété dont son test a besoin : le contraste regarde ce qui est
  visible, l’étiquette d’un champ ce qui est exposé. Rien n’est filtré globalement : un texte masqué
  référencé par `aria-labelledby` nomme toujours son champ, et un élément atteignable au clavier sous
  `aria-hidden` reste signalé.
- Un défaut trouvé sur un contenu que l’état n’expose pas n’est pas un constat de cet état. Il
  n’est pas perdu : sa règle est notée dans `scope.pageCoverage.<page>.unexplored`, et le critère
  reste **à évaluer**, en nommant l’élément, tant qu’aucune capture de la même adresse ne l’a
  montré. Enregistrer la fenêtre ouverte (`journey run`) ou l’autre largeur d’écran suffit.
- Dans les briefs d’arbitrage, un élément non exposé porte la mention « in this state: not visible,
  not exposed to assistive technology… » et n’est jamais confondu avec sa copie visible.

Une capture sans `styles.json` ni `boxes.json` ne dit que ce que le balisage masque lui-même
(`hidden`, `aria-hidden`, style en ligne) ; le reste est inconnu. Deux limites : la capture ne dit
pas si une fenêtre ouverte est modale, ni si un `clip-path` ou un autre élément recouvre le contenu.

### L’information donnée par la couleur (3.1)

Le moteur ne prononce jamais 3.1 : qu’une couleur porte une information, et que la page ne la donne
pas autrement un peu plus loin (« 2 / 3 » au-dessus des pastilles), ne se lit dans aucun style calculé.
Le brief donne en revanche ce que la capture **mesure**, pour chaque élément auquel le balisage donne un
état (`aria-current`, `aria-selected`, `aria-pressed`, classe `is-active`, badge de succès ou d’erreur…) :

- l’élément est comparé à ses voisins dans un autre état (les autres pastilles, la même cellule des
  autres lignes), puis à lui-même dans une autre capture de la même adresse (`journey run`) ;
- la comparaison porte sur la taille, la position, la bordure, l’arrondi, la graisse, le dessin, les
  pseudo-éléments et le texte **visible**. « COLOUR ONLY » veut dire que seule la couleur change ; « something
  other than colour » nomme l’autre indice ; « NOT SETTLED » nomme ce que la capture ne permet pas de
  trancher (feuille de style illisible, image de fond différente) ;
- un état ARIA ou un texte masqué n’est **pas** un indice visuel et n’est jamais compté comme tel ; un
  rapport de contraste non plus, qui relève de 3.2 et 3.3.

Les petites marques répétées que rien n’annonce dans le balisage (pastilles rouges et vertes, légende d’un
graphique) sont relevées quand seule leur couleur les distingue. Le brief rappelle qu’une décoration sans
information n’est pas concernée. Une capture plus ancienne n’a pas enregistré l’arrondi : le brief le dit.

### L’étiquette de chaque champ, dans l’état qui le montre

`audit` associe un `<label>` à un champ comme le fait le navigateur : `for` désigne le **premier**
élément de la page qui porte l’id, et un `<label>` sans `for` n’étiquette que le premier champ qu’il
contient. L’étiquette d’une copie masquée ne vaut donc pas pour le champ visible, même si les deux
partagent un id, et un texte simplement voisin n’est jamais une étiquette.

- **11.1.1** : un `<label>` vide, ou masqué aux technologies d’assistance alors que le champ ne
  l’est pas, n’est pas une étiquette. Un `<label>` masqué à la vue seulement (`sr-only`), un texte
  masqué référencé par `aria-labelledby` et un `title` en sont une. Le constat dit quelle
  association échoue (11.1.2).
- **8.2.1** : un `for` qui n’est l’id d’aucun champ de la page est un code invalide, que l’état
  montre l’étiquette ou non (`label-for-invalid`).
- La pertinence de l’étiquette (**11.2**) et la présence d’un texte visible près du champ
  (**11.1.3**) restent à arbitrer.

Quand la capture contient `axtree.json`, le brief donne pour chaque champ le nom calculé par le
navigateur (`browser-name="…"`). S’il contredit le balisage, le brief porte la mention « MARKUP AND
TREE DISAGREE » et la règle du moteur ne conclut pas : c’est à vous d’ouvrir la page. Dans un composant
source (JSX, Vue, Svelte), tout `<label>` dont le `for` correspond à l’id, ou qui entoure le champ,
continue de compter : son texte et ses copies se décident à l’exécution.

### Le contraste est mesuré une fois

Textes (RGAA 3.2) et composants (RGAA 3.3) sont mesurés séparément, par une seule fonction, sur la
seule capture : aucun modèle n’intervient, et le même instantané donne toujours les mêmes mesures.
Chaque mesure porte l’élément et son état, les deux couleurs **après composition** des
transparences et des opacités, la taille et la graisse du texte, le rapport **non arrondi**, le
seuil auquel il est comparé, le cas particulier éventuel et la façon dont le fond a été établi. Le
constat, le brief d’arbitrage et le rapport lisent ce même enregistrement (`Finding.contrast`).

- **Insuffisant** : la non-conformité est prouvée (3.2, le seul des tests 1 à 4 qui vise la taille et
  la graisse mesurées ; 3.3, test 1) et aucun verdict d’agent ne l’efface. Si un cas particulier est possible sans que la capture permette de le dire
  (logo, texte décoratif, icône, mécanisme de contraste, cadre dessiné par un autre élément), le
  constat porte `exception` et reste une preuve candidate, à juger. Un mécanisme de contraste n’est
  reconnu qu’à son nom (contraste, lisibilité, affichage, thème, mode sombre, réglages
  d’accessibilité).
- **Hors du critère** : composant désactivé, bouton identifié par son texte, rendu du navigateur non
  modifié.
- **Non mesuré** : image ou dégradé de fond, élément ou pseudo-élément peint derrière, ombre floue,
  filtre, icône, aucun fond opaque… La cause est écrite, jamais une valeur estimée. Quand
  `screen.png` existe et que la zone n’a qu’une couleur dominante, elle sert de fond
  (`rendered-contrast-pixel`, preuve candidate). Sinon l’élément est listé dans
  `scope.contrast.states.<page>.unmeasured` et en annexe du rapport, sa règle est notée dans
  `scope.pageCoverage.<page>.unmeasured`, et le critère reste **à évaluer**.

Les styles calculés donnent aussi ce que le navigateur **ne peint pas** : le fond et la bordure d’un
bouton radio, d’une case à cocher ou d’un curseur restent sans effet tant que `appearance` ne vaut pas
`none`. Ils ne sont donc pas mesurés, et le contrôle est « non mesuré » (rendu du navigateur). Il en va
de même quand le cadre déclaré ne suffit pas mais que le navigateur dessine autre chose dans la boîte :
la flèche d’une liste déroulante, l’icône d’un champ de date, le bouton d’un champ de fichier, la
pastille d’un champ de couleur. Un champ de texte, une zone de texte et un bouton peignent ce qu’ils
déclarent : leur échec reste prouvé.

Un échec `color-contrast` d’axe-core sur un élément que le moteur mesure aussi en échec n’est compté
qu’une fois. S’ils ne concluent pas de la même façon, le constat d’axe-core est gardé et dit
pourquoi. Une mesure suffisante partout ne rend pas 3.2 ni 3.3 conformes : les textes en image, les
éléments graphiques et les états non capturés restent à juger.

### Ce qui rend ce niveau digne de confiance

Il peut dire « non conforme » parce qu’il peut aussi dire **« je ne sais pas »**. Chacun de ces
cas laisse le critère non décidé plutôt que de deviner :

- aucun ancêtre ne déclare d’arrière-plan opaque, ou l’arrière-plan est une image → pas de
  verdict CSSOM ;
- la zone de la capture d’écran est réellement variée → pas de verdict pixel ;
- une feuille de style était d’une autre origine et illisible → pas de verdict de feuille de
  style ;
- un `box-shadow` ou un `outline` pourrait être la limite → pas de verdict de limite ;
- l’élément se trouve au-delà du plafond du collecteur (`truncated: true`) → pas de signaux, pas
  de verdict ;
- le condensé de styles ne se vérifie pas contre le DOM → le condensé **entier** est refusé.

Et sans `doc.signals` — c’est le cas de tout fichier source ordinaire — les règles ne se
déclenchent pas du tout, si bien que l’ajout de ce niveau ne peut changer aucun verdict
préexistant.

### Quelle part du RGAA le moteur peut étayer

`tests/rgaa-coverage.test.ts` fixe un plancher de **50 sur 106** critères rattachés à une règle
du moteur, contre 43 avant ce niveau — les règles de rendu plus deux règles déclaratives du pack
(`optgroup` sans `label`, une valeur `dir` invalide). Une refonte qui détache silencieusement un
critère fait échouer la CI au lieu de rétrécir l’audit sans bruit. Les critères qu’aucune règle
n’atteint restent à zéro, *visiblement*, dans `references/rgaa-automation.md`.

## La grille par page

Le RGAA est une norme **par page** : un audit porte sur un échantillon déclaré et chaque critère
reçoit un statut *sur chaque page*. Le verdict du moteur vaut pour tout le périmètre. `pages`
fait le pont entre les deux.

```
node scripts/ultra11y.mjs pages --in audits/audit-latest.json --standard rgaa
node scripts/ultra11y.mjs pages --in audits/audit-latest.json --standard rgaa --json
node scripts/ultra11y.mjs pages --in audits/audit-latest.json --standard rgaa --json --out audits
#   → also writes audits/pages.json — the same projection, for a machine
```

`--json --out <dir>` écrit `<dir>/pages.json` à côté des fiches dont il est le miroir. La grille,
les dossiers et le HTML sont des documents pour une personne ; celui-ci est l’unique fichier
qu’un job ultérieur, un badge ou un tableau de bord peut lire sans rien re-dériver, et la sortie
standard seule ne peut pas les servir — en CI, l’appelant est une étape d’orchestrateur, et une
matrice critère × page ne tient pas dans une sortie d’étape. Sa forme est `{ pages: [{ id, name, url, basis, kind?, journey?, criteria: [{ id, status, decidedBy }],
automaticPassRatePct, conformanceRatePct, validated, applicable, decided, total, tests }], testRecord, unattributed, conformity, averageRate }`.
`validated ÷ applicable` sont les opérandes de `conformanceRatePct`, sous un pack uniquement ;
`decided/total` est une couverture (les non applicables y sont comptés), jamais un dénominateur de taux.
`conformity` dit si un taux peut être publié (voir `methodology.md`) ; tant que non,
`conformanceRatePct` est `null` sur chaque page et `averageRate.pct` aussi. `kind` est absent pour une page
de l’échantillon, `journey-state` pour un état enregistré par un parcours rejoué (`journey`
donne alors `{ name, step }`), `out-of-sample` pour une route capturée que l’échantillon déclaré
ne liste pas, `page-state` pour une autre capture d’une page déjà comptée (voir « Une page donnée
deux fois »). Ces entrées gardent leur fiche et leurs constats, qui comptent pour leur
critère, mais elles ne sont pas comptées comme pages auditées et n’entrent pas dans le taux moyen.
Un état de parcours est sa page dans un autre état : quand la page de même adresse est dans
l’échantillon (`parent`), ses non-conformités sont reportées sur la fiche et le taux de cette page
(listée avec ses `states`), chaque constat gardant le nom de l’état où il a été vu. Une adresse lue
connecté et déconnecté fait deux pages : un état va à celle de sa session (`auth`). Quand plusieurs
conviennent, ou aucune, il n’a pas de `parent` : il est dit « rattaché à aucune page », et ses
non-conformités comptent pour le critère sans être reportées sur une page. Déclarez `auth` sur les
entrées qui partagent une adresse.

### Une page donnée deux fois

Un fichier enregistré à côté de l’instantané de la même page, ou deux instantanés d’une même URL
écrits par deux producteurs, comptaient chaque défaut deux fois. `audit` n’en lit plus qu’un, et
nomme l’autre dans l’annexe technique, le rapport HTML, la sortie du terminal et le JSON
(`scope.duplicates.setAside` : `file`, `kept`, `by`, `why`).

- **L’identité est déclarée, jamais devinée** : l’adresse (`url` de `meta.json` ou du commentaire de
  capture, « saved from url » ou SingleFile dans un fichier enregistré, chemin du fichier que
  `scan` a ouvert), l’entrée de l’échantillon qui déclare le fichier sous le même `id`, la capture dont
  le fichier est une copie, ou un contenu identique.
- **Deux instantanés d’une même URL ne sont un même état que si leurs deux `id` nomment la page** :
  l’`id` par défaut de l’URL, ou celui que l’échantillon déclare à cette URL. Tout autre `id` peut
  désigner un état (`accueil-menu-ouvert`) : les deux sont lus. Un viewport d’une autre largeur ou
  d’une autre hauteur, une session, un consentement accepté ou une étape de parcours restent toujours
  des preuves distinctes. Une dimension qu’un seul des deux donne ne prouve rien : les deux sont lus.
- **Celui qui est lu** : la collecte la plus complète (DOM entier et chargé, puis statut, puis nombre
  d’éléments collectés), puis la plus récente, puis celle que l’échantillon déclare, puis le premier
  chemin. Un fichier enregistré ne porte aucune mesure : l’instantané passe avant lui, sauf si son DOM
  est tronqué, en chargement ou modifié depuis la collecte ; les deux sont alors lus. Seul l’instantané
  de la page elle-même remplace un fichier enregistré à son adresse : s’il n’y a là que celui d’un état,
  les deux sont lus.
- **Sans preuve, tout est lu et le rapport le dit** (`scope.duplicates.unproven`) : même adresse mais
  état non établi (`state`), même titre ou adresse canonique sans adresse déclarée (`address`), ou
  même page lue par deux exécutions fusionnées avec `--merge` (`merged` : relancez `audit`).

Pour qu’une page soit reconnue, donnez le même `id` et la même `url` à tous les producteurs. Les autres
captures d’une même URL comptent pour une seule page (`kind: "page-state"`, avec son `parent`) : leurs
non-conformités sont reportées sur la fiche de cette page, et un C ou un NA rendu sur cette page demande
aussi leurs preuves, au même titre qu’un verdict sur tout l’audit. `--dedup off` lit tout, et un audit limité
à un diff ne met rien de côté. Si un fichier local a changé depuis que `scan` l’a ouvert, recapturez-le :
c’est l’instantané qui est lu.

`averageRate` (sous un pack uniquement) est le **« taux moyen de conformité »** du RGAA — le
second chiffre que la méthode demande pour un échantillon, à côté du taux global : `{ pct, pages: [{ id, name, url,
pct, validated, applicable, open }], excluded, open, outside: { states, routes } }`. La moyenne
porte sur les seules pages de l’échantillon ; `outside` compte les états de parcours et les
routes hors échantillon laissés de côté, et le rapport le dit. Chaque page est notée avec la formule de
la page appliquée à cette seule page — conformes ÷ (conformes + non conformes), si bien que
l’`applicable` d’une page est l’ensemble de ses critères décidés, les non applicables exclus,
comme la méthode RGAA les compte — `pct` est la moyenne de ces ratios exacts arrondie une seule
fois, une page sans aucun critère décidé est listée dans `excluded` et laissée hors de la moyenne
(jamais comptée à 100 %), et `open` compte les critères encore à évaluer sur ces pages. **Chaque
`pct` est `null` tant qu’un auditeur nommé n’a pas validé toute la grille** ; les opérandes, eux,
restent. Sur un audit validé, la grille imprime la moyenne sous son tableau, suivie du taux de
chaque page tel que sa fiche l’imprime, et `report` l’imprime sous son taux principal, dans sa
synthèse et comme dernière colonne de « Critères par page ». Sur tout autre, ces mêmes
emplacements portent les critères par statut.

Jusqu’à #156, le taux de page était la formule globale appliquée à la page (validés ÷ validés +
NC + à évaluer). Sur les pages jugées depuis la source, un critère non conforme sur une autre
page y est « à évaluer », et les verdicts valables pour toute l’exécution atterrissent sur chaque
page, si bien qu’un critère ouvert pesait exactement comme une non-conformité et que chaque page
imprimait le taux global.

Une ligne par critère (ceux du pack sous `--standard`), une colonne par page :
`C` conforme · `NC` non conforme · `—` non applicable · `?` à évaluer. La même grille est
intégrée à `report` dès que des pages sont dans le périmètre.

Une colonne a pour en-tête l’**URL** de la page, pas son nom. Un nom n’est pas une adresse —
deux routes d’une même application s’appellent couramment toutes deux « Accueil », et un
`<title>` est écrit pour un onglet de navigateur plutôt que pour une colonne. Quand toutes les
pages du périmètre partagent une origine (ce que produit l’exploration (crawl) d’un seul site),
l’en-tête est le **chemin** et l’origine est indiquée une seule fois au-dessus du tableau, parce
que neuf colonnes de `https://example.fr/mentions-legales.html` forment un tableau que personne
ne lit ; une exécution aux origines mêlées garde les URL complètes, puisque là l’origine *fait*
partie de l’identité. Elle se reconstruit à partir d’un `audit.json` commité **seul** — sans
instantané sur disque, sans navigateur — parce que `scope.pages` enregistre les pages et que
chaque constat porte sa `page`.

Le statut par page n’est pas calculé une seconde fois : une *vue* par page de l’audit est
fournie à la même projection que celle qu’utilise le rapport (`derivePackResults`). La grille et
le rapport concordent donc par construction — les critères hors périmètre, les
critères frères écartés du périmètre, les surcharges du pack et le traitement des
recommandations viennent tous d’une seule implémentation, pas d’une seconde qui dériverait.

## Le RAPPORT par page (`pages --format report`)

La grille répond à *« quels critères échouent, à travers les pages ? »* — la bonne forme pour un
diff, la mauvaise pour le responsable d’une page : avec 106 critères RGAA sur N pages, personne
ne lit une colonne. Le rapport répond à *« quel est l’état de CETTE page ? »*.

```
node scripts/ultra11y.mjs pages --in audits/audit-latest.json --standard rgaa --format report --out audits
#   → audits/pages-<date>.md — the index, then one section per page

node scripts/ultra11y.mjs pages --in audits/audit-latest.json --standard rgaa --format report --split page --out audits/pages
#   → audits/pages/index.md + audits/pages/page-<id>.md      (recommended past 3–4 pages)
```

La fiche de chaque page porte, dans l’ordre : son identité (nom, URL, badge d’authentification,
base instantané/source), **sa capture d’écran**, son décompte C/NC/NA/à évaluer (et son taux, sur un audit validé),
**chaque critère du référentiel actif** avec son statut sur cette page, puis chaque
non-conformité sous la forme du **bloc de conformité de l’auditeur** ordinaire.

Deux choses qu’elle ne fait délibérément PAS :

- **Elle ne redécide rien.** Chaque statut vient de `derivePages` et, sous un pack, de
  `derivePackResults(pageView(…))` — la même projection que la grille et le rapport utilisent
  déjà. Une seconde implémentation dériverait, et le premier symptôme d’une dérive dans un
  rapport d’accessibilité est un critère déclaré conforme en silence.
- **Elle n’invente aucun format.** Les non-conformités sont rendues par `renderAuditorUnit`, si
  bien qu’une fiche de page, le rapport de conformité, le PRD et l’issue GitHub sont le même
  bloc — et les lignes d’occurrence restent analysables par `verify`.

La capture d’écran est **copiée à côté du rapport** quand vous passez `--out` : le
`.ultra11y/pages/<id>/screen.png` de chaque page atterrit dans
`<out>/assets/<id>.<empreinte>.png` et y est lié de façon relative. Le nom contient l’empreinte de
l’image : un audit suivant publié dans le même répertoire ajoute ses captures sans toucher à celles
des rapports précédents, et une image identique n’est écrite qu’une fois. Les recadrages annotés et
les rendus de composants suivent la même règle.

Cette copie rend le répertoire de sortie autonome — la CI téléverse
`audits/` seul comme artefact, et une référence `../../.ultra11y/…` serait une image cassée dans
chaque fiche qu’ouvre le relecteur. Sans `--out` (flux vers la sortie standard), le chemin reste
relatif, puisqu’il n’y a aucun répertoire à garder intact. Une page sans capture d’écran le dit,
plutôt que de ne rien montrer.

Les fiches sont nommées `page-<id>.md` : une page dont l’id est `index` — l’id ordinaire pour une
cible `index.html` — serait sinon écrite par-dessus l’index lui-même.

`check` reconnaît ces fichiers (ils portent un marqueur `ultra11y:pages-report`) et lance les
contrôles qui ont un sens ici — avant tout **aucun critère inventé** — au lieu d’exiger la
structure §1–5 d’un document de conformité. Avec `--in <audit.json>`, chaque fiche est comparée aux
statuts et aux occurrences de sa propre page.

### Quatre règles d’honnêteté

**0. Une page n’est enregistrée que si le navigateur y est resté, et qu’elle a répondu.** L’`id`
et le `name` déclarés d’une page de l’échantillon sont l’identité dont parle le rapport, et ils
sont appliqués à ce qui se trouvait à l’écran. Une route qui redirige — une session expirée
renvoyée vers la connexion, une étape d’assistant que l’état de l’application n’ouvre pas —
serait donc classée sous le nom de la page demandée tout en montrant autre chose : une fiche, une
capture d’écran et un taux qui décrivent un autre écran, sans que rien dans le document ne semble
anormal.

`scan --sample` refuse de deux façons :

- **Elle a bougé.** L’adresse est comparée comme l’application route : le **chemin** toujours ;
  le **fragment** et la **requête** quand la demande en portait un, parce qu’une application à
  routeur par hash y place la route et que `#/admin` → `#/login` est exactement le renvoi pour
  lequel cette règle existe ; l’**hôte**, puisqu’un atterrissage au même chemin sur un fournisseur
  d’identité est la même mauvaise attribution (un schéma, un port ou un `www.` peuvent différer
  librement — c’est de la canonicalisation). La comparaison utilise l’URL capturée juste après que
  la navigation s’est stabilisée, avant qu’une sonde puisse cliquer sur quelque chose qui route.
  Une redirection qui ne fait que **canonicaliser** l’adresse — ajouter ou retirer la barre
  oblique finale (`/documents` → 301 → `/documents/`, ce que fait tout serveur statique pour un
  répertoire), changer le schéma, le port ou le `www.` — n’est pas un déplacement : elle est
  **suivie**, et c’est la page d’arrivée qui est auditée **et enregistrée à son adresse
  d’arrivée** (l’`url` de l’instantané). C’est cette adresse qui sert de base aux liens de la
  page : les documents liés se résolvent contre elle (et contre son `<base href>` s’il y en a
  un), jamais contre l’adresse demandée — sinon `formulaire.pdf` sur `/documents/` devient
  `/formulaire.pdf`, une 404. Le scan le signale (ℹ️) et vous invite à déclarer l’adresse
  canonique dans l’échantillon ; `pages discover` la déclare d’emblée.
- **Elle a répondu une erreur.** La propre page « introuvable » d’un framework est un document
  complet et valide servi à l’adresse demandée — `notFound()` dans Next est exactement cela — donc
  aucune comparaison d’adresses ne peut la voir. Le statut HTTP, lui, le peut : tout ce qui est
  ≥ 400 est refusé.

Une page refusée est **nommée dans le rapport**, avec ce qui a été demandé, ce qui a été atteint
et pourquoi, et elle est retirée de `scope.sample` — l’y laisser la remettrait dans la grille
avec la même base qu’une page réellement visitée, et le livrable prétendrait alors que nous
l’avons examinée. **Une seule page refusée suffit à faire sortir `scan --sample` avec le code
1** : un échantillon partiel n’est pas un succès. Le rapport est tout de même écrit sur les pages
mesurées, et la dernière ligne nomme les pages refusées (« échantillon partiel — 2 page(s) sur
11 non enregistrée(s) : … »). Une exécution où *toutes* les pages ont été refusées sort aussi
avec 1, avant tout rapport : ce n’est pas un résultat partiel, c’est un scan qui n’a rien
mesuré. Sous `--baseline`, c’est la porte de la référence qui tranche : une page déjà
impossible à rendre dans la référence ne bloque pas, une page nouvellement impossible à rendre
bloque.

**La découverte applique la même règle en amont.** `pages discover --sitemap|--crawl` interroge
chaque URL et écarte de l’échantillon, en la nommant, celle qui répond une erreur HTTP (une
page « Error response » n’est pas une page du site), qui redirige vers une autre page, ou qui
sert un listing de répertoire généré par le serveur (« Index of / », « Directory listing for
… »). L’inventaire `.ultra11y/routes.json` garde chaque route avec ce qu’elle a répondu
(`status`, `landed`, `refused`), et `sample check` refuse de dire « complet » un échantillon
dont une page déclarée est connue injoignable : il la nomme. Une page signalée
manquante est un bug dans l’échantillon ou dans l’état que vous avez préparé, et les deux se
corrigent ; une page signalée sous le mauvais nom est une fausse déclaration de conformité.

**1. Un constat n’est attribué à une page que lorsque quelque chose le dit.** Dans l’ordre : le
chemin de l’instantané sur lequel il a été levé (`.ultra11y/pages/<id>/dom.html` — l’id est *dans
le chemin*, ce qui permet à `pages` de réparer un audit produit avant que l’estampille ne
fonctionne, sans aucun `dom.html` restant sur disque), l’URL de la page scannée, le nom de page
de `scan --sample`, puis les `sources` enregistrées par la page elle-même. Tout le reste reste
**non attribué** et est rapporté sous forme de compte — jamais réparti sur toutes les pages, ce
qui inventerait des non-conformités. Un composant partagé est rattaché de façon déterministe à
la première page plutôt que dupliqué sur chacune. Le compte couvre les deux canaux : un constat
du pack qu’aucune page ne revendique est compté lui aussi.

**2. « Aucun constat ici » ne signifie conforme que pour une page dont le DOM réel a été
audité.** Quatre bases, et seule la première obtient `C` par le silence :

| `basis` | Ce que cela signifie | Le silence signifie |
|---|---|---|
| `snapshot` | cet audit a lu le DOM sérialisé de la page | conforme, pour les critères `static` |
| `attributed` | pas d’instantané — seuls des constats de source y ont été rattachés | rien ; les critères restent `manual` |
| `not-audited` | un instantané existe, mais **cet** audit ne l’a jamais lu | rien ; les critères restent `manual` |
| `loading` | l’instantané a été capturé alors que la page se déclarait encore en chargement (`meta.loading` : `aria-busy`, un indicateur de chargement, « Chargement… ») | rien ; ses constats comptent, mais aucune de ses mesures ne crédite de couverture |

Pour les trois dernières, **l’absence de preuve n’est pas la preuve de l’absence** : aucune
règle n’a tourné sur le document de cette page, donc ses critères non décidés restent `manual`
plutôt que d’obtenir un verdict par le silence. La grille indique laquelle est laquelle, et
avertit dès qu’une page n’est pas un instantané.

`not-audited` est un mot distinct à dessein. Un `audit` portant uniquement sur la source
enregistre chaque répertoire d’instantané sur disque comme une page du périmètre sans en lire
aucun, et appeler ces pages « source » dirait au lecteur qu’elles n’ont pas d’instantané — une
autre fausse déclaration, pas une moindre. La preuve est `scope.pagesAudited`, écrit à côté de
`scope.pages` dans chaque audit (sous la forme `[]` quand il n’y en a aucune : un garde-fou
absent chaque fois qu’il n’y a rien à signaler est un garde-fou qui se désactive lui-même
exactement quand il compte). Un audit écrit avant que ce champ n’existe le laisse indéfini, est
lu comme « inconnu », et garde la base qu’il avait enregistrée.

**Un taux que personne n’a validé n’est pas un taux.** Tant qu’un auditeur nommé n’a pas validé
toute la grille, une page affiche ses critères par statut — `72 C (dont 2 NA) · 3 NC · 31 à
évaluer` — et « non validé — taux indisponible », jamais un pourcentage, même provisoire. Une fois
l’audit validé, le taux par page est la formule de page du RGAA, conformes ÷ (conformes + non
conformes), un critère sans objet sur la page en sortant : `96 % (70/73)`. Il est **nul** quand
rien ne s’applique — rendu `— (0/0)`, jamais un nombre. Renvoyer 100 dans ce cas, c’est ainsi que
trente-huit fiches ont rapporté une page parfaite pour une application dans laquelle un auditeur
humain venait de trouver seize non-conformités : les critères étaient tous « à évaluer », donc
rien n’était décidé, donc le taux valait 100. La cellule de l’index porte la même valeur que la
fiche, issue d’un seul calcul partagé, si bien que l’artefact que l’on colle
dans une pull request ne peut plus dire quelque chose que sa propre fiche contredit.

**3. Le silence ne décide que ce que le moteur PEUT décider.** Un `NC` valable pour tout le
périmètre sur un critère qui demande un jugement signifie qu’un échec certain s’est déclenché
*quelque part* — pas que le moteur peut statuer sur ce critère. Sur une page où l’échec ne s’est
pas déclenché, le moteur sait « pas d’échec certain ici », ce qui n’est pas « conforme » : la
pertinence de l’alternative, la fonction du lien et l’ordre de lecture ne sont toujours le
verdict de personne. Seuls les critères dont la matrice au niveau des tests opte pour
`completeBySilence` obtiennent donc `C` à partir d’une exécution silencieuse entièrement mesurée
— sous le RGAA, ce sont **8.3 et 8.5, et ces deux-là seulement**. Une règle qui couvre un
sous-test, une précondition ou un mécanisme autorisé ne peut pas clore le reste du critère. Tout
le reste reste « à évaluer » jusqu’à ce que `scan`, le niveau instantané ou un arbitrage le
décide. Avant cette règle, une page sans images obtenait 100 % sur « chaque image a-t-elle une
alternative pertinente ? », un taux calculé sur des critères que personne n’avait évalués.

Ce en quoi un critère PEUT être décidé, sans rien de tout cela, est une autre question : depuis
que le moteur a appris à prouver l’applicabilité (`src/audit.ts` `SUBJECT_MATTER`), un critère
dont l’objet est absent de tout le périmètre se clôt en `NA` justifié — ainsi un dépôt sans
médias rapporte la thématique 4 du RGAA comme non applicable plutôt que comme « à évaluer ».

Une recommandation non normative ne fait jamais basculer un critère de page en `NC`, exactement
comme dans le cœur.

### Occurrences répétées, regroupées

L’attribution par page fait apparaître les défauts du design system à leur vraie multiplicité :
une seule règle de style de lien du DSFR peut représenter 472 constats sur 38 pages à partir de
7 sélecteurs distincts. Une fiche de page regroupe donc les occurrences par
`(file, ruleId, selectorHint)` sous un en-tête compté —
`` **`a.fr-link`** — lien identifié par la couleur seule · ×12 ``.

C’est un regroupement d’**affichage**. L’en-tête n’a délibérément pas la forme d’une case à
cocher, chaque occurrence garde sa propre ligne analysable indentée en dessous, et le bloc
annonce toujours le compte brut — si bien que `verify` construit exactement autant d’éléments
groupés que non groupés et qu’aucune non-conformité déclarée n’échappe à l’arbitrage en étant
rangée sous un en-tête. `ruleId` fait partie de la clé parce que WCAG 1.4.3 porte à la fois une
mesure CSSOM et une mesure sur capture d’écran, et les présenter comme un seul défaut serait un
mensonge. Il est désactivé partout ailleurs : le backlog, `prd --split criterion` et le corps de
chaque issue du tracker sont identiques octet pour octet à ce qu’ils étaient.

### Montrer le défaut, pas seulement le citer (`--evidence`)

`selectorHint` est avec perte par construction — première classe seulement, `href` tronqué — et
chaque constat du niveau rendu sur une page rendue côté client est ancré à `dom.html:2`,
l’élément `<html>`. Ce que reçoit un relecteur non technique est
`` `.ultra11y/pages/accueil/dom.html:412`
(`div.card`) ``, ce qui ne localise rien.

```sh
node scripts/ultra11y.mjs pages --in audits/audit-latest.json --format report \
  --split page --evidence --out audits/pages
```

Chaque occurrence gagne une sous-puce inerte avec un recadrage annoté de l’élément fautif, écrit
dans `assets/<page-id>/<empreinte>.png` :

```md
- [ ] `.ultra11y/pages/accueil/dom.html:412` (`div.card`) — <img> without an alt attribute…
  - ![Cropped capture of the img element on the accueil page, outlined](./assets/accueil/c90959b13aa2.png)
```

**Dérivé au moment du rendu, jamais estampillé sur le constat.** Un rectangle en pixels est une
propriété de l’image : une boîte écrite sur un `Finding` devient fausse en silence dès que
l’audit est rendu à nouveau contre une autre capture. La jointure va de `sourceStart` → ordinal
d’ordre du document → `boxes.json`, via le même `alignedBoxes` qu’utilise le niveau rendu — y
compris son refus d’aligner un condensé dont les balises ne concordent pas. `Finding` ne gagne
aucun champ.

Le marquage n’est pas monochrome : un halo blanc, un anneau rouge, des crochets d’angle dont la
forme dit « ici », et une ligne intérieure en pointillés qui survit à une impression en noir et
blanc. Cet outil signale des échecs 1.4.1 ; son propre livrable ne peut pas en commettre un.

**Rien n’est coupé en silence.** Treize motifs de refus, chacun avec sa propre phrase, comptés
par page et par critère dans la fiche elle-même :

| Motif | Ce qui s’est passé |
|---|---|
| `no-snapshot` | la capture que nomme le propre chemin de ce constat n’est pas sur ce disque |
| `no-screenshot` | le producteur n’a capturé aucune image pour cette page |
| `unreadable-image` · `no-boxes` · `truncated` | la capture ou le condensé des boîtes n’est pas fiable |
| `no-offsets` · `unjoinable` | le constat n’a pas de plage d’octets, ou elle ne se résout en aucun élément |
| `page-scope` | le constat porte sur le document, pas sur un élément que l’on peut encadrer |
| `zero-area` · `below-the-fold` | l’élément est invisible, ou hors d’une capture limitée au viewport |
| `unknown-scale` | le ratio de pixels de l’appareil n’a pas pu être dérivé — un recadrage tomberait à côté |
| `deduplicated` | le même défaut sur le même élément — l’image d’une autre occurrence le montre |
| `capped` | un défaut **distinct** n’a pas été dessiné : 6 par règle, 12 par page, `--evidence-max` par exécution |

Les deux derniers sont comptés à part à dessein. `deduplicated` ne coûte rien au lecteur — le
défaut est à l’écran, sous une autre occurrence. `capped` est un vrai manque, et c’est le seul
qu’un réglage peut combler.

Un constat levé sur la SOURCE ne figure dans aucune des deux colonnes : il n’a jamais eu de
pixels, ce n’est donc pas une occurrence qui n’a pas pu être illustrée, et un dépôt audité à
partir de la seule source ne reçoit aucune mention plutôt qu’une ligne par constat.

Une occurrence sans image ne doit jamais se lire comme une occurrence sans défaut, c’est pourquoi
la fiche dit combien n’ont pas été illustrées et pourquoi. Le document combiné, les fiches HTML
et le composite font de même — chaque surface qui peut montrer un recadrage peut dire ce qu’elle
n’a pas montré.

Sans `--evidence`, le Markdown est **identique octet pour octet** à ce qu’il était. La puce du
recadrage ne porte pas de `[ ]`, si bien que `verify` construit la même liste de travail avec ou
sans elle — l’indentation seule ne suffirait pas, puisque `AUDITOR_OCCURRENCE` est ancré
`^\s*-\s\[ \]` et tolère des espaces en tête.

### La même chose, sous forme de page (`--html`)

`--html` écrit `index.html` et un `page-<id>.html` par page à côté du Markdown dont ils sont le
miroir. Autonome : aucun script, aucune ressource externe, rien qui pointe hors du répertoire de
sortie.

**Le fichier unique imprimable vient de `report --html`, pas d’ici.** Un composite par
artefact : en émettre un depuis les deux commandes mettrait une seconde copie de chaque recadrage
intégré dans le même téléversement, donc `pages --html` n’en écrit délibérément aucun.

```sh
node scripts/ultra11y.mjs report --in audits/audit-latest.json --html --evidence --out audits
```

### Parcourir les résultats et leur historique (`serve`)

`serve` transforme le répertoire des audits en un petit site local, en lecture seule :

```sh
node scripts/ultra11y.mjs serve                              # http://127.0.0.1:4711/ (next free port when busy)
node scripts/ultra11y.mjs serve --in audits --port 8080      # another directory, another port
node scripts/ultra11y.mjs serve --static site                # the same pages as plain files, relative links only
```

- **L’historique, c’est le répertoire.** Chaque JSON d’audit courant sous `--in` (par défaut
  `audits`, jusqu’à trois niveaux de profondeur) est un audit : gardez des copies datées —
  `audits/2026-09-01/audit-latest.json` à côté du `audits/audit-latest.json` de l’exécution — et
  elles s’alignent selon leur `date`. Les copies identiques comptent une fois ; les autres JSON
  (pages.json, listes de travail, jeux de tickets) sont ignorés.
- **Par audit :** son tableau de bord (résumé, synthèse, la grille des 106 critères, le tableau
  des critères par page), l’index des pages (avec le **taux moyen** du RGAA sur un audit
  validé), une fiche par page avec
  sa capture d’écran, les parcours, les instantanés de composants
  (`.ultra11y/render-snapshots/index.json`) et ses fichiers — le rapport, l’annexe (avec
  l’annexe I, la carte de l’application, quand l’annexe en a une), le JSON.
- **Entre deux audits successifs :** les critères par statut avant et après, chaque critère dont
  le statut a changé (corrigé, régression, décidé, rouvert, requalifié) et les critères par statut
  de chaque page ; l’évolution en points des taux seulement entre deux audits **validés**.
- **Rien n’est recalculé.** Les nombres et les taux sont ceux du rapport lui-même
  (`conformityStatus`, `averageConformanceRate`, la fiche de page) ; les pages sont produites par les
  constructeurs du rapport HTML.
- **Les captures n’appartiennent qu’au dernier audit.** `.ultra11y/pages` et
  `.ultra11y/render-snapshots` contiennent l’état courant ; un audit plus ancien ne montre une
  capture d’écran que lorsqu’une a été copiée à côté de lui (`assets/<page>.<empreinte>.png`,
  comme le fait `pages --format report`) : c’est celle que nomment les documents datés de cet audit.
- **Sécurité :** `node:http` uniquement, lié à `127.0.0.1` sauf si `--host` dit autrement,
  `GET`/`HEAD` uniquement, un en-tête `Host` de boucle locale exigé. Les fichiers bruts sont
  servis depuis le répertoire des audits, `.ultra11y/pages` et `.ultra11y/render-snapshots`
  seulement, avec leur type de contenu ; un chemin qui en sort, un lien qui pointe hors d’eux, un
  fichier caché (commençant par un point) ou un répertoire est refusé.
- **`--static <dir>`** écrit chaque page et copie exactement les fichiers qu’elles montrent.
  Tous les liens sont relatifs, donc l’export fonctionne depuis n’importe quel sous-chemin
  (GitHub Pages, une publication iterion). La cible ne doit pas chevaucher le répertoire des
  audits.

### Thème des pages HTML (`--theme neutral|dsfr`)

`report --html`, `pages --html`, `serve` et `serve --static` acceptent `--theme`. Le flag
prime sur `"html": { "theme": … }` de `.ultra11yrc.json` (lu à la racine `--root`) ; sans l'un
ni l'autre, le thème est `neutral`, l'apparence habituelle.

```sh
node scripts/ultra11y.mjs report --in audits/audit-latest.json --html --theme dsfr --root .
node scripts/ultra11y.mjs serve --theme dsfr --root .
```

- **ultra11y ne fournit jamais le DSFR.** `--theme dsfr` résout `@gouvfr/dsfr/package.json`
  depuis la racine du projet audité (`--root`, sinon le répertoire courant), avec la résolution
  de Node (npm, pnpm, workspaces). Il intègre `dist/dsfr.min.css` et `dist/dsfr.print.min.css`
  **tels quels** dans un `<style>` de chaque page, y compris pour `serve` : la CSP du serveur
  n'autorise que les styles en ligne, et l'export statique reste ainsi autonome.
- **Paquet absent : code 2**, avec un message qui explique que le projet doit installer le DSFR
  lui-même (en acceptant ses conditions, `.dsfr.yml`) et qu'il est réservé aux sites en
  `.gouv.fr`. Aucun repli silencieux, aucun téléchargement. Rien n'est écrit avant ce contrôle.
- **Balisage DSFR** : `fr-skiplinks`, `fr-header` simple (sans bloc-marque : l'administration
  émettrice n'est pas connue ; l'en-tête dit « Audit d'accessibilité — Rapport généré par
  ultra11y »), navigation en `fr-tags-group`, contenu en `fr-container`, tableaux `fr-table`
  (cellules en variante multiligne), statuts en `fr-badge` (lettre conservée, sans icône),
  notes en `fr-callout` et avertissements en `fr-alert` (variante warning), `fr-footer` simple.
  Aucun JavaScript du DSFR : `<details>` reste natif.
- **Même structure accessible** dans les deux thèmes : `lang`, lien d'évitement vers `<main>`,
  un seul `h1`, tableaux avec `<caption>` et `scope`, statut jamais porté par la seule couleur.
  Les tests auditent les pages DSFR avec le moteur lui-même.
- **Limites** : les icônes et la police Marianne que la CSS du DSFR référence par chemin relatif
  ne sont pas copiées à côté du rapport ; la page retombe sur la police de repli du DSFR et
  n'affiche pas d'icône décorative. Le mode sombre du DSFR dépend de son JavaScript : le thème
  `dsfr` est clair.

## Produire des instantanés

Tout ce qui pilote un navigateur peut en écrire un — c’est le format qui fait contrat, pas le
producteur. Le moteur livre un collecteur côté navigateur (`COLLECT_SNAPSHOT`) qui renvoie le
DOM, le condensé de styles et les boîtes de la page courante en un seul `page.evaluate` ; un
producteur écrit cela accompagné d’un `meta.json`.

Deux producteurs sont livrés avec le moteur, et tous deux évaluent ce même collecteur :

| Producteur | Quand il tourne | Notes |
|---|---|---|
| `scan` | une URL, un sitemap, une exploration (crawl), ou l’échantillon déclaré | activé par défaut (`--no-snapshot` le désactive) ; collecté sur la page **intacte**, avant axe et avant toute sonde |
| les exports `ultra11y/playwright` · `ultra11y/cypress` | à l’intérieur de votre exécution Playwright/Cypress | la page dans l’état que votre test a construit (connecté, modale ouverte) |

`scan` est celui qui rend un **site servi** auditable page par page : sans instantané, une URL
scannée est en `basis: "attributed"` et, par la règle d’honnêteté 2 ci-dessus, ne peut jamais
obtenir un verdict conforme. Avec un instantané, les règles de portée page tournent, le DOM
injecté à l’exécution est audité, et la page se ré-audite hors ligne. `scan --merge` audite les
instantanés qu’il vient d’écrire et les intègre, si bien que la grille est remplie dans la même
exécution.

Un instantané malformé ou illisible n’est pas audité, sans être fatal : une seule exécution de
producteur défaillante ne doit pas aveugler tout le rapport. Le diagnostic de collecte le signale en
`error`. Un instantané dont le `meta.v` est plus récent
que ce que comprend le moteur est **refusé** plutôt qu’à moitié lu.
