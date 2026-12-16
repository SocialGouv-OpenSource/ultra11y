# Phase de jugement (les critères que l’agent IA arbitre)

Le moteur décide le sous-ensemble vérifiable par la machine ; l’**agent de code actif**
*arbitre lui-même le reste*, sous garde-fou : les critères de **jugement** (pertinence de l’alt,
fonction du lien dans son contexte, ordre de lecture), il les tranche **statiquement, à partir
des preuves que le moteur récolte** ; les critères de **rendu** (contraste calculé, focus
visible, zoom/reflow, contenu au survol), il les envoie au niveau `scan` (jamais aux sources) ;
et il vérifie de façon contradictoire les non-conformités détectées. Cette phase rend chaque
verdict défendable et enregistré, jamais inventé, jamais « conforme » en silence.

## Boucle d’arbitrage (les critères résiduels/manuels) — `verify --manual`

1. **Récoltez la liste de travail** depuis le cwd de l’audit (la récolte relit les fichiers
   sources audités) :
   ```
   node scripts/ultra11y.mjs verify --report audits/rgaa-YYYY-MM-DD.md --in audit.json --manual --out .
   ```
   écrit une **liste de travail d’ARBITRAGE** — `ADJUDICATE.todo.json` + `ADJUDICATE.md`, un item
   par critère résiduel (`manual`), chacun **pré-chargé avec les preuves récoltées** : l’`alt` de
   chaque image, le texte + le contexte de chaque lien, les paires de couleurs littérales, les
   étiquettes des contrôles, le plan des titres, l’état ARIA, `tabindex`, les changements de
   langue.
2. **Tranchez chaque item**, en remplissant son `verdict` dans `ADJUDICATE.todo.json` (la
   provenance `decidedBy: "agent"` est enregistrée). Avec un shell, c’est le seul fichier que
   vous écrivez — voir « Quand l’arbitre n’a pas de shell » pour son jumeau sans preuves :
   - `C` — conforme, avec une `justification` tirée des preuves **et** des `citations[]` nommant
     les preuves que vous avez validées (forme ci-dessous) ;
   - `NC` — non conforme, avec ≥1 constat **ancrable** (`file`/`line`/`message`/`snippet`)
     **ET un `normativeRef`** citant le test précis en échec du *référentiel actif* (une
     technique/un critère de succès WCAG, ou un numéro de test RGAA sous `--standard rgaa`). Le
     repli rejette un `normativeRef` absent, ou qui ne se résout pas vers un vrai test du
     référentiel actif (anti-fabrication) — une non-conformité doit toujours nommer la règle
     normative qu’elle enfreint. Ajoutez une `correction` quand les preuves en établissent une :
     voir « Donner une correction, ou laisser la question » ;
   - `NA` — non applicable, avec une `justification` (et des `citations[]` chaque fois que des
     preuves ont été présentées, pour dire quels items sortent du périmètre) ;
   - `manual` — indécidable à partir de ce qui est capturé, avec une `reason` :
     `"needs-rendered-dom"` (décider via `scan`) ou `"undecidable"`.
   - `siteWide` — pour une `NC` **sans élément à désigner** (un mécanisme ou une page qui n’existe
     nulle part) : le numéro du test en échec, une `justification`, des `citations[]` là où vous
     l’avez cherché, et aucun constat. Refusée si une page ou un état déclaré n’a pas été capturé,
     ou si la liste de travail est limitée à certaines pages : une absence se constate sur toutes.
     Le registre ne la rejoue que sur des preuves inchangées : ce qui manquait a pu être ajouté.
   - `recommendations[]` — une **bonne pratique sans test normatif en échec** (par ex.
     « indiquer le format/le poids d’un lien de téléchargement », « un seul `<h1>` par page »)
     n’est PAS une NC : enregistrez-la comme recommandation non normative (ancrable exactement
     comme une NC, mais **sans `normativeRef` requis**). Chaque entrée est un **objet**
     `{ file, line, message, selector?, snippet? }`
     dont `file`/`line`/`snippet` sont copiés depuis les preuves propres au critère — une phrase
     nue, ou un objet sans `file`, est refusée (le `requires.recommendations` du contrat). Elle est rendue sous « Recommandations (non normatives) » et ne fait jamais
     basculer le critère en NC. Une préoccupation purement UX n’est ni une NC ni une
     recommandation — laissez-la de côté.
   **`citations[]`** est un tableau d’ancres, une par élément de preuve récoltée sur lequel
   repose le verdict :
   ```jsonc
   "citations": [
     { "file": "site/index.html", "line": 42, "selector": "img.hero", "snippet": "<img class=\"hero\" src=\"hero.png\" alt=\"Un randonneur sur une crête\">", "tests": ["1.3.1"] }
   ]
   ```
   Copiez `file`, `line`, `selector` et `snippet` **depuis l’entrée de preuve de ce critère**
   plutôt que de retaper l’élément : le repli n’accepte une ancre que si elle fait partie des
   ancres récoltées propres au critère (n’importe quelle occurrence d’une classe de contenu, y
   compris son `alsoAt`), et ancre le `snippet` dans la source. Un `C` sans citation, ou citant
   une preuve qui n’a jamais été montrée pour ce critère, est refusé ; un critère présenté
   **sans** preuve ne peut pas du tout être `C` — enregistrez `manual` (`undecidable`) avec ce
   que vous avez vérifié. `tests` dit quels tests numérotés l’ancre établit : voir « Ce qu’un `C`
   ou un `NA` doit prouver ».
