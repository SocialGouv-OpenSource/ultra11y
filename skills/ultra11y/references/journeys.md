# Parcours — les chemins utilisateur que vous écrivez, ultra11y les rejoue

`scan` ouvre des pages et n’effectue que des interactions sûres et automatiques. Il ne se connecte
jamais, ne soumet jamais de formulaire, ne parcourt jamais un tunnel. Un **parcours** est cette suite
d’actions, écrite par vous après avoir lu l’application, et rejouée par `journey run` dans le
Playwright local avec l’axe-core épinglé et les sondes en direct. Chaque étape enregistre un état de
page dans `.ultra11y/pages/<journey>-<nn>-<slug>/`, au même format que `scan`, de sorte que chaque état
devient une page auditée de la grille.

```sh
node scripts/ultra11y.mjs journey list
node scripts/ultra11y.mjs journey run --all --keyboard --base-url http://localhost:3000 \
  --merge audits/audit-latest.json --out audits
```

`journey run <name>…` rejoue certains parcours et `--all` les rejoue tous. `--storage-state
<file>` charge une session, et le `storageState` propre à un parcours l’emporte sur elle. `--merge`
replie les états dans l’audit, comme le fait `scan --merge`. La commande sort avec 1 quand un parcours
a échoué.

## Le fichier : `.ultra11y/journeys/<name>.json`

| Clé | |
|---|---|
| `name` | `[a-z0-9-]`, préfixe les ids des étapes |
| `startUrl` | absolue, ou un chemin résolu par rapport à `--base-url` (étape 0) |
| `storageState` | fichier de session Playwright facultatif, relatif à la racine |
| `keyboardOnly` | facultatif, équivaut à `--keyboard` |
| `steps` | `{ action, target?, value?, url?, key?, state?, timeoutMs?, note?, consent?, server? }` |

Actions : `goto` (`url`), `click`, `hover`, `fill` (`value`), `select` (`value`), `check`, `press` (`key` :
`Tab`, `Enter`, `Escape`, `ArrowDown`, avec une cible facultative), `waitFor` et `expect` (`state` :
`visible` par défaut, ou `hidden`, `attached`, `detached`). Une cible est exactement l’une de
`{ "role", "name"?, "exact"? }`, `{ "label" }`, `{ "text" }` ou `{ "css" }`. Préférez le rôle et
l’étiquette : c’est ce que perçoit un utilisateur. Le validateur est strict : une clé inconnue, une
valeur manquante ou une cible ambiguë est une erreur accompagnée de son chemin (`journey list` les
affiche).

**Consentement.** Rien n’est jamais accepté par défaut. L’étape qui répond au gestionnaire de
consentement le déclare : `"consent": "accepted"`, `"refused"` ou `"partial"`. Les états suivants le
portent dans `meta.json` (`consent`). Un bouton du bandeau actionné sans cette déclaration donne
`"unknown"`, et l’annexe demande de préciser.

**Envoi.** Rien n’est envoyé par défaut. Dès que le rejeu agit sur une page (étape ou sonde), tout ce
que la page écrit (POST, PUT, PATCH, DELETE, `sendBeacon`) est retenu, quel que soit le contrôle, même si la
requête part plus tard, et l’annexe nomme chaque requête retenue. La clé `server` d’une étape qui utilise
un contrôle (`click`, `press`, `fill`, `select`, `check`, `hover`) en décide autrement, jusqu’à l’étape
suivante qui en utilise un :

- `"server": { "status": 422, "body": { "errors": … } }` répond sur place, sans rien envoyer : c’est
  ainsi qu’on joue une erreur du serveur. Un `body` objet part en JSON ; un `body` texte sert de page
  quand le formulaire en charge une nouvelle ;
- `"server": "real"` laisse partir la requête. Réservez-la à un environnement de test.

Ce qui part sans rien déclarer :

- **ce qu’une page envoie d’elle-même en se chargeant**, avant toute action sur elle, y compris la page
  ouverte par un lien : beaucoup de pages lisent leurs données par POST. La retenue reprend à la première
  action sur cette page. Si c’est la marche au clavier du rejeu ou une sonde qui y a mené, elle ne cesse pas ;
