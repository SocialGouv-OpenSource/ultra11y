# Méthodologie et format du rapport

## Statuts par critère

- **C** — conforme (chaque test applicable est réussi).
- **NC** — non conforme (au moins un test échoue ; un constat cite `file:line`).
- **NA** — non applicable (aucun élément du périmètre n’est concerné — justifié).
- **À évaluer (manuel)** — un critère que le moteur ne peut pas décider seul : l’agent IA
  arbitre lui-même ceux qui relèvent du *jugement* (`verify --manual`, sous garde-fou) ; ceux
  qui relèvent du *rendu* sont décidés par le niveau `scan`. Seul le résidu encore indécidable
  reste listé ici.

## Taux de conformité

Taux de conformité = **critères conformes ÷ critères applicables × 100**, où les critères
applicables sont les conformes et les non conformes. Un critère non applicable n’entre dans aucun
des deux termes : 36 C, 21 NC et 49 NA donnent 36 ÷ 57 (63 %), jamais 36 ÷ 106. Un dénominateur
vide ne donne pas de taux, ni 100 % ni 0 %.

Deux chiffres portent sur l’échantillon, avec cette même formule (`src/rates.ts`) :

- le **taux global** compte chaque critère une seule fois sur tout l’échantillon : non conforme dès
  qu’une page, ou l’un de ses états de parcours, l’est ;
- le **taux moyen** est la moyenne arithmétique, non pondérée, des taux des pages de l’échantillon.
  Un état de parcours alimente sa page et n’en ajoute jamais une ; une page où rien n’est applicable
  n’entre pas dans la moyenne.

L’arrondi, au pour cent entier, se fait une seule fois, à la fin ; les seuils de niveau se lisent sur
les opérandes, pas sur le pourcentage arrondi.

**Un taux ou un niveau n’est publié qu’après une validation humaine complète** : chaque critère
du référentiel décidé par un auditeur **nommé** (par une validation qui tient encore, voir `verify --review`),
verdicts du moteur compris, pour l’exécution entière et sur chaque page de l’échantillon. Une
seule fonction en décide (`conformityStatus`, `src/conformity.ts`) et chaque surface l’interroge :
rapport, annexe, HTML, grille, fiches, PRD, serveur local, JSON et `check`.

| Ce que l’audit contient | Ce qui est publié |
| --- | --- |
| Grille complète, chaque critère validé par un auditeur nommé | Le taux, ses opérandes, le périmètre, la date, les auditeurs et le niveau |
| Diagnostic du moteur seul, de l’agent (même complet), ou mixte | « non validé — taux indisponible » et les nombres de critères |
| Validation humaine partielle | « non validé — taux indisponible », et combien de critères sont confirmés |
| Revue de qualité par échantillonnage, même de toute la grille | « non validé — taux indisponible », et combien de critères ont été vus sur échantillon |
| Validation dont une preuve a changé depuis | « non validé — taux indisponible », et combien de critères sont à valider de nouveau |
| Grille validée, mais échantillon incomplet (aucune page, page lue par sa source, redirigée, audit d’un diff ou tronqué) | « non validé — taux indisponible », périmètre incomplet |
| Grille validée, mais preuves d’une page modifiées, remplacées ou supprimées depuis l’audit | « non validé — taux indisponible », et le nombre de pages à recapturer |
| Grille validée où aucun critère n’est applicable | « validé, aucun critère applicable — taux indisponible » |
| Audit écrit par une version sans provenance | Lisible, jamais requalifié en audit validé |

Il n’y a ni taux provisoire, ni plancher, ni niveau pressenti.

La validation se fait avec `verify --review` (`references/verify.md`) : l’auditeur confirme, conteste
ou laisse ouvert chaque statut et chaque constat, ceux du moteur compris. N’éditez pas le JSON pour
vous en passer : dites que le taux n’est pas disponible.

**ultra11y est un outil d’assistance.** Il prépare les détections et les preuves, un premier modèle
rédige, un second relit tout. Aucun de ces jugements, même exhaustif, n’est une certification, et
personne ne doit en déduire une conclusion de conformité. L’outil ne remplace pas un audit mené par une
personne compétente, et il ne vérifie pas la compétence de celle qui valide.

