const leave = (id, pattern, refuse) => {
  const field = document.getElementById(id);
  field.addEventListener("blur", () => {
    if (field.value) refuse(field, !pattern.test(field.value));
  });
};
leave("carte", /^\d{7}$/, (_field, refused) => {
  document.getElementById("carte-message").hidden = !refused;
});
leave("debut", /^\d{2}\/\d{2}\/\d{4}$/, (field, refused) => {
  document.getElementById("debut-aide").hidden = !refused;
  field.setAttribute("aria-invalid", String(refused));
});

customElements.define(
  "rappel-page",
  class extends HTMLElement {
    connectedCallback() {
      const around = 6;
      this.attachShadow({ mode: "open" }).innerHTML =
        "<style>:host { display: inline-block; } :host(:focus-within) { outline: 3px solid #0050a0; } button { font: inherit; color: #222222; background-color: #ffffff; border: 1px solid #595959; outline: none; }</style>" +
        `${"<div>".repeat(around)}<button type="button">Être rappelé</button>${"</div>".repeat(around)}`;
    }
  },
);