- **une requête qui lit** : GET, HEAD, et un POST GraphQL dont le corps ne contient que des opérations
  `query`, vers une adresse qui a un segment `graphql` ou `gql`, ou avec un type `application/graphql…`.
  Une requête qui en annonce une autre (`X-HTTP-Method-Override`, `_method`) n’est une lecture que si
  les deux méthodes en sont une : un POST, un PATCH ou un DELETE qui se dit GET est retenu ;
- **une recherche** (formulaire dans une zone `search`, ou dont le seul texte à saisir est de type
  `search` : tous ses champs comptent, masqués, désactivés, rattachés par `form=` ou placés dans un
  composant ; mais le champ de recherche doit être le sien : celui d’un autre formulaire, placé dans
  celui-ci, n’en fait pas une recherche) : le POST vers l’adresse du formulaire, ou vers une adresse qui finit par `search`, `suggest`,
  `autocomplete`, `recherche` ou l’équivalent d’un moteur connu ;
- **la réponse au gestionnaire de consentement**, quand l’étape déclare `consent` : le POST du formulaire
  du bandeau, ou vers une adresse qui parle de consentement (`consent`, `cookie`, `privacy`, `gdpr`,
  `rgpd`, `tcf`, ou le nom d’un gestionnaire connu).

Une recherche ou un consentement ne laisse partir que cela : jamais un PUT, un PATCH ni un DELETE, ni un
brouillon enregistré au même moment, ni le traceur que l’acceptation déclenche. Un brouillon envoyé à
l’adresse même du formulaire de recherche ne peut pas en être distingué. Une recherche envoyée à une autre
adresse est retenue et nommée dans l’annexe : déclarez alors `server`.

Une lecture par POST déclenchée par une action (une liste filtrée, par exemple) est donc retenue : déclarez
`"server": "real"` sur l’étape si l’environnement le permet. Limites : ce que la page envoie pendant qu’on
la quitte est retenu sans pouvoir être nommé ; un WebSocket déjà ouvert n’est pas retenu ; les requêtes
d’un service worker ne le sont qu’avec un Playwright récent.

## Ce que mesure le rejeu

À chaque étape, il exécute axe, les sondes (zoom, reflow, espacement du texte, visibilité du focus,
piège clavier sur l’anneau, survol), et ces observations de parcours :

| Observation | WCAG | RGAA |
|---|---|---|
| Mode clavier : Tab parcourt tout l’ordre et n’atteint jamais le contrôle | 2.1.1 (bloquant) | 7.3 |
| Ni Tab ni Shift+Tab ne permettent de quitter une région | 2.1.2 (bloquant) | 12.9 |
| Focus non déplacé dans une boîte de dialogue ouverte, sorti d’une boîte modale vers la page située derrière, ou non rendu à l’élément qui l’a ouverte | 2.4.3 | 12.8 |
| Tab s’arrête sur un élément que rien n’affiche, même pendant qu’il a le focus (lien d’une diapositive inactive) | 2.4.3 | 12.8 |
| Une erreur affichée après une action, liée à aucun champ (`aria-describedby`, `aria-errormessage`, `<label>`) | 3.3.1 | 11.10 |
| Du texte qui apparaît hors de toute région live après une action | 4.1.3 (mineur) | 7.5 |
| Prendre le focus change de page, ouvre une fenêtre ou envoie le focus ailleurs, sans avertissement à proximité | 3.2.1 | 7.4 |
| Saisir ou choisir une valeur a le même effet, sans avertissement à proximité | 3.2.2 | 7.4 |

Un constat est rangé sur la page où il a été fait. Quand l’action amène une autre page (chargée, ou
dessinée par un script sous une autre adresse), ce qui a été observé avant elle (contrôle hors
d’atteinte, piège, message, erreur) est sur l’état précédent, pas sur la page d’arrivée.

Une action ne vaut que pour la page où elle a été faite : un champ, un formulaire ou un graphique actionné
sur une page ne dit rien de son semblable sur une autre, même dans le même parcours et sous le même `id`.
Elle compte dans tous les états de cette page. Dans une application qui change la requête de son adresse
sans recharger, c’est la même page tant que le premier `h1` (à défaut, le titre) reste, chiffres mis à
part. Un formulaire envoyé à un serveur qui répond sur une autre page compte sur les deux.

