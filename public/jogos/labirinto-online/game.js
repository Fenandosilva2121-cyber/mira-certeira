// Labirinto Online — corrida multiplayer em tempo real até a saída.
// Cliente 3D (Three.js) + servidor de sala (Cloudflare Worker + Durable
// Object em worker-labirinto/). O servidor sorteia a seed e valida o
// movimento; todos geram o mesmo labirinto com labirinto.js.
import {
  gerarLabirinto, posicaoLivre, distanciaRestante, proximaCelula, vizinhas,
  centroCelula, celulaDe, LARGURA, ALTURA, LARGADA, SAIDA,
} from "./labirinto.js";
import {
  curvaJoystick, passoVelocidade, moverComColisao, suavizarAngulo,
  velocidadeDesejadaFPS, olharComArrasto,
} from "./movimento.js";

// ⚠️ URL do servidor de sala: troque pelo subdomínio real depois de
// publicar o Worker (ver README, seção Labirinto Online).
const SERVIDOR = "https://jogosdaqui-labirinto.fen-andosilva2121.workers.dev";

const $ = (id) => document.getElementById(id);
const escapar = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtTempo = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// Mesma fórmula de functions/_lib.js (pontosLabirinto) — o servidor do
// portal recalcula e rejeita se não bater.
function pontosLabirinto({ position, players, durationSec }) {
  const BASE = [0, 5000, 4200, 3600, 3100, 2700, 2400, 2150, 1950, 1800, 1650];
  const base = players <= 1 ? 2500
    : (BASE[position] ?? Math.max(600, 1650 - (position - 10) * 100));
  return base + Math.min(1200, Math.max(0, (150 - durationSec) * 10));
}

// ---------- Estado ----------
let ws = null;
let meuId = null;
let salaNome = "publica";        // nome da sala no servidor
let salaRotulo = "🌎 Sala pública";
let modoSala = "publica";        // publica | privada
let fase = "inicio";             // inicio | lobby | contagem | correndo | fim
let jogadores = [];              // lista pública do servidor
let largadaEm = null;
let contagemAte = null;
let minhaColocacao = null;
let meuTempoMs = null;
let pontuacaoEnviada = false;
let prontoEu = false;
let tentativasPublica = 0;

let lab = null;                  // labirinto da corrida atual
let eu = { x: 1.5, y: 49.5, ang: -Math.PI / 4, angVisual: -Math.PI / 4, andando: 0 };
let velEu = { x: 0, y: 0 };            // velocidade atual (com aceleração suave)
let inerciaYaw = 0, inerciaPitch = 0;  // inércia leve ao soltar o arrasto
let cameraYaw = Math.PI * 0.75;  // direção do olhar (começa pro nordeste, a saída)
let cameraPitch = 0;             // olhar pra cima (+) / pra baixo (−)
let faseCabeca = 0;              // balanço leve da cabeça ao andar
let dicasAtivas = false;         // dicas de controle na primeira corrida
const dicasUsadas = { joystick: false, olhar: false };
const remotos = new Map();       // id -> { grupo, alvoX, alvoY, ang, nome, cor, posEstimada }
let robos = [];                  // só no modo solo, locais, sem colocação oficial
let revelado = new Uint8Array(LARGURA * ALTURA);

const TILE = 2;                  // tamanho do ladrilho no mundo 3D
const mundoX = (x) => (x - LARGURA / 2) * TILE;
const mundoZ = (y) => (y - ALTURA / 2) * TILE;

// ---------- Conta JogosDaqui ----------
JogosDaquiConta.iniciar({
  jogo: "labirinto-online",
  aoMudarUsuario(u) {
    if (u && !$("in-nome-jogador").value.trim())
      $("in-nome-jogador").value = u.name;
    $("btn-jogar").textContent = u ? "▶ Entrar na sala" : "▶ Jogar sem conta";
  },
});

// ---------- Sons sintetizados ----------
let audioCtx = null, somLigado = true;
function som(freq, dur = 0.15, tipo = "sine", vol = 0.12, atraso = 0) {
  if (!somLigado) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime + atraso;
    const osc = audioCtx.createOscillator(), ganho = audioCtx.createGain();
    osc.type = tipo; osc.frequency.setValueAtTime(freq, t);
    ganho.gain.setValueAtTime(vol, t);
    ganho.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(ganho).connect(audioCtx.destination);
    osc.start(t); osc.stop(t + dur);
  } catch { /* sem áudio, sem problema */ }
}
const somContagem = () => som(440, 0.18, "square", 0.06);
const somLargada = () => { som(880, 0.35, "square", 0.09); som(1320, 0.3, "sine", 0.08, 0.05); };
const somChegada = () => [523, 659, 784, 1047].forEach((f, i) => som(f, 0.28, "triangle", 0.12, i * 0.13));
let ultimoPasso = 0;
function somPasso(agora, correndo) {
  if (agora - ultimoPasso < (correndo ? 240 : 340)) return;
  ultimoPasso = agora;
  som(90 + Math.random() * 40, 0.07, "triangle", 0.035);
}
$("btn-som").addEventListener("click", () => {
  somLigado = !somLigado;
  $("btn-som").textContent = somLigado ? "🔊" : "🔇";
});

// ---------- Toast ----------
let toastTimer = null;
function toast(texto, ms = 3200) {
  const el = $("toast");
  el.textContent = texto;
  el.classList.remove("oculto");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("oculto"), ms);
}

// ---------- Telas ----------
function mostrar(id) {
  for (const tela of ["tela-inicio", "tela-lobby", "tela-menu", "tela-fim"])
    $(tela).classList.toggle("oculto", tela !== id);
  if (!id) for (const tela of ["tela-inicio", "tela-lobby", "tela-menu", "tela-fim"])
    $(tela).classList.add("oculto");
  atualizarVirar();
}

function atualizarVirar() {
  const emCorrida = fase === "contagem" || fase === "correndo";
  const retrato = window.matchMedia("(orientation: portrait) and (max-width: 820px)").matches;
  document.body.classList.toggle("aguardando-virar", emCorrida && retrato);
  document.body.classList.toggle("correndo", emCorrida);
  // HUD e joystick só aparecem na corrida (a classe oculto tem !important,
  // então precisa sair daqui — sem isso os controles nunca aparecem)
  $("hud").classList.toggle("oculto", !emCorrida);
  $("controles").classList.toggle("oculto", !emCorrida);
  $("mira").classList.toggle("oculto", !emCorrida);
  $("dicas").classList.toggle("oculto", !(emCorrida && dicasAtivas));
  $("dica-joystick").classList.toggle("oculto", dicasUsadas.joystick);
  $("dica-olhar").classList.toggle("oculto", dicasUsadas.olhar);
}