3. **Repliez en FAIL-CLOSED** (ajoutez `--ledger` pour enregistrer les verdicts acceptés, afin
   qu’un `verify --apply VERIFY.todo.json … --prune --ledger` ultérieur puisse les réparer et
   qu’une exécution ultérieure puisse les rejouer) :
   ```
   node scripts/ultra11y.mjs verify --apply ADJUDICATE.todo.json --in audit.json --out . --ledger
   ```
   rejette un verdict nul, un `C`/`NA` sans `justification`, un `NC` sans constat ancrable
   **ou sans `normativeRef` qui se résout**, un `manual` sans `reason`, ou tout critère résiduel
   non couvert. Les `NC` de l’agent deviennent de vrais constats `agent:<sc>` qui sont rendus à
   nouveau dans le §2 du rapport et réintègrent la liste de travail de verify ; `report`/`prd`
   sont rendus à nouveau avec les statuts arbitrés ; le §5 se réduit aux seuls items encore
   `manual`.

### Donner une correction, ou laisser la question

Un constat NC peut porter une `correction` de trois parties, dans la langue de son `message` :

```jsonc
"correction": {
  "expected": "Le lien est annoncé « Demander un devis ».",           // ce que l'utilisateur obtient
  "action": "Écrire « Demander un devis » dans le lien `a.more`.",    // quoi changer sur CET élément
  "check": "Lister les liens avec un lecteur d'écran : il y figure."  // comment constater que c'est fait
}
```

Le champ est facultatif, et un verdict enregistré sans lui reste valide. Il se donne entier ou pas
du tout : sans correction sûre, omettez-le. Le rapport, sa version HTML et les tickets écrivent alors
« À définir par une personne », avec les questions à trancher. **Le défaut, lui, reste compté.**

Une phrase qui irait à n’importe quel défaut n’est pas une correction. Le repli la reconnaît en
retirant du texte les mots de liaison et le vocabulaire de l’audit lui-même (corriger, élément,
critère, non-conformité, accessible…), en français comme en anglais. Une partie est écartée :

- s’il y reste moins de deux choses dites. Une balise, un attribut, un texte cité ou une mesure
  compte pour une chose ;
- pour `action`, si rien n’y nomme le défaut : ni code, ni citation, ni mesure, ni mot de son
  message, de son sélecteur ou de son extrait ;
- si elle répète une autre partie.

| Texte | Lecture |
| --- | --- |
| « Corrigez la non-conformité relevée. », « See WCAG 1.1.1 », « Améliorer l’accessibilité du lien » | écarté : il n’en reste rien, ou un seul mot |
| « Traduire la légende » sur un lien sans nom | écarté : rien n’y désigne le défaut |
| « Retirer `aria-label` », « Ajouter sous le graphique un tableau de ses trois valeurs » | gardé |

Cette lecture écarte les phrases vides, elle ne juge pas une correction : une action précise mais
fausse passe, et c’est à la seconde lecture de l’examiner. Elle la trouve entière dans
`findings[].correction` de l’audit. `verify --apply` nomme chaque correction écartée, sans refuser
le verdict (`correctionsSetAside` sous `--json`).

Ne proposez jamais :

- une annonce de plus pour ce qui est déjà lu, par exemple un `alt` qui répète le texte de son lien ;
- `lang` sur un libellé resté dans une autre langue, alors qu’il faut le traduire ;
- une commande dans une autre (un lien dans un bouton, un bouton dans une carte cliquable).

Quand le défaut est dans un composant, le rapport donne d’abord le plan du composant, puis les
corrections de chaque défaut : écrivez la vôtre comme un complément de ce plan.

### Ce qu’un `C` ou un `NA` doit prouver

Une citation qui se résout prouve qu’un élément existe, pas que les tests du critère ont été
passés dessus. Le repli confronte donc chaque `C` et chaque `NA` au diagnostic de collecte
(`scope.collection`, voir `references/pages.md`), relu sur le disque :