Rejouer un parcours retire d’abord les états de son rejeu précédent, et seulement les fichiers que le
moteur écrit : une note posée à côté reste. Si le rejeu ne peut pas démarrer (pas de `--base-url`,
session absente), ces états sont retirés quand même, et l’annexe le dit.

Les arrêts de Tab sont enregistrés dans l’ordre, à chaque étape, dans `probes.json` (`tabStops`) : on
compare ainsi l’ordre de tabulation avant et après un changement de diapositive. `dynamic.md` dit ce
que chaque arrêt mesure.

La fenêtre est rétrécie à 320px sur l’état que l’étape a construit, boîte de dialogue ouverte
comprise, et `screen-320.png` montre cet état. Si le rétrécissement ferme la boîte, le rejeu la rouvre
par le contrôle qui l’avait ouverte (jamais par un bouton d’envoi ni par un lien vers une autre page) ;
à défaut, la mesure est consignée comme non faite. Si la page la referme encore en retrouvant sa taille,
les défauts trouvés restent et l’état est incomplet.

En mode clavier, `click`, `check`, `fill` et `select` atteignent d’abord leur cible avec Tab (et
Shift+Tab, et les flèches dans un groupe de boutons radio, d’onglets ou un menu), puis appuient sur Entrée ou Espace, ou saisissent le texte. Les arrêts internes
d’un champ de date ou d’heure ne sont pas un piège. Chaque étape enregistre l’ordre
de focus qu’elle a parcouru. Un contrôle qui ne peut pas être atteint est un constat. L’étape est alors
jouée avec le pointeur, pour que le reste du parcours soit quand même mesuré, et l’annexe le signale.
Si la page redessine le contrôle pendant que Tab s’en approche, rien n’est conclu : l’annexe dit que
l’accès au clavier n’a pas été mesuré.

Dans un groupe de boutons radio, la flèche qui atteint l’option demandée la choisit : ce que la page fait
alors (message, changement de page) est consigné comme l’effet du choix. Les options traversées avant elle
ne sont pas des choix de l’étape : le rejeu attend la fin de ce qu’elles déclenchent et ne le consigne pas.

### Les boîtes de dialogue

Dès qu’une étape ouvre une boîte de dialogue, le rejeu la parcourt avec Tab puis Maj+Tab. Chaque étape
qui l’ouvre, la ferme ou échoue à la fermer est consignée dans `probes.json` (`dialogs`) et dans
l’annexe H : l’action, où était le focus avant, où il est après, les arrêts de Tab, la sortie
éventuelle vers la page située derrière. Les trois critères 7.3, 12.8 et 12.9 reçoivent ce récit en
une seule preuve. Écrivez donc les étapes : ouvrir par le vrai bouton, `press Escape`, rouvrir au
besoin, actionner le bouton de fermeture.

Ce qui n’est **pas** un défaut :

- **Échap qui ne ferme pas.** Aucun test du RGAA ne l’exige. 12.9.1 demande de pouvoir atteindre
  l’élément suivant ou précédent avec Tab, ou que l’utilisateur soit « informé d’un mécanisme
  fonctionnel ». Un bouton de fermeture que Tab atteint suffit.
- **Le focus gardé par une boîte modale ouverte.** La méthodologie de 12.8.1 le prévoit : « l’ordre de
  tabulation dans une fenêtre modale ne doit considérer que les éléments d’interface présents au sein
  de cette fenêtre ».
  Restent des défauts dans la boîte : un contrôle que Tab n’atteint jamais (7.3), et un champ qui garde
  Tab pour lui alors que la boîte a d’autres contrôles (12.9).
- **Une boîte non modale** (ni `showModal()`, ni `aria-modal="true"`) dont Tab sort, ou dans laquelle il
  entre à l’appui suivant.

Ce qui est un **manque de couverture** : une boîte que le parcours n’arrive pas à ouvrir (étape en
échec), un parcours au clavier interrompu (12.8 ne peut pas être déclaré conforme sur cet état), ou une
boîte qui se referme pendant les sondes : aucune de leurs mesures n’est alors créditée à cet état.

