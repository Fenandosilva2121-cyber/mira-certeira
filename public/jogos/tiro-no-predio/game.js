// Tiro no Prédio — FPS online em primeira pessoa num prédio de 2 andares.
// Cliente 3D (Three.js) + servidor de sala (Cloudflare Worker + Durable
// Object em worker-tiro/). O servidor valida movimento, cadência, munição
// e traça cada tiro contra o mesmo mapa (predio.js) — o cliente prevê o
// próprio rastro pra resposta imediata e confirma pelo evento do servidor.
import {
  CAIXAS, LAJES, RAMPAS, ANDAR_Y, OLHO, alturaChao, alturaRampa,
  posicaoLivre, moverComColisao, raioPredio, direcaoOlhar, nomeArea,
} from "./predio.js";

// URL do servidor de sala (mesma conta Cloudflare do Labirinto Online).
const SERVIDOR = "https://jogosdaqui-tiro.fen-andosilva2121.workers.dev";

const $ = (id) => document.getElementById(id);
const escapar = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtTempo = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// Mesma fórmula de functions/_lib.js (pontosTiro) — o servidor do portal
// recalcula e rejeita se não bater.
function pontosTiro({ kills, headshots, deaths, position, players }) {
  return kills * 300
    + Math.min(headshots, kills * 2) * 50
    + (position === 1 && players > 1 ? 1000 : 0)
    + Math.max(0, 10 - deaths) * 25;
}

// ---------- Estado ----------
let ws = null;
let meuId = null;
let salaNome = "publica";
let salaRotulo = "🌎 Sala pública";
let modoSala = "publica";
let fase = "inicio";              // inicio | jogando | fim
let jogadores = [];               // lista pública do servidor
let meta = 15;
let terminaEm = null;
let reiniciaEm = null;
let resultados = [];
let pontuacaoEnviada = false;
let tentativasPublica = 0;
let voteiDenovo = false;

let eu = {
  x: 0, z: 10.6, y: 0, yaw: Math.PI, pitch: 0,
  hp: 100, vivo: false, abates: 0, mortes: 0, municao: 30,
  recarregando: false, renasceEm: null, protegidoAte: 0,
};
let velEu = { x: 0, z: 0 };
let vy = 0, noChao = true, faseCabeca = 0, pouso = 0;
let inerciaYaw = 0, inerciaPitch = 0;
let dicasAtivas = false;
const dicasUsadas = { joystick: false, olhar: false };
const remotos = new Map();        // id -> personagem remoto
const tirosRecentes = new Map();  // id -> {x,z,em} pro minimapa

// ---------- Conta JogosDaqui ----------
JogosDaquiConta.iniciar({
  jogo: "tiro-no-predio",
  aoMudarUsuario(u) {
    if (u && !$("in-nome-jogador").value.trim())
      $("in-nome-jogador").value = u.name;
    $("btn-jogar").textContent = u ? "▶ Entrar na partida" : "▶ Jogar sem conta";
  },
});

// ---------- Sons sintetizados ----------
let audioCtx = null, somLigado = true, bufferRuido = null;
function ctxAudio() {
  audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}
function som(freq, dur = 0.15, tipo = "sine", vol = 0.12, atraso = 0) {
  if (!somLigado) return;
  try {
    const ctx = ctxAudio();
    const t = ctx.currentTime + atraso;
    const osc = ctx.createOscillator(), ganho = ctx.createGain();
    osc.type = tipo; osc.frequency.setValueAtTime(freq, t);
    ganho.gain.setValueAtTime(vol, t);
    ganho.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(ganho).connect(ctx.destination);
    osc.start(t); osc.stop(t + dur);
  } catch { /* sem áudio, sem problema */ }
}
function somTiro(distancia = 0) {
  if (!somLigado) return;
  try {
    const ctx = ctxAudio();
    if (!bufferRuido) {
      bufferRuido = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
      const dados = bufferRuido.getChannelData(0);
      for (let i = 0; i < dados.length; i++)
        dados[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / dados.length, 1.6);
    }
    const fonte = ctx.createBufferSource();
    fonte.buffer = bufferRuido;
    const filtro = ctx.createBiquadFilter();
    filtro.type = "lowpass";
    filtro.frequency.value = distancia > 14 ? 900 : 5200;
    const ganho = ctx.createGain();
    ganho.gain.value = Math.max(0.02, 0.5 / (1 + distancia * 0.22));
    fonte.connect(filtro).connect(ganho).connect(ctx.destination);
    fonte.start();
    if (distancia === 0) som(120, 0.09, "triangle", 0.22);
  } catch { /* sem áudio */ }
}
const somAcerto = (cabeca) => som(cabeca ? 1560 : 980, 0.09, "square", 0.07);
const somDano = () => { som(160, 0.16, "sawtooth", 0.14); som(90, 0.2, "triangle", 0.16); };
const somMorte = () => [392, 330, 262].forEach((f, i) => som(f, 0.24, "triangle", 0.13, i * 0.16));
const somAbate = () => { som(784, 0.14, "square", 0.08); som(1175, 0.2, "square", 0.08, 0.09); };
const somRenascer = () => [523, 784].forEach((f, i) => som(f, 0.16, "sine", 0.1, i * 0.1));
const somRecarregar = () => { som(300, 0.05, "square", 0.06); som(520, 0.05, "square", 0.06, 0.35); som(760, 0.06, "square", 0.07, 1.25); };
const somVitoria = () => [523, 659, 784, 1047, 1319].forEach((f, i) => som(f, 0.3, "triangle", 0.13, i * 0.15));
let ultimoPasso = 0;
function somPasso(agora, correndo) {
  if (agora - ultimoPasso < (correndo ? 250 : 350)) return;
  ultimoPasso = agora;
  som(85 + Math.random() * 35, 0.06, "triangle", 0.03);
}
$("btn-som").addEventListener("click", () => {
  somLigado = !somLigado;
  $("btn-som").textContent = somLigado ? "🔊" : "🔇";
});

// ---------- Toast / banner / killfeed ----------
let toastTimer = null;
function toast(texto, ms = 3200) {
  const el = $("toast");
  el.textContent = texto;
  el.classList.remove("oculto");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("oculto"), ms);
}
let bannerTimer = null;
function banner(texto, bom = false, ms = 2600) {
  const el = $("banner");
  el.innerHTML = texto;
  el.classList.toggle("bom", bom);
  el.classList.remove("oculto");
  clearTimeout(bannerTimer);
  if (ms) bannerTimer = setTimeout(() => el.classList.add("oculto"), ms);
}
function esconderBanner() { $("banner").classList.add("oculto"); clearTimeout(bannerTimer); }
function killfeed(texto, meu = false) {
  const caixa = $("killfeed");
  const div = document.createElement("div");
  if (meu) div.className = "eu";
  div.innerHTML = texto;
  caixa.appendChild(div);
  while (caixa.children.length > 5) caixa.firstChild.remove();
  setTimeout(() => div.remove(), 5200);
}

// ---------- Telas ----------
function mostrar(id) {
  for (const tela of ["tela-inicio", "tela-menu", "tela-fim"])
    $(tela).classList.toggle("oculto", tela !== id);
  atualizarVirar();
}
function atualizarVirar() {
  const emJogo = fase === "jogando";
  const retrato = window.matchMedia("(orientation: portrait) and (max-width: 820px)").matches;
  document.body.classList.toggle("aguardando-virar", emJogo && retrato);
  document.body.classList.toggle("jogando", emJogo);
  $("hud").classList.toggle("oculto", !emJogo);
  $("controles").classList.toggle("oculto", !emJogo);
  $("mira").classList.toggle("oculto", !emJogo);
  $("municao").classList.toggle("oculto", !emJogo);
  $("dicas").classList.toggle("oculto", !(emJogo && dicasAtivas));
  $("dica-joystick").classList.toggle("oculto", dicasUsadas.joystick);
  $("dica-olhar").classList.toggle("oculto", dicasUsadas.olhar);
}
let timerDicas = null;
function mostrarDicas() {
  try {
    if (localStorage.getItem("jogosdaqui-tiro-dicas")) return;
  } catch { /* sem storage, mostra mesmo assim */ }
  dicasAtivas = true;
  dicasUsadas.joystick = dicasUsadas.olhar = false;
  clearTimeout(timerDicas);
  timerDicas = setTimeout(encerrarDicas, 9000);
  atualizarVirar();
}
function encerrarDicas() {
  if (!dicasAtivas) return;
  dicasAtivas = false;
  try { localStorage.setItem("jogosdaqui-tiro-dicas", "1"); } catch { /* ok */ }
  atualizarVirar();
}
function usarDica(qual) {
  if (!dicasAtivas || dicasUsadas[qual]) return;
  dicasUsadas[qual] = true;
  if (dicasUsadas.joystick && dicasUsadas.olhar) encerrarDicas();
  else atualizarVirar();
}
window.addEventListener("resize", atualizarVirar);
window.addEventListener("orientationchange", () => setTimeout(atualizarVirar, 60));

async function pedirPaisagem() {
  try {
    const palco = $("palco");
    if (document.fullscreenElement == null && palco.requestFullscreen &&
        window.matchMedia("(pointer: coarse)").matches)
      await palco.requestFullscreen();
    await screen.orientation?.lock?.("landscape");
  } catch { /* o aviso de virar cobre quem não travar */ }
  atualizarVirar();
}

// ---------- Escolha de sala ----------
document.querySelectorAll("[data-sala]").forEach((b) =>
  b.addEventListener("click", () => {
    modoSala = b.dataset.sala;
    document.querySelectorAll("[data-sala]").forEach((x) => {
      x.classList.toggle("selecionado", x === b);
      x.setAttribute("aria-checked", x === b ? "true" : "false");
    });
    $("linha-codigo").classList.toggle("oculto", modoSala !== "privada");
    if (modoSala === "privada" && !$("in-codigo").value) gerarCodigo();
  }));
async function gerarCodigo() {
  const letras = "ABCDEFGHJKMNPQRSTUVWXYZ";
  let codigo = "";
  try {
    const resp = await fetch(`${SERVIDOR}/codigo`);
    if (resp.ok) codigo = (await resp.json()).codigo || "";
  } catch { /* servidor fora: gera local, a sala nasce ao entrar */ }
  if (!codigo)
    for (let i = 0; i < 5; i++) codigo += letras[Math.floor(Math.random() * letras.length)];
  $("in-codigo").value = codigo;
}
$("btn-gerar-codigo").addEventListener("click", gerarCodigo);
$("in-codigo").addEventListener("input", (e) => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 5);
});

