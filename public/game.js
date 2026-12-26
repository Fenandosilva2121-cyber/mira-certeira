"use strict";
/* Mira Certeira — jogo de tiro deitado (landscape), Velho Oeste em canvas.
   Visitante joga sem conta; logado envia a pontuação ao ranking global. */

const $ = (id) => document.getElementById(id);
const escapar = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n || 0).toLocaleString("pt-BR");

// ---------------- API / conta ----------------
let usuario = null;
let pontuacaoPendente = null; // partida de visitante esperando login pra enviar

async function api(caminho, opcoes = {}) {
  const resp = await fetch(caminho, {
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    ...opcoes,
  });
  let dados = {};
  try { dados = await resp.json(); } catch { /* servidor local sem API */ }
  if (!resp.ok) throw new Error(dados.erro || "Não consegui falar com o servidor.");
  return dados;
}

function atualizarTopo() {
  $("btn-conta").textContent = usuario ? `🤠 ${usuario.name}` : "Entrar";
  $("btn-jogar").textContent = usuario ? "▶ Jogar" : "▶ Jogar sem conta";
  $("btn-inicio-criar").classList.toggle("oculto", !!usuario);
  $("btn-inicio-conta").textContent = usuario ? "Minha conta" : "Entrar";
  $("aviso-conta").innerHTML = usuario
    ? `Logado como <strong>${escapar(usuario.name)}</strong> — sua pontuação vai pro ranking global. 🏆`
    : `Sem conta você joga na hora. Com conta, sua pontuação entra no <strong>ranking global</strong> e fica salva.`;
}

async function carregarSessao() {
  try {
    const dados = await api("/api/me");
    usuario = dados.user;
  } catch { usuario = null; }
  atualizarTopo();
}

// ---------------- Sons sintetizados ----------------
let audioCtx = null;
let somLigado = localStorage.getItem("mc-som") !== "0";
function som(tipo) {
  if (!somLigado) return;
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t = audioCtx.currentTime;
    const ganho = audioCtx.createGain();
    ganho.connect(audioCtx.destination);
    if (tipo === "tiro" || tipo === "tiro-inimigo") {
      const dur = 0.14, buffer = audioCtx.createBuffer(1, audioCtx.sampleRate * dur, audioCtx.sampleRate);
      const canal = buffer.getChannelData(0);
      for (let i = 0; i < canal.length; i++) canal[i] = (Math.random() * 2 - 1) * (1 - i / canal.length);
      const fonte = audioCtx.createBufferSource(); fonte.buffer = buffer;
      const filtro = audioCtx.createBiquadFilter(); filtro.type = "lowpass";
      filtro.frequency.value = tipo === "tiro" ? 2600 : 1500;
      ganho.gain.setValueAtTime(0.5, t); ganho.gain.exponentialRampToValueAtTime(0.001, t + dur);
      fonte.connect(filtro).connect(ganho); fonte.start(t);
    } else {
      const notas = { acerto: [520, 0.09], headshot: [980, 0.16], dourado: [1320, 0.25],
        dano: [140, 0.3], recarga: [300, 0.07], refem: [220, 0.35], fim: [196, 0.6], onda: [660, 0.18] };
      const [freq, dur] = notas[tipo] || [440, 0.1];
      const osc = audioCtx.createOscillator(); osc.type = tipo === "dano" || tipo === "refem" ? "sawtooth" : "triangle";
      osc.frequency.setValueAtTime(freq, t);
      if (tipo === "headshot" || tipo === "dourado") osc.frequency.exponentialRampToValueAtTime(freq * 1.6, t + dur);
      ganho.gain.setValueAtTime(0.22, t); ganho.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(ganho); osc.start(t); osc.stop(t + dur);
    }
  } catch { /* sem áudio, sem problema */ }
}
function atualizarBotaoSom() { $("btn-som").textContent = somLigado ? "🔊" : "🔇"; }
$("btn-som").addEventListener("click", (e) => {
  e.stopPropagation();
  somLigado = !somLigado;
  localStorage.setItem("mc-som", somLigado ? "1" : "0");
  atualizarBotaoSom();
});
atualizarBotaoSom();

// ---------------- Modais: conta e ranking ----------------
function abrirModal(id) { $(id).classList.remove("oculto"); }
function fecharModal(id) { $(id).classList.add("oculto"); }
document.querySelectorAll("[data-fechar]").forEach((b) =>
  b.addEventListener("click", () => fecharModal(b.dataset.fechar)));
document.querySelectorAll(".modal").forEach((m) =>
  m.addEventListener("click", (e) => { if (e.target === m) m.classList.add("oculto"); }));

let modoConta = "login";
function definirModoConta(modo) {
  modoConta = modo;
  $("aba-login").classList.toggle("ativa", modo === "login");
  $("aba-cadastro").classList.toggle("ativa", modo === "cadastro");
  $("campo-nome").classList.toggle("oculto", modo !== "cadastro");
  $("in-nome").required = modo === "cadastro";
  $("in-senha").autocomplete = modo === "cadastro" ? "new-password" : "current-password";
  $("btn-enviar-conta").textContent = modo === "cadastro" ? "Criar conta" : "Entrar";
  $("conta-erro").classList.add("oculto");
}
$("aba-login").addEventListener("click", () => definirModoConta("login"));
$("aba-cadastro").addEventListener("click", () => definirModoConta("cadastro"));