Derrière un `<dialog>` ouvert par `showModal()`, la page est inerte : la capture le consigne
(`meta.json`, `modals`) et l’audit sait que rien n’y est exposé. Une capture plus ancienne ne le dit
pas, et l’exposition de ce qui est derrière reste inconnue.

### Les changements de contexte

Autour de chaque action, le rejeu consigne dans `probes.json` (`contexts`) et dans l’annexe H : le geste
(focus, saisie, choix, activation explicite), le contrôle, l’adresse, le titre et le focus avant puis
après, la fenêtre ouverte, et le texte voisin qui annonce le changement s’il y en a un. L’observation
est rangée sur l’état où se trouve le contrôle, donc sur la page quittée quand l’action en charge une
autre.

Le glossaire du RGAA nomme quatre changements de contexte : « l’ouverture d’une nouvelle fenêtre, le
déplacement du focus sur un composant différent, le déplacement vers une nouvelle page » et « la
réorganisation significative du contenu ». Les trois premiers se mesurent. Provoqués par le focus, la
saisie ou le choix, sans texte qui prévienne, ils donnent un candidat à 7.4.1 : l’avertissement peut
être écrit ailleurs, c’est à vous de le lire. La réorganisation du contenu reste une piste à juger.

Ce qui n’est **pas** un défaut de 7.4 :

- **Une recherche envoyée** par son bouton, par un lien ou par Entrée : l’utilisateur l’a demandée.
- **Une liste mise à jour sur place**, même si l’adresse suit la saisie : « un changement de contenu
  n’est pas toujours un changement de contexte ». Savoir si la mise à jour est annoncée relève de 7.5.

Ce qui est un **manque de couverture** : un champ auquel aucune étape n’a donné de valeur. Dès qu’un
script peut l’écouter, 7.4 ne peut pas être déclaré conforme sur cette page, et le refus nomme le champ.
Écrivez donc une étape `fill`, `select` ou `check` par champ (un bouton radio vaut pour son groupe),
avant d’envoyer le formulaire.

### Les messages de statut

Après chaque action, le rejeu consigne les textes qui apparaissent (`contexts[].messages`) : le texte
rendu, le moment, la région live qui l’entoure et si elle existait avant l’action, sa présence dans
l’arbre d’accessibilité, le champ auquel il est lié, le focus déplacé dessus. Il attend jusqu’à 3 s la
réponse des requêtes que l’action a lancées ; au-delà, l’annexe dit que la suite n’a pas été vue. Un
« Chargement… » remplacé par « 3 résultats » donne deux messages.

7.5 pose trois questions distinctes, avec les équivalents de la note technique :

| Test | Le message | Attendu |
|---|---|---|
| 7.5.1 | résultat, réussite, état | `role="status"`, ou `aria-live="polite"` et `aria-atomic="true"` |
| 7.5.2 | suggestion, erreur | `role="alert"`, ou `aria-live="assertive"` et `aria-atomic="true"` |
| 7.5.3 | progression | `role="log"`, `"progressbar"` ou `"status"`, ou `aria-live="polite"` |

La nature du message est devinée d’après ses mots : elle oriente, elle ne tranche pas. Un message hors
de toute région live est un candidat. Ce qui ne prouve **rien** : une région live vide, jamais mise à jour,
ou dont seul un attribut a changé. Un test de 7.5 n’est déclaré conforme que si un message de sa nature a été observé dans une
capture citée ; sinon, déclenchez-le ou déclarez le test non applicable avec son motif. Un texte dont
les mots ne disent pas la nature (« Paris ») est consigné et montré au juge, mais ne prouve aucun des
trois tests et n’est jamais reproché au site. Si vous savez ce qu’il annonce, un auditeur nommé peut
conclure : verdict `decidedBy: "human"`, avec ce qu’il a constaté dans `complementaryEvidence`. Un message qui
reçoit le focus est un changement de contexte, pas un message de statut. C’est aussi le cas quand le focus
va sur la boîte qui le contient, si ce que l’action vient d’y afficher fait au moins la moitié de son texte :
pas sur un formulaire, la zone principale ou une liste de résultats. Un message présent dans
l’arbre d’accessibilité est exposé, pas forcément restitué : seul un lecteur d’écran réel le dit, par
exemple pour une région insérée en même temps que son texte.