// ---------- Conexão com o servidor de sala ----------
function mostrarErroServidor(texto) {
  const el = $("erro-servidor");
  el.innerHTML = texto;
  el.classList.remove("oculto");
}
$("btn-jogar").addEventListener("click", () => {
  $("erro-servidor").classList.add("oculto");
  const nome = $("in-nome-jogador").value.trim() ||
    JogosDaquiConta.usuario?.name || "Jogador";
  $("in-nome-jogador").value = nome;
  if (modoSala === "privada") {
    const codigo = $("in-codigo").value.trim().toUpperCase();
    if (codigo.length !== 5) {
      mostrarErroServidor("🔑 O código da sala tem <strong>5 letras</strong>. Gere um novo ou confira o código que te passaram.");
      return;
    }
    salaNome = `codigo-${codigo.toLowerCase()}`;
    salaRotulo = `🔑 Sala ${codigo}`;
  } else {
    tentativasPublica = 0;
    salaNome = "publica";
    salaRotulo = "🌎 Sala pública";
  }
  conectar(nome);
});

function conectar(nome) {
  fecharWs();
  const url = `${SERVIDOR.replace(/^http/, "ws")}/sala/${salaNome}?nome=${encodeURIComponent(nome)}`;
  $("btn-jogar").disabled = true;
  $("btn-jogar").textContent = "Conectando…";
  let abriu = false;
  try { ws = new WebSocket(url); }
  catch { return falharConexao(); }
  const timer = setTimeout(() => { if (!abriu) { fecharWs(); falharConexao(); } }, 9000);
  ws.addEventListener("open", () => { abriu = true; clearTimeout(timer); });
  ws.addEventListener("message", (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    tratarMensagem(msg, nome);
  });
  ws.addEventListener("close", () => {
    clearTimeout(timer);
    $("btn-jogar").disabled = false;
    if (fase !== "inicio") {
      fase = "inicio";
      eu.vivo = false;
      atualizarVirar();
      mostrar("tela-inicio");
      mostrarErroServidor("📡 A conexão com a sala caiu. Confira sua internet e toque em <strong>Jogar</strong> pra entrar de novo.");
    }
  });
  ws.addEventListener("error", () => { if (!abriu) { clearTimeout(timer); falharConexao(); } });
}
function falharConexao() {
  $("btn-jogar").disabled = false;
  $("btn-jogar").textContent = JogosDaquiConta.usuario ? "▶ Entrar na partida" : "▶ Jogar sem conta";
  mostrarErroServidor(
    "😕 Não consegui conectar no servidor do tiroteio agora. " +
    "Confira sua internet e tente de novo em instantes — os outros jogos do " +
    "<a href=\"/\">catálogo</a> seguem funcionando.");
}
function fecharWs() {
  if (ws) { const antigo = ws; ws = null; try { antigo.close(); } catch { /* já fechou */ } }
}
function enviarWs(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function tratarMensagem(msg, nome) {
  switch (msg.tipo) {
    case "erro":
      if (msg.erro === "lotada" && modoSala === "publica" && tentativasPublica < 4) {
        tentativasPublica++;
        salaNome = `publica-${tentativasPublica + 1}`;
        salaRotulo = `🌎 Sala pública ${tentativasPublica + 1}`;
        conectar(nome);
      } else {
        fase = "inicio";
        mostrar("tela-inicio");
        mostrarErroServidor("😕 Essa sala está lotada (12 jogadores). Tente outra sala ou um código com amigos.");
      }
      break;
    case "bem-vindo":
      meuId = msg.id;
      aplicarEstado(msg);
      toast(`${salaRotulo} — boa caçada! 🎯`);
      break;
    case "estado":
      aplicarEstado(msg);
      break;
    case "posicoes":
      aplicarPosicoes(msg);
      break;
    case "nasceu":
      if (msg.id === meuId) {
        eu.x = msg.x; eu.z = msg.z; eu.y = msg.y; eu.yaw = msg.yaw; eu.pitch = 0;
        eu.hp = 100; eu.vivo = true; eu.municao = 30; eu.recarregando = false;
        eu.renasceEm = null; eu.protegidoAte = Date.now() + 2000;
        velEu = { x: 0, z: 0 }; vy = 0;
        esconderBanner();
        atualizarHud();
      } else {
        const r = remotos.get(msg.id);
        if (r) {
          r.x = msg.x; r.z = msg.z; r.y = msg.y;
          r.alvoX = msg.x; r.alvoZ = msg.z; r.alvoY = msg.y;
          r.vivo = true; r.hp = 100; r.protegidoAte = Date.now() + 2000;
          r.grupo.visible = true;
          desenharRotulo(r);
        }
      }
      break;
    case "tiro":
      aoTiro(msg);
      break;
    case "dano":
      eu.hp = msg.hp;
      atualizarHud();
      somDano();
      pouso = Math.min(1, pouso + 0.5);
      { const f = $("dano-flash"); f.classList.add("ativo"); setTimeout(() => f.classList.remove("ativo"), 90); }
      break;
    case "protegido":
      toast(`🛡️ ${msg.alvo} acabou de nascer e está protegido!`, 1600);
      break;
    case "morte":
      aoMorte(msg);
      break;
    case "recarregando":
      eu.recarregando = true;
      atualizarHud();
      break;
    case "recarregou":
      eu.recarregando = false;
      eu.municao = msg.municao;
      atualizarHud();
      break;
    case "correcao":
      eu.x = msg.x; eu.z = msg.z; eu.y = msg.y;
      break;
    case "partida-inicio":
      pontuacaoEnviada = false;
      voteiDenovo = false;
      eu.abates = 0; eu.mortes = 0;
      banner("🏢 Nova partida! Primeiro a " + (msg.meta || meta) + " abates vence!", true, 2400);
      somRenascer();
      break;
  }
}

function aplicarEstado(msg) {
  const faseAnterior = fase;
  jogadores = msg.jogadores || [];
  meta = msg.meta || meta;
  terminaEm = msg.terminaEm;
  reiniciaEm = msg.reiniciaEm;
  resultados = msg.resultados || [];
  sincronizarRemotos();
  const euInfo = jogadores.find((j) => j.id === meuId);
  if (euInfo) { eu.abates = euInfo.abates; eu.mortes = euInfo.mortes; }

  if (msg.fase === "jogando") {
    fase = "jogando";
    if (faseAnterior !== "jogando") {
      mostrar(null);
      mostrarDicas();
      pedirPaisagem();
    }
  } else if (msg.fase === "fim") {
    fase = "fim";
    mostrarPodio();
    mostrar("tela-fim");
    document.exitPointerLock?.();
  }
  atualizarVirar();
  atualizarHud();
  desenharPlacar();
}

function aplicarPosicoes(msg) {
  for (const p of msg.jogadores) {
    if (p.id === meuId) {
      eu.hp = p.hp; eu.abates = p.abates; eu.mortes = p.mortes;
      if (!eu.recarregando) eu.municao = p.municao;
      if (!p.vivo && eu.vivo && fase === "jogando") { /* morte vem no evento */ }
      eu.vivo = p.vivo;
      continue;
    }
    const r = remotos.get(p.id);
    if (r) {
      r.alvoX = p.x; r.alvoZ = p.z; r.alvoY = p.y;
      r.yaw = p.yaw; r.pitch = p.pitch;
      if (r.hp !== p.hp) { r.hp = p.hp; desenharRotulo(r); }
      r.vivo = p.vivo;
      r.abates = p.abates; r.mortes = p.mortes;
    }
  }
  atualizarHud();
}

function aoTiro(msg) {
  const de = msg.origem, para = msg.destino;
  if (msg.de !== meuId) {
    const dist = Math.hypot(de.x - eu.x, de.z - eu.z);
    somTiro(dist);
    tracante(de, para, 0xffd166);
    impacto(para, !!msg.acertou);
    tirosRecentes.set(msg.de, { x: de.x, z: de.z, em: Date.now() });
    const r = remotos.get(msg.de);
    if (r) r.flashAte = performance.now() + 60;
  } else {
    eu.municao = msg.municao;
    if (msg.acertou) {
      somAcerto(msg.cabeca);
      const hm = $("hitmarker");
      hm.classList.toggle("cabeca", !!msg.cabeca);
      hm.classList.add("ativo");
      setTimeout(() => hm.classList.remove("ativo"), 160);
    }
    atualizarHud();
  }
}

function aoMorte(msg) {
  killfeed(
    `${msg.cabeca ? "💥" : "🎯"} <strong>${escapar(msg.porNome)}</strong> derrubou <strong>${escapar(msg.nome)}</strong>`,
    msg.porId === meuId || msg.id === meuId);
  const r = remotos.get(msg.id);
  if (r) { r.vivo = false; r.hp = 0; desenharRotulo(r); }
  if (msg.id === meuId) {
    eu.vivo = false;
    eu.hp = 0;
    eu.renasceEm = msg.renasceEm;
    somMorte();
    banner(`💀 <strong>${escapar(msg.porNome)}</strong> te derrubou!<br><small>Renascendo…</small>`, false, 0);
  } else if (msg.porId === meuId) {
    eu.abates = msg.abates;
    somAbate();
    banner(msg.cabeca ? "💥 Headshot! Você derrubou " + escapar(msg.nome) + "!"
      : "🎯 Você derrubou " + escapar(msg.nome) + "!", true, 1800);
  }
  atualizarHud();
}

function mostrarPodio() {
  const meu = resultados.find((r) => r.id === meuId);
  const medalha = (p) => (p === 1 ? "🥇" : p === 2 ? "🥈" : p === 3 ? "🥉" : `${p}º`);
  $("fim-titulo").textContent = meu?.colocacao === 1
    ? "🏆 Você venceu o tiroteio!" : "🏁 Fim da partida";
  if (meu?.colocacao === 1) somVitoria();
  $("podio").innerHTML = resultados.map((r) => `
    <li class="${r.id === meuId ? "eu" : ""}">
      <span class="medalha">${medalha(r.colocacao)}</span>
      <span class="bolinha" style="background:${escapar(r.cor)}"></span>
      ${escapar(r.nome)}${r.id === meuId ? " (você)" : ""}
      <span class="tempo">${r.abates} abates · ${r.mortes} mortes</span>
    </li>`).join("");
  $("btn-denovo").textContent = voteiDenovo ? "✔️ Pronto! Esperando a turma…" : "🔁 Jogar de novo";
  if (meu && !pontuacaoEnviada) {
    pontuacaoEnviada = true;
    const durationSec = Math.min(360, Math.max(0, meu.duracaoSec || 0));
    if (durationSec >= 20) {
      const score = pontosTiro({
        kills: meu.abates, headshots: meu.headshots, deaths: meu.mortes,
        position: meu.colocacao, players: meu.jogadores,
      });
      $("fim-pontos").textContent = `${score.toLocaleString("pt-BR")} pontos`;
      JogosDaquiConta.enviarPontuacao({
        game: "tiro-no-predio", score,
        kills: meu.abates, headshots: meu.headshots, deaths: meu.mortes,
        position: meu.colocacao, players: meu.jogadores,
        shots: meu.tiros, hits: meu.acertos, durationSec,
      }, $("fim-ranking"));
    } else {
      $("fim-pontos").textContent = "";
      $("fim-ranking").textContent =
        "Você entrou no finzinho da partida — a próxima vale ranking. 💪";
    }
  }
}

$("btn-denovo").addEventListener("click", () => {
  voteiDenovo = true;
  $("btn-denovo").textContent = "✔️ Pronto! Esperando a turma…";
  enviarWs({ tipo: "jogar-de-novo" });
});
$("btn-abandonar").addEventListener("click", sairParaInicio);
$("btn-fim-inicio").addEventListener("click", sairParaInicio);
$("btn-virar-voltar").addEventListener("click", sairParaInicio);
$("btn-menu").addEventListener("click", () => { document.exitPointerLock?.(); mostrar("tela-menu"); });
$("btn-continuar").addEventListener("click", () => mostrar(null));
$("btn-placar").addEventListener("click", () => {
  desenharPlacar();
  $("placar").classList.toggle("oculto");
});

function sairParaInicio() {
  fase = "inicio";
  eu.vivo = false;
  document.exitPointerLock?.();
  encerrarDicas();
  esconderBanner();
  fecharWs();
  for (const r of remotos.values()) grupoPersonagens?.remove(r.grupo);
  remotos.clear();
  $("placar").classList.add("oculto");
  mostrar("tela-inicio");
  atualizarVirar();
  $("btn-jogar").disabled = false;
  $("btn-jogar").textContent = JogosDaquiConta.usuario ? "▶ Entrar na partida" : "▶ Jogar sem conta";
}

function desenharPlacar() {
  const lista = [...jogadores].sort((a, b) => b.abates - a.abates || a.mortes - b.mortes);
  $("placar-lista").innerHTML = lista.map((j, i) => `
    <li class="${j.id === meuId ? "eu" : ""}">
      <span>${i + 1}º</span>
      <span class="bolinha" style="background:${escapar(j.cor)}"></span>
      ${escapar(j.nome)}${j.id === meuId ? " (você)" : ""}${j.vivo ? "" : " 💀"}
      <span class="nums">${j.abates} abates · ${j.mortes} mortes</span>
    </li>`).join("");
  const lider = lista[0];
  $("lider").textContent = lider && lider.abates > 0
    ? `👑 ${lider.nome} · ${lider.abates}/${meta}` : "";
}

function atualizarHud() {
  $("vida-num").textContent = Math.max(0, Math.round(eu.hp));
  const nivel = $("vida-nivel");
  nivel.style.width = `${Math.max(0, Math.min(100, eu.hp))}%`;
  nivel.classList.toggle("baixa", eu.hp <= 34);
  $("hud-placar").textContent = `${eu.abates} · ${eu.mortes}`;
  $("hud-meta").textContent = `Meta: ${meta} abates`;
  $("municao-num").textContent = eu.municao;
  $("municao-num").style.color = eu.municao === 0 ? "#ff8787" : "";
  $("recarregando").classList.toggle("oculto", !eu.recarregando);
  $("hud-area").textContent =
    `📍 ${nomeArea(eu.x, eu.z, eu.y)}${eu.y > 2.2 ? " · 2º andar" : ""} · 👥 ${jogadores.length}`;
}

// ---------- Cena 3D (gráficos caprichados, qualidade adaptativa) ----------
const tem3D = typeof window.THREE !== "undefined";
if (!tem3D) {
  $("erro-3d").classList.remove("oculto");
  $("btn-jogar").disabled = true;
}
const ehToque = window.matchMedia("(pointer: coarse)").matches;
let qualidade = "automatica"; // automatica | alta | baixa
let renderer, cena, camera, grupoPersonagens, arma, flashArma, luzFlash;
let luzesCena = [];
let recuo = 0, balancoArma = 0;

function texturaCanvas(desenhar, w = 512, h = 512) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  desenhar(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const ruido = (g, w, h, cores, n, tam = 3) => {
  for (let i = 0; i < n; i++) {
    g.fillStyle = cores[i % cores.length];
    g.globalAlpha = 0.25 + Math.random() * 0.5;
    g.fillRect(Math.random() * w, Math.random() * h, tam, tam);
  }
  g.globalAlpha = 1;
};

function criarTexturas() {
  const tex = {};
  tex.parede = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#e8e2d4"); grad.addColorStop(1, "#cfc4ae");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#ddd3bd", "#f2ecdd", "#c4b696"], 900, 4);
    g.strokeStyle = "rgba(120,105,80,.35)"; g.lineWidth = 3;
    for (let x = 0; x <= w; x += 128) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    g.fillStyle = "#5a4a38"; g.fillRect(0, h - 42, w, 42);           // rodapé
    g.fillStyle = "#8a7a5f"; g.fillRect(0, h - 48, w, 6);
  });
  tex["parede-cor"] = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#2e6f6a"); grad.addColorStop(1, "#1f4f4b");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#357a74", "#265c57", "#3d8a82"], 700, 4);
    g.strokeStyle = "rgba(255,255,255,.14)"; g.lineWidth = 3;
    for (let x = 0; x <= w; x += 128) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    g.fillStyle = "#14322f"; g.fillRect(0, h - 42, w, 42);
  });
  tex.janela = texturaCanvas((g, w, h) => {
    // Fachada à noite: vidro escuro refletindo a cidade acesa.
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#0d1b3e"); grad.addColorStop(.6, "#16295c"); grad.addColorStop(1, "#0a1430");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {                                  // luzes da cidade
      g.fillStyle = ["#ffd166", "#fff3b0", "#a8dadc", "#ffb703"][i % 4];
      g.globalAlpha = 0.35 + Math.random() * 0.65;
      g.fillRect(Math.random() * w, h * 0.35 + Math.random() * h * 0.6, 3, 4);
    }
    g.globalAlpha = 1;
    g.fillStyle = "rgba(190,220,255,.16)";                           // reflexo diagonal
    g.beginPath(); g.moveTo(w * .1, h); g.lineTo(w * .45, 0); g.lineTo(w * .62, 0); g.lineTo(w * .27, h); g.fill();
    g.strokeStyle = "#2b3448"; g.lineWidth = 14; g.strokeRect(0, 0, w, h);
    g.lineWidth = 8;
    g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  });
  tex.piso = texturaCanvas((g, w, h) => {
    g.fillStyle = "#b8a88e"; g.fillRect(0, 0, w, h);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      g.fillStyle = (x + y) % 2 ? "#c2b096" : "#ad9c7e";
      g.fillRect(x * 128, y * 128, 128, 128);
      ruido(g, 128, 128, ["#9c8a6c", "#cfbfa4"], 60, 3);
    }
    g.strokeStyle = "rgba(90,75,55,.55)"; g.lineWidth = 4;
    for (let i = 0; i <= 4; i++) {
      g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * 128); g.lineTo(w, i * 128); g.stroke();
    }
  });
  tex.madeira = texturaCanvas((g, w, h) => {
    g.fillStyle = "#8a5a33"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = ["rgba(60,35,15,.5)", "rgba(170,115,65,.55)", "rgba(120,75,40,.5)"][i % 3];
      g.lineWidth = 1 + Math.random() * 3;
      const y = Math.random() * h;
      g.beginPath(); g.moveTo(0, y);
      g.bezierCurveTo(w * .3, y + 6, w * .7, y - 6, w, y + 3); g.stroke();
    }
    g.strokeStyle = "rgba(50,30,12,.7)"; g.lineWidth = 5;
    for (let y = 0; y <= h; y += 86) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  });
  tex.caixa = texturaCanvas((g, w, h) => {
    g.fillStyle = "#b07f45"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#9c6f3a", "#c08d52", "#a87a42"], 800, 4);
    g.fillStyle = "rgba(230,215,190,.85)"; g.fillRect(w / 2 - 34, 0, 68, h); // fita
    g.strokeStyle = "rgba(90,60,25,.6)"; g.lineWidth = 6; g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = "rgba(70,45,20,.75)";
    g.font = "900 54px system-ui"; g.textAlign = "center";
    g.fillText("FRÁGIL", w / 2, h * 0.78);
  });
  tex.metal = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, "#7d8794"); grad.addColorStop(.5, "#c3ccd6"); grad.addColorStop(1, "#79838f");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 240; i++) {
      g.strokeStyle = `rgba(255,255,255,${Math.random() * 0.16})`;
      const x = Math.random() * w;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }
    g.fillStyle = "rgba(40,48,60,.85)"; g.fillRect(w / 2 - 4, 0, 8, h); // fresta do elevador
  });
  tex.teto = texturaCanvas((g, w, h) => {
    g.fillStyle = "#d9d9de"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#c9c9d1", "#e6e6ec"], 1400, 2);
    g.strokeStyle = "rgba(120,120,135,.6)"; g.lineWidth = 4;
    for (let i = 0; i <= 2; i++) {
      g.beginPath(); g.moveTo(i * 256, 0); g.lineTo(i * 256, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * 256); g.lineTo(w, i * 256); g.stroke();
    }
  });
  tex.estante = texturaCanvas((g, w, h) => {
    g.fillStyle = "#4a3826"; g.fillRect(0, 0, w, h);
    const cores = ["#c0392b", "#2471a3", "#229954", "#b7950b", "#7d3c98", "#ca6f1e", "#ecf0f1"];
    for (let prateleira = 0; prateleira < 4; prateleira++) {
      const yBase = prateleira * 128 + 112;
      let x = 8;
      while (x < w - 24) {
        const larg = 16 + Math.random() * 22, alt = 66 + Math.random() * 38;
        g.fillStyle = cores[Math.floor(Math.random() * cores.length)];
        g.fillRect(x, yBase - alt, larg, alt);
        g.fillStyle = "rgba(255,255,255,.35)"; g.fillRect(x + 3, yBase - alt + 8, larg - 6, 7);
        x += larg + 3;
      }
      g.fillStyle = "#2e2114"; g.fillRect(0, yBase, w, 14);
    }
  });
  tex.carpete = texturaCanvas((g, w, h) => {
    g.fillStyle = "#5b2a4a"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#6b3557", "#4c223e", "#7a4066"], 2600, 3);
    g.strokeStyle = "rgba(255,209,102,.5)"; g.lineWidth = 6; g.strokeRect(18, 18, w - 36, h - 36);
  });
  return tex;
}