Le moteur calcule aussi le **taux de réussite des contrôles statiques automatiques**, sur le
petit sous-ensemble qu’il peut trancher seul : `C ÷ (C + NC)`, les critères sans sujet exclus ;
`null` si rien d’applicable n’a été tranché. Ce n’est **pas** un taux de
conformité : il reste dans le JSON, sous le nom `automaticPassRatePct`, et n’est imprimé nulle
part. Les documents et les synthèses console affichent des nombres : `decided/total`, la
répartition par provenance (`engine`, `scan`, `agent`, `human`) et ce qui reste à évaluer. Cela
évite qu’un résultat statique comme 11 conformités et 1 non-conformité soit lu comme « 92 % RGAA »
alors que seuls 12 des 106 critères RGAA ont réellement été décidés.

Les 81 contrôles statiques fournis sont des **règles, pas des critères**. Leur relation est
de plusieurs à plusieurs : plusieurs règles peuvent servir de preuve à un critère, et un pack
peut rattacher une règle à plusieurs de ses propres critères. Nombre de règles, couverture des
critères et taille de la liste de travail de l’agent ne doivent jamais être substitués l’un à
l’autre.

## Priorités des non-conformités

- 🔴 **Bloquant** — empêche l’accès à un contenu ou une fonction (ex. alt manquant, champ
  sans étiquette, lien vide).
- 🟠 **Majeur** — impact fort mais contournable (ordre des titres, contraste, focus
  invisible).
- 🟡 **Mineur** — gêne légère (légende manquante, ARIA redondant).

## La répartition du travail (statique / rendu / jugement)

ultra11y est honnête sur ce qu’un analyseur statique peut décider :

- **Automatisable (statique)** — décidé par le moteur : alt/lang/title manquants, champs sans
  étiquette, `iframe` sans titre, liens/boutons vides, tableaux sans en-têtes, sauts de
  niveaux de titre, `id` dupliqués, ARIA invalide ou cassé, `tabindex` positif, lecture
  automatique…
- **Nécessite le rendu** — contraste calculé (1.4.3), focus visible (2.4.7), zoom/redistribution
  (1.4.4/1.4.10), contenu au survol ou au focus (1.4.13). **Hors du moteur** : décidé par le
  niveau `scan` (axe-core dans un vrai navigateur), signalé comme risque résiduel d’ici là.
- **Jugement de l’agent** — pertinence de l’alt (1.1.1), fonction du lien dans son contexte
  (2.4.4), ordre de lecture et de tabulation, cohérence de la navigation, exactitude des
  sous-titres… : l’agent IA les arbitre lui-même à partir des preuves que le moteur collecte
  (`verify --manual`, sous garde-fou), jamais « conforme » en silence.

Voir le tableau complet des 55 critères de succès WCAG 2.2 AA dans `references/criteria.md`.

**Constats préliminaires.** Un constat relevé sur un template source `.vue`/`.svelte`/`.astro`
(ou sur du JSX rendu par une bibliothèque) porte `preliminary: true` dans la sortie `--json`,
et l’exécution ajoute une réserve `scope.sourceTemplate` (ou `scope.rendered`) : l’analyse
statique ne voit pas le contenu des slots ni le contenu dynamique, le verdict est donc
provisoire — confirmez-le sur le DOM rendu ou réfutez-le (`references/rendered.md`,
`references/false-positives.md`). Il n’est jamais traité comme définitif en silence.

## Format du rapport (`report`)

`report` écrit DEUX fichiers côte à côte, à partir d’une seule dérivation :

**`audits/<standard>-YYYY-MM-DD.md` — le rapport, pour tous les lecteurs** (product owner,
chef de projet, référent accessibilité). Il dit où en est le site, ce qu’il faut corriger et
sur quelles pages — jamais de `file:line`, de sélecteurs, de méthode outillée ni de
commandes :

- **En-tête** — date, les pages auditées (les pages de l’échantillon ; les états de parcours et
  les routes hors échantillon sont listés à part, sur leur propre ligne), ou « code source
  uniquement », puis soit « non validé — taux indisponible » avec ce qui manque, soit, pour un
  audit validé, le taux de conformité du référentiel (validés ÷ applicables), qui l’a validé et
  quand, et le « taux moyen de conformité » — la moyenne des taux des pages de l’échantillon,
  chacun valant conformes ÷ (conformes + non conformes) sur sa page —,
  les réserves
  qui changent
  ce qu’un lecteur peut conclure, et le lien vers l’annexe.
- **Synthèse** — pour un audit validé, le niveau sur l’échelle publiée du référentiel
  (`conformityLevels` dans le pack ; RGAA : non conforme < 50 % ≤ partiellement conforme < 100 %
  = totalement conforme) ; sinon « non validé — taux indisponible », sans niveau ; les critères
  par statut ; un tableau « Ce
  qu'il faut corriger » (« What to fix » en anglais : priorité, critère, occurrences, les
  pages où il a été relevé — en lien, ou « toutes les pages (N/N) » — et la correction
  attendue) ; et les prochaines étapes : corriger, faire évaluer les critères restants, faire
  valider la grille — ou, sur un audit validé, ce que la correction change au taux.