let timerDicas = null;
function mostrarDicas() {
  try {
    if (localStorage.getItem("jogosdaqui-labirinto-dicas")) return;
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
  try { localStorage.setItem("jogosdaqui-labirinto-dicas", "1"); } catch { /* ok */ }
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
      atualizarVirar();
      mostrar("tela-inicio");
      $("hud").classList.add("oculto");
      mostrarErroServidor("📡 A conexão com a sala caiu. Confira sua internet e toque em <strong>Jogar</strong> pra entrar de novo.");
    }
  });
  ws.addEventListener("error", () => { if (!abriu) { clearTimeout(timer); falharConexao(); } });
}

function falharConexao() {
  $("btn-jogar").disabled = false;
  $("btn-jogar").textContent = JogosDaquiConta.usuario ? "▶ Entrar na sala" : "▶ Jogar sem conta";
  mostrarErroServidor(
    "😕 Não consegui conectar no servidor do labirinto agora. " +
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
        mostrarErroServidor("😕 Essa sala está lotada (20 jogadores). Tente outra sala ou um código com amigos.");
      }
      break;
    case "bem-vindo":
      meuId = msg.id;
      aplicarEstado(msg);
      break;
    case "estado":
      aplicarEstado(msg);
      break;
    case "posicoes":
      for (const p of msg.jogadores) {
        if (p.id === meuId) { eu.posEstimada = p.posEstimada; continue; }
        const r = remotos.get(p.id);
        if (r) { r.alvoX = p.x; r.alvoY = p.y; r.ang = p.ang; r.posEstimada = p.posEstimada; }
      }
      break;
    case "correcao":
      eu.x = msg.x; eu.y = msg.y;
      break;
    case "chegada":
      if (msg.id === meuId) aoChegar(msg);
      else toast(`🏁 ${msg.nome} chegou em ${msg.colocacao}º (${fmtTempo(msg.tempoMs)})!`);
      break;
  }
}

function aplicarEstado(msg) {
  const faseAnterior = fase;
  jogadores = msg.jogadores || [];
  contagemAte = msg.contagemAte;
  largadaEm = msg.largadaEm;
  sincronizarRemotos();

  if (msg.fase === "lobby") {
    fase = "lobby";
    prontoEu = jogadores.find((j) => j.id === meuId)?.pronto || false;
    minhaColocacao = null; meuTempoMs = null; pontuacaoEnviada = false;
    limparRobos();
    $("hud").classList.add("oculto");
    mostrar("tela-lobby");
    desenharLobby();
  } else if (msg.fase === "contagem") {
    if (faseAnterior !== "contagem") prepararCorrida(msg.seed);
    fase = "contagem";
    mostrar(null);
    $("hud").classList.remove("oculto");
    pedirPaisagem();
  } else if (msg.fase === "correndo") {
    if (!lab || lab.seed !== msg.seed) prepararCorrida(msg.seed);
    if (faseAnterior !== "correndo" && faseAnterior !== "contagem") {
      // Entrou no meio da corrida: larga do início, tempo já correndo.
      prepararCorrida(msg.seed);
      toast("🏃 Você entrou no meio da corrida — corre!");
    }
    if (faseAnterior === "contagem") { somLargada(); toast("🏁 VAI! Ache a saída brilhante!"); }
    fase = "correndo";
    mostrar(null);
    $("hud").classList.remove("oculto");
    pedirPaisagem();
  } else if (msg.fase === "fim") {
    fase = "fim";
    mostrarPodio(msg.resultados || []);
    mostrar("tela-fim");
  }
  atualizarVirar();
  atualizarHudInfo();
}

function desenharLobby() {
  $("lobby-titulo").textContent = salaRotulo;
  $("lobby-jogadores").innerHTML = jogadores.map((j) => `
    <li><span class="bolinha" style="background:${escapar(j.cor)}"></span>
      ${escapar(j.nome)}${j.id === meuId ? ' <span class="voce">(você)</span>' : ""}
      <span class="pronto-tag ${j.pronto ? "sim" : "nao"}">${j.pronto ? "✔️ pronto" : "esperando…"}</span>
    </li>`).join("");
  const prontos = jogadores.filter((j) => j.pronto).length;
  $("lobby-status").textContent = jogadores.length === 1
    ? "Você está sozinho na sala por enquanto. Compartilhe o link/código ou corra contra o relógio!"
    : `${jogadores.length} jogadores na sala · ${prontos} prontos. Quando todos marcarem pronto, larga!`;
  $("btn-pronto").textContent = prontoEu ? "✔️ Pronto! (tocar pra cancelar)" : "✔️ Estou pronto!";
  $("btn-solo").classList.toggle("oculto", jogadores.length !== 1);
}

$("btn-pronto").addEventListener("click", () => {
  prontoEu = !prontoEu;
  enviarWs({ tipo: "pronto", valor: prontoEu });
  desenharLobby();
});
$("btn-solo").addEventListener("click", () => enviarWs({ tipo: "comecar-solo" }));
$("btn-sair-lobby").addEventListener("click", sairParaInicio);
$("btn-abandonar").addEventListener("click", sairParaInicio);
$("btn-fim-inicio").addEventListener("click", sairParaInicio);
$("btn-virar-voltar").addEventListener("click", sairParaInicio);
$("btn-correr-denovo").addEventListener("click", () => enviarWs({ tipo: "correr-de-novo" }));
$("btn-menu").addEventListener("click", () => { document.exitPointerLock?.(); mostrar("tela-menu"); });
$("btn-continuar").addEventListener("click", () => mostrar(null));

function sairParaInicio() {
  fase = "inicio";
  document.exitPointerLock?.();
  encerrarDicas();
  fecharWs();
  for (const r of remotos.values()) grupoPersonagens?.remove(r.grupo);
  remotos.clear();
  limparRobos();
  $("hud").classList.add("oculto");
  mostrar("tela-inicio");
  atualizarVirar();
  $("btn-jogar").disabled = false;
  $("btn-jogar").textContent = JogosDaquiConta.usuario ? "▶ Entrar na sala" : "▶ Jogar sem conta";
}