function materiais(tex) {
  const std = (map, extra = {}) => new THREE.MeshStandardMaterial({
    map, bumpMap: map, bumpScale: 0.6, roughness: 0.92, metalness: 0.02, ...extra,
  });
  return {
    parede: std(tex.parede),
    "parede-cor": std(tex["parede-cor"]),
    janela: new THREE.MeshStandardMaterial({
      map: tex.janela, emissive: 0xffffff, emissiveMap: tex.janela,
      emissiveIntensity: 0.55, roughness: 0.25, metalness: 0.35,
    }),
    vidro: new THREE.MeshPhysicalMaterial({
      color: 0x9fd4e8, transparent: true, opacity: 0.32, roughness: 0.08,
      metalness: 0.1, side: THREE.DoubleSide,
    }),
    grade: new THREE.MeshPhysicalMaterial({
      color: 0xbfe6f2, transparent: true, opacity: 0.38, roughness: 0.06,
      metalness: 0.15, side: THREE.DoubleSide,
    }),
    elevador: std(tex.metal, { roughness: 0.35, metalness: 0.75, bumpScale: 0.15 }),
    pilar: std(tex.parede, { color: 0xd8cdb6 }),
    laje: std(tex.teto),
    piso: std(tex.piso, { roughness: 0.55, metalness: 0.05 }),
    teto: std(tex.teto),
    degrau: std(tex.carpete, { roughness: 1 }),
    mesa: std(tex.madeira, { roughness: 0.6 }),
    balcao: std(tex.madeira, { color: 0xe8d8c0, roughness: 0.5 }),
    caixa: std(tex.caixa, { roughness: 1 }),
    sofa: std(tex.carpete, { color: 0x7fb2d9, roughness: 1 }),
    vaso: std(tex.parede, { color: 0x9a6a4a, roughness: 1 }),
    estante: std(tex.estante, { roughness: 0.85 }),
    geladeira: std(tex.metal, { color: 0xeef2f5, roughness: 0.3, metalness: 0.4 }),
  };
}

