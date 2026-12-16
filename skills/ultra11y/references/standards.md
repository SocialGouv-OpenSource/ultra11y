# Le référentiel — RGAA 4.1.2, avec WCAG comme correspondance

ultra11y audite au regard du **RGAA 4.1.2**, le référentiel d’accessibilité de l’État français (13
thématiques, 106 critères, © DINUM, Licence Ouverte / Etalab 2.0). C’est le référentiel par
défaut et le seul : chaque rapport, grille, taux, ticket et PRD parle RGAA. `--standard rgaa` est
accepté pour les scripts qui le passent ; `--standard wcag` a été supprimé et sort avec le code 2.

## Modèle

- **Le RGAA est ce que voit le lecteur.** Chaque critère RGAA cite les critères de succès WCAG
  auxquels il correspond, et c’est le seul endroit où WCAG apparaît dans une sortie :
  « RGAA 1.1 (WCAG 1.1.1) ».
- **WCAG 2.2 AA est la tuyauterie interne.** Les règles du moteur sont indexées par critère de
  succès WCAG (55 critères de succès, niveaux A + AA, dérivés de la source du W3C),
  `adjudication.json` est indexé par WCAG, et `derivePackResults` projette ces résultats sur les
  critères RGAA avec la règle « NC l’emporte » et le périmètre `appliesTo` propre à chaque
  critère. Le JSON d’audit porte ce cœur sous `core`, là où aucun rendu ne regarde.
- **Les titres WCAG en français sont la traduction officielle AUTORISÉE du W3C**
  (https://www.w3.org/Translations/WCAG22-fr/, embarquée dans `scripts/vendor/wcag-2.2-fr.json`),
  si bien que même la correspondance cite une formulation normative, jamais une traduction
  automatique.
- **Les correspondances hors du cœur sont explicites.** Un critère RGAA dont la correspondance
  est entièrement hors du cœur AA et qu’aucune règle du pack n’atteint est dérivé comme **hors du
  périmètre du moteur** — statut `manual` avec une justification dédiée, jamais un NA silencieux.
  **RGAA 8.1** (doctype → le WCAG 4.1.1 supprimé) n’est plus dans ce cas : la règle
  `pack:rgaa:doctype-missing` décide son test 8.1.1 sur une page capturée.

## 8.1 et 8.2 : maintenus par le RGAA, retirés de WCAG

Le RGAA 4.1.2 publié maintient 8.1 (type de document) et 8.2 (code valide). Le W3C, lui, considère
le critère WCAG 4.1.1 toujours satisfait en HTML et WCAG 2.2 l’a retiré. ultra11y applique le
référentiel publié : les deux critères restent à évaluer et peuvent être non conformes.

- **La décision est une donnée du pack**, pas un choix du modèle : `normativeTreatment` porte la
  décision, la source, la version, la date de vérification, la justification et la différence avec
  WCAG. Elle s’affiche dans `criteria 8.1`, dans le brief d’arbitrage du critère et sur chaque
  affirmation de la contre-vérification. Texte complet : `references/rgaa-automation.md`.
- **Elle se modifie à un seul endroit**, `NORMATIVE_TREATMENTS` dans `scripts/build-pack-rgaa.mjs`,
  et seulement quand une publication officielle change. Une proposition ouverte n’en est pas une.
- **Un id dupliqué seul est un défaut de 8.2.1, rien d’autre.** Quand il fait perdre un nom, l’effet
  est établi et imputé aussi au test fonctionnel : un champ dont l’étiquette part vers le premier
  élément portant l’id échoue en 11.1.1 (`control-label-missing`) ; une référence ARIA qui restitue
  le texte d’un autre élément est une preuve candidate de 7.1 (`aria-ref-missing-id`). Le constat
  cite l’id et les textes en jeu.
- **Une balise ou un attribut que HTML n’a plus échoue en 8.2.1** (`obsolete-markup`) : `<font>`,
  `<center>`, `align`, `<img name>`… La liste est celle des « Non-conforming features » du standard
  HTML, et seulement sous `<!DOCTYPE html>` : HTML 4 et XHTML Transitional les acceptent. Sans type de
  document, ou dans un composant dont la page n’est pas connue, c’est une preuve candidate. 10.1 pose
  une autre question, avec sa propre liste : `<font>` échoue aux deux, `<s>` à 10.1 seul. Aucun
  constat ne rend pas 8.2 conforme : il y faut un validateur.

## Consultation du référentiel

```
node scripts/ultra11y.mjs criteria --theme 1          # an RGAA thématique
node scripts/ultra11y.mjs criteria 8.3                # one RGAA criterion (shows its WCAG mapping)
node scripts/ultra11y.mjs criteria --glossary lien    # a term RGAA DEFINES (normative)
node scripts/ultra11y.mjs criteria 1.4.3              # a WCAG mapping target, with the RGAA criteria citing it
node scripts/ultra11y.mjs criteria --plan             # the work plan per evidence tier
```

`criteria --plan` donne, pour chaque niveau de preuve (source, inter-fichiers, page rendue,
navigateur, jugement, hors périmètre), le nombre de critères RGAA pour lesquels c’est le niveau
le moins coûteux pour prouver la conformité — lu depuis l’applicabilité des règles du moteur
lui-même, pas depuis la formulation. 104 critères sur 106 demandent plus que la source pour
obtenir C. `--json` donne le même plan sous forme de données.

## Vocabulaire de l’auditeur

Le **bloc auditeur** du `prd` et les **tickets** parlent avec les noms propres au RGAA :
Thématique, Critère, Test, Conforme (C), Non conforme (NC), Non applicable (NA), « Critère
d'accessibilité ». `--lang fr|en` choisit la locale ; la résolution se trouve dans
`src/standards/vocabulary.ts` et les termes RGAA sont définis dans
`scripts/build-pack-rgaa.mjs`.