function aoChegar(msg) {
  minhaColocacao = msg.colocacao;
  meuTempoMs = msg.tempoMs;
  somChegada();
  toast(`🎉 Você chegou em ${msg.colocacao}º lugar em ${fmtTempo(msg.tempoMs)}!`, 5000);
  if (!pontuacaoEnviada) {
    pontuacaoEnviada = true;
    const durationSec = Math.max(20, Math.round(msg.tempoMs / 1000));
    const players = Math.max(1, jogadores.length);
    const score = pontosLabirinto({ position: msg.colocacao, players, durationSec });
    $("fim-pontos").textContent = `${score.toLocaleString("pt-BR")} pontos`;
    JogosDaquiConta.enviarPontuacao(
      { game: "labirinto-online", score, position: msg.colocacao, players, durationSec },
      $("fim-ranking"));
  }
  atualizarHudInfo();
}

function mostrarPodio(resultados) {
  const medalha = (p) => (p === 1 ? "🥇" : p === 2 ? "🥈" : p === 3 ? "🥉" : `${p}º`);
  $("fim-titulo").textContent = minhaColocacao === 1 ? "🏆 Você venceu!" : "🏁 Fim da corrida";
  $("podio").innerHTML = resultados.map((r) => `
    <li class="${r.id === meuId ? "eu" : ""}">
      <span class="medalha">${medalha(r.colocacao)}</span>
      <span class="bolinha" style="background:${escapar(r.cor)}"></span>
      ${escapar(r.nome)}${r.id === meuId ? " (você)" : ""}
      <span class="tempo">${r.chegou ? fmtTempo(r.tempoMs) : "não chegou"}</span>
    </li>`).join("");
  if (!minhaColocacao) {
    $("fim-pontos").textContent = "";
    $("fim-ranking").textContent =
      "Você não chegou dessa vez — sem pontos, mas o labirinto novo já vem aí. 💪";
  }
}

function atualizarHudInfo() {
  const el = $("hud-info");
  if (fase === "correndo" || fase === "contagem") {
    const partes = [`👥 ${jogadores.length} na corrida`];
    if (robos.length) partes.push("🤖 3 robôs (não contam)");
    if (minhaColocacao) partes.push(`🏁 Você: ${minhaColocacao}º — aguardando os outros…`);
    el.textContent = partes.join(" · ");
  }
}

// ---------- Cena 3D ----------
const tem3D = typeof window.THREE !== "undefined";
if (!tem3D) {
  $("erro-3d").classList.remove("oculto");
  $("btn-jogar").disabled = true;
}
const ehToque = window.matchMedia("(pointer: coarse)").matches;
let qualidade = "automatica"; // automatica | alta | baixa
let renderer, cena, camera, grupoLabirinto = null, grupoPersonagens, portal, feixe;
let luzesTocha = [], tochas = [];
let meuPersonagem = null;
let maozinhas = null; // braços simples balançando na primeira pessoa

function texturaCanvas(desenhar, w = 256, h = 256) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  desenhar(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function iniciarCena() {
  renderer = new THREE.WebGLRenderer({ antialias: !ehToque });
  renderer.setPixelRatio(ehToque ? 1 : Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = !ehToque;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  $("tela3d").appendChild(renderer.domElement);

  cena = new THREE.Scene();
  cena.background = new THREE.Color(0x1a1038);
  cena.fog = new THREE.Fog(0x1a1038, 30, 95);
  camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.08, 300);
  cena.add(camera); // mãozinhas da primeira pessoa vão presas na câmera

  cena.add(new THREE.HemisphereLight(0xbfb3ff, 0x1e3a24, 0.85));
  const lua = new THREE.DirectionalLight(0xdfe8ff, 1.1);
  lua.position.set(-40, 70, -25);
  lua.castShadow = !ehToque;
  lua.shadow.camera.left = -60; lua.shadow.camera.right = 60;
  lua.shadow.camera.top = 60; lua.shadow.camera.bottom = -60;
  lua.shadow.mapSize.set(1024, 1024);
  cena.add(lua);

  // Estrelas
  const posEstrelas = new Float32Array(600 * 3);
  for (let i = 0; i < 600; i++) {
    const ang = Math.random() * Math.PI * 2, raio = 130 + Math.random() * 60;
    posEstrelas.set([Math.cos(ang) * raio, 35 + Math.random() * 70, Math.sin(ang) * raio], i * 3);
  }
  const geoEstrelas = new THREE.BufferGeometry();
  geoEstrelas.setAttribute("position", new THREE.BufferAttribute(posEstrelas, 3));
  cena.add(new THREE.Points(geoEstrelas,
    new THREE.PointsMaterial({ color: 0xffffff, size: 0.7, sizeAttenuation: true })));

  grupoPersonagens = new THREE.Group();
  cena.add(grupoPersonagens);

  // Mãozinhas/braços nos cantos de baixo da tela (primeira pessoa),
  // leves: 2 cápsulas de manga + 2 esferas de mão, balançando ao andar.
  maozinhas = new THREE.Group();
  const matManga = new THREE.MeshStandardMaterial({ color: 0x7b4dd6, roughness: 0.7 });
  const matMao = new THREE.MeshStandardMaterial({ color: 0xffd9b3, roughness: 0.8 });
  for (const lado of [-1, 1]) {
    const braco = new THREE.Group();
    const manga = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.3, 4, 10), matManga);
    manga.position.set(0, -0.1, 0.12);
    manga.rotation.x = 1.15;
    const mao = new THREE.Mesh(new THREE.SphereGeometry(0.062, 12, 10), matMao);
    mao.position.set(0, 0.02, -0.1);
    mao.scale.set(1, 0.85, 1.25);
    braco.add(manga, mao);
    braco.position.set(lado * 0.42, -0.44, -0.72);
    braco.rotation.z = lado * -0.18;
    braco.userData.lado = lado;
    maozinhas.add(braco);
  }
  maozinhas.visible = false;
  camera.add(maozinhas);
  for (let i = 0; i < 4; i++) {
    const luz = new THREE.PointLight(0xff9a3c, 0, 16, 1.6);
    cena.add(luz);
    luzesTocha.push(luz);
  }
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