// Funde todas as caixas de um tipo numa geometria só (poucos draw calls,
// UV escalado pelo tamanho da face pra textura não esticar).
function geometriaFundida(caixas, escalaUV = 3.4, faces = null) {
  const pos = [], nor = [], uv = [];
  const dimsFace = [[2, 1], [2, 1], [0, 2], [0, 2], [0, 1], [0, 1]]; // eixos de cada face
  for (const c of caixas) {
    const w = c.w, h = c.y1 - c.y0, d = c.d;
    const geo = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    geo.translate(c.x, (c.y0 + c.y1) / 2, c.z);
    const p = geo.attributes.position, n = geo.attributes.normal, u = geo.attributes.uv;
    const tamanhos = [w, h, d];
    for (let f = 0; f < 6; f++) {
      if (faces && !faces.includes(f)) continue;
      const [eu, ev] = dimsFace[f];
      for (let i = f * 6; i < f * 6 + 6; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i));
        nor.push(n.getX(i), n.getY(i), n.getZ(i));
        uv.push(u.getX(i) * tamanhos[eu] / escalaUV, u.getY(i) * tamanhos[ev] / escalaUV);
      }
    }
    geo.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return geo;
}

function construirPredio(tex) {
  const mats = materiais(tex);
  const grupo = new THREE.Group();
  const porTipo = new Map();
  for (const c of CAIXAS) {
    if (!porTipo.has(c.tipo)) porTipo.set(c.tipo, []);
    porTipo.get(c.tipo).push(c);
  }
  for (const [tipo, caixas] of porTipo) {
    if (tipo === "laje") {
      // Topo da laje = piso de madeira do 2º andar; resto = teto do térreo.
      const topo = new THREE.Mesh(geometriaFundida(caixas, 3.4, [2]),
        new THREE.MeshStandardMaterial({ map: tex.madeira, bumpMap: tex.madeira, bumpScale: 0.4, roughness: 0.6 }));
      topo.receiveShadow = true;
      const resto = new THREE.Mesh(geometriaFundida(caixas, 3.4, [0, 1, 3, 4, 5]), mats.laje);
      resto.receiveShadow = true;
      grupo.add(topo, resto);
      continue;
    }
    const mesh = new THREE.Mesh(geometriaFundida(caixas), mats[tipo] || mats.parede);
    mesh.castShadow = tipo !== "teto" && tipo !== "vidro" && tipo !== "grade";
    mesh.receiveShadow = true;
    grupo.add(mesh);
  }

  // Chão do térreo + tapetes
  const chao = new THREE.Mesh(new THREE.PlaneGeometry(36.4, 24.4), mats.piso);
  chao.material.map = tex.piso.clone();
  chao.material.map.repeat.set(9, 6);
  chao.material.map.needsUpdate = true;
  chao.rotation.x = -Math.PI / 2;
  chao.position.y = 0.01;
  chao.receiveShadow = true;
  grupo.add(chao);
  const tapete = (x, z, w, d, y, cor) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({ map: tex.carpete, color: cor, roughness: 1 }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y + 0.02, z);
    m.receiveShadow = true;
    grupo.add(m);
  };
  tapete(0, 6.4, 9, 7.5, 0, 0xffffff);          // lobby
  tapete(-1, -8.6, 8, 5.4, 0, 0x9fd4e8);        // reunião
  tapete(-1, -7.4, 8, 5.4, ANDAR_Y, 0x9fd4e8);  // reunião superior
  tapete(12, 9.3, 7, 5, 0, 0xffd9a0);           // sala de espera

  construirDecoracao(grupo, tex);
  cena.add(grupo);
}

