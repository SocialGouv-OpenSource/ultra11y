# Les garde-fous `check` et `verify`

Deux niveaux d’assurance avant de livrer un rapport, plus la liste de travail d’arbitrage par l’agent.

## `check` — intégrité structurelle

```
node scripts/ultra11y.mjs check --report audits/rgaa-YYYY-MM-DD.md
```
Passez le rapport lui-même ; l’annexe technique vers laquelle il pointe (`annexe-technique-…md` /
`technical-annex-…md`, même répertoire) est lue avec lui, et une annexe manquante, vide ou
d’un autre rapport est refusée (exit 2). Le rapport porte l’empreinte de l’annexe écrite avec lui : une
annexe échangée ou modifiée est refusée, sur les deux fichiers comme sur le document qui les réunit (les
fins de ligne ne comptent pas). Un rapport écrit avant cette empreinte ne peut pas être rattaché à son
annexe : régénérez-le. Échoue (code non nul) si : l’une des 5 sections manque, un id de critère cité n’existe pas dans le
référentiel actif, un critère `NA` n’a pas de justification, ou si un taux ou un niveau de conformité est publié, où que ce soit
dans le document, sans que chaque critère ait été décidé par un auditeur nommé (voir
`references/methodology.md`). L’absence de taux est la forme normale d’un diagnostic. Passez
`--in <audit.json>` pour juger la validation sur l’audit lui-même plutôt que sur la colonne
« Décidé par » de l’annexe. C’est
la protection de base contre les hallucinations. `--quiet` n’émet que le code de sortie ; `--json` la
liste structurée des problèmes. Pour le rapport d’un pack national, ajoutez `--standard <pack>` pour
que la bonne grammaire d’ids / le bon registre soit validé.

#### Un document ne peut pas se contredire

Grille, titres de section, compteurs, détails, tickets et exports viennent tous de la même projection
finale des verdicts. `check` relit le document produit et échoue dès que deux de ses affirmations ne
peuvent pas être vraies ensemble :

- le détail présente un critère avec un autre statut que la grille, ou la grille porte une NC
  qu’aucune section ne présente ;
- un compteur ne correspond pas à ce qu’il compte : occurrences annoncées et listées, critères par
  priorité, tableau du résumé ;
- une non-conformité n’a ni occurrence ni justification. Une NC **de portée globale** (aucun élément à
  désigner) affiche sa justification et sa portée, jamais « 0 occurrence » ;
- la synthèse ne s’additionne pas. Dans le tableau, NA est inclus dans C ; dans la phrase
  « X conforme(s) · Y non conforme(s) · Z non applicable(s) · W à évaluer », les quatre nombres sont
  disjoints et leur somme est le nombre de critères.

Un critère est reconnu là où un rapport en cite un : en tête d’un titre, d’une puce ou d’une cellule,
sur une ligne « Critère », ou nommé comme tel (« RGAA 8.3 — … »). Un numéro de version dans une phrase,
le nom d’une page ou un texte cité de la page n’en est pas un.

Le contrôle porte sur le rapport Markdown et son annexe, sur `pages --format report`, et sur les
versions HTML (`check --report <rapport>.html`, où l’obligation des 5 sections ne s’applique pas). Avec
`--in <audit.json>`, les statuts et les occurrences du rapport sont aussi comparés à ceux de l’audit :
quelles occurrences, sur quelle page ou quel état, et où en est chaque page dans les tableaux du rapport.
Reformuler un constat ou renommer une page dans le rapport ne le fait pas refuser. Et chaque fiche de page à ceux de sa propre page : `pages --format report` écrit dans chaque fiche de quelle
page elle est (`<!-- ultra11y:page id="…" -->`). Une fiche écrite avant ce repère est à régénérer.

Un constat retiré par la contre-vérification, ou remplacé par un verdict ultérieur, ne compte plus nulle
part. L’annexe technique le garde dans sa section « Constats retirés — historique », avec le motif.

### Garde-fou sémantique — `check --report … --semantic`

