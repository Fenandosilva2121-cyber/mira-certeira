"use strict";
/* Floresta Aberta — mundo aberto 3D (Three.js via CDN) no portal JogosDaqui.
   Rio com ponte, aldeia indígena, posto da polícia ambiental, acampamento
   madeireiro, área de replantio, animais, dia/noite e minimapa.
   Escolha quem ser: madeireiro ilegal, polícia ambiental, índio ou onça.
   Visitante joga sem conta; logado envia a pontuação pro ranking do jogo.
   Pontos (mesma fórmula validada no servidor, functions/_lib.js):
   árvore 40 · tora 80 · prisão 120 · libertado 100 · muda 50 · açaí 30
   cura 90 · espantado 70 · caça 110 · água 20
   + 150 por objetivo da missão + 500 ao completar a missão. */

const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString("pt-BR");
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;
const dist2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const aleatorio = (min, max) => min + Math.random() * (max - min);
// RNG com semente: a floresta nasce igual em toda visita.
let semente = 20261226;
const rng = () => { semente = (semente * 1664525 + 1013904223) >>> 0; return semente / 4294967296; };
const rngEntre = (min, max) => min + rng() * (max - min);

const PAPEIS = {
  1: {
    nome: "Madeireiro ilegal", icone: "🪓",
    resumo: "🪓 <strong>Missão:</strong> derrube 5 árvores, entregue 5 toras no caminhão " +
      "e chegue a 12 toras entregues. Quanto mais toras, mais a polícia te procura!",
    objetivos: [
      { acao: "arvores", meta: 5, texto: "Derrubar 5 árvores" },
      { acao: "toras", meta: 5, texto: "Entregar 5 toras no caminhão" },
      { acao: "toras", meta: 12, texto: "Entregar 12 toras no total" },
    ],
    valores: { arvores: 40, toras: 80 },
    nascimento: { x: 62, z: -34 },
  },
  2: {
    nome: "Polícia ambiental", icone: "👮",
    resumo: "👮 <strong>Missão:</strong> prenda 3 madeireiros, liberte 3 animais " +
      "das gaiolas do acampamento e chegue a 6 prisões.",
    objetivos: [
      { acao: "prisoes", meta: 3, texto: "Prender 3 madeireiros" },
      { acao: "libertados", meta: 3, texto: "Libertar 3 animais das gaiolas" },
      { acao: "prisoes", meta: 6, texto: "Prender 6 madeireiros no total" },
    ],
    valores: { prisoes: 120, libertados: 100 },
    nascimento: { x: -45, z: -44 },
  },
  3: {
    nome: "Índio", icone: "🏹",
    resumo: "🏹 <strong>Missão:</strong> plante 5 mudas na área de replantio, " +
      "colha 5 cachos de açaí e cure 3 animais feridos. Espantar invasor também pontua!",
    objetivos: [
      { acao: "mudas", meta: 5, texto: "Plantar 5 mudas" },
      { acao: "acai", meta: 5, texto: "Colher 5 açaís" },
      { acao: "curas", meta: 3, texto: "Curar 3 animais" },
    ],
    valores: { mudas: 50, acai: 30, curas: 90, espantados: 70 },
    nascimento: { x: -55, z: 30 },
  },
  4: {
    nome: "Onça-pintada", icone: "🐆",
    resumo: "🐆 <strong>Missão:</strong> cace 3 presas, beba água no rio 2 vezes " +
      "e chegue a 6 caças. Cuidado com as armadilhas de metal na mata!",
    objetivos: [
      { acao: "cacadas", meta: 3, texto: "Caçar 3 presas" },
      { acao: "agua", meta: 2, texto: "Beber água no rio 2 vezes" },
      { acao: "cacadas", meta: 6, texto: "Caçar 6 presas no total" },
    ],
    valores: { cacadas: 110, agua: 20 },
    nascimento: { x: 14, z: 52 },
  },
};
const ACOES = ["arvores", "toras", "prisoes", "libertados", "mudas",
  "acai", "curas", "espantados", "cacadas", "agua"];

let papelEscolhido = 1;
JogosDaquiConta.iniciar({
  jogo: "floresta-aberta",
  aoMudarUsuario(usuario) {
    $("btn-jogar").textContent = usuario ? "▶ Jogar" : "▶ Jogar sem conta";
  },
});
function atualizarResumoMissao() {
  $("missao-resumo").innerHTML = PAPEIS[papelEscolhido].resumo;
}
document.querySelectorAll(".personagem").forEach((btn) => {
  btn.addEventListener("click", () => {
    papelEscolhido = Number(btn.dataset.papel);
    document.querySelectorAll(".personagem").forEach((b) => {
      const sel = b === btn;
      b.classList.toggle("selecionado", sel);
      b.setAttribute("aria-checked", String(sel));
    });
    atualizarResumoMissao();
    bip(660, 0.09, "triangle", 0.12);
  });
});
atualizarResumoMissao();

// ---------------- Sons sintetizados ----------------
let audioCtx = null;
let somLigado = localStorage.getItem("fa-som") !== "0";
function garantirAudio() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  } catch { return null; }
}
function bip(freq, dur, tipo = "triangle", vol = 0.18, desliza = null) {
  if (!somLigado || !garantirAudio()) return;
  try {
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
    osc.type = tipo; osc.frequency.setValueAtTime(freq, t);
    if (desliza) osc.frequency.exponentialRampToValueAtTime(desliza, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(audioCtx.destination); osc.start(t); osc.stop(t + dur);
  } catch { /* sem áudio, sem problema */ }
}
function ruido(dur, vol, freqFiltro) {
  if (!somLigado || !garantirAudio()) return;
  try {
    const t = audioCtx.currentTime;
    const buffer = audioCtx.createBuffer(1, audioCtx.sampleRate * dur, audioCtx.sampleRate);
    const canal = buffer.getChannelData(0);
    for (let i = 0; i < canal.length; i++) canal[i] = (Math.random() * 2 - 1) * (1 - i / canal.length);
    const fonte = audioCtx.createBufferSource(); fonte.buffer = buffer;
    const filtro = audioCtx.createBiquadFilter(); filtro.type = "lowpass"; filtro.frequency.value = freqFiltro;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    fonte.connect(filtro).connect(g).connect(audioCtx.destination); fonte.start(t);
  } catch { /* idem */ }
}
const somSucesso = () => { bip(660, 0.12, "triangle", 0.16); setTimeout(() => bip(880, 0.16, "triangle", 0.16), 90); };
const somMissao = () => [523, 659, 784, 1046].forEach((f, i) =>
  setTimeout(() => bip(f, 0.22, "triangle", 0.18), i * 120));
const somPassaro = () => bip(aleatorio(2200, 3200), 0.14, "sine", 0.035, aleatorio(1600, 2400));

// ---------------- Estado da sessão ----------------
const jogo = {
  estado: "inicio", // inicio | aguardando | jogando | pausado | fim
  papel: 1,
  contagens: Object.fromEntries(ACOES.map((a) => [a, 0])),
  tempo: 0, vigor: 100, torasCarregadas: 0, procurado: 0,
  missaoCompleta: false, ultimoEnvio: -1, imunidade: 0, beberEm: 0,
  objetivosFeitos: [false, false, false],
};
const jogador = {
  pos: { x: 62, z: -34 }, y: 0, vy: 0, angulo: 0, velocidade: 0,
  noChao: true, grupo: null, partes: null,
};
const camera = { yaw: 2.6, pitch: 0.42, dist: 13 };
const teclas = {};
const joy = { x: 0, y: 0, ativo: false };
let correndoBotao = false;

function pontosSessao() {
  const def = PAPEIS[jogo.papel];
  let acoes = 0, total = 0;
  for (const [acao, valor] of Object.entries(def.valores)) {
    total += jogo.contagens[acao] * valor;
    acoes += jogo.contagens[acao];
  }
  const objetivos = def.objetivos
    .filter((o) => jogo.contagens[o.acao] >= o.meta).length;
  return {
    score: total + objetivos * 150 + (objetivos === 3 ? 500 : 0),
    pontosAcoes: total, objetivos, acoes,
  };
}

let toastTimer = null;
function toast(texto, ms = 2600) {
  const el = $("toast");
  el.textContent = texto;
  el.classList.remove("oculto");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("oculto"), ms);
}

function atualizarHud() {
  const def = PAPEIS[jogo.papel];
  $("hud-papel").textContent = `${def.icone} Missão — ${def.nome}`;
  $("hud-objetivos").innerHTML = def.objetivos.map((o, i) => {
    const feito = jogo.contagens[o.acao] >= o.meta;
    const atual = Math.min(jogo.contagens[o.acao], o.meta);
    return `<li class="${feito ? "feito" : ""}">${feito ? "✅" : "⬜"} ${o.texto} (${atual}/${o.meta})</li>`;
  }).join("") + (jogo.missaoCompleta
    ? `<li class="feito">🌟 Missão completa! Explore livre ou encerre (🏁)</li>` : "");
  $("hud-pontos").textContent = fmt(pontosSessao().score);
  $("vigor-nivel").style.width = `${clamp(jogo.vigor, 0, 100)}%`;
  const proc = $("hud-procurado");
  if (jogo.papel === 1 && jogo.procurado > 0) {
    proc.textContent = `🚨 Procurado ${"★".repeat(jogo.procurado)}${"☆".repeat(5 - jogo.procurado)}` +
      (jogo.torasCarregadas ? ` · 🪵 ${jogo.torasCarregadas} tora(s)` : "");
    proc.classList.remove("oculto");
  } else if (jogo.papel === 1 && jogo.torasCarregadas > 0) {
    proc.textContent = `🪵 ${jogo.torasCarregadas} tora(s) — leve ao caminhão`;
    proc.classList.remove("oculto");
  } else proc.classList.add("oculto");
}

function pontuar(acao, mensagem) {
  jogo.contagens[acao]++;
  const valor = PAPEIS[jogo.papel].valores[acao] || 0;
  toast(`${mensagem} +${valor} pts`);
  somSucesso();
  // Objetivos novos?
  const def = PAPEIS[jogo.papel];
  def.objetivos.forEach((o, i) => {
    if (!jogo.objetivosFeitos[i] && jogo.contagens[o.acao] >= o.meta) {
      jogo.objetivosFeitos[i] = true;
      setTimeout(() => toast(`🎯 Objetivo concluído: ${o.texto} (+150)`, 3200), 900);
      bip(784, 0.18, "triangle", 0.18);
    }
  });
  if (!jogo.missaoCompleta && pontosSessao().objetivos === 3) {
    jogo.missaoCompleta = true;
    setTimeout(() => {
      toast("🌟 MISSÃO COMPLETA! +500 de bônus — explore livre ou encerre no 🏁", 4600);
      somMissao();
      enviarPontuacaoSeCresceu($("ranking-status"));
    }, 1900);
  }
  atualizarHud();
}

function partidaParaEnviar() {
  const p = pontosSessao();
  return {
    game: "floresta-aberta", papel: jogo.papel,
    ...jogo.contagens,
    durationSec: Math.max(20, Math.round(jogo.tempo)),
    score: p.score,
  };
}
function enviarPontuacaoSeCresceu(elemento) {
  const partida = partidaParaEnviar();
  if (partida.score <= 0 || partida.score <= jogo.ultimoEnvio) return false;
  jogo.ultimoEnvio = partida.score;
  if (elemento) elemento.classList.remove("oculto");
  JogosDaquiConta.enviarPontuacao(partida, elemento);
  return true;
}

// ---------------- Fluxo de entrada (igual aos outros jogos) ----------------
const ehAparelhoDeToque = () =>
  window.matchMedia("(pointer: coarse) and (hover: none)").matches;
const celularEmPe = () => ehAparelhoDeToque() && window.innerHeight > window.innerWidth;
let aguardandoVirar = false, retomarAoDeitar = false;
let mundoPronto = false;