- **Chaque test du critère a sa réponse.** Un `C` nomme dans `citations[].tests` les tests que
  l’ancre établit (`["7.5.1"]`), et dans `testsNotApplicable` les tests sans objet ici, chacun avec
  son motif (`{ "7.5.3": "Aucune barre de progression." }`). Un critère à test unique se passe de
  `tests`. Un `C` dont tous les tests sont déclarés sans objet est refusé : c’est un `NA`.
- **Les preuves de chaque test ont été collectées**, entières, sur chaque page et chaque état du
  périmètre, un état de parcours déclaré et jamais capturé compris : une preuve absente, illisible, tronquée, périmée, en erreur ou en délai dépassé
  refuse le verdict, même si la citation existe. Un instantané sans `manifest.json` ne suffit à
  aucun test.
- **Un test qui porte sur une interaction cite ce que l’interaction a montré** : la capture d’un
  état de parcours où une étape a agi, ou une page dont la sonde correspondante a tourné. La page
  au repos ne prouve pas ce qui se passe après un clic ; une sonde lancée n’est pas non plus un
  test réussi, lisez sa mesure. C’est aussi le cas de 12.11 : `tabindex="0"` dans le code ne prouve
  pas qu’une touche atteint un champ que seul le survol affiche. Une page sans contenu additionnel
  est un `NA`.
- **Un même fait ne se lit pas de deux façons.** Un `C` ou un `NA` sur 12.11 est refusé (cause
  `contradicted`) quand 7.3 est non conforme sur un élément qu’il cite, ou sur un composant que la
  récolte montre affiché au survol seulement.
- **Le bon écran.** `viewport` (une largeur en px, facultatif) dit à quelle largeur la preuve a
  été prise ; une capture d’ordinateur ne couvre pas un état mobile.
- **Un `NA` demande une absence constatée.** Une récolte vide sur une collecte incomplète n’en est
  pas une. « Aucun constat » ne vaut jamais `C`, et « rien de récolté » ne vaut jamais `NA`.

Un refus nomme le critère, le test, la page, l’état et la cause. Le critère reste « à évaluer »,
le motif reste dans l’audit (`refusals`, des données typées) et dans l’annexe D du rapport, et le
brief suivant le rappelle. Un `NC` n’est jamais soumis à cette porte : un échec démontré suffit,
et les occurrences encore ouvertes restent listées. Sous un `NC` ou un `manual` global, un `C` ou un
`NA` de page non étayé n’écarte que cette page ; le repli sort quand même en 1.

**Sans page capturée** (audit des seules sources), les sources tiennent lieu de DOM et de rien
d’autre. Un test que le balisage suffit à trancher peut l’être ; un test qui demande un
navigateur (styles calculés, sonde, interaction) est refusé avec la cause `source-only`, sauf un
`NA` que le recensement du moteur établit. Rendez `manual` (`needs-rendered-dom`) et lancez `scan`.

**Les conformités du moteur passent par la même porte**, vérifiées ou closes faute de sujet, pour
l’audit et pour chaque page. Leur DOM doit être là, entier et de la bonne page, sur chaque page et
état du périmètre, y compris ceux qui sont déclarés et jamais capturés dès qu’une page l’a été ; un
fichier que la recherche lit à côté du DOM ne doit pas être abîmé. Sinon le critère redevient
« à évaluer » avec le motif, et la conformité revient quand la capture est refaite. Une mesure
jamais prise n’enlève rien ici, et un instantané sans `manifest.json` garde ses clôtures tant que
son DOM est entier : c’est lui seul que le moteur a lu. Une page saine garde les siennes quand une
autre est tronquée.

**Un auditeur humain nommé** peut statuer au-delà de la collecte en écrivant ce qu’il a constaté
lui-même dans `complementaryEvidence` (« Vérifié au clavier sur la page en production, … »). Son
verdict tient ; la collecte, elle, reste déclarée incomplète. Un agent ne le peut pas : le champ
est ignoré de sa part.

### Statuer page par page (`pages`)

Un verdict peut porter une table `pages`, indexée par identifiant de page auditée, dont chaque
entrée `{ verdict: "C" | "NC" | "NA", justification, citations?, testsNotApplicable?, findings?, notShownHere? }`
passe le même garde-fou que le verdict global, restreint à CETTE page : chaque citation et
chaque constat nomme la capture de la page (`.ultra11y/pages/<id>/dom.html`) ou une source
qu’elle déclare. Une page qu’on ne sait pas trancher reste hors de la table et garde le verdict
global. Un constat donné pour une page est un constat du critère : il entre dans le rapport, se soumet
à la seconde lecture et à l’auditeur, et le registre le garde. Trois cas que le garde-fou accepte, sans jamais déclarer conforme ce qui n’a pas été
vérifié :

