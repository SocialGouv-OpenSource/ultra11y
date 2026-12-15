const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

if ($("#une")) {
  let current = 0;
  const cards = $$(".carte");
  const dots = $$(".pastille");
  const show = (index) => {
    current = (index + cards.length) % cards.length;
    $("#cartes").style.transform = `translateX(${-100 * current}%)`;
    dots.forEach((dot, i) => {
      dot.classList.toggle("active", i === current);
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
  $("#type").addEventListener("change", () => {
    location.href = "resultats.html?type=" + $("#type").value;
  });
  $("#trier").addEventListener("click", () => {
    const title = (item) => item.querySelector("summary").textContent;
    $("#liste").append(...$$("#liste li").sort((x, y) => title(x).localeCompare(title(y), "fr")));
    $("#message").textContent = "Résultats triés par titre.";
  });
  $("#nouveaute").addEventListener("click", () => {
    const item = document.createElement("li");
    item.id = "ajout";
    item.innerHTML = "<details><summary>Les Horloges de Valombre</summary><p>Ce premier roman, lauréat du prix des Libraires de Valombre, arrive dès cette semaine au rayon nouveautés.</p></details> <span>Livre</span>";
    item.style.order = "-1";
    $("#liste").append(item);
    $("#nouveaute").disabled = true;
  });
}

for (const point of $$(".point")) {
  const choose = () => {
    $("#valeur").textContent = point.dataset.valeur + " prêts";
  };
  point.addEventListener("click", choose);
}

if ($("#inscription")) {
  const checks = {
    nom: (value) => value.trim() !== "",
    courriel: (value) => /^\S+@\S+\.\S+$/.test(value),
    naissance: (value) => value === "" || /^\d\d\/\d\d\/\d{4}$/.test(value),
  };
  $("#inscription").addEventListener("submit", (event) => {
    event.preventDefault();
    const failed = Object.keys(checks).filter((id) => !checks[id]($("#" + id).value));
    $("#bilan").textContent = failed.length ? "Échec de l’envoi" : "";
    $("#confirmation").textContent = failed.length ? "" : "Votre inscription a bien été enregistrée, un courriel de confirmation vous parviendra d’ici quelques minutes.";
  });
}