function mostrarTela(nome) {
  for (const id of ["tela-inicio", "tela-pausa", "tela-fim"])
    $(id).classList.toggle("oculto", id !== nome);
  const explorando = jogo.estado === "jogando";
  $("hud").classList.toggle("oculto", !(explorando || jogo.estado === "pausado"));
  $("controles").classList.toggle("oculto", !explorando);
  document.body.classList.toggle("explorando", explorando);
  if (!explorando) $("toast").classList.add("oculto");
}
function atualizarAvisoVirar() {
  document.body.classList.toggle("aguardando-virar", aguardandoVirar);
  $("tela-virar").setAttribute("aria-hidden", String(!aguardandoVirar));
}
async function travarPaisagem() {
  if (!ehAparelhoDeToque()) return;
  try {
    if (!document.fullscreenElement) await $("palco").requestFullscreen();
    await screen.orientation?.lock?.("landscape");
  } catch { /* o aviso de virar cuida do resto */ }
  await new Promise((r) => setTimeout(r, 90));
}
function iniciarExploracao() {
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  jogo.estado = "jogando";
  mostrarTela(null);
  redimensionar();
  toast(`${PAPEIS[jogo.papel].icone} ${PAPEIS[jogo.papel].nome}: ` +
    PAPEIS[jogo.papel].objetivos.map((o) => o.texto.toLowerCase()).join(" · "), 4200);
}
function retomarExploracao() {
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  jogo.estado = "jogando";
  mostrarTela(null);
  redimensionar();
}
let entrando = false;
async function comecar() {
  if (entrando || !mundoPronto) return;
  entrando = true;
  try {
    novaSessao(papelEscolhido);
    await travarPaisagem();
    if (celularEmPe()) {
      jogo.estado = "aguardando";
      aguardandoVirar = true; retomarAoDeitar = false;
      atualizarAvisoVirar(); mostrarTela(null);
      return;
    }
    iniciarExploracao();
  } finally { entrando = false; }
}
function pausar() {
  if (jogo.estado !== "jogando") return;
  jogo.estado = "pausado";
  mostrarTela("tela-pausa");
}
async function continuar() {
  if (jogo.estado !== "pausado" || entrando) return;
  entrando = true;
  try {
    await travarPaisagem();
    if (celularEmPe()) {
      aguardandoVirar = true; retomarAoDeitar = true;
      atualizarAvisoVirar(); mostrarTela(null);
      return;
    }
    retomarExploracao();
  } finally { entrando = false; }
}
function voltarInicio() {
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  jogo.estado = "inicio";
  mostrarTela("tela-inicio");
  $("ranking-status").classList.add("oculto");
  try { screen.orientation?.unlock?.(); } catch { /* sem trava */ }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  redimensionar();
}
function conferirOrientacao() {
  if (celularEmPe()) {
    if (jogo.estado === "jogando") {
      jogo.estado = "pausado";
      aguardandoVirar = true; retomarAoDeitar = true;
      atualizarAvisoVirar(); mostrarTela(null);
    }
  } else if (aguardandoVirar) {
    retomarAoDeitar ? retomarExploracao() : iniciarExploracao();
  }
  redimensionar();
}
window.addEventListener("resize", conferirOrientacao);
window.addEventListener("orientationchange", () => setTimeout(conferirOrientacao, 60));
$("btn-virar-voltar").addEventListener("click", () => {
  const retomando = retomarAoDeitar;
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  if (retomando && jogo.estado === "pausado") mostrarTela("tela-pausa");
  else voltarInicio();
});
$("btn-jogar").addEventListener("click", comecar);
$("btn-continuar").addEventListener("click", continuar);
$("btn-sair-pausa").addEventListener("click", voltarInicio);
$("btn-fim-inicio").addEventListener("click", voltarInicio);
$("btn-pausa").addEventListener("click", (e) => { e.stopPropagation(); pausar(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) pausar(); });
$("btn-som").addEventListener("click", (e) => {
  e.stopPropagation();
  somLigado = !somLigado;
  localStorage.setItem("fa-som", somLigado ? "1" : "0");
  $("btn-som").textContent = somLigado ? "🔊" : "🔇";
});
$("btn-som").textContent = somLigado ? "🔊" : "🔇";

// ---------------- Three.js: cena e qualidade adaptativa ----------------
let renderer = null, cena = null, camera3d = null;
let sol = null, lua = null, luzAmbiente = null, luzSol = null, fogueiraLuz = null;
let qualidadeModo = "auto"; // auto | alta | baixa
let qualidadeBaixa = ehAparelhoDeToque();
const QUALIDADE_ROTULOS = { auto: "Automática", alta: "Alta", baixa: "Baixa (rápida)" };
$("btn-qualidade").addEventListener("click", () => {
  qualidadeModo = qualidadeModo === "auto" ? "alta" : qualidadeModo === "alta" ? "baixa" : "auto";
  $("btn-qualidade").textContent = `Qualidade: ${QUALIDADE_ROTULOS[qualidadeModo]}`;
  aplicarQualidade();
});
function aplicarQualidade() {
  if (!renderer) return;
  const baixa = qualidadeModo === "baixa" || (qualidadeModo === "auto" && qualidadeBaixa);
  renderer.setPixelRatio(baixa ? 1 : Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.shadowMap.enabled = !baixa;
  if (luzSol) luzSol.castShadow = !baixa;
  cena.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  redimensionar();
}
function redimensionar() {
  if (!renderer) return;
  const palco = $("palco");
  const w = palco.clientWidth || 960, h = palco.clientHeight || 540;
  renderer.setSize(w, h, false);
  camera3d.aspect = w / h;
  camera3d.updateProjectionMatrix();
}

const MATERIAIS = new Map();
function mat(cor) {
  if (!MATERIAIS.has(cor))
    MATERIAIS.set(cor, new THREE.MeshLambertMaterial({ color: cor }));
  return MATERIAIS.get(cor);
}
function caixa(w, h, d, cor, x = 0, y = 0, z = 0, ry = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(cor));
  m.position.set(x, y, z); m.rotation.y = ry;
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function cilindro(rt, rb, h, cor, x = 0, y = 0, z = 0, seg = 10) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat(cor));
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function cone(r, h, cor, x = 0, y = 0, z = 0, seg = 10) {
  const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), mat(cor));
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function esfera(r, cor, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 9), mat(cor));
  m.position.set(x, y, z); m.scale.set(sx, sy, sz);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

// Mundo: 240x240, rio norte-sul em x∈[28,44], ponte em z=0.
const MUNDO = 118;
const RIO = { x1: 28, x2: 44 };
const ZONAS = {
  aldeia: { x: -55, z: 35, r: 17, nome: "Aldeia", cor: "#ffb02e", icone: "🛖" },
  posto: { x: -45, z: -55, r: 15, nome: "Posto da polícia", cor: "#4dd0e1", icone: "👮" },
  acampamento: { x: 72, z: -45, r: 18, nome: "Acampamento", cor: "#ff8c42", icone: "🪓" },
  replantio: { x: -15, z: 72, r: 15, nome: "Replantio", cor: "#95d5b2", icone: "🌱" },
};
const colisores = []; // {x,z,r}
const arvoresCortaveis = [];
const palmeiras = [];
const canteiros = [];
const gaiolas = [];
const armadilhas = [];
let caminhao = null, aguaRio = null, espumaRio = [], nuvens = [], passaros = [], bandeiraPosto = null;
let estrelas = null, vagalumes = null, fogoGrupo = null;

function longeDasZonas(x, z, margem = 4) {
  if (x > RIO.x1 - 5 && x < RIO.x2 + 5) return false;
  if (Math.abs(z) < 6 && x > -80 && x < 90) return false; // trilha da ponte
  return Object.values(ZONAS).every((zn) => Math.hypot(x - zn.x, z - zn.z) > zn.r + margem);
}

function construirMundo() {
  cena = new THREE.Scene();
  cena.background = new THREE.Color(0x87b8d4);
  cena.fog = new THREE.Fog(0x87b8d4, 70, 190);
  camera3d = new THREE.PerspectiveCamera(58, 16 / 9, 0.1, 420);

  luzAmbiente = new THREE.HemisphereLight(0xcfe8ff, 0x3d6b35, 0.95);
  cena.add(luzAmbiente);
  luzSol = new THREE.DirectionalLight(0xfff2d8, 1.5);
  luzSol.position.set(60, 90, 30);
  luzSol.shadow.mapSize.set(1024, 1024);
  luzSol.shadow.camera.left = -70; luzSol.shadow.camera.right = 70;
  luzSol.shadow.camera.top = 70; luzSol.shadow.camera.bottom = -70;
  cena.add(luzSol); cena.add(luzSol.target);
  sol = esfera(7, 0xffe9a3, 120, 90, -140);
  sol.material = new THREE.MeshBasicMaterial({ color: 0xffe9a3, fog: false });
  cena.add(sol);
  lua = esfera(4.5, 0xe8ecf5, -120, 80, -140);
  lua.material = new THREE.MeshBasicMaterial({ color: 0xe8ecf5, fog: false });
  cena.add(lua);

  // Chão com manchas e trilhas de terra
  const chao = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), mat(0x3e7d3a));
  chao.rotation.x = -Math.PI / 2; chao.receiveShadow = true;
  cena.add(chao);
  for (let i = 0; i < 90; i++) {
    const mancha = new THREE.Mesh(
      new THREE.CircleGeometry(rngEntre(3, 10), 10),
      mat(rng() > 0.5 ? 0x35703a : 0x4c8a42));
    mancha.rotation.x = -Math.PI / 2;
    mancha.position.set(rngEntre(-MUNDO, MUNDO), 0.02, rngEntre(-MUNDO, MUNDO));
    mancha.receiveShadow = true;
    cena.add(mancha);
  }
  const trilha = (x, z, w, d, ry = 0) => {
    const t = caixa(w, 0.06, d, 0x9a7b4f, x, 0.03, z, ry);
    t.castShadow = false; cena.add(t);
  };
  trilha(0, 0, 190, 5);                       // trilha leste-oeste da ponte
  trilha(-55, 8, 5, 60);                      // aldeia → trilha
  trilha(-45, -28, 5, 50);                    // posto → trilha
  trilha(72, -22, 5, 42);                     // acampamento → trilha
  trilha(-15, 40, 5, 58);                     // replantio → trilha
  trilha(-35, 52, 46, 4, 0.5);                // aldeia → replantio

  // Rio com margens de areia e espuma andando
  const areia = caixa(RIO.x2 - RIO.x1 + 7, 0.08, 260, 0xd9c08a, (RIO.x1 + RIO.x2) / 2, 0.04, 0);
  areia.castShadow = false; cena.add(areia);
  aguaRio = new THREE.Mesh(
    new THREE.PlaneGeometry(RIO.x2 - RIO.x1, 260),
    new THREE.MeshLambertMaterial({ color: 0x2e9bc6, transparent: true, opacity: 0.88 }));
  aguaRio.rotation.x = -Math.PI / 2;
  aguaRio.position.set((RIO.x1 + RIO.x2) / 2, 0.14, 0);
  cena.add(aguaRio);
  for (let i = 0; i < 26; i++) {
    const espuma = caixa(rngEntre(1, 3), 0.05, 0.35, 0xd8f4fc,
      rngEntre(RIO.x1 + 1.5, RIO.x2 - 1.5), 0.2, rngEntre(-125, 125));
    espuma.castShadow = false;
    espumaRio.push(espuma); cena.add(espuma);
  }
  // Ponte de madeira sobre o rio
  const ponte = new THREE.Group();
  for (let i = 0; i < 12; i++) {
    const x = RIO.x1 - 3 + i * 2;
    const arco = Math.sin((i / 11) * Math.PI) * 1.1;
    ponte.add(caixa(2.05, 0.28, 5.4, i % 2 ? 0x8a5a2b : 0x7a4e24, x, 0.55 + arco, 0));
  }
  for (const lado of [-2.55, 2.55]) {
    for (let i = 0; i <= 6; i++) {
      const x = RIO.x1 - 3 + i * 3.7;
      const arco = Math.sin((i / 6) * Math.PI) * 1.1;
      ponte.add(cilindro(0.11, 0.11, 1.15, 0x6f4518, x, 1.15 + arco, lado, 6));
    }
    const corrimao = caixa(23, 0.14, 0.14, 0x6f4518, (RIO.x1 + RIO.x2) / 2, 2.05, lado);
    ponte.add(corrimao);
  }
  cena.add(ponte);

  construirFloresta();
  construirAldeia();
  construirPosto();
  construirAcampamento();
  construirReplantio();
  construirCeu();
}