async function abrirConta(modoInicial) {
  abrirModal("modal-conta");
  if (!usuario) {
    if (modoInicial === "login" || modoInicial === "cadastro") definirModoConta(modoInicial);
    $("conta-deslogado").classList.remove("oculto");
    $("conta-logado").classList.add("oculto");
    return;
  }
  $("conta-deslogado").classList.add("oculto");
  $("conta-logado").classList.remove("oculto");
  $("conta-nome").textContent = `🤠 ${usuario.name}`;
  $("conta-email").textContent = usuario.email;
  $("conta-resumo").innerHTML = "<div class='stat'><small>Carregando</small><strong>…</strong></div>";
  $("conta-historico").innerHTML = "";
  try {
    const dados = await api("/api/me");
    if (!dados.user) { usuario = null; atualizarTopo(); return abrirConta(); }
    usuario = dados.user; atualizarTopo();
    $("conta-resumo").innerHTML = `
      <div class="stat"><small>Melhor pontuação</small><strong>${dados.best ? fmt(dados.best.score) : "—"}</strong></div>
      <div class="stat"><small>Posição no ranking</small><strong>${dados.pos ? `#${dados.pos}` : "—"}</strong></div>
      <div class="stat"><small>Melhor onda</small><strong>${dados.best ? dados.best.wave : "—"}</strong></div>`;
    $("conta-historico").innerHTML = dados.historico.length
      ? dados.historico.map((h) => `
        <div class="linha-hist"><strong>${fmt(h.score)} pts</strong>
          <span>onda ${h.wave} · ${h.kills} abates</span>
          <span class="quando">${new Date(h.created_at).toLocaleDateString("pt-BR")}</span></div>`).join("")
      : "<p class='aviso'>Nenhuma partida enviada ainda. Jogue uma! 🎯</p>";
  } catch (e) {
    $("conta-resumo").innerHTML = `<p class="erro">${escapar(e.message)}</p>`;
  }
}

$("form-conta").addEventListener("submit", async (e) => {
  e.preventDefault();
  const botao = $("btn-enviar-conta");
  botao.disabled = true;
  $("conta-erro").classList.add("oculto");
  try {
    const corpo = { email: $("in-email").value, password: $("in-senha").value };
    if (modoConta === "cadastro") corpo.name = $("in-nome").value;
    const dados = await api(`/api/auth/${modoConta === "cadastro" ? "register" : "login"}`,
      { method: "POST", body: JSON.stringify(corpo) });
    usuario = dados.user;
    atualizarTopo();
    fecharModal("modal-conta");
    if (pontuacaoPendente) { // visitante que acabou de logar: envia a partida
      const p = pontuacaoPendente; pontuacaoPendente = null;
      await enviarPontuacao(p);
    }
  } catch (err) {
    $("conta-erro").textContent = err.message;
    $("conta-erro").classList.remove("oculto");
  } finally { botao.disabled = false; }
});

$("btn-sair").addEventListener("click", async () => {
  try { await api("/api/auth/logout", { method: "POST" }); } catch { /* sai local mesmo assim */ }
  usuario = null; atualizarTopo(); fecharModal("modal-conta");
});

async function abrirRanking() {
  abrirModal("modal-ranking");
  $("ranking-lista").textContent = "Carregando…";
  $("ranking-eu").textContent = "";
  try {
    const dados = await api("/api/ranking");
    const medalha = (pos) => (pos === 1 ? "🥇" : pos === 2 ? "🥈" : pos === 3 ? "🥉" : `#${pos}`);
    $("ranking-lista").innerHTML = dados.top.length
      ? dados.top.map((r) => `
        <div class="linha-rank${r.eu ? " eu" : ""}">
          <span class="pos">${medalha(r.pos)}</span>
          <span class="nome">${escapar(r.name)}${r.eu ? " (você)" : ""}</span>
          <span class="onda">onda ${r.wave}</span>
          <span class="pts">${fmt(r.score)}</span>
        </div>`).join("")
      : "<p class='aviso'>Ninguém pontuou ainda. Seja o primeiro pistoleiro! 🤠</p>";
    if (dados.me && !dados.top.some((r) => r.eu))
      $("ranking-eu").textContent =
        `Sua posição: #${dados.me.pos} com ${fmt(dados.me.score)} pontos (onda ${dados.me.wave}).`;
    else if (!dados.logado)
      $("ranking-eu").textContent = "Faça login pra sua pontuação entrar no ranking.";
    else if (!dados.me)
      $("ranking-eu").textContent = "Você ainda não tem pontuação no ranking. Jogue uma partida!";
  } catch (e) {
    $("ranking-lista").innerHTML = `<p class="erro">${escapar(e.message)}</p>`;
  }
}

$("btn-conta").addEventListener("click", () => abrirConta());
$("btn-inicio-criar").addEventListener("click", () => abrirConta("cadastro"));
$("btn-inicio-conta").addEventListener("click", () => abrirConta(usuario ? undefined : "login"));
$("btn-ranking").addEventListener("click", abrirRanking);
$("btn-inicio-ranking").addEventListener("click", abrirRanking);
$("btn-fim-ranking").addEventListener("click", abrirRanking);

// ---------------- O jogo ----------------
const canvas = $("tela");
const ctx = canvas.getContext("2d");
let W = 960, H = 540;

