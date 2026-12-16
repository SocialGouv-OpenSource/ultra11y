const check = (id, pattern, message) => {
  const field = document.getElementById(id);
  field.addEventListener("blur", () => {
    if (field.value) document.getElementById("bilan").textContent = pattern.test(field.value) ? "" : message;
  });
};
check("heure", /^\d{2}:\d{2}$/, "Une information est invalide.");
check("personnes", /^\d+$/, "Nombre de personnes invalide : écrivez-le en chiffres, par exemple 4.");
