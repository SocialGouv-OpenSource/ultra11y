document.getElementById("marche").addEventListener("submit", (event) => {
  event.preventDefault();
  document.getElementById("bilan").textContent = "Une saisie est incorrecte.";
  document.getElementById("champs").innerHTML = `
          <p><label for="courriel">Votre courriel (obligatoire, comme nom@exemple.fr)</label> <input type="email" id="courriel" name="courriel" autocomplete="email" required></p>
          <p><label for="code">Votre code postal (obligatoire, cinq chiffres)</label> <input type="text" id="code" name="code" autocomplete="postal-code" pattern="[0-9]{5}" required aria-invalid="true" aria-describedby="code-erreur"> <span id="code-erreur">Code postal : écrivez cinq chiffres, par exemple 45210.</span></p>
        `;
});