- **Sous un verdict global `manual`.** Un critère qui reste « à évaluer » pour l’ensemble peut
  quand même trancher les pages qu’on sait trancher : la ligne du rapport reste « à évaluer »,
  chaque page nommée reçoit son `C` ou son `NA`. Un `NC` de page y est refusé : un critère en
  échec sur une page est `NC` pour tout le run — rendez alors un `NC` global.
- **Un `NA` de page sur une page sans le sujet.** Une page sans image ne porte aucune preuve de
  1.6 ou 1.8, donc rien de récolté à citer. Elle prouve son absence autrement : citez la capture
  de CETTE page à l’endroit où vous avez cherché le sujet (`file` = `.ultra11y/pages/<id>/dom.html`,
  avec `line` et `snippet` de l’élément inspecté, son `<main>` par exemple) ; la citation est
  relue dans le fichier comme n’importe quelle autre. La citation est inutile quand le recensement
  par page du moteur (`scope.pageSubjects`) prouve déjà que le sujet en est absent, de la page et
  de chacun de ses états (étape de parcours, autre largeur) : un état qui le montre, ou que
  personne n’a lu, rend la citation nécessaire. Un `NA` de page sans l’un ni l’autre est refusé.
- **Un constat global ancré sur la page, mais pas affiché sur cette page.** Un `NC` global dont
  le constat est ancré dans le DOM d’une page, ou dans une source qu’elle déclare, interdit en principe
  un `C`/`NA` sur cette page, même si ce constat est donné pour une autre page.
  Quand le défaut n’y est PAS montré (11.11 sur l’état de départ d’un parcours, où le message
  d’erreur ne s’affiche pas encore), nommez ce constat dans `notShownHere: ["<file>:<line>"]`,
  écrit exactement comme dans `findings`, et fondez le verdict de page sur les preuves propres à
  la page. Le `NC` global reste entier. Un constat qui siège sur la page sans être nommé refuse
  toujours la page, et une entrée de `notShownHere` qui ne nomme aucun constat global de cette
  page est refusée.

### Les critères qu’on ne peut pas trancher : `--allow-undecided`

`check --require-decided[=pages]` échoue tant qu’un critère reste « à évaluer ». Un critère qui
ne PEUT pas être tranché (indécidable depuis les captures, qui demande un humain) se déclare
dans un fichier JSON passé à `--allow-undecided <file>`, par convention
`.ultra11y/undecidable-<standard>.json` :

```json
{
  "standard": "rgaa",
  "entries": [
    { "criteriaId": "4.1", "reason": "Les transcriptions des vidéos sont hébergées hors du périmètre audité.", "recordedBy": "Équipe accessibilité", "date": "2026-11-25" }
  ]
}
```

Seul `entries` est exigé ; chaque entrée exige `criteriaId` (l’identifiant du référentiel actif)
et une `reason` non vide — `recordedBy` et `date` sont facultatifs, comme `standard` (informatif). C’est une liste NOMMÉE, jamais une tolérance : une entrée sans raison fait échouer
le contrôle, et une entrée dont le critère a désormais un verdict aussi (exemption périmée — à
retirer du fichier, ou à ignorer pour un rafraîchissement avec `--allow-stale-undecided`). Sous
`=pages`, une déclaration couvre le critère sur chaque page. Le même fichier sert à
`check --require-rendered`.

### Le protocole de décision

Chaque critère résiduel de `ADJUDICATE.md` est pré-chargé, à côté des preuves récoltées, avec
le **protocole de décision** des critères de succès WCAG auxquels il est rattaché
(`src/data/adjudication.json`, dans les deux langues, couvrant les 52 critères de succès que le
moteur ne peut pas décider) :

- **la règle de décision** — ce qui rend ce critère de succès Conforme ou Non conforme ;
- **quand `NA` est légitime** — pour que « non applicable » soit un verdict justifié plutôt
  qu’une échappatoire ;
- **les questions** qu’un auditeur se pose pour y arriver.

**Il est indexé par critère de succès WCAG, et ce n’est pas l’instrument.** Un critère RGAA a
le sien — ses tests et sa méthodologie officielle, voir la section suivante. Le protocole hérité
ferme donc le brief, dans une section à part (« Protocole de décision hérité de WCAG »), après le
texte du référentiel, et annoncé comme un complément pour mener l’examen : un critère de succès
pose couramment une question plus large que le critère qui lui est rattaché, et le texte du
référentiel prime. Seul un critère de pack sans méthodologie propre en fait sa règle de décision,
et le brief le dit alors en tête (« Règle de décision (héritée du critère de succès WCAG …) »).

