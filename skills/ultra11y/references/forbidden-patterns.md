# Anti-patterns interdits (HTML/CSS accessible)

15 pièges courants. Format : ❌ mauvais → pourquoi → ✅ correctif natif → critère de succès WCAG
(règle du moteur quand c’est détecté statiquement).

### 1. `<div>`/`<span>` cliquable
❌ `<div onClick={…}>` → non focalisable, non utilisable au clavier, sans rôle.
✅ `<button type="button">` natif. WCAG 2.1.1 / 4.1.2 (`clickable-noninteractive`).

### 2. `<html>` sans `lang`
❌ langue par défaut non déclarée → mauvaise prononciation par le lecteur d’écran.
✅ `<html lang="en">`. WCAG 3.1.1 (`html-lang-missing`).

### 3. Page sans `<title>` (ou vide)
❌ titre d’onglet/d’historique absent. ✅ un `<title>` pertinent. WCAG 2.4.2 (`title-missing-empty`).

### 4. Lien ou bouton vide
❌ `<a href="/"></a>`, `<button></button>` → pas de nom accessible.
✅ texte visible, ou `aria-label`. WCAG 2.4.4 / 4.1.2 (`link-empty-name`, `button-empty-name`). Un élément `role="link"` sans nom est
un lien vide au même titre (6.2.1). Une zone d’image réactive `<area href>` sans `alt` est un seul
défaut, 1.1.2 (`area-alt-missing`), jamais 6.2 en plus.

### 5. Contrôle icône seule sans nom
❌ `<button><svg/></button>` sans nom. ✅ `aria-label` ou texte masqué visuellement.
WCAG 2.4.4 / 4.1.2 (`icon-only-control-unnamed`).

Une **image seule dans un lien** est jugée avec le lien, pas avec les images : son alternative est
l’intitulé du lien (glossaire RGAA, « Image porteuse d’information », note 1). Lien sans intitulé :
un seul défaut, 6.2, jamais 1.1 en plus. Ne répétez pas le titre voisin dans `alt` pour le
corriger : réunissez l’image et le texte dans un même lien, avec `alt=""` sur l’image. Si le lien
a déjà un intitulé (texte, `aria-label`…), l’image sans `alt` relève de 1.2 (`alt=""` requis).

Hors d’un lien, **trois critères, un fait chacun** : image informative sans alternative → 1.1 ;
image de décoration avec un `alt` non vide, même s’il recopie le titre voisin → 1.2 ; image
informative dont l’`alt` ne dit pas ce qu’elle montre (« IMG_2041 », « image ») → 1.3. Le moteur
ne sait pas si une image informe ou décore : le brief de ces critères donne pour chaque image
l’état de l’`alt` (absent ou vide), le contrôle qui la contient, le titre, les textes voisins, la
légende et la taille, et signale par `LEAD` un motif de l’ouvrir. Ce n’est jamais une
non-conformité en soi. Ne recommandez `alt=""` qu’une fois la décoration établie.

Un **bouton sans nom** est un seul défaut, rattaché à ce qui l’actionne : 11.9 s’il envoie ou
réinitialise un formulaire (attribut `form` compris), 7.1 s’il est piloté par un script
(`type="button"`, `role="button"`, menu, carrousel), même placé dans un formulaire (glossaire RGAA,
« Image porteuse d’information », note 2). Seule exception : `<input type="image">` sans alternative
relève de 1.1.3.

### 6. `<label>` non associé au champ
❌ une étiquette visuelle sans `for` ni enveloppement. ✅ `<label for="id">` ou un label englobant.
WCAG 4.1.2 (`control-label-missing`).

### 7. `placeholder` utilisé comme étiquette
❌ placeholder seul → disparaît à la saisie, ce n’est pas une étiquette. ✅ un vrai `<label>`.
WCAG 4.1.2 (`placeholder-as-label`).

### 8. `outline: none` / `outline: 0` sur un élément focalisable
❌ supprime l’indicateur de focus clavier. ✅ conserver/styler un focus visible.
WCAG 2.4.7 (nécessite le rendu — vérifier manuellement).

### 9. `tabindex` positif
❌ `tabindex="1"` casse l’ordre logique du DOM. ✅ `tabindex="0"` ou rien.
WCAG 2.4.3 (`positive-tabindex`).

### 10. Texte informatif incrusté dans une image
❌ texte en image sans alternative. ✅ du vrai texte stylé en CSS. WCAG 1.4.5 (jugement).

### 11. Sens porté par le CSS seul (`::before`/`::after`)
❌ information injectée uniquement par les styles. ✅ le texte dans le HTML. WCAG 1.3.1 (jugement/rendu).

### 12. Lien d’évitement masqué avec `display:none`
❌ cible absente ou lien d’évitement non focalisable. ✅ une vraie cible + visible au focus.
WCAG 2.4.1 (`skip-link-target-missing` pour la cible).

### 13. Navigation non structurée en liste
❌ une suite de liens sans `<ul>`. ✅ `<nav><ul><li>…`. WCAG 1.3.1 (jugement).

### 14. Tableau de données sans en-têtes
❌ `<table>` sans `<th>`/`scope`/`<caption>`. ✅ en-têtes + `scope` + titre (caption).
WCAG 1.3.1 (`data-table-no-headers`, `table-caption-missing`).

### 15. ARIA redondant ou cassé
❌ `<button role="button">`, `aria-labelledby="nonexistent-id"`, un rôle inventé.
✅ sémantique native ; références ARIA valides. WCAG 4.1.2 (`redundant-aria`,
`aria-ref-missing-id`, `invalid-aria-role`).