function construirLabirinto(seed) {
  lab = gerarLabirinto(seed);
  if (grupoLabirinto) {
    cena.remove(grupoLabirinto);
    grupoLabirinto.traverse((o) => { o.geometry?.dispose?.(); });
  }
  grupoLabirinto = new THREE.Group();
  tochas = [];

  // Chão de pedra/grama desenhado em código
  const texChao = texturaCanvas((g, w, h) => {
    g.fillStyle = "#2e4a33"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = ["#35603d", "#27402c", "#3d6b45", "#4a5d3a"][i % 4];
      g.fillRect(Math.random() * w, Math.random() * h, 3, 6);
    }
    g.strokeStyle = "rgba(0,0,0,.25)"; g.lineWidth = 3;
    g.strokeRect(0, 0, w, h);
  });
  texChao.repeat.set(LARGURA, ALTURA);
  const chao = new THREE.Mesh(
    new THREE.PlaneGeometry(LARGURA * TILE, ALTURA * TILE),
    new THREE.MeshStandardMaterial({ map: texChao, roughness: 1 }));
  chao.rotation.x = -Math.PI / 2;
  chao.receiveShadow = true;
  grupoLabirinto.add(chao);

  // Paredes de cerca-viva alta (instanciadas: 1 draw call)
  const texParede = texturaCanvas((g, w, h) => {
    g.fillStyle = "#1e4d2b"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1600; i++) {
      g.fillStyle = ["#276636", "#17401f", "#2f7d40", "#3d9950"][i % 4];
      g.beginPath();
      g.arc(Math.random() * w, Math.random() * h, 2 + Math.random() * 5, 0, 7);
      g.fill();
    }
    g.fillStyle = "rgba(90,60,30,.55)";
    g.fillRect(0, h - 26, w, 26);
  });
  const paredesLista = [];
  for (let y = 0; y < ALTURA; y++)
    for (let x = 0; x < LARGURA; x++)
      if (lab.paredes[y * LARGURA + x]) paredesLista.push([x, y]);
  const geoParede = new THREE.BoxGeometry(TILE, 5.2, TILE);
  const matParede = new THREE.MeshStandardMaterial({ map: texParede, roughness: 1 });
  const paredesMesh = new THREE.InstancedMesh(geoParede, matParede, paredesLista.length);
  const m = new THREE.Matrix4();
  paredesLista.forEach(([x, y], i) => {
    m.makeTranslation(mundoX(x + 0.5), 2.6, mundoZ(y + 0.5));
    paredesMesh.setMatrixAt(i, m);
  });
  paredesMesh.castShadow = !ehToque;
  paredesMesh.receiveShadow = true;
  grupoLabirinto.add(paredesMesh);

  // Tochas em paredes junto a corredores (chama emissiva + brilho)
  const geoChama = new THREE.SphereGeometry(0.17, 8, 8);
  const matChama = new THREE.MeshBasicMaterial({ color: 0xffb02e });
  const texBrilho = texturaCanvas((g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    grad.addColorStop(0, "rgba(255,190,90,.9)");
    grad.addColorStop(1, "rgba(255,140,40,0)");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }, 128, 128);
  let contadorTocha = 0;
  for (let y = 1; y < ALTURA - 1; y += 2)
    for (let x = 1; x < LARGURA - 1; x += 2) {
      if (lab.paredes[y * LARGURA + x]) continue;
      if ((x * 7 + y * 13 + seed) % 11 !== 0) continue;
      const pos = new THREE.Vector3(mundoX(x + 0.5), 3.1, mundoZ(y + 0.5));
      const chama = new THREE.Mesh(geoChama, matChama);
      chama.position.copy(pos);
      const brilho = new THREE.Sprite(new THREE.SpriteMaterial({
        map: texBrilho, transparent: true, depthWrite: false,
      }));
      brilho.scale.set(2.6, 2.6, 1);
      brilho.position.copy(pos);
      grupoLabirinto.add(chama, brilho);
      tochas.push(pos);
      contadorTocha++;
    }

  // Portal de saída brilhante + feixe de luz (dá a direção, não o caminho)
  const saida = centroCelula(SAIDA.cx, SAIDA.cy);
  portal = new THREE.Group();
  const anel = new THREE.Mesh(
    new THREE.TorusGeometry(1.25, 0.16, 12, 36),
    new THREE.MeshBasicMaterial({ color: 0x7df3ff }));
  anel.position.y = 1.7;
  const disco = new THREE.Mesh(
    new THREE.CircleGeometry(1.18, 32),
    new THREE.MeshBasicMaterial({
      color: 0x4dd0e1, transparent: true, opacity: 0.45,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
  disco.position.y = 1.7;
  feixe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.95, 42, 16, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x4dd0e1, transparent: true, opacity: 0.16,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
  feixe.position.y = 21;
  const luzPortal = new THREE.PointLight(0x4dd0e1, 30, 22, 1.6);
  luzPortal.position.y = 2.2;
  portal.add(anel, disco, feixe, luzPortal);
  portal.position.set(mundoX(saida.x), 0, mundoZ(saida.y));
  portal.rotation.y = Math.PI / 4;
  grupoLabirinto.add(portal);

  // Arco de largada
  const largada = centroCelula(LARGADA.cx, LARGADA.cy);
  const matPoste = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.9 });
  for (const lado of [-1, 1]) {
    const poste = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 4.4, 8), matPoste);
    poste.position.set(mundoX(largada.x) + lado * 1.7, 2.2, mundoZ(largada.y));
    poste.castShadow = !ehToque;
    grupoLabirinto.add(poste);
  }
  const faixa = new THREE.Mesh(
    new THREE.BoxGeometry(3.7, 0.7, 0.12),
    new THREE.MeshStandardMaterial({ color: 0xe5484d, roughness: 0.8 }));
  faixa.position.set(mundoX(largada.x), 4.1, mundoZ(largada.y));
  grupoLabirinto.add(faixa);

  cena.add(grupoLabirinto);
  revelado = new Uint8Array(LARGURA * ALTURA);
}

