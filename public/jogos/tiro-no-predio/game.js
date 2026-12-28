// Tiro no Prédio — FPS online em primeira pessoa com dois cenários:
// 🏢 prédio de 2 andares e 🏘️ favela no morro ao fim de tarde.
// Cliente 3D (Three.js) + servidor de sala (Cloudflare Worker + Durable
// Object em worker-tiro/). O servidor valida movimento, cadência, munição
// e traça cada tiro contra o mesmo mapa do cenário (predio.js/favela.js,
// cópias idênticas nos dois lados) — o cliente prevê o próprio rastro pra
// resposta imediata e confirma pelo evento do servidor.
import * as Predio from "./predio.js";
import * as Favela from "./favela.js";
import * as Porto from "./porto.js";
import { entradaMovimento as entradaPura, criarGestorToques } from "./controles.js";
import {
  CENARIOS_SALA, gerarLinkSala, interpretarLinkSala, nomeSalaDoCodigo,
  normalizarCodigoSala, textoConviteSala,
} from "./sala-link.js";

const MAPAS = { predio: Predio, favela: Favela, porto: Porto };
const { CAIXAS, ANDAR_Y, OLHO } = Predio; // construção visual do prédio
const direcaoOlhar = Predio.direcaoOlhar;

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
let modoSala = "publica";         // publica | criar | privada | convite
let conviteSala = null;           // { codigo, cenario } vindo do link
let salaCriada = null;            // { codigo, cenario, link } gerada aqui
let linkSalaAtual = null;         // link da sala em que estou (se privada)
let cenarioEscolhido = "predio";  // card na tela de entrada
let cenarioAtual = "predio";      // cenário da cena/sala atual
const mapaAtual = () => MAPAS[cenarioAtual];
let posicaoSincronizada = false;
let fase = "inicio";              // inicio | jogando | fim
let jogadores = [];               // lista pública do servidor
let meta = 15;
let terminaEm = null;
let aguardandoAmigos = false;  // sala privada com 1 humano: sem partida ainda
let salaPrivadaAtual = false;  // sala criada/código: só link, sem robôs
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
    atualizarBotaoJogar();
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
  $("hud-vida-classico").classList.toggle("oculto", !emJogo);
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

// ---------- Escolha de cenário e de sala ----------
function selecionarCenario(cenario, reconstruir = true) {
  const novo = ["favela", "porto"].includes(cenario) ? cenario : "predio";
  // Trocou o cenário depois de gerar o link: o link antigo não vale mais
  // pra escolha nova, então some a caixa e ele cria de novo num toque.
  if (salaCriada && novo !== salaCriada.cenario) invalidarSalaCriada();
  cenarioEscolhido = novo;
  document.querySelectorAll("[data-cenario]").forEach((x) => {
    const ativo = x.dataset.cenario === cenarioEscolhido;
    x.classList.toggle("selecionado", ativo);
    x.setAttribute("aria-checked", ativo ? "true" : "false");
  });
  if (reconstruir && fase === "inicio" && cenarioAtual !== cenarioEscolhido)
    montarCena(cenarioEscolhido);
}
document.querySelectorAll("[data-cenario]").forEach((b) =>
  b.addEventListener("click", () => {
    if (modoSala === "convite") return; // cenário travado pelo link
    selecionarCenario(b.dataset.cenario);
  }));

// ---------- Escolha de sala ----------
function atualizarBotaoJogar() {
  const btn = $("btn-jogar");
  if (btn.disabled) return;
  btn.textContent =
    modoSala === "criar" ? "👥 Criar sala e gerar link"
    : modoSala === "convite" ? "👥 Entrar na sala"
    : JogosDaquiConta.usuario ? "▶ Entrar na partida"
    : "▶ Jogar sem conta";
}
function selecionarModoSala(modo) {
  modoSala = modo;
  document.querySelectorAll("[data-sala]").forEach((x) => {
    const ativo = x.dataset.sala === modo;
    x.classList.toggle("selecionado", ativo);
    x.setAttribute("aria-checked", ativo ? "true" : "false");
  });
  $("linha-codigo").classList.toggle("oculto", modo !== "privada");
  if (modo !== "criar") $("sala-criada").classList.add("oculto");
  else if (salaCriada) $("sala-criada").classList.remove("oculto");
  atualizarBotaoJogar();
}
document.querySelectorAll("[data-sala]").forEach((b) =>
  b.addEventListener("click", () => {
    selecionarModoSala(b.dataset.sala);
    if (modoSala === "privada" && !$("in-codigo").value) gerarCodigo();
  }));
async function sortearCodigo() {
  const letras = "ABCDEFGHJKMNPQRSTUVWXYZ";
  let codigo = "";
  try {
    const resp = await fetch(`${SERVIDOR}/codigo`);
    if (resp.ok) codigo = (await resp.json()).codigo || "";
  } catch { /* servidor fora: gera local, a sala nasce ao entrar */ }
  if (!normalizarCodigoSala(codigo)) {
    codigo = "";
    for (let i = 0; i < 5; i++) codigo += letras[Math.floor(Math.random() * letras.length)];
  }
  return codigo;
}
async function gerarCodigo() {
  $("in-codigo").value = await sortearCodigo();
}
$("btn-gerar-codigo").addEventListener("click", gerarCodigo);
$("in-codigo").addEventListener("input", (e) => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 5);
});

// Nome do jogador: lembra o último usado pra quem volta pelo link (ou
// cria outra sala) entrar num toque, sem conta e sem digitar de novo.
function nomeDoJogador(exigir = false) {
  const nome = $("in-nome-jogador").value.trim() ||
    JogosDaquiConta.usuario?.name || "";
  if (!nome && exigir) {
    mostrarErroServidor("✏️ Coloque <strong>seu nome no jogo</strong> primeiro — é assim que seus amigos vão te ver na sala.");
    $("in-nome-jogador").focus();
    return null;
  }
  const final = nome || "Jogador";
  $("in-nome-jogador").value = final;
  try { localStorage.setItem("jogosdaqui-tiro-nome", final); } catch { /* ok */ }
  return final;
}
try {
  const salvo = localStorage.getItem("jogosdaqui-tiro-nome");
  if (salvo && !$("in-nome-jogador").value) $("in-nome-jogador").value = salvo;
} catch { /* sem storage, digita de novo */ }

// ---------- Criar sala com link ----------
// Sem conta mesmo: nome + cenário escolhido -> código novo -> link que o
// amigo abre e cai direto na sala, sem digitar código nenhum.
function invalidarSalaCriada() {
  salaCriada = null;
  $("sala-criada").classList.add("oculto");
  atualizarBotaoJogar();
}
async function criarSalaComLink() {
  const nome = nomeDoJogador(true);
  if (!nome) return;
  const btn = $("btn-jogar");
  btn.disabled = true;
  btn.textContent = "Criando sua sala…";
  const codigo = await sortearCodigo();
  const link = gerarLinkSala(location.href, codigo, cenarioEscolhido);
  btn.disabled = false;
  atualizarBotaoJogar();
  if (!link) {
    mostrarErroServidor("😕 Não consegui gerar o link da sala agora. Tente de novo em instantes.");
    return;
  }
  salaCriada = { codigo, cenario: cenarioEscolhido, link };
  $("sala-criada-titulo").textContent =
    `🎉 Sua sala ${CENARIOS_SALA[cenarioEscolhido].rotulo} está pronta, ${nome}!`;
  $("in-link-sala").value = link;
  $("sala-criada-aviso").textContent = "";
  $("sala-criada").classList.remove("oculto");
  $("sala-criada").scrollIntoView({ behavior: "smooth", block: "center" });
  // A barra de endereço vira o link da sala: recarregar ou copiar dali
  // também funciona, e o amigo cai no mesmo lugar.
  try { history.replaceState(null, "", link); } catch { /* ok */ }
}
async function copiarTexto(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    const campo = $("in-link-sala");
    campo.focus();
    campo.select();
    try { return document.execCommand("copy"); } catch { return false; }
  }
}
async function compartilharLinkSala(link, cenario, avisoEl) {
  const texto = textoConviteSala(link, cenario);
  if (navigator.share) {
    try {
      await navigator.share({ title: "Tiro no Prédio", text: texto, url: link });
      return;
    } catch (e) {
      if (e?.name === "AbortError") return; // ele desistiu, sem insistir
    }
  }
  const copiou = await copiarTexto(link);
  const recado = copiou
    ? "📋 Link copiado! Cole no WhatsApp e mande pros amigos."
    : "Copie o link da caixinha acima e mande pros amigos.";
  if (avisoEl) avisoEl.textContent = recado;
  else toast(recado, 4000);
}
$("btn-copiar-link").addEventListener("click", async () => {
  if (!salaCriada) return;
  const copiou = await copiarTexto(salaCriada.link);
  $("sala-criada-aviso").textContent = copiou
    ? "📋 Link copiado! Cole no WhatsApp e mande pros amigos."
    : "Toque e segure no link pra copiar.";
});
$("btn-compartilhar-link").addEventListener("click", () => {
  if (salaCriada)
    compartilharLinkSala(salaCriada.link, salaCriada.cenario, $("sala-criada-aviso"));
});
$("btn-entrar-sala-criada").addEventListener("click", () => {
  if (!salaCriada) return;
  const nome = nomeDoJogador(true);
  if (!nome) return;
  salaNome = nomeSalaDoCodigo(salaCriada.codigo);
  salaRotulo = `👥 Sua sala · ${CENARIOS_SALA[salaCriada.cenario].rotulo}`;
  conectar(nome);
});
// No menu de pausa dá pra mandar o link de novo sem sair da partida
// (sala criada, convite ou código — pública não tem link próprio).
$("btn-compartilhar-sala").addEventListener("click", () => {
  if (linkSalaAtual) compartilharLinkSala(linkSalaAtual, cenarioAtual, null);
});
$("btn-espera-compartilhar").addEventListener("click", () => {
  if (linkSalaAtual) compartilharLinkSala(linkSalaAtual, cenarioAtual, null);
});
function atualizarLinkSalaAtual() {
  const codigo = salaNome.startsWith("codigo-")
    ? salaNome.slice("codigo-".length).toUpperCase() : null;
  linkSalaAtual = codigo
    ? gerarLinkSala(location.href, codigo, cenarioAtual) : null;
  $("btn-compartilhar-sala").classList.toggle("oculto", !linkSalaAtual);
}

// ---------- Convite por link (?sala=ABCDE&cenario=favela) ----------
function sairDoConvite() {
  conviteSala = null;
  $("convite-sala").classList.add("oculto");
  $("salas-modo").classList.remove("oculto");
  document.querySelector(".cenarios").classList.remove("travado");
  $("btn-ir-publica").classList.add("oculto");
  $("erro-servidor").classList.add("oculto");
  try { history.replaceState(null, "", location.pathname); } catch { /* ok */ }
  selecionarModoSala("publica");
}
$("btn-convite-publica").addEventListener("click", sairDoConvite);
$("btn-ir-publica").addEventListener("click", sairDoConvite);
function aplicarConviteDaUrl() {
  const convite = interpretarLinkSala(location.search);
  if (convite.estado === "sem-convite") return;
  if (convite.estado === "invalido") {
    mostrarErroServidor(
      "😕 Esse <strong>link de sala não é válido</strong> — confira se copiou o link inteiro " +
      "ou peça um novo pra quem te convidou. Se quiser jogar agora, a sala pública tá logo aí.");
    $("btn-ir-publica").classList.remove("oculto");
    return;
  }
  conviteSala = convite;
  modoSala = "convite";
  if (convite.cenario) selecionarCenario(convite.cenario);
  document.querySelector(".cenarios").classList.add("travado");
  $("salas-modo").classList.add("oculto");
  $("linha-codigo").classList.add("oculto");
  const rotulo = convite.cenario ? CENARIOS_SALA[convite.cenario].rotulo : "da turma";
  $("convite-titulo").textContent = `👥 Você foi convidado pra uma sala ${rotulo}!`;
  $("convite-texto").textContent =
    "Coloque seu nome e toque em Entrar na sala — sem código, direto pelo link. " +
    "É sala privada: só quem tem o link, sem robôs. " +
    "O cenário já vem escolhido por quem criou a sala.";
  $("convite-sala").classList.remove("oculto");
  atualizarBotaoJogar();
}

// ---------- Conexão com o servidor de sala ----------
function mostrarErroServidor(texto) {
  const el = $("erro-servidor");
  el.innerHTML = texto;
  el.classList.remove("oculto");
}
$("btn-jogar").addEventListener("click", () => {
  $("erro-servidor").classList.add("oculto");
  $("btn-ir-publica").classList.add("oculto");
  if (modoSala === "criar") { criarSalaComLink(); return; }
  const nome = nomeDoJogador(modoSala === "convite");
  if (!nome) return;
  if (modoSala === "convite" && conviteSala) {
    salaNome = nomeSalaDoCodigo(conviteSala.codigo);
    salaRotulo = conviteSala.cenario
      ? `👥 Sala dos amigos · ${CENARIOS_SALA[conviteSala.cenario].rotulo}`
      : "👥 Sala dos amigos";
  } else if (modoSala === "privada") {
    const codigo = normalizarCodigoSala($("in-codigo").value);
    if (!codigo) {
      mostrarErroServidor("🔑 O código da sala tem <strong>5 letras</strong>. Gere um novo ou confira o código que te passaram.");
      return;
    }
    salaNome = nomeSalaDoCodigo(codigo);
    salaRotulo = `🔑 Sala ${codigo}`;
  } else {
    tentativasPublica = 0;
    // Pública do prédio mantém o nome antigo (cliente em cache não quebra);
    // a da favela é separada pra só juntar quem escolheu o mesmo cenário.
    salaNome = { predio: "publica", favela: "publica-favela",
      porto: "publica-porto" }[cenarioEscolhido];
    salaRotulo = `🌎 Sala pública · ${CENARIOS_SALA[cenarioEscolhido].rotulo}`;
  }
  conectar(nome);
});

function conectar(nome, tentativa = 0) {
  fecharWs();
  posicaoSincronizada = false;
  atualizarLinkSalaAtual();
  const url = `${SERVIDOR.replace(/^http/, "ws")}/sala/${salaNome}` +
    `?nome=${encodeURIComponent(nome)}&cenario=${cenarioEscolhido}`;
  $("btn-jogar").disabled = true;
  $("btn-jogar").textContent = "Conectando…";
  let bemVindo = false;
  try { ws = new WebSocket(url); }
  catch { return falharConexao(); }
  const meuWs = ws;
  // O servidor às vezes recusa o primeiro handshake de quem entra numa
  // sala que já tem gente (a segunda tentativa entra): reconecta
  // sozinho até 2 vezes antes de mostrar erro, sem o jogador perceber.
  const tentarDeNovo = () => {
    if (ws !== meuWs || bemVindo) return false;
    if (tentativa >= 2) return false;
    setTimeout(() => { if (ws === meuWs) conectar(nome, tentativa + 1); }, 800);
    return true;
  };
  const timer = setTimeout(() => {
    if (!bemVindo && ws === meuWs && !tentarDeNovo()) { fecharWs(); falharConexao(); }
  }, 9000);
  ws.addEventListener("message", (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.tipo === "bem-vindo") { bemVindo = true; clearTimeout(timer); }
    tratarMensagem(msg, nome);
  });
  ws.addEventListener("close", () => {
    clearTimeout(timer);
    if (tentarDeNovo()) return;
    $("btn-jogar").disabled = false;
    atualizarBotaoJogar();
    if (fase !== "inicio") {
      fase = "inicio";
      eu.vivo = false;
      atualizarVirar();
      mostrar("tela-inicio");
      mostrarErroServidor("📡 A conexão com a sala caiu. Confira sua internet e toque em <strong>Jogar</strong> pra entrar de novo.");
    }
  });
  ws.addEventListener("error", () => {
    if (!bemVindo && !tentarDeNovo()) { clearTimeout(timer); falharConexao(); }
  });
}
function falharConexao() {
  $("btn-jogar").disabled = false;
  atualizarBotaoJogar();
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
        salaNome = `${{ predio: "publica", favela: "publica-favela",
          porto: "publica-porto" }[cenarioEscolhido]}-${tentativasPublica + 1}`;
        salaRotulo = `🌎 Sala pública ${tentativasPublica + 1}`;
        conectar(nome);
      } else {
        fase = "inicio";
        mostrar("tela-inicio");
        atualizarVirar();
        mostrarErroServidor(modoSala === "convite"
          ? "😕 A sala dos seus amigos está <strong>lotada</strong> (12 jogadores). " +
            "Espere alguém sair e toque em Entrar na sala de novo — ou jogue agora na sala pública."
          : "😕 Essa sala está lotada (12 jogadores). Tente outra sala, crie a sua ou use um código com amigos.");
        $("btn-ir-publica").classList.remove("oculto");
      }
      break;
    case "bem-vindo":
      meuId = msg.id;
      aplicarCenarioDoServidor(msg.cenario);
      atualizarLinkSalaAtual(); // link de compartilhar com o cenário real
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
    case "partida-retomou":
      terminaEm = msg.terminaEm;
      banner("▶️ Partida retomada! Boa caçada! 🎯", true, 2000);
      break;
    case "partida-inicio":
      pontuacaoEnviada = false;
      voteiDenovo = false;
      eu.abates = 0; eu.mortes = 0;
      banner(({ favela: "🏘️", porto: "⚓" }[cenarioAtual] || "🏢") + " Nova partida! Primeiro a " + (msg.meta || meta) + " abates vence!", true, 2400);
      somRenascer();
      break;
  }
}

// Sala com código nasce no cenário de quem criou: se o servidor disser
// outro cenário, troca a cena e o card antes de entrar na partida.
function aplicarCenarioDoServidor(cenario) {
  if (!cenario || cenario === cenarioAtual) return;
  selecionarCenario(cenario, false);
  montarCena(cenario);
  toast(cenario === "favela"
    ? "🏘️ Essa sala é na Favela — cenário trocado pra você!"
    : "🏢 Essa sala é no Prédio — cenário trocado pra você!");
}

function aplicarEstado(msg) {
  if (msg.cenario && msg.cenario !== cenarioAtual) aplicarCenarioDoServidor(msg.cenario);
  const faseAnterior = fase;
  jogadores = msg.jogadores || [];
  meta = msg.meta || meta;
  terminaEm = msg.terminaEm;
  salaPrivadaAtual = !!msg.privada;
  aguardandoAmigos = !!msg.aguardando;
  $("espera-sala").classList.toggle("oculto", !aguardandoAmigos);
  if (aguardandoAmigos) $("hud-tempo").textContent = "⏳";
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
      if (!posicaoSincronizada) {
        posicaoSincronizada = true;
        eu.x = p.x; eu.z = p.z; eu.y = p.y; eu.yaw = p.yaw; eu.pitch = 0;
      }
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
    if (msg.acertou) {
      impacto(para, true);
    } else {
      const dirTiro = { x: para.x - de.x, y: para.y - de.y, z: para.z - de.z };
      const compTiro = Math.hypot(dirTiro.x, dirTiro.y, dirTiro.z) || 1;
      const batida = mapaAtual().raioPredio(de.x, de.y, de.z,
        dirTiro.x / compTiro, dirTiro.y / compTiro, dirTiro.z / compTiro, compTiro + 0.5);
      impacto(para, false, batida?.caixa.tipo,
        batida ? normalCaixa(batida.caixa, para) : null);
    }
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
    `<span class="kf-quem">${escapar(msg.porNome)}</span>` +
    `<span class="kf-arma">${msg.cabeca ? "💥" : "🔫"}</span>` +
    `<span class="kf-vitima">${escapar(msg.nome)}</span>`,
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
let timerPlacar = null;
function alternarPlacar(forcar) {
  const abrir = forcar ?? $("placar").classList.contains("oculto");
  if (abrir) desenharPlacar();
  $("placar").classList.toggle("oculto", !abrir);
  clearTimeout(timerPlacar);
  if (abrir) timerPlacar = setTimeout(() => $("placar").classList.add("oculto"), 5000);
}
$("btn-placar").addEventListener("click", () => alternarPlacar());
$("placar").addEventListener("pointerdown", () => alternarPlacar(false));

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
  atualizarBotaoJogar();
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
  $("hud-lider-abates").textContent = lider ? lider.abates : 0;
}

function atualizarHud() {
  $("vida-num").textContent = Math.max(0, Math.round(eu.hp));
  const nivel = $("vida-nivel");
  nivel.style.width = `${Math.max(0, Math.min(100, eu.hp))}%`;
  nivel.classList.toggle("baixa", eu.hp <= 34);
  $("hud-placar").textContent = `${eu.abates} · ${eu.mortes}`;
  $("hud-meus-abates").textContent = eu.abates;
  $("hud-meta").textContent = aguardandoAmigos
    ? "Aguardando amigos…" : `Meta: ${meta} abates`;
  $("municao-num").textContent = eu.municao;
  // Segunda barra (azul, como na referência) = escudo de nascimento:
  // enche enquanto protege e esvazia quando acaba — sem mecânica nova.
  const restaEscudo = eu.vivo ? Math.max(0, eu.protegidoAte - Date.now()) : 0;
  $("escudo-num").textContent = Math.ceil(restaEscudo / 1000);
  $("escudo-nivel").style.width =
    `${Math.max(0, Math.min(100, restaEscudo / 20))}%`;
  $("municao-num").style.color = eu.municao === 0 ? "#ff8787" : "";
  $("recarregando").classList.toggle("oculto", !eu.recarregando);
  const sufixo = cenarioAtual === "predio" && eu.y > 2.2 ? " · 2º andar" : "";
  $("hud-area").textContent =
    `📍 ${mapaAtual().nomeArea(eu.x, eu.z, eu.y)}${sufixo} · 👥 ${jogadores.length}`;
}

// ---------- Cena 3D (gráficos ultra, qualidade adaptativa) ----------
// Upgrade visual: materiais PBR com mapas procedurais (cor + normal +
// rugosidade), reflexo de ambiente da cidade noturna, fachada de vidro
// de verdade com a cidade viva lá fora, iluminação cinematográfica,
// detalhes instanciados e efeitos por material. Só o visual do cliente:
// mapa/colisão (predio.js), regras e servidor ficam intocados.
const tem3D = typeof window.THREE !== "undefined";
if (!tem3D) {
  $("erro-3d").classList.remove("oculto");
  $("btn-jogar").disabled = true;
}
const ehToque = window.matchMedia("(pointer: coarse)").matches;
let qualidade = "automatica"; // automatica | ultra | alta | baixa
// Nível efetivo: 3 ultra, 2 alta, 1 média, 0 baixa. A Automática começa
// no melhor que o aparelho provavelmente aguenta e sobe/desce pelo FPS;
// o Ultra manual fica no máximo, com guarda de FPS contra travar de vez.
let nivelAuto = ehToque ? 2 : 3;
let nivelManual = 3;
let janelasBoas = 0;
function nivelQualidade() {
  return qualidade === "automatica" ? nivelAuto
    : qualidade === "ultra" ? nivelManual
    : qualidade === "alta" ? 2 : 0;
}
let renderer, cena, camera, grupoPersonagens, arma, flashArma, luzFlash;
let armaMag = null, maoEsquerda = null, inicioRecargaVisual = 0;
let luzesCena = [], luzLua = null, luzSpotLobby = null;
let grupoCidade = null, grupoDetalhes = null, grupoUltra = null;
let grupoHalos = null, grupoVolumetrico = null, poeiraAr = null;
let texturaAguaPorto = null;
let posicoesLuminarias = [];
let recuo = 0, balancoArma = 0;

function texturaCanvas(desenhar, w = 512, h = 512) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  desenhar(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(16, renderer?.capabilities?.getMaxAnisotropy?.() || 8);
  return t;
}
// Mapa de dados (normal/rugosidade): sem correção de cor.
function texturaDados(desenhar, w = 512, h = 512) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  desenhar(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.anisotropy = Math.min(16, renderer?.capabilities?.getMaxAnisotropy?.() || 8);
  return t;
}
// Normal map gerado de um desenho de alturas (Sobel), pra relevo de
// verdade na luz rasante: junta do piso, veios da madeira, reboco.
function mapaNormal(desenharAltura, w = 512, h = 512, forca = 2.2) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = "#808080"; g.fillRect(0, 0, w, h);
  desenharAltura(g, w, h);
  const alt = g.getImageData(0, 0, w, h).data;
  const saida = g.createImageData(w, h);
  const altura = (x, y) => alt[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (altura(x - 1, y) - altura(x + 1, y)) * forca;
    const dy = (altura(x, y + 1) - altura(x, y - 1)) * forca;
    const inv = 1 / Math.hypot(dx, dy, 1);
    const i = (y * w + x) * 4;
    saida.data[i] = (dx * inv * 0.5 + 0.5) * 255;
    saida.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
    saida.data[i + 2] = (inv * 0.5 + 0.5) * 255;
    saida.data[i + 3] = 255;
  }
  g.putImageData(saida, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.anisotropy = Math.min(16, renderer?.capabilities?.getMaxAnisotropy?.() || 8);
  return t;
}
// Rugosidade procedural: base + manchas (claro = áspero, escuro = polido).
function mapaRugosidade(base, manchas = 500, w = 512, h = 512) {
  return texturaDados((g) => {
    g.fillStyle = `rgb(${base},${base},${base})`;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < manchas; i++) {
      const v = Math.max(0, Math.min(255, base + (Math.random() - 0.5) * 90));
      g.fillStyle = `rgba(${v},${v},${v},0.35)`;
      g.beginPath();
      g.ellipse(Math.random() * w, Math.random() * h,
        12 + Math.random() * 70, 8 + Math.random() * 40, Math.random() * 3, 0, 7);
      g.fill();
    }
  }, w, h);
}
// Aleatório com semente: a cidade nasce igual em todo aparelho.
function aleatorioSemeado(semente) {
  let s = semente >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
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
  // Parede de reboco quente com painéis, manchas sutis e rodapé.
  tex.parede = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#ece4d3"); grad.addColorStop(0.75, "#ddd0b8"); grad.addColorStop(1, "#cbbc9e");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#e2d7c0", "#f4eedd", "#c9b995"], 5200, 3);
    for (let i = 0; i < 26; i++) { // manchas de uso / umidade leve
      g.fillStyle = `rgba(150,130,95,${0.03 + Math.random() * 0.05})`;
      g.beginPath();
      g.ellipse(Math.random() * w, Math.random() * h, 30 + Math.random() * 130, 16 + Math.random() * 60, 0, 0, 7);
      g.fill();
    }
    g.strokeStyle = "rgba(120,105,80,.4)"; g.lineWidth = 3;
    for (let x = 0; x <= w; x += 256) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    g.strokeStyle = "rgba(255,252,240,.5)"; g.lineWidth = 2;
    for (let x = 3; x <= w; x += 256) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    // Oclusão assada: escurece cantos e escorrido de sujeira clássico.
    const aoParede = g.createLinearGradient(0, h * 0.55, 0, h);
    aoParede.addColorStop(0, "rgba(70,55,35,0)");
    aoParede.addColorStop(1, "rgba(70,55,35,.34)");
    g.fillStyle = aoParede; g.fillRect(0, h * 0.55, w, h * 0.45);
    for (let i = 0; i < 18; i++) {
      g.fillStyle = `rgba(105,88,60,${0.05 + Math.random() * 0.09})`;
      g.fillRect(Math.random() * w, Math.random() * h * 0.4, 4 + Math.random() * 9, 120 + Math.random() * 320);
    }
    g.fillStyle = "#4c3d2c"; g.fillRect(0, h - 46, w, 46);           // rodapé
    g.fillStyle = "#8a7a5f"; g.fillRect(0, h - 52, w, 6);
    g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(0, h - 46, w, 5);
  }, 1024, 1024);
  tex.paredeNormal = mapaNormal((g, w, h) => {
    ruido(g, w, h, ["#767676", "#8c8c8c", "#828282"], 9000, 3);
    g.strokeStyle = "#3a3a3a"; g.lineWidth = 4;
    for (let x = 0; x <= w; x += 128) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    g.fillStyle = "#555"; g.fillRect(0, h - 24, w, 24);
  }, 512, 512, 1.6);
  tex.paredeRug = mapaRugosidade(225, 700);
  tex["parede-cor"] = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#2f736c"); grad.addColorStop(1, "#1d4c47");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#357a74", "#265c57", "#3d8a82"], 3600, 3);
    for (let i = 0; i < 40; i++) { // filetes dourados discretos
      g.fillStyle = "rgba(212,175,105,.16)";
      g.fillRect(Math.random() * w, 0, 2, h);
    }
    g.strokeStyle = "rgba(255,255,255,.14)"; g.lineWidth = 3;
    for (let x = 0; x <= w; x += 256) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    g.fillStyle = "#122e2b"; g.fillRect(0, h - 46, w, 46);
    g.fillStyle = "rgba(212,175,105,.55)"; g.fillRect(0, h - 52, w, 5);
  }, 1024, 1024);
  // Reflexo noturno que tinge o vidro da fachada (a cidade real fica atrás).
  tex.janela = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, "#24365e"); grad.addColorStop(0.5, "#101d3d"); grad.addColorStop(1, "#1b2c52");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) {
      g.fillStyle = ["#ffd166", "#fff3b0", "#a8dadc", "#ffb703"][i % 4];
      g.globalAlpha = 0.25 + Math.random() * 0.75;
      g.fillRect(Math.random() * w, h * 0.3 + Math.random() * h * 0.68, 3, 4);
    }
    g.globalAlpha = 1;
    g.fillStyle = "rgba(205,228,255,.20)";
    g.beginPath(); g.moveTo(w * .08, h); g.lineTo(w * .42, 0); g.lineTo(w * .58, 0); g.lineTo(w * .24, h); g.fill();
    g.fillStyle = "rgba(205,228,255,.10)";
    g.beginPath(); g.moveTo(w * .55, h); g.lineTo(w * .8, 0); g.lineTo(w * .88, 0); g.lineTo(w * .63, h); g.fill();
  }, 1024, 1024);
  // Piso de pedra polida com veios — reflete as luzes do lobby.
  tex.piso = texturaCanvas((g, w, h) => {
    g.fillStyle = "#a99a80"; g.fillRect(0, 0, w, h);
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      const grad = g.createLinearGradient(x * 512, y * 512, (x + 1) * 512, (y + 1) * 512);
      grad.addColorStop(0, (x + y) % 2 ? "#c8b696" : "#b7a482");
      grad.addColorStop(1, (x + y) % 2 ? "#b3a07c" : "#c2af8d");
      g.fillStyle = grad;
      g.fillRect(x * 512, y * 512, 512, 512);
      for (let i = 0; i < 26; i++) { // veios da pedra
        g.strokeStyle = `rgba(${105 + Math.random() * 40},${88 + Math.random() * 30},60,${0.16 + Math.random() * 0.3})`;
        g.lineWidth = 0.8 + Math.random() * 2.2;
        const vx = x * 512 + Math.random() * 512, vy = y * 512 + Math.random() * 512;
        g.beginPath(); g.moveTo(vx, vy);
        g.bezierCurveTo(vx + 120, vy + 40, vx + 200, vy - 60, vx + 360, vy + 30);
        g.stroke();
      }
      ruido(g, 512, 512, ["#9c8a6c", "#d6c6a6"], 500, 2);
    }
    g.strokeStyle = "rgba(74,60,42,.8)"; g.lineWidth = 7;
    for (let i = 0; i <= 2; i++) {
      g.beginPath(); g.moveTo(i * 512, 0); g.lineTo(i * 512, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * 512); g.lineTo(w, i * 512); g.stroke();
    }
    g.strokeStyle = "rgba(255,246,220,.35)"; g.lineWidth = 2;
    for (let i = 0; i <= 2; i++) {
      g.beginPath(); g.moveTo(i * 512 + 5, 0); g.lineTo(i * 512 + 5, h); g.stroke();
    }
  }, 1024, 1024);
  tex.pisoNormal = mapaNormal((g, w, h) => {
    ruido(g, w, h, ["#7d7d7d", "#858585"], 5000, 2);
    g.strokeStyle = "#222"; g.lineWidth = 5;
    for (let i = 0; i <= 2; i++) {
      g.beginPath(); g.moveTo(i * 256, 0); g.lineTo(i * 256, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * 256); g.lineTo(w, i * 256); g.stroke();
    }
  }, 512, 512, 2.4);
  tex.pisoRug = mapaRugosidade(58, 900); // polido, com marcas de uso
  // Madeira com veios, nós e tábuas.
  tex.madeira = texturaCanvas((g, w, h) => {
    g.fillStyle = "#86572f"; g.fillRect(0, 0, w, h);
    for (let tabua = 0; tabua < 6; tabua++) {
      const y0 = tabua * (h / 6);
      g.fillStyle = ["#8a5a33", "#7d512c", "#91633a"][tabua % 3];
      g.fillRect(0, y0, w, h / 6);
      for (let i = 0; i < 46; i++) {
        g.strokeStyle = ["rgba(58,34,14,.5)", "rgba(176,120,68,.55)", "rgba(122,76,40,.5)"][i % 3];
        g.lineWidth = 0.8 + Math.random() * 2.6;
        const y = y0 + Math.random() * (h / 6);
        g.beginPath(); g.moveTo(0, y);
        g.bezierCurveTo(w * .3, y + 5, w * .7, y - 5, w, y + 2); g.stroke();
      }
      for (let i = 0; i < 3; i++) { // nós
        const nx = Math.random() * w, ny = y0 + Math.random() * (h / 6);
        const rg = g.createRadialGradient(nx, ny, 1, nx, ny, 13);
        rg.addColorStop(0, "rgba(46,26,10,.9)");
        rg.addColorStop(0.6, "rgba(96,58,28,.55)");
        rg.addColorStop(1, "rgba(96,58,28,0)");
        g.fillStyle = rg;
        g.beginPath(); g.ellipse(nx, ny, 16, 9, 0, 0, 7); g.fill();
      }
      g.fillStyle = "rgba(44,26,10,.85)"; g.fillRect(0, y0, w, 4);
      g.fillStyle = "rgba(255,220,170,.18)"; g.fillRect(0, y0 + 4, w, 2);
    }
  }, 1024, 512);
  tex.madeiraNormal = mapaNormal((g, w, h) => {
    for (let i = 0; i < 220; i++) {
      g.strokeStyle = i % 2 ? "#6a6a6a" : "#969696";
      g.lineWidth = 1 + Math.random() * 2;
      const y = Math.random() * h;
      g.beginPath(); g.moveTo(0, y);
      g.bezierCurveTo(w * .3, y + 4, w * .7, y - 4, w, y + 2); g.stroke();
    }
    g.fillStyle = "#2a2a2a";
    for (let tabua = 0; tabua <= 6; tabua++) g.fillRect(0, tabua * (h / 6) - 2, w, 4);
  }, 512, 256, 1.8);
  tex.madeiraRug = mapaRugosidade(128, 500);
  tex.caixa = texturaCanvas((g, w, h) => {
    g.fillStyle = "#b07f45"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#9c6f3a", "#c08d52", "#a87a42"], 2400, 3);
    for (let i = 0; i < 60; i++) { // fibra do papelão
      g.strokeStyle = "rgba(120,82,40,.25)";
      const y = Math.random() * h;
      g.beginPath(); g.moveTo(0, y); g.lineTo(w, y + (Math.random() - 0.5) * 8); g.stroke();
    }
    g.fillStyle = "rgba(232,216,190,.9)"; g.fillRect(w / 2 - 34, 0, 68, h); // fita
    g.fillStyle = "rgba(190,170,140,.6)"; g.fillRect(w / 2 - 34, 0, 5, h); g.fillRect(w / 2 + 29, 0, 5, h);
    g.strokeStyle = "rgba(90,60,25,.6)"; g.lineWidth = 6; g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = "rgba(245,240,228,.92)"; g.fillRect(w * 0.08, h * 0.1, w * 0.34, h * 0.24); // etiqueta
    g.fillStyle = "#333"; g.font = "700 25px system-ui"; g.textAlign = "left";
    g.fillText("JD-LOG", w * 0.11, h * 0.19);
    for (let i = 0; i < 18; i++) g.fillRect(w * 0.11 + i * 8, h * 0.23, i % 3 ? 3 : 5, 34);
    g.fillStyle = "rgba(70,45,20,.8)";
    g.font = "900 54px system-ui"; g.textAlign = "center";
    g.fillText("FRÁGIL", w / 2, h * 0.8);
    g.font = "900 40px system-ui";
    g.fillText("↑↑", w * 0.82, h * 0.3);
  });
  tex.caixaNormal = mapaNormal((g, w, h) => {
    ruido(g, w, h, ["#787878", "#8a8a8a"], 6000, 2);
    g.fillStyle = "#9a9a9a"; g.fillRect(w / 2 - 34, 0, 68, h);
    g.strokeStyle = "#444"; g.lineWidth = 6; g.strokeRect(6, 6, w - 12, h - 12);
  }, 512, 512, 1.4);
  tex.metal = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, "#78828f"); grad.addColorStop(.28, "#aeb9c6");
    grad.addColorStop(.5, "#d3dbe4"); grad.addColorStop(.74, "#9aa6b4"); grad.addColorStop(1, "#6f7a87");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { // escovado vertical
      g.strokeStyle = `rgba(${Math.random() > 0.5 ? "255,255,255" : "40,50,64"},${Math.random() * 0.13})`;
      const x = Math.random() * w;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }
    g.fillStyle = "rgba(30,38,50,.9)"; g.fillRect(w / 2 - 4, 0, 8, h); // fresta do elevador
    g.fillStyle = "rgba(255,255,255,.35)"; g.fillRect(w / 2 + 4, 0, 2, h);
  });
  tex.metalNormal = mapaNormal((g, w, h) => {
    for (let i = 0; i < 700; i++) {
      g.strokeStyle = i % 2 ? "#707070" : "#909090";
      const x = Math.random() * w;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }
    g.fillStyle = "#1c1c1c"; g.fillRect(w / 2 - 4, 0, 8, h);
  }, 512, 512, 1.2);
  tex.metalRug = mapaRugosidade(84, 350);
  tex.teto = texturaCanvas((g, w, h) => {
    g.fillStyle = "#d7d7dd"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#c6c6cf", "#e8e8ee", "#bdbdc7"], 5200, 2);
    g.strokeStyle = "rgba(110,110,128,.75)"; g.lineWidth = 5;
    for (let i = 0; i <= 2; i++) {
      g.beginPath(); g.moveTo(i * 256, 0); g.lineTo(i * 256, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * 256); g.lineTo(w, i * 256); g.stroke();
    }
    g.fillStyle = "rgba(90,90,105,.5)"; // respiros do ar-condicionado
    for (let i = 0; i < 9; i++) g.fillRect(150, 176 + i * 18, 212, 7);
  });
  tex.estante = texturaCanvas((g, w, h) => {
    g.fillStyle = "#43301e"; g.fillRect(0, 0, w, h);
    const cores = ["#a93226", "#1f618d", "#1e8449", "#9a7d0a", "#6c3483", "#ba4a00", "#d5d8dc", "#154360", "#7d6608"];
    const rnd = aleatorioSemeado(42);
    for (let prateleira = 0; prateleira < 4; prateleira++) {
      const yBase = prateleira * 128 + 112;
      let x = 8;
      while (x < w - 24) {
        if (rnd() < 0.07) { // pilha deitada
          for (let p = 0; p < 3; p++) {
            g.fillStyle = cores[Math.floor(rnd() * cores.length)];
            g.fillRect(x, yBase - 16 - p * 15, 64, 13);
          }
          x += 72;
          continue;
        }
        const larg = 15 + rnd() * 24, alt = 64 + rnd() * 40;
        const cor = cores[Math.floor(rnd() * cores.length)];
        g.fillStyle = cor;
        g.fillRect(x, yBase - alt, larg, alt);
        g.fillStyle = "rgba(255,255,255,.4)"; g.fillRect(x + 3, yBase - alt + 8, larg - 6, 7);
        g.fillStyle = "rgba(255,215,130,.75)"; g.fillRect(x + 3, yBase - alt + 22, larg - 6, 3);
        g.fillStyle = "rgba(0,0,0,.32)"; g.fillRect(x + larg - 4, yBase - alt, 4, alt);
        g.fillStyle = "rgba(255,255,255,.16)"; g.fillRect(x, yBase - alt, 3, alt);
        x += larg + 3;
      }
      const grad = g.createLinearGradient(0, yBase, 0, yBase + 16);
      grad.addColorStop(0, "#5b4128"); grad.addColorStop(1, "#2b1d0f");
      g.fillStyle = grad; g.fillRect(0, yBase, w, 16);
    }
  });
  tex.carpete = texturaCanvas((g, w, h) => {
    g.fillStyle = "#572843"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#673254", "#492036", "#76406a"], 9000, 3);
    g.strokeStyle = "rgba(212,175,105,.4)"; g.lineWidth = 3;
    for (let i = -4; i < 9; i++) { // losangos do padrão
      g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128 + 256, h); g.stroke();
      g.beginPath(); g.moveTo(i * 128 + 256, 0); g.lineTo(i * 128, h); g.stroke();
    }
    g.strokeStyle = "rgba(255,209,102,.65)"; g.lineWidth = 7; g.strokeRect(20, 20, w - 40, h - 40);
    g.strokeStyle = "rgba(255,209,102,.3)"; g.lineWidth = 3; g.strokeRect(40, 40, w - 80, h - 80);
  });
  tex.carpeteNormal = mapaNormal((g, w, h) => {
    ruido(g, w, h, ["#6e6e6e", "#929292", "#808080"], 14000, 2);
  }, 512, 512, 1.5);
  // Tecido (sofá, colete, uniforme): trama fina em tons de cinza pra tingir.
  tex.tecido = texturaCanvas((g, w, h) => {
    g.fillStyle = "#b9b9b9"; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 3) {
      g.fillStyle = y % 6 ? "rgba(70,70,70,.34)" : "rgba(255,255,255,.3)";
      g.fillRect(0, y, w, 1);
    }
    for (let x = 0; x < w; x += 3) {
      g.fillStyle = x % 6 ? "rgba(70,70,70,.22)" : "rgba(255,255,255,.2)";
      g.fillRect(x, 0, 1, h);
    }
    ruido(g, w, h, ["#9a9a9a", "#cfcfcf"], 1600, 2);
  }, 256, 256);
  tex.tecidoNormal = mapaNormal((g, w, h) => {
    for (let y = 0; y < h; y += 3) { g.fillStyle = y % 6 ? "#666" : "#9a9a9a"; g.fillRect(0, y, w, 1); }
    for (let x = 0; x < w; x += 3) { g.fillStyle = x % 6 ? "#707070" : "#909090"; g.fillRect(x, 0, 1, h); }
  }, 256, 256, 1.3);
  return tex;
}