function construirFloresta() {
  // Árvores decorativas instanciadas (2 draw calls pra ~230 árvores)
  const posicoes = [];
  let tentativas = 0;
  while (posicoes.length < 230 && tentativas++ < 4000) {
    const x = rngEntre(-MUNDO, MUNDO), z = rngEntre(-MUNDO, MUNDO);
    if (!longeDasZonas(x, z, 1)) continue;
    posicoes.push({ x, z, s: rngEntre(0.75, 1.5), giro: rng() * Math.PI * 2 });
  }
  const troncos = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.32, 0.5, 3.4, 7), mat(0x5b3a1a), posicoes.length);
  const copas = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(2.3, 0), mat(0x2d6a4f), posicoes.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(),
    e = new THREE.Euler(), v = new THREE.Vector3(), esc = new THREE.Vector3();
  posicoes.forEach((p, i) => {
    e.set(0, p.giro, 0); q.setFromEuler(e);
    v.set(p.x, 1.7 * p.s, p.z); esc.set(p.s, p.s, p.s);
    m4.compose(v, q, esc); troncos.setMatrixAt(i, m4);
    v.set(p.x, (3.4 + 1.7) * p.s, p.z); esc.set(p.s, p.s * 1.15, p.s);
    m4.compose(v, q, esc); copas.setMatrixAt(i, m4);
    colisores.push({ x: p.x, z: p.z, r: 0.75 });
  });
  troncos.castShadow = copas.castShadow = true;
  cena.add(troncos, copas);

  // Árvores cortáveis (individuais, caem e renascem)
  let cortaveis = 0; tentativas = 0;
  while (cortaveis < 36 && tentativas++ < 3000) {
    // Concentradas do lado do acampamento e do centro, onde o madeireiro trabalha
    const x = rngEntre(46, 112), z = rngEntre(-95, 60);
    if (!longeDasZonas(x, z, 2)) continue;
    const grupo = new THREE.Group();
    grupo.position.set(x, 0, z);
    const tronco = cilindro(0.42, 0.62, 4.6, 0x6b4423, 0, 2.3, 0, 8);
    const copa1 = esfera(2.7, 0x1b4332, 0, 6.4, 0, 1, 1.15, 1);
    const copa2 = esfera(1.9, 0x40916c, 1.3, 5.4, 0.6);
    const toco = cilindro(0.55, 0.65, 0.7, 0x9a7b4f, 0, 0.35, 0, 8);
    toco.visible = false;
    grupo.add(tronco, copa1, copa2, toco);
    cena.add(grupo);
    arvoresCortaveis.push({
      grupo, tronco, copa1, copa2, toco, x, z,
      vida: 3, viva: true, caindo: 0, renasceEm: 0, tremor: 0,
    });
    colisores.push({ x, z, r: 0.85 });
    cortaveis++;
  }

  // Palmeiras de açaí
  const locaisAcai = [[-38, 52], [-70, 14], [-24, 30], [-84, 48], [-8, -18],
    [-66, -24], [12, 34], [16, -42], [-34, 88], [-92, 70], [58, 26], [88, 8]];
  for (const [x, z] of locaisAcai) {
    const grupo = new THREE.Group();
    grupo.position.set(x, 0, z);
    let px = 0;
    for (let i = 0; i < 4; i++) {
      const seg = cilindro(0.2, 0.26, 1.9, 0x8a8a7a, px, 0.95 + i * 1.75, 0, 7);
      seg.rotation.z = -0.09;
      grupo.add(seg); px += 0.32;
    }
    for (let i = 0; i < 7; i++) {
      const folha = cone(0.5, 4.4, 0x2d6a4f, px, 7.6, 0, 5);
      folha.scale.z = 0.22;
      folha.rotation.z = 1.15;
      const suporte = new THREE.Group();
      suporte.position.set(px, 7.3, 0);
      suporte.rotation.y = (i / 7) * Math.PI * 2;
      folha.position.set(1.9, 0.35, 0);
      suporte.add(folha); grupo.add(suporte);
    }
    const cacho = new THREE.Group();
    cacho.position.set(px + 0.4, 6.55, 0);
    for (let i = 0; i < 9; i++)
      cacho.add(esfera(0.17, 0x3b1454, rngEntre(-0.3, 0.3), -i * 0.14, rngEntre(-0.3, 0.3)));
    grupo.add(cacho);
    cena.add(grupo);
    palmeiras.push({ x, z, cacho, comFruta: true, renasceEm: 0 });
    colisores.push({ x, z, r: 0.6 });
  }
}

function cabana(x, z, ry) {
  const g = new THREE.Group();
  g.position.set(x, 0, z); g.rotation.y = ry;
  g.add(cilindro(3.1, 3.3, 2.6, 0xc9a86a, 0, 1.3, 0, 12));
  g.add(cone(4.1, 2.7, 0x8a6a35, 0, 3.95, 0, 12));
  g.add(caixa(1.2, 1.9, 0.18, 0x4a2f14, 0, 0.95, 3.22));
  cena.add(g);
  colisores.push({ x, z, r: 3.5 });
  return g;
}
function construirAldeia() {
  const { x, z } = ZONAS.aldeia;
  cabana(x - 9, z - 6, 0.6); cabana(x + 9, z - 7, -0.5);
  cabana(x - 10, z + 7, 1.2); cabana(x + 10, z + 6, -1.1);
  cabana(x, z - 13, 0);
  // Fogueira central
  fogoGrupo = new THREE.Group();
  fogoGrupo.position.set(x, 0, z);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    fogoGrupo.add(esfera(0.42, 0x777777, Math.cos(a) * 1.5, 0.3, Math.sin(a) * 1.5));
  }
  for (let i = 0; i < 4; i++) {
    const tora = cilindro(0.16, 0.16, 1.9, 0x5b3a1a, 0, 0.3, 0, 6);
    tora.rotation.z = Math.PI / 2; tora.rotation.y = (i / 4) * Math.PI;
    fogoGrupo.add(tora);
  }
  const chama = cone(0.75, 1.9, 0xff8c42, 0, 1.15, 0, 8);
  chama.material = new THREE.MeshBasicMaterial({ color: 0xff8c42 });
  chama.name = "chama";
  const chama2 = cone(0.42, 1.25, 0xffd166, 0.15, 1.0, 0.1, 8);
  chama2.material = new THREE.MeshBasicMaterial({ color: 0xffd166 });
  chama2.name = "chama2";
  fogoGrupo.add(chama, chama2);
  fogueiraLuz = new THREE.PointLight(0xff9a3c, 0.7, 26, 1.6);
  fogueiraLuz.position.set(0, 2.2, 0);
  fogoGrupo.add(fogueiraLuz);
  cena.add(fogoGrupo);
  colisores.push({ x, z, r: 1.9 });
  // Varal de peixe / rede / potes (detalhes)
  cena.add(caixa(0.16, 2.2, 0.16, 0x6f4518, x - 6, 1.1, z + 2));
  cena.add(caixa(0.16, 2.2, 0.16, 0x6f4518, x - 2, 1.1, z + 2));
  cena.add(caixa(4.1, 0.1, 0.1, 0x6f4518, x - 4, 2.15, z + 2));
  for (let i = 0; i < 4; i++)
    cena.add(esfera(0.3, 0xb8c4ce, x - 5.4 + i * 0.95, 1.75, z + 2, 0.6, 1.25, 0.35));
  cena.add(esfera(0.55, 0xa0522d, x + 5, 0.5, z + 3));
  cena.add(esfera(0.42, 0x8a4526, x + 6.1, 0.4, z + 2.2));
}

function construirPosto() {
  const { x, z } = ZONAS.posto;
  const predio = new THREE.Group();
  predio.position.set(x, 0, z);
  predio.add(caixa(13, 4.4, 8, 0xe8e3d3, 0, 2.2, 0));
  predio.add(caixa(14, 0.5, 9, 0x1d5c3a, 0, 4.65, 0));
  predio.add(caixa(13.2, 0.9, 8.2, 0x1d5c3a, 0, 3.55, 0));
  predio.add(caixa(1.7, 3, 0.2, 0x3a2a14, 0, 1.5, 4.05));
  for (const dx of [-4.4, 4.4]) predio.add(caixa(2.2, 1.5, 0.15, 0x9fd4e8, dx, 2.4, 4.05));
  const placa = caixa(6.4, 1.05, 0.18, 0x14532d, 0, 5.55, 3.4);
  predio.add(placa);
  cena.add(predio);
  colisores.push({ x, z, r: 7.6 });
  // Torre de observação
  const torre = new THREE.Group();
  torre.position.set(x + 11, 0, z - 4);
  for (const [dx, dz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]])
    torre.add(cilindro(0.16, 0.2, 9, 0x6f4518, dx, 4.5, dz, 6));
  torre.add(caixa(4, 0.35, 4, 0x8a5a2b, 0, 9.1, 0));
  torre.add(caixa(3.6, 1.1, 0.16, 0x8a5a2b, 0, 9.85, 1.75));
  torre.add(caixa(3.6, 1.1, 0.16, 0x8a5a2b, 0, 9.85, -1.75));
  torre.add(cone(3.4, 1.8, 0x1d5c3a, 0, 11.6, 0, 4));
  cena.add(torre);
  colisores.push({ x: x + 11, z: z - 4, r: 2.2 });
  // Bandeira e viatura simples
  cena.add(cilindro(0.09, 0.09, 7.5, 0xcccccc, x - 8.5, 3.75, z + 5, 6));
  bandeiraPosto = caixa(2.3, 1.4, 0.06, 0x1d9e4b, x - 7.3, 6.7, z + 5);
  cena.add(bandeiraPosto);
  const viatura = new THREE.Group();
  viatura.position.set(x + 7, 0, z + 8); viatura.rotation.y = -0.4;
  viatura.add(caixa(4.6, 1.15, 2, 0xf2f2f2, 0, 0.95, 0));
  viatura.add(caixa(2.4, 1, 1.85, 0x1d5c3a, -0.2, 1.95, 0));
  viatura.add(caixa(2.2, 0.75, 1.9, 0x22303c, -0.2, 1.9, 0));
  viatura.add(caixa(0.9, 0.3, 0.5, 0xe5484d, -0.2, 2.62, 0));
  for (const [dx, dz] of [[-1.6, 1], [1.6, 1], [-1.6, -1], [1.6, -1]]) {
    const roda = cilindro(0.48, 0.48, 0.35, 0x1a1a1a, dx, 0.48, dz, 12);
    roda.rotation.x = Math.PI / 2;
    viatura.add(roda);
  }
  cena.add(viatura);
  colisores.push({ x: x + 7, z: z + 8, r: 2.8 });
}

function construirAcampamento() {
  const { x, z } = ZONAS.acampamento;
  // Caminhão de toras (entrega do madeireiro)
  caminhao = new THREE.Group();
  caminhao.position.set(x + 6, 0, z + 4);
  caminhao.rotation.y = 0.5;
  caminhao.add(caixa(3.2, 2.5, 2.7, 0xc23b2e, 4.6, 1.85, 0));       // cabine
  caminhao.add(caixa(1.4, 1.25, 2.5, 0x22303c, 5.15, 2.45, 0));     // vidro
  caminhao.add(caixa(7.6, 0.5, 2.9, 0x555555, -0.6, 1.15, 0));      // chassi
  for (const dx of [-3.6, 0.4]) for (const dz of [-1.45, 1.45])
    caminhao.add(caixa(0.28, 1.9, 0.28, 0x777777, dx, 2.3, dz));    // fueiros
  for (let i = 0; i < 5; i++) {
    const tora = cilindro(0.42, 0.42, 6.8, i % 2 ? 0x8a5a2b : 0x75502a,
      -0.7, 1.85 + (i > 2 ? 0.78 : 0), -0.85 + (i % 3) * 0.85, 9);
    tora.rotation.z = Math.PI / 2;
    caminhao.add(tora);
  }
  for (const [dx, dz] of [[4.7, 1.35], [4.7, -1.35], [-2.9, 1.35], [-2.9, -1.35]]) {
    const roda = cilindro(0.72, 0.72, 0.45, 0x1a1a1a, dx, 0.72, dz, 14);
    roda.rotation.x = Math.PI / 2;
    caminhao.add(roda);
  }
  cena.add(caminhao);
  colisores.push({ x: x + 6, z: z + 4, r: 5.2 });
  // Barracas, caixas e pilhas de toras
  for (const [dx, dz, cor] of [[-9, -6, 0x4a6b3a], [-13, 2, 0x8a6a35], [-6, 9, 0x5b7a4a]]) {
    const barraca = cone(3, 3, cor, x + dx, 1.5, z + dz, 4);
    barraca.rotation.y = Math.PI / 4;
    cena.add(barraca);
    colisores.push({ x: x + dx, z: z + dz, r: 2.6 });
  }
  for (let i = 0; i < 6; i++)
    cena.add(caixa(1.3, 1.3, 1.3, i % 2 ? 0x9a7b4f : 0x8a5a2b,
      x + rngEntre(-4, 2), 0.65 + (i > 3 ? 1.3 : 0), z + rngEntre(-11, -7), rng() * 0.8));
  for (let i = 0; i < 7; i++) {
    const tora = cilindro(0.4, 0.4, 5.5, 0x75502a,
      x - 2 + (i % 3) * 0.9, 0.42 + Math.floor(i / 3) * 0.75, z + 11, 9);
    tora.rotation.x = Math.PI / 2;
    cena.add(tora);
  }
  // Gaiolas com animais (libertar: polícia)
  const locaisGaiola = [[58, -24], [63, -19], [86, -30], [52, -33]];
  locaisGaiola.forEach(([gx, gz], idx) => {
    const g = new THREE.Group();
    g.position.set(gx, 0, gz);
    g.add(caixa(2.3, 0.18, 2.3, 0x555555, 0, 0.09, 0));
    g.add(caixa(2.3, 0.14, 2.3, 0x666666, 0, 1.85, 0));
    for (let i = -2; i <= 2; i++) {
      g.add(cilindro(0.045, 0.045, 1.8, 0x999999, i * 0.52, 0.95, 1.12, 5));
      g.add(cilindro(0.045, 0.045, 1.8, 0x999999, i * 0.52, 0.95, -1.12, 5));
      g.add(cilindro(0.045, 0.045, 1.8, 0x999999, 1.12, 0.95, i * 0.52, 5));
      g.add(cilindro(0.045, 0.045, 1.8, 0x999999, -1.12, 0.95, i * 0.52, 5));
    }
    const porta = new THREE.Group();
    porta.position.set(-1.12, 0, 1.12);
    for (let i = 0; i < 4; i++)
      porta.add(cilindro(0.045, 0.045, 1.8, 0xbbbbbb, 0.3 + i * 0.55, 0.95, 0, 5));
    g.add(porta);
    const bicho = criarQuadrupede(idx % 2 ? 0x9a6b3f : 0xc98a4b, 0.62, idx % 2 ? "veado" : "capivara");
    bicho.grupo.position.set(0, 0.18, 0);
    bicho.grupo.scale.setScalar(0.72);
    g.add(bicho.grupo);
    cena.add(g);
    gaiolas.push({ x: gx, z: gz, grupo: g, porta, bicho, ocupada: true, renasceEm: 0, fuga: 0 });
    colisores.push({ x: gx, z: gz, r: 1.7 });
  });
  // Armadilhas de metal espalhadas (perigo pra onça)
  const locaisArmadilha = [[8, 38], [52, 18], [20, -30], [66, 34], [-20, 12], [96, -12]];
  for (const [ax, az] of locaisArmadilha) {
    const g = new THREE.Group();
    g.position.set(ax, 0.1, az);
    const aro = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.09, 6, 18), mat(0x8a8a8a));
    aro.rotation.x = Math.PI / 2;
    g.add(aro);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const dente = cone(0.09, 0.42, 0xbbbbbb, Math.cos(a) * 0.72, 0.16, Math.sin(a) * 0.72, 5);
      g.add(dente);
    }
    g.add(esfera(0.34, 0xa0522d, 0, 0.22, 0, 1.25, 0.75, 1));
    cena.add(g);
    armadilhas.push({ x: ax, z: az, grupo: g, armada: true, renasceEm: 0, avisoEm: 0 });
  }
}

