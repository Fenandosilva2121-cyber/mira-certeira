"use strict";
/* Marcos e o Peido de Sovaco — rodada de 30 segundos bombeando o braço
   por cima da mão encaixada embaixo do outro braço. Jogo em pé (retrato),
   boneco no centro, botão grande embaixo. Visitante joga sem conta;
   logado salva a pontuação no ranking próprio do portal JogosDaqui.

   Pontos (recalculados no servidor, functions/_lib.js): cada peido vale
   10 × combo e o super peidão (a cada 10 peidos) vale 100 × combo.
   O cliente manda peidos, melhor combo e as somas de combo (total e só
   dos supers), e o servidor confere score = 10·somaCombos +
   90·somaCombosSuper dentro dos limites que a rodada permite. */

const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString("pt-BR");

const DURACAO_MS = 30_000;      // rodada de 30 segundos
const COMBO_JANELA_MS = 950;    // peido rápido mantém/sobe o combo
const COMBO_MAX = 10;
const INTERVALO_MIN_MS = 125;   // teto de 8 peidos/s (240 na rodada)
const SEGURAR_MS = 330;         // segurar o botão bombeia nesse ritmo

// ---------------- Conta única do portal (compartilhada) ----------------
JogosDaquiConta.iniciar({
  jogo: "peido-de-sovaco",
  aoMudarUsuario(usuario) {
    $("btn-jogar").textContent = usuario ? "▶ Jogar" : "▶ Jogar sem conta";
  },
});

// ---------------- Som de peido (WebAudio, sem arquivo) ----------------
// Motor em camadas pra soar peido de verdade, não apito: fundamental
// grave (sawtooth + sub sine) com frequência em caminho irregular,
// tremida de amplitude falhando (flutter), ruído filtrado junto,
// "pfft" final, compressor pra não estourar no alto-falante do
// celular e um reverbzinho curto de sala. Cada peido sorteia um tipo
// (nunca o mesmo duas vezes seguidas); o super peidão é o maior.
let audioCtx = null;
let saidaSom = null;   // compressor + reverb, montados uma vez
let somLigado = localStorage.getItem("mc-som") !== "0";
let ultimoTipoSom = -1;

const TIPOS_PEIDO = [
  // grave e longo
  { nome: "grave", dur: [0.55, 0.85], freq: [95, 130], queda: 0.42, flutter: [16, 24], ruido: 0.10 },
  // curto e agudo
  { nome: "agudo", dur: [0.18, 0.32], freq: [190, 270], queda: 0.55, flutter: [30, 46], ruido: 0.08 },
  // molhado, borbulhando
  { nome: "molhado", dur: [0.45, 0.75], freq: [110, 160], queda: 0.38, flutter: [12, 20], ruido: 0.20, molhado: true },
  // trombeta / trovão
  { nome: "trombeta", dur: [0.5, 0.8], freq: [130, 175], queda: 0.6, flutter: [20, 30], ruido: 0.07, trombeta: true },
];
const entre = ([min, max]) => min + Math.random() * (max - min);

function montarSaida() {
  // Compressor segura o volume forte sem clipar no alto-falante.
  const compressor = audioCtx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 18;
  compressor.ratio.value = 8;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.18;
  compressor.connect(audioCtx.destination);

  // Reverb curto de sala: impulso de ruído decaindo em ~0,25s,
  // mix baixo só pra não soar seco.
  const durImpulso = 0.25;
  const impulso = audioCtx.createBuffer(
    2, Math.floor(audioCtx.sampleRate * durImpulso), audioCtx.sampleRate);
  for (let canal = 0; canal < 2; canal++) {
    const dados = impulso.getChannelData(canal);
    for (let i = 0; i < dados.length; i++)
      dados[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / dados.length, 2.6);
  }
  const convolver = audioCtx.createConvolver();
  convolver.buffer = impulso;
  const mixReverb = audioCtx.createGain();
  mixReverb.gain.value = 0.16;
  convolver.connect(mixReverb).connect(compressor);

  const entrada = audioCtx.createGain();
  entrada.gain.value = 0.9;
  entrada.connect(compressor);   // som seco
  entrada.connect(convolver);    // + sala
  return entrada;
}

function ruidoBuffer(dur) {
  const buffer = audioCtx.createBuffer(
    1, Math.max(1, Math.floor(audioCtx.sampleRate * dur)), audioCtx.sampleRate);
  const dados = buffer.getChannelData(0);
  for (let i = 0; i < dados.length; i++) dados[i] = Math.random() * 2 - 1;
  return buffer;
}