```
node scripts/ultra11y.mjs check --report audits/rgaa-YYYY-MM-DD.md --semantic [--verdicts VERIFY.todo.json]
```
Échoue **fermé** s’il n’y a aucun artefact de verdicts arbitrés (jamais vert-mais-inactif), relance le
contrôle de couverture **sans plafond**, et ré-ancre chaque verdict retenu contre la source citée.
Avec `--in <audit.json>`, les conformités que l’audit revendique doivent être couvertes aussi, comme
pour `verify --apply` et le bilan : un artefact produit avec `--no-conformities` ne suffit plus.
`--verdicts` pointe vers l’artefact (par défaut `VERIFY.todo.json` à côté du rapport). Donnez le rapport
**Markdown** : ses affirmations ne se lisent pas dans la version HTML, que ce garde-fou et `verify`
refusent. Un `file` qui
est une URL servie (un constat rendu dont la page n’a aucune capture `.ultra11y/pages` rattachée à la
source) n’est pas un chemin à rouvrir : il est ignoré comme `stdin`, jamais rapporté comme
« cited file not found ».

### Garde-fou d’applicabilité — `check --report … --standard rgaa --in audit.json`

```
node scripts/ultra11y.mjs check --report audits/rgaa-YYYY-MM-DD.md --standard rgaa --in audit.json
```
Redérive la vue du pack à partir de l’audit et échoue sur toute NC **sur- ou sous-projetée** — le
garde-fou d’applicabilité RGAA, pour qu’un rapport de pack ne puisse ni perdre ni inventer un critère
par rapport au cœur WCAG.

## `verify` — vérification contradictoire des non-conformités

```
node scripts/ultra11y.mjs verify --report audits/rgaa-YYYY-MM-DD.md --semantic
```
Génère une **liste de travail** `VERIFY.md` + `VERIFY.todo.json` : une entrée par non-conformité
(critère ↔ `file:line` ↔ affirmation citée, ou, pour une NC de tout le site, son test `siteWide` et les
pages où l’élément manquant a été cherché, dans `citations[]`), et — par défaut — une par conformité ou
« non applicable » revendiqué par l’agent (`kind: "c"`, avec ses `citations[]`). Quand le critère
reste NC ou « à évaluer » alors que des pages y sont déclarées C ou NA (`pages`), chacune est une
entrée, qui porte sa page (`page`). `--max-verify`
plafonne les non-conformités (40 par défaut) ; la moitié conformités n’est pas plafonnée sauf si
`--max-verify` est donné, parce qu’une contre-vérification écourtée laisse chaque affirmation
au-delà du plafond continuer à compter comme conforme. Tout ce qu’un plafond écarte est nommé sur
stderr et fait échouer `--apply` comme « missing » ; `--max-verify 0` supprime le plafond.
`VERIFY.todo.json` est un simple tableau JSON d’entrées (contrairement à `ADJUDICATE.todo.json`, un
objet avec `items`).

**Deux constats du même élément sont deux affirmations.** Chaque non-conformité porte l’`id` de son
constat, écrit dans l’annexe du rapport et les fiches de page en commentaire au bout de sa ligne :
gardez-le. Chacun attend sa réponse, et `--prune` ne retire que celui qui est réfuté, de l’audit comme
du registre. L’`id` d’un constat arbitré finit par une empreinte de l’élément cité (`f-…-…`) : deux
éléments d’une même ligne ont chacun le leur. Un verdict sans `id`, ou avec un `id` écrit avant cette
empreinte, vaut quand il ne peut désigner qu’un constat ; s’il en désigne plusieurs, il ne couvre ni ne
retire aucun d’eux, et `--apply` échoue : régénérez le rapport, puis la liste.

**Générez et appliquez avec le même contexte.** Les conformités revendiquées viennent de
`--in <audit.json>` (l’audit dont provient le rapport), sinon de `--conformities <file>`, sinon du
registre du référentiel dans le répertoire courant. Sans aucun d’eux, seules les non-conformités sont
mises à l’épreuve — la génération avertit, et un `--apply` vert dit qu’il n’a couvert que les
non-conformités. Le contexte de la liste est enregistré à côté d’elle dans `VERIFY.context.json`
(audit, référentiel, source de conformités, ce qu’un plafond a écarté), de sorte que lorsque `--apply`
trouve des affirmations « missing », il distingue un plafond (`--max-verify 0` le corrige) d’une liste
construite à partir d’une autre source d’affirmations (régénérez-la avec les
`--in`/`--standard`/`--conformities` de l’application ; lever un plafond qui ne s’est jamais appliqué
ne change rien). `--no-conformities` et `--max-verify` restent disponibles, et produisent une
contre-vérification partielle. Pour chaque entrée, ouvrez le code cité et attribuez un verdict dans
`VERIFY.todo.json` :