La vue d’ensemble est publiée comme page autonome, `references/adjudication.md`, générée par
critère RGAA à partir des mêmes données — tests citables, notes de décision et protocoles hérités
de chaque critère ; lisez-la quand vous voulez le tableau entier plutôt qu’un seul item de la
liste de travail.

Ce sont des invites, pas des verdicts : vous répondez toujours à partir des preuves et
enregistrez `C`/`NC`/`NA`/`manual` (+ une recommandation lorsqu’une bonne pratique n’a pas de
test normatif en échec).
4. **Rendu requis** : un item `manual` marqué `needs-rendered-dom` (contraste calculé, focus
   visible, zoom 200 %, reflow à 320px, contenu au survol) se décide sur le **rendu** (le niveau
   `scan`, ou l’inspection) — jamais à partir de la source.
5. **Code de bibliothèque (DSFR…)** : un `<Button>`/`<Card>` ne montre pas son HTML dans la
   source. Arbitrez sur le HTML **produit** (voir `render` / auditer le build), sinon le verdict
   est un faux négatif.

## Quand l’arbitre n’a pas de shell (CI)

`verify --manual` écrit la liste de travail **deux fois**, plus un brief par critère :

| fichier | pour |
|---|---|
| `ADJUDICATE.todo.json` · `ADJUDICATE.md` | une session **avec un shell** (Claude Code, Codex, OpenCode…) : preuves en ligne, remplissez `ADJUDICATE.todo.json` sur place, repliez vous-même |
| `ADJUDICATE.verdicts.json` | le **seul fichier à écrire** quand vous n’avez pas de shell — des verdicts, pas de preuves |

Remplissez exactement l’un des deux. `verify --apply` accepte l’un ou l’autre et exécute le même
repli, donc le choix dépend de ce qui convient à votre contexte, jamais de ce que vérifie le
garde-fou.
| `adjudicate/<criteriaId>.md` | un petit brief par critère : ses preuves, la formulation et les tests propres au critère (avec la méthodologie de test du référentiel), les termes de son glossaire et ses tests citables |
| `ADJUDICATE.contract.md` | le contrat de verdict commun à tous les briefs, écrit une seule fois : verdicts et champs exigés, règles de citation et d’absence, gravité, comment statuer page par page, ids des pages auditées. Chaque brief y renvoie au lieu de le répéter |

Pourquoi cette séparation existe, mesuré plutôt que supposé : sous le RGAA, jusqu’à 90 critères
portent des tests de jugement. Une liste de travail mesurée portait 1590 ancres récoltées —
**536 Ko** de JSON et **466 Ko** de Markdown. Un agent doté de
`Read/Grep/Glob/Edit/Write` ne peut pas travailler avec ça : lire l’un ou l’autre document
noie son contexte, et remplir 96 verdicts dans un demi-mégaoctet représente 96 éditions à
correspondance exacte. Une vraie exécution en CI a consommé 75 de ses 424 tours, s’est heurtée
à 17 refus de permission en essayant de lancer les commandes que le runbook prescrit, et a
rendu le fichier intact — le repli fail-closed a donc écarté les 96 verdicts et chaque critère
est resté « à évaluer », dans un job qui a signalé un succès. Le fichier de verdicts fait
**37 Ko** pour la même liste de travail, et chaque brief quelques Ko.

`verify --apply` accepte l’un ou l’autre fichier. Avec celui qui ne contient que les verdicts,
il **redérive les preuves à partir de l’audit** (la liste de travail est une fonction pure de
l’audit) puis exécute le même repli à l’identique : mêmes contrôles de couverture dans les deux
sens, même appariement des citations avec les ancres propres à *ce critère*, mêmes refus. La
surface réduite n’achète rien au garde-fou — un `C` qui cite une ancre qu’on ne lui a jamais
montrée est refusé exactement comme avant.

## Vérification contradictoire des affirmations — `verify --report`