- **Tests réellement exécutés** — combien de tests ont été exécutés, partiellement exécutés, non
  exécutés ou en erreur, par critère, par test et par page et état, les états jamais capturés
  compris ; puis, séparément, le premier verdict, la seconde lecture (« non faite » sans elle ;
  sinon critères confirmés, révisés, sans conclusion et non jugés, sur le nombre attendu, et ses
  limites) et le statut publié, avec les écarts en annexe ; enfin « À examiner en premier », avec des liens vers les
  non-conformités, les preuves à refaire et les tests à juger. C’est une couverture : elle ne dit
  jamais si le site est conforme.
- **Revue et validation humaines** — quand une revue a eu lieu : combien de critères sont validés, vus
  sur échantillon, contestés, laissés ouverts ou à valider de nouveau, et les motifs des contestations.
  Le détail des sessions et des décisions est en annexe M.
- **Les 5 sections sous garde-fou** : (1) synthèse par règle WCAG / thématique
  (C/NC/NA/à évaluer), (2) non-conformités par priorité — par critère : le problème relevé
  (la formulation propre du moteur ; les messages anglais d’axe-core et sa remédiation
  standard sont laissés à l’annexe), les pages concernées avec leur URL et leur nombre
  d’occurrences, un recadrage de preuve quand `--evidence` en a produit un, la correction
  attendue — (3) critères conformes, (4) critères non applicables justifiés, (5) critères à
  évaluer. Les recommandations, les critères par page (page, URL, nombres par statut — ou le
  taux, une fois l’audit validé), la grille repliée
  critères × pages et, pour chaque page, sa capture d’écran et les critères qui y échouent
  se placent entre (2) et (3).

**`audits/annexe-technique-<standard>-YYYY-MM-DD.md`** (`technical-annex-…` en anglais) **— l’annexe
technique**, pour le développeur et l’auditeur : outil, fichiers du périmètre, calcul du
taux (audit validé), provenance des décisions, vérifications automatiques en nombres, contrat
d’automatisation, chaque réserve
avec sa commande ; (A) le bloc auditeur compact de chaque non-conformité avec sa liste de
contrôle d’occurrences `file:line`, construit à partir des MÊMES unités que celles émises par
`prd` et `tickets` (voir `references/tickets.md`) ; (B) les recommandations avec leurs
fichiers ; (C) pour chaque page, sa base de jugement et ses constats avec sélecteurs ; (D) la
procédure pour les critères à évaluer ; (E) la grille exhaustive ; (L) le relevé des tests, par
critère puis par page et état, avec méthode, preuves, motif, premier verdict et statut publié.

**`audits/test-record-<standard>-YYYY-MM-DD.json`** — le même relevé, une ligne par test, page et
état (format : `references/orchestrators.md`).

Le rapport renvoie vers l’annexe par son simple nom de fichier, et `check` et `verify`
les lisent comme un seul document : la structure est dans le rapport,
les occurrences que `verify` arbitre et la grille exhaustive (« Décidé par ») où `check` lit la
validation sont dans l’annexe. Un rapport dont l’annexe liée est absente est refusé (exit 2) — gardez les deux
fichiers ensemble.

Les pages proviennent d’instantanés de page capturés (`.ultra11y/pages/`) ou d’un
`scan --sample` fusionné. Un audit sur le seul code source n’en a aucune, et sa synthèse le
dit au lieu d’afficher une colonne vide (l’annexe donne la commande). Déclarez les `sources`
de chaque page de l’échantillon dans `.ultra11yrc.json` pour que les constats relevés sur le
code source arrivent aussi sur leur page ; une liste de pages n’est marquée « (au moins) »
que lorsque le défaut se trouve dans une source que plusieurs pages déclarent, car un tel
constat est rattaché à la première d’entre elles.

## RGAA 4.1.2, avec WCAG comme correspondance

Chaque livrable (`report` → `rgaa-YYYY-MM-DD.md`, `pages`, `prd`, `tickets`, `check`,
`verify`) est en RGAA 4.1.2 : le référentiel par défaut et le seul. WCAG 2.2 niveau AA est la
clé interne du moteur, et n’atteint un lecteur que sous la forme de la correspondance que
cite chaque critère RGAA (« RGAA 1.1 (WCAG 1.1.1) »). Voir `references/standards.md`.