function somPeido(superPeidao) {
  if (!somLigado) return;
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    saidaSom ||= montarSaida();
    const t = audioCtx.currentTime;

    let tipo;
    if (superPeidao) {
      tipo = { nome: "super", dur: [1.0, 1.25], freq: [72, 92], queda: 0.34,
               flutter: [13, 19], ruido: 0.16, molhado: true, trombeta: true };
    } else {
      let i;
      do { i = Math.floor(Math.random() * TIPOS_PEIDO.length); }
      while (i === ultimoTipoSom);
      ultimoTipoSom = i;
      tipo = TIPOS_PEIDO[i];
    }
    const dur = entre(tipo.dur);
    const freq0 = entre(tipo.freq);
    const volume = superPeidao ? 0.85 : 0.62;

    // Ganho principal com a tremida irregular (flutter/sputter):
    // LFO quadrado cuja frequência também varia durante o peido,
    // modulando o ganho — é o "PRRRRT" falhando.
    const ganho = audioCtx.createGain();
    ganho.gain.setValueAtTime(0.0001, t);
    ganho.gain.exponentialRampToValueAtTime(volume, t + 0.02);
    ganho.gain.setValueAtTime(volume, t + dur * 0.62);
    ganho.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const flutter = audioCtx.createOscillator();
    flutter.type = "square";
    const fFlutter0 = entre(tipo.flutter);
    flutter.frequency.setValueAtTime(fFlutter0, t);
    flutter.frequency.linearRampToValueAtTime(
      fFlutter0 * (0.55 + Math.random() * 0.5), t + dur * 0.55);
    flutter.frequency.linearRampToValueAtTime(
      fFlutter0 * (0.35 + Math.random() * 0.4), t + dur);
    const profundidade = audioCtx.createGain();
    profundidade.gain.value = volume * 0.42;
    flutter.connect(profundidade).connect(ganho.gain);
    flutter.start(t); flutter.stop(t + dur + 0.05);

    // Filtro que fecha junto com a queda do tom.
    const filtro = audioCtx.createBiquadFilter();
    filtro.type = "lowpass";
    filtro.frequency.setValueAtTime(tipo.trombeta ? 1400 : 850, t);
    filtro.frequency.exponentialRampToValueAtTime(190, t + dur);
    filtro.Q.value = tipo.trombeta ? 2.2 : 0.8;
    filtro.connect(ganho).connect(saidaSom);

    // Fundamental grave + sub uma oitava abaixo, frequência em
    // caminho irregular (pontos aleatórios), terminando mais grave.
    for (const [onda, oitava, nivel] of [["sawtooth", 1, 1], ["sine", 0.5, 0.85]]) {
      const osc = audioCtx.createOscillator();
      osc.type = onda;
      const pontos = 6;
      for (let p = 0; p <= pontos; p++) {
        const frac = p / pontos;
        const alvo = freq0 * (1 - (1 - tipo.queda) * frac);
        const tremida = p === 0 || p === pontos ? 1 : 0.82 + Math.random() * 0.4;
        const freq = Math.max(34, alvo * tremida) * oitava;
        if (p === 0) osc.frequency.setValueAtTime(freq, t);
        else osc.frequency.exponentialRampToValueAtTime(freq, t + dur * frac);
      }
      const nivelOsc = audioCtx.createGain();
      nivelOsc.gain.value = nivel;
      osc.connect(nivelOsc).connect(filtro);
      osc.start(t); osc.stop(t + dur + 0.05);
    }

    // Ruído filtrado junto: bandpass varrendo pra baixo, mais
    // baixo que o tom — o "vento" do peido.
    const fonteRuido = audioCtx.createBufferSource();
    fonteRuido.buffer = ruidoBuffer(dur);
    const bandpass = audioCtx.createBiquadFilter();
    bandpass.type = "bandpass";
    bandpass.frequency.setValueAtTime(620, t);
    bandpass.frequency.exponentialRampToValueAtTime(210, t + dur);
    bandpass.Q.value = 0.7;
    const ganhoRuido = audioCtx.createGain();
    ganhoRuido.gain.setValueAtTime(tipo.ruido, t);
    ganhoRuido.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    fonteRuido.connect(bandpass).connect(ganhoRuido).connect(saidaSom);
    fonteRuido.start(t); fonteRuido.stop(t + dur + 0.05);

    // Molhado: borbulhas — ruído lowpass com ganho pulsando
    // rápido e pitch (corte) caindo.
    if (tipo.molhado) {
      const fonteBolha = audioCtx.createBufferSource();
      fonteBolha.buffer = ruidoBuffer(dur);
      fonteBolha.playbackRate.setValueAtTime(1, t);
      fonteBolha.playbackRate.exponentialRampToValueAtTime(0.45, t + dur);
      const lowpass = audioCtx.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.frequency.setValueAtTime(520, t);
      lowpass.frequency.exponentialRampToValueAtTime(150, t + dur);
      const ganhoBolha = audioCtx.createGain();
      ganhoBolha.gain.value = 0.16;
      const pulso = audioCtx.createOscillator();
      pulso.type = "square";
      pulso.frequency.setValueAtTime(26 + Math.random() * 14, t);
      pulso.frequency.exponentialRampToValueAtTime(11, t + dur);
      const profundidadeBolha = audioCtx.createGain();
      profundidadeBolha.gain.value = 0.13;
      pulso.connect(profundidadeBolha).connect(ganhoBolha.gain);
      fonteBolha.connect(lowpass).connect(ganhoBolha).connect(saidaSom);
      fonteBolha.start(t); fonteBolha.stop(t + dur + 0.05);
      pulso.start(t); pulso.stop(t + dur + 0.05);
    }

    // "Pfft" final: sopro curto de ruído highpass no fim.
    const inicioPfft = t + dur * 0.82;
    const durPfft = 0.14;
    const fontePfft = audioCtx.createBufferSource();
    fontePfft.buffer = ruidoBuffer(durPfft);
    const highpass = audioCtx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 1800;
    const ganhoPfft = audioCtx.createGain();
    ganhoPfft.gain.setValueAtTime(0.0001, inicioPfft);
    ganhoPfft.gain.exponentialRampToValueAtTime(0.12, inicioPfft + 0.02);
    ganhoPfft.gain.exponentialRampToValueAtTime(0.0001, inicioPfft + durPfft);
    fontePfft.connect(highpass).connect(ganhoPfft).connect(saidaSom);
    fontePfft.start(inicioPfft); fontePfft.stop(inicioPfft + durPfft + 0.05);
  } catch { /* sem áudio, sem problema */ }
  try { if (navigator.vibrate) navigator.vibrate(superPeidao ? [70, 40, 120] : 35); } catch { /* ok */ }
}

