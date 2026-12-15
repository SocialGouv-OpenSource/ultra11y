const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

if ($("#une")) {
  let current = 0;
  const cards = $$(".carte");
  const dots = $$(".pastille");
  const show = (index) => {
    current = (index + cards.length) % cards.length;
    cards.forEach((card, i) => { card.hidden = i !== current; });
    dots.forEach((dot, i) => {
      dot.classList.toggle("active", i === current);
      if (i === current) dot.setAttribute("aria-current", "true");
      else dot.removeAttribute("aria-current");
    });
  };
  $("#precedente").addEventListener("click", () => show(current - 1));
  $("#suivante").addEventListener("click", () => show(current + 1));
  dots.forEach((dot, i) => dot.addEventListener("click", () => show(i)));
  $("#ouvrir-recherche").addEventListener("click", () => $("#fenetre").showModal());
  $("#fermer-recherche").addEventListener("click", () => $("#fenetre").close());
  for (const id of ["#accepter", "#refuser"])
    $(id).addEventListener("click", () => {
      $("#consentement").hidden = true;
      $("#message").textContent = "Vos choix ont été enregistrés.";
    });
}

if ($("#liste")) {
  const type = new URLSearchParams(location.search).get("type") ?? "";
  $("#type").value = type;
  for (const item of $$("#liste li")) item.hidden = type !== "" && item.dataset.type !== type;
  $("#trier").addEventListener("click", () => {
    const title = (item) => item.querySelector("summary").textContent;
    $("#liste").append(...$$("#liste li").sort((x, y) => title(x).localeCompare(title(y), "fr")));
    $("#message").textContent = "Résultats triés par titre.";
  });
  $("#nouveaute").addEventListener("click", () => {
    const item = document.createElement("li");
    item.id = "ajout";
    item.innerHTML = "<details><summary>Les Horloges de Valombre</summary><p>Ce premier roman, lauréat du prix des Libraires de Valombre, arrive dès cette semaine au rayon nouveautés.</p></details> <span>Livre</span>";
    $("#liste").prepend(item);
    $("#nouveaute").disabled = true;
  });
}

for (const point of $$(".point")) {
  const choose = () => {
    for (const other of $$(".point")) other.setAttribute("aria-pressed", String(other === point));
    $("#valeur").textContent = point.dataset.valeur + " prêts";
  };
  point.addEventListener("click", choose);
  point.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    choose();
  });
}

if ($("#inscription")) {
  const checks = {
    nom: [(value) => value.trim() !== "", "Veuillez saisir votre nom."],
    courriel: [(value) => /^\S+@\S+\.\S+$/.test(value), "Veuillez saisir une adresse électronique valide, au format nom@exemple.fr."],
    naissance: [(value) => value === "" || /^\d\d\/\d\d\/\d{4}$/.test(value), "Veuillez saisir une date de naissance valide, au format JJ/MM/AAAA, par exemple 14/07/1990."],
  };
  $("#inscription").addEventListener("submit", (event) => {
    event.preventDefault();
    const failed = Object.keys(checks).filter((id) => !checks[id][0]($("#" + id).value));
    $("#bilan").textContent = failed.length ? "Échec de l’envoi" : "";
    $("#confirmation").textContent = failed.length ? "" : "Votre inscription a bien été enregistrée, un courriel de confirmation vous parviendra d’ici quelques minutes.";
    for (const id of Object.keys(checks)) {
      const invalid = failed.includes(id);
      $("#" + id).setAttribute("aria-invalid", String(invalid));
      $("#erreur-" + id).textContent = invalid ? checks[id][1] : "";
    }
    if (failed.length) $("#" + failed[0]).focus();
  });
}