`node scripts/ultra11y.mjs verify --report audits/rgaa-YYYY-MM-DD.md --in audit.json` écrit
`VERIFY.md` + `VERIFY.todo.json`, une entrée par non-conformité détectée, chacune ancrée dans la
**référence W3C Understanding du critère de succès WCAG** + ses techniques — et une par `C`/`NA`
affirmé par l’agent (`kind: "c"`, portant ses `citations[]`). `VERIFY.todo.json` est un simple
tableau JSON (alors que `ADJUDICATE.todo.json` est un objet avec `items`) ; remplissez `verdict`
et `note` dans chaque entrée. La moitié « conformités » n’est pas plafonnée sauf si vous passez
`--max-verify` ; passez `--max-verify 0` pour lever aussi le plafond de 40 items sur les
non-conformités. Passez le même `--in` (et le même `--standard`) à la génération et à
`--apply` : sans lui, et sans registre dans le répertoire, la liste ne voit jamais les
conformités arbitrées (la génération avertit ; `VERIFY.context.json` enregistre le contexte pour
que `--apply` puisse nommer une source discordante plutôt qu’un plafond). Tranchez chacune, en ouvrant le fichier à
la ligne citée :
- `supported` — la non-conformité est réelle et correctement rattachée ;
- `partial` — réelle mais le critère/la formulation est imprécis ;
- `refuted` — fausse (l’élément cité est en fait conforme) ;
- `unsupported` — l’élément cité ne suffit pas pour décider.

Ensuite `node scripts/ultra11y.mjs verify --apply VERIFY.todo.json --report <md> --in audit.json`
repasse au vert (échoue sur tout verdict `refuted`/`unsupported`/manquant). Une conformité que la
collecte n’étaye pas devient `unsupported` même si le relecteur a répondu `supported` : deux IA
d’accord ne prouvent pas qu’une action a été faite. `--prune --out <dir>`
applique plutôt le résultat : les non-conformités réfutées sont supprimées, les conformités
réfutées ou jamais éprouvées renvoient leur critère à « à évaluer » (jamais à NC), et `--ledger`
répare le registre de la même façon — en le créant, avec un avis, s’il n’existe pas encore.
`--semantic` intègre le contrôle de support dans la même passe.

> Pour la grille de tests propre au RGAA, `criteria <id>` montre les tests RGAA
> derrière un critère de succès WCAG. La liste de contrôle avant achèvement vous empêche de
> conclure trop tôt. La règle qui ne plie jamais : aucun critère résiduel n’atteint `C` sans
> une justification enregistrée et passée par le garde-fou.

## Seconde lecture du premier jet — `verify --judge`

L’arbitrage ne traite que ce que le moteur a laissé ouvert, et la contre-vérification n’attaque que ce
qui est affirmé. La seconde lecture prend **tout** : chaque critère de la portée, décidé par le moteur
ou par l’IA, quel que soit son statut. Elle ne collecte rien.

```
node scripts/ultra11y.mjs verify --judge --in audit.json --standard rgaa --out audits
node scripts/ultra11y.mjs verify --apply audits/JUDGE.todo.json --in audits/audit-first-draft.json --out audits --ledger
```

**Qui juge.** Une session distincte de celle qui a arbitré. Elle lit une fois `JUDGE.contract.md`, puis
`judge/<critère>.md` : ce que le premier jet affirme, les tests officiels, les preuves. Elle remplit
`decisions` dans `JUDGE.todo.json`, et `judge` (session, modèle, paramètres).

**Une décision** nomme des cellules, des constats, son motif et les preuves ouvertes :

```jsonc
"decisions": [
  { "findings": ["f-33ecad066e15-1c0d9a2e"], "decision": "confirmed", "reason": "…", "evidence": [{ "file": "…", "line": 12, "selector": "…", "snippet": "…" }] },
  { "cells": ["rgaa:6.1.*@*"], "decision": "revised", "reason": "Une occurrence manquait.", "evidence": [ … ],
    "revision": { "verdict": "NC", "findings": [ … ] } }
]
```

Une cellule est un test sur une page et un état, sous l’identifiant du relevé des tests ; `*` vaut pour
tous les lieux, `6.1.*` pour tous les tests du critère. Chaque cellule et chaque constat reçoit une
décision, et une seule.

| Décision du juge | Effet |
| --- | --- |
| `confirmed` | le statut tient, si les preuves collectées l’étayent toujours |
| `revised` sur des cellules | `revision` passe par le même repli qu’un arbitrage, refus compris ; `manual` est refusé tant qu’un constat est `confirmed` |
| `revised` sur des constats | le constat est retiré, ou reclassé sous `normativeRef`, ou corrigé (`severity`, `message`) |
| `undecided` | un `C` ou un `NA` redevient « à évaluer » ; une `NC` tient. Sous une `NC` ou un `manual`, la page dont les cellules sont visées perd le `C` ou le `NA` qu’elle portait, et elle seule |
| réponse absente ou inexploitable | « non jugé » : le `C` ou le `NA` d’une IA, du critère ou d’une page, redevient « à évaluer », le reste tient |

Un constat ajouté sur une page que le premier jet disait conforme retire ce `C` : la page devient `NC`,
dans l’audit comme au registre.

Ce qui ne bouge pas :

- **Deux modèles d’accord ne font pas une preuve.** Une `C` ou une `NA` que la collecte n’étaye pas est
  refusée, confirmée ou non. Il n’y a pas de vote.