// ---------- Personagens ----------
function criarPersonagem(cor, nome) {
  const grupo = new THREE.Group();
  const matCor = new THREE.MeshStandardMaterial({ color: cor, roughness: 0.65 });
  const matPele = new THREE.MeshStandardMaterial({ color: 0xffd9b3, roughness: 0.8 });
  const matEscuro = new THREE.MeshStandardMaterial({ color: 0x23232e, roughness: 0.9 });

  const corpo = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.55, 4, 12), matCor);
  corpo.position.y = 1.02;
  corpo.castShadow = !ehToque;
  const cabeca = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), matPele);
  cabeca.position.y = 1.78;
  cabeca.castShadow = !ehToque;
  const bone = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), matCor);
  bone.position.y = 1.86;
  const aba = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.06, 16), matCor);
  aba.position.set(0, 1.88, 0.3);
  grupo.add(corpo, cabeca, bone, aba);

  const membros = {};
  for (const [nomeMembro, x, y, mat] of [
    ["bracoE", -0.46, 1.32, matCor], ["bracoD", 0.46, 1.32, matCor],
    ["pernaE", -0.18, 0.62, matEscuro], ["pernaD", 0.18, 0.62, matEscuro],
  ]) {
    const pivo = new THREE.Group();
    pivo.position.set(x, y, 0);
    const membro = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.42, 4, 8), mat);
    membro.position.y = -0.3;
    membro.castShadow = !ehToque;
    pivo.add(membro);
    grupo.add(pivo);
    membros[nomeMembro] = pivo;
  }

  // Nome flutuante
  const c = document.createElement("canvas");
  c.width = 256; c.height = 64;
  const g = c.getContext("2d");
  g.font = "800 34px system-ui, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.lineWidth = 7; g.strokeStyle = "rgba(10,5,30,.85)";
  g.strokeText(nome, 128, 32);
  g.fillStyle = "#ffffff";
  g.fillText(nome, 128, 32);
  const texNome = new THREE.CanvasTexture(c);
  texNome.colorSpace = THREE.SRGBColorSpace;
  const rotulo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texNome, transparent: true, depthWrite: false,
  }));
  rotulo.scale.set(2.3, 0.58, 1);
  rotulo.position.y = 2.5;
  grupo.add(rotulo);

  grupo.userData = { membros, faseAndar: Math.random() * 6 };
  return grupo;
}

function animarPersonagem(grupo, velocidade, dt) {
  const u = grupo.userData;
  u.faseAndar += dt * (4 + velocidade * 2.4);
  const balanco = Math.min(1, velocidade / 3) * 0.75;
  const s = Math.sin(u.faseAndar) * balanco;
  u.membros.bracoE.rotation.x = s;
  u.membros.bracoD.rotation.x = -s;
  u.membros.pernaE.rotation.x = -s;
  u.membros.pernaD.rotation.x = s;
  grupo.children[0].position.y = 1.02 + Math.abs(Math.cos(u.faseAndar)) * 0.07 * balanco;
}

function sincronizarRemotos() {
  if (!grupoPersonagens) return;
  const ids = new Set(jogadores.map((j) => j.id));
  for (const [id, r] of remotos)
    if (!ids.has(id)) { grupoPersonagens.remove(r.grupo); remotos.delete(id); }
  for (const j of jogadores) {
    if (j.id === meuId) {
      if (!meuPersonagem) {
        meuPersonagem = criarPersonagem(j.cor, j.nome);
        grupoPersonagens.add(meuPersonagem);
      }
      continue;
    }
    if (!remotos.has(j.id)) {
      const grupo = criarPersonagem(j.cor, j.nome);
      const c = centroCelula(LARGADA.cx, LARGADA.cy);
      grupo.position.set(mundoX(c.x), 0, mundoZ(c.y));
      grupoPersonagens.add(grupo);
      remotos.set(j.id, {
        grupo, x: c.x, y: c.y, alvoX: c.x, alvoY: c.y, ang: -Math.PI / 4, posEstimada: null,
      });
    }
  }
}

// ---------- Robôs do modo solo (locais, não contam pra colocação) ----------
const NOMES_ROBOS = ["🤖 Robô Zé", "🤖 Robô Bia", "🤖 Robô Rafa"];
const CORES_ROBOS = ["#8d99ae", "#a3b18a", "#bc6c25"];
function criarRobos() {
  robos = NOMES_ROBOS.map((nome, i) => {
    const grupo = criarPersonagem(CORES_ROBOS[i], nome);
    const c = centroCelula(LARGADA.cx, LARGADA.cy);
    const robo = {
      nome, grupo, x: c.x + (i - 1) * 0.35, y: c.y + 0.3,
      alvo: null, velocidade: 2.5 + i * 0.35, chegou: false, espera: i * 0.7,
    };
    grupo.position.set(mundoX(robo.x), 0, mundoZ(robo.y));
    grupoPersonagens.add(grupo);
    return robo;
  });
}
function limparRobos() {
  for (const r of robos) grupoPersonagens?.remove(r.grupo);
  robos = [];
}
function atualizarRobos(dt) {
  if (fase !== "correndo") return;
  for (const r of robos) {
    if (r.chegou) continue;
    if (r.espera > 0) { r.espera -= dt; continue; }
    if (!r.alvo) {
      const { cx, cy } = celulaDe(r.x, r.y);
      let proxima = proximaCelula(lab, cx, cy);
      if (!proxima) { r.chegou = true; toast(`${r.nome} achou a saída (robô, não conta)!`); continue; }
      // Erra o caminho de vez em quando, pra corrida solo ter vida.
      if (Math.random() < 0.16) {
        const opcoes = vizinhas(lab, cx, cy);
        if (opcoes.length) proxima = opcoes[Math.floor(Math.random() * opcoes.length)];
      }
      r.alvo = centroCelula(proxima.cx, proxima.cy);
    }
    const dx = r.alvo.x - r.x, dy = r.alvo.y - r.y;
    const dist = Math.hypot(dx, dy);
    const passo = r.velocidade * dt;
    if (dist <= passo) { r.x = r.alvo.x; r.y = r.alvo.y; r.alvo = null; }
    else { r.x += (dx / dist) * passo; r.y += (dy / dist) * passo; }
    r.grupo.position.set(mundoX(r.x), 0, mundoZ(r.y));
    r.grupo.rotation.y = Math.atan2(dx, dy);
    animarPersonagem(r.grupo, r.velocidade, dt);
  }
}

// ---------- Preparar corrida ----------
function prepararCorrida(seed) {
  construirLabirinto(seed);
  const c = centroCelula(LARGADA.cx, LARGADA.cy);
  const meuIndice = Math.max(0, jogadores.findIndex((j) => j.id === meuId));
  eu.x = c.x + (meuIndice % 5) * 0.16;
  eu.y = c.y - 0.6 + Math.floor(meuIndice / 5) * 0.16;
  eu.ang = Math.PI * 0.75;
  eu.angVisual = eu.ang;
  eu.posEstimada = null;
  velEu = { x: 0, y: 0 };
  inerciaYaw = 0; inerciaPitch = 0;
  cameraYaw = Math.PI * 0.75; // já olhando na direção da saída
  cameraPitch = 0;
  mostrarDicas();
  correndoToque = false;
  $("btn-correr").classList.remove("pressionado");
  $("btn-correr").setAttribute("aria-pressed", "false");
  minhaColocacao = null; meuTempoMs = null; pontuacaoEnviada = false;
  for (const r of remotos.values()) {
    r.x = c.x; r.y = c.y; r.alvoX = c.x; r.alvoY = c.y;
    r.grupo.position.set(mundoX(c.x), 0, mundoZ(c.y));
  }
  limparRobos();
  if (jogadores.length <= 1) criarRobos();
  atualizarHudInfo();
}