### Les erreurs de saisie

Un formulaire n’est jugé en 11.10 et 11.11 que s’il a refusé une saisie. Écrivez trois scénarios :
champ obligatoire laissé vide, format invalide, erreur du serveur (`server`). Autour de chaque
activation, le rejeu consigne par champ (`contexts[].form`) ce qu’il disait au repos (attribut, texte,
consigne), puis ce qu’il dit après (`aria-invalid`, texte et lien de ce texte avec le champ, message du
navigateur, focus, ou simple changement d’aspect). Une consigne liée au champ mais masquée, et qui le
reste, n’est pas une erreur affichée. Un texte déjà dans la page, masqué, que montre une action qui
n’envoie rien (focus, sortie du champ, bouton d’aide) est consigné comme une aide (`revealed`) : il ne
vaut un refus que si le champ est marqué en erreur ou si ses mots le disent. Une erreur qui apparaît
quand on quitte le champ est consignée à l’étape qui le quitte (`press` Tab, clic ou saisie dans un autre
champ du même formulaire), pour le champ quitté : ne terminez pas un scénario sur la saisie. Une erreur
qui reste affichée pendant qu’on corrige les champs n’est pas comptée une seconde fois. Un champ que la
page vide ou redessine en le refusant est jugé sur ce qui a été envoyé, par un bouton ou par Entrée, pas sur
le nouveau champ vide. Redessiné, il est
retrouvé par son `name`, à défaut son `id`, s’il est le seul du formulaire à le porter. Sinon il est
consigné sans scénario (`unmatched`), et ne prouve ni le champ vide ni la valeur refusée.

Cette erreur peut s’afficher loin du champ : un résumé en haut du formulaire, un encart, une notification.
Si elle ne nomme aucun champ et que le champ quitté n’en a pas d’autre, le rejeu consigne le message, le
moment et le champ quitté (`left`), et le fait que rien ne les lie. Ce n’est ni une NC ni un scénario joué :
au juge de dire s’il s’agit d’une erreur de ce champ et si elle permet de l’identifier. D’ici là, 11.10 n’est
rendu ni conforme ni non applicable, et 7.5 pas davantage, sauf un C quand le message est exposé comme le
demande 7.5.2. Seul un auditeur qui dit ce qu’il a constaté (`complementaryEvidence`) peut passer outre. Un
bandeau de cookies, un compteur, un brouillon enregistré ou une panne du service ne sont pas retenus : ce tri
se fait sur les mots.

| Test | Preuve exigée pour un C |
|---|---|
| 11.10.1, 11.10.2, 11.10.5 | l’état au repos du champ |
| 11.10.3, 11.10.4 | un champ obligatoire laissé vide et refusé |
| 11.10.6, 11.10.7 | une valeur refusée |
| 11.11.1, 11.11.2 | une valeur refusée ; un champ vide suffit si aucun champ n’attend de format |

Chaque formulaire de la page qui peut refuser une saisie doit l’avoir fait une fois : sinon les deux
critères restent ouverts, et le refus nomme le formulaire. Un formulaire répond des champs qui lui
appartiennent, y compris ceux que `form=` lui rattache. Seule une recherche, au sens ci-dessus, est
dispensée : un formulaire qui a un champ de recherche et d’autres champs à remplir ne l’est pas. Le juge et l’annexe H listent les scénarios
joués et non joués, page par page. Un service en panne, une requête retenue ou sans réponse ne sont jamais des
non-conformités.

### Les graphiques interactifs

Trois usages, à ne pas confondre : un dessin décoratif (`aria-hidden`) est ignoré, une image informative
sans fonction relève du thème 1, un graphique qu’on consulte (points, infobulles, zoom, carte, cadre
d’un service de graphiques) relève de 4.8, 4.12 et 4.13. Sur un graphique interactif, écrivez :