- **Une non-conformité établie par le moteur et un verdict humain restent en place.** Le désaccord est
  consigné : la règle se corrige, ou un humain tranche (`verify --review`, `references/verify.md`).
- **Le premier jet n’est jamais effacé.** `secondReading.entries[]` garde, par critère, ce qu’il
  affirmait, les décisions et le résultat ; les verdicts remplacés restent sous `earlier`.

Le manifeste porte une empreinte du premier jet, des captures et de la portée. Si l’un d’eux change,
`--apply` refuse le fichier entier et `--judge` repart de zéro. Sinon, relancer `--judge` sur le même
`--out` reprend où la lecture s’était arrêtée. `--since`, `--criteria` et `--pages` la limitent : le
rapport dit alors ce qu’elle couvre, et qu’elle ne dit rien du reste du site.

Un constat corrigé (`severity`, `message`) est un constat confirmé : au procès, il est prérempli comme
étayé. Retiré ou reclassé, il ne l’est pas.

Ses limites : le juge est déclaré, pas vérifié ; les recommandations ne sont pas relues ; une
contestation d’un `C` du moteur ne se rejoue pas depuis le registre.

**Une lecture complète n’est pas une validation.** Les deux phases suffisent au diagnostic, sans étape
humaine. Elles n’ouvrent droit à aucun taux ni niveau : seule la validation de toute la grille par un
auditeur nommé le fait.

## Sous un référentiel national, la liste de travail parle ce référentiel

`verify --manual --standard rgaa` indexe la liste de travail par **critères RGAA**, et non par
critères de succès WCAG — c’est la granularité qui compte, puisque 97 des 106 critères du RGAA
portent des tests de jugement et peuvent encore demander un arbitrage pour obtenir C. Chaque
item porte, en ligne :

Au total, **104 des 106 critères du RGAA** demandent encore un arbitrage pour obtenir C. Parmi
eux, 91 portent des tests de jugement explicites ; 13 autres ont des détecteurs d’échec
déterministes mais pas de preuve positive complète.

- les **tests numérotés du critère, en entier** (`11.2.1` … `11.2.6`) — ce qui doit réellement
  être tranché ;
- sous chaque test, la **méthodologie de test officielle** du référentiel — la procédure qu’il
  publie pour ce test, étape par étape (le RGAA documente ses 258 tests). Le test énonce CE QUI
  est exigé ; elle énonce COMMENT c’est vérifié, dans les mots mêmes du référentiel. C’est la
  règle de décision sous un pack, imprimée **en entier**, jamais tronquée — et c’est pourquoi le
  protocole WCAG ci-dessus n’y figure qu’en complément, à la fin du brief ;
- un **⬤** sur les tests dont le MÉCANISME apparaît dans la source récoltée — la balise ou
  l’attribut que le test nomme lui-même, apparié au balisage que la récolte a réellement trouvé.
  Le RGAA 11.2 pose la même question sur six mécanismes d’étiquetage ; sur une page qui étiquette
  avec `<label>`, l’un des six est marqué. C’est **strictement additif** : un test non marqué
  n’affirme rien et reste à trancher par vous, et le brief le dit, parce qu’un arbitre qui saute
  un test qui s’applique bel et bien publie une fausse conformité qu’aucun garde-fou en aval ne
  peut rattraper ;
- sa **note technique** et ses **cas particuliers** ;
- ses **recommandations de mise en œuvre** (avant/après), auparavant réservées aux critères qui
  avaient déjà un constat ;
- les **définitions** des termes que citent ses propres tests, tirées du glossaire du
  référentiel.

**`normativeRef` doit citer l’un des tests PROPRES à l’item.** Ce n’est pas de la pédanterie :
un identifiant de test RGAA a la même forme `N.N.N` qu’un critère de succès WCAG, si bien qu’un
contrôle plus laxiste acceptait l’identifiant WCAG qu’un agent cite naturellement et le lisait
comme un test sans rapport — citer `1.4.3` (Contraste minimum) était validé comme le test RGAA
1.4.3, qui porte sur les images CAPTCHA. La liste de travail énumère désormais les références
acceptables pour chaque item, et tout le reste est rejeté.

Les verdicts se replient dans `packAdjudication`, pas sur les critères WCAG : une décision de
pack ne doit pas réécrire le verdict du cœur, et puisque le seul WCAG 1.1.1 se ramifie en 19
critères RGAA, replier par critère de succès laisserait ces critères s’écraser les uns les
autres.