// Decoração sem colisão: monitores, cadeiras, plantas, quadros, placas,
// luminárias, portas do elevador, relógio — o capricho visual do prédio.
function construirDecoracao(grupo, tex) {
  const matEscuro = new THREE.MeshStandardMaterial({ color: 0x23232e, roughness: 0.6, metalness: 0.3 });
  const matTela = new THREE.MeshStandardMaterial({
    color: 0x0b1e33, emissive: 0x2f7fd0, emissiveIntensity: 0.85, roughness: 0.3,
  });
  const matFolha = new THREE.MeshStandardMaterial({ color: 0x2e7d4f, roughness: 1 });
  const matFolha2 = new THREE.MeshStandardMaterial({ color: 0x43a35f, roughness: 1 });

  // Monitores + cadeiras nas mesas
  const mesas = CAIXAS.filter((c) => c.tipo === "mesa");
  const geoMonitor = new THREE.BoxGeometry(0.62, 0.4, 0.05);
  const geoTela = new THREE.PlaneGeometry(0.56, 0.34);
  const geoCadeira = new THREE.BoxGeometry(0.52, 0.09, 0.5);
  const geoEncosto = new THREE.BoxGeometry(0.52, 0.62, 0.08);
  mesas.forEach((m, i) => {
    if (m.w > 3) return; // mesa de reunião ganha só enfeite central
    for (const lado of [-0.55, 0.55]) {
      const monitor = new THREE.Mesh(geoMonitor, matEscuro);
      monitor.position.set(m.x + lado, m.y1 + 0.28, m.z);
      monitor.rotation.y = (i % 2 ? 0 : Math.PI) + (lado > 0 ? 0.14 : -0.14);
      const tela = new THREE.Mesh(geoTela, matTela);
      tela.position.set(0, 0, 0.03);
      monitor.add(tela);
      grupo.add(monitor);
      const cadeira = new THREE.Group();
      const assento = new THREE.Mesh(geoCadeira, matEscuro);
      assento.position.y = 0.48;
      const encosto = new THREE.Mesh(geoEncosto, matEscuro);
      encosto.position.set(0, 0.82, i % 2 ? 0.24 : -0.24);
      cadeira.add(assento, encosto);
      cadeira.position.set(m.x + lado, m.y0, m.z + (i % 2 ? 0.95 : -0.95));
      cadeira.castShadow = true;
      grupo.add(cadeira);
    }
  });

  // Plantas nos vasos
  for (const v of CAIXAS.filter((c) => c.tipo === "vaso")) {
    const planta = new THREE.Group();
    const tronco = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.7, 6),
      new THREE.MeshStandardMaterial({ color: 0x5b3a1a, roughness: 1 }));
    tronco.position.y = 0.35;
    planta.add(tronco);
    for (let i = 0; i < 5; i++) {
      const bola = new THREE.Mesh(new THREE.SphereGeometry(0.34 - i * 0.03, 10, 8),
        i % 2 ? matFolha : matFolha2);
      const ang = i * 1.7;
      bola.position.set(Math.cos(ang) * 0.22, 0.85 + i * 0.16, Math.sin(ang) * 0.22);
      bola.castShadow = true;
      planta.add(bola);
    }
    planta.position.set(v.x, v.y1, v.z);
    grupo.add(planta);
  }

  // Portas do elevador + indicador + placa da recepção
  const matPorta = new THREE.MeshStandardMaterial({
    map: tex.metal, roughness: 0.28, metalness: 0.85,
  });
  for (const base of [0, ANDAR_Y]) {
    for (const x of [-1.6, 1.6]) {
      const porta = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.5, 0.1), matPorta);
      porta.position.set(x, base + 1.25, base === 0 ? 0.56 : 0.06);
      grupo.add(porta);
      const luz = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.06),
        new THREE.MeshStandardMaterial({ color: 0x201a08, emissive: 0xffb02e, emissiveIntensity: 1.6 }));
      luz.position.set(x, base + 2.72, base === 0 ? 0.56 : 0.06);
      grupo.add(luz);
    }
  }
  const placa = (texto, fundo, corTexto, w = 512, h = 128) => texturaCanvas((g) => {
    g.fillStyle = fundo; g.fillRect(0, 0, w, h);
    g.fillStyle = corTexto;
    g.font = `900 ${Math.floor(h * 0.44)}px system-ui`;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(texto, w / 2, h / 2 + 2);
  }, w, h);
  const logo = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.15),
    new THREE.MeshStandardMaterial({
      map: placa("🏢 PRÉDIO CENTRAL", "#17102b", "#ffb02e"),
      emissive: 0xffffff, emissiveMap: placa("🏢 PRÉDIO CENTRAL", "#17102b", "#ffb02e"),
      emissiveIntensity: 0.35,
    }));
  logo.position.set(0, 2.9, 0.58);
  grupo.add(logo);
  for (const [texto, x, y, z, ry] of [
    ["SAÍDA →", -8.4, 2.7, -4.8, 0], ["← SAÍDA", 8.4, 2.7, -4.8, 0],
    ["ARQUIVO", -10.3, 2.7, 0, Math.PI / 2], ["COPA ☕", 10.3, 2.7, 0, -Math.PI / 2],
    ["REUNIÃO", -1, ANDAR_Y + 2.7, -1.8, 0],
  ]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.48),
      new THREE.MeshStandardMaterial({
        map: placa(texto, "#123d24", "#7be495"),
        emissive: 0xffffff, emissiveMap: placa(texto, "#123d24", "#7be495"),
        emissiveIntensity: 0.5,
      }));
    p.position.set(x, y, z);
    p.rotation.y = ry;
    grupo.add(p);
  }
  // Quadros/posters nas paredes
  const posters = [
    ["TIRO NO\nPRÉDIO 🎯", "#7b2d8b", "#ffffff", -17.75, 1.9, 8, Math.PI / 2],
    ["SEGURANÇA\nEM 1º LUGAR", "#1d4e89", "#ffffff", 17.75, 1.9, 8, -Math.PI / 2],
    ["☕ COPA\n2º ANDAR →", "#8a5a2b", "#fff3d6", -17.75, ANDAR_Y + 1.9, 6, Math.PI / 2],
    ["🏆 META:\n15 ABATES", "#8b1e2d", "#ffe3e3", 17.75, ANDAR_Y + 1.9, 6, -Math.PI / 2],
  ];
  for (const [texto, fundo, cor, x, y, z, ry] of posters) {
    const texPoster = texturaCanvas((g, w, h) => {
      g.fillStyle = fundo; g.fillRect(0, 0, w, h);
      g.strokeStyle = "rgba(255,255,255,.65)"; g.lineWidth = 10; g.strokeRect(10, 10, w - 20, h - 20);
      g.fillStyle = cor; g.font = "900 62px system-ui";
      g.textAlign = "center"; g.textBaseline = "middle";
      texto.split("\n").forEach((linha, i) => g.fillText(linha, w / 2, h / 2 + (i - 0.5) * 78));
    }, 384, 512);
    const quadro = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 1.8),
      new THREE.MeshStandardMaterial({ map: texPoster, roughness: 0.7 }));
    quadro.position.set(x, y, z);
    quadro.rotation.y = ry;
    grupo.add(quadro);
  }
  // Relógio na parede do lobby
  const relogio = new THREE.Group();
  const aro = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.07, 24), matEscuro);
  aro.rotation.x = Math.PI / 2;
  const mostrador = new THREE.Mesh(new THREE.CircleGeometry(0.37, 24),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
  mostrador.position.z = 0.045;
  relogio.add(aro, mostrador);
  for (const [ang, comp] of [[0.8, 0.24], [2.6, 0.32]]) {
    const ponteiro = new THREE.Mesh(new THREE.BoxGeometry(0.035, comp, 0.02), matEscuro);
    ponteiro.position.set(Math.sin(ang) * comp / 2, Math.cos(ang) * comp / 2, 0.06);
    ponteiro.rotation.z = -ang;
    relogio.add(ponteiro);
  }
  relogio.position.set(0, 4.6, 11.95);
  relogio.rotation.y = Math.PI;
  grupo.add(relogio);

  // Luminárias de teto (painéis emissivos) nos dois andares
  const matLuminaria = new THREE.MeshStandardMaterial({
    color: 0xfff6e0, emissive: 0xffe9bb, emissiveIntensity: 1.9, roughness: 0.4,
  });
  const geoLuminaria = new THREE.BoxGeometry(1.7, 0.07, 0.55);
  const posicoesLuz = [];
  for (const base of [0, ANDAR_Y]) {
    for (const x of [-13.5, -8, 8, 13.5])
      for (const z of [-8.5, 0.5, 8]) posicoesLuz.push([x, base + ANDAR_Y - 0.42, z]);
    for (const x of [-1]) for (const z of [-8.5]) posicoesLuz.push([x, base + ANDAR_Y - 0.42, z]);
  }
  posicoesLuz.push([0, ANDAR_Y - 0.42, 4.5]); // sob a ponte do lobby
  const luminarias = new THREE.InstancedMesh(geoLuminaria, matLuminaria, posicoesLuz.length);
  const m4 = new THREE.Matrix4();
  posicoesLuz.forEach(([x, y, z], i) => {
    m4.makeTranslation(x, y, z);
    luminarias.setMatrixAt(i, m4);
  });
  grupo.add(luminarias);

  // Pendentes do lobby (esferas brilhantes penduradas no vão)
  const matPendente = new THREE.MeshStandardMaterial({
    color: 0xffe9bb, emissive: 0xffc46b, emissiveIntensity: 2.4, roughness: 0.3,
  });
  for (const [x, z, altura] of [[0, 6.4, 4.9], [-2.4, 4.6, 5.4], [2.4, 4.6, 5.4], [0, 8.4, 5.6]]) {
    const esfera = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 14), matPendente);
    esfera.position.set(x, altura, z);
    const cabo = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 6.8 - altura, 5), matEscuro);
    cabo.position.set(x, (6.8 + altura) / 2, z);
    grupo.add(esfera, cabo);
  }
}

function iniciarCena() {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.14;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  $("tela3d").appendChild(renderer.domElement);

  cena = new THREE.Scene();
  cena.background = new THREE.Color(0x0a1026);
  cena.fog = new THREE.Fog(0x141033, 34, 95);
  camera = new THREE.PerspectiveCamera(74, 16 / 9, 0.06, 220);
  cena.add(camera);

  cena.add(new THREE.HemisphereLight(0xdfe8ff, 0x4a3a28, 0.75));
  cena.add(new THREE.AmbientLight(0xffe9d0, 0.32));
  // Lua/luz da cidade entrando pelas janelas do sul, com sombra suave.
  const lua = new THREE.DirectionalLight(0xbfd4ff, 1.5);
  lua.position.set(26, 34, 42);
  lua.castShadow = true;
  lua.shadow.camera.left = -30; lua.shadow.camera.right = 30;
  lua.shadow.camera.top = 30; lua.shadow.camera.bottom = -30;
  lua.shadow.camera.far = 130;
  lua.shadow.mapSize.set(2048, 2048);
  lua.shadow.bias = -0.0004;
  cena.add(lua);
  // Luzes quentes do interior (sem sombra, pra caber no celular).
  const pontos = [
    [0, 4.6, 6.4, 0xffc46b, 60, 26], [-9, 2.9, -4, 0xffe9bb, 26, 17],
    [9, 2.9, -4, 0xffe9bb, 26, 17], [-1, 2.9, -8.6, 0xd8ecff, 22, 15],
    [0, ANDAR_Y + 2.9, 0.6, 0xffe9bb, 30, 19], [-13, ANDAR_Y + 2.9, 6, 0xffd9a0, 24, 16],
    [13, ANDAR_Y + 2.9, 6, 0xffd9a0, 24, 16], [0, ANDAR_Y + 2.9, 10.8, 0xffc46b, 20, 14],
  ];
  for (const [x, y, z, cor, intensidade, alcance] of pontos) {
    const luz = new THREE.PointLight(cor, intensidade, alcance, 1.7);
    luz.position.set(x, y, z);
    cena.add(luz);
    luzesCena.push(luz);
  }

  construirPredio(criarTexturas());
  grupoPersonagens = new THREE.Group();
  cena.add(grupoPersonagens);
  criarArma();
  iniciarEfeitos();
  redimensionar();
}

function redimensionar() {
  if (!renderer) return;
  const palco = $("palco");
  const w = palco.clientWidth || 960, h = palco.clientHeight || 540;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", redimensionar);

// ---------- Arma em primeira pessoa (sem mão — só a arma) ----------
function criarArma() {
  arma = new THREE.Group();
  const matMetal = new THREE.MeshStandardMaterial({ color: 0x2a2d34, roughness: 0.38, metalness: 0.8 });
  const matDetalhe = new THREE.MeshStandardMaterial({ color: 0xe5484d, roughness: 0.45, metalness: 0.4 });
  const corpo = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.13, 0.52), matMetal);
  const cano = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.34, 12), matMetal);
  cano.rotation.x = Math.PI / 2;
  cano.position.set(0, 0.035, -0.42);
  const guardaMao = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.09, 0.24), matDetalhe);
  guardaMao.position.set(0, 0.01, -0.3);
  const carregador = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.19, 0.09), matMetal);
  carregador.position.set(0, -0.14, -0.06);
  carregador.rotation.x = 0.18;
  const coronha = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.11, 0.2), matMetal);
  coronha.position.set(0, -0.01, 0.34);
  const miraTraseira = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.07, 0.03), matMetal);
  miraTraseira.position.set(0, 0.1, 0.12);
  const miraDianteira = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.06, 0.02), matDetalhe);
  miraDianteira.position.set(0, 0.09, -0.52);
  const pontoVermelho = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  pontoVermelho.position.set(0, 0.125, -0.52);
  arma.add(corpo, cano, guardaMao, carregador, coronha, miraTraseira, miraDianteira, pontoVermelho);

  // Clarão do disparo na ponta do cano.
  const texFlash = texturaCanvas((g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    grad.addColorStop(0, "rgba(255,250,220,1)");
    grad.addColorStop(0.35, "rgba(255,190,80,.95)");
    grad.addColorStop(1, "rgba(255,120,30,0)");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }, 128, 128);
  flashArma = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texFlash, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  flashArma.scale.set(0.42, 0.42, 1);
  flashArma.position.set(0, 0.035, -0.62);
  flashArma.visible = false;
  arma.add(flashArma);
  luzFlash = new THREE.PointLight(0xffb35c, 0, 9, 1.8);
  luzFlash.position.set(0, 0.1, -0.7);
  arma.add(luzFlash);

  arma.position.set(0.27, -0.25, -0.52);
  arma.rotation.y = 0.03;
  camera.add(arma);
}

