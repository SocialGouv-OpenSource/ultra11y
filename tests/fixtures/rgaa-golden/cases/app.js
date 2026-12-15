const reveal = (button) =>
  button.addEventListener("click", () => {
    const panel = document.getElementById(button.getAttribute("aria-controls"));
    panel.hidden = !panel.hidden;
    button.setAttribute("aria-expanded", String(!panel.hidden));
  });
for (const button of document.querySelectorAll("button[aria-controls]")) reveal(button);

for (const box of document.querySelectorAll("#types input"))
  box.addEventListener("change", () => {
    const chosen = [...document.querySelectorAll("#types input:checked")].map((b) => b.parentElement.textContent.trim());
    document.getElementById("rappel").textContent = chosen.length ? `Types retenus : ${chosen.join(", ")}` : "";
  });