function construirReplantio() {
  const { x, z } = ZONAS.replantio;
  const solo = caixa(26, 0.1, 20, 0x6b4a2a, x, 0.05, z);
  solo.castShadow = false; cena.add(solo);
  for (let i = 0; i < 14; i++) {
    const cerca = cilindro(0.09, 0.09, 1.15, 0x8a5a2b, x - 13 + i * 2, 0.57, z - 10.4, 6);
    cena.add(cerca);
    const cerca2 = cerca.clone(); cerca2.position.z = z + 10.4;
    cena.add(cerca2);
  }
  cena.add(caixa(27, 0.12, 0.12, 0x8a5a2b, x, 1.02, z - 10.4));
  cena.add(caixa(27, 0.12, 0.12, 0x8a5a2b, x, 1.02, z + 10.4));
  // Canteiros: buraco pronto esperando muda
  for (let linha = 0; linha < 3; linha++) {
    for (let col = 0; col < 4; col++) {
      const cx = x - 9 + col * 6, cz = z - 6 + linha * 6;
      const buraco = new THREE.Mesh(new THREE.CircleGeometry(0.85, 12), mat(0x3d2812));
      buraco.rotation.x = -Math.PI / 2;
      buraco.position.set(cx, 0.12, cz);
      cena.add(buraco);
      const muda = new THREE.Group();
      muda.position.set(cx, 0, cz);
      muda.add(cilindro(0.07, 0.1, 0.9, 0x5b3a1a, 0, 0.45, 0, 6));
      muda.add(esfera(0.55, 0x52b788, 0, 1.15, 0, 1, 1.15, 1));
      muda.add(esfera(0.36, 0x95d5b2, 0.32, 0.9, 0.15));
      muda.visible = false;
      cena.add(muda);
      canteiros.push({ x: cx, z: cz, muda, plantado: false, crescimento: 0 });
    }
  }
  // Mudas já crescidas de plantios antigos
  for (const [dx, dz] of [[-16, -8], [15, 6], [13, -12], [-14, 10]]) {
    const arv = new THREE.Group();
    arv.position.set(x + dx, 0, z + dz);
    arv.add(cilindro(0.22, 0.34, 2.6, 0x5b3a1a, 0, 1.3, 0, 7));
    arv.add(esfera(1.7, 0x40916c, 0, 3.7, 0, 1, 1.15, 1));
    cena.add(arv);
    colisores.push({ x: x + dx, z: z + dz, r: 0.6 });
  }
}

function construirCeu() {
  nuvens = [];
  for (let i = 0; i < 14; i++) {
    const nuvem = new THREE.Group();
    const corNuvem = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.82, fog: false });
    for (let j = 0; j < 4; j++) {
      const bola = new THREE.Mesh(new THREE.SphereGeometry(rngEntre(3, 6), 10, 7), corNuvem);
      bola.position.set(j * rngEntre(2.5, 4.5) - 6, rngEntre(-0.6, 0.9), rngEntre(-2, 2));
      bola.scale.y = 0.45;
      nuvem.add(bola);
    }
    nuvem.position.set(rngEntre(-190, 190), rngEntre(46, 68), rngEntre(-190, 60));
    nuvens.push(nuvem); cena.add(nuvem);
  }
  // Estrelas (aparecem à noite)
  const posEstrelas = new Float32Array(420 * 3);
  for (let i = 0; i < 420; i++) {
    const a = rng() * Math.PI * 2, alt = rngEntre(0.25, 1.35), r = 300;
    posEstrelas[i * 3] = Math.cos(a) * Math.cos(alt) * r;
    posEstrelas[i * 3 + 1] = Math.sin(alt) * r;
    posEstrelas[i * 3 + 2] = Math.sin(a) * Math.cos(alt) * r;
  }
  const geoEstrelas = new THREE.BufferGeometry();
  geoEstrelas.setAttribute("position", new THREE.BufferAttribute(posEstrelas, 3));
  estrelas = new THREE.Points(geoEstrelas, new THREE.PointsMaterial({
    color: 0xffffff, size: 1.7, sizeAttenuation: false, transparent: true, opacity: 0, fog: false,
  }));
  cena.add(estrelas);
  // Vagalumes perto da aldeia e do rio
  const posVaga = new Float32Array(70 * 3);
  for (let i = 0; i < 70; i++) {
    posVaga[i * 3] = rngEntre(-85, 55);
    posVaga[i * 3 + 1] = rngEntre(0.6, 3.2);
    posVaga[i * 3 + 2] = rngEntre(-40, 80);
  }
  const geoVaga = new THREE.BufferGeometry();
  geoVaga.setAttribute("position", new THREE.BufferAttribute(posVaga, 3));
  vagalumes = new THREE.Points(geoVaga, new THREE.PointsMaterial({
    color: 0xd8f26e, size: 0.32, transparent: true, opacity: 0,
  }));
  cena.add(vagalumes);
  // Pássaros voando em círculo
  passaros = [];
  for (let i = 0; i < 7; i++) {
    const passaro = new THREE.Group();
    const asaE = caixa(1.5, 0.06, 0.5, 0x2b3a4a, -0.75, 0, 0);
    const asaD = caixa(1.5, 0.06, 0.5, 0x2b3a4a, 0.75, 0, 0);
    asaE.castShadow = asaD.castShadow = false;
    passaro.add(asaE, asaD, esfera(0.3, 0x3a4a5a, 0, 0, 0, 0.8, 0.7, 1.5));
    cena.add(passaro);
    passaros.push({
      grupo: passaro, asaE, asaD,
      centro: { x: rngEntre(-60, 60), z: rngEntre(-60, 60) },
      raio: rngEntre(26, 55), altura: rngEntre(24, 38),
      fase: rng() * Math.PI * 2, vel: rngEntre(0.05, 0.1),
    });
  }
}

// ---------------- Personagens e animais ----------------
function criarQuadrupede(cor, tamanho = 1, tipo = "capivara") {
  const g = new THREE.Group();
  const corpo = esfera(0.72, cor, 0, 0.78, 0, 1, 0.88, 1.45);
  g.add(corpo);
  const cabeca = new THREE.Group();
  cabeca.position.set(0, 1.02, 0.95);
  cabeca.add(esfera(0.42, cor, 0, 0, 0, 0.9, 0.9, 1.05));
  cabeca.add(esfera(0.26, cor, 0, -0.1, 0.38, 0.95, 0.75, 1)); // focinho
  cabeca.add(esfera(0.09, 0x2b1a10, 0, -0.02, 0.62));           // nariz
  for (const lado of [-1, 1]) {
    cabeca.add(esfera(0.07, 0x14100c, lado * 0.24, 0.16, 0.3));  // olho
    const orelha = cone(0.13, 0.3, cor, lado * 0.26, 0.42, -0.08, 6);
    cabeca.add(orelha);
    if (tipo === "veado") {
      const chifre = cilindro(0.035, 0.05, 0.85, 0xd9c8a9, lado * 0.24, 0.72, -0.12, 5);
      chifre.rotation.z = -lado * 0.35;
      cabeca.add(chifre);
      const galho = cilindro(0.025, 0.035, 0.45, 0xd9c8a9, lado * 0.42, 0.92, -0.05, 5);
      galho.rotation.z = -lado * 0.9;
      cabeca.add(galho);
    }
  }
  g.add(cabeca);
  const pernas = [];
  for (const [dx, dz] of [[-0.36, 0.55], [0.36, 0.55], [-0.36, -0.55], [0.36, -0.55]]) {
    const perna = new THREE.Group();
    perna.position.set(dx, 0.62, dz);
    perna.add(cilindro(0.13, 0.1, 0.62, cor, 0, -0.31, 0, 7));
    g.add(perna); pernas.push(perna);
  }
  const rabo = cilindro(0.06, 0.1, tipo === "onca" ? 1.15 : 0.55, cor, 0, 0.95, -1.05, 6);
  rabo.rotation.x = tipo === "onca" ? 0.9 : 0.55;
  g.add(rabo);
  if (tipo === "onca") {
    // Pintas da onça
    for (let i = 0; i < 16; i++) {
      const a = rng() * Math.PI * 2, zz = rngEntre(-0.85, 0.85);
      const pinta = esfera(0.1, 0x3a2410,
        Math.sin(a) * 0.68, 0.78 + Math.cos(a) * 0.6, zz, 1, 0.55, 1);
      pinta.castShadow = false;
      g.add(pinta);
    }
    cabeca.add(esfera(0.3, 0xf5e6c8, 0, -0.22, 0.18, 0.95, 0.7, 1)); // queixo claro
  }
  g.scale.setScalar(tamanho);
  return { grupo: g, cabeca, pernas, rabo, corpo };
}

function criarHumano({ pele = 0xb07a4a, camisa = 0xc23b2e, calca = 0x3a4a6b, chapeu = null } = {}) {
  const g = new THREE.Group();
  const pernas = [], bracos = [];
  for (const lado of [-1, 1]) {
    const perna = new THREE.Group();
    perna.position.set(lado * 0.19, 0.92, 0);
    perna.add(caixa(0.3, 0.92, 0.34, calca, 0, -0.46, 0));
    perna.add(caixa(0.32, 0.16, 0.5, 0x2b1a10, 0, -0.9, 0.07));
    g.add(perna); pernas.push(perna);
    const braco = new THREE.Group();
    braco.position.set(lado * 0.52, 1.62, 0);
    braco.add(caixa(0.26, 0.82, 0.3, camisa, 0, -0.36, 0));
    braco.add(esfera(0.15, pele, 0, -0.82, 0));
    g.add(braco); bracos.push(braco);
  }
  g.add(caixa(0.78, 0.85, 0.46, camisa, 0, 1.32, 0)); // tronco
  const cabeca = new THREE.Group();
  cabeca.position.set(0, 2.02, 0);
  cabeca.add(esfera(0.34, pele, 0, 0, 0));
  cabeca.add(esfera(0.07, 0x14100c, -0.12, 0.04, 0.3));
  cabeca.add(esfera(0.07, 0x14100c, 0.12, 0.04, 0.3));
  if (chapeu === "madeireiro") {
    cabeca.add(cilindro(0.52, 0.55, 0.09, 0x8a6a35, 0, 0.24, 0, 14));
    cabeca.add(cilindro(0.32, 0.36, 0.3, 0x75552a, 0, 0.4, 0, 12));
  } else if (chapeu === "policia") {
    cabeca.add(cilindro(0.38, 0.4, 0.24, 0x1d5c3a, 0, 0.3, 0, 12));
    cabeca.add(caixa(0.5, 0.07, 0.34, 0x14532d, 0, 0.2, 0.42));
  } else if (chapeu === "indio") {
    cabeca.add(esfera(0.36, 0x1a120c, 0, 0.1, -0.05, 1, 0.82, 1)); // cabelo
    for (let i = -2; i <= 2; i++) {
      const pena = cone(0.09, 0.75, [0xe5484d, 0xffb02e, 0x2e9bc6, 0x52b788, 0xe5484d][i + 2],
        i * 0.17, 0.62, -0.14, 5);
      pena.rotation.z = -i * 0.22; pena.rotation.x = -0.25;
      cabeca.add(pena);
    }
    cabeca.add(caixa(0.62, 0.14, 0.62, 0xa0522d, 0, 0.3, 0));
  } else {
    cabeca.add(esfera(0.36, 0x2b1a10, 0, 0.12, -0.04, 1, 0.8, 1));
  }
  g.add(cabeca);
  return { grupo: g, cabeca, pernas, bracos };
}