// ---------- Personagens dos outros jogadores ----------
function criarPersonagem(cor, nome) {
  const grupo = new THREE.Group();
  const matCor = new THREE.MeshStandardMaterial({ color: cor, roughness: 0.6 });
  const matPele = new THREE.MeshStandardMaterial({ color: 0xffd9b3, roughness: 0.8 });
  const matEscuro = new THREE.MeshStandardMaterial({ color: 0x23232e, roughness: 0.85 });
  const matMetal = new THREE.MeshStandardMaterial({ color: 0x2a2d34, roughness: 0.4, metalness: 0.7 });

  const corpo = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.55, 4, 14), matCor);
  corpo.position.y = 1.02;
  corpo.castShadow = true;
  const colete = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.62, 0.42), matEscuro);
  colete.position.y = 1.12;
  colete.castShadow = true;
  const cabeca = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 14), matPele);
  cabeca.position.y = 1.78;
  cabeca.castShadow = true;
  const capacete = new THREE.Mesh(
    new THREE.SphereGeometry(0.335, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), matCor);
  capacete.position.y = 1.84;
  const aba = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.05, 18), matCor);
  aba.position.set(0, 1.9, 0.3);
  grupo.add(corpo, colete, cabeca, capacete, aba);

  const membros = {};
  for (const [nomeMembro, x, y, mat] of [
    ["bracoE", -0.46, 1.34, matCor], ["bracoD", 0.46, 1.34, matCor],
    ["pernaE", -0.18, 0.62, matEscuro], ["pernaD", 0.18, 0.62, matEscuro],
  ]) {
    const pivo = new THREE.Group();
    pivo.position.set(x, y, 0);
    const membro = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.42, 4, 10), mat);
    membro.position.y = -0.3;
    membro.castShadow = true;
    pivo.add(membro);
    grupo.add(pivo);
    membros[nomeMembro] = pivo;
  }
  // Braços segurando a arma apontada pra frente (personagem dos outros).
  membros.bracoE.rotation.x = -1.25;
  membros.bracoD.rotation.x = -1.35;
  const armaRemota = new THREE.Group();
  const corpoArma = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.12, 0.62), matMetal);
  const canoArma = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 10), matMetal);
  canoArma.rotation.x = Math.PI / 2;
  canoArma.position.set(0, 0.03, 0.44);
  armaRemota.add(corpoArma, canoArma);
  armaRemota.position.set(0.16, 1.42, 0.42);
  grupo.add(armaRemota);

  // Escudo de nascimento (bolha translúcida)
  const escudo = new THREE.Mesh(new THREE.SphereGeometry(0.85, 20, 14),
    new THREE.MeshPhysicalMaterial({
      color: 0x7df3ff, transparent: true, opacity: 0.22, roughness: 0.1,
      side: THREE.DoubleSide, depthWrite: false,
    }));
  escudo.position.y = 1.05;
  escudo.visible = false;
  grupo.add(escudo);

  // Nome + barra de vida flutuantes
  const canvas = document.createElement("canvas");
  canvas.width = 256; canvas.height = 84;
  const texNome = new THREE.CanvasTexture(canvas);
  texNome.colorSpace = THREE.SRGBColorSpace;
  const rotulo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texNome, transparent: true, depthWrite: false,
  }));
  rotulo.scale.set(2.15, 0.7, 1);
  rotulo.position.y = 2.55;
  grupo.add(rotulo);

  grupo.userData = { membros, faseAndar: Math.random() * 6, canvas, texNome, escudo, armaRemota };
  return grupo;
}

function desenharRotulo(r) {
  const { canvas, texNome } = r.grupo.userData;
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, 256, 84);
  g.font = "800 31px system-ui, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.lineWidth = 7; g.strokeStyle = "rgba(10,5,30,.88)";
  const nome = r.nome.length > 16 ? r.nome.slice(0, 15) + "…" : r.nome;
  g.strokeText(nome, 128, 24);
  g.fillStyle = r.robo ? "#cfd8e3" : "#ffffff";
  g.fillText(nome, 128, 24);
  // Barra de vida
  g.fillStyle = "rgba(10,5,30,.75)";
  g.fillRect(48, 52, 160, 17);
  const fracao = Math.max(0, Math.min(1, r.hp / 100));
  g.fillStyle = fracao > 0.34 ? "#52b788" : "#e5484d";
  g.fillRect(51, 55, 154 * fracao, 11);
  texNome.needsUpdate = true;
}

function animarPersonagem(r, velocidade, dt) {
  const u = r.grupo.userData;
  u.faseAndar += dt * (4 + velocidade * 2.2);
  const balanco = Math.min(1, velocidade / 3) * 0.8;
  const s = Math.sin(u.faseAndar) * balanco;
  u.membros.pernaE.rotation.x = -s;
  u.membros.pernaD.rotation.x = s;
  // Braços ficam na arma, só balançam de leve com o passo.
  u.membros.bracoE.rotation.x = -1.25 + s * 0.14;
  u.membros.bracoD.rotation.x = -1.35 - s * 0.14;
  r.grupo.children[0].position.y = 1.02 + Math.abs(Math.cos(u.faseAndar)) * 0.06 * balanco;
}

function sincronizarRemotos() {
  if (!grupoPersonagens) return;
  const ids = new Set(jogadores.map((j) => j.id));
  for (const [id, r] of remotos)
    if (!ids.has(id)) { grupoPersonagens.remove(r.grupo); remotos.delete(id); }
  for (const j of jogadores) {
    if (j.id === meuId) continue;
    if (!remotos.has(j.id)) {
      const grupo = criarPersonagem(j.cor, j.nome);
      grupo.position.set(0, 0, 10.6);
      grupoPersonagens.add(grupo);
      const r = {
        grupo, nome: j.nome, cor: j.cor, robo: j.robo,
        x: 0, z: 10.6, y: 0, alvoX: 0, alvoZ: 10.6, alvoY: 0,
        yaw: Math.PI, yawVisual: Math.PI, pitch: 0,
        hp: j.hp, vivo: j.vivo, abates: j.abates, mortes: j.mortes,
        protegidoAte: 0, flashAte: 0, queda: 0,
      };
      remotos.set(j.id, r);
      desenharRotulo(r);
    } else {
      const r = remotos.get(j.id);
      r.nome = j.nome;
      if (r.hp !== j.hp) { r.hp = j.hp; desenharRotulo(r); }
    }
  }
}

// ---------- Efeitos: rastros e impactos ----------
const rastros = [];
const particulas = { pontos: null, dados: [] };
function iniciarEfeitos() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(600 * 3), 3));
  particulas.pontos = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xffd166, size: 0.055, transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  particulas.pontos.frustumCulled = false;
  cena.add(particulas.pontos);
}
function tracante(de, para, cor = 0xffe9a0) {
  const dir = new THREE.Vector3(para.x - de.x, para.y - de.y, para.z - de.z);
  const comp = dir.length();
  if (comp < 0.1) return;
  const geo = new THREE.CylinderGeometry(0.012, 0.012, comp, 5, 1, true);
  const mat = new THREE.MeshBasicMaterial({
    color: cor, transparent: true, opacity: 0.85,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const cilindro = new THREE.Mesh(geo, mat);
  cilindro.position.set((de.x + para.x) / 2, (de.y + para.y) / 2, (de.z + para.z) / 2);
  cilindro.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  cena.add(cilindro);
  rastros.push({ mesh: cilindro, ate: performance.now() + 75 });
}
function impacto(ponto, emJogador) {
  const n = qualidadeBaixa() ? 5 : 11;
  for (let i = 0; i < n; i++) {
    particulas.dados.push({
      x: ponto.x, y: ponto.y, z: ponto.z,
      vx: (Math.random() - 0.5) * 2.6, vy: Math.random() * 2.2,
      vz: (Math.random() - 0.5) * 2.6,
      vida: 0.32 + Math.random() * 0.25,
      cor: emJogador ? 0xff6b5e : 0xffd166,
    });
  }
  if (particulas.dados.length > 560)
    particulas.dados.splice(0, particulas.dados.length - 560);
}
function atualizarEfeitos(dt, agora) {
  for (let i = rastros.length - 1; i >= 0; i--) {
    if (agora > rastros[i].ate) {
      cena.remove(rastros[i].mesh);
      rastros[i].mesh.geometry.dispose();
      rastros[i].mesh.material.dispose();
      rastros.splice(i, 1);
    } else {
      rastros[i].mesh.material.opacity = Math.max(0, (rastros[i].ate - agora) / 75) * 0.85;
    }
  }
  const pos = particulas.pontos.geometry.attributes.position;
  particulas.dados = particulas.dados.filter((p) => (p.vida -= dt) > 0);
  particulas.dados.forEach((p, i) => {
    p.vy -= 6.5 * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    pos.setXYZ(i, p.x, p.y, p.z);
  });
  particulas.pontos.geometry.setDrawRange(0, particulas.dados.length);
  pos.needsUpdate = true;
}

// ---------- Controles ----------
const teclas = new Set();
window.addEventListener("keydown", (e) => {
  const tecla = e.key.toLowerCase();
  teclas.add(tecla);
  if (tecla === "tab") {
    e.preventDefault();
    desenharPlacar();
    $("placar").classList.remove("oculto");
  }
  if (tecla === "p" && fase === "jogando")
    mostrar($("tela-menu").classList.contains("oculto") ? "tela-menu" : null);
  if (tecla === "r") tentarRecarregar();
  if (tecla === " ") { e.preventDefault(); tentarPular(); }
});
window.addEventListener("keyup", (e) => {
  teclas.delete(e.key.toLowerCase());
  if (e.key.toLowerCase() === "tab") $("placar").classList.add("oculto");
});

let joyX = 0, joyY = 0;
{
  // Joystick flutuante na metade esquerda: nasce onde o polegar toca.
  // Empurrar pra cima = frente, pra baixo = ré, pros lados = strafe —
  // tudo relativo ao olhar, sem precisar virar a câmera.
  const joy = $("joystick"), bola = $("joystick-bola"), zona = $("zona-joystick");
  const RAIO_JOY = 54;
  let joyId = null, origemX = 0, origemY = 0;
  const moverJoy = (e) => {
    let dx = (e.clientX - origemX) / RAIO_JOY;
    let dy = (e.clientY - origemY) / RAIO_JOY;
    const mag = Math.hypot(dx, dy);
    if (mag > 1) { dx /= mag; dy /= mag; }
    joyX = dx; joyY = dy;
    if (mag > 0.35) usarDica("joystick");
    bola.style.transform = `translate(${dx * 39}px, ${dy * 39}px)`;
  };
  zona.addEventListener("pointerdown", (e) => {
    if (joyId !== null) return;
    e.preventDefault();
    joyId = e.pointerId;
    origemX = e.clientX; origemY = e.clientY;
    const r = $("controles").getBoundingClientRect();
    joy.style.position = "absolute";
    joy.style.left = `${e.clientX - r.left}px`;
    joy.style.top = `${e.clientY - r.top}px`;
    joy.classList.add("flutuando");
    try { zona.setPointerCapture(joyId); } catch { /* move ainda funciona */ }
    moverJoy(e);
  });
  zona.addEventListener("pointermove", (e) => {
    if (e.pointerId === joyId) { e.preventDefault(); moverJoy(e); }
  });
  const soltarJoy = (e) => {
    if (e.pointerId !== joyId) return;
    joyId = null; joyX = 0; joyY = 0;
    bola.style.transform = "";
    joy.style.position = ""; joy.style.left = ""; joy.style.top = "";
    joy.classList.remove("flutuando");
  };
  zona.addEventListener("pointerup", soltarJoy);
  zona.addEventListener("pointercancel", soltarJoy);
}

// Botões de ação (toque): atirar segurado, recarregar, pular.
let segurandoAtirar = false;
{
  const btnAtirar = $("btn-atirar");
  const comecar = (e) => {
    e.preventDefault();
    segurandoAtirar = true;
    btnAtirar.classList.add("pressionado");
    ctxAudio();
  };
  const parar = (e) => {
    e.preventDefault();
    segurandoAtirar = false;
    btnAtirar.classList.remove("pressionado");
  };
  btnAtirar.addEventListener("pointerdown", comecar);
  btnAtirar.addEventListener("pointerup", parar);
  btnAtirar.addEventListener("pointercancel", parar);
  btnAtirar.addEventListener("pointerleave", parar);
  $("btn-recarregar").addEventListener("pointerdown", (e) => { e.preventDefault(); tentarRecarregar(); });
  $("btn-pular").addEventListener("pointerdown", (e) => { e.preventDefault(); tentarPular(); });
}

// Arrastar na metade direita = olhar/mirar. No PC, clique trava o mouse
// e atira; arrastar também olha se o pointer lock não pegar.
let arrastandoOlhar = null;
const PITCH_MAX = 1.25;
{
  let ultimoX = 0, ultimoY = 0, ultimoT = 0;
  const tela = $("tela3d");
  const aplicarOlhar = (dx, dy, agora) => {
    const yawAntes = eu.yaw, pitchAntes = eu.pitch;
    eu.yaw -= dx * 0.0042;
    eu.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, eu.pitch - dy * 0.0036));
    const dt = Math.max(1, agora - ultimoT) / 1000;
    inerciaYaw = (eu.yaw - yawAntes) / dt;
    inerciaPitch = (eu.pitch - pitchAntes) / dt;
    ultimoT = agora;
    if (Math.abs(dx) + Math.abs(dy) > 6) usarDica("olhar");
  };
  tela.addEventListener("pointerdown", (e) => {
    if (fase !== "jogando") return;
    if (e.pointerType !== "mouse") {
      const r = $("palco").getBoundingClientRect();
      if (e.clientX < r.left + r.width / 2) return;
    } else {
      if (!ehToque && renderer?.domElement.requestPointerLock &&
          document.pointerLockElement !== renderer.domElement) {
        try {
          const promessa = renderer.domElement.requestPointerLock();
          promessa?.catch?.(() => { /* arrastar continua valendo */ });
        } catch { /* arrastar continua valendo */ }
      }
      if (e.button === 0) { segurandoAtirar = true; ctxAudio(); }
    }
    arrastandoOlhar = e.pointerId;
    ultimoX = e.clientX; ultimoY = e.clientY;
    ultimoT = performance.now(); inerciaYaw = 0; inerciaPitch = 0;
  });
  tela.addEventListener("pointermove", (e) => {
    if (e.pointerId !== arrastandoOlhar) return;
    if (document.pointerLockElement === renderer?.domElement) return;
    aplicarOlhar(e.clientX - ultimoX, e.clientY - ultimoY, performance.now());
    ultimoX = e.clientX; ultimoY = e.clientY;
  });
  for (const ev of ["pointerup", "pointercancel"])
    tela.addEventListener(ev, (e) => {
      if (e.pointerType === "mouse") segurandoAtirar = false;
      if (e.pointerId !== arrastandoOlhar) return;
      arrastandoOlhar = null;
      if (Math.abs(inerciaYaw) < 0.4) inerciaYaw = 0;
      if (Math.abs(inerciaPitch) < 0.4) inerciaPitch = 0;
    });
  document.addEventListener("mousemove", (e) => {
    if (!renderer || document.pointerLockElement !== renderer.domElement) return;
    if (fase !== "jogando") return;
    aplicarOlhar(e.movementX, e.movementY, performance.now());
    inerciaYaw = 0; inerciaPitch = 0;
  });
  document.addEventListener("mousedown", (e) => {
    if (fase === "jogando" && e.button === 0 &&
        document.pointerLockElement === renderer?.domElement)
      segurandoAtirar = true;
  });
  document.addEventListener("mouseup", () => { segurandoAtirar = false; });
}