function redimensionar() {
  const r = canvas.parentElement.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = Math.max(320, r.width); H = Math.max(200, r.height);
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
new ResizeObserver(redimensionar).observe(canvas.parentElement);
redimensionar();

// Coberturas espalhadas pela rua larga: fileira de trás menor, da frente maior.
const COBERTURAS = [
  { x: .07, y: .60, s: .78, tipo: "caixa" }, { x: .23, y: .60, s: .78, tipo: "barril" },
  { x: .39, y: .60, s: .78, tipo: "pedra" }, { x: .55, y: .60, s: .78, tipo: "caixa" },
  { x: .71, y: .60, s: .78, tipo: "cocho" }, { x: .87, y: .60, s: .78, tipo: "barril" },
  { x: .14, y: .86, s: 1.12, tipo: "barril" }, { x: .33, y: .86, s: 1.12, tipo: "caixa" },
  { x: .52, y: .86, s: 1.12, tipo: "cocho" }, { x: .71, y: .86, s: 1.12, tipo: "pedra" },
  { x: .90, y: .86, s: 1.12, tipo: "caixa" },
];

const TIPOS = {
  comum:   { pontos: 100, fica: 2400, minimo: 1050, chapeu: "#5b3a1e", roupa: "#7a4a21", pele: "#e8b088" },
  ligeiro: { pontos: 150, fica: 1550, minimo: 800,  chapeu: "#8c2b2b", roupa: "#a33b2e", pele: "#d99a6c" },
  blindado:{ pontos: 200, fica: 3000, minimo: 1400, chapeu: "#4a4f57", roupa: "#3c4048", pele: "#e8b088", hp: 2 },
  dourado: { pontos: 500, fica: 1250, minimo: 750,  chapeu: "#f5b921", roupa: "#c98a12", pele: "#f0c297" },
  refem:   { pontos: 0,   fica: 2300, minimo: 1200, chapeu: null,      roupa: "#d8cfc0", pele: "#f0c297" },
};

const jogo = {
  estado: "inicio", // inicio | jogando | pausado | fim
  pontos: 0, vidas: 3, balas: 6, recarregando: 0,
  combo: 0, inimigos: [], particulas: [], textos: [], tracers: [],
  spawnEm: 0, tempoAtivo: 0, danoEm: 0, tremor: 0, ondaVista: 1,
  stats: null,
};
const ondaAtual = () => 1 + Math.floor((jogo.stats?.kills || 0) / 8);
const multiplicador = () => Math.min(5, 1 + Math.floor(jogo.combo / 5));

function novaPartida() {
  jogo.pontos = 0; jogo.vidas = 3; jogo.balas = 6; jogo.recarregando = 0;
  jogo.combo = 0; jogo.inimigos = []; jogo.particulas = []; jogo.textos = []; jogo.tracers = [];
  jogo.spawnEm = 500; jogo.tempoAtivo = 0; jogo.danoEm = 0; jogo.tremor = 0; jogo.ondaVista = 1;
  jogo.stats = { shots: 0, hits: 0, headshots: 0, kills: 0 };
  pontuacaoPendente = null;
  atualizarHud();
}

function mostrarTela(nome) {
  for (const id of ["tela-inicio", "tela-pausa", "tela-fim"])
    $(id).classList.toggle("oculto", id !== nome);
  $("hud").classList.toggle("oculto", !(jogo.estado === "jogando" || jogo.estado === "pausado"));
}

// Fluxo de entrada: conta e ranking em pé, sem pedir pra virar.
// O aviso de virar só aparece depois de tocar em Jogar, se o celular
// continuar em pé; a partida só começa/continua deitado. No PC, direto.
const ehAparelhoDeToque = () =>
  window.matchMedia("(pointer: coarse) and (hover: none)").matches;
const celularEmPe = () => ehAparelhoDeToque() && window.innerHeight > window.innerWidth;
let aguardandoVirar = false;   // tocou em Jogar/Continuar e o celular está em pé
let retomarAoDeitar = false;   // true: retoma a partida pausada; false: começa a nova

function atualizarAvisoVirar() {
  document.body.classList.toggle("aguardando-virar", aguardandoVirar);
  $("tela-virar").setAttribute("aria-hidden", String(!aguardandoVirar));
}

async function travarPaisagem() {
  // No celular/PWA: tela cheia + trava deitado, onde o navegador permitir.
  if (!ehAparelhoDeToque()) return;
  try {
    if (!document.fullscreenElement) await canvas.parentElement.requestFullscreen();
    await screen.orientation?.lock?.("landscape");
  } catch { /* navegador não permite: o aviso de virar cuida do resto */ }
  // Dá um respiro pra rotação/resize acontecer antes de conferir a orientação.
  await new Promise((r) => setTimeout(r, 90));
}

function iniciarPartida() {
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  jogo.estado = "jogando";
  mostrarTela(null);
  som("onda");
}

let entrandoNaPartida = false; // evita toque duplo em Jogar/Continuar
async function comecar() {
  if (entrandoNaPartida) return;
  entrandoNaPartida = true;
  try {
    novaPartida();
    await travarPaisagem();
    if (celularEmPe()) {
      jogo.estado = "aguardando";
      aguardandoVirar = true; retomarAoDeitar = false;
      atualizarAvisoVirar();
      mostrarTela(null);
      return;
    }
    iniciarPartida();
  } finally { entrandoNaPartida = false; }
}
function pausar() {
  if (jogo.estado !== "jogando") return;
  jogo.estado = "pausado"; mostrarTela("tela-pausa");
}
async function continuar() {
  if (jogo.estado !== "pausado" || entrandoNaPartida) return;
  entrandoNaPartida = true;
  try {
    await travarPaisagem();
    if (celularEmPe()) {
      aguardandoVirar = true; retomarAoDeitar = true;
      atualizarAvisoVirar();
      mostrarTela(null);
      return;
    }
    iniciarPartida();
  } finally { entrandoNaPartida = false; }
}
function voltarInicio() {
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  jogo.estado = "inicio"; jogo.inimigos = [];
  mostrarTela("tela-inicio");
  try { screen.orientation?.unlock?.(); } catch { /* sem trava, sem problema */ }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

// Voltou pra retrato no meio da partida: pausa e pede pra deitar de novo.
// Deitou com o aviso aberto: a partida começa/continua sozinha.
function conferirOrientacao() {
  if (celularEmPe()) {
    if (jogo.estado === "jogando") {
      jogo.estado = "pausado";
      aguardandoVirar = true; retomarAoDeitar = true;
      atualizarAvisoVirar();
      mostrarTela(null);
    }
  } else if (aguardandoVirar) {
    iniciarPartida();
  }
}
window.addEventListener("resize", conferirOrientacao);
window.addEventListener("orientationchange", () => setTimeout(conferirOrientacao, 60));

$("btn-virar-voltar").addEventListener("click", () => {
  const estavaRetomando = retomarAoDeitar;
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  if (estavaRetomando && jogo.estado === "pausado") mostrarTela("tela-pausa");
  else voltarInicio();
});

$("btn-jogar").addEventListener("click", comecar);
$("btn-de-novo").addEventListener("click", comecar);
$("btn-continuar").addEventListener("click", continuar);
$("btn-reiniciar-pausa").addEventListener("click", comecar);
$("btn-sair-pausa").addEventListener("click", voltarInicio);
$("btn-fim-inicio").addEventListener("click", voltarInicio);
$("btn-pausa").addEventListener("click", (e) => { e.stopPropagation(); pausar(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) pausar(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "r" || e.key === "R") recarregar();
  if (e.key === "p" || e.key === "P" || e.key === "Escape")
    jogo.estado === "jogando" ? pausar() : continuar();
});

function atualizarHud() {
  $("hud-pontos").textContent = fmt(jogo.pontos);
  $("hud-onda").textContent = ondaAtual();
  const combo = $("hud-combo");
  combo.textContent = `x${multiplicador()}${jogo.combo > 1 ? ` (${jogo.combo})` : ""}`;
  combo.classList.toggle("quente", multiplicador() > 1);
  $("hud-vidas").textContent = "❤️".repeat(Math.max(0, jogo.vidas)) || "💀";
  $("hud-balas").textContent = "●".repeat(jogo.balas) + "○".repeat(6 - jogo.balas);
  $("recarregando").classList.toggle("oculto", jogo.recarregando <= 0);
}

function recarregar() {
  if (jogo.estado !== "jogando" || jogo.recarregando > 0 || jogo.balas === 6) return;
  jogo.recarregando = 1150;
  som("recarga");
  atualizarHud();
}

function sortearTipo() {
  const onda = ondaAtual(), r = Math.random();
  if (r < 0.12) return "refem";
  if (r < 0.16) return "dourado";
  if (onda >= 2 && r < 0.32) return "blindado";
  if (r < 0.54) return "ligeiro";
  return "comum";
}

function nascerInimigo() {
  const livres = COBERTURAS.filter((c) => !jogo.inimigos.some((i) => i.cobertura === c));
  if (!livres.length) return;
  const cobertura = livres[Math.floor(Math.random() * livres.length)];
  const tipo = sortearTipo();
  const cfg = TIPOS[tipo];
  const fica = Math.max(cfg.minimo, cfg.fica - (ondaAtual() - 1) * 130) * (0.9 + Math.random() * 0.25);
  jogo.inimigos.push({
    cobertura, tipo, hp: cfg.hp || 1, fase: "subindo", t: 0, fica,
    flash: 0, variacao: Math.random(),
  });
}

function textoFlutuante(x, y, texto, cor = "#ffe9c9", tamanho = 22) {
  jogo.textos.push({ x, y, texto, cor, tamanho, t: 0 });
}
function explodir(x, y, cor, n = 14) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 220;
    jogo.particulas.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 80,
      vida: 450 + Math.random() * 400, t: 0, cor, r: 2 + Math.random() * 3.5 });
  }
}