function criarAvatar(papel) {
  if (papel === 4) return criarQuadrupede(0xe8a13a, 1.12, "onca");
  const estilos = {
    1: { pele: 0xc98a5a, camisa: 0xc23b2e, calca: 0x4a3a28, chapeu: "madeireiro" },
    2: { pele: 0x8a5a34, camisa: 0x1d5c3a, calca: 0x2e4634, chapeu: "policia" },
    3: { pele: 0x9a5f33, camisa: 0xd9a441, calca: 0x7a4e24, chapeu: "indio" },
  };
  const avatar = criarHumano(estilos[papel]);
  if (papel === 1) { // machado na mão direita
    const machado = new THREE.Group();
    machado.add(cilindro(0.05, 0.05, 0.95, 0x8a5a2b, 0, -0.2, 0, 6));
    machado.add(caixa(0.1, 0.34, 0.44, 0xb8c4ce, 0, 0.28, 0.14));
    machado.position.set(0, -0.85, 0.1);
    machado.rotation.x = 0.5;
    avatar.bracos[1].add(machado);
  }
  if (papel === 3) { // arco nas costas
    const arco = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.045, 6, 18, Math.PI * 1.25),
      mat(0x6f4518));
    arco.position.set(0, 1.42, -0.34);
    arco.rotation.z = Math.PI * 0.87;
    avatar.grupo.add(arco);
  }
  return avatar;
}

const npcs = [];    // humanos andando pelo mundo
const animais = []; // presas e bichos livres
let feridos = [];

function novoNpc(tipo, x, z, estilo, casa, raioPasseio) {
  const corpo = criarHumano(estilo);
  corpo.grupo.position.set(x, 0, z);
  cena.add(corpo.grupo);
  const npc = {
    tipo, ...corpo, x, z, casa, raioPasseio,
    alvo: { x, z }, espera: aleatorio(0, 3), vel: aleatorio(1.6, 2.4),
    estado: "passeando", fugaAte: 0, espantadoEm: -99, renasceEm: 0, fase: aleatorio(0, 9),
  };
  npcs.push(npc);
  return npc;
}
function novoAnimal(tipo, x, z) {
  const cores = { capivara: 0x9a6b3f, veado: 0xc98a4b, anta: 0x5a4a42 };
  const tamanhos = { capivara: 0.92, veado: 1.05, anta: 1.25 };
  const corpo = criarQuadrupede(cores[tipo], tamanhos[tipo], tipo);
  corpo.grupo.position.set(x, 0, z);
  cena.add(corpo.grupo);
  const animal = {
    tipo, ...corpo, x, z, casa: { x, z },
    alvo: { x, z }, espera: aleatorio(0, 4), vel: aleatorio(1.2, 2),
    estado: "passeando", fugaAte: 0, renasceEm: 0, fase: aleatorio(0, 9),
  };
  animais.push(animal);
  return animal;
}

function povoarMundo() {
  // Madeireiros: acampamento e mata do leste (alvo da polícia e do índio)
  const estiloMad = { pele: 0xc98a5a, camisa: 0xc23b2e, calca: 0x4a3a28, chapeu: "madeireiro" };
  const estiloMad2 = { pele: 0x8a5a34, camisa: 0xe07b39, calca: 0x3a3a3a, chapeu: "madeireiro" };
  novoNpc("madeireiro", 66, -38, estiloMad, { x: 72, z: -45 }, 15);
  novoNpc("madeireiro", 80, -52, estiloMad2, { x: 72, z: -45 }, 15);
  novoNpc("madeireiro", 58, -28, estiloMad, { x: 64, z: -32 }, 13);
  novoNpc("madeireiro", 92, -20, estiloMad2, { x: 88, z: -26 }, 16);
  novoNpc("madeireiro", 52, 8, estiloMad, { x: 58, z: 4 }, 14);
  novoNpc("madeireiro", -30, 46, estiloMad2, { x: -36, z: 48 }, 12); // invasor perto da aldeia
  // Polícia: posto e patrulha; persegue o madeireiro procurado
  const estiloPol = { pele: 0x8a5a34, camisa: 0x1d5c3a, calca: 0x2e4634, chapeu: "policia" };
  const estiloPol2 = { pele: 0xc98a5a, camisa: 0x1d5c3a, calca: 0x2e4634, chapeu: "policia" };
  novoNpc("policia", -40, -46, estiloPol, { x: -45, z: -50 }, 13);
  novoNpc("policia", -52, -44, estiloPol2, { x: -45, z: -50 }, 13);
  novoNpc("policia", 0, -6, estiloPol, { x: 6, z: -8 }, 20);
  // Indígenas na aldeia
  const estiloInd = { pele: 0x9a5f33, camisa: 0xd9a441, calca: 0x7a4e24, chapeu: "indio" };
  const estiloInd2 = { pele: 0x8a5228, camisa: 0x2e9bc6, calca: 0x6b4a2a, chapeu: "indio" };
  novoNpc("indigena", -50, 30, estiloInd, ZONAS.aldeia, 12);
  novoNpc("indigena", -60, 40, estiloInd2, ZONAS.aldeia, 12);
  novoNpc("indigena", -48, 42, estiloInd, ZONAS.aldeia, 12);
  novoNpc("indigena", -62, 28, estiloInd2, ZONAS.aldeia, 12);
  // Animais livres: capivaras perto do rio, veados e anta na mata
  novoAnimal("capivara", 20, 18); novoAnimal("capivara", 18, -22);
  novoAnimal("capivara", 52, 30); novoAnimal("capivara", 54, -8);
  novoAnimal("capivara", 22, 58); novoAnimal("capivara", 50, 66);
  novoAnimal("veado", -18, -34); novoAnimal("veado", 62, 44);
  novoAnimal("veado", -78, -8); novoAnimal("veado", 96, 22);
  novoAnimal("veado", 8, -62);
  novoAnimal("anta", -88, 84); novoAnimal("anta", 84, 74);
  // Onça NPC rondando a mata (quando o jogador não é a onça, ela só passeia)
  const corpoOnca = criarQuadrupede(0xe8a13a, 1.08, "onca");
  corpoOnca.grupo.position.set(30, 0, 84);
  cena.add(corpoOnca.grupo);
  animais.push({
    tipo: "onca-npc", ...corpoOnca, x: 30, z: 84, casa: { x: 30, z: 84 },
    alvo: { x: 30, z: 84 }, espera: 1, vel: 2.6,
    estado: "passeando", fugaAte: 0, renasceEm: 0, fase: 2,
  });
  // Animais feridos esperando cura do índio
  feridos = [];
  for (const [tipo, fx, fz] of [["veado", -40, 62], ["capivara", 16, 44], ["veado", -70, 58]]) {
    const f = novoAnimal(tipo, fx, fz);
    f.estado = "ferido"; f.ferido = true;
    f.grupo.rotation.z = 0.5;
    const cruz = new THREE.Group();
    cruz.add(caixa(0.16, 0.62, 0.16, 0xe5484d, 0, 0, 0));
    cruz.add(caixa(0.62, 0.16, 0.16, 0xe5484d, 0, 0, 0));
    cruz.position.set(fx, 2.1, fz);
    cena.add(cruz);
    f.cruz = cruz;
    feridos.push(f);
  }
}

// Partículas simples (folhas, respingos, brilhos)
const particulas = [];
function explodirParticulas(x, y, z, cor, n = 16, forca = 3.4) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 3);
  const vel = [];
  for (let i = 0; i < n; i++) {
    pos.set([x, y, z], i * 3);
    vel.push({
      x: aleatorio(-1, 1) * forca, y: aleatorio(1.5, 4.2), z: aleatorio(-1, 1) * forca,
    });
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const pontos = new THREE.Points(geo, new THREE.PointsMaterial({
    color: cor, size: 0.34, transparent: true, opacity: 1,
  }));
  cena.add(pontos);
  particulas.push({ pontos, vel, vida: 0.85 });
}

// ---------------- Controles ----------------
document.addEventListener("keydown", (e) => {
  teclas[e.code] = true;
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)
      && jogo.estado === "jogando") e.preventDefault();
  if (e.code === "KeyP" || e.code === "Escape") {
    if (jogo.estado === "jogando") pausar();
    else if (jogo.estado === "pausado") continuar();
  }
  if (e.code === "KeyE" && jogo.estado === "jogando") executarAcao();
  if (e.code === "Space" && jogo.estado === "jogando") pular();
});
document.addEventListener("keyup", (e) => { teclas[e.code] = false; });

function pular() {
  if (!jogador.noChao || jogo.vigor < 4) return;
  jogador.vy = jogo.papel === 4 ? 8.6 : 7.2;
  jogador.noChao = false;
  jogo.vigor = Math.max(0, jogo.vigor - 3);
  bip(320, 0.12, "sine", 0.1, 520);
}
$("btn-pular").addEventListener("pointerdown", (e) => { e.preventDefault(); pular(); });
$("btn-acao").addEventListener("pointerdown", (e) => { e.preventDefault(); executarAcao(); });
const btnCorrer = $("btn-correr");
btnCorrer.addEventListener("pointerdown", (e) => {
  e.preventDefault(); correndoBotao = true; btnCorrer.classList.add("pressionado");
});
for (const ev of ["pointerup", "pointercancel", "pointerleave"])
  btnCorrer.addEventListener(ev, () => { correndoBotao = false; btnCorrer.classList.remove("pressionado"); });

// Joystick virtual
const joyEl = $("joystick"), joyBola = $("joystick-bola");
let joyPointer = null;
function joyMover(e) {
  const r = joyEl.getBoundingClientRect();
  let dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
  let dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
  const mag = Math.hypot(dx, dy);
  if (mag > 1) { dx /= mag; dy /= mag; }
  joy.x = dx; joy.y = dy;
  joyBola.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
}
joyEl.addEventListener("pointerdown", (e) => {
  e.preventDefault(); joyPointer = e.pointerId; joy.ativo = true;
  joyEl.setPointerCapture(e.pointerId); joyMover(e);
});
joyEl.addEventListener("pointermove", (e) => { if (e.pointerId === joyPointer) joyMover(e); });
for (const ev of ["pointerup", "pointercancel"])
  joyEl.addEventListener(ev, (e) => {
    if (e.pointerId !== joyPointer) return;
    joyPointer = null; joy.ativo = false; joy.x = 0; joy.y = 0;
    joyBola.style.transform = "";
  });

// Arrastar pra olhar (mouse ou dedo fora dos botões) + roda pra zoom
let olharPointer = null, olharUltimo = null;
function ligarOlhar(canvas) {
  canvas.addEventListener("pointerdown", (e) => {
    olharPointer = e.pointerId;
    olharUltimo = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId !== olharPointer || !olharUltimo) return;
    camera.yaw -= (e.clientX - olharUltimo.x) * 0.0052;
    camera.pitch = clamp(camera.pitch + (e.clientY - olharUltimo.y) * 0.004, 0.08, 1.15);
    olharUltimo = { x: e.clientX, y: e.clientY };
  });
  for (const ev of ["pointerup", "pointercancel"])
    canvas.addEventListener(ev, (e) => {
      if (e.pointerId === olharPointer) { olharPointer = null; olharUltimo = null; }
    });
  canvas.addEventListener("wheel", (e) => {
    camera.dist = clamp(camera.dist + Math.sign(e.deltaY) * 1.6, 8, 22);
  }, { passive: true });
}

function entradaMovimento() {
  let x = 0, z = 0;
  if (teclas.KeyW || teclas.ArrowUp) z -= 1;
  if (teclas.KeyS || teclas.ArrowDown) z += 1;
  if (teclas.KeyA || teclas.ArrowLeft) x -= 1;
  if (teclas.KeyD || teclas.ArrowRight) x += 1;
  if (joy.ativo && Math.hypot(joy.x, joy.y) > 0.14) { x = joy.x; z = joy.y; }
  const mag = Math.hypot(x, z);
  if (mag > 1) { x /= mag; z /= mag; }
  return { x, z, mag: Math.min(1, mag) };
}
const querCorrer = () =>
  correndoBotao || teclas.ShiftLeft || teclas.ShiftRight;

// ---------------- Interações por personagem ----------------
function alvoInteracao() {
  const p = jogador.pos;
  const candidatos = [];
  const add = (x, z, raio, rotulo, acao, ref) => {
    const d = Math.hypot(p.x - x, p.z - z);
    if (d <= raio) candidatos.push({ d, rotulo, acao, ref });
  };
  if (jogo.papel === 1) {
    for (const a of arvoresCortaveis)
      if (a.viva) add(a.x, a.z, 3.4, `🪓 Derrubar (${a.vida})`, "derrubar", a);
    if (jogo.torasCarregadas > 0 && caminhao)
      add(caminhao.position.x, caminhao.position.z, 8.5,
        `🪵 Entregar ${jogo.torasCarregadas} tora(s)`, "entregar", null);
  } else if (jogo.papel === 2) {
    for (const n of npcs)
      if (n.tipo === "madeireiro" && n.estado !== "preso" && n.grupo.visible)
        add(n.x, n.z, 3.2, "👮 Prender madeireiro", "prender", n);
    for (const g of gaiolas)
      if (g.ocupada) add(g.x, g.z, 3.4, "🔓 Libertar animal", "libertar", g);
  } else if (jogo.papel === 3) {
    for (const c of canteiros)
      if (!c.plantado) add(c.x, c.z, 3, "🌱 Plantar muda", "plantar", c);
    for (const pm of palmeiras)
      if (pm.comFruta) add(pm.x, pm.z, 3.2, "🫐 Colher açaí", "colher", pm);
    for (const f of feridos)
      if (f.estado === "ferido") add(f.x, f.z, 3.2, "💚 Curar animal", "curar", f);
    for (const n of npcs)
      if (n.tipo === "madeireiro" && n.grupo.visible && jogo.tempo - n.espantadoEm > 45)
        add(n.x, n.z, 4.2, "🏹 Espantar invasor", "espantar", n);
  } else if (jogo.papel === 4) {
    for (const a of animais)
      if (["capivara", "veado", "anta"].includes(a.tipo) && a.estado !== "cacado" && a.grupo.visible)
        add(a.x, a.z, 3.6, `🐆 Caçar ${a.tipo}`, "cacar", a);
    const pertoRio = (p.x > RIO.x1 - 4.5 && p.x < RIO.x1 + 1) ||
                     (p.x > RIO.x2 - 1 && p.x < RIO.x2 + 4.5);
    if (pertoRio && jogo.tempo >= jogo.beberEm)
      candidatos.push({ d: 0.5, rotulo: "💧 Beber água", acao: "beber", ref: null });
  }
  candidatos.sort((a, b) => a.d - b.d);
  return candidatos[0] || null;
}