function materiais(tex) {
  // PBR: cor + normal + rugosidade procedurais e reflexo do ambiente
  // (cidade noturna via PMREM em cena.environment). envMapIntensity por
  // material: vidro/metal/piso polido refletem, reboco/tecido quase nada.
  const std = (map, extra = {}) => new THREE.MeshStandardMaterial({
    map, roughness: 0.92, metalness: 0.02, envMapIntensity: 0.32, ...extra,
  });
  const pbr = (nome, extra = {}) => std(tex[nome], {
    normalMap: tex[nome + "Normal"] || null,
    roughnessMap: tex[nome + "Rug"] || null,
    ...(tex[nome + "Rug"] ? { roughness: 1 } : {}),
    ...extra,
  });
  return {
    parede: pbr("parede", { normalScale: new THREE.Vector2(0.55, 0.55) }),
    "parede-cor": std(tex["parede-cor"], {
      normalMap: tex.paredeNormal, roughnessMap: tex.paredeRug, roughness: 1,
      normalScale: new THREE.Vector2(0.4, 0.4), envMapIntensity: 0.4,
    }),
    // Fachada: vidro de verdade — a cidade lá fora aparece através dele,
    // com o reflexo noturno tingindo por cima.
    janela: new THREE.MeshPhysicalMaterial({
      map: tex.janela, transparent: true, opacity: 0.34,
      roughness: 0.05, metalness: 0.85, envMapIntensity: 2.4,
      emissive: 0x8fb4e8, emissiveMap: tex.janela, emissiveIntensity: 0.16,
      side: THREE.DoubleSide,
    }),
    vidro: new THREE.MeshPhysicalMaterial({
      color: 0xaadcf0, transparent: true, opacity: 0.26, roughness: 0.04,
      metalness: 0.6, envMapIntensity: 2.0, side: THREE.DoubleSide,
    }),
    grade: new THREE.MeshPhysicalMaterial({
      color: 0xc4ecf6, transparent: true, opacity: 0.3, roughness: 0.04,
      metalness: 0.6, envMapIntensity: 2.0, side: THREE.DoubleSide,
    }),
    elevador: pbr("metal", { metalness: 0.92, envMapIntensity: 1.5 }),
    pilar: std(tex.parede, {
      color: 0xd8cdb6, normalMap: tex.paredeNormal,
      normalScale: new THREE.Vector2(0.4, 0.4),
    }),
    laje: std(tex.teto, { roughness: 0.95 }),
    piso: pbr("piso", {
      metalness: 0.08, envMapIntensity: 1.35,
      normalScale: new THREE.Vector2(0.7, 0.7),
    }),
    teto: std(tex.teto, { roughness: 0.95 }),
    degrau: std(tex.carpete, {
      normalMap: tex.carpeteNormal, roughness: 1, envMapIntensity: 0.12,
    }),
    mesa: pbr("madeira", { envMapIntensity: 0.65 }),
    balcao: pbr("madeira", { color: 0xe8d8c0, envMapIntensity: 0.8 }),
    caixa: std(tex.caixa, {
      normalMap: tex.caixaNormal, roughness: 1, envMapIntensity: 0.15,
    }),
    sofa: std(tex.tecido, {
      color: 0x5b84ad, normalMap: tex.tecidoNormal, roughness: 1,
      envMapIntensity: 0.18,
    }),
    vaso: std(tex.parede, { color: 0x9a6a4a, roughness: 1 }),
    estante: std(tex.estante, { roughness: 0.85, envMapIntensity: 0.25 }),
    geladeira: pbr("metal", { color: 0xeef2f5, metalness: 0.55, envMapIntensity: 1.1 }),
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
        new THREE.MeshStandardMaterial({
          map: tex.madeira, normalMap: tex.madeiraNormal,
          roughnessMap: tex.madeiraRug, roughness: 1, envMapIntensity: 0.7,
        }));
      topo.receiveShadow = true;
      const resto = new THREE.Mesh(geometriaFundida(caixas, 3.4, [0, 1, 3, 4, 5]), mats.laje);
      resto.receiveShadow = true;
      grupo.add(topo, resto);
      continue;
    }
    const mesh = new THREE.Mesh(geometriaFundida(caixas), mats[tipo] || mats.parede);
    // Vidro não projeta sombra: a luz da lua entra pela fachada.
    mesh.castShadow = !["teto", "vidro", "grade", "janela"].includes(tipo);
    mesh.receiveShadow = true;
    grupo.add(mesh);
  }

  // Chão do térreo + tapetes
  const chao = new THREE.Mesh(new THREE.PlaneGeometry(36.4, 24.4), mats.piso.clone());
  for (const campo of ["map", "normalMap", "roughnessMap"]) {
    chao.material[campo] = tex[{ map: "piso", normalMap: "pisoNormal", roughnessMap: "pisoRug" }[campo]].clone();
    chao.material[campo].repeat.set(9, 6);
    chao.material[campo].needsUpdate = true;
  }
  chao.rotation.x = -Math.PI / 2;
  chao.position.y = 0.01;
  chao.receiveShadow = true;
  grupo.add(chao);
  const tapete = (x, z, w, d, y, cor) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({
        map: tex.carpete, normalMap: tex.carpeteNormal,
        color: cor, roughness: 1, envMapIntensity: 0.12,
      }));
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
  construirDetalhes(grupo, tex);
  cena.add(grupo);
}

// Decoração sem colisão: monitores, cadeiras, plantas, quadros, placas,
// luminárias, portas do elevador, relógio — o capricho visual do prédio.
function construirDecoracao(grupo, tex) {
  const matEscuro = new THREE.MeshStandardMaterial({
    color: 0x23232e, roughness: 0.45, metalness: 0.45, envMapIntensity: 0.8,
  });
  // Telas de monitor com conteúdo de verdade: painel, código e gráfico.
  const telasTex = [0, 1, 2].map((variante) => texturaCanvas((g, w, h) => {
    g.fillStyle = "#0b1626"; g.fillRect(0, 0, w, h);
    g.fillStyle = "#13253f"; g.fillRect(0, 0, w, 30);
    for (const [i, cor] of ["#e5484d", "#ffb02e", "#52b788"].entries()) {
      g.fillStyle = cor;
      g.beginPath(); g.arc(18 + i * 22, 15, 6, 0, 7); g.fill();
    }
    g.fillStyle = "rgba(255,255,255,.75)";
    g.font = "700 15px system-ui";
    g.fillText(["painel — prédio central", "sala.js — servidor", "relatório do mês"][variante], 92, 20);
    const rnd = aleatorioSemeado(31 + variante * 17);
    if (variante === 0) {
      for (let i = 0; i < 4; i++) {
        g.fillStyle = "#162c49"; g.fillRect(16 + i * 122, 46, 110, 74);
        g.fillStyle = ["#2f7fd0", "#52b788", "#ffb02e", "#e5484d"][i];
        g.fillRect(28 + i * 122, 58, 44, 10);
        g.fillStyle = "#fff"; g.font = "900 30px system-ui";
        g.fillText(String(Math.floor(20 + rnd() * 900)), 28 + i * 122, 106);
      }
      g.strokeStyle = "#2f7fd0"; g.lineWidth = 4; g.beginPath();
      for (let x = 0; x <= 10; x++) {
        const px = 20 + x * 47, py = 250 - rnd() * 90;
        x ? g.lineTo(px, py) : g.moveTo(px, py);
      }
      g.stroke();
    } else if (variante === 1) {
      g.font = "600 16px ui-monospace, monospace";
      for (let linha = 0; linha < 12; linha++) {
        let x = 18 + (linha % 3) * 26;
        for (let trecho = 0; trecho < 4; trecho++) {
          const larg = 34 + rnd() * 96;
          g.fillStyle = ["#7df3ff", "#a7f3c9", "#ffd166", "#c4a8ff", "#e8ecf4"][Math.floor(rnd() * 5)];
          g.globalAlpha = 0.85;
          g.fillRect(x, 52 + linha * 19, larg, 9);
          x += larg + 14;
          if (x > w - 60) break;
        }
      }
      g.globalAlpha = 1;
    } else {
      for (let i = 0; i < 9; i++) {
        const alt = 40 + rnd() * 150;
        g.fillStyle = i % 2 ? "#2f7fd0" : "#52b788";
        g.fillRect(28 + i * 52, 262 - alt, 34, alt);
      }
      g.strokeStyle = "#ffb02e"; g.lineWidth = 4; g.beginPath();
      for (let x = 0; x <= 8; x++) {
        const px = 40 + x * 56, py = 230 - x * 16 - rnd() * 26;
        x ? g.lineTo(px, py) : g.moveTo(px, py);
      }
      g.stroke();
    }
    const brilho = g.createLinearGradient(0, 0, w, h);
    brilho.addColorStop(0, "rgba(255,255,255,.14)");
    brilho.addColorStop(0.4, "rgba(255,255,255,0)");
    g.fillStyle = brilho; g.fillRect(0, 0, w, h);
  }, 512, 288));

  // Monitores + cadeiras de escritório nas mesas (tudo instanciado).
  const mesas = CAIXAS.filter((c) => c.tipo === "mesa");
  const monitores = [], suportes = [], telas = [[], [], []];
  const assentos = [], encostos = [], postes = [], bases = [], apoios = [];
  mesas.forEach((m, i) => {
    if (m.w > 3) return; // mesa de reunião ganha enfeite central abaixo
    for (const lado of [-0.55, 0.55]) {
      const frente = i % 2 ? 1 : -1;
      const ry = (frente > 0 ? 0 : Math.PI) + (lado > 0 ? 0.14 : -0.14);
      monitores.push({ x: m.x + lado, y: m.y1 + 0.3, z: m.z, ry });
      suportes.push({ x: m.x + lado, y: m.y1 + 0.07, z: m.z - frente * 0.04, ry });
      const tela = {
        x: m.x + lado + Math.sin(ry) * 0.032, y: m.y1 + 0.3,
        z: m.z + Math.cos(ry) * 0.032, ry,
      };
      telas[(i + (lado > 0 ? 1 : 0)) % 3].push(tela);
      const cz = m.z + frente * 0.95;
      assentos.push({ x: m.x + lado, y: m.y0 + 0.48, z: cz, ry: frente > 0 ? Math.PI : 0 });
      encostos.push({
        x: m.x + lado, y: m.y0 + 0.86, z: cz + frente * 0.26,
        rx: frente * 0.13, ry: frente > 0 ? Math.PI : 0,
      });
      postes.push({ x: m.x + lado, y: m.y0 + 0.24, z: cz });
      bases.push({ x: m.x + lado, y: m.y0 + 0.035, z: cz });
      for (const dl of [-0.3, 0.3])
        apoios.push({ x: m.x + lado + dl, y: m.y0 + 0.68, z: cz });
    }
  });
  grupo.add(instanciar(new THREE.BoxGeometry(0.64, 0.42, 0.045), matEscuro, monitores, true));
  grupo.add(instanciar(new THREE.BoxGeometry(0.24, 0.14, 0.2), matEscuro, suportes));
  telas.forEach((lista, v) => {
    if (!lista.length) return;
    grupo.add(instanciar(new THREE.PlaneGeometry(0.58, 0.36),
      new THREE.MeshStandardMaterial({
        map: telasTex[v], emissive: 0xffffff, emissiveMap: telasTex[v],
        emissiveIntensity: 0.95, roughness: 0.25, envMapIntensity: 0.7,
      }), lista));
  });
  const matCadeira = new THREE.MeshStandardMaterial({
    map: tex.tecido, color: 0x3d4454, normalMap: tex.tecidoNormal,
    roughness: 1, envMapIntensity: 0.2,
  });
  grupo.add(instanciar(new THREE.BoxGeometry(0.54, 0.1, 0.52), matCadeira, assentos, true));
  grupo.add(instanciar(new THREE.BoxGeometry(0.52, 0.66, 0.09), matCadeira, encostos, true));
  grupo.add(instanciar(new THREE.CylinderGeometry(0.035, 0.035, 0.44, 10), matEscuro, postes));
  grupo.add(instanciar(new THREE.CylinderGeometry(0.3, 0.33, 0.05, 18), matEscuro, bases));
  grupo.add(instanciar(new THREE.BoxGeometry(0.07, 0.05, 0.4), matEscuro, apoios));

  // Enfeite central da mesa de reunião: planta baixa + copos.
  const mesaReuniao = mesas.find((m) => m.w > 3);
  if (mesaReuniao) {
    const vasoCentral = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.26, 0.24, 18),
      new THREE.MeshStandardMaterial({ color: 0x8a5a3b, roughness: 0.8 }));
    vasoCentral.position.set(mesaReuniao.x, mesaReuniao.y1 + 0.12, mesaReuniao.z);
    grupo.add(vasoCentral);
    const copos = [];
    for (let i = 0; i < 6; i++)
      copos.push({
        x: mesaReuniao.x - 2.2 + i * 0.9, y: mesaReuniao.y1 + 0.07,
        z: mesaReuniao.z + (i % 2 ? 0.55 : -0.55),
      });
    grupo.add(instanciar(new THREE.CylinderGeometry(0.045, 0.038, 0.14, 14),
      new THREE.MeshPhysicalMaterial({
        color: 0xcfeaff, transparent: true, opacity: 0.45, roughness: 0.05,
        metalness: 0.1, envMapIntensity: 1.8,
      }), copos));
  }

  // Plantas com folhas de verdade (planos com alfa, instanciados).
  const texFolha = texturaCanvas((g, w, h) => {
    g.clearRect(0, 0, w, h);
    const grad = g.createLinearGradient(0, h, 0, 0);
    grad.addColorStop(0, "#1e5c38");
    grad.addColorStop(0.6, "#2e7d4f");
    grad.addColorStop(1, "#4caf6d");
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(w / 2, h);
    g.bezierCurveTo(w * 0.02, h * 0.62, w * 0.12, h * 0.2, w / 2, 0);
    g.bezierCurveTo(w * 0.88, h * 0.2, w * 0.98, h * 0.62, w / 2, h);
    g.fill();
    g.strokeStyle = "rgba(220,255,225,.55)"; g.lineWidth = 4;
    g.beginPath(); g.moveTo(w / 2, h); g.lineTo(w / 2, 6); g.stroke();
    g.lineWidth = 2;
    for (let i = 1; i < 7; i++) {
      const y = h - i * (h / 7.5);
      g.beginPath(); g.moveTo(w / 2, y); g.lineTo(w * 0.18, y - 26); g.stroke();
      g.beginPath(); g.moveTo(w / 2, y); g.lineTo(w * 0.82, y - 26); g.stroke();
    }
  }, 128, 256);
  texFolha.wrapS = texFolha.wrapT = THREE.ClampToEdgeWrapping;
  const geoFolha = new THREE.PlaneGeometry(0.34, 0.85);
  geoFolha.translate(0, 0.42, 0);
  const folhas = [], troncos = [], terras = [];
  const rndPlanta = aleatorioSemeado(13);
  for (const v of CAIXAS.filter((c) => c.tipo === "vaso")) {
    troncos.push({ x: v.x, y: v.y1 + 0.3, z: v.z });
    terras.push({ x: v.x, y: v.y1 + 0.015, z: v.z, sx: v.w * 0.82, sz: v.d * 0.82 });
    for (let i = 0; i < 20; i++) {
      const ang = rndPlanta() * Math.PI * 2;
      const raio = rndPlanta() * 0.24;
      folhas.push({
        x: v.x + Math.cos(ang) * raio, y: v.y1 + 0.42 + rndPlanta() * 0.3,
        z: v.z + Math.sin(ang) * raio,
        ry: rndPlanta() * Math.PI * 2,
        rx: -0.25 - rndPlanta() * 0.65,
        s: 0.75 + rndPlanta() * 0.75,
        cor: [0xffffff, 0xd8f3dc, 0xb7e4c7][i % 3],
      });
    }
  }
  if (mesaReuniao)
    for (let i = 0; i < 12; i++)
      folhas.push({
        x: mesaReuniao.x, y: mesaReuniao.y1 + 0.22, z: mesaReuniao.z,
        ry: rndPlanta() * Math.PI * 2, rx: -0.3 - rndPlanta() * 0.6, s: 0.42,
      });
  grupo.add(instanciar(geoFolha, new THREE.MeshStandardMaterial({
    map: texFolha, alphaTest: 0.42, side: THREE.DoubleSide,
    roughness: 0.85, envMapIntensity: 0.25,
  }), folhas, true));
  grupo.add(instanciar(new THREE.CylinderGeometry(0.045, 0.07, 0.65, 8),
    new THREE.MeshStandardMaterial({ color: 0x5b3a1a, roughness: 1 }), troncos));
  grupo.add(instanciar(new THREE.BoxGeometry(1, 0.04, 1),
    new THREE.MeshStandardMaterial({ color: 0x2e2118, roughness: 1 }), terras));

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
    color: 0xfff6e0, emissive: 0xffe9bb, emissiveIntensity: 2.6, roughness: 0.4,
  });
  const geoLuminaria = new THREE.BoxGeometry(1.7, 0.07, 0.55);
  const posicoesLuz = [];
  for (const base of [0, ANDAR_Y]) {
    for (const x of [-13.5, -8, 8, 13.5])
      for (const z of [-8.5, 0.5, 8]) posicoesLuz.push([x, base + ANDAR_Y - 0.42, z]);
    for (const x of [-1]) for (const z of [-8.5]) posicoesLuz.push([x, base + ANDAR_Y - 0.42, z]);
  }
  posicoesLuz.push([0, ANDAR_Y - 0.42, 4.5]); // sob a ponte do lobby
  posicoesLuminarias = posicoesLuz;
  grupo.add(instanciar(geoLuminaria, matLuminaria,
    posicoesLuz.map(([x, y, z]) => ({ x, y, z }))));
  grupo.add(instanciar(new THREE.BoxGeometry(1.82, 0.05, 0.67), matEscuro,
    posicoesLuz.map(([x, y, z]) => ({ x, y: y + 0.05, z }))));

  // Pendentes do lobby (esferas brilhantes penduradas no vão)
  const matPendente = new THREE.MeshStandardMaterial({
    color: 0xffe9bb, emissive: 0xffc46b, emissiveIntensity: 3.2, roughness: 0.3,
  });
  for (const [x, z, altura] of [[0, 6.4, 4.9], [-2.4, 4.6, 5.4], [2.4, 4.6, 5.4], [0, 8.4, 5.6]]) {
    const esfera = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 14), matPendente);
    esfera.position.set(x, altura, z);
    const cabo = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 6.8 - altura, 5), matEscuro);
    cabo.position.set(x, (6.8 + altura) / 2, z);
    grupo.add(esfera, cabo);
  }
}