- `supported` — la non-conformité est réelle ;
- `partial` — réelle mais le critère / la formulation est imprécis ;
- `refuted` — fausse (l’élément cité est en réalité conforme) ;
- `unsupported` — l’élément cité ne suffit pas pour décider.

Une entrée `siteWide` ne désigne aucun élément : ouvrez chacune de ses `citations`. Une page qui porte
l’élément déclaré absent la réfute ; `--prune` renvoie alors le critère à « à évaluer ».

Le fichier de verdicts ne porte que des réponses. Ce qu’une entrée cite, et si elle peut ne rien citer, est
relu dans le rapport et l’audit, jamais dans ce fichier.

Une entrée peut porter `normativeTreatment` : la décision du référentiel sur ce critère, déjà
tranchée et datée (8.1 et 8.2, que WCAG traite autrement). Appliquez-la telle quelle ; un écart avec
WCAG n’est jamais un motif de réfutation.

En mode `--semantic`, confirmez explicitement que l’extrait cité **étaye** la non-conformité. L’étape
de génération de la liste de travail accepte aussi `--json` (émet `{mdPath, todoPath, count, items}`
pour qu’un agent puisse remplir les verdicts en mémoire). **Traitez en priorité les constats
`preliminary`** (source SFC / bibliothèque, voir `references/false-positives.md`) : réfutez ceux que
le DOM rendu dément. Puis appliquez le garde-fou :
```
node scripts/ultra11y.mjs verify --apply VERIFY.todo.json --report audits/rgaa-YYYY-MM-DD.md --in audit.json
```
Le garde-fou échoue (code non nul) si une entrée est `refuted`, `unsupported` ou non arbitrée. Chaque
affirmation retenue est aussi ré-ancrée contre la source citée. Une conformité est ancrée comme le fold
l’a ancrée : une citation qui est l’une des ancres collectées pour son critère se rabat sur cette
ancre (le moteur a lu son extrait dans le fichier), donc une ressaisie que le fold a acceptée à
`verify --apply <adjudication>` n’est pas refusée à nouveau lors de la contre-vérification — passez
`--in <audit.json>` pour que la collecte puisse être redérivée ; une citation qui n’est PAS l’une des
ancres du critère doit toujours correspondre littéralement à la source. Objectif : aucune
non-conformité fabriquée ne survit jusqu’au rapport final, et aucune conformité acceptée n’est
re-réfutée un garde-fou plus loin.

**Un avis favorable ne remplace pas une preuve.** À l’application, chaque conformité est confrontée
au diagnostic de collecte par la même porte que le repli. Une affirmation que les preuves
collectées n’étayent pas devient `unsupported`, quel que soit l’avis du relecteur, avec ses motifs
dans `refusals` ; `--prune` renvoie son critère à « à évaluer ». `check --in <audit.json>` refuse de
même un audit qui porte un tel verdict : un registre ou un audit d’avant cette règle, dont les `C`
ne nomment pas leurs tests, est à arbitrer de nouveau. Les captures doivent être présentes là où
la commande tourne.

**Une conformité réfutée quitte aussi les grilles par page.** `--prune` retire les verdicts de page
(`pages`) que la réfutation concerne : ceux des pages qui portent la preuve réfutée, y compris les
pages où le même contenu est rendu à l’identique, et la page dont un état de parcours la porte. Une
preuve qu’aucune page ne déclare, une affirmation sans citation ou une conformité jamais mise à
l’épreuve les concerne toutes. Les autres pages gardent le verdict rendu sur leurs propres preuves,
et une non-conformité établie sur une page tient : tant qu’il en reste une, le critère reste NC. Sous
un critère NC ou « à évaluer », seule la page réfutée perd son verdict. Le
critère repasse sinon « à évaluer » et le motif de chaque retrait est dans `refusals` (cause
`refuted` ou `untried`, page, note du relecteur), repris en annexe technique. Avec `--ledger`, le
registre est réparé de la même façon, donc un rejeu ne ramène rien de ce qui a été retiré.