function somTick() {
  if (!somLigado) return;
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    saidaSom ||= montarSaida();
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = 880;
    const ganho = audioCtx.createGain();
    ganho.gain.setValueAtTime(0.12, t);
    ganho.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    osc.connect(ganho).connect(saidaSom);
    osc.start(t); osc.stop(t + 0.1);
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

// ---------------- Estado da rodada ----------------
let estado = "inicio"; // inicio | jogando | pausado | fim
let pontos = 0, peidos = 0, combo = 1, melhorCombo = 1;
let somaCombos = 0, somaCombosSuper = 0;
let forca = 0;
let tempoRestanteMs = DURACAO_MS;
let ultimoTickEm = 0, ultimoPeidoEm = -Infinity, ultimoSegundo = 30;
let partidaFinal = null, salvouRanking = false;
let segurando = false, timerSegurar = null;

const PALAVRAS = ["PRRRRT!", "PÓÓÓ!", "PRÉÉÉ!", "FRRRT!", "PUM!", "PRRRÁ!", "TÓÓÓM!"];

function mostrarTela(id) {
  for (const tela of ["tela-inicio", "tela-pausa", "tela-fim"])
    $(tela).classList.toggle("oculto", tela !== id);
  const jogando = estado === "jogando" || estado === "pausado";
  $("hud").classList.toggle("oculto", !jogando);
  $("btn-peidar").classList.toggle("oculto", estado !== "jogando");
}

function atualizarHud() {
  $("hud-pontos").textContent = fmt(pontos);
  $("hud-peidos").textContent = peidos;
  const comboEl = $("hud-combo");
  comboEl.textContent = `x${combo}`;
  comboEl.classList.toggle("quente", combo >= 5);
  const segundos = Math.max(0, Math.ceil(tempoRestanteMs / 1000));
  $("hud-tempo").textContent = segundos;
  document.querySelector(".hud-tempo").classList.toggle("acabando", segundos <= 5 && estado === "jogando");
  $("tempo-nivel").style.width = `${Math.max(0, tempoRestanteMs / DURACAO_MS * 100)}%`;
  $("forca-nivel").style.width = `${Math.min(100, forca)}%`;
}

function comecar() {
  pontos = 0; peidos = 0; combo = 1; melhorCombo = 1;
  somaCombos = 0; somaCombosSuper = 0; forca = 0;
  tempoRestanteMs = DURACAO_MS;
  ultimoPeidoEm = -Infinity; ultimoSegundo = 30;
  partidaFinal = null; salvouRanking = false;
  pararSegurar();
  estado = "jogando";
  ultimoTickEm = performance.now();
  mostrarTela(null);
  atualizarHud();
}

function pausar() {
  if (estado !== "jogando") return;
  estado = "pausado";
  pararSegurar();
  mostrarTela("tela-pausa");
}

function continuar() {
  if (estado !== "pausado") return;
  estado = "jogando";
  ultimoTickEm = performance.now();
  // Pausa não quebra o combo: empurra a janela do último peido.
  ultimoPeidoEm = performance.now();
  mostrarTela(null);
  atualizarHud();
}

function voltarInicio() {
  estado = "inicio";
  pararSegurar();
  mostrarTela("tela-inicio");
}

function tituloFinal() {
  if (peidos < 15) return "Marcos tá só aquecendo o sovaco 😅";
  if (peidos < 40) return "Peidinho respeitável, Marcos! 👏";
  if (peidos < 70) return "Marcos, corneteiro do sovaco 🎺";
  if (peidos < 110) return "Mestre da bomba de braço 💪";
  if (peidos < 160) return "Lenda viva do peido de sovaco 🏆";
  return "Perigo público: evacuar o local! 🚨";
}

function fimDeRodada() {
  estado = "fim";
  pararSegurar();
  tempoRestanteMs = 0;
  atualizarHud();
  const superPeidoes = Math.floor(peidos / 10);
  partidaFinal = {
    game: "peido-de-sovaco",
    score: pontos,
    peidos,
    melhorCombo,
    somaCombos,
    somaCombosSuper,
    durationSec: DURACAO_MS / 1000,
  };
  $("fim-pontos").textContent = fmt(pontos);
  $("fim-stats").innerHTML = `
    <div class="stat"><small>Peidos</small><strong>${peidos}</strong></div>
    <div class="stat"><small>Melhor combo</small><strong>x${melhorCombo}</strong></div>
    <div class="stat"><small>Super peidões</small><strong>${superPeidoes}</strong></div>
    <div class="stat"><small>Tempo</small><strong>30s</strong></div>`;
  $("fim-titulo").textContent = tituloFinal();
  const btnSalvar = $("btn-salvar-ranking");
  btnSalvar.disabled = peidos === 0;
  btnSalvar.textContent = "🏆 Salvar no ranking";
  $("fim-ranking").innerHTML = JogosDaquiConta.usuario
    ? "Toque em <strong>Salvar no ranking</strong> pra sua pontuação entrar no ranking do Marcos."
    : "Você jogou como visitante — <strong>só quem tem conta entra no ranking</strong>. " +
      "Toque em Salvar no ranking pra entrar/criar conta e essa pontuação entra direto.";
  mostrarTela("tela-fim");
}

async function salvarNoRanking() {
  if (!partidaFinal || salvouRanking || partidaFinal.peidos === 0) return;
  salvouRanking = true;
  const btnSalvar = $("btn-salvar-ranking");
  btnSalvar.disabled = true;
  btnSalvar.textContent = JogosDaquiConta.usuario ? "Salvando…" : "🏆 Salvar no ranking";
  // Visitante: conta.js guarda a partida pendente e envia sozinho
  // assim que ele entrar/criar conta pelo botão que aparece aqui.
  await JogosDaquiConta.enviarPontuacao(partidaFinal, $("fim-ranking"));
  if (JogosDaquiConta.usuario) btnSalvar.textContent = "Salvo no ranking ✓";
}

// ---------------- Peido ----------------
function nuvemGas(superPeidao) {
  const cena = $("cena");
  const total = superPeidao ? 26 : 13;
  for (let i = 0; i < total; i++) {
    const g = document.createElement("div");
    g.className = "gas";
    const angulo = (-55 + Math.random() * 95) * Math.PI / 180;
    const dist = (superPeidao ? 150 : 95) + Math.random() * 90;
    g.style.setProperty("--dx", `${Math.cos(angulo) * dist}px`);
    g.style.setProperty("--dy", `${Math.sin(angulo) * dist - 25}px`);
    g.style.setProperty("--escala", (2.2 + Math.random() * (superPeidao ? 4.2 : 2.8)).toFixed(2));
    const tamanho = 15 + Math.random() * 22;
    g.style.width = g.style.height = `${tamanho}px`;
    cena.appendChild(g);
    setTimeout(() => g.remove(), 900);
  }
  const palavra = document.createElement("div");
  palavra.className = "pop-peido";
  palavra.textContent = superPeidao ? "SUPER PEIDÃO!" : PALAVRAS[Math.floor(Math.random() * PALAVRAS.length)];
  palavra.style.fontSize = superPeidao ? "30px" : `${20 + Math.random() * 9}px`;
  cena.appendChild(palavra);
  setTimeout(() => palavra.remove(), 830);
}

function peidar() {
  if (estado !== "jogando") return;
  const agora = performance.now();
  if (agora - ultimoPeidoEm < INTERVALO_MIN_MS) return;
  combo = agora - ultimoPeidoEm < COMBO_JANELA_MS ? Math.min(COMBO_MAX, combo + 1) : 1;
  ultimoPeidoEm = agora;
  peidos++;
  melhorCombo = Math.max(melhorCombo, combo);
  somaCombos += combo;
  const superPeidao = peidos % 10 === 0;
  if (superPeidao) somaCombosSuper += combo;
  pontos += (superPeidao ? 100 : 10) * combo;
  forca = superPeidao ? 100 : Math.min(100, forca + 11 + combo);

  const marcos = $("marcos"), bombeia = $("braco-bombeia"),
        encaixado = $("braco-encaixado"), boca = $("boca"), btn = $("btn-peidar");
  marcos.classList.remove("treme"); void marcos.offsetWidth;
  marcos.classList.add("treme", "peidando");
  bombeia.classList.add("desce");
  encaixado.classList.add("aperta");
  btn.classList.add("pressionado");
  boca.setAttribute("ry", superPeidao ? "15" : "11");
  boca.setAttribute("rx", superPeidao ? "16" : "14");
  somPeido(superPeidao);
  nuvemGas(superPeidao);
  atualizarHud();
  setTimeout(() => {
    bombeia.classList.remove("desce");
    encaixado.classList.remove("aperta");
    btn.classList.remove("pressionado");
  }, 150);
  setTimeout(() => {
    marcos.classList.remove("peidando");
    boca.setAttribute("ry", "6");
    boca.setAttribute("rx", "14");
  }, 340);
}

// Segurar bombeia sem parar; tocar rápido sobe o combo na mão.
function comecarSegurar(e) {
  if (e) e.preventDefault();
  if (segurando || estado !== "jogando") return;
  segurando = true;
  peidar();
  timerSegurar = setInterval(peidar, SEGURAR_MS);
}
function pararSegurar() {
  segurando = false;
  if (timerSegurar) clearInterval(timerSegurar);
  timerSegurar = null;
  $("btn-peidar").classList.remove("pressionado");
}

// ---------------- Laço da rodada ----------------
function laco(agora) {
  if (estado === "jogando") {
    const dt = Math.min(100, agora - ultimoTickEm);
    tempoRestanteMs -= dt;
    forca = Math.max(0, forca - dt * 0.02);
    const segundos = Math.max(0, Math.ceil(tempoRestanteMs / 1000));
    if (segundos !== ultimoSegundo) {
      ultimoSegundo = segundos;
      if (segundos <= 5 && segundos > 0) somTick();
    }
    if (tempoRestanteMs <= 0) fimDeRodada();
    else atualizarHud();
  }
  ultimoTickEm = agora;
  requestAnimationFrame(laco);
}
requestAnimationFrame(laco);

// ---------------- Ligações ----------------
$("btn-jogar").addEventListener("click", comecar);
$("btn-de-novo").addEventListener("click", comecar);
$("btn-salvar-ranking").addEventListener("click", salvarNoRanking);
$("btn-pausa").addEventListener("click", pausar);
$("btn-continuar").addEventListener("click", continuar);
$("btn-reiniciar-pausa").addEventListener("click", comecar);
$("btn-sair-pausa").addEventListener("click", voltarInicio);
$("btn-fim-inicio").addEventListener("click", voltarInicio);

const btnPeidar = $("btn-peidar");
btnPeidar.addEventListener("pointerdown", (e) => {
  try { btnPeidar.setPointerCapture(e.pointerId); } catch { /* ok */ }
  comecarSegurar(e);
});
btnPeidar.addEventListener("pointerup", pararSegurar);
btnPeidar.addEventListener("pointercancel", pararSegurar);
btnPeidar.addEventListener("contextmenu", (e) => e.preventDefault());

document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && estado === "jogando") {
    e.preventDefault();
    if (!e.repeat) comecarSegurar();
  } else if (e.code === "KeyP" || e.code === "Escape") {
    if (estado === "jogando") pausar();
    else if (estado === "pausado") continuar();
  }
});
document.addEventListener("keyup", (e) => {
  if (e.code === "Space") pararSegurar();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pausar();
});

mostrarTela("tela-inicio");
atualizarHud();
if ("serviceWorker" in navigator && window.isSecureContext)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
