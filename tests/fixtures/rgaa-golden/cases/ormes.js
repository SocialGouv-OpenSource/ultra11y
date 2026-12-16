const on = (id, act) => document.getElementById(id)?.addEventListener("click", act);
const show = (id) => {
  document.getElementById(id).hidden = false;
};

on("mode", (e) => {
  const on = document.body.classList.toggle("lisible");
  e.currentTarget.setAttribute("aria-pressed", String(on));
});

const titles = ["Le potager en carrés", "Histoire des jardins ouvriers"];
on("suivant", () => {
  const shown = document.getElementById("titre");
  shown.textContent = titles[(titles.indexOf(shown.textContent) + 1) % titles.length];
});
on("aide", () => show("usage"));
on("lire", () => document.getElementById("reglement").showModal());
on("fermer", () => document.getElementById("reglement").close());

for (const bar of document.querySelectorAll("#courbe g")) {
  const choose = () => {
    for (const other of document.querySelectorAll("#courbe g")) other.setAttribute("aria-pressed", String(other === bar));
  };
  bar.addEventListener("click", choose);
  bar.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") choose();
  });
}

customElements.define(
  "avis-page",
  class extends HTMLElement {
    connectedCallback() {
      this.attachShadow({ mode: "open" }).innerHTML =
        "<style>button { font: inherit; color: #222222; background-color: #ffffff; border: 1px solid #595959; } button:focus { outline: none; }</style>" +
        '<button type="button">Donner un avis</button>';
    }
  },
);