**Le « non applicable » d’un agent passe aussi en contre-vérification.** Un NA valide un critère
(l’audit le replie en `C`, et le taux le compte comme conforme), donc la liste de travail le porte
comme n’importe quelle conformité revendiquée. Quand il ne cite rien — le cas habituel : rien n’a été
collecté pour le critère — l’item est marqué `uncited` et pose à la place la question au niveau du
périmètre : n’y a-t-il VRAIMENT rien, sur les pages auditées, qui relève du critère ? Une collecte vide
n’est pas une preuve : une page avec du contenu a toujours un ordre de lecture (RGAA 10.11, 10.12,
13.9), un ordre de tabulation (12.8) et un balisage à valider (8.2). Réfuté ou non étayé, le critère
revient à « à évaluer ». Le seul NA qui n’est PAS mis à l’épreuve est celui que le fold d’absence du
moteur prouve déjà — chaque sujet du critère est une espèce d’élément (`<img>`, `<table>`, un contrôle
de formulaire…) et aucune n’existe nulle part dans le périmètre.

**Ce que la seconde lecture a tranché n’est pas redemandé.** Après un `verify --judge` replié
(`references/judgment.md`), la liste arrive avec ces affirmations déjà remplies, le motif du juge en
note. Une non-conformité du moteur qu’il conteste y est `refuted` : elle tient, et le garde-fou reste
rouge tant que la règle n’est pas corrigée ou qu’un humain n’a pas tranché.

### Le bilan de contre-vérification — `verify --summary`

```
node scripts/ultra11y.mjs verify --summary --verdicts VERIFY.filled.json --report audits/rgaa-YYYY-MM-DD.md \
  --in audit.json --standard rgaa [--pruned pruned/audit-latest.json] [--out <dir>] [--json]
```
Écrit `TRIAL.md` (ou les mêmes données en JSON sur stdout) : le bilan d’une contre-vérification, **en
lecture seule**. Il nomme l’audit, les verdicts, le rapport et l’audit élagué à partir desquels il a
été construit (chemin, date, sha256), puis sépare :

- **la couverture** — les affirmations attendues de ce rapport et de cet audit `--in`, couvertes,
  manquantes et *étrangères* (des verdicts pour des affirmations que cet audit ne fait pas : une liste
  tirée d’un autre audit) ;
- **les verdicts**, comptés en affirmations par type (non-conformité / conformité revendiquée) —
  `supported`, `partial`, `refuted`, `unsupported`, vides, invalides, manquants — avec les critères
  distincts à part ;
- **les constats confirmés** (`supported`/`partial`), chacun avec sa note ;
- **les retraits appliqués** — un jugement d’agent que `--prune` a retiré, montré comme appliqué
  seulement quand l’audit `--pruned` ne le porte plus ; sans `--pruned`, chaque retrait est listé comme
  *non constaté appliqué* ;
- **les décisions du moteur contestées — non résolues** (`skippedEngine`) : `--prune` les laisse
  volontairement dans l’audit et le rapport ; le bilan ne les transforme jamais en conformité ni en
  constat confirmé ;
- les affirmations **jamais mises à l’épreuve** ;
- **le garde-fou sémantique** (`check --semantic` sur ce rapport et ces verdicts) **séparément de**
  l’application des verdicts (`verify --apply … --prune` accepté ou refusé).

Le titre dit « counter-review run — audit NOT validated » tant que le garde-fou n’est pas vert sans
rien de manquant, d’étranger ou de contesté. Les trois entrées sont obligatoires — aucun registre ni
aucun `VERIFY.todo.json` à côté du rapport n’est jamais repris automatiquement — et la commande sort
avec 0 une fois le bilan écrit : c’est un rapport, `check --semantic` reste le garde-fou.

## `verify --manual` — arbitrer les critères résiduels (jugement / besoin de rendu)

L’**agent IA** décide lui-même des critères `manual`, sous garde-fou. Lancez depuis le cwd de l’audit
(la collecte relit les fichiers source audités) :
```
node scripts/ultra11y.mjs verify --report audits/rgaa-YYYY-MM-DD.md --in audit.json --manual --out .
```
Cela émet une **liste de travail d’ARBITRAGE** — `ADJUDICATE.todo.json` + `ADJUDICATE.md`, un item par
critère résiduel, préchargé avec les preuves collectées par le moteur (l’`alt` de chaque image, le
texte + contexte de chaque lien, les paires de couleurs littérales, les étiquettes des contrôles, le
plan des titres, l’état ARIA, `tabindex`, les changements de langue). Remplissez le `verdict` de chaque
item (provenance `decidedBy: "agent"` enregistrée) :

