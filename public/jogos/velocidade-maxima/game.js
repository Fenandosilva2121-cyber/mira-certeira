"use strict";
/* Velocidade Máxima — corrida pseudo-3D ao pôr do sol (canvas).
   Largue em 8º, ultrapasse os 7 rivais em 3 voltas, encha o nitro
   ultrapassando. Visitante joga sem conta; logado envia a pontuação
   pro ranking do jogo no portal JogosDaqui (conta única compartilhada).
   Pontos (mesma fórmula validada no servidor, functions/_lib.js):
   base por posição (P1=5000 ... P8=1000)
   + 10/segundo abaixo de 180s (teto 1500)
   + 25 por ultrapassagem (teto 500). */

const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString("pt-BR");
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sobrepoe = (x1, w1, x2, w2) => Math.abs(x1 - x2) < (w1 + w2) / 2;

JogosDaquiConta.iniciar({
  jogo: "velocidade-maxima",
  aoMudarUsuario(usuario) {
    $("btn-jogar").textContent = usuario ? "▶ Jogar" : "▶ Jogar sem conta";
  },
});

// ---------------- Sons sintetizados ----------------
let audioCtx = null, motorOsc = null, motorGanho = null;
let somLigado = localStorage.getItem("vm-som") !== "0";
function garantirAudio() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  } catch { return null; }
}
function bip(freq, dur, tipo = "triangle", vol = 0.2, desliza = null) {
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
function ligarMotor() {
  if (!somLigado || motorOsc || !garantirAudio()) return;
  try {
    motorOsc = audioCtx.createOscillator(); motorGanho = audioCtx.createGain();
    motorOsc.type = "sawtooth"; motorOsc.frequency.value = 70;
    motorGanho.gain.value = 0.045;
    const filtro = audioCtx.createBiquadFilter(); filtro.type = "lowpass"; filtro.frequency.value = 700;
    motorOsc.connect(filtro).connect(motorGanho).connect(audioCtx.destination);
    motorOsc.start();
  } catch { motorOsc = null; }
}
function desligarMotor() {
  try { motorOsc?.stop(); } catch { /* já parado */ }
  motorOsc = null; motorGanho = null;
}
function atualizarBotaoSom() { $("btn-som").textContent = somLigado ? "🔊" : "🔇"; }
$("btn-som").addEventListener("click", (e) => {
  e.stopPropagation();
  somLigado = !somLigado;
  localStorage.setItem("vm-som", somLigado ? "1" : "0");
  atualizarBotaoSom();
  if (!somLigado) desligarMotor();
  else if (corrida.estado === "jogando") ligarMotor();
});
atualizarBotaoSom();

// ---------------- Pista ----------------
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

const SEG = 200;              // comprimento de cada segmento
const LARGURA_PISTA = 2000;
const ALTURA_CAMERA = 1050;
const PROF_CAMERA = 0.84;
const Z_JOGADOR = ALTURA_CAMERA * PROF_CAMERA;
const VEL_MAX = SEG * 60;     // 12000 unidades/s
const ACEL = VEL_MAX / 4.5;
const FREIO = -VEL_MAX * 0.9;
const DESACEL = -VEL_MAX / 6;
const LIMITE_FORA = VEL_MAX / 3.6;
const VOLTAS = 3;

let segmentos = [];
let comprimentoPista = 0;

function ultimoY() { return segmentos.length ? segmentos[segmentos.length - 1].p2.y : 0; }
function trecho(entrada, meio, saida, curva, subida) {
  const yInicial = ultimoY();
  const yFinal = yInicial + subida * SEG;
  const total = entrada + meio + saida;
  for (let n = 0; n < entrada; n++)
    segmentos.push(novoSegmento(curva * (n / entrada), lerp(yInicial, yFinal, n / total)));
  for (let n = 0; n < meio; n++)
    segmentos.push(novoSegmento(curva, lerp(yInicial, yFinal, (entrada + n) / total)));
  for (let n = 0; n < saida; n++)
    segmentos.push(novoSegmento(curva * (1 - n / saida), lerp(yInicial, yFinal, (entrada + meio + n) / total)));
}
function novoSegmento(curva, y) {
  const i = segmentos.length;
  return {
    index: i, curve: curva,
    p1: { y: ultimoY(), z: i * SEG },
    p2: { y, z: (i + 1) * SEG },
    sprite: null, fog: 0, clip: 0, looped: false,
  };
}
function reta(n) { trecho(n, n, n, 0, 0); }
function curva(n, c, subida = 0) { trecho(n, n, n, c, subida); }

function construirPista() {
  segmentos = [];
  reta(70);                 // reta de largada
  curva(50, 2, 12);         // subida suave pra direita
  curva(45, -3, -6);
  reta(40);
  curva(55, 4, 18);         // curvão subindo
  curva(40, 1, -14);        // descida
  reta(55);
  curva(50, -4, 8);
  curva(45, -2, -10);
  reta(45);
  curva(60, 3, 22);         // a subida grande
  curva(50, 5, -18);        // descida em curva fechada
  reta(60);
  curva(45, -2, 6);
  curva(55, 2, -8);
  reta(70);                 // reta final
  // Fecha o circuito: último trecho volta pra altura zero.
  const resto = ultimoY();
  trecho(30, 30, 30, 0, -resto / SEG);
  comprimentoPista = segmentos.length * SEG;
  // Cenário determinístico nas laterais.
  const tipos = ["arvore", "palmeira", "placa", "poste", "predio", "cacto"];
  for (let i = 8; i < segmentos.length; i += 5) {
    const lado = (i / 5) % 2 === 0 ? -1 : 1;
    segmentos[i].sprite = {
      tipo: tipos[Math.floor(i / 5) % tipos.length],
      offset: lado * (2.3 + ((i * 37) % 10) / 6),
    };
  }
}
construirPista();

function segmentoEm(z) {
  const i = Math.floor(z / SEG) % segmentos.length;
  return segmentos[i < 0 ? i + segmentos.length : i];
}

// ---------------- Rivais ----------------
const CORES_RIVAIS = ["#2e9be6", "#f5b921", "#39c26d", "#b388ff", "#ff7a45", "#4dd0e1", "#e6e6e6"];
let rivais = [];
function novaGrade() {
  rivais = CORES_RIVAIS.map((cor, i) => ({
    cor,
    progresso: (CORES_RIVAIS.length - i) * 850 + (i % 2) * 300, // largam à frente
    offset: [-0.55, 0.5, -0.2, 0.65, -0.65, 0.15, -0.4][i],
    alvoOffset: 0,
    velocidadeBase: VEL_MAX * (0.76 + i * 0.016), // da frente pra trás, mais rápidos
    trocaEm: 2 + i,
  }));
  rivais.forEach((r) => { r.alvoOffset = r.offset; });
}

// ---------------- Estado da corrida ----------------
const corrida = {
  estado: "inicio", // inicio | aguardando | contagem | jogando | pausado | fim
  posicaoPista: 0, distancia: 0, playerX: 0, velocidade: 0,
  nitro: 35, usandoNitro: false, tempo: 0, tempoVolta: 0, melhorVolta: null,
  volta: 1, posicao: 8, ultrapassagens: 0, contagem: 0, ultimoBip: 0,
  tremor: 0, batidaEm: 0, ceuOffset: 0, monteOffset: 0, poeira: [], avisoEm: 0,
};
const teclas = { esq: false, dir: false, gas: false, freio: false, nitro: false };

function novaCorrida() {
  corrida.posicaoPista = 0; corrida.distancia = 0; corrida.playerX = 0;
  corrida.velocidade = 0; corrida.nitro = 35; corrida.usandoNitro = false;
  corrida.tempo = 0; corrida.tempoVolta = 0; corrida.melhorVolta = null;
  corrida.volta = 1; corrida.posicao = 8; corrida.ultrapassagens = 0;
  corrida.tremor = 0; corrida.batidaEm = 0; corrida.poeira = [];
  novaGrade();
  atualizarHud();
}

function mostrarTela(nome) {
  for (const id of ["tela-inicio", "tela-pausa", "tela-fim"])
    $(id).classList.toggle("oculto", id !== nome);
  const naCorrida = ["jogando", "contagem", "pausado"].includes(corrida.estado);
  $("hud").classList.toggle("oculto", !naCorrida);
  $("progresso").classList.toggle("oculto", !naCorrida);
  $("nitro-wrap").classList.toggle("oculto", !naCorrida);
  $("controles").classList.toggle("oculto", !(corrida.estado === "jogando" || corrida.estado === "contagem"));
  document.body.classList.toggle("correndo",
    corrida.estado === "jogando" || corrida.estado === "contagem");
}

// Fluxo de entrada igual ao Mira Certeira: conta em pé, virar só ao Jogar.
const ehAparelhoDeToque = () =>
  window.matchMedia("(pointer: coarse) and (hover: none)").matches;
const celularEmPe = () => ehAparelhoDeToque() && window.innerHeight > window.innerWidth;
let aguardandoVirar = false, retomarAoDeitar = false, estadoAntesDaPausa = "jogando";

function atualizarAvisoVirar() {
  document.body.classList.toggle("aguardando-virar", aguardandoVirar);
  $("tela-virar").setAttribute("aria-hidden", String(!aguardandoVirar));
}
async function travarPaisagem() {
  if (!ehAparelhoDeToque()) return;
  try {
    if (!document.fullscreenElement) await canvas.parentElement.requestFullscreen();
    await screen.orientation?.lock?.("landscape");
  } catch { /* o aviso de virar cuida do resto */ }
  await new Promise((r) => setTimeout(r, 90));
}
function iniciarContagem() {
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  corrida.estado = "contagem";
  corrida.contagem = 3.4; corrida.ultimoBip = 4;
  mostrarTela(null);
  ligarMotor();
}
function retomarCorrida() {
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  corrida.estado = estadoAntesDaPausa;
  mostrarTela(null);
  ligarMotor();
}
let entrando = false;
async function comecar() {
  if (entrando) return;
  entrando = true;
  try {
    novaCorrida();
    await travarPaisagem();
    if (celularEmPe()) {
      corrida.estado = "aguardando";
      aguardandoVirar = true; retomarAoDeitar = false;
      atualizarAvisoVirar(); mostrarTela(null);
      return;
    }
    iniciarContagem();
  } finally { entrando = false; }
}
function pausar() {
  if (corrida.estado !== "jogando" && corrida.estado !== "contagem") return;
  estadoAntesDaPausa = corrida.estado;
  corrida.estado = "pausado";
  desligarMotor();
  mostrarTela("tela-pausa");
}
async function continuar() {
  if (corrida.estado !== "pausado" || entrando) return;
  entrando = true;
  try {
    await travarPaisagem();
    if (celularEmPe()) {
      aguardandoVirar = true; retomarAoDeitar = true;
      atualizarAvisoVirar(); mostrarTela(null);
      return;
    }
    retomarCorrida();
  } finally { entrando = false; }
}
function voltarInicio() {
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  corrida.estado = "inicio";
  desligarMotor();
  novaCorrida();
  mostrarTela("tela-inicio");
  try { screen.orientation?.unlock?.(); } catch { /* sem trava */ }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
function conferirOrientacao() {
  if (celularEmPe()) {
    if (corrida.estado === "jogando" || corrida.estado === "contagem") {
      estadoAntesDaPausa = corrida.estado;
      corrida.estado = "pausado";
      desligarMotor();
      aguardandoVirar = true; retomarAoDeitar = true;
      atualizarAvisoVirar(); mostrarTela(null);
    }
  } else if (aguardandoVirar) {
    retomarAoDeitar ? retomarCorrida() : iniciarContagem();
  }
}
window.addEventListener("resize", conferirOrientacao);
window.addEventListener("orientationchange", () => setTimeout(conferirOrientacao, 60));
$("btn-virar-voltar").addEventListener("click", () => {
  const retomando = retomarAoDeitar;
  aguardandoVirar = false; retomarAoDeitar = false;
  atualizarAvisoVirar();
  if (retomando && corrida.estado === "pausado") mostrarTela("tela-pausa");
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

// ---------------- Controles ----------------
const MAPA_TECLAS = {
  ArrowLeft: "esq", KeyA: "esq", ArrowRight: "dir", KeyD: "dir",
  ArrowUp: "gas", KeyW: "gas", ArrowDown: "freio", KeyS: "freio",
  ShiftLeft: "nitro", ShiftRight: "nitro", Space: "nitro",
};
document.addEventListener("keydown", (e) => {
  if (MAPA_TECLAS[e.code]) { teclas[MAPA_TECLAS[e.code]] = true; e.preventDefault(); }
  if (e.code === "KeyP" || e.code === "Escape")
    (corrida.estado === "jogando" || corrida.estado === "contagem") ? pausar() : continuar();
});
document.addEventListener("keyup", (e) => {
  if (MAPA_TECLAS[e.code]) teclas[MAPA_TECLAS[e.code]] = false;
});
for (const [id, tecla] of [["ctl-esq", "esq"], ["ctl-dir", "dir"], ["ctl-gas", "gas"],
                           ["ctl-freio", "freio"], ["ctl-nitro", "nitro"]]) {
  const el = $(id);
  const liga = (e) => { e.preventDefault(); teclas[tecla] = true; el.classList.add("pressionado"); };
  const desliga = () => { teclas[tecla] = false; el.classList.remove("pressionado"); };
  el.addEventListener("pointerdown", liga);
  el.addEventListener("pointerup", desliga);
  el.addEventListener("pointercancel", desliga);
  el.addEventListener("pointerleave", desliga);
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}

// ---------------- Simulação ----------------
function aviso(texto) {
  const el = $("aviso-corrida");
  el.textContent = texto;
  el.classList.remove("oculto");
  corrida.avisoEm = 1.6;
}

function atualizar(dt) {
  if (corrida.avisoEm > 0) {
    corrida.avisoEm -= dt;
    if (corrida.avisoEm <= 0) $("aviso-corrida").classList.add("oculto");
  }
  if (corrida.estado === "inicio" || corrida.estado === "fim") {
    // Cena viva atrás do painel: câmera passeando devagar pela pista.
    corrida.posicaoPista = (corrida.posicaoPista + 2600 * dt) % comprimentoPista;
    corrida.ceuOffset += dt * 0.004;
    return;
  }
  if (corrida.estado === "contagem") {
    corrida.contagem -= dt;
    const numero = Math.ceil(corrida.contagem);
    const el = $("contagem");
    if (corrida.contagem > 0.4) {
      el.textContent = numero;
      el.classList.remove("oculto");
      if (numero !== corrida.ultimoBip) { corrida.ultimoBip = numero; bip(440, 0.16, "square", 0.16); }
    } else if (corrida.contagem > -0.5) {
      if (corrida.ultimoBip !== 0) { corrida.ultimoBip = 0; bip(880, 0.4, "square", 0.2); }
      el.textContent = "VAI! 🏁";
      corrida.estado = "jogando";
      mostrarTela(null);
    }
    if (motorOsc) motorOsc.frequency.value = 70 + (teclas.gas ? 90 : 0);
    return;
  }
  if (corrida.estado !== "jogando") return;

  corrida.tempo += dt;
  corrida.tempoVolta += dt;
  const segJogador = segmentoEm(corrida.posicaoPista + Z_JOGADOR);
  const pctVel = corrida.velocidade / VEL_MAX;

  // Direção + força centrífuga da curva
  const direcao = (teclas.dir ? 1 : 0) - (teclas.esq ? 1 : 0);
  corrida.playerX += direcao * dt * 2.1 * Math.max(0.25, pctVel);
  corrida.playerX -= segJogador.curve * pctVel * dt * 0.30;
  corrida.playerX = clamp(corrida.playerX, -2.4, 2.4);
  const foraDaPista = Math.abs(corrida.playerX) > 1.05;

  // Nitro
  corrida.usandoNitro = teclas.nitro && corrida.nitro > 0 && corrida.velocidade > VEL_MAX * 0.25;
  if (corrida.usandoNitro) {
    corrida.nitro = Math.max(0, corrida.nitro - dt * 34);
    if (Math.random() < 0.35) ruido(0.08, 0.05, 3200);
  }
  const velMaxima = VEL_MAX * (corrida.usandoNitro ? 1.42 : 1);

  // Velocidade
  if (teclas.gas) corrida.velocidade += ACEL * dt * (corrida.usandoNitro ? 1.7 : 1);
  else if (teclas.freio) corrida.velocidade += FREIO * dt;
  else corrida.velocidade += DESACEL * dt;
  if (foraDaPista && corrida.velocidade > LIMITE_FORA) {
    corrida.velocidade += DESACEL * 2.4 * dt;
    corrida.tremor = Math.max(corrida.tremor, 2.2);
    for (let i = 0; i < 2; i++) corrida.poeira.push({
      x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H - 26 - Math.random() * 22,
      vx: (Math.random() - 0.5) * 90, vy: -30 - Math.random() * 60,
      vida: 0.7, raio: 7 + Math.random() * 13,
    });
  }
  corrida.velocidade = clamp(corrida.velocidade, 0, velMaxima);
  if (!corrida.usandoNitro && corrida.velocidade > VEL_MAX)
    corrida.velocidade = Math.max(VEL_MAX, corrida.velocidade - ACEL * 1.6 * dt);

  const avanco = corrida.velocidade * dt;
  corrida.distancia += avanco;
  corrida.posicaoPista = corrida.distancia % comprimentoPista;
  corrida.ceuOffset += segJogador.curve * pctVel * dt * 0.012;
  corrida.monteOffset += segJogador.curve * pctVel * dt * 0.03;

  // Rivais: ritmo próprio, leve elástico pra corrida ficar disputada
  for (const r of rivais) {
    const diff = r.progresso - corrida.distancia;
    let vel = r.velocidadeBase;
    if (diff > 26000) vel *= 0.92;
    else if (diff < -16000) vel *= 1.05;
    r.progresso += vel * dt;
    r.trocaEm -= dt;
    if (r.trocaEm <= 0) {
      r.trocaEm = 2.5 + Math.random() * 3.5;
      r.alvoOffset = [-0.6, -0.25, 0.1, 0.45, 0.65][Math.floor(Math.random() * 5)];
    }
    r.offset += clamp(r.alvoOffset - r.offset, -dt * 0.35, dt * 0.35);
  }

  // Colisão com rival no mesmo trecho
  corrida.batidaEm = Math.max(0, corrida.batidaEm - dt);
  if (corrida.velocidade > VEL_MAX * 0.18 && corrida.batidaEm === 0) {
    for (const r of rivais) {
      const dz = r.progresso - corrida.distancia;
      if (dz > -SEG * 0.4 && dz < SEG * 1.1 && sobrepoe(corrida.playerX, 0.72, r.offset, 0.72)) {
        corrida.velocidade = Math.min(corrida.velocidade, r.velocidadeBase * 0.55);
        corrida.nitro = Math.max(0, corrida.nitro - 14);
        corrida.tremor = 7; corrida.batidaEm = 0.9;
        ruido(0.22, 0.4, 900); bip(110, 0.25, "sawtooth", 0.22, 60);
        aviso("💥 Bateu!");
        break;
      }
    }
  }

  // Posição ao vivo + ultrapassagens enchem o nitro
  const novaPosicao = 1 + rivais.filter((r) => r.progresso > corrida.distancia + 1).length;
  if (novaPosicao < corrida.posicao && corrida.tempo > 1) {
    const ganhos = corrida.posicao - novaPosicao;
    corrida.ultrapassagens += ganhos;
    corrida.nitro = clamp(corrida.nitro + 20 * ganhos, 0, 100);
    bip(740, 0.14, "triangle", 0.18, 1180);
    aviso(novaPosicao === 1 ? "👑 Você assumiu a liderança!" : `⬆️ P${novaPosicao}! Nitro +🔥`);
  }
  corrida.posicao = novaPosicao;

  // Voltas
  const volta = Math.floor(corrida.distancia / comprimentoPista) + 1;
  if (volta > corrida.volta && volta <= VOLTAS) {
    if (!corrida.melhorVolta || corrida.tempoVolta < corrida.melhorVolta)
      corrida.melhorVolta = corrida.tempoVolta;
    corrida.tempoVolta = 0;
    bip(660, 0.2, "triangle", 0.2, 990);
    aviso(volta === VOLTAS ? "🏁 Última volta!" : `Volta ${volta} de ${VOLTAS}`);
  }
  corrida.volta = Math.min(volta, VOLTAS);

  corrida.tremor = Math.max(0, corrida.tremor - dt * 16);
  corrida.poeira = corrida.poeira.filter((p) => (p.vida -= dt) > 0);
  for (const p of corrida.poeira) { p.x += p.vx * dt; p.y += p.vy * dt; p.raio += dt * 26; }

  if (motorOsc) motorOsc.frequency.value =
    62 + pctVel * 205 + (corrida.usandoNitro ? 55 : 0) + (teclas.gas ? 12 : 0);

  atualizarHud();
  if (corrida.distancia >= VOLTAS * comprimentoPista) terminarCorrida();
}

function formatarTempo(seg) {
  const m = Math.floor(seg / 60), s = seg - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}
let progressoEm = 0;
function atualizarHud() {
  $("hud-pos").textContent = `${corrida.posicao}/8`;
  $("hud-volta").textContent = `${corrida.volta}/${VOLTAS}`;
  $("hud-tempo").textContent = formatarTempo(corrida.tempo);
  $("hud-vel").textContent = `${Math.round(corrida.velocidade / VEL_MAX * 292)} km/h`;
  $("nitro-nivel").style.width = `${corrida.nitro}%`;
  const agora = performance.now();
  if (agora - progressoEm > 180) {
    progressoEm = agora;
    const total = VOLTAS * comprimentoPista;
    const ponto = (prog, cor, titulo) =>
      `<i title="${titulo}" style="left:${clamp(prog / total * 100, 0, 100)}%;background:${cor}"></i>`;
    $("progresso").innerHTML =
      rivais.map((r) => ponto(r.progresso, r.cor, "Rival")).join("") +
      ponto(corrida.distancia, "#ffb02e", "Você");
  }
}

// ---------------- Chegada e pontos ----------------
const BASE_POSICAO = [0, 5000, 4200, 3600, 3000, 2500, 2000, 1500, 1000];
function pontosDaCorrida(posicao, durationSec, ultrapassagens) {
  const base = BASE_POSICAO[posicao] || 0;
  const bonusTempo = Math.min(1500, Math.max(0, (180 - durationSec) * 10));
  const bonusUltrapassagens = Math.min(500, Math.max(0, ultrapassagens) * 25);
  return { base, bonusTempo, bonusUltrapassagens, total: base + bonusTempo + bonusUltrapassagens };
}

function terminarCorrida() {
  corrida.estado = "fim";
  desligarMotor();
  document.body.classList.remove("correndo");
  $("contagem").classList.add("oculto");
  if (!corrida.melhorVolta || corrida.tempoVolta < corrida.melhorVolta)
    corrida.melhorVolta = corrida.tempoVolta;
  const durationSec = Math.max(45, Math.round(corrida.tempo));
  const ultrapassagens = Math.min(40, corrida.ultrapassagens);
  const pontos = pontosDaCorrida(corrida.posicao, durationSec, ultrapassagens);
  const partida = {
    game: "velocidade-maxima",
    score: pontos.total, position: corrida.posicao, laps: VOLTAS,
    overtakes: ultrapassagens, durationSec,
  };
  $("fim-titulo").textContent =
    corrida.posicao === 1 ? "🏆 Vitória!" : corrida.posicao <= 3 ? "🥉 Pódio!" : "🏁 Chegada!";
  $("fim-pontos").textContent = fmt(partida.score);
  $("fim-stats").innerHTML = `
    <div class="stat"><small>Posição final</small><strong>P${corrida.posicao}</strong></div>
    <div class="stat"><small>Tempo total</small><strong>${formatarTempo(corrida.tempo)}</strong></div>
    <div class="stat"><small>Melhor volta</small><strong>${formatarTempo(corrida.melhorVolta)}</strong></div>
    <div class="stat"><small>Ultrapassagens</small><strong>${corrida.ultrapassagens}</strong></div>`;
  $("fim-detalhe").textContent =
    `Pontos: posição ${fmt(pontos.base)} + tempo ${fmt(pontos.bonusTempo)} + ultrapassagens ${fmt(pontos.bonusUltrapassagens)}.`;
  mostrarTela("tela-fim");
  bip(523, 0.18); setTimeout(() => bip(659, 0.18), 160); setTimeout(() => bip(784, 0.34), 330);
  JogosDaquiConta.enviarPontuacao(partida, $("fim-ranking"));
}

// ---------------- Desenho ----------------
function projetar(p, cameraX, cameraY, cameraZ) {
  const dz = Math.max(1, p.z - cameraZ);
  const escala = PROF_CAMERA / dz;
  return {
    escala,
    x: W / 2 + escala * (0 - cameraX) * W / 2,
    y: H / 2 - escala * (p.y - cameraY) * H / 2,
    w: escala * LARGURA_PISTA * W / 2,
  };
}
function poligono(pontos, cor) {
  ctx.fillStyle = cor;
  ctx.beginPath();
  ctx.moveTo(pontos[0], pontos[1]);
  for (let i = 2; i < pontos.length; i += 2) ctx.lineTo(pontos[i], pontos[i + 1]);
  ctx.closePath(); ctx.fill();
}

function desenharCeu() {
  const grad = ctx.createLinearGradient(0, 0, 0, H * 0.62);
  grad.addColorStop(0, "#1b1040"); grad.addColorStop(0.55, "#8e2a6b");
  grad.addColorStop(1, "#ff8c42");
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  // Estrelas no alto
  ctx.fillStyle = "rgba(255,255,255,.75)";
  for (let i = 0; i < 46; i++) {
    const x = ((i * 173 + corrida.ceuOffset * -900) % W + W) % W;
    const y = (i * 47) % Math.max(40, H * 0.24);
    ctx.fillRect(x, y, 2, 2);
  }
  // Sol com faixas, bem pôr do sol
  const solX = W / 2 - corrida.ceuOffset * W * 0.35, solY = H * 0.46, solR = H * 0.17;
  ctx.save();
  ctx.beginPath(); ctx.arc(solX, solY, solR, 0, 7); ctx.clip();
  const solGrad = ctx.createLinearGradient(0, solY - solR, 0, solY + solR);
  solGrad.addColorStop(0, "#ffe9c9"); solGrad.addColorStop(1, "#ff7a45");
  ctx.fillStyle = solGrad; ctx.fillRect(solX - solR, solY - solR, solR * 2, solR * 2);
  ctx.fillStyle = "rgba(142,42,107,.85)";
  for (let i = 0; i < 4; i++) ctx.fillRect(solX - solR, solY + solR * (0.18 + i * 0.2), solR * 2, 3 + i * 2);
  ctx.restore();
  // Montanhas em duas camadas com parallax
  for (const [offset, cor, altura, base] of [
    [corrida.ceuOffset, "#3a1c56", 0.20, 0.56],
    [corrida.monteOffset, "#2a1444", 0.26, 0.60],
  ]) {
    ctx.fillStyle = cor;
    ctx.beginPath(); ctx.moveTo(0, H * base);
    const passo = W / 7;
    for (let i = -1; i <= 8; i++) {
      const x = i * passo - ((offset * W) % passo);
      const pico = H * base - H * altura * (0.55 + 0.45 * Math.abs(Math.sin(i * 2.7 + base * 20)));
      ctx.lineTo(x + passo / 2, pico); ctx.lineTo(x + passo, H * base);
    }
    ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
  }
  // Chão do deserto abaixo do horizonte
  const chao = ctx.createLinearGradient(0, H * 0.55, 0, H);
  chao.addColorStop(0, "#8a3a4e"); chao.addColorStop(1, "#4a1e38");
  ctx.fillStyle = chao; ctx.fillRect(0, H * 0.55, W, H * 0.45);
}

function desenharCenario(tipo, x, y, escala) {
  const h = escala * 2600 * H / 2;
  if (h < 4) return;
  const u = h / 100;
  ctx.save(); ctx.translate(x, y);
  if (tipo === "palmeira" || tipo === "arvore") {
    ctx.strokeStyle = "#4a2c14"; ctx.lineWidth = Math.max(1, 5 * u);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(6 * u, -55 * u, 14 * u, -88 * u); ctx.stroke();
    ctx.strokeStyle = tipo === "palmeira" ? "#1e7a46" : "#2e8b57";
    ctx.lineWidth = Math.max(1, 6 * u); ctx.lineCap = "round";
    for (let i = 0; i < 6; i++) {
      const ang = Math.PI * (0.08 + i * 0.17);
      ctx.beginPath(); ctx.moveTo(14 * u, -88 * u);
      ctx.quadraticCurveTo(14 * u + Math.cos(ang) * 34 * u, -88 * u - Math.sin(ang) * 30 * u,
        14 * u + Math.cos(ang) * 52 * u, -88 * u - Math.sin(ang) * 16 * u + 16 * u);
      ctx.stroke();
    }
    if (tipo === "arvore") {
      ctx.fillStyle = "rgba(46,139,87,.9)";
      ctx.beginPath(); ctx.arc(14 * u, -92 * u, 30 * u, 0, 7); ctx.fill();
    }
  } else if (tipo === "cacto") {
    ctx.strokeStyle = "#1e7a46"; ctx.lineWidth = Math.max(1, 11 * u); ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(0, -78 * u);
    ctx.moveTo(0, -48 * u); ctx.lineTo(-20 * u, -48 * u); ctx.lineTo(-20 * u, -66 * u);
    ctx.moveTo(0, -58 * u); ctx.lineTo(20 * u, -58 * u); ctx.lineTo(20 * u, -78 * u);
    ctx.stroke();
  } else if (tipo === "poste") {
    ctx.fillStyle = "#2c2440"; ctx.fillRect(-2.5 * u, -95 * u, 5 * u, 95 * u);
    ctx.fillRect(-16 * u, -98 * u, 32 * u, 5 * u);
    ctx.fillStyle = "#ffd9a0";
    ctx.beginPath(); ctx.arc(0, -90 * u, 6 * u, 0, 7); ctx.fill();
    ctx.fillStyle = "rgba(255,217,160,.25)";
    ctx.beginPath(); ctx.arc(0, -90 * u, 17 * u, 0, 7); ctx.fill();
  } else if (tipo === "placa") {
    ctx.fillStyle = "#3a2c1c"; ctx.fillRect(-3 * u, -52 * u, 6 * u, 52 * u);
    ctx.fillStyle = "#7c4dff"; ctx.fillRect(-42 * u, -98 * u, 84 * u, 48 * u);
    ctx.strokeStyle = "#fff"; ctx.lineWidth = Math.max(1, 3 * u);
    ctx.strokeRect(-42 * u, -98 * u, 84 * u, 48 * u);
    ctx.fillStyle = "#fff"; ctx.font = `900 ${17 * u}px system-ui`; ctx.textAlign = "center";
    ctx.fillText("JOGOS", 0, -76 * u); ctx.fillText("DAQUI", 0, -57 * u);
  } else { // prédio
    ctx.fillStyle = "#241547"; ctx.fillRect(-34 * u, -110 * u, 68 * u, 110 * u);
    ctx.fillStyle = "#ffd9a0";
    for (let f = 0; f < 5; f++) for (let c = 0; c < 3; c++)
      if ((f * 3 + c) % 2 === 0) ctx.fillRect((-24 + c * 18) * u, (-98 + f * 20) * u, 10 * u, 12 * u);
  }
  ctx.restore();
}

function desenharCarro(x, y, largura, cor, opcoes = {}) {
  const w = largura, h = w * 0.52, u = w / 100;
  ctx.save(); ctx.translate(x, y);
  if (opcoes.inclinacao) ctx.rotate(opcoes.inclinacao);
  // sombra
  ctx.fillStyle = "rgba(0,0,0,.4)";
  ctx.beginPath(); ctx.ellipse(0, 2 * u, 52 * u, 9 * u, 0, 0, 7); ctx.fill();
  // chamas do nitro
  if (opcoes.nitro) {
    for (const lado of [-1, 1]) {
      const chama = (26 + Math.random() * 22) * u;
      const grad = ctx.createLinearGradient(0, 0, 0, chama);
      grad.addColorStop(0, "#fff3c4"); grad.addColorStop(0.4, "#ffb02e"); grad.addColorStop(1, "rgba(255,90,60,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(lado * 26 * u - 7 * u, 0); ctx.lineTo(lado * 26 * u + 7 * u, 0);
      ctx.lineTo(lado * 26 * u, chama); ctx.closePath(); ctx.fill();
    }
  }
  // rodas
  ctx.fillStyle = "#101016";
  for (const lado of [-1, 1]) {
    ctx.beginPath(); ctx.roundRect(lado * 46 * u - 11 * u, -20 * u, 22 * u, 22 * u, 5 * u); ctx.fill();
  }
  // carroceria
  const corpo = ctx.createLinearGradient(0, -h, 0, 0);
  corpo.addColorStop(0, cor); corpo.addColorStop(1, "#00000055");
  ctx.fillStyle = cor;
  ctx.beginPath();
  ctx.moveTo(-50 * u, -6 * u);
  ctx.quadraticCurveTo(-52 * u, -30 * u, -34 * u, -36 * u);
  ctx.lineTo(-24 * u, -50 * u); ctx.quadraticCurveTo(-20 * u, -58 * u, -10 * u, -58 * u);
  ctx.lineTo(10 * u, -58 * u); ctx.quadraticCurveTo(20 * u, -58 * u, 24 * u, -50 * u);
  ctx.lineTo(34 * u, -36 * u);
  ctx.quadraticCurveTo(52 * u, -30 * u, 50 * u, -6 * u);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "rgba(0,0,0,.28)"; ctx.fillRect(-50 * u, -16 * u, 100 * u, 10 * u);
  // vidro traseiro
  ctx.fillStyle = "#141c28";
  ctx.beginPath();
  ctx.moveTo(-21 * u, -38 * u); ctx.lineTo(-15 * u, -53 * u);
  ctx.lineTo(15 * u, -53 * u); ctx.lineTo(21 * u, -38 * u); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,.35)"; ctx.fillRect(-15 * u, -53 * u, 9 * u, 15 * u);
  // aerofólio
  ctx.fillStyle = "#14141c";
  ctx.fillRect(-52 * u, -46 * u, 104 * u, 7 * u);
  ctx.fillRect(-40 * u, -40 * u, 7 * u, 12 * u); ctx.fillRect(33 * u, -40 * u, 7 * u, 12 * u);
  // lanternas
  ctx.fillStyle = opcoes.freio ? "#ff2a2a" : "#ff5b4d";
  ctx.shadowColor = "#ff2a2a"; ctx.shadowBlur = opcoes.freio ? 16 * u : 5 * u;
  ctx.beginPath(); ctx.roundRect(-44 * u, -28 * u, 26 * u, 8 * u, 4 * u); ctx.fill();
  ctx.beginPath(); ctx.roundRect(18 * u, -28 * u, 26 * u, 8 * u, 4 * u); ctx.fill();
  ctx.shadowBlur = 0;
  // escapamentos e placa
  ctx.fillStyle = "#0c0c12";
  ctx.beginPath(); ctx.arc(-26 * u, -4 * u, 6 * u, 0, 7); ctx.arc(26 * u, -4 * u, 6 * u, 0, 7); ctx.fill();
  ctx.fillStyle = "#f5f5f5"; ctx.fillRect(-13 * u, -15 * u, 26 * u, 9 * u);
  ctx.restore();
}

function desenhar() {
  ctx.save();
  if (corrida.tremor > 0)
    ctx.translate((Math.random() - 0.5) * corrida.tremor, (Math.random() - 0.5) * corrida.tremor);
  desenharCeu();

  const posicao = corrida.posicaoPista;
  const segBase = segmentoEm(posicao);
  const pctBase = (posicao % SEG) / SEG;
  const segJogador = segmentoEm(posicao + Z_JOGADOR);
  const pctJogador = ((posicao + Z_JOGADOR) % SEG) / SEG;
  const yJogador = lerp(segJogador.p1.y, segJogador.p2.y, pctJogador);
  const cameraY = yJogador + ALTURA_CAMERA;

  // Rivais por segmento visível
  const rivaisPorSegmento = new Map();
  for (const r of rivais) {
    const idx = Math.floor((r.progresso % comprimentoPista) / SEG);
    if (!rivaisPorSegmento.has(idx)) rivaisPorSegmento.set(idx, []);
    rivaisPorSegmento.get(idx).push(r);
  }

  const DISTANCIA_VISAO = 110;
  let maxy = H, x = 0, dx = -(segBase.curve * pctBase);
  const desenhados = [];
  for (let n = 0; n < DISTANCIA_VISAO; n++) {
    const seg = segmentos[(segBase.index + n) % segmentos.length];
    seg.looped = seg.index < segBase.index;
    seg.fog = Math.pow(n / DISTANCIA_VISAO, 2) * 0.85;
    seg.clip = maxy;
    const cameraZ = posicao - (seg.looped ? comprimentoPista : 0);
    seg.tela1 = projetar(seg.p1, corrida.playerX * LARGURA_PISTA - x, cameraY, cameraZ);
    seg.tela2 = projetar(seg.p2, corrida.playerX * LARGURA_PISTA - x - dx, cameraY, cameraZ);
    x += dx; dx += seg.curve;
    if (seg.p1.z - cameraZ <= PROF_CAMERA || seg.tela2.y >= seg.tela1.y || seg.tela2.y >= maxy) continue;
    desenhados.push(seg);
    maxy = seg.tela1.y;
  }

  // Do fundo pra frente: pista, cenário e rivais
  for (let i = desenhados.length - 1; i >= 0; i--) {
    const seg = desenhados[i];
    const { tela1: p1, tela2: p2 } = seg;
    const par = Math.floor(seg.index / 3) % 2 === 0;
    const largada = seg.index < 3;
    // chão lateral
    ctx.fillStyle = par ? "#7a3a4e" : "#6e3346";
    ctx.fillRect(0, p2.y, W, p1.y - p2.y);
    // zebras
    poligono([p1.x - p1.w * 1.14, p1.y, p1.x + p1.w * 1.14, p1.y,
              p2.x + p2.w * 1.14, p2.y, p2.x - p2.w * 1.14, p2.y],
             par ? "#e5484d" : "#f5f5f5");
    // asfalto
    poligono([p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x - p2.w, p2.y],
             largada ? (par ? "#f5f5f5" : "#26262e") : (par ? "#3a3a44" : "#34343e"));
    // faixas
    if (!largada && par) {
      for (const faixa of [-1 / 3, 1 / 3]) {
        const lw1 = p1.w * 0.018, lw2 = p2.w * 0.018;
        poligono([p1.x + p1.w * faixa - lw1, p1.y, p1.x + p1.w * faixa + lw1, p1.y,
                  p2.x + p2.w * faixa + lw2, p2.y, p2.x + p2.w * faixa - lw2, p2.y], "#ffe9c9");
      }
    }
    if (seg.fog > 0.03) {
      ctx.fillStyle = `rgba(255,140,90,${seg.fog * 0.55})`;
      ctx.fillRect(0, p2.y, W, p1.y - p2.y);
    }
    // cenário lateral
    if (seg.sprite) {
      const sx = p1.x + p1.escala * seg.sprite.offset * LARGURA_PISTA * W / 2;
      desenharCenario(seg.sprite.tipo, sx, p1.y, p1.escala);
    }
    // rivais neste segmento
    const aqui = rivaisPorSegmento.get(seg.index);
    if (aqui) {
      for (const r of aqui) {
        const pct = ((r.progresso % comprimentoPista) % SEG) / SEG;
        const escala = lerp(p1.escala, p2.escala, pct);
        const rx = lerp(p1.x, p2.x, pct) + escala * r.offset * LARGURA_PISTA * W / 2;
        const ry = lerp(p1.y, p2.y, pct);
        const largura = escala * 1050 * W / 2;
        if (ry < seg.clip + largura * 0.6)
          desenharCarro(rx, ry, largura, r.cor, {});
      }
    }
  }

  // Poeira fora da pista
  for (const p of corrida.poeira) {
    ctx.fillStyle = `rgba(214,164,120,${Math.max(0, p.vida) * 0.5})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.raio, 0, 7); ctx.fill();
  }

  // Carro do jogador
  const direcao = (teclas.dir ? 1 : 0) - (teclas.esq ? 1 : 0);
  const pctVel = corrida.velocidade / VEL_MAX;
  const larguraCarro = Math.min(W * 0.36, 360);
  const balanco = corrida.estado === "jogando" ? Math.sin(performance.now() / 55) * pctVel * 2.2 : 0;
  desenharCarro(
    W / 2 + direcao * W * 0.012,
    H - H * 0.035 + balanco,
    larguraCarro, "#d92338",
    { freio: teclas.freio, nitro: corrida.usandoNitro, inclinacao: direcao * 0.035 },
  );

  // Linhas de velocidade no nitro
  if (corrida.usandoNitro) {
    ctx.strokeStyle = "rgba(255,255,255,.5)"; ctx.lineWidth = 3; ctx.lineCap = "round";
    for (let i = 0; i < 14; i++) {
      const lado = i % 2 === 0 ? 0 : W;
      const y = Math.random() * H;
      const comp = 40 + Math.random() * 90;
      ctx.beginPath(); ctx.moveTo(lado, y);
      ctx.lineTo(lado + (lado === 0 ? comp : -comp), y + (y - H / 2) * 0.12); ctx.stroke();
    }
  }
  ctx.restore();
}

// Laço principal
let ultimo = performance.now();
function laco(agora) {
  const dt = Math.min(0.05, (agora - ultimo) / 1000);
  ultimo = agora;
  atualizar(dt);
  desenhar();
  requestAnimationFrame(laco);
}
novaCorrida();
mostrarTela("tela-inicio");
requestAnimationFrame(laco);
if ("serviceWorker" in navigator && window.isSecureContext)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