function executarAcao() {
  if (jogo.estado !== "jogando") return;
  const alvo = alvoInteracao();
  if (!alvo) { bip(220, 0.08, "sine", 0.06); return; }
  const ref = alvo.ref;
  switch (alvo.acao) {
    case "derrubar": {
      if (jogo.torasCarregadas >= 3) {
        toast("🪵 Você já carrega 3 toras — entregue no caminhão!");
        return;
      }
      ref.vida--; ref.tremor = 0.45;
      ruido(0.14, 0.32, 700); bip(140, 0.12, "square", 0.12, 90);
      explodirParticulas(ref.x, 3.4, ref.z, 0x52b788, 12, 2.6);
      jogo.vigor = Math.max(0, jogo.vigor - 4);
      if (ref.vida <= 0) {
        ref.viva = false; ref.caindo = 0.0001; ref.renasceEm = jogo.tempo + 100;
        jogo.torasCarregadas++;
        pontuar("arvores", `🌲 Árvore derrubada! (${jogo.torasCarregadas}/3 toras)`);
      } else toast(`🪓 Machadada! Faltam ${ref.vida}…`);
      atualizarHud();
      break;
    }
    case "entregar": {
      const n = jogo.torasCarregadas;
      jogo.torasCarregadas = 0;
      for (let i = 0; i < n; i++) jogo.contagens.toras++;
      // Pontua sem passar pelo pontuar() repetido: recalcula objetivos uma vez
      jogo.contagens.toras -= n;
      for (let i = 0; i < n; i++) pontuar("toras", "🪵 Tora entregue no caminhão!");
      jogo.procurado = clamp(Math.floor(jogo.contagens.toras / 3), 0, 5);
      if (jogo.procurado > 0) {
        toast(`🚨 A polícia está atrás de você! Procurado ${"★".repeat(jogo.procurado)}`, 3400);
        bip(980, 0.3, "square", 0.1, 660); // apito
      }
      atualizarHud();
      break;
    }
    case "prender": {
      ref.estado = "preso"; ref.renasceEm = jogo.tempo + 55;
      ref.alvo = { x: ZONAS.posto.x + aleatorio(-3, 3), z: ZONAS.posto.z + 7 };
      bip(980, 0.28, "square", 0.12, 660);
      pontuar("prisoes", "👮 Madeireiro preso!");
      break;
    }
    case "libertar": {
      ref.ocupada = false; ref.fuga = 0.0001; ref.renasceEm = jogo.tempo + 130;
      bip(720, 0.16, "triangle", 0.16, 1080);
      explodirParticulas(ref.x, 1.4, ref.z, 0x95d5b2, 14, 2.4);
      pontuar("libertados", "🔓 Animal libertado!");
      break;
    }
    case "plantar": {
      ref.plantado = true; ref.crescimento = 0.15;
      ref.muda.visible = true; ref.muda.scale.setScalar(0.35);
      explodirParticulas(ref.x, 0.8, ref.z, 0x95d5b2, 12, 2);
      pontuar("mudas", "🌱 Muda plantada!");
      break;
    }
    case "colher": {
      ref.comFruta = false; ref.cacho.visible = false;
      ref.renasceEm = jogo.tempo + 65;
      jogo.vigor = clamp(jogo.vigor + 18, 0, 100);
      pontuar("acai", "🫐 Açaí colhido! (+vigor)");
      break;
    }
    case "curar": {
      ref.estado = "passeando"; ref.ferido = false;
      ref.grupo.rotation.z = 0;
      if (ref.cruz) { cena.remove(ref.cruz); ref.cruz = null; }
      ref.espera = 0.5;
      ref.alvo = { x: ref.x + aleatorio(-16, 16), z: ref.z + aleatorio(-16, 16) };
      explodirParticulas(ref.x, 1.4, ref.z, 0x7bf1a8, 18, 2.4);
      pontuar("curas", "💚 Animal curado!");
      // Outro animal ferido aparece depois, pra missão continuar possível
      setTimeout(() => {
        if (jogo.estado === "inicio") return;
        const locais = [[-40, 62], [16, 44], [-70, 58], [-24, 84], [12, 76]];
        const [fx, fz] = locais[Math.floor(Math.random() * locais.length)];
        const novo = novoAnimal(Math.random() > 0.5 ? "veado" : "capivara", fx, fz);
        novo.estado = "ferido"; novo.ferido = true;
        novo.grupo.rotation.z = 0.5;
        const cruz = new THREE.Group();
        cruz.add(caixa(0.16, 0.62, 0.16, 0xe5484d, 0, 0, 0));
        cruz.add(caixa(0.62, 0.16, 0.16, 0xe5484d, 0, 0, 0));
        cruz.position.set(fx, 2.1, fz);
        cena.add(cruz); novo.cruz = cruz;
        feridos.push(novo);
      }, 45000);
      break;
    }
    case "espantar": {
      ref.espantadoEm = jogo.tempo;
      ref.estado = "fugindo"; ref.fugaAte = jogo.tempo + 7;
      const dx = ref.x - jogador.pos.x, dz = ref.z - jogador.pos.z;
      const m = Math.hypot(dx, dz) || 1;
      ref.alvo = { x: clamp(ref.x + (dx / m) * 42, -MUNDO, MUNDO),
                   z: clamp(ref.z + (dz / m) * 42, -MUNDO, MUNDO) };
      bip(520, 0.2, "sawtooth", 0.1, 880);
      pontuar("espantados", "🏹 Invasor espantado!");
      break;
    }
    case "cacar": {
      ref.estado = "cacado"; ref.renasceEm = jogo.tempo + 35;
      ref.grupo.rotation.z = Math.PI / 2.2;
      jogo.vigor = clamp(jogo.vigor + 30, 0, 100);
      bip(180, 0.45, "sawtooth", 0.16, 70); // rugido
      explodirParticulas(ref.x, 1, ref.z, 0xffb02e, 16, 3);
      pontuar("cacadas", `🐆 ${ref.tipo} caçado! (+vigor)`);
      break;
    }
    case "beber": {
      jogo.beberEm = jogo.tempo + 45;
      jogo.vigor = 100;
      ruido(0.5, 0.16, 1400);
      explodirParticulas(jogador.pos.x, 0.5, jogador.pos.z, 0x48cae4, 14, 2);
      pontuar("agua", "💧 Água do rio! Vigor cheio");
      break;
    }
  }
}

// ---------------- Sessão: começar, encerrar, reiniciar ----------------
function novaSessao(papel) {
  jogo.papel = papel;
  jogo.contagens = Object.fromEntries(ACOES.map((a) => [a, 0]));
  jogo.tempo = 0; jogo.vigor = 100; jogo.torasCarregadas = 0;
  jogo.procurado = 0; jogo.missaoCompleta = false;
  jogo.ultimoEnvio = -1; jogo.imunidade = 0; jogo.beberEm = 0;
  jogo.objetivosFeitos = [false, false, false];
  const nasc = PAPEIS[papel].nascimento;
  jogador.pos = { ...nasc }; jogador.y = 0; jogador.vy = 0; jogador.velocidade = 0;
  camera.yaw = papel === 1 ? 2.4 : papel === 2 ? 0.4 : papel === 3 ? -0.6 : 2.9;
  // Avatar do personagem
  if (jogador.grupo) cena.remove(jogador.grupo);
  const avatar = criarAvatar(papel);
  jogador.grupo = avatar.grupo; jogador.partes = avatar;
  jogador.grupo.position.set(nasc.x, 0, nasc.z);
  cena.add(jogador.grupo);
  reiniciarEntidades();
  $("ranking-status").classList.add("oculto");
  atualizarHud();
}

function reiniciarEntidades() {
  for (const a of arvoresCortaveis) {
    a.viva = true; a.vida = 3; a.caindo = 0; a.tremor = 0;
    a.grupo.rotation.z = 0;
    a.tronco.visible = a.copa1.visible = a.copa2.visible = true;
    a.toco.visible = false;
  }
  for (const pm of palmeiras) { pm.comFruta = true; pm.cacho.visible = true; }
  for (const c of canteiros) { c.plantado = false; c.crescimento = 0; c.muda.visible = false; }
  for (const g of gaiolas) {
    g.ocupada = true; g.fuga = 0; g.porta.rotation.y = 0;
    g.bicho.grupo.visible = true;
    g.bicho.grupo.position.set(0, 0.18, 0);
  }
  for (const t of armadilhas) { t.armada = true; t.grupo.visible = true; }
  for (const n of npcs) {
    n.estado = "passeando"; n.grupo.visible = true;
    n.x = n.casa.x + aleatorio(-4, 4); n.z = n.casa.z + aleatorio(-4, 4);
    n.alvo = { x: n.x, z: n.z }; n.espera = aleatorio(0, 2);
  }
  for (const a of animais) {
    if (a.estado === "ferido") continue;
    a.estado = "passeando"; a.grupo.visible = true; a.grupo.rotation.z = 0;
    a.x = a.casa.x; a.z = a.casa.z; a.alvo = { x: a.x, z: a.z };
  }
}

function encerrarSessao() {
  if (jogo.estado !== "jogando" && jogo.estado !== "pausado") return;
  jogo.estado = "fim";
  const p = pontosSessao();
  const def = PAPEIS[jogo.papel];
  $("fim-titulo").textContent = jogo.missaoCompleta
    ? `🌟 Missão completa, ${def.nome}!` : `🌳 Fim da exploração — ${def.nome}`;
  $("fim-pontos").textContent = fmt(p.score);
  const rotulos = {
    arvores: "Árvores", toras: "Toras entregues", prisoes: "Prisões",
    libertados: "Libertados", mudas: "Mudas", acai: "Açaís", curas: "Curas",
    espantados: "Espantados", cacadas: "Caças", agua: "Águas",
  };
  const stats = Object.keys(def.valores).map((acao) =>
    `<div class="stat"><small>${rotulos[acao]}</small><strong>${jogo.contagens[acao]}</strong></div>`);
  stats.push(`<div class="stat"><small>Objetivos</small><strong>${p.objetivos}/3</strong></div>`);
  stats.push(`<div class="stat"><small>Tempo</small><strong>${Math.floor(jogo.tempo / 60)}:${String(Math.floor(jogo.tempo % 60)).padStart(2, "0")}</strong></div>`);
  $("fim-stats").innerHTML = stats.join("");
  $("fim-detalhe").innerHTML =
    `${fmt(p.pontosAcoes)} pts de ações + ${fmt(p.score - p.pontosAcoes)} de objetivos/bônus. ` +
    (jogo.missaoCompleta ? "Continue explorando pra aumentar a pontuação!" :
      "Complete os 3 objetivos pra ganhar o bônus de missão.");
  mostrarTela("tela-fim");
  if (p.acoes > 0) enviarPontuacaoSeCresceu($("fim-ranking"));
  else $("fim-ranking").textContent = "Nenhuma ação pontuada nesta sessão — explore e faça a missão!";
}
$("btn-encerrar").addEventListener("click", (e) => { e.stopPropagation(); encerrarSessao(); });
$("btn-encerrar-pausa").addEventListener("click", encerrarSessao);
$("btn-continuar-livre").addEventListener("click", async () => {
  await travarPaisagem();
  if (celularEmPe()) {
    jogo.estado = "pausado";
    aguardandoVirar = true; retomarAoDeitar = true;
    atualizarAvisoVirar(); mostrarTela(null);
    return;
  }
  retomarExploracao();
});