- `C` / `NA` — avec une `justification` tirée des preuves ; un `C` répond de chaque test numéroté
  (`citations[].tests`, ou `testsNotApplicable` avec le motif) ;
- `NC` — avec ≥1 constat **ancrable** (`file`/`line`/`message`/`snippet`) ;
- `manual` — avec un `reason` : `"needs-rendered-dom"` (décider via `scan`) ou `"undecidable"`.

Repliez les verdicts en mode FAIL-CLOSED (en cas de doute, refuser) :
```
node scripts/ultra11y.mjs verify --apply ADJUDICATE.todo.json --in audit.json --out .
```
Il rejette un verdict nul, un `C`/`NA` sans `justification` ou dont les preuves n’ont pas été
collectées (`references/judgment.md`, « Ce qu’un `C` ou un `NA` doit prouver » ; motifs dans
`refusals[]` sous `--json`), un `NC` sans constat ancrable, un
`manual` sans `reason`, ou tout critère résiduel non couvert. Un critère ouvert que le fichier ne
mentionne pas du tout n’est pas un refus — rien n’a été proposé — et il est nommé à part dans
`notInWorklist[]` (« hors de la liste ») : replier un lot de 11 critères sur 46 rapporte
`rejected: 0, notInWorklist: [35 ids]`, jamais « 35 rejetés ». Il reste « à évaluer » sans faire
échouer le repli (code 0) ; `--strict` refuse toujours sur lui. Un verdict pour un critère
qui n’est plus ouvert — un critère qu’un fold précédent a déjà décidé — est de même refusé nommément
(« not open for adjudication »), jamais réappliqué : replier à nouveau le même fichier sur l’audit
réécrit répond `ok: false` avec ce critère dans `rejectedCriteria[]`.

**Code de sortie.** 0 seulement quand le garde-fou n’a rien refusé. Dès qu’un critère est refusé,
le repli est **incomplet** et sort en 1 — même si le reste a atterri : l’audit partiel est écrit
(`auditPath`), les critères refusés restent « à évaluer », `ok: false`, et une dernière ligne
`✗ Repli incomplet : N critère(s) refusé(s) par la porte…` le dit. Un verdict `manual` (indécidable,
nommé plus tard sous `check --allow-undecided`) n’est pas un refus. Chaque ligne de refus commence
par `criterion <id>:` — `criterion <id>, page <id>:` pour un verdict de page —, y compris
« cited snippet not found in … ». 2 reste l’usage / entrée invalide, y compris un `--ledger` illisible ou
d’un autre référentiel : il est laissé tel quel et rien n’est replié. Les `NC` de l’agent deviennent de
vrais constats `agent:<sc>` qui se réaffichent dans le §2 du rapport et réintègrent la liste de travail
de vérification ; `report`/`prd` se réaffichent avec les statuts arbitrés ; le §5 se réduit aux seuls
items encore `manual`. Un verdict `manual` — ou un trou de couverture — sur un critère que le moteur
avait provisoirement clos faute de sujet reste uniquement dans le §5 : il n’est jamais compté dans la
colonne NA, qui reste un sous-ensemble des C du §3.

### Le verdict d’un auditeur humain — `decidedBy: "human"`

Un auditeur humain nommé arbitre via la **même liste de travail** : sur chaque item sur lequel il
statue, il définit `"decidedBy": "human"` et `"auditor": { "name": "Jeanne Dupont", "organisation": "Access42" }`
(`organisation` facultatif) à côté du verdict. Le fold applique le **même garde-fou** — un `C` humain
cite les preuves collectées, un `NC` humain porte des constats ancrables ; un nom n’est pas une
preuve, mais il peut dire dans `complementaryEvidence` ce qu’il a constaté au-delà de la collecte — et refuse un verdict humain sans `auditor.name` (un nom contient au moins une lettre, dans
n’importe quelle écriture : « - » ou « ? » ne nomment personne), ou tout `decidedBy` autre que `agent` /
`human`. Un verdict qui atterrit est enregistré comme `decidedBy: "human"` avec son `auditor` dans
l’audit, le document du pack et le registre des verdicts (`--ledger` ; un rejeu restaure les deux), et :

