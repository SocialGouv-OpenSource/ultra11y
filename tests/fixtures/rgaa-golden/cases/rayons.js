const menus = document.querySelectorAll("#rayons > li");
for (const menu of menus)
  menu.querySelector("button").addEventListener("click", () => {
    const opens = menu.querySelector("ul").hidden;
    for (const other of menus) {
      const shown = other === menu && opens;
      other.querySelector("ul").hidden = !shown;
      other.querySelector("button[aria-controls]")?.setAttribute("aria-expanded", String(shown));
    }
  });

const floor = document.getElementById("etage");
const change = async () => {
  const drawing = await fetch("plan-etage.svg");
  document.getElementById("salle").innerHTML = await drawing.text();
};
floor.addEventListener("click", change);
floor.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  change();
});