function entradaMovimento() {
  let frente = 0, lado = 0;
  if (teclas.has("w") || teclas.has("arrowup")) frente += 1;
  if (teclas.has("s") || teclas.has("arrowdown")) frente -= 1;
  if (teclas.has("a") || teclas.has("arrowleft")) lado -= 1;
  if (teclas.has("d") || teclas.has("arrowright")) lado += 1;
  frente += -joyY;
  lado += joyX;
  const magJoy = Math.hypot(joyX, joyY);
  const mag = Math.max(frente || lado ? Math.min(1, Math.hypot(frente, lado)) : 0,
    magJoy <= 0.12 ? 0 : Math.min(1, (magJoy - 0.12) / 0.88));
  const correndo = teclas.has("shift") || magJoy > 0.94;
  return { frente, lado, mag, correndo };
}

function tentarPular() {
  if (fase !== "jogando" || !eu.vivo || !noChao) return;
  vy = 5.1;
  noChao = false;
  som(220, 0.08, "sine", 0.05);
}
function tentarRecarregar() {
  if (fase !== "jogando" || !eu.vivo || eu.recarregando || eu.municao >= 30) return;
  eu.recarregando = true;
  somRecarregar();
  enviarWs({ tipo: "recarregar" });
  atualizarHud();
  // Segurança: se o evento se perder, libera depois da recarga.
  setTimeout(() => {
    if (eu.recarregando) { eu.recarregando = false; eu.municao = 30; atualizarHud(); }
  }, 2100);
}

let ultimoTiroLocal = 0;
function tentarAtirar(agora) {
  if (fase !== "jogando" || !eu.vivo || eu.recarregando) return;
  if (agora - ultimoTiroLocal < 140) return;
  if (eu.municao <= 0) { tentarRecarregar(); return; }
  ultimoTiroLocal = agora;
  eu.municao--;
  enviarWs({ tipo: "atirar", yaw: eu.yaw, pitch: eu.pitch });
  // Resposta imediata: som, clarão, recuo e rastro previsto.
  somTiro(0);
  recuo = 1;
  eu.pitch = Math.min(PITCH_MAX, eu.pitch + 0.006);
  if (flashArma) {
    flashArma.visible = true;
    flashArma.material.rotation = Math.random() * Math.PI;
    const s = 0.36 + Math.random() * 0.16;
    flashArma.scale.set(s, s, 1);
    luzFlash.intensity = 14;
    setTimeout(() => { flashArma.visible = false; luzFlash.intensity = 0; }, 45);
  }
  const dir = direcaoOlhar(eu.yaw, eu.pitch);
  const olho = { x: eu.x, y: eu.y + OLHO, z: eu.z };
  const parede = raioPredio(olho.x, olho.y, olho.z, dir.x, dir.y, dir.z, 70);
  const t = parede ? parede.t : 70;
  const destino = { x: olho.x + dir.x * t, y: olho.y + dir.y * t, z: olho.z + dir.z * t };
  const ponta = new THREE.Vector3();
  flashArma?.getWorldPosition(ponta);
  tracante({ x: ponta.x, y: ponta.y, z: ponta.z }, destino);
  impacto(destino, false);
  atualizarHud();
  if (eu.municao === 0) setTimeout(tentarRecarregar, 180);
}

// ---------- Movimento e física do jogador ----------
let ultimoEnvioPosicao = 0;
function atualizarEu(dt, agora) {
  if (fase !== "jogando" || !eu.vivo) {
    velEu = { x: 0, z: 0 };
    return;
  }
  const { frente, lado, mag, correndo } = entradaMovimento();
  // Frente = pra onde olha; direita = perpendicular. Ré e strafe livres.
  const fx = Math.sin(eu.yaw), fz = Math.cos(eu.yaw);
  const rx = -Math.cos(eu.yaw), rz = Math.sin(eu.yaw);
  let dx = fx * frente + rx * lado;
  let dz = fz * frente + rz * lado;
  const norma = Math.hypot(dx, dz);
  if (norma > 0) { dx /= norma; dz /= norma; }
  const velocidade = (correndo ? 6.9 : 5.4) * mag;
  const alvo = { x: dx * velocidade, z: dz * velocidade };
  const taxa = Math.hypot(alvo.x, alvo.z) > Math.hypot(velEu.x, velEu.z) ? 11 : 15;
  const k = 1 - Math.exp(-dt * taxa);
  velEu = { x: velEu.x + (alvo.x - velEu.x) * k, z: velEu.z + (alvo.z - velEu.z) * k };
  const velReal = Math.hypot(velEu.x, velEu.z);
  if (velReal > 0.03) {
    const mov = moverComColisao(eu.x, eu.z, eu.y, velEu.x * dt, velEu.z * dt);
    const andou = Math.hypot(mov.x - eu.x, mov.z - eu.z) / Math.max(dt, 0.001);
    eu.x = mov.x; eu.z = mov.z;
    if (andou > 0.5 && noChao) somPasso(agora, correndo);
    if (andou < velReal * 0.25) velEu = { x: velEu.x * 0.4, z: velEu.z * 0.4 };
    eu.andando = andou;
  } else eu.andando = 0;

  // Gravidade, escadas e pouso.
  const chao = alturaChao(eu.x, eu.z, eu.y);
  if (noChao && vy <= 0 && chao <= eu.y + 0.02 && eu.y - chao < 0.6) {
    eu.y = chao; // acompanha rampa/degrau descendo sem flutuar
  } else {
    vy -= 13.5 * dt;
    eu.y += vy * dt;
    const chaoNovo = alturaChao(eu.x, eu.z, eu.y);
    if (vy <= 0 && eu.y <= chaoNovo + 0.02) {
      if (!noChao && vy < -3.5) { pouso = 1; som(75, 0.12, "triangle", 0.1); }
      eu.y = chaoNovo;
      vy = 0;
      noChao = true;
    } else if (eu.y > chaoNovo + 0.05) {
      noChao = false;
    }
  }
  if (posicaoLivre(eu.x, eu.z, eu.y) === false) {
    // Encostou num móvel ao pousar: sobe pro topo dele em vez de travar.
    const topo = alturaChao(eu.x, eu.z, eu.y + 0.6);
    if (topo > eu.y) eu.y = topo;
  }

  if (agora - ultimoEnvioPosicao >= 80) {
    ultimoEnvioPosicao = agora;
    enviarWs({
      tipo: "mover", x: +eu.x.toFixed(3), z: +eu.z.toFixed(3), y: +eu.y.toFixed(3),
      yaw: eu.yaw, pitch: eu.pitch,
    });
  }
}