// ---------- Controles ----------
const teclas = new Set();
window.addEventListener("keydown", (e) => {
  teclas.add(e.key.toLowerCase());
  if (e.key.toLowerCase() === "p" && fase === "correndo")
    mostrar($("tela-menu").classList.contains("oculto") ? "tela-menu" : null);
});
window.addEventListener("keyup", (e) => teclas.delete(e.key.toLowerCase()));

let joyX = 0, joyY = 0, correndoToque = false;
{
  // Joystick flutuante: nasce onde o polegar toca na metade esquerda da
  // tela de corrida, então não precisa acertar o círculo de olhos fechados.
  const joy = $("joystick"), bola = $("joystick-bola"), zona = $("zona-joystick");
  const RAIO_JOY = 52; // px de empurrão até a velocidade máxima
  let joyId = null, origemX = 0, origemY = 0;
  const moverJoy = (e) => {
    let dx = (e.clientX - origemX) / RAIO_JOY;
    let dy = (e.clientY - origemY) / RAIO_JOY;
    const mag = Math.hypot(dx, dy);
    if (mag > 1) { dx /= mag; dy /= mag; }
    joyX = dx; joyY = dy;
    if (mag > 0.35) usarDica("joystick");
    bola.style.transform = `translate(${dx * 38}px, ${dy * 38}px)`;
  };
  const comecarJoy = (e) => {
    if (joyId !== null) return;
    e.preventDefault();
    joyId = e.pointerId;
    origemX = e.clientX; origemY = e.clientY;
    // Posiciona o círculo sob o polegar (coordenadas dentro de #controles).
    const r = $("controles").getBoundingClientRect();
    joy.style.position = "absolute";
    joy.style.left = `${e.clientX - r.left}px`;
    joy.style.top = `${e.clientY - r.top}px`;
    joy.classList.add("flutuando");
    try { zona.setPointerCapture(joyId); } catch { /* sem captura, move ainda funciona */ }
    moverJoy(e);
  };
  const soltarJoy = (e) => {
    if (e.pointerId !== joyId) return;
    joyId = null; joyX = 0; joyY = 0;
    bola.style.transform = "";
    joy.style.position = ""; joy.style.left = ""; joy.style.top = "";
    joy.classList.remove("flutuando");
  };
  zona.addEventListener("pointerdown", comecarJoy);
  zona.addEventListener("pointermove", (e) => {
    if (e.pointerId === joyId) { e.preventDefault(); moverJoy(e); }
  });
  zona.addEventListener("pointerup", soltarJoy);
  zona.addEventListener("pointercancel", soltarJoy);

  // Correr liga/desliga no toque (sem exigir um terceiro dedo segurando).
  const btnCorrer = $("btn-correr");
  btnCorrer.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    correndoToque = !correndoToque;
    btnCorrer.classList.toggle("pressionado", correndoToque);
    btnCorrer.setAttribute("aria-pressed", String(correndoToque));
  });
}

// Arrastar na metade direita = olhar/virar a cabeça (é assim que muda
// de direção na primeira pessoa). No PC, clicar trava o mouse
// (pointer lock) e mover o mouse olha; Esc solta. Arrastar também
// funciona no PC se o pointer lock não pegar.
let arrastandoOlhar = null;
{
  let ultimoX = 0, ultimoY = 0, ultimoT = 0;
  const tela = $("tela3d");
  const aplicarOlhar = (dx, dy, agora) => {
    const antes = { yaw: cameraYaw, pitch: cameraPitch };
    ({ yaw: cameraYaw, pitch: cameraPitch } =
      olharComArrasto(cameraYaw, cameraPitch, dx, dy));
    const dt = Math.max(1, agora - ultimoT) / 1000;
    inerciaYaw = (cameraYaw - antes.yaw) / dt;
    inerciaPitch = (cameraPitch - antes.pitch) / dt;
    ultimoT = agora;
    if (Math.abs(dx) + Math.abs(dy) > 6) usarDica("olhar");
  };
  tela.addEventListener("pointerdown", (e) => {
    const emCorrida = fase === "contagem" || fase === "correndo";
    if (!emCorrida) return;
    // No toque, olhar é na metade direita (a esquerda é do joystick).
    if (e.pointerType !== "mouse") {
      const r = $("palco").getBoundingClientRect();
      if (e.clientX < r.left + r.width / 2) return;
    } else if (!ehToque && renderer?.domElement.requestPointerLock &&
               document.pointerLockElement !== renderer.domElement) {
      try {
        const promessa = renderer.domElement.requestPointerLock();
        promessa?.catch?.(() => { /* arrastar continua valendo */ });
      } catch { /* arrastar continua valendo */ }
    }
    arrastandoOlhar = e.pointerId; ultimoX = e.clientX; ultimoY = e.clientY;
    ultimoT = performance.now(); inerciaYaw = 0; inerciaPitch = 0;
  });
  tela.addEventListener("pointermove", (e) => {
    if (e.pointerId !== arrastandoOlhar) return;
    aplicarOlhar(e.clientX - ultimoX, e.clientY - ultimoY, performance.now());
    ultimoX = e.clientX; ultimoY = e.clientY;
  });
  for (const ev of ["pointerup", "pointercancel"])
    tela.addEventListener(ev, (e) => {
      if (e.pointerId !== arrastandoOlhar) return;
      arrastandoOlhar = null;
      if (Math.abs(inerciaYaw) < 0.4) inerciaYaw = 0;
      if (Math.abs(inerciaPitch) < 0.4) inerciaPitch = 0;
    });
  document.addEventListener("mousemove", (e) => {
    if (!renderer || document.pointerLockElement !== renderer.domElement) return;
    if (fase !== "contagem" && fase !== "correndo") return;
    aplicarOlhar(e.movementX, e.movementY, performance.now());
    inerciaYaw = 0; inerciaPitch = 0; // mouse travado não tem inércia
  });
}

