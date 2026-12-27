"use strict";
/* JogosDaqui PWA — instalar o portal como aplicativo (sem Play Store).
   Mostra o botão/banner "📲 Instalar o app" quando o navegador oferece
   o prompt de instalação; sem prompt, ensina o caminho pelo menu do
   Chrome. Some quando já está instalado (standalone) e não insiste se
   a pessoa dispensar (guarda por 30 dias). */
(function () {
  if ("serviceWorker" in navigator && window.isSecureContext)
    navigator.serviceWorker.register("/sw.js").catch(() => {});

  var CHAVE_DISPENSA = "jogosdaqui-instalar-dispensado";
  var DIAS_SEM_INSISTIR = 30;
  var promptInstalar = null;

  function jaInstalado() {
    return window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
  }
  function dispensado() {
    try {
      var quando = Number(localStorage.getItem(CHAVE_DISPENSA) || 0);
      return quando && Date.now() - quando < DIAS_SEM_INSISTIR * 86400e3;
    } catch (e) { return false; }
  }
  function guardarDispensa() {
    try { localStorage.setItem(CHAVE_DISPENSA, String(Date.now())); } catch (e) { /* ok */ }
  }

  function elementos() {
    return {
      botoes: document.querySelectorAll("#btn-instalar-app"),
      banner: document.getElementById("banner-instalar"),
      depois: document.getElementById("btn-instalar-depois"),
      dica: document.getElementById("instalar-dica"),
    };
  }
  function atualizarVisibilidade() {
    var els = elementos();
    var mostrar = !jaInstalado() && !dispensado();
    els.botoes.forEach(function (b) { b.classList.toggle("oculto", !mostrar); });
    if (els.banner) els.banner.classList.toggle("oculto", !mostrar);
    if (!mostrar && els.dica) els.dica.classList.add("oculto");
  }
  function mostrarDica() {
    var els = elementos();
    if (!els.dica) return;
    var ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    els.dica.textContent = ios
      ? "📲 Pra instalar: toque em Compartilhar (o quadradinho com seta) e depois em “Adicionar à Tela de Início”."
      : "📲 Pra instalar: abra o menu do Chrome (os três pontinhos ⋮ no canto) e toque em “Instalar app” ou “Adicionar à tela inicial”.";
    els.dica.classList.remove("oculto");
  }

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    promptInstalar = e;
    atualizarVisibilidade();
  });
  window.addEventListener("appinstalled", function () {
    promptInstalar = null;
    guardarDispensa();
    atualizarVisibilidade();
  });

  document.addEventListener("DOMContentLoaded", function () {
    var els = elementos();
    els.botoes.forEach(function (botao) {
      botao.addEventListener("click", function () {
        if (promptInstalar) {
          promptInstalar.prompt();
          promptInstalar.userChoice.then(function (escolha) {
            if (escolha && escolha.outcome === "accepted") {
              promptInstalar = null;
              atualizarVisibilidade();
            } else {
              guardarDispensa();
              atualizarVisibilidade();
            }
          }).catch(function () { mostrarDica(); });
        } else {
          mostrarDica();
        }
      });
    });
    if (els.depois) els.depois.addEventListener("click", function () {
      guardarDispensa();
      atualizarVisibilidade();
    });
    atualizarVisibilidade();
  });
})();