1. `hover` sur un point : l’infobulle que montre le pointeur est consignée (`contexts[].reveals`) ;
2. `click` sur le même point, en mode clavier : Tab l’atteint-il, et que se passe-t-il ensuite ;
3. `click` sur le lien ou le bouton voisin qui ouvre l’alternative.

Tant qu’aucune partie n’a été actionnée, 4.12 et 4.13 ne peuvent pas être déclarés conformes. 4.8 demande
que l’alternative ait été vue : affichée à côté dans un état capturé, ouverte par son lien ou son bouton et
affichée dans un état capturé, ou sur une page présente parmi les captures. Un bouton actionné qui n’affiche
rien ne prouve rien, un tableau voisin resté masqué non plus, et actionner le graphique n’en dit rien. Le refus nomme le graphique. Le
survol ne compte pas comme une action. Le contenu d’un cadre (`<iframe>`) n’est pas dans la capture :
ouvrez son adresse, ou laissez ces tests à un humain. Ce qu’un vrai lecteur d’écran restitue n’est pas
testé ici.

**Valeurs saisies.** Les valeurs des étapes `fill` ne sont recopiées ni dans les libellés, ni dans les ids,
ni dans les notes, ni dans les textes relevés : elles y sont remplacées par « … », mot entier, sans tenir
compte de la casse. Une valeur d’un ou deux caractères est aussi un mot ordinaire (« 12 résultats ») : elle
n’est remplacée que seule entre guillemets. L’option d’un `select` est un texte de la page et reste écrite.
Ce qui est capturé brut peut en contenir : `dom.html`, `axtree.json`, `sr.json`, les extraits d’axe, les
copies d’écran et les adresses. N’utilisez que des valeurs de test.

**Honnêteté.** Une page remplacée par une autre pendant sa capture est capturée une seconde fois. Si cela
recommence, l’état est gardé comme incomplet, avec le motif : rien n’y mélange deux pages. Une étape dont le localisateur ne correspond à rien, dont la navigation échoue ou
aboutit ailleurs, ou qui dépasse son délai arrête son parcours, avec le motif. Les étapes suivantes
sont `not run`. L’annexe H liste chaque parcours et chaque étape : effectuée, en échec (avec le motif)
ou non exécutée. Un fichier de parcours qui n’a jamais été rejoué est listé aussi.

## Exemple — connexion, clavier uniquement

```json
{
  "name": "connexion",
  "startUrl": "/connexion",
  "keyboardOnly": true,
  "steps": [
    { "action": "fill", "target": { "label": "Adresse électronique" }, "value": "test@example.org" },
    { "action": "fill", "target": { "label": "Mot de passe" }, "value": "pas-le-bon" },
    { "action": "click", "target": { "role": "button", "name": "Se connecter" }, "server": { "status": 401, "body": { "error": "Identifiants incorrects" } } },
    { "action": "expect", "target": { "text": "Identifiants incorrects" } },
    { "action": "fill", "target": { "label": "Mot de passe" }, "value": "motdepasse-de-test" },
    { "action": "click", "target": { "role": "button", "name": "Se connecter" }, "server": "real" },
    { "action": "expect", "target": { "role": "heading", "name": "Tableau de bord" } }
  ]
}
```

## Exemple — une modale et un menu

```json
{
  "name": "aide",
  "startUrl": "/",
  "keyboardOnly": true,
  "steps": [
    { "action": "click", "target": { "role": "button", "name": "Menu" } },
    { "action": "expect", "target": { "role": "link", "name": "Contact" } },
    { "action": "press", "key": "Escape" },
    { "action": "click", "target": { "role": "button", "name": "Aide" } },
    { "action": "expect", "target": { "role": "dialog", "name": "Aide" } },
    { "action": "press", "key": "Escape", "note": "recorded, not required" },
    { "action": "click", "target": { "role": "button", "name": "Aide" } },
    { "action": "click", "target": { "role": "button", "name": "Fermer" }, "note": "focus must return to « Aide »" }
  ]
}
```

Utilisez uniquement des comptes de test et des valeurs synthétiques. Ne mettez jamais un vrai
identifiant dans un fichier de parcours : commitez le fichier, pas une session. Passez la session avec
`--storage-state`.
