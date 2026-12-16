const on = (id, action) => document.getElementById(id).addEventListener("click", action);
on("fermer", () => document.getElementById("annonce").remove());
on("masquer", () => document.getElementById("rappel").remove());
on("plan", () => window.print());
on("trajet", () => window.print());
document.getElementById("adresse").addEventListener("change", (event) => {
  document.getElementById("facture").disabled = !event.target.checked;
});