// ---------- Detalhes ultra (só visual, sem colisão) ----------
// Tudo fundido ou instanciado: dezenas de enfeites em poucos draw calls.
function instanciar(geo, mat, transforms, sombras = false) {
  const inst = new THREE.InstancedMesh(geo, mat, transforms.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
  const e = new THREE.Euler(), v = new THREE.Vector3(), esc = new THREE.Vector3();
  transforms.forEach((t, i) => {
    e.set(t.rx || 0, t.ry || 0, t.rz || 0);
    q.setFromEuler(e);
    v.set(t.x, t.y, t.z);
    const s = t.s || 1;
    esc.set(t.sx || s, t.sy || s, t.sz || s);
    m4.compose(v, q, esc);
    inst.setMatrixAt(i, m4);
    if (t.cor) inst.setColorAt(i, new THREE.Color(t.cor));
  });
  inst.castShadow = sombras;
  inst.receiveShadow = true;
  return inst;
}
// Funde geometrias transformadas num mesh só (personagens e enfeites
// com muitas pecinhas viram poucos draw calls por material).
function meshFundido(partes, mat, sombras = false) {
  const pos = [], nor = [], uv = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
  for (const p of partes) {
    let geo = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    q.setFromEuler(new THREE.Euler(p.rx || 0, p.ry || 0, p.rz || 0));
    m4.compose(
      new THREE.Vector3(p.x || 0, p.y || 0, p.z || 0), q,
      new THREE.Vector3(p.sx || p.s || 1, p.sy || p.s || 1, p.sz || p.s || 1));
    geo.applyMatrix4(m4);
    const pa = geo.attributes.position, na = geo.attributes.normal, ua = geo.attributes.uv;
    for (let i = 0; i < pa.count; i++) {
      pos.push(pa.getX(i), pa.getY(i), pa.getZ(i));
      nor.push(na.getX(i), na.getY(i), na.getZ(i));
      uv.push(ua ? ua.getX(i) : 0, ua ? ua.getY(i) : 0);
    }
    geo.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = sombras;
  mesh.receiveShadow = true;
  return mesh;
}
function fundirCaixas(lista, mat, sombras = false) {
  const mesh = new THREE.Mesh(geometriaFundida(lista, 1), mat);
  mesh.castShadow = sombras;
  mesh.receiveShadow = true;
  return mesh;
}
function tuboEntre(a, b, raio, mat) {
  const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
  const comp = dir.length();
  const tubo = new THREE.Mesh(new THREE.CylinderGeometry(raio, raio, comp, 10), mat);
  tubo.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  tubo.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  tubo.castShadow = true;
  return tubo;
}

function construirDetalhes(grupo, tex) {
  grupoDetalhes = new THREE.Group();
  grupoUltra = new THREE.Group();
  grupoDetalhes.add(grupoUltra);
  grupo.add(grupoDetalhes);
  const matMetalEscuro = new THREE.MeshStandardMaterial({
    color: 0x2b3038, roughness: 0.35, metalness: 0.85, envMapIntensity: 1.2,
  });
  const matMadeiraEscura = new THREE.MeshStandardMaterial({
    map: tex.madeira, color: 0x8a6a4a, roughness: 0.55, envMapIntensity: 0.5,
  });
  const matBranco = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.6 });

  // Rodapé e sanca em 3D acompanhando as paredes (relevo na luz).
  const rodapes = [], sancas = [];
  for (const c of CAIXAS) {
    if (!["parede", "parede-cor", "pilar"].includes(c.tipo)) continue;
    if (c.y1 - c.y0 > 2.6)
      rodapes.push({ x: c.x, z: c.z, w: c.w + 0.07, d: c.d + 0.07, y0: c.y0, y1: c.y0 + 0.15 });
    if (c.y1 - c.y0 > 0.9)
      sancas.push({ x: c.x, z: c.z, w: c.w + 0.09, d: c.d + 0.09, y0: c.y1 - 0.16, y1: c.y1 });
  }
  grupoDetalhes.add(fundirCaixas(rodapes, matMadeiraEscura));
  grupoDetalhes.add(fundirCaixas(sancas, matBranco));

  // Caixilhos da fachada de vidro (montantes + travessas) e das divisórias.
  const caixilhos = [];
  for (const z of [-12.2, 12.2]) {
    for (let x = -18; x <= 18.01; x += 3)
      caixilhos.push({ x, z, w: 0.1, d: 0.48, y0: 0, y1: 6.8 });
    for (const y of [0.06, 3.4, 6.74])
      caixilhos.push({ x: 0, z, w: 36.8, d: 0.48, y0: y - 0.06, y1: y + 0.06 });
  }
  for (const x of [-18.2, 18.2]) {
    for (let z = -12; z <= 12.01; z += 3)
      caixilhos.push({ x, z, w: 0.48, d: 0.1, y0: 0, y1: 6.8 });
    for (const y of [0.06, 3.4, 6.74])
      caixilhos.push({ x, z: 0, w: 0.48, d: 24.8, y0: y - 0.06, y1: y + 0.06 });
  }
  for (const c of CAIXAS.filter((c) => c.tipo === "vidro")) {
    caixilhos.push({ x: c.x - c.w / 2, z: c.z, w: 0.09, d: 0.44, y0: c.y0, y1: c.y1 });
    caixilhos.push({ x: c.x + c.w / 2, z: c.z, w: 0.09, d: 0.44, y0: c.y0, y1: c.y1 });
    caixilhos.push({ x: c.x, z: c.z, w: c.w, d: 0.44, y0: c.y1 - 0.09, y1: c.y1 });
    if (c.y1 - c.y0 > 2.6)
      caixilhos.push({ x: c.x, z: c.z, w: c.w, d: 0.44, y0: c.y0, y1: c.y0 + 0.09 });
  }
  grupoDetalhes.add(fundirCaixas(caixilhos, matMetalEscuro));

  // Corrimão metálico das escadas + tampo do guarda-corpo de vidro.
  for (const x of [-6.13, -3.67, 3.67, 6.13])
    grupoDetalhes.add(tuboEntre(
      { x, y: 1.32, z: 8.1 }, { x, y: 4.72, z: -1.1 }, 0.035, matMetalEscuro));
  const tampos = CAIXAS.filter((c) => c.tipo === "grade")
    .map((c) => ({ x: c.x, z: c.z, w: c.w + 0.1, d: c.d + 0.04, y0: c.y1 - 0.03, y1: c.y1 + 0.03 }));
  grupoDetalhes.add(fundirCaixas(tampos, matMetalEscuro));

  // Itens sobre as mesas: teclado, mouse, papéis e caneca (instanciados).
  const teclados = [], mouses = [], papeis = [], canecas = [];
  const rnd = aleatorioSemeado(7);
  CAIXAS.filter((c) => c.tipo === "mesa" && c.w <= 3).forEach((m, i) => {
    for (const lado of [-0.55, 0.55]) {
      const frente = i % 2 ? 1 : -1;
      teclados.push({ x: m.x + lado, y: m.y1 + 0.025, z: m.z + frente * 0.34, ry: frente > 0 ? 0 : Math.PI });
      mouses.push({ x: m.x + lado + 0.42, y: m.y1 + 0.03, z: m.z + frente * 0.34 });
      if (rnd() < 0.8)
        papeis.push({
          x: m.x + lado - 0.45 + rnd() * 0.2, y: m.y1 + 0.012,
          z: m.z - frente * 0.25, ry: rnd() * 0.9 - 0.45,
        });
      if (rnd() < 0.55)
        canecas.push({
          x: m.x + lado - 0.38, y: m.y1 + 0.055, z: m.z + frente * 0.05,
          cor: [0xe5484d, 0x2f7fd0, 0xffb02e, 0x52b788][Math.floor(rnd() * 4)],
        });
    }
  });
  const matTeclado = new THREE.MeshStandardMaterial({
    map: texturaCanvas((g, w, h) => {
      g.fillStyle = "#1d2026"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#3a3f4a";
      for (let y = 0; y < 5; y++) for (let x = 0; x < 15; x++)
        g.fillRect(8 + x * 16.4, 8 + y * 17, 13, 13);
      g.fillRect(70, 8 + 5 * 17, 120, 13);
    }, 256, 128),
    roughness: 0.5, metalness: 0.2,
  });
  grupoUltra.add(instanciar(new THREE.BoxGeometry(0.46, 0.035, 0.17), matTeclado, teclados));
  grupoUltra.add(instanciar(new THREE.SphereGeometry(0.045, 12, 8),
    new THREE.MeshStandardMaterial({ color: 0x22252c, roughness: 0.35, metalness: 0.3 }),
    mouses.map((t) => ({ ...t, sy: 0.55, sz: 1.5 }))));
  grupoUltra.add(instanciar(new THREE.BoxGeometry(0.3, 0.008, 0.42),
    new THREE.MeshStandardMaterial({ color: 0xf7f4ec, roughness: 0.9 }), papeis));
  grupoUltra.add(instanciar(new THREE.CylinderGeometry(0.045, 0.038, 0.11, 14),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, envMapIntensity: 0.8 }),
    canecas));

  // Almofadas dos sofás com variação de tom.
  const assentos = [], encostos = [];
  const sinais = [-1, -1, -1, 1, -1, 1];
  CAIXAS.filter((c) => c.tipo === "sofa").forEach((s, i) => {
    const sinal = sinais[i] || -1;
    for (const lado of [-0.62, 0.62]) {
      assentos.push({
        x: s.x + lado * (s.w / 2.6), y: s.y1 + 0.045, z: s.z - sinal * 0.08,
        sx: s.w / 2.6, cor: i % 2 ? 0x6d97bd : 0x7fa8c9,
      });
      encostos.push({
        x: s.x + lado * (s.w / 2.6), y: s.y1 + 0.28, z: s.z + sinal * (s.d / 2 - 0.13),
        rx: sinal * 0.16, sx: s.w / 2.6, cor: i % 2 ? 0x5b84ad : 0x6d97bd,
      });
    }
  });
  const matAlmofada = new THREE.MeshStandardMaterial({
    map: tex.tecido, normalMap: tex.tecidoNormal, roughness: 1, envMapIntensity: 0.18,
  });
  grupoDetalhes.add(instanciar(new THREE.BoxGeometry(1.14, 0.13, 0.78), matAlmofada, assentos, true));
  grupoDetalhes.add(instanciar(new THREE.BoxGeometry(1.14, 0.52, 0.2), matAlmofada, encostos, true));

  // Ripado da recepção, máquina de café da copa e ímãs da geladeira.
  const ripas = [];
  for (let x = -2.45; x <= 2.45; x += 0.245)
    ripas.push({ x, z: 9.17, w: 0.13, d: 0.05, y0: 0.06, y1: 1.06 });
  grupoDetalhes.add(fundirCaixas(ripas, matMadeiraEscura));
  const cafe = new THREE.Group();
  const corpoCafe = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, 0.6),
    new THREE.MeshStandardMaterial({ color: 0x1d2026, roughness: 0.3, metalness: 0.6, envMapIntensity: 1 }));
  corpoCafe.position.y = 0.31;
  const bico = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.12), matMetalEscuro);
  bico.position.set(-0.34, 0.34, 0);
  const luzCafe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.3),
    new THREE.MeshStandardMaterial({ color: 0x110b02, emissive: 0xff8c3b, emissiveIntensity: 2 }));
  luzCafe.position.set(-0.29, 0.56, 0);
  cafe.add(corpoCafe, bico, luzCafe);
  cafe.position.set(16.9, 1.05, -3.9);
  grupoDetalhes.add(cafe);
  const imas = [];
  for (let i = 0; i < 9; i++)
    imas.push({
      x: 12.21, y: 1.05 + rnd() * 0.75, z: -3.05 + rnd() * 0.85, ry: Math.PI / 2,
      cor: [0xe5484d, 0xffb02e, 0x52b788, 0x2f7fd0][i % 4],
    });
  grupoUltra.add(instanciar(new THREE.CylinderGeometry(0.028, 0.028, 0.015, 12),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }),
    imas.map((t) => ({ ...t, rz: Math.PI / 2 }))));

  // Extintores, bebedouro e lixeiras.
  const matVermelho = new THREE.MeshStandardMaterial({
    color: 0xc1272d, roughness: 0.32, metalness: 0.35, envMapIntensity: 0.9,
  });
  for (const [x, z, base] of [[-3.1, 0.95, 0], [3.1, 0.95, 0], [-7.2, 8.6, 0],
      [7.2, 8.6, 0], [-3.1, 0.45, ANDAR_Y], [10.9, -4.6, 0]]) {
    const ext = new THREE.Group();
    const garrafa = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.52, 16), matVermelho);
    garrafa.position.y = 0.3;
    garrafa.castShadow = true;
    const topo = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.12, 10), matMetalEscuro);
    topo.position.y = 0.62;
    const rotulo = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.2, 0.02), matBranco);
    rotulo.position.set(0, 0.32, 0.085);
    ext.add(garrafa, topo, rotulo);
    ext.position.set(x, base, z);
    grupoDetalhes.add(ext);
  }
  const bebedouro = new THREE.Group();
  const baseBeb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.95, 0.42), matBranco);
  baseBeb.position.y = 0.48;
  const galao = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.48, 18),
    new THREE.MeshPhysicalMaterial({
      color: 0x9fd4ff, transparent: true, opacity: 0.55, roughness: 0.08,
      metalness: 0.1, envMapIntensity: 1.6,
    }));
  galao.position.y = 1.2;
  bebedouro.add(baseBeb, galao);
  bebedouro.position.set(-7.5, 0, -4.15);
  grupoDetalhes.add(bebedouro);
  const lixeiras = [[-6.4, -4.3, 0], [6.4, -4.3, 0], [-16.9, 4.4, 0], [16.9, 4.4, 0],
    [0, 3.3, ANDAR_Y], [-16.9, -11, ANDAR_Y], [16.9, 11, ANDAR_Y]]
    .map(([x, z, base]) => ({ x, y: base + 0.26, z }));
  grupoDetalhes.add(instanciar(new THREE.CylinderGeometry(0.2, 0.16, 0.52, 16),
    new THREE.MeshStandardMaterial({
      map: tex.metal, roughness: 0.4, metalness: 0.8, envMapIntensity: 1,
    }), lixeiras, true));

  // Interruptores, painéis do elevador com botões acesos e placas de saída.
  const interruptores = [[-4.6, 1.25, -4.78, 0], [2.6, 1.25, -4.78, 0], [-8.2, 1.25, 0.28, 0],
    [8.2, 1.25, 0.28, 0], [-4.6, ANDAR_Y + 1.25, -1.78, 0], [2.6, ANDAR_Y + 1.25, -1.78, 0]]
    .map(([x, y, z, ry]) => ({ x, y, z, ry }));
  grupoUltra.add(instanciar(new THREE.BoxGeometry(0.11, 0.17, 0.03), matBranco, interruptores));
  const botoes = [];
  for (const base of [0, ANDAR_Y]) for (const x of [-2.62, 2.62]) {
    const painel = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.62, 0.05), matMetalEscuro);
    painel.position.set(x, base + 1.35, base === 0 ? 0.6 : 0.1);
    grupoUltra.add(painel);
    for (let i = 0; i < 6; i++)
      botoes.push({
        x: x + (i % 2 ? 0.045 : -0.045), y: base + 1.56 - Math.floor(i / 2) * 0.17,
        z: (base === 0 ? 0.6 : 0.1) + 0.035, rx: Math.PI / 2,
        cor: i === 0 ? 0xffb02e : 0x9fd4ff,
      });
  }
  grupoUltra.add(instanciar(new THREE.CylinderGeometry(0.02, 0.02, 0.015, 10),
    new THREE.MeshStandardMaterial({
      color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.4, roughness: 0.4,
    }), botoes));
  const matSaida = new THREE.MeshStandardMaterial({
    color: 0x062b16, emissive: 0x2ee66b, emissiveIntensity: 1.5, roughness: 0.5,
  });
  for (const [x, y, z] of [[-8.4, 2.95, -4.75], [8.4, 2.95, -4.75], [0, 2.95, 11.8],
      [-8.4, ANDAR_Y + 2.95, -1.75], [8.4, ANDAR_Y + 2.95, -1.75]]) {
    const placaSaida = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.24, 0.07), matSaida);
    placaSaida.position.set(x, y, z);
    grupoDetalhes.add(placaSaida);
  }

  // Dutos e sprinklers no teto (instanciados).
  const dutos = [];
  for (const base of [0, ANDAR_Y]) for (const z of [-8.5, 0.5, 8])
    dutos.push({ x: 0, y: base + ANDAR_Y - 0.2, z, rz: Math.PI / 2 });
  grupoUltra.add(instanciar(new THREE.CylinderGeometry(0.07, 0.07, 33, 10),
    new THREE.MeshStandardMaterial({
      map: tex.metal, roughness: 0.45, metalness: 0.8, envMapIntensity: 0.9,
    }), dutos));
  const sprinklers = [];
  for (const base of [0, ANDAR_Y]) for (const z of [-8.5, 0.5, 8])
    for (let x = -15; x <= 15; x += 5)
      sprinklers.push({ x, y: base + ANDAR_Y - 0.3, z });
  grupoUltra.add(instanciar(new THREE.ConeGeometry(0.055, 0.09, 10),
    new THREE.MeshStandardMaterial({ color: 0xb08d4f, roughness: 0.35, metalness: 0.9 }),
    sprinklers.map((t) => ({ ...t, rx: Math.PI }))));

  // Quadros de arte abstrata com moldura.
  const artes = [
    [-17.8, 1.95, -2, Math.PI / 2, "#173a5e", "#ffb02e"],
    [17.8, 1.95, -2, -Math.PI / 2, "#3d1d5e", "#7df3ff"],
    [-17.8, ANDAR_Y + 1.95, -6, Math.PI / 2, "#5e1730", "#ffd166"],
    [17.8, ANDAR_Y + 1.95, -6, -Math.PI / 2, "#14532d", "#a7f3c9"],
  ];
  for (const [x, y, z, ry, fundo, destaque] of artes) {
    const texArte = texturaCanvas((g, w, h) => {
      g.fillStyle = fundo; g.fillRect(0, 0, w, h);
      const r = aleatorioSemeado(x * 10 + y);
      for (let i = 0; i < 14; i++) {
        g.fillStyle = i % 3 ? destaque : "rgba(255,255,255,.75)";
        g.globalAlpha = 0.25 + r() * 0.65;
        g.beginPath();
        g.arc(r() * w, r() * h, 14 + r() * 74, 0, 7);
        g.fill();
      }
      g.globalAlpha = 1;
      g.strokeStyle = "rgba(255,255,255,.8)"; g.lineWidth = 5;
      g.beginPath(); g.moveTo(0, h * 0.78);
      g.bezierCurveTo(w * 0.3, h * 0.45, w * 0.65, h * 0.95, w, h * 0.55);
      g.stroke();
    }, 384, 288);
    const moldura = new THREE.Mesh(new THREE.BoxGeometry(1.72, 1.32, 0.06), matMadeiraEscura);
    moldura.position.set(x, y, z);
    moldura.rotation.y = ry;
    const tela = new THREE.Mesh(new THREE.PlaneGeometry(1.56, 1.16),
      new THREE.MeshStandardMaterial({ map: texArte, roughness: 0.55, envMapIntensity: 0.5 }));
    tela.position.set(x, y, z);
    tela.rotation.y = ry;
    tela.translateZ(0.04);
    grupoUltra.add(moldura, tela);
  }
}

// ---------- Cidade viva lá fora + céu noturno ----------
function texturaFachadaCidade(semente, tomBase) {
  const rnd = aleatorioSemeado(semente);
  return texturaCanvas((g, w, h) => {
    g.fillStyle = tomBase; g.fillRect(0, 0, w, h);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 10; x++) {
      const acesa = rnd();
      if (acesa < 0.42) {
        g.fillStyle = ["#ffd166", "#fff3b0", "#cfe8ff", "#ffb703"][Math.floor(rnd() * 4)];
        g.globalAlpha = 0.55 + rnd() * 0.45;
      } else {
        g.fillStyle = "#0d1526";
        g.globalAlpha = 0.9;
      }
      g.fillRect(14 + x * 50, 14 + y * 31, 34, 20);
    }
    g.globalAlpha = 1;
  }, 512, 512);
}

function construirCidade() {
  grupoCidade = new THREE.Group();
  cena.add(grupoCidade);
  const rnd = aleatorioSemeado(20261227);

  // Céu: cúpula com degradê, estrelas e lua com halo.
  const texCeu = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#040818");
    grad.addColorStop(0.45, "#0d1738");
    grad.addColorStop(0.72, "#27305e");
    grad.addColorStop(0.88, "#4a3560");
    grad.addColorStop(1, "#6b4250");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 240; i++) { // brilho da cidade no horizonte
      g.fillStyle = ["#ffd166", "#ffb703", "#fff3b0"][i % 3];
      g.globalAlpha = 0.12 + rnd() * 0.4;
      g.fillRect(rnd() * w, h * 0.86 + rnd() * h * 0.13, 3, 3);
    }
    g.globalAlpha = 1;
  }, 1024, 512);
  const ceu = new THREE.Mesh(new THREE.SphereGeometry(190, 28, 16),
    new THREE.MeshBasicMaterial({ map: texCeu, side: THREE.BackSide, fog: false }));
  grupoCidade.add(ceu);
  const geoEstrelas = new THREE.BufferGeometry();
  const posEstrelas = new Float32Array(800 * 3);
  for (let i = 0; i < 800; i++) {
    const ang = rnd() * Math.PI * 2, alt = 0.18 + rnd() * 1.25, raio = 182;
    posEstrelas[i * 3] = Math.cos(ang) * Math.cos(alt) * raio;
    posEstrelas[i * 3 + 1] = Math.sin(alt) * raio;
    posEstrelas[i * 3 + 2] = Math.sin(ang) * Math.cos(alt) * raio;
  }
  geoEstrelas.setAttribute("position", new THREE.Float32BufferAttribute(posEstrelas, 3));
  const estrelas = new THREE.Points(geoEstrelas, new THREE.PointsMaterial({
    color: 0xdceaff, size: 1.7, sizeAttenuation: false,
    transparent: true, opacity: 0.9, fog: false, depthWrite: false,
  }));
  grupoCidade.add(estrelas);
  const luaDisco = new THREE.Mesh(new THREE.CircleGeometry(6.5, 36),
    new THREE.MeshBasicMaterial({ color: 0xf4f7ff, fog: false }));
  luaDisco.position.set(88, 76, 128);
  luaDisco.lookAt(0, 3, 0);
  grupoCidade.add(luaDisco);

  // Chão da cidade, ruas com faixas acesas e postes.
  const texAsfalto = texturaCanvas((g, w, h) => {
    g.fillStyle = "#14161d"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#1b1e27", "#101218", "#222633"], 3600, 3);
  });
  texAsfalto.repeat.set(42, 42);
  const chaoCidade = new THREE.Mesh(new THREE.CircleGeometry(185, 40),
    new THREE.MeshStandardMaterial({
      map: texAsfalto, roughness: 0.55, metalness: 0.1, envMapIntensity: 0.7,
    }));
  chaoCidade.rotation.x = -Math.PI / 2;
  chaoCidade.position.y = -0.06;
  grupoCidade.add(chaoCidade);
  const texRua = texturaCanvas((g, w, h) => {
    g.fillStyle = "#191c24"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#21252f", "#14171e"], 1400, 3);
    g.fillStyle = "#e8e4d2";
    for (let x = 0; x < w; x += 128) g.fillRect(x, h / 2 - 5, 64, 10);
    g.fillStyle = "rgba(255,176,46,.85)";
    g.fillRect(0, 12, w, 6); g.fillRect(0, h - 18, w, 6);
  }, 512, 256);
  const rua = (x, z, comp, ry) => {
    const t = texRua.clone();
    t.repeat.set(comp / 14, 1);
    t.needsUpdate = true;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(comp, 11),
      new THREE.MeshStandardMaterial({
        map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.22,
        roughness: 0.4, envMapIntensity: 0.9,
      }));
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = ry;
    m.position.set(x, -0.02, z);
    grupoCidade.add(m);
  };
  rua(0, 24, 190, 0); rua(0, -24, 190, 0);
  rua(30, 0, 150, Math.PI / 2); rua(-30, 0, 150, Math.PI / 2);
  const postes = [], lampadas = [];
  for (let x = -84; x <= 84; x += 14) for (const z of [18.5, -18.5, 29.5, -29.5]) {
    postes.push({ x, y: 2.6, z });
    lampadas.push({ x, y: 5.3, z });
  }
  for (let z = -63; z <= 63; z += 14) for (const x of [24.5, -24.5, 35.5, -35.5]) {
    postes.push({ x, y: 2.6, z });
    lampadas.push({ x, y: 5.3, z });
  }
  grupoCidade.add(instanciar(new THREE.CylinderGeometry(0.07, 0.09, 5.2, 8),
    new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.5, metalness: 0.7 }),
    postes));
  grupoCidade.add(instanciar(new THREE.SphereGeometry(0.17, 12, 10),
    new THREE.MeshStandardMaterial({
      color: 0xfff2cf, emissive: 0xffc46b, emissiveIntensity: 3.2, roughness: 0.4,
    }), lampadas));

  // Prédios vizinhos com janelas acesas variadas (dois tons, fundidos).
  for (const [semente, tom] of [[11, "#1a2236"], [23, "#141c2e"]]) {
    const caixas = [];
    const r = aleatorioSemeado(semente * 977);
    for (let i = 0; i < 46; i++) {
      const ang = (i / 46) * Math.PI * 2 + r() * 0.1;
      const dist = 52 + r() * 62;
      const x = Math.cos(ang) * dist * 1.18, z = Math.sin(ang) * dist;
      if (Math.abs(x) < 40 && Math.abs(z) < 32) continue;
      const altura = 13 + r() * 38;
      caixas.push({
        x, z, w: 11 + r() * 15, d: 11 + r() * 15, y0: 0, y1: altura,
      });
    }
    const texFachada = texturaFachadaCidade(semente, tom);
    const predios = new THREE.Mesh(geometriaFundida(caixas, 15),
      new THREE.MeshStandardMaterial({
        map: texFachada, emissive: 0xffffff, emissiveMap: texFachada,
        emissiveIntensity: 0.95, roughness: 0.85, envMapIntensity: 0.25,
      }));
    grupoCidade.add(predios);
  }
}

// Reflexo de ambiente: equirretangular procedural da cidade noturna
// convertida por PMREM — é o que faz vidro, metal e piso polido brilharem.
function criarAmbiente(cenario = "predio") {
  const texAmb = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    if (cenario === "favela") {
      grad.addColorStop(0, "#4a5a9e");
      grad.addColorStop(0.4, "#c97a6a");
      grad.addColorStop(0.55, "#f2a65a");
      grad.addColorStop(0.64, "#8a5a44");
      grad.addColorStop(1, "#3a2a20");
    } else {
      grad.addColorStop(0, "#16224a");
      grad.addColorStop(0.42, "#2c3a68");
      grad.addColorStop(0.55, "#7a5a4a");
      grad.addColorStop(0.62, "#3a2c28");
      grad.addColorStop(1, "#14100e");
    }
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    const rnd = aleatorioSemeado(99);
    for (let i = 0; i < 520; i++) { // janelas da cidade
      g.fillStyle = ["#ffd166", "#fff3b0", "#cfe8ff"][i % 3];
      g.globalAlpha = 0.35 + rnd() * 0.65;
      g.fillRect(rnd() * w, h * 0.44 + rnd() * h * 0.16, 3 + rnd() * 7, 3 + rnd() * 5);
    }
    g.globalAlpha = 1;
    const brilho = g.createRadialGradient(w * 0.72, h * 0.3, 4, w * 0.72, h * 0.3, 90);
    brilho.addColorStop(0, cenario === "favela" ? "rgba(255,214,150,.98)" : "rgba(230,240,255,.95)");
    brilho.addColorStop(1, "rgba(230,240,255,0)");
    g.fillStyle = brilho; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 12; i++) { // luminárias quentes do interior
      const x = rnd() * w, y = h * 0.14 + rnd() * h * 0.2;
      const halo = g.createRadialGradient(x, y, 2, x, y, 46);
      halo.addColorStop(0, "rgba(255,214,150,.9)");
      halo.addColorStop(1, "rgba(255,214,150,0)");
      g.fillStyle = halo; g.fillRect(0, 0, w, h);
    }
  }, 1024, 512);
  texAmb.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  cena.environment = pmrem.fromEquirectangular(texAmb).texture;
  pmrem.dispose();
  texAmb.dispose();
}

// Halos de luz (bloom falso com sprites aditivos), feixes volumétricos
// leves e poeira flutuando — o "ar" cinematográfico sem custo de shader.
function texturaHalo() {
  return texturaCanvas((g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    grad.addColorStop(0, "rgba(255,244,214,1)");
    grad.addColorStop(0.28, "rgba(255,205,120,.55)");
    grad.addColorStop(1, "rgba(255,170,70,0)");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }, 128, 128);
}
function construirAtmosfera() {
  grupoHalos = new THREE.Group();
  grupoVolumetrico = new THREE.Group();
  cena.add(grupoHalos, grupoVolumetrico);
  const tex = texturaHalo();
  const halo = (x, y, z, escala, opacidade, cor = 0xffd9a0) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, color: cor, transparent: true, opacity: opacidade,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    s.position.set(x, y, z);
    s.scale.set(escala, escala, 1);
    grupoHalos.add(s);
    return s;
  };
  for (const [x, y, z] of posicoesLuminarias) halo(x, y - 0.12, z, 2.1, 0.3);
  for (const [x, z, altura] of [[0, 6.4, 4.9], [-2.4, 4.6, 5.4], [2.4, 4.6, 5.4], [0, 8.4, 5.6]])
    halo(x, altura, z, 2.9, 0.5);
  halo(88, 76, 128, 34, 0.55, 0xcfe0ff); // halo da lua

  // Cones de luz sob os pendentes do lobby.
  const matFeixe = new THREE.MeshBasicMaterial({
    color: 0xffc98a, transparent: true, opacity: 0.05,
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  for (const [x, z, altura] of [[0, 6.4, 4.9], [-2.4, 4.6, 5.4], [2.4, 4.6, 5.4], [0, 8.4, 5.6]]) {
    const cone = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 2.1, altura, 20, 1, true), matFeixe);
    cone.position.set(x, altura / 2, z);
    grupoVolumetrico.add(cone);
  }
  // Lâminas de luar entrando pela fachada sul.
  const matLuar = new THREE.MeshBasicMaterial({
    color: 0x9fc0ff, transparent: true, opacity: 0.045,
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  for (const x of [-12, -6, 0, 6, 12]) {
    const lamina = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 9.5), matLuar);
    lamina.position.set(x - 1.6, 3.1, 8.2);
    lamina.rotation.set(0.62, 0.22, 0);
    grupoVolumetrico.add(lamina);
  }

  // Poeira no ar do lobby e dos corredores.
  const N = 420;
  const geo = new THREE.BufferGeometry();
  const base = new Float32Array(N * 3);
  const rnd = aleatorioSemeado(5);
  for (let i = 0; i < N; i++) {
    base[i * 3] = (rnd() - 0.5) * 30;
    base[i * 3 + 1] = 0.3 + rnd() * 6;
    base[i * 3 + 2] = (rnd() - 0.5) * 20;
  }
  geo.setAttribute("position", new THREE.Float32BufferAttribute(base.slice(), 3));
  const pontos = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xffe4b8, size: 0.035, transparent: true, opacity: 0.55,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  pontos.frustumCulled = false;
  poeiraAr = { pontos, base };
  grupoVolumetrico.add(pontos);
}

// ---------- Cenário Favela: morro colorido ao fim de tarde ----------
// Mesmo nível "ultra" do prédio: PBR procedural (cor + normal +
// rugosidade), sombras longas do sol baixo, reflexo de ambiente do
// entardecer, detalhes instanciados e qualidade adaptativa.
let grupoPipas = [];
const CORES_CASAS = [
  0xf2c14e, 0x4a90d9, 0xe88ca0, 0x7fb069, 0xe07a3f,
  0x3fb8af, 0xc1553b, 0x9b7ec8, 0xf0ead8, 0x5ec8b4,
];