- est le seul à pouvoir valider un critère : le taux et le niveau ne sont publiés que lorsque toute
  la grille l’est ainsi ; il reste hors du taux **automatique** (un jugement, pas une mesure) ;
- se lit « auditeur (Jeanne Dupont, Access42) » dans la colonne « Décidé par » du rapport (jamais
  « IA »), a sa propre liste dans le §3 et son propre compte dans la ligne de provenance de l’annexe,
  et est marqué `C†` (celui de l’agent est `C*`) dans la grille par page et les fiches de page ;
- n’est **pas** soumis à la contre-vérification automatique : la liste de travail de conformités de
  `verify --report` ne met à l’épreuve que les conformités de l’agent (un auditeur nommé est le second
  lecteur), et un réfutateur qui retire quand même un verdict humain voit ce verdict maintenu par
  `--prune`, qui le signale.

Un verdict de page (`pages`) est de qui a rendu celui du critère : un `decidedBy: "human"` ou un
`auditor` écrit sur une page ne compte pas, et un juge ou un agent ne signe jamais pour une personne.
De même, les preuves sont toujours celles de l’audit, relues au repli : ce que le fichier rempli porte
dans `evidence` n’est là que pour son lecteur.

Un verdict humain se tape dans le terminal de l’auditeur : `verify --apply` refuse en bloc un fichier
qui en contient quand la session s’annonce comme celle d’un agent (voir plus bas). Les critères que
le moteur a décidés ne sont pas dans cette liste : ils se valident avec `verify --review`.

## `verify --review` — la revue de la grille par un auditeur nommé

Un diagnostic n’a besoin de personne : les deux phases d’IA (premier jet, puis seconde lecture de
**tout** le premier jet) suffisent à le produire, sans étape humaine ni seconde collecte. Une
**conclusion de conformité**, elle, demande la validation de toute la grille par un auditeur
compétent. Deux revues existent, et l’une ne vaut jamais l’autre :

| | Validation | Revue de qualité par échantillonnage |
| --- | --- | --- |
| Commande | `verify --review` | `verify --review --sampling <n> [--seed <texte>]` |
| Ce qui est lu | tous les critères, ceux du moteur compris | toutes les NC, puis `n` cas tirés parmi les C, les NA et les critères ouverts |
| Ce qu’elle dit | qui répond de chaque statut | si les propositions sont fiables |
| Taux et niveau | possibles, si la grille entière est validée | **jamais**, même si tout a été tiré |

```sh
node scripts/ultra11y.mjs verify --review --in audits/audit-latest.json --standard rgaa --out audits
#   … the auditor reads audits/REVIEW.md and fills audits/REVIEW.todo.json, in person …
node scripts/ultra11y.mjs verify --apply audits/REVIEW.todo.json --in audits/audit-latest.json \
  --out audits --ledger
```

`REVIEW.md` met en tête les non-conformités, puis les collectes en erreur, les preuves partielles et les
critères ouverts, avec leur motif et un lien vers chaque preuve ; `review/<critère>.md` est la fiche d’un
critère. Rien n’est prérempli. L’auditeur donne son nom (`auditor.name`), puis, par critère, une
`decision` et une `reason` dans ses mots :

| Décision | Effet sur la grille |
| --- | --- |
| `confirmed` | le statut proposé tient, et l’auditeur en répond ; `contested` liste les constats d’une NC qui ne tiennent pas, `pages` règle les pages qu’elle laisse ouvertes |
| `contested` | le statut ne tient pas et rien ne le remplace : « à évaluer » |
| `revised` | le verdict de l’auditeur (`revision`), soumis au même garde-fou de preuves que les autres |
| `open` | examiné, sans conclusion : une C ou une NA redevient « à évaluer », une NC tient |

**Une NC du moteur que l’auditeur n’a pas confirmée n’est confirmée par personne.** Un arbitrage signé
(`decidedBy: "human"`, voir plus haut) qui s’abstient ou rend une C sur un critère que le
moteur a prouvé NC n’y change rien : la NC reste dans la grille sous le seul nom du moteur, et le critère
n’est pas validé. Pour l’écarter, contestez le constat ici.