// ---------------- Movimento e colisão ----------------
function alturaChao(x, z) {
  // Arco da ponte sobre o rio
  if (x > RIO.x1 - 3.5 && x < RIO.x2 + 3.5 && Math.abs(z) < 2.8) {
    const t = clamp((x - (RIO.x1 - 3)) / 22, 0, 1);
    return 0.72 + Math.sin(t * Math.PI) * 1.1;
  }
  return 0;
}
function resolverColisoes(pos, raio = 0.65) {
  pos.x = clamp(pos.x, -MUNDO, MUNDO);
  pos.z = clamp(pos.z, -MUNDO, MUNDO);
  for (const c of colisores) {
    const dx = pos.x - c.x, dz = pos.z - c.z;
    const d = Math.hypot(dx, dz), min = c.r + raio;
    if (d > 0.001 && d < min) {
      pos.x = c.x + (dx / d) * min;
      pos.z = c.z + (dz / d) * min;
    }
  }
}
function destinoComPonte(e, alvo) {
  const cruza = (e.x < RIO.x1 && alvo.x > RIO.x2) || (e.x > RIO.x2 && alvo.x < RIO.x1);
  if (cruza && Math.abs(e.z) > 3.2) return { x: (RIO.x1 + RIO.x2) / 2, z: 0 };
  return alvo;
}
function moverPara(e, alvo, vel, dt) {
  const destino = destinoComPonte(e, alvo);
  const dx = destino.x - e.x, dz = destino.z - e.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.4) return true;
  const passo = Math.min(d, vel * dt);
  e.x += (dx / d) * passo;
  e.z += (dz / d) * passo;
  e.grupo.position.set(e.x, alturaChao(e.x, e.z), e.z);
  e.grupo.rotation.y = Math.atan2(dx, dz);
  animarPassos(e, vel, dt);
  return d < 1.2;
}
function animarPassos(e, vel, dt) {
  e.fase = (e.fase || 0) + dt * vel * 2.1;
  const balanco = Math.sin(e.fase) * clamp(vel / 6, 0.25, 0.85);
  if (e.pernas) e.pernas.forEach((perna, i) => {
    perna.rotation.x = (i % 2 === 0 ? balanco : -balanco);
  });
  if (e.bracos) e.bracos.forEach((braco, i) => {
    braco.rotation.x = (i % 2 === 0 ? -balanco : balanco) * 0.8;
  });
}
function pararPassos(e) {
  if (e.pernas) e.pernas.forEach((p) => { p.rotation.x *= 0.8; });
  if (e.bracos) e.bracos.forEach((b) => { b.rotation.x *= 0.8; });
}

let respingoEm = 0;
function atualizarJogador(dt) {
  const entrada = entradaMovimento();
  const correndo = querCorrer() && jogo.vigor > 2 && entrada.mag > 0.1;
  const velMax = (jogo.papel === 4 ? 7.4 : 6.2) * (correndo ? 1.62 : 1);
  const alvoVel = entrada.mag * velMax;
  jogador.velocidade = lerp(jogador.velocidade, alvoVel, 1 - Math.pow(0.0001, dt));
  if (entrada.mag > 0.08) {
    // Movimento relativo à câmera: pra frente = pra onde a câmera olha
    const frente = { x: -Math.sin(camera.yaw), z: -Math.cos(camera.yaw) };
    const lado = { x: -frente.z, z: frente.x };
    let mx = frente.x * -entrada.z + lado.x * entrada.x;
    let mz = frente.z * -entrada.z + lado.z * entrada.x;
    const m = Math.hypot(mx, mz) || 1;
    mx /= m; mz /= m;
    const naAgua = jogador.pos.x > RIO.x1 && jogador.pos.x < RIO.x2 && Math.abs(jogador.pos.z) > 2.8;
    const fatorAgua = naAgua ? 0.45 : 1;
    jogador.pos.x += mx * jogador.velocidade * fatorAgua * dt;
    jogador.pos.z += mz * jogador.velocidade * fatorAgua * dt;
    const angAlvo = Math.atan2(mx, mz);
    let dif = angAlvo - jogador.angulo;
    while (dif > Math.PI) dif -= Math.PI * 2;
    while (dif < -Math.PI) dif += Math.PI * 2;
    jogador.angulo += dif * Math.min(1, dt * 11);
    if (naAgua && jogo.tempo > respingoEm) {
      respingoEm = jogo.tempo + 0.4;
      ruido(0.22, 0.1, 1600);
      explodirParticulas(jogador.pos.x, 0.35, jogador.pos.z, 0xade8f4, 7, 1.6);
    }
  }
  resolverColisoes(jogador.pos);
  // Pulo e gravidade sobre o chão (ou a ponte)
  const chao = alturaChao(jogador.pos.x, jogador.pos.z);
  if (!jogador.noChao || jogador.y > chao) {
    jogador.vy -= 22 * dt;
    jogador.y += jogador.vy * dt;
    if (jogador.y <= chao) { jogador.y = chao; jogador.vy = 0; jogador.noChao = true; }
  } else jogador.y = chao;
  jogador.grupo.position.set(jogador.pos.x, jogador.y, jogador.pos.z);
  jogador.grupo.rotation.y = jogador.angulo;
  const partes = { pernas: jogador.partes.pernas, bracos: jogador.partes.bracos, fase: jogador.fase || 0 };
  if (jogador.velocidade > 0.4 && jogador.noChao) {
    animarPassos(partes, jogador.velocidade, dt);
    jogador.fase = partes.fase;
  } else pararPassos(partes);
  // Vigor: correr gasta, parado/moderado recupera
  if (correndo) jogo.vigor = Math.max(0, jogo.vigor - dt * 9);
  else jogo.vigor = clamp(jogo.vigor + dt * (entrada.mag > 0.1 ? 3.5 : 8), 0, 100);
  jogo.imunidade = Math.max(0, jogo.imunidade - dt);
  // Câmera atrás do personagem
  const cx = jogador.pos.x + Math.sin(camera.yaw) * Math.cos(camera.pitch) * camera.dist;
  const cz = jogador.pos.z + Math.cos(camera.yaw) * Math.cos(camera.pitch) * camera.dist;
  const cy = jogador.y + 2 + Math.sin(camera.pitch) * camera.dist;
  camera3d.position.set(cx, Math.max(1.4, cy), cz);
  camera3d.lookAt(jogador.pos.x, jogador.y + 1.9, jogador.pos.z);
}

// ---------------- NPCs, animais e mundo vivo ----------------
function passear(e, dt, raio) {
  if (e.espera > 0) {
    e.espera -= dt; pararPassos(e);
    if (e.cabeca) e.cabeca.rotation.x = Math.sin(jogo.tempo * 0.7 + e.fase) * 0.16;
    return;
  }
  if (moverPara(e, e.alvo, e.vel, dt)) {
    e.espera = aleatorio(1, 5);
    e.alvo = {
      x: clamp(e.casa.x + aleatorio(-raio, raio), -MUNDO, MUNDO),
      z: clamp(e.casa.z + aleatorio(-raio, raio), -MUNDO, MUNDO),
    };
    // Não passeia dentro do rio: fica do lado de casa
    if (e.casa.x < RIO.x1) e.alvo.x = Math.min(e.alvo.x, RIO.x1 - 3);
    if (e.casa.x > RIO.x2) e.alvo.x = Math.max(e.alvo.x, RIO.x2 + 3);
  }
}

function atualizarNpcs(dt) {
  for (const n of npcs) {
    if (!n.grupo.visible) {
      if (jogo.tempo >= n.renasceEm && n.estado === "preso") {
        n.estado = "passeando"; n.grupo.visible = true;
        n.x = ZONAS.acampamento.x + aleatorio(-6, 6);
        n.z = ZONAS.acampamento.z + aleatorio(-6, 6);
        n.grupo.position.set(n.x, 0, n.z);
      }
      continue;
    }
    if (n.estado === "preso") {
      if (moverPara(n, n.alvo, 3.4, dt)) n.grupo.visible = false;
      continue;
    }
    if (n.estado === "fugindo") {
      moverPara(n, n.alvo, 6.4, dt);
      if (jogo.tempo >= n.fugaAte) { n.estado = "passeando"; n.espera = 1; }
      continue;
    }
    // Polícia persegue o madeireiro procurado
    if (n.tipo === "policia" && jogo.papel === 1 && jogo.procurado > 0) {
      const vel = 5.1 + jogo.procurado * 0.38;
      moverPara(n, jogador.pos, vel, dt);
      if (dist2d(n, jogador.pos) < 1.8 && jogo.imunidade <= 0) {
        jogo.imunidade = 6;
        jogo.procurado = 0;
        jogo.torasCarregadas = 0;
        jogo.vigor = Math.max(18, jogo.vigor - 30);
        jogador.pos = { x: ZONAS.posto.x, z: ZONAS.posto.z + 9 };
        toast("🚔 Você foi pego! Perdeu as toras e foi levado ao posto…", 4200);
        bip(660, 0.35, "square", 0.12, 440);
        atualizarHud();
      }
      continue;
    }
    // Madeireiro foge da polícia (jogador) quando ela chega perto
    if (n.tipo === "madeireiro" && jogo.papel === 2 && dist2d(n, jogador.pos) < 10) {
      const dx = n.x - jogador.pos.x, dz = n.z - jogador.pos.z;
      const m = Math.hypot(dx, dz) || 1;
      moverPara(n, { x: clamp(n.x + (dx / m) * 18, -MUNDO, MUNDO),
                     z: clamp(n.z + (dz / m) * 18, -MUNDO, MUNDO) }, 4.6, dt);
      continue;
    }
    passear(n, dt, n.raioPasseio);
  }
  for (const a of animais) {
    if (a.estado === "ferido") {
      if (a.cruz) a.cruz.position.y = 2.1 + Math.sin(jogo.tempo * 3) * 0.16;
      continue;
    }
    if (a.estado === "cacado") {
      if (jogo.tempo >= a.renasceEm) {
        a.estado = "passeando"; a.grupo.rotation.z = 0;
        a.x = a.casa.x + aleatorio(-14, 14); a.z = a.casa.z + aleatorio(-14, 14);
        if (a.casa.x < RIO.x1) a.x = Math.min(a.x, RIO.x1 - 4);
        if (a.casa.x > RIO.x2) a.x = Math.max(a.x, RIO.x2 + 4);
        a.grupo.position.set(a.x, 0, a.z);
        a.alvo = { x: a.x, z: a.z };
      }
      continue;
    }
    // Presa foge da onça
    if (jogo.papel === 4 && a.tipo !== "onca-npc" && dist2d(a, jogador.pos) < 11) {
      const dx = a.x - jogador.pos.x, dz = a.z - jogador.pos.z;
      const m = Math.hypot(dx, dz) || 1;
      moverPara(a, { x: clamp(a.x + (dx / m) * 22, -MUNDO, MUNDO),
                     z: clamp(a.z + (dz / m) * 22, -MUNDO, MUNDO) }, 6.1, dt);
      continue;
    }
    passear(a, dt, 17);
  }
  // Árvores caindo / renascendo, mudas crescendo, açaí voltando
  for (const a of arvoresCortaveis) {
    if (a.tremor > 0) {
      a.tremor -= dt;
      a.grupo.rotation.z = Math.sin(jogo.tempo * 42) * 0.035 * a.tremor;
      if (a.tremor <= 0 && a.viva) a.grupo.rotation.z = 0;
    }
    if (a.caindo > 0 && a.caindo < 1) {
      a.caindo = Math.min(1, a.caindo + dt * 0.9);
      a.grupo.rotation.z = a.caindo * a.caindo * (Math.PI / 2.15);
      if (a.caindo >= 1) {
        a.tronco.visible = a.copa1.visible = a.copa2.visible = false;
        a.toco.visible = true;
        a.grupo.rotation.z = 0;
        ruido(0.5, 0.3, 420);
        explodirParticulas(a.x, 1, a.z, 0x52b788, 22, 3.6);
      }
    }
    if (!a.viva && a.caindo >= 1 && jogo.tempo >= a.renasceEm) {
      a.viva = true; a.vida = 3; a.caindo = 0;
      a.tronco.visible = a.copa1.visible = a.copa2.visible = true;
      a.toco.visible = false;
    }
  }
  for (const pm of palmeiras)
    if (!pm.comFruta && jogo.tempo >= pm.renasceEm) {
      pm.comFruta = true; pm.cacho.visible = true;
    }
  for (const c of canteiros)
    if (c.plantado && c.crescimento < 1) {
      c.crescimento = Math.min(1, c.crescimento + dt / 75);
      c.muda.scale.setScalar(0.35 + c.crescimento * 1.5);
    }
  for (const g of gaiolas) {
    if (g.fuga > 0 && g.fuga < 1) {
      g.fuga = Math.min(1, g.fuga + dt * 0.55);
      g.porta.rotation.y = -g.fuga * 1.9;
      g.bicho.grupo.position.z = g.fuga * 9;
      g.bicho.grupo.position.x = Math.sin(g.fuga * 5) * 1.2;
      if (g.fuga >= 1) g.bicho.grupo.visible = false;
    }
    if (!g.ocupada && g.fuga >= 1 && jogo.tempo >= g.renasceEm) {
      g.ocupada = true; g.fuga = 0; g.porta.rotation.y = 0;
      g.bicho.grupo.visible = true;
      g.bicho.grupo.position.set(0, 0.18, 0);
    }
  }
  // Armadilhas
  for (const t of armadilhas) {
    if (!t.armada && jogo.tempo >= t.renasceEm) { t.armada = true; t.grupo.visible = true; }
    if (!t.armada) continue;
    const d = Math.hypot(jogador.pos.x - t.x, jogador.pos.z - t.z);
    if (d < 1.15) {
      if (jogo.papel === 4) {
        t.armada = false; t.renasceEm = jogo.tempo + 70; t.grupo.visible = false;
        jogo.vigor = Math.max(8, jogo.vigor - 32);
        toast("🪤 Armadilha! A onça se machucou e perdeu vigor…", 3600);
        bip(240, 0.3, "square", 0.16, 120);
        explodirParticulas(t.x, 0.6, t.z, 0xe5484d, 14, 2.6);
        atualizarHud();
      } else if (jogo.tempo > t.avisoEm) {
        t.avisoEm = jogo.tempo + 20;
        toast("🪤 Cuidado: armadilha de caçador aqui!", 2600);
      }
    }
  }
}