Chaque brief cite aussi la **page officielle** de son critère
(`https://accessibilite.numerique.gouv.fr/methode/criteres-et-tests/#11.2` pour le RGAA ; la
page W3C Understanding pour le cœur WCAG). L’URL est toujours imprimée — elle dit d’où vient le
texte embarqué. Que le brief vous *invite* aussi à aller la lire dépend du harness :
`verify --manual` le propose par défaut et le supprime sous CI, où l’arbitre dispose de
Read/Grep/Glob/Edit/Write et d’aucun réseau (`--web` / `--no-web` forcent l’un ou l’autre).

**Une recherche web ne peut lever qu’une ambiguïté de formulation.** Le texte embarqué est le
texte normatif et c’est lui qui décide ; une page que vous avez récupérée ne le contredit
jamais, n’élargit jamais un test, et n’est jamais un `normativeRef` acceptable — seules les
références que liste le brief le sont.

Cherchez un terme défini à part avec `criteria --glossary <term>`.

## Le repli, et qui tranche

Dans un agent de code, les critères de jugement sont arbitrés par l’agent : `verify --manual`
construit la liste de travail, l’agent tranche (directement, ou en répartissant entre des
sous-agents avec `orchestrate`, voir `references/orchestration.md`), et `verify --apply` replie
les verdicts à travers le garde-fou. Le moteur n’exécute aucun modèle qui lui soit propre :
quel que soit l’auteur d’un verdict, celui-ci atteint le même garde-fou `applyAdjudication`, et
un verdict ne peut pas affirmer une conformité que le garde-fou refuse :

| Il renvoie | Le garde-fou |
|---|---|
| `C`/`NA` sans justification | refuse CE critère |
| `C` qui laisse un test sans réponse, `C`/`NA` dont les preuves n’ont pas été collectées | refuse CE critère, en nommant test, page, état et cause |
| `NC` ne citant rien, ou un `file:line` qui ne se résout pas dans la vraie source | le refuse |
| `NC` citant un `normativeRef` appartenant à un autre critère | le refuse |
| `manual` sans raison | le refuse |
| un verdict pour un critère que personne n’a demandé | écarté avant d’atteindre le garde-fou |
| moins de verdicts que de critères (une passe partielle, un lot en échec) | les manquants restent « à évaluer » ; le reste est appliqué |
| tous `manual` avec raisons | **accepte** — c’est une réponse correcte, pas un échec |

**Le repli est fail-closed par VERDICT, pas par FICHIER.** Aucun verdict refusé n’est jamais
appliqué, et un refus coûte son propre critère et rien d’autre : ce critère reste « à évaluer »
en portant le refus comme raison, et chaque verdict qui a fait ses preuves est appliqué. Ce
n’est pas un assouplissement du garde-fou — chaque contrôle ci-dessus est inchangé — c’est un
changement du rayon d’impact, et il a été mesuré : une exécution en CI a rempli correctement 95
verdicts sur 96, un est revenu `null`, et l’ancien repli au niveau fichier a écarté les 96, si
bien qu’un arbitrage à 16 $ a publié « à évaluer » sur toute la grille dans un job qui a
signalé un succès.

Appliquer n’est pas réussir : un repli qui a refusé au moins un critère est **incomplet** et sort
en 1, l’audit partiel étant tout de même écrit. Seul un repli sans aucun refus sort en 0 — un appelant
qui ne lit que le code de sortie ne prend donc jamais 46 critères refusés pour un arbitrage abouti.
Les `manual` avec raison et les critères hors de la liste (`notInWorklist[]`) ne sont pas des refus.

`--strict` rétablit le repli tout-ou-rien pour un appelant qui le veut vraiment (un livrable
validé en une seule passe) ; dans ce cas, un arbitrage rejeté laisse `audit-latest.json` intact.

Tout ce qui est appliqué peut être ENREGISTRÉ avec `--ledger <path>` et rejoué lors d’une
exécution ultérieure sans modèle dans la boucle — voir `references/ci.md`. Des listes limitées à
des pages (`--pages`) s’y ajoutent l’une à l’autre : chaque page garde son dernier verdict, son
auteur et ses preuves, et le critère se ferme quand toutes sont jugées.

Le référentiel est un choix de pipeline, pas une passe de comparaison supplémentaire. Avec
`--standard rgaa`, la liste de travail, les schémas, les identifiants de verdict et le repli
sont exclusivement RGAA ; WCAG reste une plomberie interne de correspondance et n’est pas
arbitré séparément.

**En CI.** Le bot `rgaa-audit` d’iterion transmet la liste de travail de `verify --manual` à des
agents en lecture seule, qui peuvent ouvrir les fichiers cités — la *fonction du lien dans son
contexte* a réellement besoin de la source environnante — puis replie leurs verdicts avec
`verify --apply`. Voir `references/ci.md`.