function entradaMovimento() {
  let frente = 0, lado = 0, magTecla = 0;
  if (teclas.has("w") || teclas.has("arrowup")) frente += 1;
  if (teclas.has("s") || teclas.has("arrowdown")) frente -= 1;
  if (teclas.has("a") || teclas.has("arrowleft")) lado -= 1;
  if (teclas.has("d") || teclas.has("arrowright")) lado += 1;
  if (frente || lado) magTecla = 1;
  frente += -joyY;
  lado += joyX;
  const mag = Math.max(magTecla, curvaJoystick(Math.hypot(joyX, joyY)));
  const correndo = teclas.has("shift") || correndoToque;
  return { frente, lado, correndo, mag };
}

let ultimoEnvioPosicao = 0;
function atualizarEu(dt, agora) {
  eu.ang = cameraYaw; // pros outros jogadores, você olha pra onde a câmera olha
  if (fase !== "correndo" || minhaColocacao || !lab) {
    eu.andando = 0; velEu = { x: 0, y: 0 };
    return;
  }
  const { frente, lado, correndo, mag } = entradaMovimento();

  // Primeira pessoa: joystick relativo ao olhar — cima anda pra onde
  // está olhando, baixo dá ré, lados fazem strafe. Virar a cabeça
  // (arrastar à direita) muda o que é "pra frente".
  const alvoVel = velocidadeDesejadaFPS(cameraYaw, frente, lado, mag, correndo);

  // Aceleração/desaceleração curtas, sem patinar.
  velEu = passoVelocidade(velEu, alvoVel, dt);
  const velReal = Math.hypot(velEu.x, velEu.y);
  if (velReal > 0.03) {
    const r = moverComColisao(lab.paredes, eu.x, eu.y,
      velEu.x * dt, velEu.y * dt, posicaoLivre);
    eu.x = r.x; eu.y = r.y;
    eu.andando = Math.hypot(r.moveuX, r.moveuY) / Math.max(dt, 0.001);
    if (eu.andando > 0.4) somPasso(agora, correndo);
    // Travou na parede de frente: zera a velocidade pra não ficar empurrando.
    if (eu.andando < velReal * 0.25) velEu = { x: velEu.x * 0.4, y: velEu.y * 0.4 };
  } else {
    eu.andando = 0;
  }
  if (agora - ultimoEnvioPosicao >= 80) {
    ultimoEnvioPosicao = agora;
    enviarWs({ tipo: "mover", x: eu.x, y: eu.y, ang: eu.ang });
  }
}

// ---------- Minimapa parcial (só arredores revelados) ----------
function desenharMinimapa() {
  const canvas = $("minimapa");
  const g = canvas.getContext("2d");
  const escala = canvas.width / LARGURA;
  g.fillStyle = "rgba(10,5,30,.92)";
  g.fillRect(0, 0, canvas.width, canvas.height);
  if (!lab) return;
  const raio = 7;
  const cx = Math.floor(eu.x), cy = Math.floor(eu.y);
  for (let y = cy - raio; y <= cy + raio; y++)
    for (let x = cx - raio; x <= cx + raio; x++)
      if (x >= 0 && y >= 0 && x < LARGURA && y < ALTURA &&
          Math.hypot(x - eu.x, y - eu.y) <= raio)
        revelado[y * LARGURA + x] = 1;
  for (let y = 0; y < ALTURA; y++)
    for (let x = 0; x < LARGURA; x++) {
      if (!revelado[y * LARGURA + x]) continue;
      g.fillStyle = lab.paredes[y * LARGURA + x] ? "#2e7d4f" : "#cdbfa0";
      g.fillRect(x * escala, y * escala, escala + 0.5, escala + 0.5);
    }
  const saida = centroCelula(SAIDA.cx, SAIDA.cy);
  if (revelado[Math.floor(saida.y) * LARGURA + Math.floor(saida.x)]) {
    g.fillStyle = "#4dd0e1";
    g.beginPath(); g.arc(saida.x * escala, saida.y * escala, 5, 0, 7); g.fill();
  }
  for (const r of robos) {
    if (Math.hypot(r.x - eu.x, r.y - eu.y) > 9) continue;
    g.fillStyle = "#9aa5b1";
    g.beginPath(); g.arc(r.x * escala, r.y * escala, 3, 0, 7); g.fill();
  }
  for (const [id, r] of remotos) {
    if (Math.hypot(r.x - eu.x, r.y - eu.y) > 9) continue;
    const j = jogadores.find((p) => p.id === id);
    g.fillStyle = j?.cor || "#fff";
    g.beginPath(); g.arc(r.x * escala, r.y * escala, 3.4, 0, 7); g.fill();
  }
  g.fillStyle = "#ffb02e";
  g.strokeStyle = "#17102b"; g.lineWidth = 1.6;
  g.beginPath(); g.arc(eu.x * escala, eu.y * escala, 4.2, 0, 7); g.fill(); g.stroke();
}