// Dia e noite: ciclo de 5 minutos (começa de manhã)
let tempoDia = 0.3;
const CORES_CEU = [
  { t: 0.0, ceu: new THREE.Color(0x0d1b33), amb: 0.34, sol: 0.06 },
  { t: 0.22, ceu: new THREE.Color(0xf2a65a), amb: 0.62, sol: 0.75 },
  { t: 0.34, ceu: new THREE.Color(0x87b8d4), amb: 0.95, sol: 1.5 },
  { t: 0.62, ceu: new THREE.Color(0x7fb2d9), amb: 0.92, sol: 1.42 },
  { t: 0.76, ceu: new THREE.Color(0xf28c4b), amb: 0.6, sol: 0.7 },
  { t: 0.88, ceu: new THREE.Color(0x1b2440), amb: 0.36, sol: 0.08 },
  { t: 1.0, ceu: new THREE.Color(0x0d1b33), amb: 0.34, sol: 0.06 },
];
function atualizarCeu(dt) {
  tempoDia = (tempoDia + dt / 300) % 1;
  let a = CORES_CEU[0], b = CORES_CEU[CORES_CEU.length - 1];
  for (let i = 0; i < CORES_CEU.length - 1; i++)
    if (tempoDia >= CORES_CEU[i].t && tempoDia <= CORES_CEU[i + 1].t) {
      a = CORES_CEU[i]; b = CORES_CEU[i + 1]; break;
    }
  const f = (tempoDia - a.t) / Math.max(0.0001, b.t - a.t);
  const cor = a.ceu.clone().lerp(b.ceu, f);
  cena.background.copy(cor);
  cena.fog.color.copy(cor);
  luzAmbiente.intensity = lerp(a.amb, b.amb, f);
  luzSol.intensity = lerp(a.sol, b.sol, f);
  const ang = (tempoDia - 0.25) * Math.PI * 2;
  const sx = Math.cos(ang) * 190, sy = Math.sin(ang) * 150;
  sol.position.set(sx, sy, -150);
  lua.position.set(-sx, -sy * 0.8 + 18, -150);
  luzSol.position.set(jogador.pos.x + sx * 0.45, Math.max(24, sy * 0.6), jogador.pos.z + 40);
  luzSol.target.position.set(jogador.pos.x, 0, jogador.pos.z);
  const noite = clamp(1 - luzSol.intensity / 0.85, 0, 1);
  if (estrelas) estrelas.material.opacity = noite * 0.95;
  if (vagalumes) vagalumes.material.opacity = noite * (0.55 + Math.sin(jogo.tempo * 2.4) * 0.35);
  if (fogueiraLuz) fogueiraLuz.intensity = 0.55 + noite * 1.5 + Math.sin(jogo.tempo * 11) * 0.16;
}

function atualizarAmbiente(dt) {
  for (const espuma of espumaRio) {
    espuma.position.z += dt * 3.2;
    if (espuma.position.z > 128) espuma.position.z = -128;
  }
  for (const nuvem of nuvens) {
    nuvem.position.x += dt * 1.15;
    if (nuvem.position.x > 215) nuvem.position.x = -215;
  }
  for (const p of passaros) {
    p.fase += dt * p.vel;
    const x = p.centro.x + Math.cos(p.fase) * p.raio;
    const z = p.centro.z + Math.sin(p.fase) * p.raio;
    p.grupo.position.set(x, p.altura + Math.sin(jogo.tempo * 1.7 + p.raio) * 1.6, z);
    p.grupo.rotation.y = -p.fase;
    const bater = Math.sin(jogo.tempo * 9 + p.raio) * 0.55;
    p.asaE.rotation.z = bater; p.asaD.rotation.z = -bater;
  }
  if (fogoGrupo) {
    const chama = fogoGrupo.getObjectByName("chama");
    const chama2 = fogoGrupo.getObjectByName("chama2");
    if (chama) chama.scale.set(1, 1 + Math.sin(jogo.tempo * 13) * 0.18, 1);
    if (chama2) chama2.scale.set(1, 1 + Math.cos(jogo.tempo * 16) * 0.22, 1);
  }
  if (bandeiraPosto) bandeiraPosto.rotation.y = Math.sin(jogo.tempo * 2.2) * 0.22;
  for (let i = particulas.length - 1; i >= 0; i--) {
    const p = particulas[i];
    p.vida -= dt;
    const pos = p.pontos.geometry.attributes.position;
    for (let j = 0; j < p.vel.length; j++) {
      p.vel[j].y -= 7.5 * dt;
      pos.array[j * 3] += p.vel[j].x * dt;
      pos.array[j * 3 + 1] += p.vel[j].y * dt;
      pos.array[j * 3 + 2] += p.vel[j].z * dt;
    }
    pos.needsUpdate = true;
    p.pontos.material.opacity = clamp(p.vida / 0.85, 0, 1);
    if (p.vida <= 0) {
      cena.remove(p.pontos);
      p.pontos.geometry.dispose(); p.pontos.material.dispose();
      particulas.splice(i, 1);
    }
  }
  if (jogo.estado === "jogando" && Math.random() < dt * 0.14) somPassaro();
}

// Minimapa
const miniCtx = $("minimapa").getContext("2d");
function desenharMinimapa() {
  const S = 132, escala = S / (MUNDO * 2 + 16);
  const px = (x) => (x + MUNDO + 8) * escala;
  const pz = (z) => (z + MUNDO + 8) * escala;
  miniCtx.fillStyle = "#1d4a2a";
  miniCtx.fillRect(0, 0, S, S);
  miniCtx.fillStyle = "#2e9bc6";
  miniCtx.fillRect(px(RIO.x1), 0, (RIO.x2 - RIO.x1) * escala, S);
  miniCtx.fillStyle = "#9a7b4f";
  miniCtx.fillRect(0, pz(-2.5), S, 5 * escala);
  miniCtx.font = "11px system-ui";
  miniCtx.textAlign = "center";
  for (const zn of Object.values(ZONAS)) {
    miniCtx.fillStyle = zn.cor;
    miniCtx.beginPath(); miniCtx.arc(px(zn.x), pz(zn.z), 4.5, 0, 7); miniCtx.fill();
    miniCtx.fillText(zn.icone, px(zn.x), pz(zn.z) - 7);
  }
  // Alvo da missão atual (primeiro objetivo não concluído)
  const alvo = alvoMissao();
  if (alvo) {
    const pulso = 4 + Math.sin(jogo.tempo * 5) * 1.6;
    miniCtx.strokeStyle = "#ffd166"; miniCtx.lineWidth = 2;
    miniCtx.beginPath(); miniCtx.arc(px(alvo.x), pz(alvo.z), pulso + 3, 0, 7); miniCtx.stroke();
    miniCtx.fillStyle = "#ffd166";
    miniCtx.beginPath(); miniCtx.arc(px(alvo.x), pz(alvo.z), 3, 0, 7); miniCtx.fill();
  }
  if (jogo.papel === 1 && jogo.procurado > 0) {
    miniCtx.fillStyle = "#e5484d";
    for (const n of npcs) if (n.tipo === "policia") {
      miniCtx.beginPath(); miniCtx.arc(px(n.x), pz(n.z), 3.4, 0, 7); miniCtx.fill();
    }
  }
  // Jogador (seta na direção que olha)
  miniCtx.save();
  miniCtx.translate(px(jogador.pos.x), pz(jogador.pos.z));
  miniCtx.rotate(Math.atan2(Math.sin(jogador.angulo), Math.cos(jogador.angulo)) + Math.PI);
  miniCtx.fillStyle = "#ffffff";
  miniCtx.beginPath();
  miniCtx.moveTo(0, 7); miniCtx.lineTo(-4.6, -5); miniCtx.lineTo(4.6, -5);
  miniCtx.closePath(); miniCtx.fill();
  miniCtx.restore();
}
function alvoMissao() {
  const def = PAPEIS[jogo.papel];
  const idx = def.objetivos.findIndex((o) => jogo.contagens[o.acao] < o.meta);
  if (idx === -1) return null;
  const acao = def.objetivos[idx].acao;
  const maisPerto = (lista, ok) => lista.filter(ok)
    .sort((a, b) => dist2d(a, jogador.pos) - dist2d(b, jogador.pos))[0] || null;
  switch (acao) {
    case "arvores": return maisPerto(arvoresCortaveis, (a) => a.viva);
    case "toras": return caminhao ? { x: caminhao.position.x, z: caminhao.position.z } : null;
    case "prisoes": return maisPerto(npcs, (n) => n.tipo === "madeireiro" && n.grupo.visible);
    case "libertados": return maisPerto(gaiolas, (g) => g.ocupada);
    case "mudas": return maisPerto(canteiros, (c) => !c.plantado);
    case "acai": return maisPerto(palmeiras, (p) => p.comFruta);
    case "curas": return maisPerto(feridos, (f) => f.estado === "ferido");
    case "cacadas": return maisPerto(animais,
      (a) => ["capivara", "veado", "anta"].includes(a.tipo) && a.estado !== "cacado");
    case "agua": return { x: RIO.x1 - 2, z: jogador.pos.z };
    default: return null;
  }
}

// ---------------- Loop principal e inicialização ----------------
let ultimoQuadro = performance.now();
let quadros = 0, tempoFps = 0, hudEm = 0;
function loop(agora) {
  requestAnimationFrame(loop);
  const dt = clamp((agora - ultimoQuadro) / 1000, 0, 0.05);
  ultimoQuadro = agora;
  if (!renderer) return;
  // Qualidade adaptativa: se o aparelho sofre, reduz sozinho
  quadros++; tempoFps += dt;
  if (tempoFps >= 2.5) {
    const fps = quadros / tempoFps;
    quadros = 0; tempoFps = 0;
    if (fps < 24 && qualidadeModo === "auto" && !qualidadeBaixa) {
      qualidadeBaixa = true;
      aplicarQualidade();
    }
  }
  if (jogo.estado === "jogando") {
    jogo.tempo += dt;
    atualizarJogador(dt);
    atualizarNpcs(dt);
    if (agora > hudEm) {
      hudEm = agora + 160;
      const min = Math.floor(jogo.tempo / 60);
      $("hud-tempo").textContent = `${min}:${String(Math.floor(jogo.tempo % 60)).padStart(2, "0")}`;
      $("vigor-nivel").style.width = `${clamp(jogo.vigor, 0, 100)}%`;
      const alvo = alvoInteracao();
      const btn = $("btn-acao");
      btn.textContent = alvo ? alvo.rotulo : "Ação";
      btn.classList.toggle("sem-alvo", !alvo);
      desenharMinimapa();
    }
  } else if (jogo.estado === "inicio") {
    // Câmera lenta ao redor do personagem escolhido, atrás do painel
    const t = agora / 1000;
    const nasc = PAPEIS[papelEscolhido].nascimento;
    camera3d.position.set(nasc.x + Math.sin(t * 0.14) * 15, 7.5, nasc.z + Math.cos(t * 0.14) * 15);
    camera3d.lookAt(nasc.x, 1.8, nasc.z);
    atualizarNpcs(dt * 0.6);
  }
  atualizarCeu(dt);
  atualizarAmbiente(dt);
  renderer.render(cena, camera3d);
}

function trocarPreview() {
  if (!mundoPronto || jogo.estado !== "inicio") return;
  if (jogador.grupo) cena.remove(jogador.grupo);
  const avatar = criarAvatar(papelEscolhido);
  jogador.grupo = avatar.grupo; jogador.partes = avatar;
  const nasc = PAPEIS[papelEscolhido].nascimento;
  jogador.pos = { ...nasc };
  jogador.grupo.position.set(nasc.x, 0, nasc.z);
  jogador.grupo.rotation.y = 2.6;
  cena.add(jogador.grupo);
}
document.querySelectorAll(".personagem").forEach((btn) =>
  btn.addEventListener("click", trocarPreview));

function iniciarMundo() {
  if (!window.THREE) {
    $("erro-3d").classList.remove("oculto");
    $("btn-jogar").disabled = true;
    $("btn-jogar").textContent = "⚠️ Motor 3D não carregou";
    return;
  }
  renderer = new THREE.WebGLRenderer({ antialias: !ehAparelhoDeToque(), powerPreference: "high-performance" });
  renderer.shadowMap.type = THREE.PCFShadowMap;
  $("tela3d").appendChild(renderer.domElement);
  ligarOlhar(renderer.domElement);
  construirMundo();
  povoarMundo();
  mundoPronto = true;
  aplicarQualidade();
  trocarPreview();
  mostrarTela("tela-inicio");
  requestAnimationFrame(loop);
}
iniciarMundo();