function levarDano(inimigo) {
  jogo.vidas--; jogo.combo = 0; jogo.danoEm = 420; jogo.tremor = 9;
  som("tiro-inimigo"); setTimeout(() => som("dano"), 90);
  const p = posicaoInimigo(inimigo);
  textoFlutuante(p.x, p.y - 130 * escala(inimigo), "Ele atirou em você! 💥", "#ff9d9d", 24);
  atualizarHud();
  if (jogo.vidas <= 0) fimDeJogo();
}

function atirar(x, y) {
  if (jogo.estado !== "jogando") return;
  if (jogo.recarregando > 0) return;
  if (jogo.balas <= 0) { recarregar(); return; }
  jogo.balas--; jogo.stats.shots++;
  som("tiro");
  jogo.tracers.push({ x, y, t: 0 });
  explodir(x, y, "#ffd98a", 5);
  if (jogo.balas === 0) recarregar();

  // Da frente pra trás: quem está na frente recebe o tiro.
  const ordenados = [...jogo.inimigos].sort((a, b) => b.cobertura.y - a.cobertura.y);
  for (const inimigo of ordenados) {
    if (inimigo.fase === "caindo" || inimigo.fase === "descendo") continue;
    const acerto = testarAcerto(inimigo, x, y);
    if (!acerto) continue;
    acertar(inimigo, acerto, x, y);
    atualizarHud();
    return;
  }
  jogo.combo = 0; // errou: combo zera
  textoFlutuante(x, y - 18, "Errou!", "#e0b98a", 17);
  atualizarHud();
}

function acertar(inimigo, onde, x, y) {
  jogo.stats.hits++;
  const p = posicaoInimigo(inimigo), s = escala(inimigo);
  if (inimigo.tipo === "refem") {
    jogo.combo = 0;
    jogo.pontos = Math.max(0, jogo.pontos - 300);
    inimigo.fase = "descendo"; inimigo.t = 0;
    som("refem");
    textoFlutuante(p.x, p.y - 140 * s, "Refém! −300 😱", "#ff9d9d", 25);
    return;
  }
  inimigo.hp--;
  inimigo.flash = 130;
  if (inimigo.hp > 0) { // blindado aguentou
    som("acerto");
    explodir(x, y, "#cfd6de", 10);
    textoFlutuante(p.x, p.y - 140 * s, "Blindado! Mais um! 🛡️", "#cfd6de", 20);
    return;
  }
  jogo.stats.kills++;
  jogo.combo++;
  const headshot = onde === "cabeca";
  if (headshot) jogo.stats.headshots++;
  const base = TIPOS[inimigo.tipo].pontos;
  const ganho = Math.round(base * (headshot ? 1.5 : 1) * multiplicador());
  jogo.pontos += ganho;
  inimigo.fase = "caindo"; inimigo.t = 0;
  som(inimigo.tipo === "dourado" ? "dourado" : headshot ? "headshot" : "acerto");
  explodir(x, y, inimigo.tipo === "dourado" ? "#ffd23e" : "#ffb02e", headshot ? 22 : 14);
  textoFlutuante(p.x, p.y - 145 * s,
    `${headshot ? "HEADSHOT! " : ""}+${fmt(ganho)}`,
    inimigo.tipo === "dourado" ? "#ffd23e" : headshot ? "#ffb02e" : "#ffe9c9",
    headshot ? 27 : 22);

  const onda = ondaAtual();
  if (onda > jogo.ondaVista) {
    jogo.ondaVista = onda;
    som("onda");
    textoFlutuante(W / 2, H * 0.3, `🌊 Onda ${onda} — mais rápido!`, "#ffb02e", 34);
  }
}