**Une NC du moteur contestée ne devient jamais conforme.** Le constat quitte les non-conformités et
reste au rapport, sous « constats écartés », avec l’auteur et le motif. S’il reste un autre constat, le
critère reste NC ; sinon il redevient « à évaluer », et le taux est indisponible. Dire qu’un constat est
faux ne prouve pas que le critère est respecté : pour une C, l’auditeur rend son propre verdict avec
`revised`, sur preuve.

**Rien n’est effacé.** La proposition (moteur, scan ou IA) reste dans l’audit avec son auteur ; les
décisions s’ajoutent dans `humanReview`, les anciennes comprises. L’annexe M du rapport les liste :
sessions, nature, version du référentiel, date, périmètre, tirage, preuves examinées, ce qui n’a pas été
lu. Un critère sans décision n’est la décision de personne.

**Une preuve qui change annule les décisions concernées, et elles seules.** Chaque décision garde
l’identité des captures et des sources sur lesquelles elle repose, page par page. À chaque lecture de
l’audit, ce qui a changé passe « à valider de nouveau », avec la cause (preuve, constat nouveau, statut,
version du référentiel) ; le taux disparaît. Une page est validée avec ses états : il suffit que l’un
d’eux n’ait plus le statut confirmé pour que le critère soit redemandé. « Non applicable » est un statut à part : une C confirmée
qui devient NA, ou l’inverse, est à valider de nouveau, même sur des captures inchangées. Relancez `verify --review` : seuls les cas concernés sont
redemandés, et une revue interrompue reprend de la même façon. `--ledger` garde les décisions et les
rejoue sur un nouvel audit, sous la même règle. Une réponse corrigée le même jour s’y ajoute, et c’est la
dernière appliquée qui compte ; appliquer deux fois les mêmes réponses ne compte qu’une session.

**Relancer `--review` ne reporte que ce qui répond encore à la même question.** Une réponse déjà écrite
dans `REVIEW.todo.json` est reprise si la revue est de même nature (une réponse donnée pour un
échantillon n’entre jamais dans une validation) et si ses pages, leurs captures, la proposition et les
preuves n’ont pas bougé. Les autres sont mises de côté dans `REVIEW.previous.json`, pour être relues ; rien
ne les applique.

**L’échantillon se refait et s’élargit.** Le tirage ne dépend que de l’audit et de la graine (la date de
l’audit par défaut). Il sert tour à tour les états interactifs, les cas sensibles (collecte en erreur ou
partielle, doute du juge) et le reste. En cas de désaccord, la commande propose un échantillon deux fois
plus grand, qui contient le premier.

`--criteria` et `--pages` limitent les deux revues. Une revue limitée à des pages ne valide que
celles-là, et n’enlève rien aux autres : une NC qui y tient y reste, avec son auteur. Un verdict sur une
page hors de la revue, ou un constat nouveau qui s’y trouve, est refusé, comme celui qui réglerait page par page une NC de tout le site. Une
page de l’échantillon déclaré (`.ultra11yrc.json`) que personne n’a capturée n’est validée par aucune :
la confirmation du critère est dite partielle, la nomme, et aucun taux n’est publié.

**Ce que l’outil refuse, et ce qu’il ne peut pas savoir.** Il refuse une session qui s’annonce comme
celle d’un agent (variables `CLAUDECODE`, `CODEX_SANDBOX`, `CURSOR_AGENT`, `GEMINI_CLI`, `OPENCODE`,
`AI_AGENT`…), un nom absent ou sans aucune lettre et un motif recopié d’un modèle. Le nom n’est jamais deviné, ni dans la
configuration de git, ni dans l’environnement. Mais il n’authentifie personne : un agent qui ne
s’annonce pas, une variable retirée, un nom d’emprunt ou un fichier modifié à la main ne se voient pas.
Agent : ne remplissez jamais `REVIEW.todo.json`, ne retirez pas ces variables, et rendez la main à
l’auditeur.

## Risque résiduel

Après l’arbitrage, seuls les critères que l’agent a marqués `manual` (`needs-rendered-dom` /
`undecidable`) restent dans la section « à évaluer manuellement » du rapport — ne les marquez jamais
conformes sans une justification enregistrée et contrôlée par un garde-fou (arbitrage par l’agent via
`verify --manual`, ou preuves `scan` pour les critères de rendu).