function criarTexturasFavela() {
  const tex = {};
  // Reboco em tons claros pra tingir com a cor de cada casa.
  tex.reboco = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#f4efe4"); grad.addColorStop(0.8, "#e6dcc8"); grad.addColorStop(1, "#cbb894");
    g.fillStyle = "#eee6d4"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#e2d7c0", "#f8f2e2", "#d3c4a4", "#c9b995"], 7000, 3);
    for (let i = 0; i < 30; i++) { // manchas de chuva e uso
      g.fillStyle = `rgba(130,105,75,${0.04 + Math.random() * 0.07})`;
      g.beginPath();
      g.ellipse(Math.random() * w, Math.random() * h, 24 + Math.random() * 110, 40 + Math.random() * 130, 0, 0, 7);
      g.fill();
    }
    for (let i = 0; i < 22; i++) { // escorrido de água da laje
      g.fillStyle = `rgba(105,88,64,${0.08 + Math.random() * 0.12})`;
      const x = Math.random() * w;
      g.fillRect(x, 0, 3 + Math.random() * 7, 90 + Math.random() * 260);
    }
    // Tijolinho aparecendo em trechos sem reboco.
    for (const [bx, by, bw, bh] of [[60, 640, 300, 220], [660, 120, 260, 190]]) {
      g.save();
      g.beginPath(); g.rect(bx, by, bw, bh); g.clip();
      for (let y = by; y < by + bh; y += 26) {
        for (let x = bx - 40; x < bx + bw; x += 84) {
          const ox = x + ((y / 26) % 2) * 42;
          g.fillStyle = ["#a85a3c", "#97502f", "#b46844"][(x + y) % 3 === 0 ? 0 : (x + y) % 3 === 1 ? 1 : 2];
          g.fillRect(ox + 2, y + 2, 80, 22);
          ruido(g, 80, 22, ["#8a4526", "#c07850"], 60, 2);
        }
      }
      g.restore();
      g.strokeStyle = "rgba(90,70,48,.5)"; g.lineWidth = 5; g.strokeRect(bx, by, bw, bh);
    }
    const aoReboco = g.createLinearGradient(0, h * 0.5, 0, h);
    aoReboco.addColorStop(0, "rgba(80,60,38,0)");
    aoReboco.addColorStop(1, "rgba(80,60,38,.4)");
    g.fillStyle = aoReboco; g.fillRect(0, h * 0.5, w, h * 0.5);
    g.fillStyle = "rgba(70,54,36,.55)"; g.fillRect(0, h - 60, w, 60); // rodapé sujo
  }, 1024, 1024);
  tex.rebocoNormal = mapaNormal((g, w, h) => {
    ruido(g, w, h, ["#6e6e6e", "#929292", "#808080"], 12000, 3);
    g.fillStyle = "#4a4a4a";
    for (let y = 0; y < h; y += 26) g.fillRect(0, y, w, 3);
  }, 512, 512, 1.7);
  tex.rebocoRug = mapaRugosidade(232, 800);
  // Telha de barro.
  tex.telha = texturaCanvas((g, w, h) => {
    g.fillStyle = "#9a4a2c"; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 64) {
      for (let x = 0; x < w; x += 64) {
        const grad = g.createLinearGradient(x, y, x + 64, y);
        grad.addColorStop(0, "#7c3820"); grad.addColorStop(0.5, "#c46a42"); grad.addColorStop(1, "#7c3820");
        g.fillStyle = grad;
        g.fillRect(x, y, 64, 64);
      }
      g.fillStyle = "rgba(50,20,8,.65)"; g.fillRect(0, y + 56, w, 8);
      g.fillStyle = "rgba(255,190,140,.35)"; g.fillRect(0, y, w, 4);
    }
    ruido(g, w, h, ["#8a4026", "#b45c38", "#6e3018"], 3600, 3);
  });
  tex.telhaNormal = mapaNormal((g, w, h) => {
    for (let x = 0; x < w; x += 32) {
      const grad = g.createLinearGradient(x, 0, x + 32, 0);
      grad.addColorStop(0, "#3a3a3a"); grad.addColorStop(0.5, "#c8c8c8"); grad.addColorStop(1, "#3a3a3a");
      g.fillStyle = grad; g.fillRect(x, 0, 32, h);
    }
    g.fillStyle = "#2a2a2a";
    for (let y = 0; y < h; y += 64) g.fillRect(0, y + 56, w, 8);
  }, 512, 512, 2.4);
  // Concreto gasto (laje, degrau, mureta).
  tex.concreto = texturaCanvas((g, w, h) => {
    g.fillStyle = "#b3aa9c"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#9d9484", "#c4bcae", "#8d8474", "#cfc8ba"], 8000, 3);
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(90,80,64,${0.05 + Math.random() * 0.09})`;
      g.beginPath();
      g.ellipse(Math.random() * w, Math.random() * h, 30 + Math.random() * 120, 18 + Math.random() * 70, Math.random(), 0, 7);
      g.fill();
    }
    g.strokeStyle = "rgba(70,62,50,.55)"; g.lineWidth = 3;
    for (let i = 0; i < 14; i++) { // rachaduras finas
      let x = Math.random() * w, y = Math.random() * h;
      g.beginPath(); g.moveTo(x, y);
      for (let p = 0; p < 6; p++) { x += (Math.random() - 0.5) * 90; y += (Math.random() - 0.5) * 90; g.lineTo(x, y); }
      g.stroke();
    }
    g.strokeStyle = "rgba(80,72,58,.7)"; g.lineWidth = 6;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(w, 0); g.moveTo(0, 0); g.lineTo(0, h); g.stroke();
    // Areia/poeira assentada e escurecimento de contato nas bordas.
    ruido(g, w, h, ["#c9b18a", "#b89a6e", "#d8c49c"], 2600, 2);
    const aoConcreto = g.createLinearGradient(0, h * 0.6, 0, h);
    aoConcreto.addColorStop(0, "rgba(66,54,38,0)");
    aoConcreto.addColorStop(1, "rgba(66,54,38,.3)");
    g.fillStyle = aoConcreto; g.fillRect(0, h * 0.6, w, h * 0.4);
  });
  tex.concretoNormal = mapaNormal((g, w, h) => {
    ruido(g, w, h, ["#707070", "#909090", "#808080"], 12000, 2);
  }, 512, 512, 1.5);
  tex.concretoRug = mapaRugosidade(215, 700);
  // Pedra do muro de contenção.
  tex.pedra = texturaCanvas((g, w, h) => {
    g.fillStyle = "#6e6252"; g.fillRect(0, 0, w, h);
    const rnd = aleatorioSemeado(17);
    for (let y = 0; y < h; y += 86) {
      let x = -30;
      while (x < w) {
        const pw = 90 + rnd() * 130;
        g.fillStyle = ["#8a7c66", "#7a6c58", "#998a70", "#6e6050"][Math.floor(rnd() * 4)];
        g.beginPath();
        g.roundRect(x + 4, y + 4, pw - 8, 78, 16);
        g.fill();
        g.fillStyle = "rgba(255,240,210,.18)";
        g.beginPath(); g.roundRect(x + 10, y + 8, pw - 20, 26, 12); g.fill();
        x += pw;
      }
    }
    ruido(g, w, h, ["#5c5042", "#a2947c"], 4200, 3);
    for (let i = 0; i < 16; i++) { // musgo nos cantos
      g.fillStyle = `rgba(74,110,58,${0.12 + Math.random() * 0.2})`;
      g.beginPath();
      g.ellipse(Math.random() * w, h - Math.random() * 120, 40 + Math.random() * 90, 16 + Math.random() * 40, 0, 0, 7);
      g.fill();
    }
  });
  tex.pedraNormal = mapaNormal((g, w, h) => {
    const rnd = aleatorioSemeado(17);
    g.fillStyle = "#3c3c3c"; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 86) {
      let x = -30;
      while (x < w) {
        const pw = 90 + rnd() * 130;
        const grad = g.createRadialGradient(x + pw / 2, y + 43, 8, x + pw / 2, y + 43, pw / 2);
        grad.addColorStop(0, "#c2c2c2"); grad.addColorStop(1, "#555");
        g.fillStyle = grad;
        g.beginPath(); g.roundRect(x + 4, y + 4, pw - 8, 78, 16); g.fill();
        x += pw;
      }
    }
  }, 512, 512, 2.6);
  // Chão do beco: pedra portuguesa / concreto com juntas.
  tex.beco = texturaCanvas((g, w, h) => {
    g.fillStyle = "#9a8a6e"; g.fillRect(0, 0, w, h); // pedra com areia
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      g.fillStyle = (x + y) % 2 ? "#a6957a" : "#91826a";
      g.fillRect(x * 128, y * 128, 128, 128);
    }
    ruido(g, w, h, ["#766a58", "#a39884", "#6a5f4e"], 9000, 3);
    g.strokeStyle = "rgba(58,50,40,.8)"; g.lineWidth = 6;
    for (let i = 0; i <= 4; i++) {
      g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * 128); g.lineTo(w, i * 128); g.stroke();
    }
  });
  tex.becoNormal = mapaNormal((g, w, h) => {
    ruido(g, w, h, ["#707070", "#909090"], 10000, 2);
    g.fillStyle = "#2e2e2e";
    for (let i = 0; i <= 4; i++) { g.fillRect(i * 128 - 3, 0, 6, h); g.fillRect(0, i * 128 - 3, w, 6); }
  }, 512, 512, 2.0);
  // Asfalto da rua com remendos.
  tex.asfalto = texturaCanvas((g, w, h) => {
    g.fillStyle = "#3c3f45"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#31343a", "#4a4e55", "#2a2d33", "#555a61"], 11000, 2);
    for (let i = 0; i < 12; i++) {
      g.fillStyle = `rgba(24,26,30,${0.16 + Math.random() * 0.2})`;
      g.beginPath();
      g.ellipse(Math.random() * w, Math.random() * h, 50 + Math.random() * 150, 30 + Math.random() * 80, Math.random(), 0, 7);
      g.fill();
    }
    g.strokeStyle = "rgba(18,19,23,.7)"; g.lineWidth = 4;
    for (let i = 0; i < 10; i++) {
      let x = Math.random() * w, y = Math.random() * h;
      g.beginPath(); g.moveTo(x, y);
      for (let p = 0; p < 5; p++) { x += (Math.random() - 0.5) * 140; y += (Math.random() - 0.5) * 60; g.lineTo(x, y); }
      g.stroke();
    }
  });
  tex.asfaltoNormal = mapaNormal((g, w, h) => {
    ruido(g, w, h, ["#6a6a6a", "#969696"], 16000, 2);
  }, 512, 512, 1.8);
  tex.asfaltoRug = mapaRugosidade(190, 600);
  // Campinho: grama gasta com linhas do campo.
  tex.campinho = texturaCanvas((g, w, h) => {
    g.fillStyle = "#4a7c3a"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i % 2 ? "rgba(255,255,220,.06)" : "rgba(20,60,20,.1)";
      g.fillRect(i * w / 8, 0, w / 8, h);
    }
    ruido(g, w, h, ["#3d6b30", "#5c8f46", "#6e9a4a", "#8a7a44"], 14000, 3);
    for (let i = 0; i < 18; i++) { // terra aparecendo
      g.fillStyle = `rgba(138,106,66,${0.14 + Math.random() * 0.22})`;
      g.beginPath();
      g.ellipse(Math.random() * w, Math.random() * h, 24 + Math.random() * 80, 14 + Math.random() * 44, Math.random(), 0, 7);
      g.fill();
    }
    g.strokeStyle = "rgba(250,250,240,.92)"; g.lineWidth = 9;
    g.strokeRect(46, 46, w - 92, h - 92);
    g.beginPath(); g.moveTo(w / 2, 46); g.lineTo(w / 2, h - 46); g.stroke();
    g.beginPath(); g.arc(w / 2, h / 2, 92, 0, 7); g.stroke();
    g.strokeRect(46, h / 2 - 130, 130, 260);
    g.strokeRect(w - 176, h / 2 - 130, 130, 260);
  }, 1024, 768);
  // Toldo listrado (mercadinho, bar, banca).
  tex.toldo = texturaCanvas((g, w, h) => {
    for (let x = 0; x < w; x += 64) {
      g.fillStyle = (x / 64) % 2 ? "#f2ead8" : "#c93b3b";
      g.fillRect(x, 0, 64, h);
    }
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(255,255,255,.22)");
    grad.addColorStop(1, "rgba(60,30,10,.3)");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#d8cbb2", "#a83232"], 1200, 3);
  }, 512, 256);
  return tex;
}

function materiaisFavela(tex, texBase) {
  const std = (map, extra = {}) => new THREE.MeshStandardMaterial({
    map, roughness: 0.94, metalness: 0.02, envMapIntensity: 0.38, ...extra,
  });
  const mats = {};
  CORES_CASAS.forEach((cor, i) => {
    mats[`casa-${i}`] = std(tex.reboco, {
      color: cor, normalMap: tex.rebocoNormal, roughnessMap: tex.rebocoRug,
      roughness: 1, normalScale: new THREE.Vector2(0.55, 0.55),
    });
  });
  Object.assign(mats, {
    "laje-favela": std(tex.concreto, {
      normalMap: tex.concretoNormal, roughnessMap: tex.concretoRug, roughness: 1,
    }),
    mureta: std(tex.reboco, { color: 0xe8dcc4, normalMap: tex.rebocoNormal }),
    telhado: std(tex.telha, {
      normalMap: tex.telhaNormal, normalScale: new THREE.Vector2(0.9, 0.9),
      envMapIntensity: 0.5,
    }),
    "muro-contencao": std(tex.pedra, {
      normalMap: tex.pedraNormal, normalScale: new THREE.Vector2(0.95, 0.95),
    }),
    "degrau-favela": std(tex.concreto, {
      color: 0xcfc4ae, normalMap: tex.concretoNormal, roughnessMap: tex.concretoRug,
      roughness: 1,
    }),
    "caixa-dagua": std(null, {
      color: 0x2470c8, roughness: 0.34, metalness: 0.05, envMapIntensity: 0.9,
    }),
    loja: std(tex.reboco, {
      color: 0xf2d492, normalMap: tex.rebocoNormal, roughnessMap: tex.rebocoRug,
      roughness: 1,
    }),
    marquise: std(tex.toldo, { roughness: 0.85, envMapIntensity: 0.3 }),
    "balcao-favela": std(texBase.madeira, {
      normalMap: texBase.madeiraNormal, envMapIntensity: 0.6,
    }),
    "mesa-bar": std(null, { color: 0xf0f0ea, roughness: 0.42, envMapIntensity: 0.8 }),
    banca: std(texBase.madeira, { color: 0xb08a5a, normalMap: texBase.madeiraNormal }),
    carro: std(null, {
      color: 0xb03a30, roughness: 0.24, metalness: 0.55, envMapIntensity: 1.5,
    }),
    moto: std(null, { color: 0x24262c, roughness: 0.38, metalness: 0.7, envMapIntensity: 1.1 }),
    "caixa-favela": std(texBase.caixa, {
      normalMap: texBase.caixaNormal, roughness: 1, envMapIntensity: 0.18,
    }),
    tonel: std(texBase.metal, {
      color: 0x3a6ea8, metalness: 0.75, envMapIntensity: 1.1,
    }),
    "muro-baixo": std(tex.concreto, { normalMap: tex.concretoNormal }),
    poste: std(tex.concreto, { color: 0x9a9284, normalMap: tex.concretoNormal }),
    arvore: std(texBase.madeira, { color: 0x6e4f30, normalMap: texBase.madeiraNormal }),
  });
  return mats;
}

function construirFavela() {
  const tex = criarTexturasFavela();
  const texBase = criarTexturas();
  const mats = materiaisFavela(tex, texBase);
  const grupo = new THREE.Group();

  // Caixas do mapa fundidas por tipo (poucos draw calls).
  const porTipo = new Map();
  for (const c of Favela.CAIXAS) {
    if (c.tipo === "limite") continue;
    if (!porTipo.has(c.tipo)) porTipo.set(c.tipo, []);
    porTipo.get(c.tipo).push(c);
  }
  for (const [tipo, caixas] of porTipo) {
    const mesh = new THREE.Mesh(
      geometriaFundida(caixas, tipo.startsWith("casa-") ? 3.1 : 2.6),
      mats[tipo] || mats.mureta);
    mesh.castShadow = tipo !== "degrau-favela";
    mesh.receiveShadow = true;
    grupo.add(mesh);
  }

  // Chão dos terraços (becos) e da rua/pracinha.
  const matBeco = new THREE.MeshStandardMaterial({
    map: tex.beco, normalMap: tex.becoNormal, roughness: 0.96, envMapIntensity: 0.3,
  });
  const lajesSolo = [];
  Favela.BANDAS.forEach((banda, i) => {
    if (i === 0) lajesSolo.push({ x: -7, z: (banda.z1 + banda.z2) / 2, w: 34, d: banda.z2 - banda.z1, y0: banda.y - 0.55, y1: banda.y });
    else if (i === 1) {
      lajesSolo.push({ x: -7, z: (banda.z1 + banda.z2) / 2, w: 34, d: banda.z2 - banda.z1, y0: banda.y - 0.55, y1: banda.y });
      lajesSolo.push({ x: 17, z: 0, w: 14, d: 4, y0: banda.y - 0.55, y1: banda.y });
    } else {
      lajesSolo.push({ x: 0, z: (banda.z1 + banda.z2) / 2, w: 48, d: banda.z2 - banda.z1, y0: banda.y - 0.55, y1: banda.y });
    }
  });
  const soloTerracos = new THREE.Mesh(geometriaFundida(lajesSolo, 2.6), matBeco);
  soloTerracos.receiveShadow = true;
  grupo.add(soloTerracos);

  const chaoPlano = (x, z, w, d, y, material) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    grupo.add(m);
    return m;
  };
  // Base de terra sob tudo + rua de asfalto com calçada e faixas.
  chaoPlano(0, -1, 220, 180, -0.08, new THREE.MeshStandardMaterial({
    color: 0x6e5a44, roughness: 1,
  }));
  const texRua = tex.asfalto.clone();
  texRua.repeat.set(16, 2.4); texRua.needsUpdate = true;
  const texRuaN = tex.asfaltoNormal.clone();
  texRuaN.repeat.set(16, 2.4); texRuaN.needsUpdate = true;
  chaoPlano(0, 15.5, 48, 7, 0.01, new THREE.MeshStandardMaterial({
    map: texRua, normalMap: texRuaN, roughnessMap: tex.asfaltoRug,
    roughness: 1, envMapIntensity: 0.55,
  }));
  const faixa = (x, z, w, d, cor = 0xf2e8c8) => chaoPlano(x, z, w, d, 0.025,
    new THREE.MeshStandardMaterial({ color: cor, roughness: 0.8 }));
  for (let x = -22; x <= 22; x += 4) faixa(x, 15.5, 2.1, 0.18);
  faixa(0, 12.45, 48, 0.9, 0x9a9284);   // calçada norte
  faixa(0, 18.55, 48, 0.9, 0x9a9284);   // calçada sul
  // Pracinha: concreto em volta e campinho no meio.
  const texPraca = tex.beco.clone();
  texPraca.repeat.set(5, 4); texPraca.needsUpdate = true;
  chaoPlano(17, 7, 14, 10, 0.012, new THREE.MeshStandardMaterial({
    map: texPraca, normalMap: tex.becoNormal, roughness: 0.96, envMapIntensity: 0.3,
  }));
  const campinho = chaoPlano(17.4, 7.2, 10.6, 7.4, 0.03, new THREE.MeshStandardMaterial({
    map: tex.campinho, roughness: 1, envMapIntensity: 0.22,
  }));
  campinho.rotation.z = Math.PI / 2;

  construirCeuFavela(grupo);
  construirDecoracaoFavela(grupo, tex, texBase);
  cena.add(grupo);
}

// Céu de fim de tarde: degradê dourado, sol baixo no oeste, nuvens
// rosadas, morros e casas vizinhas em volta do cenário.
function construirCeuFavela(grupo) {
  const rnd = aleatorioSemeado(777);
  const texCeu = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    // Céu clássico das referências: azul natural em cima, horizonte
    // arenoso/dourado embaixo.
    grad.addColorStop(0, "#3f83c4");
    grad.addColorStop(0.34, "#79aed8");
    grad.addColorStop(0.58, "#bcd6ea");
    grad.addColorStop(0.8, "#e8e0c8");
    grad.addColorStop(1, "#f2e2bc");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) { // nuvens brancas de dia
      g.fillStyle = `rgba(255,255,255,${0.2 + rnd() * 0.4})`;
      g.beginPath();
      g.ellipse(rnd() * w, h * 0.3 + rnd() * h * 0.5, 60 + rnd() * 190, 7 + rnd() * 16, 0, 0, 7);
      g.fill();
    }
  }, 1024, 512);
  const ceu = new THREE.Mesh(new THREE.SphereGeometry(230, 28, 16),
    new THREE.MeshBasicMaterial({ map: texCeu, side: THREE.BackSide, fog: false }));
  grupo.add(ceu);
  // Sol baixo no oeste + halo.
  const sol = new THREE.Mesh(new THREE.CircleGeometry(8, 36),
    new THREE.MeshBasicMaterial({ color: 0xffe3a3, fog: false }));
  sol.position.set(-150, 120, -60);
  sol.lookAt(0, 6, 0);
  grupo.add(sol);
  const haloSol = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texturaHalo(), color: 0xffb35c, transparent: true, opacity: 0.85,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  haloSol.position.copy(sol.position);
  haloSol.scale.set(70, 70, 1);
  grupo.add(haloSol);
  // Morros vizinhos (cones achatados em tons de entardecer).
  const matMorro = new THREE.MeshStandardMaterial({
    color: 0x4a5a52, roughness: 1, envMapIntensity: 0.15,
  });
  const matMorroLonge = new THREE.MeshStandardMaterial({
    color: 0x5a5a7a, roughness: 1, envMapIntensity: 0.1,
  });
  for (const [x, z, r, alt, longe] of [
    [-95, -80, 85, 46, 1], [30, -115, 110, 55, 1], [115, -55, 80, 40, 1],
    [-120, 25, 90, 38, 0], [125, 40, 95, 34, 0], [-40, 120, 120, 30, 1],
    [80, 115, 100, 26, 1],
  ]) {
    const morro = new THREE.Mesh(new THREE.ConeGeometry(r, alt, 24), longe ? matMorroLonge : matMorro);
    morro.position.set(x, alt / 2 - 3, z);
    morro.scale.z = 0.72;
    grupo.add(morro);
  }
  // Casas vizinhas fora dos limites (a comunidade continua).
  const vizinhas = [];
  for (let i = 0; i < 130; i++) {
    const lado = i % 4;
    let x, z;
    if (lado === 0) { x = -70 + rnd() * 140; z = 26 + rnd() * 30; }
    else if (lado === 1) { x = -70 + rnd() * 140; z = -34 - rnd() * 26; }
    else if (lado === 2) { x = -34 - rnd() * 30; z = -28 + rnd() * 62; }
    else { x = 34 + rnd() * 30; z = -28 + rnd() * 62; }
    const yBase = Math.max(0, (-z - 18) * 0.16) + rnd() * 2;
    vizinhas.push({
      x, z, w: 4 + rnd() * 5, d: 4 + rnd() * 4,
      y0: yBase - 2, y1: yBase + 2.6 + rnd() * 3.4,
      cor: CORES_CASAS[Math.floor(rnd() * CORES_CASAS.length)],
    });
  }
  const geoViz = geometriaFundida(vizinhas, 3.1);
  // Cor por casa via vertex colors aproximadas: um material só, tons no mapa.
  const casasViz = new THREE.Mesh(geoViz, new THREE.MeshStandardMaterial({
    color: 0xcbb59a, roughness: 1, envMapIntensity: 0.2,
  }));
  grupo.add(casasViz);
  const telhadosViz = vizinhas.map((c) => ({
    x: c.x, z: c.z, w: c.w + 0.3, d: c.d + 0.3, y0: c.y1, y1: c.y1 + 0.5,
  }));
  grupo.add(new THREE.Mesh(geometriaFundida(telhadosViz, 2.6),
    new THREE.MeshStandardMaterial({ color: 0x8a4a30, roughness: 1 })));
}

// Decoração da comunidade: janelas, portas, grafite, varais, fios,
// antenas, pipas, mercadinho, bar, campinho, moto, plantas.
function construirDecoracaoFavela(grupo, tex, texBase) {
  grupoDetalhes = new THREE.Group();
  grupoUltra = new THREE.Group();
  grupoDetalhes.add(grupoUltra);
  grupo.add(grupoDetalhes);
  const rnd = aleatorioSemeado(4242);
  const matEscuro = new THREE.MeshStandardMaterial({
    color: 0x2b3038, roughness: 0.4, metalness: 0.7, envMapIntensity: 0.9,
  });
  const matBranco = new THREE.MeshStandardMaterial({ color: 0xf4f0e6, roughness: 0.55 });

  // Janelas e portas nas fachadas sul das casas (pro beco).
  const janelasAcesas = [], janelasApagadas = [], portas = [], molduras = [], toldinhos = [];
  for (const c of Favela.CASAS) {
    const zF = c.z + c.d / 2 + 0.035;
    const andares = c.y1 - c.y0 > 4 ? [c.y0 + 1.75, c.y0 + 4.35] : [c.y0 + 1.75];
    for (const yJ of andares) {
      const nJ = Math.max(1, Math.floor(c.w / 1.7));
      for (let i = 0; i < nJ; i++) {
        const x = c.x - c.w / 2 + (i + 0.5) * (c.w / nJ);
        const t = { x, y: yJ, z: zF };
        (rnd() < 0.42 ? janelasAcesas : janelasApagadas).push(t);
        molduras.push({ x, y: yJ, z: zF - 0.012 });
        if (rnd() < 0.3)
          toldinhos.push({ x, y: yJ + 0.72, z: zF + 0.3, rx: -0.5 });
      }
    }
    const xPorta = c.x + (rnd() - 0.5) * Math.max(0, c.w - 1.6);
    portas.push({
      x: xPorta, y: c.y0 + 1.06, z: zF,
      cor: CORES_CASAS[Math.floor(rnd() * CORES_CASAS.length)],
    });
    molduras.push({ x: xPorta, y: c.y0 + 1.06, z: zF - 0.012, sy: 1.9, sx: 1.25 });
  }
  grupoDetalhes.add(instanciar(new THREE.PlaneGeometry(0.92, 1.14), matBranco, molduras));
  grupoDetalhes.add(instanciar(new THREE.PlaneGeometry(0.8, 1.02),
    new THREE.MeshStandardMaterial({
      color: 0xffd9a0, emissive: 0xffb35c, emissiveIntensity: 1.5, roughness: 0.3,
    }), janelasAcesas));
  grupoDetalhes.add(instanciar(new THREE.PlaneGeometry(0.8, 1.02),
    new THREE.MeshPhysicalMaterial({
      color: 0x3a4a5e, roughness: 0.08, metalness: 0.5, envMapIntensity: 1.9,
    }), janelasApagadas));
  grupoDetalhes.add(instanciar(new THREE.PlaneGeometry(0.94, 2.12),
    new THREE.MeshStandardMaterial({ roughness: 0.6, envMapIntensity: 0.4 }), portas));
  grupoDetalhes.add(instanciar(new THREE.BoxGeometry(1.15, 0.06, 0.72),
    new THREE.MeshStandardMaterial({ map: tex.toldo, roughness: 0.85 }), toldinhos, true));

  // Grafite colorido nos muros de contenção e paredes laterais.
  const grafites = [0, 1, 2].map((v) => texturaCanvas((g, w, h) => {
    g.clearRect(0, 0, w, h);
    const cores = [["#ff5b8a", "#ffd166", "#4dd0e1"], ["#7ac74f", "#ff8c42", "#e56aa0"],
      ["#4d6fe5", "#ffd166", "#ff5b4d"]][v];
    const r = aleatorioSemeado(90 + v * 31);
    for (let i = 0; i < 7; i++) {
      g.fillStyle = cores[i % 3];
      g.globalAlpha = 0.82;
      g.beginPath();
      g.ellipse(70 + r() * (w - 140), 60 + r() * (h - 120), 44 + r() * 90, 30 + r() * 60, r() * 3, 0, 7);
      g.fill();
    }
    g.globalAlpha = 1;
    g.strokeStyle = "rgba(20,16,30,.85)"; g.lineWidth = 10; g.lineCap = "round";
    g.beginPath();
    let x = 40, y = h * 0.62;
    g.moveTo(x, y);
    while (x < w - 60) {
      x += 46 + r() * 40;
      g.quadraticCurveTo(x - 30, y - 90 + r() * 150, x, y + (r() - 0.5) * 60);
    }
    g.stroke();
    g.fillStyle = "#fff";
    g.font = "900 54px system-ui";
    g.fillText(["PAZ ✌", "COMUNIDADE", "MORRO VIVO"][v], 44, 72);
  }, 512, 320));
  grafites.forEach((t) => { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; });
  const posGrafite = [
    [-13, 0.72, 12.24, 0], [7.4, 0.72, 12.24, 0], [-13, 2.1, 5.24, 0],
    [7.4, 3.5, -1.76, 0], [-13, 4.9, -8.76, 0], [13, 6.3, -15.76, 0],
    [10.24, 1.5, 6, Math.PI / 2], [-20, 3.5, -1.76, 0],
  ];
  posGrafite.forEach(([x, y, z, ry], i) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.28),
      new THREE.MeshStandardMaterial({
        map: grafites[i % 3], transparent: true, roughness: 0.92,
        polygonOffset: true, polygonOffsetFactor: -1,
      }));
    m.position.set(x, y, z);
    m.rotation.y = ry;
    grupoDetalhes.add(m);
  });

  // Placas do mercadinho, do bar e do campinho.
  const placa = (texto, fundo, corTexto, x, y, z, w = 5.4) => {
    const t = texturaCanvas((g, cw, ch) => {
      g.fillStyle = fundo; g.fillRect(0, 0, cw, ch);
      g.strokeStyle = corTexto; g.lineWidth = 8; g.strokeRect(10, 10, cw - 20, ch - 20);
      g.fillStyle = corTexto;
      g.font = "900 62px system-ui";
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(texto, cw / 2, ch / 2 + 2);
    }, 768, 160);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 160 / 768),
      new THREE.MeshStandardMaterial({
        map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.34, roughness: 0.6,
      }));
    m.position.set(x, y, z);
    grupoDetalhes.add(m);
  };
  placa("MERCADINHO DA ESQUINA", "#14532d", "#ffe9a0", -11.9, 3.55, 16.06, 6.6);
  placa("BAR DO ZÉ 🍻", "#7a2a1a", "#ffd9a0", 7.7, 3.3, 15.66, 5.2);
  placa("CAMPINHO ⚽", "#1d4c47", "#d8fbff", 17, 2.9, 1.74, 4.4);
  placa("BECO DAS FLORES 🌺", "#5e2a5e", "#ffd9ec", -7, 3.4, 12.24, 4.6);

  // Mercadinho: engradados de fruta e freezer na frente.
  const frutas = [];
  for (let i = 0; i < 5; i++) {
    const cx = -14.2 + i * 1.35;
    grupoDetalhes.add(meshFundido([
      { geo: new THREE.BoxGeometry(1.25, 0.55, 0.9), x: cx, y: 0.28, z: 16.9 },
    ], new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.9 }), true));
    for (let f = 0; f < 7; f++)
      frutas.push({
        x: cx - 0.42 + (f % 3) * 0.42, y: 0.68 + Math.floor(f / 3) * 0.2,
        z: 16.72 + (f % 2) * 0.34,
        cor: [0xf28c28, 0xe5484d, 0xf2d13c, 0x7ac74f, 0xe56aa0][i],
      });
  }
  grupoDetalhes.add(instanciar(new THREE.SphereGeometry(0.17, 12, 10),
    new THREE.MeshStandardMaterial({ roughness: 0.45, envMapIntensity: 0.6 }), frutas, true));
  grupoDetalhes.add(meshFundido([
    { geo: new THREE.BoxGeometry(1.7, 1.05, 0.85), x: -8.7, y: 0.53, z: 16.6 },
  ], new THREE.MeshStandardMaterial({
    color: 0xd8ecf4, roughness: 0.25, metalness: 0.3, envMapIntensity: 1.1,
  }), true));

  // Bar: guarda-sóis, garrafas e cadeiras nas mesas.
  const guardaSois = [], garrafas = [], cadeirasBar = [];
  for (const [x, z] of [[5.9, 16.9], [7.7, 17.1], [9.5, 16.9]]) {
    guardaSois.push({ x, y: 2.35, z });
    grupoDetalhes.add(tuboEntre({ x, y: 0.7, z }, { x, y: 2.35, z }, 0.03, matEscuro));
    for (let b = 0; b < 3; b++)
      garrafas.push({ x: x - 0.25 + b * 0.25, y: 0.95, z: z + (b % 2 ? 0.18 : -0.15) });
    cadeirasBar.push({ x: x - 0.85, y: 0.45, z, ry: Math.PI / 2 });
    cadeirasBar.push({ x: x + 0.85, y: 0.45, z, ry: -Math.PI / 2 });
  }
  grupoDetalhes.add(instanciar(new THREE.ConeGeometry(1.55, 0.5, 14),
    new THREE.MeshStandardMaterial({ map: tex.toldo, roughness: 0.85, side: THREE.DoubleSide }),
    guardaSois, true));
  grupoDetalhes.add(instanciar(new THREE.CylinderGeometry(0.045, 0.05, 0.3, 10),
    new THREE.MeshPhysicalMaterial({
      color: 0x7a4a1a, roughness: 0.1, metalness: 0.1, envMapIntensity: 1.6,
    }), garrafas));
  grupoDetalhes.add(instanciar(new THREE.BoxGeometry(0.5, 0.9, 0.5),
    new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.5 }), cadeirasBar, true));

  // Carros e motos: rodas, vidros e faróis sobre as caixas de colisão.
  const rodas = [], vidrosCarro = [], farois = [];
  for (const [cx, cz] of [[-2.5, 17.6], [13.5, 17.7]]) {
    for (const [dx, dz] of [[-1.45, -0.82], [1.45, -0.82], [-1.45, 0.82], [1.45, 0.82]])
      rodas.push({ x: cx + dx, y: 0.34, z: cz + dz, rx: Math.PI / 2 });
    vidrosCarro.push({ x: cx - 0.15, y: 1.62, z: cz });
    farois.push({ x: cx + 2.16, y: 0.78, z: cz - 0.55 });
    farois.push({ x: cx + 2.16, y: 0.78, z: cz + 0.55 });
  }
  grupoDetalhes.add(instanciar(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 18),
    matEscuro, rodas, true));
  grupoDetalhes.add(instanciar(new THREE.BoxGeometry(2.1, 0.62, 1.66),
    new THREE.MeshPhysicalMaterial({
      color: 0x2a3a4e, roughness: 0.06, metalness: 0.5, envMapIntensity: 2.0,
    }), vidrosCarro, true));
  grupoDetalhes.add(instanciar(new THREE.SphereGeometry(0.11, 10, 8),
    new THREE.MeshStandardMaterial({
      color: 0xfff2cf, emissive: 0xffd9a0, emissiveIntensity: 1.6, roughness: 0.3,
    }), farois));
  for (const [mx, mz] of [[20.5, 15.2], [-21.5, 14.6]]) {
    grupoDetalhes.add(meshFundido([
      { geo: new THREE.TorusGeometry(0.32, 0.09, 10, 20), x: mx, y: 0.34, z: mz - 0.78, ry: Math.PI / 2 },
      { geo: new THREE.TorusGeometry(0.32, 0.09, 10, 20), x: mx, y: 0.34, z: mz + 0.78, ry: Math.PI / 2 },
      { geo: new THREE.BoxGeometry(0.34, 0.3, 1.15), x: mx, y: 0.78, z: mz },
      { geo: new THREE.BoxGeometry(0.3, 0.16, 0.62), x: mx, y: 1.02, z: mz - 0.28 },
    ], matEscuro, true));
  }

  // Campinho: traves, tabela de basquete e bancos.
  const matTrave = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.4 });
  for (const gx of [12.6, 22.2]) {
    grupoDetalhes.add(tuboEntre({ x: gx, y: 0, z: 5.2 }, { x: gx, y: 2.1, z: 5.2 }, 0.055, matTrave));
    grupoDetalhes.add(tuboEntre({ x: gx, y: 0, z: 9.2 }, { x: gx, y: 2.1, z: 9.2 }, 0.055, matTrave));
    grupoDetalhes.add(tuboEntre({ x: gx, y: 2.1, z: 5.2 }, { x: gx, y: 2.1, z: 9.2 }, 0.055, matTrave));
  }
  grupoDetalhes.add(tuboEntre({ x: 22.9, y: 0, z: 3.2 }, { x: 22.9, y: 3.5, z: 3.2 }, 0.06, matEscuro));
  grupoDetalhes.add(meshFundido([
    { geo: new THREE.BoxGeometry(0.08, 1.05, 1.7), x: 22.75, y: 3.55, z: 3.2 },
  ], matBranco, true));
  const aro = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.03, 8, 22),
    new THREE.MeshStandardMaterial({ color: 0xe07a3f, roughness: 0.4, metalness: 0.6 }));
  aro.position.set(22.35, 3.15, 3.2);
  aro.rotation.x = Math.PI / 2;
  grupoDetalhes.add(aro);
  for (const [x, z] of [[13.4, 11.3], [20.6, 11.3], [13.4, 3.1]]) {
    grupoDetalhes.add(meshFundido([
      { geo: new THREE.BoxGeometry(2.2, 0.12, 0.55), x, y: 0.48, z },
      { geo: new THREE.BoxGeometry(2.2, 0.5, 0.1), x, y: 0.85, z: z + 0.28 },
      { geo: new THREE.BoxGeometry(0.14, 0.48, 0.5), x: x - 0.95, y: 0.24, z },
      { geo: new THREE.BoxGeometry(0.14, 0.48, 0.5), x: x + 0.95, y: 0.24, z },
    ], new THREE.MeshStandardMaterial({
      map: texBase.madeira, color: 0xa87a4e, roughness: 0.85,
    }), true));
  }

  // Árvores e plantas: copas em esferas achatadas + vasos nos becos.
  const copas = [], vasos = [], folhasVaso = [];
  for (const c of Favela.CAIXAS.filter((c) => c.tipo === "arvore")) {
    for (let i = 0; i < 5; i++)
      copas.push({
        x: c.x + (rnd() - 0.5) * 1.7, y: c.y1 + 0.5 + rnd() * 1.1,
        z: c.z + (rnd() - 0.5) * 1.7, s: 0.85 + rnd() * 0.75, sy: 0.72,
        cor: [0x3d7a3a, 0x4a8f42, 0x2e6630, 0x5ca24e][i % 4],
      });
  }
  for (const [x, z] of [[-20.8, 11.2], [-3.4, 11.2], [8.8, 4.2], [-20.8, -3.8],
    [9.2, -10.8], [-3.2, -17.9], [20.8, 12.8], [-14.8, 17.9]]) {
    const y = Favela.alturaSolo(x, z);
    vasos.push({ x, y: y + 0.26, z });
    for (let i = 0; i < 4; i++)
      folhasVaso.push({
        x: x + (rnd() - 0.5) * 0.55, y: y + 0.85 + rnd() * 0.4,
        z: z + (rnd() - 0.5) * 0.55, s: 0.42 + rnd() * 0.3, sy: 0.8,
        cor: [0x3d7a3a, 0x5ca24e, 0xe56aa0][i % 3],
      });
  }
  const matFolha = new THREE.MeshStandardMaterial({ roughness: 0.95, envMapIntensity: 0.25 });
  grupoDetalhes.add(instanciar(new THREE.SphereGeometry(1, 14, 11), matFolha, copas, true));
  grupoDetalhes.add(instanciar(new THREE.SphereGeometry(1, 12, 9), matFolha, folhasVaso, true));
  grupoDetalhes.add(instanciar(new THREE.CylinderGeometry(0.34, 0.26, 0.52, 14),
    new THREE.MeshStandardMaterial({ color: 0xa85a3c, roughness: 0.9 }), vasos, true));

  // Postes com braço e lâmpada acesa (o fim de tarde pede luz).
  const lampadas = [];
  for (const [x, z] of Favela.POSTES) {
    const y = Favela.alturaSolo(x, z);
    grupoDetalhes.add(tuboEntre({ x, y: y + 5.35, z }, { x: x + 0.9, y: y + 5.55, z }, 0.045, matEscuro));
    lampadas.push({ x: x + 0.95, y: y + 5.5, z });
  }
  grupoDetalhes.add(instanciar(new THREE.SphereGeometry(0.16, 12, 10),
    new THREE.MeshStandardMaterial({
      color: 0xfff2cf, emissive: 0xffc46b, emissiveIntensity: 3.0, roughness: 0.4,
    }), lampadas));

  // Antenas e tampas das caixas d'água nas lajes.
  const antenas = [], tampas = [];
  for (const c of Favela.CASAS) {
    if (c.caixaDagua)
      tampas.push({ x: c.caixaDagua.x, y: c.caixaDagua.y + 1.12, z: c.caixaDagua.z });
    if (rnd() < 0.62)
      antenas.push({
        x: c.x + (rnd() - 0.5) * (c.w - 1), y: c.yLaje + 1.05,
        z: c.z + (rnd() - 0.5) * (c.d - 1), ry: rnd() * Math.PI,
      });
  }
  grupoDetalhes.add(instanciar(new THREE.CylinderGeometry(0.62, 0.62, 0.14, 18),
    new THREE.MeshStandardMaterial({ color: 0x1c5a9e, roughness: 0.4, envMapIntensity: 0.8 }),
    tampas, true));
  const geoAntena = new THREE.CylinderGeometry(0.018, 0.018, 2.1, 6);
  grupoUltra.add(instanciar(geoAntena, matEscuro, antenas));
  grupoUltra.add(instanciar(new THREE.BoxGeometry(0.95, 0.035, 0.035), matEscuro,
    antenas.map((a) => ({ ...a, y: a.y + 0.82 }))));
  grupoUltra.add(instanciar(new THREE.BoxGeometry(0.7, 0.035, 0.035), matEscuro,
    antenas.map((a) => ({ ...a, y: a.y + 0.45 }))));

  // Fios entre os postes da rua e subindo o morro (curva em 3 trechos).
  const matFio = new THREE.MeshBasicMaterial({ color: 0x1c1a22 });
  const fio = (a, b, queda = 0.85) => {
    let anterior = a;
    for (let i = 1; i <= 3; i++) {
      const t = i / 3;
      const ponto = {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t - Math.sin(t * Math.PI) * queda,
        z: a.z + (b.z - a.z) * t,
      };
      const tubo = tuboEntre(anterior, ponto, 0.022, matFio);
      tubo.castShadow = false;
      grupoUltra.add(tubo);
      anterior = ponto;
    }
  };
  const toposPostes = Favela.POSTES.map(([x, z]) => ({
    x, y: Favela.alturaSolo(x, z) + 5.45, z,
  }));
  for (let i = 0; i < 5; i++) fio(toposPostes[i], toposPostes[i + 1]);
  fio(toposPostes[5], toposPostes[7]);
  fio(toposPostes[0], toposPostes[8], 1.1);
  fio(toposPostes[8], toposPostes[9], 1.1);
  fio(toposPostes[9], toposPostes[10], 1.1);
  fio(toposPostes[10], toposPostes[12], 1.1);
  fio(toposPostes[13], toposPostes[9], 1.0);
  fio(toposPostes[6], toposPostes[13], 1.0);

  // Varais com roupa colorida atravessando os becos.
  const roupas = [];
  const varais = [
    [-18.2, 4.6, 8.6, -15.8, 4.9, 8.6], [-8.2, 6.2, 1.6, -5.8, 6.5, 1.6],
    [1.8, 7.6, -5.4, 4.2, 7.9, -5.4], [-18.2, 9.0, -12.4, -15.8, 9.3, -12.4],
    [15.8, 8.8, -12.4, 18.2, 9.1, -12.4], [-8.2, 10.4, -19.2, -5.8, 10.7, -19.2],
    [4.6, 3.2, 13.8, 7.6, 3.4, 13.8],
  ];
  for (const [x1, y1, z1, x2, y2, z2] of varais) {
    fio({ x: x1, y: y1, z: z1 }, { x: x2, y: y2, z: z2 }, 0.32);
    for (let i = 0; i < 5; i++) {
      const t = 0.14 + i * 0.18;
      roupas.push({
        x: x1 + (x2 - x1) * t,
        y: y1 + (y2 - y1) * t - Math.sin(t * Math.PI) * 0.32 - 0.42,
        z: z1 + (z2 - z1) * t,
        ry: Math.atan2(x2 - x1, z2 - z1) + Math.PI / 2,
        cor: [0xf2f2f2, 0xe5484d, 0x2f7fd0, 0xf2d13c, 0x52b788, 0xe56aa0][(i + roupas.length) % 6],
      });
    }
  }
  grupoUltra.add(instanciar(new THREE.PlaneGeometry(0.52, 0.78),
    new THREE.MeshStandardMaterial({
      roughness: 0.95, side: THREE.DoubleSide, envMapIntensity: 0.3,
    }), roupas, true));

  // Clima da referência de dia: palmeiras na pracinha/rua, pilhas de
  // caixas de madeira e tonéis enferrujados encostados nas bordas
  // (decoração fundida/instanciada, fora das rotas — sem colisão nova).
  const troncos = [], folhasPalmeira = [], cocos = [];
  for (const [px, pz, inclina] of [
    [10.9, 2.9, 0.16], [23.1, 11.1, -0.2], [-21.6, 18.7, 0.24], [21.6, 18.7, -0.14],
  ]) {
    let x = px, y = 0;
    for (let i = 0; i < 6; i++) {
      troncos.push({
        geo: new THREE.CylinderGeometry(0.17 - i * 0.014, 0.2 - i * 0.014, 1.05, 9),
        x, y: y + 0.52, z: pz, rz: inclina,
      });
      x += Math.sin(inclina) * 1.0; y += Math.cos(inclina) * 1.0;
    }
    for (let i = 0; i < 11; i++) {
      const ang = (i / 11) * Math.PI * 2 + px;
      folhasPalmeira.push({
        geo: new THREE.PlaneGeometry(3.1, 0.55),
        x: x + Math.cos(ang) * 1.35, y: y + 0.42 - (i % 3) * 0.13,
        z: pz + Math.sin(ang) * 1.35,
        ry: -ang, rz: 0.5 + (i % 3) * 0.16,
      });
    }
    for (let i = 0; i < 5; i++)
      cocos.push({
        geo: new THREE.SphereGeometry(0.14, 10, 8),
        x: x + Math.cos(i * 1.7) * 0.3, y: y - 0.12, z: pz + Math.sin(i * 1.7) * 0.3,
      });
  }
  grupoDetalhes.add(meshFundido(troncos, new THREE.MeshStandardMaterial({
    map: texBase.madeira, color: 0x9a7a52, roughness: 1,
    normalMap: texBase.madeiraNormal,
  }), true));
  grupoDetalhes.add(meshFundido(folhasPalmeira, new THREE.MeshStandardMaterial({
    color: 0x3e7d34, roughness: 0.9, side: THREE.DoubleSide, envMapIntensity: 0.35,
  }), true));
  grupoDetalhes.add(meshFundido(cocos, new THREE.MeshStandardMaterial({
    color: 0x6e8f3a, roughness: 0.8,
  })));
  const caixasDecor = [], toneisDecor = [];
  for (const [cx, cz] of [[11.2, 11.4], [22.8, 3.1], [-19.5, 12.6], [8.6, 18.6], [-4.2, 18.6]]) {
    caixasDecor.push(
      { geo: new THREE.BoxGeometry(1.15, 1.15, 1.15), x: cx, y: 0.58, z: cz, ry: cx * 0.13 },
      { geo: new THREE.BoxGeometry(0.95, 0.95, 0.95), x: cx + 0.1, y: 1.63, z: cz, ry: cx * 0.13 + 0.4 },
      { geo: new THREE.BoxGeometry(0.9, 0.9, 0.9), x: cx + 1.15, y: 0.45, z: cz + 0.2, ry: 0.3 });
    toneisDecor.push(
      { geo: new THREE.CylinderGeometry(0.34, 0.34, 0.95, 16), x: cx - 1.05, y: 0.48, z: cz + 0.15 },
      { geo: new THREE.TorusGeometry(0.345, 0.025, 8, 20), x: cx - 1.05, y: 0.72, z: cz + 0.15, rx: Math.PI / 2 },
      { geo: new THREE.TorusGeometry(0.345, 0.025, 8, 20), x: cx - 1.05, y: 0.26, z: cz + 0.15, rx: Math.PI / 2 });
  }
  grupoDetalhes.add(meshFundido(caixasDecor, new THREE.MeshStandardMaterial({
    map: texBase.caixa, normalMap: texBase.caixaNormal, roughness: 1,
    envMapIntensity: 0.25,
  }), true));
  grupoDetalhes.add(meshFundido(toneisDecor, new THREE.MeshStandardMaterial({
    map: texBase.metal, color: 0x7a5a44, roughness: 0.62, metalness: 0.72,
    envMapIntensity: 0.9,
  }), true));
  // Bandeira vermelha de tecido pendurada sobre a rua.
  const bandeira = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.7, 8, 4),
    new THREE.MeshStandardMaterial({
      color: 0xb02a2a, roughness: 0.92, side: THREE.DoubleSide,
      envMapIntensity: 0.3,
    }));
  bandeira.position.set(-12.5, 3.6, 18.75);
  bandeira.castShadow = true;
  grupoDetalhes.add(bandeira);

  // Pipas coloridas no céu do dia (animadas no loop).
  grupoPipas = [];
  const coresPipa = [0xe5484d, 0xf2d13c, 0x2f7fd0, 0x52b788, 0xe56aa0, 0xf28c28, 0x7df3ff];
  for (let i = 0; i < 7; i++) {
    const pipa = new THREE.Group();
    const corpo = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 1.15),
      new THREE.MeshStandardMaterial({
        color: coresPipa[i], roughness: 0.7, side: THREE.DoubleSide,
        emissive: coresPipa[i], emissiveIntensity: 0.22,
      }));
    corpo.rotation.z = Math.PI / 4;
    pipa.add(corpo);
    const rabiola = [];
    for (let r = 0; r < 6; r++)
      rabiola.push({ x: Math.sin(r * 1.4) * 0.16, y: -0.75 - r * 0.34, z: 0, rz: r * 0.5 });
    pipa.add(instanciar(new THREE.PlaneGeometry(0.3, 0.12),
      new THREE.MeshStandardMaterial({
        color: coresPipa[(i + 3) % coresPipa.length], side: THREE.DoubleSide, roughness: 0.8,
      }), rabiola));
    pipa.position.set(-19 + i * 6.2 + rnd() * 3, 17 + rnd() * 7, -14 + rnd() * 22);
    pipa.userData = { baseY: pipa.position.y, fase: rnd() * 9 };
    grupoUltra.add(pipa);
    grupoPipas.push(pipa);
  }
}

// Halos das lâmpadas + poeira dourada no ar da favela.
function construirAtmosferaFavela() {
  grupoHalos = new THREE.Group();
  grupoVolumetrico = new THREE.Group();
  cena.add(grupoHalos, grupoVolumetrico);
  const tex = texturaHalo();
  for (const [x, z] of Favela.POSTES) {
    const y = Favela.alturaSolo(x, z);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, color: 0xffc98a, transparent: true, opacity: 0.42,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    s.position.set(x + 0.95, y + 5.5, z);
    s.scale.set(2.6, 2.6, 1);
    grupoHalos.add(s);
  }
  const N = 380;
  const geo = new THREE.BufferGeometry();
  const base = new Float32Array(N * 3);
  const rnd = aleatorioSemeado(11);
  for (let i = 0; i < N; i++) {
    const x = (rnd() - 0.5) * 44, z = -19 + rnd() * 36;
    base[i * 3] = x;
    base[i * 3 + 1] = Favela.alturaSolo(x, z) + 0.4 + rnd() * 4.5;
    base[i * 3 + 2] = z;
  }
  geo.setAttribute("position", new THREE.Float32BufferAttribute(base.slice(), 3));
  const pontos = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xffd9a0, size: 0.045, transparent: true, opacity: 0.5,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  pontos.frustumCulled = false;
  poeiraAr = { pontos, base };
  grupoVolumetrico.add(pontos);
}

// ---------- Cenário ⚓ Porto: doca de contêineres + navio cargueiro ----------
// Fim de tarde dourado sobre o cais: pilhas coloridas formando o
// labirinto, guindastes de pórtico, navio atracado com convés jogável,
// água brilhando e gaivotas. Tudo procedural, caixas do mapa fundidas
// por tipo (poucos draw calls), igual à favela.
const CORES_CONTEINER = ["#b8432f", "#2563a8", "#2e7d4f", "#c76a1e",
  "#7a4a8c", "#1f7a7a", "#8c2f3e", "#4a5a68"];
function texturaConteiner(cor, rotulo) {
  return texturaCanvas((g, w, h) => {
    g.fillStyle = cor; g.fillRect(0, 0, w, h);
    // Nervuras verticais do aço corrugado.
    for (let x = 0; x < w; x += 32) {
      const grad = g.createLinearGradient(x, 0, x + 32, 0);
      grad.addColorStop(0, "rgba(0,0,0,.34)");
      grad.addColorStop(0.45, "rgba(255,255,255,.16)");
      grad.addColorStop(1, "rgba(0,0,0,.30)");
      g.fillStyle = grad; g.fillRect(x, 0, 32, h);
    }
    g.fillStyle = "rgba(0,0,0,.45)";
    g.fillRect(0, 0, w, 16); g.fillRect(0, h - 16, w, 16);
    // Ferrugem e sujeira embaixo.
    ruido(g, w, h, ["rgba(70,40,20,.5)", "rgba(0,0,0,.4)", "rgba(255,255,255,.18)"], 900, 3);
    const gradSujeira = g.createLinearGradient(0, h * 0.7, 0, h);
    gradSujeira.addColorStop(0, "rgba(40,26,16,0)");
    gradSujeira.addColorStop(1, "rgba(40,26,16,.55)");
    g.fillStyle = gradSujeira; g.fillRect(0, h * 0.7, w, h * 0.3);
    // Ferrugem escorrendo das nervuras e desgaste nas bordas.
    const rndC = aleatorioSemeado(rotulo.length * 977 + cor.length * 131);
    for (let i = 0; i < 26; i++) {
      const x = rndC() * w, comp = 30 + rndC() * 130;
      const gradF = g.createLinearGradient(0, 0, 0, comp);
      gradF.addColorStop(0, `rgba(122,66,32,${0.35 + rndC() * 0.4})`);
      gradF.addColorStop(1, "rgba(122,66,32,0)");
      g.fillStyle = gradF;
      g.save(); g.translate(x, rndC() * h * 0.4); g.fillRect(-2 - rndC() * 3, 0, 4 + rndC() * 6, comp); g.restore();
    }
    g.strokeStyle = "rgba(255,255,255,.28)"; g.lineWidth = 3;
    g.strokeRect(4, 4, w - 8, h - 8); // borda raspada
    g.fillStyle = "rgba(0,0,0,.35)";
    for (let x = 16; x < w; x += 64) { g.beginPath(); g.arc(x, 24, 4, 0, 7); g.fill(); } // rebites
    // Letreiro da companhia e número do contêiner.
    g.fillStyle = "rgba(255,255,255,.92)";
    g.font = "900 54px system-ui";
    g.fillText(rotulo, 30, 84);
    g.font = "700 30px ui-monospace, monospace";
    g.fillStyle = "rgba(255,255,255,.75)";
    const codigo = `JDGU ${202600 + Math.floor(rndC() * 399)}-${Math.floor(rndC() * 9)}`;
    g.fillText(codigo, 32, 128);
    g.fillText("MAX 30480 KG", 32, h - 34);
    g.font = "700 22px ui-monospace, monospace";
    g.fillText("22G1 · TARE 2180", w - 218, 44);
  }, 512, 256);
}
function construirPorto() {
  const grupo = new THREE.Group();
  grupoDetalhes = new THREE.Group();
  grupoUltra = new THREE.Group();
  grupoDetalhes.add(grupoUltra);
  grupo.add(grupoDetalhes);
  const rotulos = ["JOGOSDAQUI", "PORTO SUL", "CARGO JD", "ATLÂNTICO",
    "DOCAS", "MARÉ ALTA", "NAVEGANTES", "CABOTAGEM"];
  const mats = {};
  CORES_CONTEINER.forEach((cor, i) => {
    mats[`conteiner-${i}`] = new THREE.MeshStandardMaterial({
      map: texturaConteiner(cor, rotulos[i]),
      normalMap: mapaNormal((g, w, h) => {
        for (let x = 0; x < w; x += 32) {
          g.fillStyle = "#b0b0b0"; g.fillRect(x + 6, 0, 12, h);
          g.fillStyle = "#505050"; g.fillRect(x + 22, 0, 8, h);
        }
      }, 512, 256, 2.6),
      roughnessMap: mapaRugosidade(150, 420, 512, 256),
      roughness: 1, metalness: 0.35, envMapIntensity: 0.7,
    });
  });
  const matAco = new THREE.MeshStandardMaterial({
    color: 0x3d4a56, roughness: 0.45, metalness: 0.8, envMapIntensity: 0.9 });
  const matAcoAzul = new THREE.MeshStandardMaterial({
    color: 0x2c5a8c, roughness: 0.5, metalness: 0.6, envMapIntensity: 0.8 });
  mats.conves = new THREE.MeshStandardMaterial({
    map: texturaCanvas((g, w, h) => {
      g.fillStyle = "#37424c"; g.fillRect(0, 0, w, h);
      ruido(g, w, h, ["#424f5a", "#2e3841", "#4a4238"], 2400, 3);
      g.strokeStyle = "rgba(0,0,0,.5)"; g.lineWidth = 3;
      for (let i = 0; i <= 4; i++) {
        g.beginPath(); g.moveTo(i * w / 4, 0); g.lineTo(i * w / 4, h); g.stroke();
        g.beginPath(); g.moveTo(0, i * h / 4); g.lineTo(w, i * h / 4); g.stroke();
      }
      g.fillStyle = "rgba(240,200,80,.85)";
      g.fillRect(0, h - 22, w, 10); // faixa de segurança da borda
    }, 512, 512),
    roughness: 0.72, metalness: 0.45, envMapIntensity: 0.6 });
  mats["navio-castelo"] = new THREE.MeshStandardMaterial({
    map: texturaCanvas((g, w, h) => {
      g.fillStyle = "#e8ecf0"; g.fillRect(0, 0, w, h);
      ruido(g, w, h, ["#d4dae0", "#c2cad2"], 700, 3);
      g.fillStyle = "#1d3a5a"; g.fillRect(0, 0, w, 54); // faixa da ponte
      g.fillStyle = "#9fd4e8";
      for (let x = 18; x < w - 30; x += 62) g.fillRect(x, 14, 44, 28);
      g.fillStyle = "#28425e";
      for (let y = 110; y < h - 40; y += 74)
        for (let x = 26; x < w - 30; x += 74) {
          g.beginPath(); g.arc(x, y, 13, 0, 7); g.fill();
        }
      g.fillStyle = "#b8432f"; g.fillRect(0, h - 30, w, 30);
    }, 512, 512),
    roughness: 0.55, metalness: 0.25, envMapIntensity: 0.7 });
  mats["navio-teto"] = matAco;
  mats["mureta-navio"] = new THREE.MeshStandardMaterial({
    color: 0xd8dee4, roughness: 0.5, metalness: 0.5, envMapIntensity: 0.7 });
  mats.armazem = new THREE.MeshStandardMaterial({
    map: texturaCanvas((g, w, h) => {
      g.fillStyle = "#5a6a76"; g.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 24) {
        g.fillStyle = "rgba(0,0,0,.28)"; g.fillRect(x, 0, 7, h);
        g.fillStyle = "rgba(255,255,255,.13)"; g.fillRect(x + 10, 0, 6, h);
      }
      ruido(g, w, h, ["rgba(80,50,30,.45)", "rgba(0,0,0,.35)"], 800, 3);
      g.fillStyle = "rgba(240,200,80,.9)"; g.fillRect(0, h - 18, w, 8);
    }, 512, 256),
    roughness: 0.7, metalness: 0.4, envMapIntensity: 0.55 });
  mats["telhado-armazem"] = new THREE.MeshStandardMaterial({
    color: 0x46525c, roughness: 0.8, metalness: 0.35, envMapIntensity: 0.5 });
  mats["caixa-porto"] = new THREE.MeshStandardMaterial({
    map: texturaCanvas((g, w, h) => {
      g.fillStyle = "#9a7448"; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 42) {
        g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(0, y, w, 4);
        g.fillStyle = "rgba(255,230,190,.16)"; g.fillRect(0, y + 5, w, 8);
      }
      ruido(g, w, h, ["#86643c", "#b08a58"], 900, 3);
      g.strokeStyle = "rgba(60,40,20,.8)"; g.lineWidth = 14;
      g.strokeRect(7, 7, w - 14, h - 14);
    }, 256, 256),
    roughness: 0.9, envMapIntensity: 0.35 });
  mats.tonel = new THREE.MeshStandardMaterial({
    map: texturaCanvas((g, w, h) => {
      g.fillStyle = "#27548c"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#e8e4da"; g.fillRect(0, h * 0.36, w, h * 0.2);
      g.fillStyle = "rgba(0,0,0,.4)";
      g.fillRect(0, h * 0.16, w, 8); g.fillRect(0, h * 0.72, w, 8);
      ruido(g, w, h, ["rgba(90,50,25,.5)", "rgba(0,0,0,.3)"], 500, 3);
    }, 256, 256),
    roughness: 0.55, metalness: 0.5, envMapIntensity: 0.7 });
  mats.empilhadeira = new THREE.MeshStandardMaterial({
    color: 0xe8a81c, roughness: 0.5, metalness: 0.35, envMapIntensity: 0.8 });
  mats["empilhadeira-mastro"] = matAco;
  mats["guindaste-perna"] = matAcoAzul;
  mats["torre-luz"] = matAco;
  mats["patamar-porto"] = matAco;
  mats["ponte-porto"] = new THREE.MeshStandardMaterial({
    map: texturaCanvas((g, w, h) => {
      g.fillStyle = "#5a4a38"; g.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 42) {
        g.fillStyle = "rgba(0,0,0,.4)"; g.fillRect(x, 0, 4, h);
        g.fillStyle = "rgba(255,220,170,.14)"; g.fillRect(x + 5, 0, 9, h);
      }
      ruido(g, w, h, ["#4a3c2c", "#6a5844"], 700, 3);
      g.fillStyle = "rgba(245,205,70,.85)";
      g.fillRect(0, 0, w, 10); g.fillRect(0, h - 10, w, 10);
    }, 256, 256),
    roughness: 0.85, envMapIntensity: 0.4 });
  mats["barreira-porto"] = new THREE.MeshStandardMaterial({
    map: texturaCanvas((g, w, h) => {
      g.fillStyle = "#9a9c96"; g.fillRect(0, 0, w, h);
      ruido(g, w, h, ["#84867f", "#aeb0a8", "#6e7068"], 1600, 3);
      g.save(); g.translate(w / 2, h / 2); g.rotate(-0.5);
      g.fillStyle = "rgba(245,190,50,.9)";
      for (let x = -w; x < w; x += 72) g.fillRect(x, -h, 34, h * 2);
      g.restore();
      const gradS = g.createLinearGradient(0, h * 0.6, 0, h);
      gradS.addColorStop(0, "rgba(50,40,30,0)");
      gradS.addColorStop(1, "rgba(50,40,30,.5)");
      g.fillStyle = gradS; g.fillRect(0, h * 0.6, w, h * 0.4);
    }, 256, 256),
    roughness: 0.95, envMapIntensity: 0.3 });
  mats["mezanino-porto"] = new THREE.MeshStandardMaterial({
    map: texturaCanvas((g, w, h) => {
      g.fillStyle = "#4c565f"; g.fillRect(0, 0, w, h);
      g.fillStyle = "rgba(0,0,0,.55)";
      for (let x = 6; x < w; x += 22) for (let y = 6; y < h; y += 22)
        g.fillRect(x, y, 12, 12); // grade do piso
      g.fillStyle = "rgba(245,205,70,.9)"; g.fillRect(0, h - 14, w, 8);
    }, 256, 256),
    roughness: 0.6, metalness: 0.65, envMapIntensity: 0.7 });
  mats["degrau-porto"] = new THREE.MeshStandardMaterial({
    color: 0x54626e, roughness: 0.6, metalness: 0.65, envMapIntensity: 0.7 });

  // Caixas do mapa fundidas por tipo.
  const porTipo = new Map();
  for (const c of Porto.CAIXAS) {
    if (c.tipo === "limite") continue;
    if (!porTipo.has(c.tipo)) porTipo.set(c.tipo, []);
    porTipo.get(c.tipo).push(c);
  }
  for (const [tipo, caixas] of porTipo) {
    const mesh = new THREE.Mesh(geometriaFundida(caixas, 3.0),
      mats[tipo] || matAco);
    mesh.castShadow = tipo !== "degrau-porto";
    mesh.receiveShadow = true;
    grupo.add(mesh);
  }

  const chaoPlano = (x, z, w, d, y, material) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    grupo.add(m);
    return m;
  };
  // Pátio de concreto com marcações de vaga, faixas e travessia.
  const texPatio = texturaCanvas((g, w, h) => {
    g.fillStyle = "#7d7f7c"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#6e706c", "#8b8d89", "#5f615e", "#96988f"], 5200, 3);
    g.strokeStyle = "rgba(0,0,0,.32)"; g.lineWidth = 2;
    for (let i = 0; i <= 8; i++) {
      g.beginPath(); g.moveTo(i * w / 8, 0); g.lineTo(i * w / 8, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * h / 8); g.lineTo(w, i * h / 8); g.stroke();
    }
    g.strokeStyle = "rgba(245,205,70,.9)"; g.lineWidth = 7;
    g.setLineDash([34, 22]);
    g.beginPath(); g.moveTo(0, h * 0.32); g.lineTo(w, h * 0.32); g.stroke();
    g.beginPath(); g.moveTo(0, h * 0.68); g.lineTo(w, h * 0.68); g.stroke();
    g.setLineDash([]);
    g.fillStyle = "rgba(245,245,240,.85)";
    for (let i = 0; i < 7; i++) g.fillRect(w * 0.46, h * 0.36 + i * h * 0.045, w * 0.08, h * 0.026);
    g.font = "900 64px system-ui";
    g.fillStyle = "rgba(245,205,70,.75)";
    g.fillText("DOCA 7", w * 0.06, h * 0.94);
    const rndP = aleatorioSemeado(5150);
    for (let i = 0; i < 34; i++) { // manchas de óleo
      g.fillStyle = `rgba(28,26,24,${0.16 + rndP() * 0.3})`;
      g.beginPath();
      g.ellipse(rndP() * w, rndP() * h, 18 + rndP() * 70, 10 + rndP() * 34, rndP() * 3, 0, 7);
      g.fill();
    }
    g.strokeStyle = "rgba(30,30,30,.4)"; g.lineWidth = 9; // marcas de pneu
    for (let i = 0; i < 12; i++) {
      g.beginPath();
      g.arc(rndP() * w, rndP() * h, 60 + rndP() * 150, rndP() * 3, rndP() * 3 + 1.4);
      g.stroke();
    }
    g.strokeStyle = "rgba(40,40,38,.55)"; g.lineWidth = 2; // rachaduras
    for (let i = 0; i < 22; i++) {
      let x = rndP() * w, y = rndP() * h;
      g.beginPath(); g.moveTo(x, y);
      for (let j = 0; j < 6; j++) { x += (rndP() - 0.5) * 90; y += (rndP() - 0.5) * 90; g.lineTo(x, y); }
      g.stroke();
    }
    g.font = "900 46px system-ui";
    g.fillStyle = "rgba(245,245,240,.5)";
    for (const [txt, fx, fy] of [["A1", .12, .2], ["A2", .38, .2], ["B1", .64, .2],
        ["B2", .88, .2], ["C1", .2, .55], ["C2", .78, .55], ["D1", .3, .86], ["D2", .7, .86]])
      g.fillText(txt, w * fx, h * fy);
  }, 1024, 1024);
  chaoPlano(0, 6.75, 52, 26.5, 0.01, new THREE.MeshStandardMaterial({
    map: texPatio, roughness: 0.94, envMapIntensity: 0.35 }));
  // Poças no concreto refletindo o céu do fim de tarde.
  const matPoca = new THREE.MeshStandardMaterial({
    color: 0x9fc4dc, roughness: 0.05, metalness: 0.1, envMapIntensity: 1.9,
    transparent: true, opacity: 0.82 });
  const pocas = [];
  const rndPoca = aleatorioSemeado(808);
  for (const [x, z] of [[-16, 13.2], [0, 8.8], [16, -1], [-8, 4], [8, 16.5], [-20, -5.2], [20, 13.2]])
    pocas.push({ geo: new THREE.CircleGeometry(1.1 + rndPoca() * 1.3, 22),
      x, y: 0.03, z, rx: -Math.PI / 2, sx: 1.5, sy: 1, sz: 1 });
  grupo.add(meshFundido(pocas, matPoca));
  // Água em volta do navio e além do cais, com brilho do fim de tarde.
  const texAgua = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#1d5a74");
    grad.addColorStop(0.55, "#24708c");
    grad.addColorStop(1, "#2e86a0");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    const rndA = aleatorioSemeado(4242);
    for (let i = 0; i < 420; i++) {
      g.strokeStyle = `rgba(${200 + rndA() * 55},${225 + rndA() * 30},255,${0.12 + rndA() * 0.4})`;
      g.lineWidth = 1.6 + rndA() * 2.4;
      const x = rndA() * w, y = rndA() * h, comp = 14 + rndA() * 52;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + comp, y); g.stroke();
    }
    for (let i = 0; i < 90; i++) { // reflexo dourado do sol
      g.strokeStyle = `rgba(255,${180 + rndA() * 50},110,${0.25 + rndA() * 0.5})`;
      g.lineWidth = 2 + rndA() * 3;
      const x = rndA() * w, y = rndA() * h;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + 20 + rndA() * 60, y); g.stroke();
    }
  }, 1024, 512);
  texAgua.repeat.set(6, 3);
  const normalAgua = mapaNormal((g, w, h) => {
    const rndN = aleatorioSemeado(99);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = rndN() < 0.5 ? "#a8a8a8" : "#585858";
      g.beginPath();
      g.ellipse(rndN() * w, rndN() * h, 22 + rndN() * 60, 4 + rndN() * 8, 0, 0, 7);
      g.fill();
    }
  }, 512, 256, 1.6);
  normalAgua.repeat.set(6, 3);
  texturaAguaPorto = { cor: texAgua, normal: normalAgua };
  const matAgua = new THREE.MeshStandardMaterial({
    map: texAgua, normalMap: normalAgua, normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.16, metalness: 0.25, envMapIntensity: 1.5 });
  chaoPlano(0, -52, 340, 72, -1.05, matAgua);
  chaoPlano(-86, 0, 120, 180, -1.05, matAgua);
  chaoPlano(86, 0, 120, 180, -1.05, matAgua);
  chaoPlano(0, 62, 340, 84, -0.4, new THREE.MeshStandardMaterial({
    color: 0x6a6d68, roughness: 1 }));

  construirCeuPorto(grupo);
  construirDetalhesPorto(grupo, mats, matAco, matAcoAzul);
  cena.add(grupo);
}

// Céu de fim de tarde no porto + horizonte de guindastes e pilhas.
function construirCeuPorto(grupo) {
  const rnd = aleatorioSemeado(777);
  const texCeu = texturaCanvas((g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#3a6ea8");
    grad.addColorStop(0.36, "#7aa8cc");
    grad.addColorStop(0.62, "#d8c9a4");
    grad.addColorStop(0.82, "#f2c184");
    grad.addColorStop(1, "#f7d9a8");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 80; i++) {
      g.fillStyle = `rgba(255,244,230,${0.18 + rnd() * 0.38})`;
      g.beginPath();
      g.ellipse(rnd() * w, h * 0.26 + rnd() * h * 0.5, 60 + rnd() * 200, 7 + rnd() * 15, 0, 0, 7);
      g.fill();
    }
  }, 1024, 512);
  const ceu = new THREE.Mesh(new THREE.SphereGeometry(240, 28, 16),
    new THREE.MeshBasicMaterial({ map: texCeu, side: THREE.BackSide, fog: false }));
  grupo.add(ceu);
  const sol = new THREE.Mesh(new THREE.CircleGeometry(9, 36),
    new THREE.MeshBasicMaterial({ color: 0xffe0a0, fog: false }));
  sol.position.set(-170, 62, -90);
  sol.lookAt(0, 4, 0);
  grupo.add(sol);
  const haloSol = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texturaHalo(), color: 0xffb35c, transparent: true, opacity: 0.9,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  haloSol.position.copy(sol.position);
  haloSol.scale.set(90, 90, 1);
  grupo.add(haloSol);
  // Horizonte: pilhas distantes, guindastes e outro navio ao longe.
  const longe = [];
  for (let i = 0; i < 90; i++) {
    const lado = i % 3;
    let x, z;
    if (lado === 0) { x = -110 + rnd() * 220; z = 42 + rnd() * 34; }
    else if (lado === 1) { x = -46 - rnd() * 40; z = -30 + rnd() * 80; }
    else { x = 46 + rnd() * 40; z = -30 + rnd() * 80; }
    longe.push({ x, z, w: 6 + rnd() * 7, d: 3 + rnd() * 3,
      y0: -1, y1: 2.6 * (1 + Math.floor(rnd() * 3)) });
  }
  grupo.add(new THREE.Mesh(geometriaFundida(longe, 3),
    new THREE.MeshStandardMaterial({ color: 0x7a6a5c, roughness: 1 })));
  const matGuindasteLonge = new THREE.MeshStandardMaterial({
    color: 0x4a5a6a, roughness: 0.9 });
  for (const [x, z, ry] of [[-58, 30, 0.4], [62, 24, -0.3], [-70, -18, 1.2], [74, -26, 1.9], [18, 58, 0]]) {
    const g = new THREE.Group();
    for (const dx of [-5, 5]) for (const dz of [-4, 4]) {
      const perna = new THREE.Mesh(new THREE.BoxGeometry(0.9, 26, 0.9), matGuindasteLonge);
      perna.position.set(dx, 12, dz);
      g.add(perna);
    }
    const viga = new THREE.Mesh(new THREE.BoxGeometry(2, 2.4, 34), matGuindasteLonge);
    viga.position.y = 26;
    g.add(viga);
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    grupo.add(g);
  }
  // Navio ao longe no canal.
  const navioLonge = new THREE.Group();
  const casco = new THREE.Mesh(new THREE.BoxGeometry(56, 6, 9),
    new THREE.MeshStandardMaterial({ color: 0x33424e, roughness: 0.8 }));
  casco.position.y = 1.6;
  navioLonge.add(casco);
  for (let i = 0; i < 7; i++) {
    const cont = new THREE.Mesh(new THREE.BoxGeometry(6.4, 2.8, 7.6),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(CORES_CONTEINER[i % CORES_CONTEINER.length]),
        roughness: 0.85 }));
    cont.position.set(-21 + i * 6.8, 6 + (i % 2) * 2.8, 0);
    navioLonge.add(cont);
  }
  navioLonge.position.set(66, 0, -78);
  navioLonge.rotation.y = 0.24;
  grupo.add(navioLonge);
}

// Detalhes: portas dos contêineres, guindastes com carga suspensa,
// empilhadeiras completas, navio (nome, chaminé, bote), letreiro do
// armazém, torres de luz acesas, boias e gaivotas.
function construirDetalhesPorto(grupo, mats, matAco, matAcoAzul) {
  const det = grupoDetalhes;
  // Portas nas pontas dos contêineres sólidos + ferragens.
  const texPorta = texturaCanvas((g, w, h) => {
    g.fillStyle = "rgba(0,0,0,.14)"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(0,0,0,.55)"; g.lineWidth = 7;
    g.strokeRect(8, 8, w - 16, h - 16);
    g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.stroke();
    g.fillStyle = "rgba(20,24,28,.85)";
    for (const x of [w * 0.3, w * 0.44, w * 0.56, w * 0.7])
      g.fillRect(x - 5, 14, 10, h - 28);
    g.fillStyle = "rgba(255,255,255,.85)";
    g.font = "900 34px system-ui";
    g.fillText("JD", w * 0.08, 52);
  }, 256, 256);
  const portas = [];
  for (const c of Porto.CONTEINERES) {
    if (c.aberto) continue;
    for (let nivel = 0; nivel < c.altura; nivel++) {
      const y = c.y0 + nivel * 2.6 + 1.3;
      portas.push({ geo: new THREE.PlaneGeometry(2.36, 2.52),
        x: c.x - 3.06, y, z: c.z, ry: -Math.PI / 2 });
      portas.push({ geo: new THREE.PlaneGeometry(2.36, 2.52),
        x: c.x + 3.06, y, z: c.z, ry: Math.PI / 2 });
    }
  }
  det.add(meshFundido(portas, new THREE.MeshStandardMaterial({
    map: texPorta, transparent: true, roughness: 0.6, metalness: 0.4,
    polygonOffset: true, polygonOffsetFactor: -1 })));
  // Portas abertas dos túneis (folhas encostadas nas laterais).
  const folhas = [];
  for (const c of Porto.CONTEINERES) {
    if (!c.aberto) continue;
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      folhas.push({ geo: new THREE.BoxGeometry(1.14, 2.44, 0.07),
        x: c.x + sx * 3.62, y: c.y0 + 1.24, z: c.z + sz * 1.28,
        ry: sx * sz * 0.5 });
  }
  det.add(meshFundido(folhas, matAcoAzul, true));

  // Guindastes de pórtico: viga sobre o navio, carrinho, cabos e um
  // contêiner suspenso sobre o pátio/convés.
  const matBranco = new THREE.MeshStandardMaterial({
    color: 0xe4e9ee, roughness: 0.5, metalness: 0.4, envMapIntensity: 0.7 });
  Porto.GUINDASTES.forEach((cx, gi) => {
    const g = new THREE.Group();
    const viga = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.7, 27), matAcoAzul);
    viga.position.set(cx, 14.6, -6);
    viga.castShadow = true;
    g.add(viga);
    const vigaTopo = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 27), matBranco);
    vigaTopo.position.set(cx, 15.8, -6);
    g.add(vigaTopo);
    for (const z of [-7.6, -0.5]) {
      const travessa = new THREE.Mesh(new THREE.BoxGeometry(7.4, 1.1, 1.1), matAcoAzul);
      travessa.position.set(cx, 13.6, z);
      travessa.castShadow = true;
      g.add(travessa);
    }
    // Tirantes da torre.
    g.add(tuboEntre({ x: cx, y: 19.5, z: -3.8 }, { x: cx, y: 15.4, z: -18.5 }, 0.07, matAco));
    g.add(tuboEntre({ x: cx, y: 19.5, z: -3.8 }, { x: cx, y: 15.4, z: 6.5 }, 0.07, matAco));
    const torre = new THREE.Mesh(new THREE.BoxGeometry(0.8, 5.6, 0.8), matAcoAzul);
    torre.position.set(cx, 17, -3.8);
    g.add(torre);
    // Carrinho + cabos + contêiner suspenso.
    const zCarga = gi === 0 ? -11 : 2.5;
    const yCarga = gi === 0 ? 9.5 : 7.5;
    const carrinho = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.1, 2.2), matBranco);
    carrinho.position.set(cx, 13.6, zCarga);
    g.add(carrinho);
    const cabine = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.6, 1.5),
      new THREE.MeshStandardMaterial({ color: 0x9fd4e8, roughness: 0.2,
        metalness: 0.3, envMapIntensity: 1.2 }));
    cabine.position.set(cx + 1.5, 12.4, zCarga);
    g.add(cabine);
    for (const dx of [-2.6, 2.6]) for (const dz of [-1, 1])
      g.add(tuboEntre({ x: cx + dx, y: yCarga + 1.5, z: zCarga + dz },
        { x: cx, y: 13.2, z: zCarga }, 0.035, matAco));
    const suspenso = new THREE.Mesh(new THREE.BoxGeometry(6.1, 2.6, 2.44),
      mats[`conteiner-${(gi * 3 + 1) % 8}`]);
    suspenso.position.set(cx, yCarga, zCarga);
    suspenso.castShadow = true;
    g.add(suspenso);
    const spreader = new THREE.Mesh(new THREE.BoxGeometry(6.3, 0.35, 2.6),
      new THREE.MeshStandardMaterial({ color: 0xe8a81c, roughness: 0.55,
        metalness: 0.4 }));
    spreader.position.set(cx, yCarga + 1.48, zCarga);
    g.add(spreader);
    det.add(g);
  });

  // Empilhadeiras completas: cabine, rodas e garfos.
  const matPneu = new THREE.MeshStandardMaterial({
    color: 0x181a1c, roughness: 0.95 });
  for (const [x, z] of Porto.EMPILHADEIRAS) {
    const g = new THREE.Group();
    for (const dx of [-0.55, 0.55]) for (const dz of [-0.45, 0.45]) {
      const poste = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.15, 0.09), matAco);
      poste.position.set(x + dx, 1.7, z + dz);
      g.add(poste);
    }
    const teto = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.09, 1.15), matAco);
    teto.position.set(x, 2.3, z);
    teto.castShadow = true;
    g.add(teto);
    for (const dx of [-0.68, 0.68]) for (const dz of [-0.78, 0.78]) {
      const roda = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 18), matPneu);
      roda.rotation.z = Math.PI / 2;
      roda.position.set(x + dx, 0.34, z + dz);
      g.add(roda);
    }
    for (const dx of [-0.32, 0.32]) {
      const garfo = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 1.25), matAco);
      garfo.position.set(x + dx, 0.09, z - 1.95);
      g.add(garfo);
    }
    const palete = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.85, 1.15),
      mats["caixa-porto"]);
    palete.position.set(x, 0.55, z - 2.05);
    palete.castShadow = true;
    g.add(palete);
    det.add(g);
  }

  // Navio: nome no casco, faixa vermelha, chaminé, mastro, bote.
  const nomeNavio = new THREE.Mesh(new THREE.PlaneGeometry(17, 1.7),
    new THREE.MeshStandardMaterial({
      map: texturaCanvas((g, w, h) => {
        g.fillStyle = "#2c3844"; g.fillRect(0, 0, w, h);
        g.fillStyle = "#f2f5f8";
        g.font = "900 92px system-ui";
        g.textAlign = "center";
        g.fillText("JD CARGO · JOGOSDAQUI", w / 2, h * 0.72);
      }, 1024, 128),
      roughness: 0.6, metalness: 0.4 }));
  nomeNavio.position.set(2, 1.55, -6.44);
  det.add(nomeNavio);
  const faixaCasco = new THREE.Mesh(new THREE.BoxGeometry(44.2, 0.8, 0.14),
    new THREE.MeshStandardMaterial({ color: 0x9c3324, roughness: 0.65,
      metalness: 0.3 }));
  faixaCasco.position.set(0, -0.55, -6.46);
  det.add(faixaCasco);
  const chamine = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.45, 3.6, 20),
    new THREE.MeshStandardMaterial({ color: 0x1d3a5a, roughness: 0.55,
      metalness: 0.4 }));
  chamine.position.set(-19.8, 11.8, -14.6);
  chamine.castShadow = true;
  det.add(chamine);
  const faixaChamine = new THREE.Mesh(new THREE.CylinderGeometry(1.32, 1.38, 0.9, 20),
    new THREE.MeshStandardMaterial({ color: 0xe8a81c, roughness: 0.55 }));
  faixaChamine.position.set(-19.8, 12.9, -14.6);
  det.add(faixaChamine);
  const mastro = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 6.5, 10), matBranco);
  mastro.position.set(-19.8, 13.2, -10.2);
  det.add(mastro);
  const radar = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.14, 0.34), matBranco);
  radar.position.set(-19.8, 15.6, -10.2);
  det.add(radar);
  const bote = new THREE.Mesh(new THREE.CapsuleGeometry(0.85, 3.4, 6, 14),
    new THREE.MeshStandardMaterial({ color: 0xe86a1c, roughness: 0.5 }));
  bote.rotation.z = Math.PI / 2;
  bote.position.set(-19.8, 8.2, -7.9);
  bote.castShadow = true;
  det.add(bote);
  // Proa leste em cunha e âncoras.
  const proa = new THREE.Mesh(new THREE.CylinderGeometry(4.75, 4.75, 4.4, 3, 1),
    mats.conves);
  proa.rotation.y = Math.PI;
  proa.position.set(24.6, 1.0, -11.25);
  proa.scale.set(1, 1, 0.62);
  det.add(proa);

  // Letreiro do armazém + portas de enrolar entreabertas.
  const letreiro = new THREE.Mesh(new THREE.PlaneGeometry(10.5, 1.25),
    new THREE.MeshStandardMaterial({
      map: texturaCanvas((g, w, h) => {
        g.fillStyle = "#1d3a5a"; g.fillRect(0, 0, w, h);
        g.fillStyle = "#f5cd46";
        g.font = "900 74px system-ui";
        g.textAlign = "center";
        g.fillText("⚓ ARMAZÉM DO PORTO", w / 2, h * 0.72);
      }, 1024, 128),
      roughness: 0.6 }));
  letreiro.position.set(19, 3.75, 13.78);
  letreiro.rotation.y = Math.PI;
  det.add(letreiro);
  for (const x of [17.6, 22.6]) {
    const porta = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.5, 0.1),
      new THREE.MeshStandardMaterial({
        map: texturaCanvas((g, w, h) => {
          g.fillStyle = "#8a97a2"; g.fillRect(0, 0, w, h);
          for (let y = 0; y < h; y += 18) {
            g.fillStyle = "rgba(0,0,0,.4)"; g.fillRect(0, y, w, 4);
            g.fillStyle = "rgba(255,255,255,.22)"; g.fillRect(0, y + 5, w, 5);
          }
          ruido(g, w, h, ["rgba(90,55,30,.45)"], 260, 3);
        }, 256, 256),
        roughness: 0.55, metalness: 0.6 }));
    porta.position.set(x, 3.65, 14);
    det.add(porta);
  }
  // Torres de iluminação acesas (halos no grupo de atmosfera).
  for (const [x, z] of Porto.TORRES_LUZ) {
    const cabeca = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.32, 0.5), matAco);
    cabeca.position.set(x, 9.1, z);
    det.add(cabeca);
    const lampadas = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.12, 0.4),
      new THREE.MeshBasicMaterial({ color: 0xffe6b0 }));
    lampadas.position.set(x, 8.92, z);
    det.add(lampadas);
    posicoesLuminarias.push([x, 8.9, z]);
  }
  // Boias e defensas do cais.
  const matBoia = new THREE.MeshStandardMaterial({
    color: 0xd84a2a, roughness: 0.6 });
  for (const [x, z] of [[-30, -22], [28, -26], [-38, -8], [40, -14]]) {
    const boia = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.2, 14), matBoia);
    boia.position.set(x, -0.2, z);
    det.add(boia);
  }
  const defensas = [];
  for (let x = -21; x <= 21; x += 6)
    defensas.push({ geo: new THREE.CylinderGeometry(0.42, 0.42, 1.7, 14),
      x, y: 0.4, z: -6.28 });
  det.add(meshFundido(defensas, matPneu));
  // Gaivotas circulando (reaproveita o balanço das pipas).
  const matGaivota = new THREE.MeshBasicMaterial({
    color: 0xf4f7fa, side: THREE.DoubleSide });
  const rndG = aleatorioSemeado(31337);
  for (let i = 0; i < 9; i++) {
    const gaivota = new THREE.Group();
    for (const lado of [-1, 1]) {
      const asa = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.34), matGaivota);
      asa.position.x = lado * 0.55;
      asa.rotation.z = lado * 0.38;
      gaivota.add(asa);
    }
    const corpo = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.55, 4, 10),
      matGaivota);
    corpo.rotation.x = Math.PI / 2;
    gaivota.add(corpo);
    gaivota.position.set(-24 + rndG() * 48, 15 + rndG() * 9, -24 + rndG() * 34);
    gaivota.rotation.y = rndG() * Math.PI * 2;
    gaivota.userData = { fase: rndG() * 9, baseY: gaivota.position.y };
    grupoPipas.push(gaivota);
    det.add(gaivota);
  }
  // Cantoneiras e travas dos contêineres (relevo nas quinas).
  const cantoneiras = [];
  for (const c of Porto.CONTEINERES) {
    if (c.aberto) continue;
    for (let nivel = 0; nivel < c.altura; nivel++) {
      const y = c.y0 + nivel * 2.6 + 1.3;
      for (const sx of [-1, 1]) for (const sz of [-1, 1])
        cantoneiras.push({ geo: new THREE.BoxGeometry(0.2, 2.62, 0.2),
          x: c.x + sx * 3.02, y, z: c.z + sz * 1.19 });
    }
  }
  det.add(meshFundido(cantoneiras, matAco, true));
  // Corrimãos das pontes e passarelas altas.
  const corrimaos = [];
  const corrimai = (x1, z1, x2, z2, y) => {
    const comp = Math.hypot(x2 - x1, z2 - z1);
    const ang = Math.atan2(z2 - z1, x2 - x1);
    for (const lado of [-0.62, 0.62]) {
      const px = Math.sin(ang) * lado, pz = -Math.cos(ang) * lado;
      corrimaos.push({ geo: new THREE.BoxGeometry(comp, 0.06, 0.06),
        x: (x1 + x2) / 2 + px, y: y + 0.95, z: (z1 + z2) / 2 + pz, ry: -ang });
      for (let t = 0; t <= 1.01; t += 0.25)
        corrimaos.push({ geo: new THREE.BoxGeometry(0.06, 0.95, 0.06),
          x: x1 + (x2 - x1) * t + px, y: y + 0.48, z: z1 + (z2 - z1) * t + pz });
    }
  };
  for (const ponte of Porto.PONTES) {
    if (ponte.w > ponte.d) corrimai(ponte.x - ponte.w / 2, ponte.z, ponte.x + ponte.w / 2, ponte.z, ponte.y1);
    else corrimai(ponte.x, ponte.z - ponte.d / 2, ponte.x, ponte.z + ponte.d / 2, ponte.y1);
  }
  for (const p of Porto.PASSARELAS_ALTAS) {
    const cx = (p.x1 + p.x2) / 2;
    corrimai(cx, p.z2, cx, p.z1, (p.yBaixo + p.yAlto) / 2);
  }
  det.add(meshFundido(corrimaos, matAco, true));
  // Treliças diagonais dos guindastes + faixa de alerta nas pernas.
  const trelicas = [];
  for (const cx of Porto.GUINDASTES) {
    for (const dx of [-3, 3]) {
      for (let i = 0; i < 4; i++) {
        const y0 = 1.5 + i * 3, y1 = y0 + 3;
        trelicas.push({ geo: new THREE.CylinderGeometry(0.09, 0.09,
          Math.hypot(7.1, 3), 8),
          x: cx + dx, y: (y0 + y1) / 2, z: -4.05,
          rx: Math.atan2(7.1, 3) * (i % 2 ? 1 : -1) });
      }
    }
    for (const z of [-7.6, -0.5])
      trelicas.push({ geo: new THREE.BoxGeometry(6.7, 0.14, 0.14),
        x: cx, y: 7.2, z });
  }
  det.add(meshFundido(trelicas, matAcoAzul, true));
  // Navio: ferrugem no casco, linha d'água, cabos de amarração,
  // cabeços do cais e espuma encostada no casco.
  const cascoSul = new THREE.Mesh(new THREE.PlaneGeometry(44, 4.3),
    new THREE.MeshStandardMaterial({
      map: texturaCanvas((g, w, h) => {
        g.fillStyle = "#2c3844"; g.fillRect(0, 0, w, h);
        const rndH = aleatorioSemeado(2024);
        for (let i = 0; i < 60; i++) { // escorrimento de ferrugem
          const x = rndH() * w, comp = 40 + rndH() * 150;
          const gradF = g.createLinearGradient(0, 0, 0, comp);
          gradF.addColorStop(0, `rgba(140,74,36,${0.3 + rndH() * 0.45})`);
          gradF.addColorStop(1, "rgba(140,74,36,0)");
          g.fillStyle = gradF;
          g.save(); g.translate(x, rndH() * 40); g.fillRect(-3, 0, 6 + rndH() * 8, comp); g.restore();
        }
        g.fillStyle = "#7a2e20"; g.fillRect(0, h * 0.78, w, h * 0.22); // abaixo da linha d'água
        g.fillStyle = "rgba(240,240,235,.9)"; g.fillRect(0, h * 0.76, w, 5);
        g.font = "700 26px ui-monospace, monospace";
        g.fillStyle = "rgba(240,240,235,.85)";
        for (const [txt, fx] of [["4M", .06], ["6M", .5], ["4M", .92]])
          g.fillText(txt, w * fx, h * 0.72);
        ruido(g, w, h, ["rgba(0,0,0,.4)", "rgba(255,255,255,.12)"], 900, 3);
      }, 1024, 128),
      roughness: 0.62, metalness: 0.45, envMapIntensity: 0.6 }));
  cascoSul.position.set(0, 1.05, -6.47);
  det.add(cascoSul);
  const cabecos = [];
  for (let x = -20; x <= 20; x += 8) {
    cabecos.push({ geo: new THREE.CylinderGeometry(0.24, 0.3, 0.75, 14),
      x, y: 0.38, z: -6.05 });
    det.add(tuboEntre({ x, y: 0.72, z: -6.05 },
      { x: x + (x < 0 ? -2.4 : 2.4), y: 3.1, z: -6.6 }, 0.045, matAco));
  }
  det.add(meshFundido(cabecos, matAco, true));
  const espuma = new THREE.Mesh(new THREE.PlaneGeometry(46, 1.5),
    new THREE.MeshBasicMaterial({
      map: texturaCanvas((g, w, h) => {
        g.clearRect(0, 0, w, h);
        const rndE = aleatorioSemeado(606);
        for (let i = 0; i < 420; i++) {
          g.fillStyle = `rgba(245,252,255,${0.25 + rndE() * 0.6})`;
          g.beginPath();
          g.ellipse(rndE() * w, h * 0.5 + (rndE() - 0.5) * h * 0.8,
            8 + rndE() * 30, 2 + rndE() * 5, 0, 0, 7);
          g.fill();
        }
      }, 1024, 64),
      transparent: true, depthWrite: false }));
  espuma.rotation.x = -Math.PI / 2;
  espuma.position.set(0, -0.92, -17.2);
  det.add(espuma);
  // Armazém por dentro: prateleiras com caixas e luminárias penduradas.
  const prateleiras = [], caixasPrat = [];
  for (const px of [15, 19.8]) {
    for (const nivel of [0.7, 1.6, 2.5])
      prateleiras.push({ geo: new THREE.BoxGeometry(3, 0.09, 0.8),
        x: px, y: nivel, z: 14.65 });
    for (const dx of [-1.45, 1.45])
      prateleiras.push({ geo: new THREE.BoxGeometry(0.09, 3, 0.8),
        x: px + dx, y: 1.5, z: 14.65 });
    const rndS = aleatorioSemeado(px * 100);
    for (const nivel of [0.7, 1.6, 2.5])
      for (let i = 0; i < 4; i++)
        if (rndS() < 0.82)
          caixasPrat.push({ geo: new THREE.BoxGeometry(0.62, 0.55, 0.62),
            x: px - 1.1 + i * 0.72, y: nivel + 0.32, z: 14.65 });
  }
  det.add(meshFundido(prateleiras, matAcoAzul));
  det.add(meshFundido(caixasPrat, mats["caixa-porto"]));
  for (const lx of [16, 19, 22]) {
    const pendente = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 8), matAco);
    pendente.position.set(lx, 4.0, 16.8);
    det.add(pendente);
    const cupula = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.34, 18, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x2c5a8c, roughness: 0.5,
        metalness: 0.5, side: THREE.DoubleSide }));
    cupula.position.set(lx, 3.5, 16.8);
    det.add(cupula);
    const bulbo = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0xffe2b0 }));
    bulbo.position.set(lx, 3.38, 16.8);
    det.add(bulbo);
    posicoesLuminarias.push([lx, 3.35, 16.8]);
  }
  // Empilhadeiras: banco, volante e giroflex aceso.
  for (const [x, z] of Porto.EMPILHADEIRAS) {
    const banco = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.5, 0.5),
      new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.9 }));
    banco.position.set(x, 1.35, z + 0.35);
    det.add(banco);
    const giroflex = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.16, 12),
      new THREE.MeshBasicMaterial({ color: 0xffa02a }));
    giroflex.position.set(x + 0.5, 2.45, z - 0.4);
    det.add(giroflex);
    posicoesLuminarias.push([x + 0.5, 2.5, z - 0.4]);
  }
  // Bandeira do porto no armazém (vento do fim de tarde).
  const bandeira = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.5, 12, 6),
    new THREE.MeshStandardMaterial({
      map: texturaCanvas((g, w, h) => {
        g.fillStyle = "#1d5a8c"; g.fillRect(0, 0, w, h);
        g.fillStyle = "#f5cd46"; g.fillRect(0, h * 0.42, w, h * 0.16);
        g.fillStyle = "#ffffff";
        g.font = "900 92px system-ui";
        g.textAlign = "center";
        g.fillText("⚓", w / 2, h * 0.78);
      }, 256, 160),
      side: THREE.DoubleSide, roughness: 0.85 }));
  bandeira.position.set(13.4, 6.4, 14.4);
  det.add(bandeira);
  const mastroBand = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 4.6, 8),
    matBranco);
  mastroBand.position.set(12.15, 5.4, 14.4);
  det.add(mastroBand);
}


function construirAtmosferaPorto() {
  grupoHalos = new THREE.Group();
  grupoVolumetrico = new THREE.Group();
  cena.add(grupoHalos, grupoVolumetrico);
  const tex = texturaHalo();
  for (const [x, y, z] of posicoesLuminarias) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, color: 0xffd9a0, transparent: true, opacity: 0.5,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    s.position.set(x, y, z);
    s.scale.set(4.2, 4.2, 1);
    grupoHalos.add(s);
  }
  const N = 340;
  const geo = new THREE.BufferGeometry();
  const base = new Float32Array(N * 3);
  const rnd = aleatorioSemeado(23);
  for (let i = 0; i < N; i++) {
    const x = (rnd() - 0.5) * 50, z = -16 + rnd() * 36;
    base[i * 3] = x;
    base[i * 3 + 1] = Porto.alturaSolo(x, z) + 0.4 + rnd() * 5;
    base[i * 3 + 2] = z;
  }
  geo.setAttribute("position", new THREE.Float32BufferAttribute(base.slice(), 3));
  const pontos = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xffe2b0, size: 0.045, transparent: true, opacity: 0.45,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  pontos.frustumCulled = false;
  poeiraAr = { pontos, base };
  grupoVolumetrico.add(pontos);
}

function iniciarCena() {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  $("tela3d").appendChild(renderer.domElement);
  montarCena(cenarioEscolhido);
}

// Monta (ou remonta) a cena do cenário: prédio noturno ou favela ao fim
// de tarde. Trocar de card na entrada e cair numa sala de código do outro
// cenário reconstrói a cena sem recarregar a página.
function montarCena(cenario) {
  if (!renderer) return;
  cenarioAtual = ["favela", "porto"].includes(cenario) ? cenario : "predio";
  if (cena) {
    cena.traverse((o) => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        for (const campo of ["map", "normalMap", "roughnessMap", "emissiveMap"])
          m[campo]?.dispose?.();
        m.dispose?.();
      }
    });
  }
  remotos.clear();
  rastros.length = 0;
  marcasTiro.length = 0;
  fumacas.length = 0;
  capsulas.length = 0;
  particulas.dados = [];
  texTecidoPersonagem = null;
  posicoesLuminarias = [];
  luzesCena = [];
  grupoCidade = grupoDetalhes = grupoUltra = null;
  grupoHalos = grupoVolumetrico = null;
  poeiraAr = null;
  texturaAguaPorto = null;
  grupoPipas = [];
  luzSpotLobby = null;

  cena = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(74, 16 / 9, 0.06, 520);
  cena.add(camera);
  criarAmbiente(cenarioAtual); // reflexos PBR do cenário

  if (cenarioAtual === "favela") {
    cena.background = new THREE.Color(0x8fc0e8);
    cena.fog = new THREE.Fog(0xd8e2ea, 70, 260);
    // Dia forte como na referência: sol alto e branco, céu azul,
    // sombras marcadas no concreto (única luz com sombra, orçamento
    // de celular).
    cena.add(new THREE.HemisphereLight(0xd8ecff, 0x9a8464, 1.05));
    cena.add(new THREE.AmbientLight(0xffffff, 0.16));
    luzLua = new THREE.DirectionalLight(0xfff3da, 3.7);
    luzLua.position.set(-44, 66, 20);
    luzLua.castShadow = true;
    luzLua.shadow.camera.left = -38; luzLua.shadow.camera.right = 38;
    luzLua.shadow.camera.top = 38; luzLua.shadow.camera.bottom = -38;
    luzLua.shadow.camera.near = 10;
    luzLua.shadow.camera.far = 190;
    luzLua.shadow.mapSize.set(2048, 2048);
    luzLua.shadow.bias = -0.0003;
    luzLua.shadow.normalBias = 0.03;
    luzLua.shadow.radius = 5;
    cena.add(luzLua);
    // Luzes quentes do mercadinho, do bar e da pracinha (sem sombra).
    const pontos = [
      [-9.5, 3.4, 16.8, 0xffc46b, 34, 17], [4.5, 3.2, 16.6, 0xffb35c, 30, 16],
      [17, 3.2, 7, 0xffd9a0, 26, 18], [-7, 6.4, 3.6, 0xffc98a, 20, 15],
      [3, 9.2, -10.4, 0xffc98a, 20, 15], [0, 11.6, -17.6, 0xffd9a0, 22, 16],
      [-17, 4.8, 10.8, 0xffc98a, 18, 14], [17, 7.8, -3.4, 0xffc98a, 18, 14],
    ];
    for (const [x, y, z, cor, intensidade, alcance] of pontos) {
      const luz = new THREE.PointLight(cor, intensidade, alcance, 1.8);
      luz.position.set(x, y, z);
      cena.add(luz);
      luzesCena.push(luz);
    }
    construirFavela();
    construirAtmosferaFavela();
  } else if (cenarioAtual === "porto") {
    cena.background = new THREE.Color(0x8fc0e8);
    cena.fog = new THREE.Fog(0xdcc9a8, 80, 300);
    // Fim de tarde no cais: sol baixo e dourado vindo do mar (oeste),
    // sombras longas entre os contêineres.
    cena.add(new THREE.HemisphereLight(0xd8ecff, 0x8a7a5c, 1.0));
    cena.add(new THREE.AmbientLight(0xffffff, 0.15));
    luzLua = new THREE.DirectionalLight(0xffdfae, 3.6);
    luzLua.position.set(-58, 42, -26);
    luzLua.castShadow = true;
    luzLua.shadow.camera.left = -42; luzLua.shadow.camera.right = 42;
    luzLua.shadow.camera.top = 42; luzLua.shadow.camera.bottom = -42;
    luzLua.shadow.camera.near = 10;
    luzLua.shadow.camera.far = 220;
    luzLua.shadow.mapSize.set(2048, 2048);
    luzLua.shadow.bias = -0.0003;
    luzLua.shadow.normalBias = 0.03;
    luzLua.shadow.radius = 5;
    cena.add(luzLua);
    const pontos = [
      [19, 3.6, 16.8, 0xffc46b, 30, 17], [-16, 5, -5, 0xffd9a0, 22, 18],
      [16, 5, -5, 0xffd9a0, 22, 18], [0, 6, -9, 0xffe2b0, 24, 20],
      [-19.8, 8.6, -12, 0xfff0d0, 20, 16],
    ];
    for (const [x, y, z, cor, intensidade, alcance] of pontos) {
      const luz = new THREE.PointLight(cor, intensidade, alcance, 1.8);
      luz.position.set(x, y, z);
      cena.add(luz);
      luzesCena.push(luz);
    }
    construirPorto();
    construirAtmosferaPorto();
  } else {
    cena.background = new THREE.Color(0x0a1026);
    cena.fog = new THREE.Fog(0x11162e, 42, 175);
    // Iluminação cinematográfica: base fria da noite + interior quente.
    cena.add(new THREE.HemisphereLight(0xcfe0ff, 0x4a3a28, 0.5));
    cena.add(new THREE.AmbientLight(0xffe9d0, 0.16));
    // Luar entrando pela fachada de vidro, com sombra suave (única luz
    // com sombra: orçamento de celular). Resolução sobe no Ultra.
    luzLua = new THREE.DirectionalLight(0xa9c6ff, 2.3);
    luzLua.position.set(30, 40, 48);
    luzLua.castShadow = true;
    luzLua.shadow.camera.left = -27; luzLua.shadow.camera.right = 27;
    luzLua.shadow.camera.top = 27; luzLua.shadow.camera.bottom = -27;
    luzLua.shadow.camera.near = 8;
    luzLua.shadow.camera.far = 140;
    luzLua.shadow.mapSize.set(2048, 2048);
    luzLua.shadow.bias = -0.0003;
    luzLua.shadow.normalBias = 0.025;
    luzLua.shadow.radius = 5;
    cena.add(luzLua);
    // Foco quente dos pendentes sobre o lobby (sem sombra).
    luzSpotLobby = new THREE.SpotLight(0xffbe78, 190, 22, 0.95, 0.85, 1.6);
    luzSpotLobby.position.set(0, 6.3, 6.4);
    luzSpotLobby.target.position.set(0, 0, 6.4);
    cena.add(luzSpotLobby, luzSpotLobby.target);
    // Luzes quentes/frias do interior (sem sombra, pra caber no celular).
    const pontos = [
      [0, 4.6, 6.4, 0xffc46b, 62, 27], [-9, 2.9, -4, 0xffe9bb, 27, 18],
      [9, 2.9, -4, 0xffe9bb, 27, 18], [-1, 2.9, -8.6, 0xd8ecff, 24, 16],
      [0, ANDAR_Y + 2.9, 0.6, 0xffe9bb, 32, 20], [-13, ANDAR_Y + 2.9, 6, 0xffd9a0, 25, 17],
      [13, ANDAR_Y + 2.9, 6, 0xffd9a0, 25, 17], [0, ANDAR_Y + 2.9, 10.8, 0xffc46b, 21, 15],
    ];
    for (const [x, y, z, cor, intensidade, alcance] of pontos) {
      const luz = new THREE.PointLight(cor, intensidade, alcance, 1.8);
      luz.position.set(x, y, z);
      cena.add(luz);
      luzesCena.push(luz);
    }
    construirCidade();
    construirPredio(criarTexturas());
    construirAtmosfera();
  }
  construirSombrasContato();
  grupoPersonagens = new THREE.Group();
  cena.add(grupoPersonagens);
  sincronizarRemotos();
  criarArma();
  iniciarEfeitos();
  redimensionar();
  aplicarQualidade();
}

// Oclusão de ambiente falsa: manchas escuras fundidas sob objetos e
// coberturas (mesas, caixas, carros, tonéis), um draw call por cenário.
function construirSombrasContato() {
  const mapa = mapaAtual();
  const tex = texturaCanvas((g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
    grad.addColorStop(0, "rgba(0,0,0,.85)");
    grad.addColorStop(0.62, "rgba(0,0,0,.42)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }, 128, 128);
  const ignorar = new Set(["parede", "parede-cor", "vidro", "janela", "grade",
    "limite", "piso", "teto", "laje-favela", "muro-contencao", "degrau",
    "degrau-favela", "escada", "rampa"]);
  const partes = [];
  for (const c of mapa.CAIXAS) {
    if (ignorar.has(c.tipo) || c.tipo.startsWith("casa-")) continue;
    const altura = c.y1 - c.y0;
    if (altura < 0.35 || c.w > 7 || c.d > 7) continue;
    partes.push({
      geo: new THREE.PlaneGeometry(c.w + 0.85, c.d + 0.85),
      x: c.x, y: c.y0 + 0.025, z: c.z, rx: -Math.PI / 2,
    });
  }
  if (!partes.length) return;
  const mesh = meshFundido(partes, new THREE.MeshBasicMaterial({
    map: tex, transparent: true, opacity: 0.5, depthWrite: false,
  }));
  mesh.renderOrder = 1;
  cena.add(mesh);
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

// ---------- Arma em primeira pessoa com mãos de luva (estilo CS) ----------
function criarArma() {
  arma = new THREE.Group();
  // Metal com marcações gravadas, trilho, supressor, mira holográfica.
  const texArma = texturaCanvas((g, w, h) => {
    g.fillStyle = "#2c2f36"; g.fillRect(0, 0, w, h);
    ruido(g, w, h, ["#343842", "#24272e", "#3d424e"], 1600, 2);
    g.fillStyle = "rgba(230,235,242,.8)";
    g.font = "900 34px system-ui";
    g.fillText("JD-15", 26, 58);
    g.font = "700 21px system-ui";
    g.fillStyle = "rgba(230,235,242,.55)";
    g.fillText("5.56 × 45  •  JOGOSDAQUI", 26, 92);
    g.fillStyle = "#14161a";
    g.fillRect(w * 0.52, h * 0.3, w * 0.3, h * 0.34); // janela de ejeção
    g.fillStyle = "rgba(255,255,255,.14)";
    g.fillRect(w * 0.52, h * 0.3, w * 0.3, 4);
  }, 512, 256);
  const matMetal = new THREE.MeshStandardMaterial({
    map: texArma, roughness: 0.34, metalness: 0.85, envMapIntensity: 1.25,
  });
  const matPreto = new THREE.MeshStandardMaterial({
    color: 0x1e2126, roughness: 0.42, metalness: 0.8, envMapIntensity: 1.1,
  });
  const matDetalhe = new THREE.MeshStandardMaterial({
    color: 0x5a6238, roughness: 0.55, metalness: 0.35, envMapIntensity: 0.9,
  });
  const corpo = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.13, 0.52), matMetal);
  // Trilho superior com dentes.
  const dentes = [];
  for (let i = 0; i < 13; i++)
    dentes.push({ x: 0, y: 0.078, z: 0.2 - i * 0.055 });
  arma.add(instanciar(new THREE.BoxGeometry(0.05, 0.025, 0.03), matPreto, dentes));
  const cano = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.3, 14), matPreto);
  cano.rotation.x = Math.PI / 2;
  cano.position.set(0, 0.035, -0.4);
  const supressor = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.2, 18), matMetal);
  supressor.rotation.x = Math.PI / 2;
  supressor.position.set(0, 0.035, -0.62);
  const aneis = [];
  for (let i = 0; i < 4; i++)
    aneis.push({ x: 0, y: 0.035, z: -0.56 - i * 0.045, rx: Math.PI / 2 });
  arma.add(instanciar(new THREE.TorusGeometry(0.033, 0.005, 8, 20), matDetalhe, aneis));
  const guardaMao = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.095, 0.26), matDetalhe);
  guardaMao.position.set(0, 0.008, -0.3);
  const furos = [];
  for (let i = 0; i < 5; i++) for (const sx of [-0.036, 0.036])
    furos.push({ x: sx, y: 0.01, z: -0.4 + i * 0.05, rz: Math.PI / 2 });
  arma.add(instanciar(new THREE.CylinderGeometry(0.011, 0.011, 0.006, 10), matPreto, furos));
  // Carregador curvado em segmentos (grupo próprio pra animar a recarga).
  armaMag = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.1, 0.085), matPreto);
    seg.position.set(0, -0.11 - i * 0.075, -0.05 - i * 0.028);
    seg.rotation.x = 0.16 + i * 0.14;
    armaMag.add(seg);
  }
  const baseMag = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.03, 0.1), matDetalhe);
  baseMag.position.set(0, -0.335, -0.125);
  baseMag.rotation.x = 0.42;
  armaMag.add(baseMag);
  for (let i = 0; i < 4; i++) { // nervuras do carregador
    const nervura = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.018, 0.095), matDetalhe);
    nervura.position.set(0, -0.13 - i * 0.07, -0.058 - i * 0.026);
    nervura.rotation.x = 0.2 + i * 0.13;
    armaMag.add(nervura);
  }
  arma.add(armaMag);
  const coronha = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.115, 0.22), matPreto);
  coronha.position.set(0, -0.008, 0.35);
  const apoio = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.16, 0.045), matDetalhe);
  apoio.position.set(0, -0.02, 0.47);
  const punho = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.15, 0.07), matPreto);
  punho.position.set(0, -0.13, 0.17);
  punho.rotation.x = 0.42;
  const guardaGatilho = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 8, 18, Math.PI), matPreto);
  guardaGatilho.position.set(0, -0.085, 0.06);
  guardaGatilho.rotation.z = Math.PI;
  guardaGatilho.rotation.y = Math.PI / 2;
  const seletor = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.09, 10), matDetalhe);
  seletor.rotation.z = Math.PI / 2;
  seletor.position.set(0, -0.01, 0.14);
  // Mira holográfica com lente de vidro e ponto vermelho.
  const baseMira = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.035, 0.13), matPreto);
  baseMira.position.set(0, 0.105, -0.02);
  const aroMira = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.085, 0.025), matPreto);
  aroMira.position.set(0, 0.16, -0.07);
  const lente = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 0.065),
    new THREE.MeshPhysicalMaterial({
      color: 0x9fd4ff, transparent: true, opacity: 0.4, roughness: 0.03,
      metalness: 0.4, envMapIntensity: 2.4, side: THREE.DoubleSide,
    }));
  lente.position.set(0, 0.16, -0.083);
  const pontoVermelho = new THREE.Mesh(new THREE.SphereGeometry(0.0075, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  pontoVermelho.position.set(0, 0.16, -0.085);
  // Alça de transporte clássica sobre o receptor (como na referência).
  const alca = new THREE.Group();
  const alcaTopo = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.035, 0.34), matPreto);
  alcaTopo.position.set(0, 0.205, 0.08);
  const alcaFrente = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.11, 0.04), matPreto);
  alcaFrente.position.set(0, 0.145, -0.07);
  alcaFrente.rotation.x = -0.35;
  const alcaTras = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.11, 0.04), matPreto);
  alcaTras.position.set(0, 0.145, 0.23);
  alcaTras.rotation.x = 0.3;
  alca.add(alcaTopo, alcaFrente, alcaTras);
  arma.add(alca);
  const miraDianteira = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.055, 0.02), matPreto);
  miraDianteira.position.set(0, 0.085, -0.5);
  arma.add(corpo, cano, supressor, guardaMao, coronha, apoio, punho,
    guardaGatilho, seletor, baseMira, aroMira, lente, pontoVermelho, miraDianteira);

  // Mãos de luva inteiras segurando a arma, como nas referências:
  // esquerda abraça o guarda-mão, direita no punho com dedo no gatilho.
  // Luva preta sem dedos (ponta dos dedos de pele), manga verde-oliva e
  // antebraço saindo da parte de baixo da tela — nada de pedaço solto.
  const matLuva = new THREE.MeshStandardMaterial({
    color: 0x23211e, roughness: 0.88, metalness: 0.05, envMapIntensity: 0.45,
  });
  const matPeleMao = new THREE.MeshStandardMaterial({
    color: 0xd9a678, roughness: 0.62, envMapIntensity: 0.4,
  });
  const texManga = texturaCanvas((g, w, h) => {
    g.fillStyle = "#5d6f80"; g.fillRect(0, 0, w, h);
    const rndM = aleatorioSemeado(9);
    for (let i = 0; i < 60; i++) {
      g.fillStyle = ["#48596a", "#71869a", "#3d4c5c", "#8296a8"][i % 4];
      g.beginPath();
      g.ellipse(rndM() * w, rndM() * h, 16 + rndM() * 42, 9 + rndM() * 24, rndM() * 3, 0, 7);
      g.fill();
    }
  }, 256, 256);
  const matManga = new THREE.MeshStandardMaterial({
    map: texManga, roughness: 0.95, envMapIntensity: 0.3,
  });
  const dedo = (x, y, z, rx, ry, rz, comp = 0.055) => ([
    { geo: new THREE.CapsuleGeometry(0.016, comp, 4, 10), x, y, z, rx, ry, rz },
  ]);
  // Mão esquerda (grupo próprio: acompanha o carregador na recarga).
  maoEsquerda = new THREE.Group();
  const palmaE = [];
  palmaE.push({ geo: new THREE.SphereGeometry(0.052, 16, 12), x: -0.012, y: -0.062, z: -0.32, sx: 1.15, sy: 0.72, sz: 1.5 });
  for (let i = 0; i < 4; i++) // dedos enrolados por cima do guarda-mão
    palmaE.push(...dedo(0.012, -0.018, -0.395 + i * 0.05, 0, 0, Math.PI / 2.25, 0.05));
  palmaE.push(...dedo(-0.055, -0.045, -0.27, 0.7, 0, 0.9, 0.045)); // polegar
  maoEsquerda.add(meshFundido(palmaE, matLuva));
  const pontasE = [];
  for (let i = 0; i < 4; i++)
    pontasE.push({ geo: new THREE.SphereGeometry(0.015, 10, 8), x: 0.052, y: -0.038, z: -0.395 + i * 0.05 });
  maoEsquerda.add(meshFundido(pontasE, matPeleMao));
  // Antebraço esquerdo: manga oliva + pele, saindo pra baixo-esquerda.
  maoEsquerda.add(tuboEntre({ x: -0.03, y: -0.07, z: -0.3 }, { x: -0.17, y: -0.34, z: 0.02 }, 0.052, matManga));
  maoEsquerda.add(tuboEntre({ x: -0.155, y: -0.3, z: -0.02 }, { x: -0.2, y: -0.44, z: 0.1 }, 0.047, matPeleMao));
  arma.add(maoEsquerda);
  // Mão direita no punho, dedo indicador estendido pro gatilho.
  const maoDireita = new THREE.Group();
  const palmaD = [];
  palmaD.push({ geo: new THREE.SphereGeometry(0.052, 16, 12), x: 0.012, y: -0.16, z: 0.185, sx: 1.05, sy: 1.35, sz: 0.95, rx: 0.42 });
  for (let i = 0; i < 3; i++) // dedos enrolados no punho
    palmaD.push(...dedo(-0.01, -0.13 - i * 0.042, 0.145 + i * 0.02, 0.42, 0, Math.PI / 2.2, 0.045));
  palmaD.push(...dedo(0.045, -0.115, 0.13, 0.9, 0, -0.7, 0.04)); // polegar
  maoDireita.add(meshFundido(palmaD, matLuva));
  maoDireita.add(meshFundido([
    ...dedo(0.02, -0.098, 0.085, Math.PI / 2.4, 0, 0.15, 0.05), // indicador no gatilho
  ], matPeleMao));
  // Antebraço direito saindo pra baixo-direita, manga + pele.
  maoDireita.add(tuboEntre({ x: 0.03, y: -0.21, z: 0.22 }, { x: 0.16, y: -0.46, z: 0.42 }, 0.055, matManga));
  maoDireita.add(tuboEntre({ x: 0.145, y: -0.42, z: 0.38 }, { x: 0.19, y: -0.56, z: 0.5 }, 0.049, matPeleMao));
  arma.add(maoDireita);

  // Clarão do disparo na ponta do supressor (sprite + cruz aditiva).
  const texFlash = texturaCanvas((g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    grad.addColorStop(0, "rgba(255,252,230,1)");
    grad.addColorStop(0.3, "rgba(255,196,86,.95)");
    grad.addColorStop(0.65, "rgba(255,130,40,.45)");
    grad.addColorStop(1, "rgba(255,110,25,0)");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.fillStyle = "rgba(255,240,200,.9)";
    g.beginPath();
    g.moveTo(w / 2, 0); g.lineTo(w * 0.56, h * 0.42); g.lineTo(w, h / 2);
    g.lineTo(w * 0.56, h * 0.58); g.lineTo(w / 2, h); g.lineTo(w * 0.44, h * 0.58);
    g.lineTo(0, h / 2); g.lineTo(w * 0.44, h * 0.42);
    g.closePath(); g.fill();
  }, 256, 256);
  flashArma = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texFlash, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  flashArma.scale.set(0.5, 0.5, 1);
  flashArma.position.set(0, 0.035, -0.76);
  flashArma.visible = false;
  arma.add(flashArma);
  luzFlash = new THREE.PointLight(0xffb35c, 0, 10, 1.8);
  luzFlash.position.set(0, 0.12, -0.8);
  arma.add(luzFlash);

  // Grande no canto inferior direito, como nas referências clássicas.
  arma.scale.setScalar(1.52);
  arma.position.set(0.34, -0.34, -0.58);
  arma.rotation.y = 0.045;
  camera.add(arma);
}

// ---------- Personagens dos outros jogadores ----------
let texTecidoPersonagem = null;
function criarPersonagem(cor, nome) {
  const grupo = new THREE.Group();
  if (!texTecidoPersonagem) {
    texTecidoPersonagem = texturaCanvas((g, w, h) => {
      g.fillStyle = "#c9c9c9"; g.fillRect(0, 0, w, h);
      const rnd = aleatorioSemeado(3);
      for (let i = 0; i < 46; i++) { // camuflagem suave em cinza pra tingir
        g.fillStyle = ["#a8a8a8", "#8f8f8f", "#d8d8d8", "#b5b5b5"][i % 4];
        g.beginPath();
        g.ellipse(rnd() * w, rnd() * h, 18 + rnd() * 44, 10 + rnd() * 26, rnd() * 3, 0, 7);
        g.fill();
      }
      for (let y = 0; y < h; y += 3) {
        g.fillStyle = "rgba(60,60,60,.22)";
        g.fillRect(0, y, w, 1);
      }
    }, 256, 256);
  }
  const matCor = new THREE.MeshStandardMaterial({
    map: texTecidoPersonagem, color: cor, roughness: 0.92, envMapIntensity: 0.3,
  });
  // Uniforme militar camuflado azul-acinzentado como na referência
  // (a cor do jogador fica nos bolsos do colete, pra identificar).
  const matUniforme = new THREE.MeshStandardMaterial({
    map: texTecidoPersonagem, color: 0x64788c, roughness: 0.95, envMapIntensity: 0.3,
  });
  const matMadeiraArma = new THREE.MeshStandardMaterial({
    color: 0x8a5a33, roughness: 0.62, metalness: 0.05, envMapIntensity: 0.5,
  });
  const matPele = new THREE.MeshStandardMaterial({ color: 0xe8b98d, roughness: 0.65, envMapIntensity: 0.35 });
  const matEscuro = new THREE.MeshStandardMaterial({
    map: texTecidoPersonagem, color: 0x353a44, roughness: 0.95, envMapIntensity: 0.25,
  });
  const matMetal = new THREE.MeshStandardMaterial({
    color: 0x272b32, roughness: 0.36, metalness: 0.82, envMapIntensity: 1.1,
  });
  const matViseira = new THREE.MeshPhysicalMaterial({
    color: 0x1a2c44, roughness: 0.05, metalness: 0.7,
    envMapIntensity: 2.2, transparent: true, opacity: 0.92,
  });

  // Tronco fundido por material: corpo+mochila+bolsos (cor do jogador),
  // colete+cinto+ombreiras (escuro), antena do rádio (metal).
  const torso = new THREE.Group();
  const bolsos = [];
  for (let i = 0; i < 3; i++)
    bolsos.push({ geo: new THREE.BoxGeometry(0.13, 0.17, 0.07), x: -0.16 + i * 0.16, y: 1.02, z: 0.23 });
  bolsos.push(
    { geo: new THREE.BoxGeometry(0.13, 0.17, 0.07), x: -0.12, y: 1.3, z: 0.23 },
    { geo: new THREE.BoxGeometry(0.13, 0.17, 0.07), x: 0.13, y: 1.3, z: 0.23 });
  torso.add(meshFundido([
    { geo: new THREE.CapsuleGeometry(0.33, 0.52, 6, 18), y: 1.04, sz: 0.82 },
    { geo: new THREE.BoxGeometry(0.44, 0.56, 0.22), y: 1.16, z: -0.32 },
  ], matUniforme, true));
  torso.add(meshFundido(bolsos, matCor, true)); // bolsos do colete na cor dele
  torso.add(meshFundido([
    { geo: new THREE.BoxGeometry(0.4, 0.3, 0.12), y: 0.98, z: -0.46 }, // bolso da mochila
    { geo: new THREE.BoxGeometry(0.34, 0.18, 0.1), y: 1.32, z: -0.45 },
    { geo: new THREE.BoxGeometry(0.09, 0.52, 0.05), x: -0.2, y: 1.22, z: 0.24 }, // tiras do colete
    { geo: new THREE.BoxGeometry(0.09, 0.52, 0.05), x: 0.2, y: 1.22, z: 0.24 },
    { geo: new THREE.BoxGeometry(0.55, 0.6, 0.4), y: 1.14 },
    { geo: new THREE.CylinderGeometry(0.35, 0.36, 0.11, 18), y: 0.8, sz: 0.82 },
    { geo: new THREE.SphereGeometry(0.17, 16, 12), x: -0.44, y: 1.42, sy: 0.78 },
    { geo: new THREE.SphereGeometry(0.17, 16, 12), x: 0.44, y: 1.42, sy: 0.78 },
  ], matEscuro, true));
  torso.add(meshFundido([
    { geo: new THREE.CylinderGeometry(0.006, 0.006, 0.5, 6), x: 0.18, y: 1.72, z: -0.34, rz: -0.12 },
  ], matMetal));
  grupo.add(torso);

  // Cabeça com capacete, viseira espelhada e faixa (fundida por material).
  const cabecaGrupo = new THREE.Group();
  cabecaGrupo.add(meshFundido([
    { geo: new THREE.SphereGeometry(0.285, 22, 18), y: 1.79 },
  ], matPele, true));
  cabecaGrupo.add(meshFundido([
    { geo: new THREE.SphereGeometry(0.325, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2), y: 1.85 },
    { geo: new THREE.CylinderGeometry(0.3, 0.37, 0.045, 22), y: 1.9, z: 0.28 },
  ], matUniforme, true));
  cabecaGrupo.add(meshFundido([
    { geo: new THREE.SphereGeometry(0.295, 22, 10, -0.75, 1.5, 1.05, 0.62), y: 1.79, ry: Math.PI / 2 },
  ], matViseira));
  cabecaGrupo.add(meshFundido([
    { geo: new THREE.TorusGeometry(0.315, 0.028, 8, 24), y: 1.88, rx: Math.PI / 2 },
  ], matEscuro));
  grupo.add(cabecaGrupo);

  const membros = {};
  for (const [nomeMembro, x, y] of [
    ["bracoE", -0.47, 1.36], ["bracoD", 0.47, 1.36],
    ["pernaE", -0.18, 0.66], ["pernaD", 0.18, 0.66],
  ]) {
    const pivo = new THREE.Group();
    pivo.position.set(x, y, 0);
    const ehPerna = nomeMembro.startsWith("perna");
    if (ehPerna) {
      pivo.add(meshFundido([
        { geo: new THREE.CapsuleGeometry(0.125, 0.4, 6, 14), y: -0.28 },
        { geo: new THREE.BoxGeometry(0.16, 0.2, 0.2), x: 0.17, y: -0.18, z: 0.02 }, // coldre/bolsos na coxa
      ], matUniforme, true));
      pivo.add(meshFundido([
        { geo: new THREE.BoxGeometry(0.17, 0.13, 0.34), y: -0.6, z: 0.07 }, // bota
        { geo: new THREE.CylinderGeometry(0.115, 0.13, 0.16, 12), y: -0.5 },
      ], matEscuro, true));
      pivo.add(meshFundido([
        { geo: new THREE.SphereGeometry(0.125, 14, 10), y: -0.34, z: 0.07, sy: 1.15, sz: 0.62 },
      ], matMetal));
    } else {
      pivo.add(meshFundido([
        { geo: new THREE.CapsuleGeometry(0.105, 0.38, 6, 14), y: -0.3 },
      ], matUniforme, true));
      pivo.add(meshFundido([
        { geo: new THREE.SphereGeometry(0.095, 14, 10), y: -0.58 },
      ], matEscuro));
    }
    grupo.add(pivo);
    membros[nomeMembro] = pivo;
  }
  // Braços segurando a arma apontada pra frente (personagem dos outros).
  membros.bracoE.rotation.x = -1.25;
  membros.bracoD.rotation.x = -1.35;
  const armaRemota = new THREE.Group();
  armaRemota.add(meshFundido([
    { geo: new THREE.BoxGeometry(0.07, 0.12, 0.6) },
    { geo: new THREE.CylinderGeometry(0.028, 0.028, 0.3, 14), y: 0.03, z: 0.58, rx: Math.PI / 2 },
    { geo: new THREE.BoxGeometry(0.055, 0.2, 0.09), y: -0.15, z: 0.08, rx: 0.2 },
    { geo: new THREE.BoxGeometry(0.058, 0.11, 0.2), y: -0.01, z: -0.38 },
    { geo: new THREE.BoxGeometry(0.055, 0.09, 0.1), y: 0.12, z: 0.02 },
  ], matMetal, true));
  armaRemota.add(meshFundido([
    { geo: new THREE.BoxGeometry(0.065, 0.09, 0.24), z: 0.36 },
    { geo: new THREE.BoxGeometry(0.06, 0.1, 0.2), y: -0.01, z: -0.34 },
  ], matMadeiraArma));
  const pontoArma = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  pontoArma.position.set(0, 0.13, 0.08);
  armaRemota.add(pontoArma);
  const flashRemoto = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texturaHalo(), color: 0xffc46b, transparent: true, opacity: 0.95,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  flashRemoto.scale.set(0.55, 0.55, 1);
  flashRemoto.position.set(0, 0.03, 0.82);
  flashRemoto.visible = false;
  armaRemota.add(flashRemoto);
  armaRemota.position.set(0.16, 1.42, 0.42);
  grupo.add(armaRemota);

  // Sombra de contato sob os pés (oclusão de ambiente falsa): ancora o
  // personagem no chão mesmo quando a sombra dinâmica está longe.
  const sombraContato = new THREE.Mesh(
    new THREE.CircleGeometry(0.52, 24),
    new THREE.MeshBasicMaterial({
      color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false,
    }));
  sombraContato.rotation.x = -Math.PI / 2;
  sombraContato.position.y = 0.02;
  grupo.add(sombraContato);

  // Escudo de nascimento (bolha translúcida)
  const escudo = new THREE.Mesh(new THREE.SphereGeometry(0.85, 24, 18),
    new THREE.MeshPhysicalMaterial({
      color: 0x7df3ff, transparent: true, opacity: 0.2, roughness: 0.05,
      metalness: 0.3, envMapIntensity: 2.2,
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

  grupo.userData = {
    membros, faseAndar: Math.random() * 6, canvas, texNome, escudo, armaRemota,
    sombraContato,
    torso, cabecaGrupo, flashRemoto,
  };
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
  g.fillStyle = r.robo ? "#a8c8e8" : "#7cc4ff";
  g.fillText(nome, 128, 24);
  // Barra de vida
  g.fillStyle = "rgba(8,14,6,.8)";
  g.fillRect(48, 52, 160, 17);
  const fracao = Math.max(0, Math.min(1, r.hp / 100));
  g.fillStyle = fracao > 0.34 ? "#4ade5a" : "#e5484d";
  g.fillRect(51, 55, 154 * fracao, 11);
  g.fillStyle = "#7cc4ff"; // setinha sob o nome, como na referência
  g.beginPath(); g.moveTo(118, 74); g.lineTo(138, 74); g.lineTo(128, 83);
  g.closePath(); g.fill();
  texNome.needsUpdate = true;
}

function animarPersonagem(r, velocidade, dt) {
  const u = r.grupo.userData;
  u.faseAndar += dt * (4 + velocidade * 2.2);
  const balanco = Math.min(1, velocidade / 3) * 0.85;
  const s = Math.sin(u.faseAndar) * balanco;
  u.membros.pernaE.rotation.x = -s;
  u.membros.pernaD.rotation.x = s;
  u.membros.pernaE.position.y = 0.66 + Math.max(0, s) * 0.05;
  u.membros.pernaD.position.y = 0.66 + Math.max(0, -s) * 0.05;
  // Braços ficam na arma, só balançam de leve com o passo.
  u.membros.bracoE.rotation.x = -1.25 + s * 0.14;
  u.membros.bracoD.rotation.x = -1.35 - s * 0.14;
  // Tronco sobe/desce e inclina com a corrida, cabeça acompanha.
  const sobe = Math.abs(Math.cos(u.faseAndar)) * 0.055 * balanco;
  u.torso.position.y = sobe;
  u.torso.rotation.x = balanco * 0.16; // inclina pra frente na corrida
  u.cabecaGrupo.position.y = sobe * 0.8;
  r.grupo.rotation.z = Math.sin(u.faseAndar) * 0.045 * balanco;
  u.armaRemota.position.y = 1.42 + sobe * 0.7;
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

// ---------- Efeitos: rastros, impactos por material, marcas, fumaça ----------
const rastros = [];
const particulas = { pontos: null, dados: [] };
const marcasTiro = [];
const fumacas = [];
const capsulas = [];
let texMarcaTiro = null, texFumaca = null;

function iniciarEfeitos() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(900 * 3), 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(900 * 3), 3));
  particulas.pontos = new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.05, vertexColors: true, transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  particulas.pontos.frustumCulled = false;
  cena.add(particulas.pontos);
  texMarcaTiro = texturaCanvas((g, w, h) => {
    g.clearRect(0, 0, w, h);
    const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    grad.addColorStop(0, "rgba(12,10,8,.95)");
    grad.addColorStop(0.28, "rgba(30,26,20,.8)");
    grad.addColorStop(0.55, "rgba(70,60,48,.35)");
    grad.addColorStop(1, "rgba(70,60,48,0)");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(25,20,15,.65)"; g.lineWidth = 3;
    const rnd = aleatorioSemeado(8);
    for (let i = 0; i < 7; i++) {
      const ang = rnd() * Math.PI * 2, comp = 26 + rnd() * 34;
      g.beginPath(); g.moveTo(w / 2, h / 2);
      g.lineTo(w / 2 + Math.cos(ang) * comp, h / 2 + Math.sin(ang) * comp);
      g.stroke();
    }
  }, 128, 128);
  texMarcaTiro.wrapS = texMarcaTiro.wrapT = THREE.ClampToEdgeWrapping;
  texFumaca = texturaCanvas((g, w, h) => {
    g.clearRect(0, 0, w, h);
    const rnd = aleatorioSemeado(4);
    for (let i = 0; i < 16; i++) {
      const x = w / 2 + (rnd() - 0.5) * w * 0.45;
      const y = h / 2 + (rnd() - 0.5) * h * 0.45;
      const r = 14 + rnd() * 30;
      const grad = g.createRadialGradient(x, y, 1, x, y, r);
      grad.addColorStop(0, "rgba(205,210,218,.34)");
      grad.addColorStop(1, "rgba(205,210,218,0)");
      g.fillStyle = grad;
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    }
  }, 128, 128);
  texFumaca.wrapS = texFumaca.wrapT = THREE.ClampToEdgeWrapping;
}

function tracante(de, para, cor = 0xffe9a0) {
  const dir = new THREE.Vector3(para.x - de.x, para.y - de.y, para.z - de.z);
  const comp = dir.length();
  if (comp < 0.1) return;
  const grupo = new THREE.Group();
  const nucleo = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, comp, 5, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xfff6d8, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
  const brilho = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.032, comp, 6, 1, true),
    new THREE.MeshBasicMaterial({
      color: cor, transparent: true, opacity: 0.22,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
  grupo.add(nucleo, brilho);
  grupo.position.set((de.x + para.x) / 2, (de.y + para.y) / 2, (de.z + para.z) / 2);
  grupo.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  cena.add(grupo);
  rastros.push({ grupo, nucleo, brilho, ate: performance.now() + 95 });
}

// Normal da face atingida (pra marca de tiro e direção das partículas).
function normalCaixa(caixa, ponto) {
  const dists = [
    [Math.abs(ponto.x - (caixa.x - caixa.w / 2)), -1, 0, 0],
    [Math.abs(ponto.x - (caixa.x + caixa.w / 2)), 1, 0, 0],
    [Math.abs(ponto.y - caixa.y0), 0, -1, 0],
    [Math.abs(ponto.y - caixa.y1), 0, 1, 0],
    [Math.abs(ponto.z - (caixa.z - caixa.d / 2)), 0, 0, -1],
    [Math.abs(ponto.z - (caixa.z + caixa.d / 2)), 0, 0, 1],
  ].sort((a, b) => a[0] - b[0]);
  const [, x, y, z] = dists[0];
  return { x, y, z };
}

const EFEITO_MATERIAL = {
  jogador: { cores: [0xff6b5e, 0xe5484d, 0xffa08a], vel: 2.4, grav: 5 },
  vidro: { cores: [0xbdf3ff, 0x7df3ff, 0xffffff], vel: 3.4, grav: 7 },
  grade: { cores: [0xbdf3ff, 0x7df3ff, 0xffffff], vel: 3.4, grav: 7 },
  janela: { cores: [0xbdf3ff, 0x9fd4ff, 0xffffff], vel: 3.2, grav: 7 },
  elevador: { cores: [0xffd166, 0xff9f43, 0xfff3b0], vel: 4.2, grav: 9 },
  geladeira: { cores: [0xffd166, 0xff9f43, 0xffffff], vel: 3.8, grav: 9 },
  mesa: { cores: [0xc98d54, 0x9c6b3a, 0xe0aa6e], vel: 2.2, grav: 6.5 },
  balcao: { cores: [0xc98d54, 0x9c6b3a, 0xe0aa6e], vel: 2.2, grav: 6.5 },
  estante: { cores: [0xa93226, 0x1f618d, 0xd5d8dc], vel: 2.4, grav: 6.5 },
  caixa: { cores: [0xd8b078, 0xb07f45, 0xe8cc9a], vel: 1.8, grav: 4.5 },
  sofa: { cores: [0x8fb8d8, 0x5b84ad, 0xcfe4f4], vel: 1.5, grav: 3.5 },
  degrau: { cores: [0xb98aa8, 0x7a4066, 0xd8b8cc], vel: 1.6, grav: 4 },
  telhado: { cores: [0xc46a42, 0x9a4a2c, 0xe08a5a], vel: 2.6, grav: 7 },
  "muro-contencao": { cores: [0x998a70, 0x7a6c58, 0xc4bcae], vel: 2.2, grav: 6 },
  "laje-favela": { cores: [0xc4bcae, 0x9d9484, 0xe2dcc8], vel: 2, grav: 5.5 },
  "degrau-favela": { cores: [0xcfc4ae, 0xa89a82, 0xe8e0cc], vel: 2, grav: 5.5 },
  "caixa-dagua": { cores: [0x4a9ae8, 0x2470c8, 0xa8d4ff], vel: 3, grav: 7 },
  tonel: { cores: [0xffd166, 0xff9f43, 0x7ab8e8], vel: 4, grav: 9 },
  carro: { cores: [0xffd166, 0xff9f43, 0xfff3b0], vel: 4.2, grav: 9 },
  moto: { cores: [0xffd166, 0xff9f43, 0xd8dee8], vel: 4, grav: 9 },
  "caixa-favela": { cores: [0xd8b078, 0xb07f45, 0xe8cc9a], vel: 1.8, grav: 4.5 },
  arvore: { cores: [0x5ca24e, 0x3d7a3a, 0x8a6a44], vel: 2, grav: 4 },
  poste: { cores: [0xc4bcae, 0x9d9484, 0xffe9a0], vel: 2.4, grav: 6 },
};
const EFEITO_PADRAO = { cores: [0xd8c8a8, 0xb8a888, 0xf0e4c8], vel: 2, grav: 5 };

function impacto(ponto, emJogador, tipo = null, normal = null) {
  const efeito = emJogador ? EFEITO_MATERIAL.jogador
    : EFEITO_MATERIAL[tipo]
      || (tipo?.startsWith("casa-") ? { cores: [0xe8dcc4, 0xcbb894, 0xf4eedd], vel: 2.1, grav: 5.5 } : null)
      || EFEITO_PADRAO;
  const n = [4, 8, 13, 18][nivelQualidade()];
  for (let i = 0; i < n; i++) {
    particulas.dados.push({
      x: ponto.x, y: ponto.y, z: ponto.z,
      vx: (Math.random() - 0.5) * efeito.vel + (normal?.x || 0) * efeito.vel * 0.55,
      vy: Math.random() * efeito.vel * 0.8 + (normal?.y || 0) * efeito.vel * 0.4,
      vz: (Math.random() - 0.5) * efeito.vel + (normal?.z || 0) * efeito.vel * 0.55,
      vida: 0.3 + Math.random() * 0.35,
      grav: efeito.grav,
      cor: new THREE.Color(efeito.cores[i % efeito.cores.length]),
    });
  }
  if (particulas.dados.length > 860)
    particulas.dados.splice(0, particulas.dados.length - 860);

  // Marca de tiro temporária na superfície.
  if (!emJogador && normal && nivelQualidade() >= 1 && texMarcaTiro) {
    let marca = marcasTiro.find((m) => !m.mesh.visible);
    if (!marca && marcasTiro.length < 70) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24),
        new THREE.MeshBasicMaterial({
          map: texMarcaTiro, transparent: true, opacity: 0.9,
          depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
        }));
      mesh.visible = false;
      cena.add(mesh);
      marca = { mesh, ate: 0 };
      marcasTiro.push(marca);
    }
    if (marca) {
      const ehVidro = ["vidro", "grade", "janela"].includes(tipo);
      marca.mesh.material.color.set(ehVidro ? 0xdff6ff : 0xffffff);
      marca.mesh.position.set(
        ponto.x + normal.x * 0.015,
        ponto.y + normal.y * 0.015,
        ponto.z + normal.z * 0.015);
      marca.mesh.lookAt(
        ponto.x + normal.x, ponto.y + normal.y, ponto.z + normal.z);
      marca.mesh.rotateZ(Math.random() * Math.PI * 2);
      const escala = (ehVidro ? 1.7 : 1) * (0.8 + Math.random() * 0.6);
      marca.mesh.scale.set(escala, escala, 1);
      marca.mesh.material.opacity = 0.9;
      marca.mesh.visible = true;
      marca.ate = performance.now() + 14000;
    }
  }
  // Nuvemzinha de poeira no impacto (só nos níveis altos).
  if (!emJogador && nivelQualidade() >= 2)
    soltarFumaca(ponto, 0.32, 0.5);
}

function soltarFumaca(pos, escala = 0.3, duracao = 0.7) {
  if (!texFumaca || fumacas.length > 26) return;
  let f = fumacas.find((x) => !x.sprite.visible);
  if (!f) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texFumaca, transparent: true, opacity: 0, depthWrite: false,
    }));
    sprite.visible = false;
    cena.add(sprite);
    f = { sprite, vida: 0, duracao: 1, escala: 0.3 };
    fumacas.push(f);
  }
  f.sprite.position.set(pos.x, pos.y, pos.z);
  f.sprite.material.rotation = Math.random() * Math.PI * 2;
  f.vida = duracao;
  f.duracao = duracao;
  f.escala = escala;
  f.sprite.visible = true;
}

let geoCapsulaReal = null, matCapsula = null;
function ejetarCapsula() {
  if (nivelQualidade() < 1 || !arma) return;
  if (!geoCapsulaReal) {
    geoCapsulaReal = new THREE.CylinderGeometry(0.008, 0.009, 0.032, 8);
    matCapsula = new THREE.MeshStandardMaterial({
      color: 0xd8a84e, roughness: 0.28, metalness: 0.95, envMapIntensity: 1.4,
    });
  }
  let c = capsulas.find((x) => !x.mesh.visible);
  if (!c && capsulas.length < 24) {
    const mesh = new THREE.Mesh(geoCapsulaReal, matCapsula);
    mesh.visible = false;
    cena.add(mesh);
    c = { mesh, vx: 0, vy: 0, vz: 0, vida: 0, giro: 0 };
    capsulas.push(c);
  }
  if (!c) return;
  const pos = new THREE.Vector3();
  arma.getWorldPosition(pos);
  const direita = { x: -Math.cos(eu.yaw), z: Math.sin(eu.yaw) };
  c.mesh.position.set(pos.x + direita.x * 0.08, pos.y + 0.06, pos.z + direita.z * 0.08);
  c.vx = direita.x * (1.1 + Math.random() * 0.5);
  c.vz = direita.z * (1.1 + Math.random() * 0.5);
  c.vy = 1.7 + Math.random() * 0.6;
  c.giro = 14 + Math.random() * 12;
  c.vida = 0.85;
  c.mesh.visible = true;
}

function atualizarEfeitos(dt, agora) {
  for (let i = rastros.length - 1; i >= 0; i--) {
    const r = rastros[i];
    if (agora > r.ate) {
      cena.remove(r.grupo);
      r.nucleo.geometry.dispose(); r.nucleo.material.dispose();
      r.brilho.geometry.dispose(); r.brilho.material.dispose();
      rastros.splice(i, 1);
    } else {
      const f = Math.max(0, (r.ate - agora) / 95);
      r.nucleo.material.opacity = f * 0.95;
      r.brilho.material.opacity = f * 0.22;
    }
  }
  const pos = particulas.pontos.geometry.attributes.position;
  const cor = particulas.pontos.geometry.attributes.color;
  particulas.dados = particulas.dados.filter((p) => (p.vida -= dt) > 0);
  particulas.dados.forEach((p, i) => {
    p.vy -= p.grav * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    pos.setXYZ(i, p.x, p.y, p.z);
    cor.setXYZ(i, p.cor.r, p.cor.g, p.cor.b);
  });
  particulas.pontos.geometry.setDrawRange(0, particulas.dados.length);
  pos.needsUpdate = true;
  cor.needsUpdate = true;

  for (const marca of marcasTiro) {
    if (!marca.mesh.visible) continue;
    const resta = marca.ate - agora;
    if (resta <= 0) marca.mesh.visible = false;
    else if (resta < 2500) marca.mesh.material.opacity = 0.9 * resta / 2500;
  }
  for (const f of fumacas) {
    if (!f.sprite.visible) continue;
    f.vida -= dt;
    if (f.vida <= 0) { f.sprite.visible = false; continue; }
    const progresso = 1 - f.vida / f.duracao;
    const escala = f.escala * (0.7 + progresso * 1.7);
    f.sprite.scale.set(escala, escala, 1);
    f.sprite.position.y += dt * 0.32;
    f.sprite.material.opacity = 0.5 * Math.sin(Math.min(1, progresso) * Math.PI);
    f.sprite.material.rotation += dt * 0.7;
  }
  for (const c of capsulas) {
    if (!c.mesh.visible) continue;
    c.vida -= dt;
    if (c.vida <= 0) { c.mesh.visible = false; continue; }
    c.vy -= 9.5 * dt;
    c.mesh.position.x += c.vx * dt;
    c.mesh.position.y += c.vy * dt;
    c.mesh.position.z += c.vz * dt;
    c.mesh.rotation.x += c.giro * dt;
    c.mesh.rotation.z += c.giro * 0.7 * dt;
  }
  // Poeira do ar derivando devagar nos feixes de luz.
  if (poeiraAr && grupoVolumetrico?.visible) {
    const attr = poeiraAr.pontos.geometry.attributes.position;
    const t = agora / 1000;
    for (let i = 0; i < attr.count; i++) {
      attr.setXYZ(i,
        poeiraAr.base[i * 3] + Math.sin(t * 0.24 + i * 1.7) * 0.35,
        poeiraAr.base[i * 3 + 1] + Math.sin(t * 0.17 + i * 2.3) * 0.22,
        poeiraAr.base[i * 3 + 2] + Math.cos(t * 0.2 + i * 1.3) * 0.35);
    }
    attr.needsUpdate = true;
  }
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

let joy = { x: 0, y: 0, mag: 0, correndo: false };
let correrBotao = false;
// Roteador de toques: esquerda só anda, direita só mira/atira, cada
// dedo travado na sua função pelo pointerId até soltar (controles.js).
const gestorToques = criarGestorToques();
const coordPalco = (e) => {
  const r = $("palco").getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top, largura: r.width };
};
{
  // Joystick flutuante na metade esquerda: nasce onde o polegar toca.
  // Empurrar pra cima = frente, pra baixo = ré, pros lados = strafe —
  // tudo relativo ao olhar, sem virar a câmera nem arrastar a mira.
  const joyEl = $("joystick"), bola = $("joystick-bola"), zona = $("zona-joystick");
  const RAIO_JOY = 54;
  const moverJoy = (e) => {
    const c = coordPalco(e);
    const acao = gestorToques.mover(e.pointerId, c.x, c.y, RAIO_JOY);
    if (acao?.tipo !== "joystick") return;
    joy = acao.joy;
    if (joy.mag > 0.3) usarDica("joystick");
    bola.style.transform =
      `translate(${joy.x * 42}px, ${joy.y * 42}px)`;
    joyEl.classList.toggle("correndo", joy.correndo || correrBotao);
  };
  zona.addEventListener("pointerdown", (e) => {
    const c = coordPalco(e);
    if (gestorToques.comecar(e.pointerId, c.x, c.y, c.largura) !== "joystick") return;
    e.preventDefault();
    inerciaYaw = 0; inerciaPitch = 0; // câmera não continua girando sozinha
    const r = $("controles").getBoundingClientRect();
    joyEl.style.position = "absolute";
    joyEl.style.left = `${e.clientX - r.left}px`;
    joyEl.style.top = `${e.clientY - r.top}px`;
    joyEl.classList.add("flutuando");
    try { zona.setPointerCapture(e.pointerId); } catch { /* move ainda funciona */ }
    moverJoy(e);
  });
  zona.addEventListener("pointermove", (e) => {
    if (gestorToques.tipoDe(e.pointerId) === "joystick") { e.preventDefault(); moverJoy(e); }
  });
  const soltarJoy = (e) => {
    if (gestorToques.tipoDe(e.pointerId) !== "joystick") return;
    gestorToques.terminar(e.pointerId);
    joy = { x: 0, y: 0, mag: 0, correndo: false };
    joyEl.classList.remove("correndo");
    bola.style.transform = "";
    joyEl.style.position = ""; joyEl.style.left = ""; joyEl.style.top = "";
    joyEl.classList.remove("flutuando");
  };
  zona.addEventListener("pointerup", soltarJoy);
  zona.addEventListener("pointercancel", soltarJoy);
}

// Botões de ação (toque): atirar segurado, pular, recarregar e correr.
// Cada botão captura o próprio ponteiro: o polegar pode deslizar um
// pouco sem soltar o tiro, e andar + mirar + atirar + pular ao mesmo
// tempo funciona (um pointerId por dedo).
let segurandoAtirar = false;
{
  const btnAtirar = $("btn-atirar");
  const comecar = (e) => {
    // Botão captura o próprio dedo no roteador: arrastar o dedo no
    // ATIRAR nunca vira mirar, e um segundo dedo não rouba o tiro.
    if (gestorToques.comecar(e.pointerId, 0, 0, 1, { botao: "atirar" }) !== "botao") return;
    e.preventDefault();
    try { btnAtirar.setPointerCapture(e.pointerId); } catch { /* segue sem */ }
    segurandoAtirar = true;
    btnAtirar.classList.add("pressionado");
    ctxAudio();
  };
  const parar = (e) => {
    if (gestorToques.botaoDe(e.pointerId) !== "atirar") return;
    e.preventDefault();
    gestorToques.terminar(e.pointerId);
    segurandoAtirar = false;
    btnAtirar.classList.remove("pressionado");
  };
  btnAtirar.addEventListener("pointerdown", comecar);
  btnAtirar.addEventListener("pointerup", parar);
  btnAtirar.addEventListener("pointercancel", parar);
  const apertar = (id, nome, acao) => {
    const btn = $(id);
    btn.addEventListener("pointerdown", (e) => {
      if (gestorToques.comecar(e.pointerId, 0, 0, 1, { botao: nome }) !== "botao") return;
      e.preventDefault();
      try { btn.setPointerCapture(e.pointerId); } catch { /* segue sem */ }
      btn.classList.add("pressionado");
      acao();
    });
    for (const ev of ["pointerup", "pointercancel"])
      btn.addEventListener(ev, (e) => {
        if (gestorToques.botaoDe(e.pointerId) !== nome) return;
        gestorToques.terminar(e.pointerId);
        btn.classList.remove("pressionado");
      });
  };
  apertar("btn-recarregar", "recarregar", tentarRecarregar);
  apertar("btn-pular", "pular", tentarPular);
  // Correr é liga/desliga: toca uma vez e corre até tocar de novo
  // (empurrar o joystick até o fim também corre, como antes).
  $("btn-correr").addEventListener("pointerdown", (e) => {
    if (gestorToques.comecar(e.pointerId, 0, 0, 1, { botao: "correr" }) !== "botao") return;
    e.preventDefault();
    correrBotao = !correrBotao;
    $("btn-correr").classList.toggle("ligado", correrBotao);
    if (correrBotao) toast("🏃 Correndo! Toque de novo pra andar.", 1400);
  });
  for (const ev of ["pointerup", "pointercancel"])
    $("btn-correr").addEventListener(ev, (e) => {
      if (gestorToques.botaoDe(e.pointerId) === "correr")
        gestorToques.terminar(e.pointerId);
    });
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
    eu.yaw -= dx * 0.0048;
    eu.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, eu.pitch - dy * 0.0041));
    const dt = Math.max(1, agora - ultimoT) / 1000;
    inerciaYaw = (eu.yaw - yawAntes) / dt;
    inerciaPitch = (eu.pitch - pitchAntes) / dt;
    ultimoT = agora;
    if (Math.abs(dx) + Math.abs(dy) > 6) usarDica("olhar");
  };
  tela.addEventListener("pointerdown", (e) => {
    if (fase !== "jogando") return;
    if (e.pointerType !== "mouse") {
      // Área de mira/tiro é sempre o lado direito: toque que começa na
      // metade esquerda é do joystick e nunca gira a câmera.
      const c = coordPalco(e);
      if (gestorToques.comecar(e.pointerId, c.x, c.y, c.largura) !== "mirar") return;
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
    try { tela.setPointerCapture(e.pointerId); } catch { /* segue sem */ }
    ultimoX = e.clientX; ultimoY = e.clientY;
    ultimoT = performance.now(); inerciaYaw = 0; inerciaPitch = 0;
  });
  tela.addEventListener("pointermove", (e) => {
    if (e.pointerId !== arrastandoOlhar) return;
    if (document.pointerLockElement === renderer?.domElement) return;
    if (e.pointerType === "mouse") {
      aplicarOlhar(e.clientX - ultimoX, e.clientY - ultimoY, performance.now());
      ultimoX = e.clientX; ultimoY = e.clientY;
      return;
    }
    // Só o dedo registrado como "mirar" gira a câmera; o dedo do
    // joystick e o dos botões nunca passam por aqui.
    const c = coordPalco(e);
    const acao = gestorToques.mover(e.pointerId, c.x, c.y);
    if (acao?.tipo !== "mirar") return;
    aplicarOlhar(acao.dx, acao.dy, performance.now());
  });
  for (const ev of ["pointerup", "pointercancel"])
    tela.addEventListener(ev, (e) => {
      if (e.pointerType === "mouse") segurandoAtirar = false;
      if (e.pointerId !== arrastandoOlhar) return;
      arrastandoOlhar = null;
      if (e.pointerType !== "mouse") {
        gestorToques.terminar(e.pointerId);
        // Sem inércia no toque: soltou o dedo de mirar, a câmera para
        // na hora — não continua girando enquanto anda no joystick.
        inerciaYaw = 0; inerciaPitch = 0;
        return;
      }
      if (Math.abs(inerciaYaw) < 0.4) inerciaYaw = 0;
      if (Math.abs(inerciaPitch) < 0.4) inerciaPitch = 0;
      inerciaYaw = Math.max(-2.6, Math.min(2.6, inerciaYaw));
      inerciaPitch = Math.max(-1.6, Math.min(1.6, inerciaPitch));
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
  return entradaPura({ teclas, joy, correrBotao });
}

// Pulo com buffer + coyote: apertar um instante antes de pousar ou logo
// depois de sair da beirada ainda pula. Altura ~1,25m: sobe em caixa,
// sofá e mureta sem sofrimento. Escada não precisa de pulo (step-up).
let puloPedidoEm = -Infinity, ultimoChaoEm = 0;
function tentarPular() {
  if (fase !== "jogando" || !eu.vivo) return;
  puloPedidoEm = performance.now();
  executarPuloSeDer();
}
function executarPuloSeDer() {
  const agora = performance.now();
  if (fase !== "jogando" || !eu.vivo) return;
  if (agora - puloPedidoEm > 160) return;
  if (!noChao && agora - ultimoChaoEm > 130) return;
  puloPedidoEm = -Infinity;
  vy = 5.6;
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

// Mira assistida leve: se um inimigo visível está a poucos graus da
// mira, o tiro puxa 45% do caminho até ele. Ajuda no celular sem tirar
// a graça (o servidor continua traçando o raio e decidindo o dano).
function miraAssistida() {
  let melhor = null, melhorAng = 0.065; // ~3,7 graus
  for (const r of remotos.values()) {
    if (!r.vivo) continue;
    const dx = r.alvoX - eu.x, dz = r.alvoZ - eu.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.2 || dist > 42) continue;
    let dYaw = Math.atan2(dx, dz) - eu.yaw;
    dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw));
    const pitchAlvo = Math.atan2((r.alvoY + 1.25) - (eu.y + OLHO), dist);
    const dPitch = pitchAlvo - eu.pitch;
    const ang = Math.hypot(dYaw, dPitch);
    if (ang >= melhorAng) continue;
    if (!mapaAtual().visaoLivre(eu.x, eu.y + OLHO, eu.z, r.alvoX, r.alvoY + 1.25, r.alvoZ))
      continue;
    melhorAng = ang;
    melhor = { yaw: eu.yaw + dYaw * 0.45, pitch: eu.pitch + dPitch * 0.45 };
  }
  return melhor || { yaw: eu.yaw, pitch: eu.pitch };
}

let ultimoTiroLocal = 0;
function tentarAtirar(agora) {
  if (fase !== "jogando" || !eu.vivo || eu.recarregando) return;
  if (agora - ultimoTiroLocal < 140) return;
  if (eu.municao <= 0) { tentarRecarregar(); return; }
  ultimoTiroLocal = agora;
  eu.municao--;
  const mira = miraAssistida();
  enviarWs({ tipo: "atirar", yaw: mira.yaw, pitch: mira.pitch });
  // Resposta imediata: som, clarão, recuo e rastro previsto.
  somTiro(0);
  recuo = 1;
  eu.pitch = Math.min(PITCH_MAX, eu.pitch + 0.006);
  if (flashArma) {
    flashArma.visible = true;
    flashArma.material.rotation = Math.random() * Math.PI;
    const s = 0.44 + Math.random() * 0.2;
    flashArma.scale.set(s, s, 1);
    luzFlash.intensity = 20;
    setTimeout(() => { flashArma.visible = false; luzFlash.intensity = 0; }, 45);
  }
  const dir = direcaoOlhar(eu.yaw, eu.pitch);
  const olho = { x: eu.x, y: eu.y + OLHO, z: eu.z };
  const parede = mapaAtual().raioPredio(olho.x, olho.y, olho.z, dir.x, dir.y, dir.z, 90);
  const t = parede ? parede.t : 90;
  const destino = { x: olho.x + dir.x * t, y: olho.y + dir.y * t, z: olho.z + dir.z * t };
  const ponta = new THREE.Vector3();
  flashArma?.getWorldPosition(ponta);
  tracante({ x: ponta.x, y: ponta.y, z: ponta.z }, destino);
  impacto(destino, false, parede?.caixa.tipo,
    parede ? normalCaixa(parede.caixa, destino) : null);
  ejetarCapsula();
  if (nivelQualidade() >= 2)
    soltarFumaca({ x: ponta.x, y: ponta.y + 0.03, z: ponta.z }, 0.22, 0.85);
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
    const mov = mapaAtual().moverComColisao(eu.x, eu.z, eu.y, velEu.x * dt, velEu.z * dt);
    const andou = Math.hypot(mov.x - eu.x, mov.z - eu.z) / Math.max(dt, 0.001);
    eu.x = mov.x; eu.z = mov.z;
    if (mov.y > eu.y) { eu.y = mov.y; vy = 0; noChao = true; } // step-up da escada/mureta
    if (andou > 0.5 && noChao) somPasso(agora, correndo);
    if (andou < velReal * 0.25) velEu = { x: velEu.x * 0.4, z: velEu.z * 0.4 };
    eu.andando = andou;
  } else eu.andando = 0;

  // Gravidade, escadas e pouso. No chão, acompanha a rampa da escada
  // subindo e descendo (snap suave); fora dele, gravidade de verdade.
  const chao = mapaAtual().alturaChao(eu.x, eu.z, eu.y);
  if (noChao && vy <= 0 && chao <= eu.y + 0.68 && eu.y - chao < 0.75) {
    eu.y += (chao - eu.y) * Math.min(1, dt * 22);
    if (Math.abs(chao - eu.y) < 0.01) eu.y = chao;
  } else {
    vy -= 12.5 * dt;
    eu.y += vy * dt;
    const chaoNovo = mapaAtual().alturaChao(eu.x, eu.z, eu.y);
    if (vy <= 0 && eu.y <= chaoNovo + 0.02) {
      if (!noChao && vy < -3.5) { pouso = 1; som(75, 0.12, "triangle", 0.1); }
      eu.y = chaoNovo;
      vy = 0;
      noChao = true;
    } else if (eu.y > chaoNovo + 0.05) {
      noChao = false;
    }
  }
  if (noChao) {
    ultimoChaoEm = agora;
    executarPuloSeDer(); // pulo apertado um instante antes de pousar
  }
  if (mapaAtual().posicaoLivre(eu.x, eu.z, eu.y) === false) {
    // Encostou num móvel ao pousar: sobe pro topo dele em vez de travar.
    const topo = mapaAtual().alturaChao(eu.x, eu.z, eu.y + 0.6);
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
  const mapa = mapaAtual();
  const { x1, x2, z1, z2 } = mapa.LIMITES;
  const escX = canvas.width / (x2 - x1), escZ = canvas.height / (z2 - z1);
  const px = (x) => (x - x1) * escX;
  const pz = (z) => (z - z1) * escZ;
  // Minimapa escuro moderno (referência FPS mobile): fundo cinza-azulado,
  // construções claras, quem atirou em vermelho e eu em branco.
  g.fillStyle = "rgba(29,35,41,.96)";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.strokeStyle = "rgba(255,255,255,.07)"; g.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    g.beginPath(); g.moveTo(canvas.width * i / 4, 0); g.lineTo(canvas.width * i / 4, canvas.height); g.stroke();
    g.beginPath(); g.moveTo(0, canvas.height * i / 4); g.lineTo(canvas.width, canvas.height * i / 4); g.stroke();
  }
  const varre = (Date.now() / 1400) % (Math.PI * 2);
  const gradVarre = g.createConicGradient
    ? g.createConicGradient(varre, canvas.width / 2, canvas.height / 2) : null;
  if (gradVarre) {
    gradVarre.addColorStop(0, "rgba(140,190,255,.16)");
    gradVarre.addColorStop(0.12, "rgba(140,190,255,0)");
    gradVarre.addColorStop(1, "rgba(140,190,255,0)");
    g.fillStyle = gradVarre;
    g.fillRect(0, 0, canvas.width, canvas.height);
  }
  if (cenarioAtual === "favela") {
    // Pracinha verdinha e rua embaixo, pra se orientar no morro.
    g.fillStyle = "rgba(74,124,58,.55)";
    g.fillRect(px(Favela.PRACA.x1), pz(Favela.PRACA.z1),
      (Favela.PRACA.x2 - Favela.PRACA.x1) * escX, (Favela.PRACA.z2 - Favela.PRACA.z1) * escZ);
    g.fillStyle = "rgba(120,130,140,.5)";
    g.fillRect(px(Favela.RUA.x1), pz(Favela.RUA.z1),
      (Favela.RUA.x2 - Favela.RUA.x1) * escX, (Favela.RUA.z2 - Favela.RUA.z1) * escZ);
  }
  if (cenarioAtual === "porto") {
    // Água ao norte e convés do navio pra se orientar na doca.
    g.fillStyle = "rgba(36,112,140,.65)";
    g.fillRect(px(-26), pz(-20), 52 * escX, 4 * escZ);
    g.fillStyle = "rgba(70,84,96,.55)";
    g.fillRect(px(Porto.CONVES.x1), pz(Porto.CONVES.z1),
      (Porto.CONVES.x2 - Porto.CONVES.x1) * escX,
      (Porto.CONVES.z2 - Porto.CONVES.z1) * escZ);
  }
  const tiposMapa = cenarioAtual === "predio"
    ? ["parede", "parede-cor", "vidro", "elevador", "janela", "grade"]
    : null; // favela/porto: blocos perto da minha altura
  for (const c of mapa.CAIXAS) {
    if (c.tipo === "limite") continue;
    if (tiposMapa && !tiposMapa.includes(c.tipo)) continue;
    if (!tiposMapa && !(c.tipo.startsWith("casa-") || c.tipo === "loja" ||
        c.tipo === "muro-contencao" || c.tipo.startsWith("conteiner-") ||
        c.tipo === "armazem" || c.tipo === "navio-castelo")) continue;
    if (cenarioAtual === "predio") {
      const meuAndar = eu.y > 2.2 ? ANDAR_Y : 0;
      if (c.y1 <= meuAndar + 0.4 || c.y0 >= meuAndar + 3.2) continue;
    } else if (c.y1 < eu.y - 3.4 || c.y0 > eu.y + 3.4) continue;
    g.fillStyle = c.tipo === "vidro" ? "rgba(140,200,235,.6)"
      : "rgba(150,160,170,.85)";
    g.fillRect(px(c.x - c.w / 2), pz(c.z - c.d / 2),
      Math.max(1.4, c.w * escX), Math.max(1.4, c.d * escZ));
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
  g.fillStyle = "#ffffff";
  g.strokeStyle = "#10151a"; g.lineWidth = 1.4;
  g.beginPath();
  g.moveTo(0, -6); g.lineTo(4.2, 4.5); g.lineTo(0, 2); g.lineTo(-4.2, 4.5);
  g.closePath(); g.fill(); g.stroke();
  g.restore();
  g.fillStyle = "rgba(220,232,242,.95)";
  g.font = "800 10px ui-monospace, monospace";
  g.fillText(cenarioAtual === "favela" ? "🏘️ favela" : cenarioAtual === "porto" ? "⚓ porto" : eu.y > 2.2 ? "2º andar" : "térreo", 6, 13);
}

// ---------- Qualidade adaptativa (Automática / Ultra ✨ / Alta / Baixa) ----------
let quadros = 0, tempoQualidade = performance.now();
let sombraLigada = true;
function qualidadeBaixa() {
  return nivelQualidade() === 0;
}
function aplicarQualidade() {
  if (!renderer) return;
  const nivel = nivelQualidade();
  // Resolução interna por nível (o teto protege o Redmi de renderizar
  // em 2400px cheios; Ultra chega perto do nativo).
  const tetoPixel = [1, 1.35, 1.8, 2.2][nivel];
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, tetoPixel));
  const querSombra = nivel >= 1;
  if (querSombra !== sombraLigada) {
    sombraLigada = querSombra;
    renderer.shadowMap.enabled = querSombra;
    cena.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }
  if (luzLua) {
    const tamanhoSombra = [512, 1024, 2048, ehToque ? 3072 : 4096][nivel];
    if (luzLua.shadow.mapSize.x !== tamanhoSombra) {
      luzLua.shadow.mapSize.set(tamanhoSombra, tamanhoSombra);
      if (luzLua.shadow.map) {
        luzLua.shadow.map.dispose();
        luzLua.shadow.map = null;
      }
    }
    luzLua.castShadow = querSombra;
  }
  const luzesAcesas = [2, 4, 6, 8][nivel];
  luzesCena.forEach((luz, i) => { luz.visible = i < luzesAcesas; });
  if (luzSpotLobby) luzSpotLobby.visible = nivel >= 2;
  if (grupoDetalhes) grupoDetalhes.visible = nivel >= 1;
  if (grupoUltra) grupoUltra.visible = nivel >= 2;
  if (grupoHalos) grupoHalos.visible = nivel >= 1;
  if (grupoVolumetrico) grupoVolumetrico.visible = nivel >= 2;
  renderer.toneMappingExposure = [1.1, 1.14, 1.18, 1.21][nivel] + (cenarioAtual === "favela" ? 0.03 : 0);
  redimensionar();
  $("btn-qualidade").textContent =
    `Qualidade: ${{
      automatica: "Automática", ultra: "Ultra ✨", alta: "Alta", baixa: "Baixa",
    }[qualidade]}`;
}
$("btn-qualidade").addEventListener("click", () => {
  qualidade = qualidade === "automatica" ? "ultra"
    : qualidade === "ultra" ? "alta"
    : qualidade === "alta" ? "baixa" : "automatica";
  if (qualidade === "ultra") nivelManual = 3;
  if (qualidade === "automatica") {
    nivelAuto = ehToque ? 2 : 3;
    janelasBoas = 0;
  }
  aplicarQualidade();
  if (qualidade === "ultra")
    toast("✨ Ultra ligado: o visual máximo que o aparelho aguentar.");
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
    if (fase === "jogando") {
      if (qualidade === "automatica") {
        if (fps < 27 && nivelAuto > 0) {
          nivelAuto--;
          janelasBoas = 0;
          aplicarQualidade();
          toast("📱 Qualidade ajustada pra rodar liso no seu aparelho.");
        } else if (fps > 57 && nivelAuto < 3) {
          // Sobe até o Ultra se o aparelho estiver sobrando.
          if (++janelasBoas >= 2) {
            nivelAuto++;
            janelasBoas = 0;
            aplicarQualidade();
            if (nivelAuto === 3) toast("✨ Seu aparelho aguenta: qualidade Ultra ligada.");
          }
        } else janelasBoas = 0;
      } else if (qualidade === "ultra" && fps < 20 && nivelManual > 1) {
        // Guarda do Ultra manual: protege de travar de vez.
        nivelManual--;
        aplicarQualidade();
        toast("📱 Ultra aliviado um degrau pra não travar.");
      }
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
    u.armaRemota.rotation.x = -r.pitch * 0.85 + r.queda * 1.2;
    if (!r.vivo) u.armaRemota.position.y = 1.42 - r.queda * 1.15;
    if (u.sombraContato) u.sombraContato.material.opacity = 0.34 * (1 - r.queda * 0.4);
    if (u.flashRemoto) {
      u.flashRemoto.visible = r.vivo && performance.now() < r.flashAte;
      if (u.flashRemoto.visible)
        u.flashRemoto.material.rotation = Math.random() * Math.PI;
    }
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
    // Arma: balanço do passo, recuo do tiro e recarga animada (a arma
    // inclina, o carregador sai com a mão esquerda e volta encaixando).
    if (arma && arma.visible) {
      recuo *= Math.exp(-dt * 11);
      balancoArma += dt * (eu.andando > 0.3 ? 7.5 : 1.6);
      const amp = eu.andando > 0.3 ? 0.016 : 0.004;
      if (eu.recarregando && !inicioRecargaVisual) inicioRecargaVisual = agora;
      if (!eu.recarregando) inicioRecargaVisual = 0;
      const faseRecarga = eu.recarregando
        ? Math.min(1, (agora - inicioRecargaVisual) / 1900) : 0;
      const curvaRecarga = Math.sin(faseRecarga * Math.PI);
      arma.position.set(
        0.31 + Math.sin(balancoArma) * amp,
        -0.31 + Math.abs(Math.cos(balancoArma)) * amp - recuo * 0.012
          - curvaRecarga * 0.05,
        -0.56 + recuo * 0.07);
      arma.rotation.x = recuo * 0.16 - curvaRecarga * 0.38;
      arma.rotation.z = curvaRecarga * 0.3
        + (eu.andando > 6 ? 0.14 : 0) + Math.sin(balancoArma) * 0.012;
      if (armaMag) {
        // Carregador desce e gira pra fora no meio da recarga e volta.
        armaMag.position.y = -curvaRecarga * 0.24;
        armaMag.position.z = curvaRecarga * 0.06;
        armaMag.rotation.x = curvaRecarga * 0.5;
      }
      if (maoEsquerda) {
        // Mão esquerda acompanha o carregador e retorna ao guarda-mão.
        maoEsquerda.position.y = -curvaRecarga * 0.2;
        maoEsquerda.position.z = curvaRecarga * 0.3;
        maoEsquerda.rotation.x = curvaRecarga * 0.35;
      }
    }
  } else if (cenarioAtual === "porto") {
    // Vitrine atrás da tela inicial: voo lento sobre a doca e o navio.
    const t = agora / 32000;
    camera.position.set(Math.sin(t) * 25, 15 + Math.sin(t * 2.1) * 2.4, 27 - Math.cos(t) * 8);
    camera.lookAt(0, 3.5, -8);
    if (arma) arma.visible = false;
  } else if (cenarioAtual === "favela") {
    // Vitrine atrás da tela inicial: voo lento sobre o morro dourado.
    const t = agora / 30000;
    camera.position.set(Math.sin(t) * 21, 13.5 + Math.sin(t * 2.1) * 2.2, 24 - Math.cos(t) * 7);
    camera.lookAt(0, 4.2, -6);
    if (arma) arma.visible = false;
  } else {
    // Vitrine atrás da tela inicial: voo lento pelo lobby do prédio.
    const t = agora / 26000;
    camera.position.set(Math.sin(t) * 13, 4.6 + Math.sin(t * 2.3) * 1.1, 9.5 - Math.cos(t) * 4);
    camera.lookAt(0, 1.6, -2);
    if (arma) arma.visible = false;
  }
  // Pipas balançando no céu da favela.
  for (const pipa of grupoPipas) {
    const t = agora / 1000 + pipa.userData.fase;
    pipa.position.y = pipa.userData.baseY + Math.sin(t * 0.9) * 0.85;
    pipa.position.x += Math.sin(t * 0.7) * dt * 0.55;
    pipa.rotation.z = Math.sin(t * 1.3) * 0.22;
    pipa.rotation.y = Math.sin(t * 0.5) * 0.5;
  }

  if (texturaAguaPorto) { // água do porto ondulando devagar
    texturaAguaPorto.cor.offset.x = (agora / 90000) % 1;
    texturaAguaPorto.normal.offset.set((agora / 65000) % 1, (agora / 110000) % 1);
  }
  atualizarEfeitos(dt, agora);

  if (fase === "jogando") {
    if (aguardandoAmigos) $("hud-tempo").textContent = "⏳";
    else if (terminaEm) $("hud-tempo").textContent = fmtTempo(terminaEm - Date.now());
    if (!eu.vivo && eu.renasceEm) {
      const resta = Math.max(0, Math.ceil((eu.renasceEm - Date.now()) / 1000));
      const el = $("banner");
      if (!el.classList.contains("oculto"))
        el.innerHTML = el.innerHTML.replace(/Renascendo….*$/, `Renascendo em ${resta}…`);
    }
    desenharMinimapa();
    // Mira clássica abre ao mover/atirar (só visual: o tiro não muda).
    const abertura = 7 + Math.min(13, (eu.andando || 0) * 1.7) + recuo * 11;
    $("mira").style.setProperty("--abertura", `${abertura.toFixed(1)}px`);
    if ((quadros & 7) === 0) atualizarHud();
  }
  if (fase === "fim" && reiniciaEm) {
    $("fim-proxima").textContent = voteiDenovo
      ? `Próxima partida em ${fmtTempo(reiniciaEm - Date.now())} (ou quando todos tocarem em Jogar de novo).`
      : `Próxima partida automática em ${fmtTempo(reiniciaEm - Date.now())}.`;
  }

  renderer.render(cena, camera);
}

// ---------- Início ----------
// Link de convite (?sala=...&cenario=...) já entra com cenário escolhido
// e travado; a cena monta direto nele.
aplicarConviteDaUrl();
if (tem3D) {
  iniciarCena();
  aplicarQualidade();
  requestAnimationFrame(loop);
}
atualizarVirar();
atualizarHud();
