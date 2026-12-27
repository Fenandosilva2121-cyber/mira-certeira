"use strict";
/* JogosDaqui — catálogo: busca, categorias e conta única do portal. */
JogosDaquiConta.iniciar({ jogo: "mira-certeira" });

const normalizar = (s) => String(s || "").toLowerCase()
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "");

let categoria = "todos";
function filtrar() {
  const termo = normalizar(document.getElementById("busca").value.trim());
  let visiveis = 0;
  document.querySelectorAll(".card").forEach((card) => {
    const okCategoria = categoria === "todos" || card.dataset.categoria.split(" ").includes(categoria);
    const okBusca = !termo || normalizar(card.dataset.busca).includes(termo);
    const mostrar = okCategoria && okBusca;
    card.classList.toggle("oculto", !mostrar);
    if (mostrar) visiveis++;
  });
  document.getElementById("sem-resultado").classList.toggle("oculto", visiveis > 0);
}

document.getElementById("busca").addEventListener("input", filtrar);
document.querySelectorAll(".chip").forEach((chip) =>
  chip.addEventListener("click", () => {
    categoria = chip.dataset.categoria;
    document.querySelectorAll(".chip").forEach((c) =>
      c.classList.toggle("ativa", c === chip));
    filtrar();
  }));

if ("serviceWorker" in navigator && window.isSecureContext)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
