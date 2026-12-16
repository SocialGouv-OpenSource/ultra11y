customElements.define(
  "prix-ecoles",
  class extends HTMLElement {
    connectedCallback() {
      this.attachShadow({ mode: "open" }).innerHTML =
        "<style>:host { display: block; } p { color: #c8c8c8; background-color: #ffffff; }</style>" + '<p id="tarif">Dix euros la demi-journée</p>';
    }
  },
);