// ---------- Minimapa ----------
function desenharMinimapa() {
  const canvas = $("minimapa");
  const g = canvas.getContext("2d");
  const esc = canvas.width / 37;
  const px = (x) => (x + 18.5) * esc;
  const pz = (z) => (z + 12.5) * (canvas.height / 25);
  g.fillStyle = "rgba(10,5,30,.92)";
  g.fillRect(0, 0, canvas.width, canvas.height);
  const meuAndar = eu.y > 2.2 ? ANDAR_Y : 0;
  for (const c of CAIXAS) {
    if (!["parede", "parede-cor", "vidro", "elevador", "janela", "grade"].includes(c.tipo)) continue;
    if (c.y1 <= meuAndar + 0.4 || c.y0 >= meuAndar + 3.2) continue;
    g.fillStyle = c.tipo === "grade" ? "rgba(125,243,255,.7)"
      : c.tipo === "vidro" ? "rgba(159,212,232,.75)" : "rgba(196,168,255,.85)";
    g.fillRect(px(c.x - c.w / 2), pz(c.z - c.d / 2),
      Math.max(1.4, c.w * esc), Math.max(1.4, c.d * (canvas.height / 25)));
  }
  // Quem atirou há pouco aparece no mapa (o barulho entrega).
  const agora = Date.now();
  for (const [id, tiro] of tirosRecentes) {
    if (agora - tiro.em > 2200) { tirosRecentes.delete(id); continue; }
    g.fillStyle = "#ff5b4d";
    g.beginPath(); g.arc(px(tiro.x), pz(tiro.z), 3.2, 0, 7); g.fill();
  }
  // Eu, com seta da direção do olhar.
  g.save();
  g.translate(px(eu.x), pz(eu.z));
  g.rotate(Math.atan2(Math.sin(eu.yaw), -Math.cos(eu.yaw)) + Math.PI);
  g.fillStyle = "#ffb02e";
  g.strokeStyle = "#17102b"; g.lineWidth = 1.4;
  g.beginPath();
  g.moveTo(0, -6); g.lineTo(4.2, 4.5); g.lineTo(0, 2); g.lineTo(-4.2, 4.5);
  g.closePath(); g.fill(); g.stroke();
  g.restore();
  g.fillStyle = "rgba(255,255,255,.85)";
  g.font = "800 10px system-ui";
  g.fillText(eu.y > 2.2 ? "2º andar" : "térreo", 6, 13);
}

// ---------- Qualidade adaptativa ----------
let quadros = 0, tempoQualidade = performance.now(), reduziuAutomatico = false;
function qualidadeBaixa() {
  return qualidade === "baixa" || (qualidade === "automatica" && reduziuAutomatico);
}
function aplicarQualidade() {
  if (!renderer) return;
  const baixa = qualidadeBaixa();
  const alta = qualidade === "alta" || (qualidade === "automatica" && !ehToque && !reduziuAutomatico);
  renderer.setPixelRatio(baixa ? 1 : alta ? Math.min(devicePixelRatio, 2) : Math.min(devicePixelRatio, 1.6));
  renderer.shadowMap.enabled = !baixa;
  luzesCena.forEach((luz, i) => { luz.visible = !baixa || i % 2 === 0; });
  cena.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  redimensionar();
  $("btn-qualidade").textContent =
    `Qualidade: ${{ automatica: "Automática", alta: "Alta ✨", baixa: "Baixa" }[qualidade]}`;
}
$("btn-qualidade").addEventListener("click", () => {
  qualidade = qualidade === "automatica" ? "alta" : qualidade === "alta" ? "baixa" : "automatica";
  if (qualidade === "alta") reduziuAutomatico = false;
  aplicarQualidade();
});

// ---------- Loop principal ----------
let ultimoQuadro = performance.now();
function loop(agora) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (agora - ultimoQuadro) / 1000);
  ultimoQuadro = agora;
  if (!renderer) return;

  quadros++;
  if (agora - tempoQualidade > 3000) {
    const fps = quadros * 1000 / (agora - tempoQualidade);
    if (qualidade === "automatica" && !reduziuAutomatico && fps < 25 && fase === "jogando") {
      reduziuAutomatico = true;
      aplicarQualidade();
      toast("📱 Qualidade ajustada pra rodar liso no seu aparelho.");
    }
    quadros = 0; tempoQualidade = agora;
  }

  atualizarEu(dt, agora);
  if (segurandoAtirar) tentarAtirar(agora);

  // Inércia leve do arrasto pra olhar.
  if (arrastandoOlhar === null && (inerciaYaw !== 0 || inerciaPitch !== 0)) {
    eu.yaw += inerciaYaw * dt;
    eu.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, eu.pitch + inerciaPitch * dt));
    const decai = Math.exp(-dt * 4.5);
    inerciaYaw *= decai; inerciaPitch *= decai;
    if (Math.abs(inerciaYaw) < 0.02) inerciaYaw = 0;
    if (Math.abs(inerciaPitch) < 0.02) inerciaPitch = 0;
  }

  // Remotos com interpolação, queda ao morrer e escudo de nascimento.
  for (const r of remotos.values()) {
    const k = Math.min(1, dt * 11);
    const antesX = r.x, antesZ = r.z;
    r.x += (r.alvoX - r.x) * k;
    r.z += (r.alvoZ - r.z) * k;
    r.y += (r.alvoY - r.y) * k;
    const vel = dt > 0 ? Math.hypot(r.x - antesX, r.z - antesZ) / dt : 0;
    let dYaw = (r.yaw - r.yawVisual) % (Math.PI * 2);
    if (dYaw > Math.PI) dYaw -= Math.PI * 2;
    if (dYaw < -Math.PI) dYaw += Math.PI * 2;
    r.yawVisual += dYaw * Math.min(1, dt * 12);
    r.queda += ((r.vivo ? 0 : 1) - r.queda) * Math.min(1, dt * 7);
    r.grupo.position.set(r.x, r.y + r.queda * 0.15, r.z);
    r.grupo.rotation.y = r.yawVisual;
    r.grupo.rotation.x = -r.queda * Math.PI / 2.15;
    r.grupo.visible = r.queda < 0.98 || r.vivo;
    if (r.vivo) animarPersonagem(r, vel, dt);
    const u = r.grupo.userData;
    u.escudo.visible = r.vivo && Date.now() < r.protegidoAte;
    if (u.escudo.visible) u.escudo.rotation.y += dt * 2.4;
    u.armaRemota.rotation.x = -r.pitch * 0.85;
  }

  const emJogo = fase === "jogando" || fase === "fim";
  if (arma) arma.visible = fase === "jogando" && eu.vivo;
  if (emJogo) {
    // Primeira pessoa: câmera nos olhos, balanço de cabeça e pouso.
    const intensidade = Math.min(1, (eu.andando || 0) / 4.5);
    if (eu.andando > 0.3 && noChao) faseCabeca += dt * (5.5 + eu.andando * 1.6);
    pouso *= Math.exp(-dt * 7);
    const alturaOlho = eu.vivo ? OLHO : 0.55;
    const balancoY = Math.sin(faseCabeca * 2) * 0.032 * intensidade - pouso * 0.09;
    const olho = new THREE.Vector3(eu.x, eu.y + alturaOlho + balancoY, eu.z);
    camera.position.copy(olho);
    const dir = direcaoOlhar(eu.yaw, eu.pitch);
    camera.lookAt(olho.x + dir.x, olho.y + dir.y, olho.z + dir.z);
    camera.rotateZ(Math.sin(faseCabeca) * 0.006 * intensidade);
    const fovAlvo = eu.andando > 6 ? 79 : 74;
    if (Math.abs(camera.fov - fovAlvo) > 0.05) {
      camera.fov += (fovAlvo - camera.fov) * (1 - Math.exp(-dt * 5));
      camera.updateProjectionMatrix();
    }
    // Arma: balanço do passo, recuo do tiro e inclinação da recarga.
    if (arma && arma.visible) {
      recuo *= Math.exp(-dt * 11);
      balancoArma += dt * (eu.andando > 0.3 ? 7.5 : 1.6);
      const amp = eu.andando > 0.3 ? 0.016 : 0.004;
      arma.position.set(
        0.27 + Math.sin(balancoArma) * amp,
        -0.25 + Math.abs(Math.cos(balancoArma)) * amp - recuo * 0.012,
        -0.52 + recuo * 0.07);
      arma.rotation.x = recuo * 0.16 + (eu.recarregando ? -0.55 : 0);
      arma.rotation.z = eu.recarregando ? 0.35 : 0;
    }
  } else {
    // Vitrine atrás da tela inicial: voo lento pelo lobby do prédio.
    const t = agora / 26000;
    camera.position.set(Math.sin(t) * 13, 4.6 + Math.sin(t * 2.3) * 1.1, 9.5 - Math.cos(t) * 4);
    camera.lookAt(0, 1.6, -2);
    if (arma) arma.visible = false;
  }

  atualizarEfeitos(dt, agora);

  if (fase === "jogando") {
    if (terminaEm) $("hud-tempo").textContent = fmtTempo(terminaEm - Date.now());
    if (!eu.vivo && eu.renasceEm) {
      const resta = Math.max(0, Math.ceil((eu.renasceEm - Date.now()) / 1000));
      const el = $("banner");
      if (!el.classList.contains("oculto"))
        el.innerHTML = el.innerHTML.replace(/Renascendo….*$/, `Renascendo em ${resta}…`);
    }
    desenharMinimapa();
    if ((quadros & 15) === 0) atualizarHud();
  }
  if (fase === "fim" && reiniciaEm) {
    $("fim-proxima").textContent = voteiDenovo
      ? `Próxima partida em ${fmtTempo(reiniciaEm - Date.now())} (ou quando todos tocarem em Jogar de novo).`
      : `Próxima partida automática em ${fmtTempo(reiniciaEm - Date.now())}.`;
  }

  renderer.render(cena, camera);
}

// ---------- Início ----------
if (tem3D) {
  iniciarCena();
  aplicarQualidade();
  requestAnimationFrame(loop);
}
atualizarVirar();
atualizarHud();