// ---------- Qualidade adaptativa ----------
let quadros = 0, tempoQualidade = performance.now(), reduziuAutomatico = false;
function aplicarQualidade() {
  if (!renderer) return;
  const baixa = qualidade === "baixa" || (qualidade === "automatica" && (ehToque || reduziuAutomatico));
  renderer.setPixelRatio(baixa ? 1 : Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = !baixa;
  cena.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  $("btn-qualidade").textContent =
    `Qualidade: ${{ automatica: "Automática", alta: "Alta", baixa: "Baixa" }[qualidade]}`;
}
$("btn-qualidade").addEventListener("click", () => {
  qualidade = qualidade === "automatica" ? "alta" : qualidade === "alta" ? "baixa" : "automatica";
  aplicarQualidade();
});

// ---------- Loop principal ----------
let ultimoQuadro = performance.now();
let ultimoSomContagem = -1;
function loop(agora) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (agora - ultimoQuadro) / 1000);
  ultimoQuadro = agora;
  if (!renderer) return;

  // Qualidade automática: se o FPS cair, reduz sozinho (Redmi agradece).
  quadros++;
  if (agora - tempoQualidade > 3000) {
    const fps = quadros * 1000 / (agora - tempoQualidade);
    if (qualidade === "automatica" && !reduziuAutomatico && fps < 24 && fase === "correndo") {
      reduziuAutomatico = true;
      aplicarQualidade();
      toast("📱 Qualidade reduzida pra rodar liso no seu aparelho.");
    }
    quadros = 0; tempoQualidade = agora;
  }

  atualizarEu(dt, agora);
  atualizarRobos(dt);

  // Inércia leve do arrasto pra olhar (decai rápido, sem girar sozinha)
  if (arrastandoOlhar === null && (inerciaYaw !== 0 || inerciaPitch !== 0)) {
    cameraYaw += inerciaYaw * dt;
    cameraPitch = Math.max(-1.15, Math.min(1.15, cameraPitch + inerciaPitch * dt));
    const decai = Math.exp(-dt * 4.5);
    inerciaYaw *= decai; inerciaPitch *= decai;
    if (Math.abs(inerciaYaw) < 0.02) inerciaYaw = 0;
    if (Math.abs(inerciaPitch) < 0.02) inerciaPitch = 0;
  }

  // Personagem local: na primeira pessoa o próprio corpo some da tela
  // (os outros jogadores continuam vendo ele normalmente).
  const emJogo = fase === "contagem" || fase === "correndo" || fase === "fim";
  if (meuPersonagem) {
    eu.angVisual = suavizarAngulo(eu.angVisual, eu.ang, dt, 14);
    meuPersonagem.position.set(mundoX(eu.x), 0, mundoZ(eu.y));
    meuPersonagem.rotation.y = eu.angVisual;
    meuPersonagem.visible = !emJogo;
    if (!emJogo) animarPersonagem(meuPersonagem, eu.andando, dt);
  }
  if (maozinhas) maozinhas.visible = emJogo;
  // Remotos com interpolação suave
  for (const r of remotos.values()) {
    const k = Math.min(1, dt * 10);
    const antesX = r.x, antesY = r.y;
    r.x += (r.alvoX - r.x) * k;
    r.y += (r.alvoY - r.y) * k;
    const vel = dt > 0 ? Math.hypot(r.x - antesX, r.y - antesY) / dt : 0;
    r.angVisual = suavizarAngulo(r.angVisual ?? r.ang, r.ang, dt, 12);
    r.grupo.position.set(mundoX(r.x), 0, mundoZ(r.y));
    r.grupo.rotation.y = r.angVisual;
    animarPersonagem(r.grupo, vel, dt);
  }

  if (emJogo) {
    // Primeira pessoa: câmera nos olhos (~1,6), balanço leve de cabeça
    // ao andar/correr (sem enjoar) e FOV abrindo um pouco ao correr.
    const intensidade = Math.min(1, eu.andando / 4);
    if (eu.andando > 0.3) faseCabeca += dt * (5 + eu.andando * 1.7);
    const balancoY = Math.sin(faseCabeca * 2) * 0.035 * intensidade;
    const olho = new THREE.Vector3(mundoX(eu.x), 1.62 + balancoY, mundoZ(eu.y));
    camera.position.copy(olho);
    camera.lookAt(
      olho.x + Math.sin(cameraYaw) * Math.cos(cameraPitch),
      olho.y + Math.sin(cameraPitch),
      olho.z + Math.cos(cameraYaw) * Math.cos(cameraPitch));
    camera.rotateZ(Math.sin(faseCabeca) * 0.007 * intensidade);
    const fovAlvo = eu.andando > 4.4 ? 78 : 72;
    if (Math.abs(camera.fov - fovAlvo) > 0.05) {
      camera.fov += (fovAlvo - camera.fov) * (1 - Math.exp(-dt * 5));
      camera.updateProjectionMatrix();
    }
    // Mãozinhas balançando em oposição, acompanhando o passo.
    if (maozinhas) for (const braco of maozinhas.children) {
      const lado = braco.userData.lado;
      braco.position.y = -0.44 + Math.sin(faseCabeca + (lado > 0 ? Math.PI : 0)) * 0.035 * intensidade;
      braco.position.z = -0.72 + Math.cos(faseCabeca + (lado > 0 ? Math.PI : 0)) * 0.03 * intensidade;
    }
  } else {
    // Vitrine atrás dos painéis: câmera lenta sobre o labirinto de exemplo.
    const t = agora / 24000;
    camera.position.set(Math.cos(t) * 58, 46, Math.sin(t) * 58);
    camera.lookAt(0, 0, 0);
  }

  // Portal girando/pulsando e tochas mais próximas acesas
  if (portal) {
    portal.rotation.y += dt * 0.7;
    const pulso = 1 + Math.sin(agora / 280) * 0.06;
    portal.children[0].scale.set(pulso, pulso, 1);
  }
  if (tochas.length && emJogo) {
    const perto = [...tochas]
      .sort((a, b) => a.distanceToSquared(camera.position) - b.distanceToSquared(camera.position))
      .slice(0, luzesTocha.length);
    luzesTocha.forEach((luz, i) => {
      if (perto[i]) {
        luz.position.copy(perto[i]);
        luz.intensity = 14 + Math.sin(agora / 90 + i * 2) * 3;
      } else luz.intensity = 0;
    });
  }

  // HUD: contagem, tempo e posição estimada
  const elContagem = $("contagem");
  if (fase === "contagem" && contagemAte) {
    const resta = Math.ceil((contagemAte - Date.now()) / 1000);
    elContagem.textContent = resta > 0 ? resta : "VAI!";
    elContagem.classList.remove("oculto");
    if (resta !== ultimoSomContagem && resta > 0) { ultimoSomContagem = resta; somContagem(); }
  } else elContagem.classList.add("oculto");

  if (fase === "correndo" && largadaEm) {
    $("hud-tempo").textContent = fmtTempo(meuTempoMs ?? (Date.now() - largadaEm));
    const total = jogadores.length + robos.length;
    let minha = minhaColocacao || eu.posEstimada;
    if (minha && robos.length && lab) {
      // Robôs entram na estimativa visual (não na colocação oficial).
      const meuRestante = distanciaRestante(lab, eu.x, eu.y);
      minha += robos.filter((r) => r.chegou ||
        distanciaRestante(lab, r.x, r.y) < meuRestante).length;
    }
    $("hud-posicao").textContent = minha ? `${minha}º de ${total}` : "—";
    desenharMinimapa();
  }

  renderer.render(cena, camera);
}

// ---------- Início ----------
if (tem3D) {
  iniciarCena();
  construirLabirinto(42); // vitrine atrás da tela inicial
  aplicarQualidade();
  requestAnimationFrame(loop);
}
atualizarVirar();