canvas.addEventListener("pointerdown", (e) => {
  const r = canvas.getBoundingClientRect();
  atirar(e.clientX - r.left, e.clientY - r.top);
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

// Geometria do inimigo (compartilhada entre desenho e acerto)
function escala(inimigo) { return Math.min(W / 960, H / 540) * inimigo.cobertura.s * 1.55; }
function posicaoInimigo(inimigo) {
  return { x: inimigo.cobertura.x * W, y: inimigo.cobertura.y * H };
}
function progresso(inimigo) { // 0 escondido, 1 todo pra fora da cobertura
  if (inimigo.fase === "subindo") return Math.min(1, inimigo.t / 190);
  if (inimigo.fase === "mirando") return 1;
  if (inimigo.fase === "descendo") return Math.max(0, 1 - inimigo.t / 220);
  return 1; // caindo: gira pra trás no desenho
}
function testarAcerto(inimigo, x, y) {
  const p = progresso(inimigo);
  if (p < 0.35) return null;
  const s = escala(inimigo), pos = posicaoInimigo(inimigo);
  const altura = 118 * s, topo = pos.y - altura * p;
  const cabecaY = topo + 24 * s, cabecaR = 21 * s;
  if (Math.hypot(x - pos.x, y - cabecaY) <= cabecaR + 6) return "cabeca";
  const largura = 34 * s, fundoCorpo = pos.y - 30 * s;
  if (Math.abs(x - pos.x) <= largura && y > cabecaY && y <= fundoCorpo) return "corpo";
  return null;
}

function atualizar(dt) {
  for (const lista of [jogo.particulas, jogo.textos, jogo.tracers]) {
    for (let i = lista.length - 1; i >= 0; i--) {
      lista[i].t += dt;
      if (lista[i].t > (lista[i].vida || 850)) lista.splice(i, 1);
    }
  }
  for (const p of jogo.particulas) {
    p.x += p.vx * dt / 1000; p.y += p.vy * dt / 1000; p.vy += 520 * dt / 1000;
  }
  if (jogo.danoEm > 0) jogo.danoEm -= dt;
  if (jogo.tremor > 0) jogo.tremor = Math.max(0, jogo.tremor - dt / 28);
  if (jogo.estado !== "jogando") return;

  jogo.tempoAtivo += dt;
  if (jogo.recarregando > 0) {
    jogo.recarregando -= dt;
    if (jogo.recarregando <= 0) { jogo.balas = 6; som("recarga"); }
    atualizarHud();
  }

  jogo.spawnEm -= dt;
  const maxSimultaneos = Math.min(6, 2 + Math.floor(ondaAtual() / 2));
  if (jogo.spawnEm <= 0 && jogo.inimigos.filter((i) => i.fase !== "caindo").length < maxSimultaneos) {
    nascerInimigo();
    jogo.spawnEm = Math.max(420, 1050 - ondaAtual() * 65) * (0.75 + Math.random() * 0.5);
  }

  for (let i = jogo.inimigos.length - 1; i >= 0; i--) {
    const inimigo = jogo.inimigos[i];
    inimigo.t += dt;
    if (inimigo.flash > 0) inimigo.flash -= dt;
    if (inimigo.fase === "subindo" && inimigo.t >= 190) { inimigo.fase = "mirando"; inimigo.t = 0; }
    else if (inimigo.fase === "mirando" && inimigo.t >= inimigo.fica) {
      if (inimigo.tipo === "refem") { inimigo.fase = "descendo"; inimigo.t = 0; }
      else { jogo.inimigos.splice(i, 1); levarDano(inimigo); if (jogo.estado !== "jogando") return; }
    }
    else if (inimigo.fase === "descendo" && inimigo.t >= 220) jogo.inimigos.splice(i, 1);
    else if (inimigo.fase === "caindo" && inimigo.t >= 420) jogo.inimigos.splice(i, 1);
  }
}

// ---------------- Desenho ----------------
function desenharCena(agora) {
  const tremorX = jogo.tremor ? (Math.random() - .5) * jogo.tremor : 0;
  const tremorY = jogo.tremor ? (Math.random() - .5) * jogo.tremor : 0;
  ctx.save();
  ctx.translate(tremorX, tremorY);

  // Céu do entardecer
  const ceu = ctx.createLinearGradient(0, 0, 0, H * .62);
  ceu.addColorStop(0, "#5b2a6e"); ceu.addColorStop(.45, "#c94f3d");
  ceu.addColorStop(.8, "#f28c3c"); ceu.addColorStop(1, "#ffc46b");
  ctx.fillStyle = ceu; ctx.fillRect(-12, -12, W + 24, H * .64 + 12);
  // Sol baixo
  const solX = W * .8, solY = H * .4, solR = H * .085;
  const brilho = ctx.createRadialGradient(solX, solY, solR * .3, solX, solY, solR * 3.2);
  brilho.addColorStop(0, "rgba(255,214,120,.85)"); brilho.addColorStop(1, "rgba(255,170,60,0)");
  ctx.fillStyle = brilho; ctx.fillRect(solX - solR * 3.2, solY - solR * 3.2, solR * 6.4, solR * 6.4);
  ctx.fillStyle = "#ffd977"; ctx.beginPath(); ctx.arc(solX, solY, solR, 0, 7); ctx.fill();
  // Nuvens finas
  ctx.fillStyle = "rgba(255,190,140,.5)";
  for (let i = 0; i < 5; i++) {
    const nx = ((i * .23 + agora / 240000) % 1.15) * W - W * .07, ny = H * (.08 + i * .055);
    ctx.beginPath(); ctx.ellipse(nx, ny, W * .07, H * .014, 0, 0, 7); ctx.fill();
  }
  // Mesas ao fundo
  ctx.fillStyle = "#8a4438";
  mesa(W * .02, H * .47, W * .2, H * .17); mesa(W * .62, H * .47, W * .24, H * .13);
  ctx.fillStyle = "#6e342e";
  mesa(W * .3, H * .47, W * .16, H * .1); mesa(W * .88, H * .47, W * .16, H * .2);

  desenharCidade();
  // Chão de terra e rua
  const chao = ctx.createLinearGradient(0, H * .47, 0, H);
  chao.addColorStop(0, "#b06a35"); chao.addColorStop(1, "#6e3c1c");
  ctx.fillStyle = chao; ctx.fillRect(-12, H * .47, W + 24, H * .53 + 12);
  ctx.fillStyle = "rgba(255,205,150,.16)";
  ctx.beginPath(); ctx.ellipse(W / 2, H * .8, W * .46, H * .17, 0, 0, 7); ctx.fill();
  ctx.fillStyle = "rgba(60,30,12,.35)";
  for (let i = 0; i < 26; i++) {
    const px = ((i * 197) % 100) / 100 * W, py = H * (.52 + ((i * 89) % 44) / 100);
    ctx.beginPath(); ctx.ellipse(px, py, 7 + (i % 4) * 5, 2.4, 0, 0, 7); ctx.fill();
  }
  cacto(W * .035, H * .66, H * .13); cacto(W * .965, H * .7, H * .16);

  // Coberturas + inimigos, de trás pra frente
  const ordenadas = [...COBERTURAS].sort((a, b) => a.y - b.y);
  for (const cobertura of ordenadas) {
    const inimigo = jogo.inimigos.find((i) => i.cobertura === cobertura);
    if (inimigo) desenharInimigo(inimigo);
    desenharCobertura(cobertura);
  }

  // Traçantes, partículas e textos
  for (const t of jogo.tracers) {
    ctx.strokeStyle = `rgba(255,230,160,${1 - t.t / 130})`; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(W / 2, H + 6); ctx.lineTo(t.x, t.y); ctx.stroke();
    ctx.fillStyle = "#fff3c4"; ctx.beginPath(); ctx.arc(t.x, t.y, 5, 0, 7); ctx.fill();
  }
  for (const p of jogo.particulas) {
    ctx.globalAlpha = 1 - p.t / p.vida; ctx.fillStyle = p.cor;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = "center"; ctx.font = "800 22px system-ui, sans-serif";
  for (const t of jogo.textos) {
    ctx.globalAlpha = 1 - t.t / 850;
    ctx.font = `800 ${t.tamanho}px system-ui, sans-serif`;
    ctx.lineWidth = 5; ctx.strokeStyle = "rgba(40,18,4,.85)";
    const y = t.y - t.t * .045;
    ctx.strokeText(t.texto, t.x, y); ctx.fillStyle = t.cor; ctx.fillText(t.texto, t.x, y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  if (jogo.danoEm > 0) { // vinheta vermelha do dano
    const v = ctx.createRadialGradient(W/2, H/2, H * .32, W/2, H/2, H * .85);
    v.addColorStop(0, "rgba(200,30,30,0)");
    v.addColorStop(1, `rgba(200,30,30,${.55 * jogo.danoEm / 420})`);
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  }
}

function mesa(x, baseY, largura, altura) {
  ctx.beginPath();
  ctx.moveTo(x, baseY); ctx.lineTo(x + largura * .14, baseY - altura);
  ctx.lineTo(x + largura * .86, baseY - altura); ctx.lineTo(x + largura, baseY);
  ctx.closePath(); ctx.fill();
}
function cacto(x, baseY, altura) {
  ctx.strokeStyle = "#2e6b3e"; ctx.lineCap = "round"; ctx.lineWidth = altura * .13;
  ctx.beginPath(); ctx.moveTo(x, baseY); ctx.lineTo(x, baseY - altura); ctx.stroke();
  ctx.lineWidth = altura * .09;
  ctx.beginPath(); ctx.moveTo(x, baseY - altura * .55);
  ctx.lineTo(x - altura * .24, baseY - altura * .55); ctx.lineTo(x - altura * .24, baseY - altura * .78); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x, baseY - altura * .68);
  ctx.lineTo(x + altura * .24, baseY - altura * .68); ctx.lineTo(x + altura * .24, baseY - altura * .92); ctx.stroke();
}

function desenharCidade() {
  const base = H * .485;
  const predios = [
    { x: .015, w: .13, h: .21, cor: "#7a4a2c", nome: "HOTEL" },
    { x: .155, w: .115, h: .16, cor: "#8a5a34", nome: "BANCO" },
    { x: .28, w: .14, h: .235, cor: "#6e4026", nome: "SALOON" },
    { x: .43, w: .11, h: .15, cor: "#83552f", nome: "LOJA" },
    { x: .55, w: .125, h: .19, cor: "#74462a", nome: "XERIFE" },
    { x: .685, w: .105, h: .145, cor: "#8a5a34", nome: "BAR" },
    { x: .80, w: .13, h: .22, cor: "#6e4026", nome: "ESTÁBULO" },
    { x: .94, w: .09, h: .17, cor: "#7a4a2c", nome: "" },
  ];
  for (const p of predios) {
    const x = p.x * W, w = p.w * W, h = p.h * H, y = base - h;
    ctx.fillStyle = p.cor; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "rgba(0,0,0,.28)"; ctx.fillRect(x - 3, y - H * .018, w + 6, H * .026); // telhado falso
    ctx.strokeStyle = "rgba(0,0,0,.22)"; ctx.lineWidth = 1;
    for (let i = 1; i < 5; i++) { ctx.beginPath(); ctx.moveTo(x, y + h * i / 5); ctx.lineTo(x + w, y + h * i / 5); ctx.stroke(); }
    if (p.nome) {
      ctx.fillStyle = "#f7d9a8"; ctx.textAlign = "center";
      ctx.font = `800 ${Math.max(9, H * .026)}px Georgia, serif`;
      ctx.fillText(p.nome, x + w / 2, y + H * .042);
    }
    // Janelas acesas e porta
    ctx.fillStyle = "#ffd977";
    ctx.fillRect(x + w * .14, y + h * .34, w * .2, h * .24);
    ctx.fillRect(x + w * .66, y + h * .34, w * .2, h * .24);
    ctx.fillStyle = "rgba(30,15,5,.85)";
    ctx.fillRect(x + w * .4, base - h * .42, w * .2, h * .42);
    ctx.fillStyle = "rgba(0,0,0,.3)";
    ctx.fillRect(x - 4, base - H * .012, w + 8, H * .012); // calçada de madeira
  }
  // Caixa d'água
  const tx = W * .495, ty = H * .2;
  ctx.strokeStyle = "#4a2c16"; ctx.lineWidth = Math.max(3, H * .008);
  ctx.beginPath();
  ctx.moveTo(tx - W * .022, base); ctx.lineTo(tx - W * .012, ty + H * .07);
  ctx.moveTo(tx + W * .022, base); ctx.lineTo(tx + W * .012, ty + H * .07); ctx.stroke();
  ctx.fillStyle = "#8a5a34";
  ctx.beginPath(); ctx.ellipse(tx, ty, W * .032, H * .045, 0, 0, 7); ctx.fill();
  ctx.fillRect(tx - W * .032, ty, W * .064, H * .055);
  ctx.fillStyle = "#6e4026";
  ctx.beginPath(); ctx.moveTo(tx - W * .036, ty - H * .01); ctx.lineTo(tx, ty - H * .075);
  ctx.lineTo(tx + W * .036, ty - H * .01); ctx.closePath(); ctx.fill();
}

function desenharCobertura(c) {
  const x = c.x * W, y = c.y * H, s = Math.min(W / 960, H / 540) * c.s * 1.55;
  ctx.fillStyle = "rgba(0,0,0,.3)";
  ctx.beginPath(); ctx.ellipse(x, y + 4 * s, 52 * s, 9 * s, 0, 0, 7); ctx.fill();
  if (c.tipo === "caixa") {
    caixa(x - 46 * s, y - 58 * s, 56 * s, 58 * s, "#9a6a38");
    caixa(x + 2 * s, y - 42 * s, 44 * s, 42 * s, "#7f5527");
  } else if (c.tipo === "barril") {
    barril(x - 26 * s, y, 30 * s, 62 * s); barril(x + 24 * s, y, 26 * s, 52 * s);
  } else if (c.tipo === "pedra") {
    ctx.fillStyle = "#7d7468";
    ctx.beginPath(); ctx.ellipse(x, y - 22 * s, 54 * s, 34 * s, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = "#948a7c";
    ctx.beginPath(); ctx.ellipse(x - 16 * s, y - 38 * s, 30 * s, 18 * s, -.3, Math.PI, 0); ctx.fill();
  } else { // cocho de água
    ctx.fillStyle = "#6e4a26"; ctx.fillRect(x - 56 * s, y - 34 * s, 112 * s, 34 * s);
    ctx.fillStyle = "#4f7f9e"; ctx.fillRect(x - 50 * s, y - 34 * s, 100 * s, 8 * s);
    ctx.strokeStyle = "rgba(0,0,0,.3)"; ctx.lineWidth = 2;
    ctx.strokeRect(x - 56 * s, y - 34 * s, 112 * s, 34 * s);
  }
}
function caixa(x, y, w, h, cor) {
  ctx.fillStyle = cor; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = "rgba(50,28,8,.7)"; ctx.lineWidth = 2.5; ctx.strokeRect(x, y, w, h);
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y + h);
  ctx.moveTo(x + w, y); ctx.lineTo(x, y + h); ctx.stroke();
}
function barril(x, baseY, raio, altura) {
  const y = baseY - altura;
  ctx.fillStyle = "#8a5a2e";
  ctx.beginPath(); ctx.ellipse(x, baseY - altura / 2, raio, altura / 2, 0, 0, 7); ctx.fill();
  ctx.fillStyle = "#a06a36"; ctx.beginPath(); ctx.ellipse(x, y + 3, raio * .92, raio * .34, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = "rgba(40,22,6,.75)"; ctx.lineWidth = 3;
  for (const f of [.22, .55, .86]) {
    ctx.beginPath(); ctx.ellipse(x, baseY - altura * f, raio * .99, raio * .3, 0, 0, Math.PI); ctx.stroke();
  }
}

function desenharInimigo(inimigo) {
  const cfg = TIPOS[inimigo.tipo], s = escala(inimigo), pos = posicaoInimigo(inimigo);
  const p = progresso(inimigo), altura = 118 * s, topo = pos.y - altura * p;
  ctx.save();
  if (inimigo.fase === "caindo") { // gira pra trás ao cair
    const giro = Math.min(1, inimigo.t / 420);
    ctx.translate(pos.x, pos.y); ctx.rotate(giro * 1.25); ctx.globalAlpha = 1 - giro * .55;
    ctx.translate(-pos.x, -pos.y);
  }
  const flash = inimigo.flash > 0;
  const roupa = flash ? "#ffffff" : cfg.roupa, pele = flash ? "#ffffff" : cfg.pele;
  const ombroY = topo + 52 * s;
  // Braços
  ctx.strokeStyle = roupa; ctx.lineCap = "round"; ctx.lineWidth = 13 * s;
  ctx.beginPath();
  if (inimigo.tipo === "refem") { // mãos pra cima!
    ctx.moveTo(pos.x - 26 * s, ombroY); ctx.lineTo(pos.x - 44 * s, topo - 6 * s);
    ctx.moveTo(pos.x + 26 * s, ombroY); ctx.lineTo(pos.x + 44 * s, topo - 6 * s);
  } else { // arma apontada pra você
    ctx.moveTo(pos.x - 26 * s, ombroY); ctx.lineTo(pos.x - 8 * s, ombroY + 34 * s);
    ctx.moveTo(pos.x + 26 * s, ombroY); ctx.lineTo(pos.x + 10 * s, ombroY + 34 * s);
  }
  ctx.stroke();
  // Corpo
  ctx.fillStyle = roupa;
  ctx.beginPath();
  ctx.moveTo(pos.x - 32 * s, pos.y); ctx.lineTo(pos.x - 27 * s, ombroY - 8 * s);
  ctx.quadraticCurveTo(pos.x, ombroY - 20 * s, pos.x + 27 * s, ombroY - 8 * s);
  ctx.lineTo(pos.x + 32 * s, pos.y); ctx.closePath(); ctx.fill();
  ctx.fillStyle = inimigo.tipo === "refem" ? "#b8a888" : "rgba(255,235,200,.85)";
  ctx.beginPath(); ctx.moveTo(pos.x - 10 * s, ombroY - 12 * s);
  ctx.lineTo(pos.x + 10 * s, ombroY - 12 * s); ctx.lineTo(pos.x, ombroY + 26 * s);
  ctx.closePath(); ctx.fill();
  if (inimigo.tipo === "blindado") { // colete de metal
    ctx.fillStyle = flash ? "#fff" : "#9aa3ad";
    ctx.fillRect(pos.x - 24 * s, ombroY - 4 * s, 48 * s, 44 * s);
    ctx.fillStyle = "#6e767f";
    for (const dx of [-16, 0, 16]) { ctx.beginPath(); ctx.arc(pos.x + dx * s, ombroY + 12 * s, 3.4 * s, 0, 7); ctx.fill(); }
  }
  if (inimigo.tipo !== "refem" && inimigo.fase !== "caindo") { // revólver
    ctx.fillStyle = "#2b2b30";
    ctx.fillRect(pos.x + 2 * s, ombroY + 28 * s, 9 * s, 22 * s);
    ctx.beginPath(); ctx.arc(pos.x + 6 * s, ombroY + 52 * s, 6.5 * s, 0, 7); ctx.fill();
  }
  // Cabeça
  const cabecaY = topo + 24 * s;
  ctx.fillStyle = pele;
  ctx.beginPath(); ctx.arc(pos.x, cabecaY, 20 * s, 0, 7); ctx.fill();
  ctx.fillStyle = "#3a2412"; // olhos / sobrancelha brava ou assustada
  if (inimigo.tipo === "refem") {
    ctx.beginPath(); ctx.arc(pos.x - 7 * s, cabecaY - 2 * s, 2.6 * s, 0, 7);
    ctx.arc(pos.x + 7 * s, cabecaY - 2 * s, 2.6 * s, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(pos.x, cabecaY + 10 * s, 4.5 * s, 6 * s, 0, 0, 7); ctx.fill();
  } else {
    ctx.lineWidth = 3 * s; ctx.strokeStyle = "#3a2412";
    ctx.beginPath();
    ctx.moveTo(pos.x - 12 * s, cabecaY - 7 * s); ctx.lineTo(pos.x - 3 * s, cabecaY - 3 * s);
    ctx.moveTo(pos.x + 12 * s, cabecaY - 7 * s); ctx.lineTo(pos.x + 3 * s, cabecaY - 3 * s); ctx.stroke();
    ctx.fillRect(pos.x - 11 * s, cabecaY + 8 * s, 22 * s, 4.5 * s); // bigode
  }
  // Chapéu / capacete / lenço
  if (inimigo.tipo === "blindado") {
    ctx.fillStyle = flash ? "#fff" : "#7c848e";
    ctx.beginPath(); ctx.arc(pos.x, cabecaY - 4 * s, 21 * s, Math.PI, 0); ctx.fill();
    ctx.fillRect(pos.x - 23 * s, cabecaY - 6 * s, 46 * s, 5 * s);
  } else if (cfg.chapeu) {
    ctx.fillStyle = flash ? "#fff" : cfg.chapeu;
    ctx.beginPath(); ctx.ellipse(pos.x, cabecaY - 13 * s, 31 * s, 7.5 * s, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(pos.x, cabecaY - 24 * s, 17 * s, 13 * s, 0, Math.PI, 0); ctx.fill();
    ctx.fillRect(pos.x - 17 * s, cabecaY - 24 * s, 34 * s, 11 * s);
    if (inimigo.tipo === "dourado") {
      ctx.fillStyle = "#fff3c4";
      ctx.font = `${15 * s}px system-ui`; ctx.textAlign = "center";
      ctx.fillText("★", pos.x, cabecaY - 18 * s);
    }
  } else { // refém: cabelo
    ctx.fillStyle = "#5b3a1e";
    ctx.beginPath(); ctx.arc(pos.x, cabecaY - 6 * s, 20 * s, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
  }
  ctx.restore();

  // Anel do tempo: quando fechar, ele atira
  if (inimigo.fase === "mirando" && inimigo.tipo !== "refem") {
    const resta = 1 - inimigo.t / inimigo.fica;
    ctx.lineWidth = 4; ctx.strokeStyle = resta < .3 ? "#e5484d" : "rgba(255,233,201,.85)";
    ctx.beginPath();
    ctx.arc(pos.x, topo - 16 * s, 11 * s, -Math.PI / 2, -Math.PI / 2 + resta * Math.PI * 2);
    ctx.stroke();
  }
  if (inimigo.tipo === "refem" && inimigo.fase === "mirando") {
    ctx.font = `800 ${19 * s}px system-ui`; ctx.textAlign = "center";
    ctx.fillStyle = "#fff"; ctx.strokeStyle = "rgba(40,18,4,.8)"; ctx.lineWidth = 4;
    ctx.strokeText("🙌 não atire!", pos.x, topo - 14 * s);
    ctx.fillText("🙌 não atire!", pos.x, topo - 14 * s);
  }
}

// ---------------- Fim de jogo e ranking ----------------
async function enviarPontuacao(partida) {
  const el = $("fim-ranking");
  el.textContent = "Enviando sua pontuação pro ranking…";
  try {
    const dados = await api("/api/scores", { method: "POST", body: JSON.stringify(partida) });
    el.innerHTML = `🏆 Pontuação enviada! Você está em <strong>#${dados.pos}</strong> no ranking global` +
      (dados.best > partida.score ? ` (seu recorde é ${fmt(dados.best)}).` : " — novo recorde seu! 🎉");
  } catch (e) {
    el.textContent = `Não consegui enviar a pontuação: ${e.message}`;
  }
}

function fimDeJogo() {
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  jogo.estado = "fim";
  som("fim");
  const partida = {
    score: jogo.pontos, wave: ondaAtual(),
    shots: jogo.stats.shots, hits: jogo.stats.hits,
    headshots: jogo.stats.headshots, kills: jogo.stats.kills,
    durationSec: Math.max(3, Math.round(jogo.tempoAtivo / 1000)),
  };
  const precisao = partida.shots ? Math.round(partida.hits / partida.shots * 100) : 0;
  $("fim-pontos").textContent = fmt(partida.score);
  $("fim-stats").innerHTML = `
    <div class="stat"><small>Onda</small><strong>${partida.wave}</strong></div>
    <div class="stat"><small>Abates</small><strong>${partida.kills}</strong></div>
    <div class="stat"><small>Headshots</small><strong>${partida.headshots}</strong></div>
    <div class="stat"><small>Precisão</small><strong>${precisao}%</strong></div>
    <div class="stat"><small>Tempo</small><strong>${partida.durationSec}s</strong></div>`;
  mostrarTela("tela-fim");
  if (usuario) {
    enviarPontuacao(partida);
  } else {
    pontuacaoPendente = partida;
    $("fim-ranking").innerHTML =
      `Você jogou como visitante. <button id="fim-login" class="btn btn-fantasma" type="button">` +
      `Entrar / criar conta</button> pra essa pontuação entrar no ranking.`;
    $("fim-login").addEventListener("click", () => abrirConta("cadastro"));
  }
}

// Laço principal (a cena anima mesmo nas telas de início/fim)
let ultimo = performance.now();
function laco(agora) {
  const dt = Math.min(50, agora - ultimo);
  ultimo = agora;
  atualizar(dt);
  desenharCena(agora);
  requestAnimationFrame(laco);
}
requestAnimationFrame(laco);
carregarSessao();
if ("serviceWorker" in navigator && window.isSecureContext)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
