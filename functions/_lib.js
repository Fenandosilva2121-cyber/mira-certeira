// Helpers compartilhados das Pages Functions do portal JogosDaqui.
// Sem dependências: só WebCrypto (Workers e Node 20+). Testável em tests/.

const enc = new TextEncoder();
const dec = new TextDecoder();

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders },
  });
}

export function erro(mensagem, status = 400) {
  return json({ erro: mensagem }, status);
}

function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(String(str).replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// ---------- Validação de entrada ----------

export function normalizarEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function validarCadastro({ name, email, password } = {}) {
  const nome = String(name || "").trim().replace(/\s+/g, " ");
  const mail = normalizarEmail(email);
  if (nome.length < 2 || nome.length > 40) return { erro: "Informe um nome de 2 a 40 caracteres." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail) || mail.length > 120) return { erro: "Informe um e-mail válido." };
  if (typeof password !== "string" || password.length < 6 || password.length > 100)
    return { erro: "A senha precisa ter pelo menos 6 caracteres." };
  return { nome, email: mail, password };
}

export function validarLogin({ email, password } = {}) {
  const mail = normalizarEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) return { erro: "Informe um e-mail válido." };
  if (typeof password !== "string" || !password) return { erro: "Informe a senha." };
  return { email: mail, password };
}

// ---------- Jogos do portal JogosDaqui ----------
// Conta única, ranking por jogo. A whitelist é a fonte da verdade dos slugs.
export const JOGOS = ["mira-certeira", "velocidade-maxima", "floresta-aberta", "labirinto-online", "tiro-no-predio", "peido-de-sovaco"];
export const JOGO_PADRAO = "mira-certeira"; // compatível com o que já está no ar

export function validarJogo(game) {
  if (game === undefined || game === null || game === "") return { game: JOGO_PADRAO };
  if (JOGOS.includes(game)) return { game };
  return { erro: "Jogo desconhecido." };
}

// Fórmula de pontos da corrida (Velocidade Máxima), recalculada no servidor:
//   base pela posição final (P1=5000 ... P8=1000)
// + bônus de tempo: 10 pontos por segundo abaixo de 180s, teto de 1500
// + bônus de ultrapassagens: 25 por ultrapassagem, teto de 500
// Teto da fórmula: 5000 + 1500 + 500 = 7000 (com o tempo mínimo
// válido de 45s, o máximo alcançável é 6850).
const BASE_POSICAO = [0, 5000, 4200, 3600, 3000, 2500, 2000, 1500, 1000];
export function pontosCorrida({ position, durationSec, overtakes } = {}) {
  const base = BASE_POSICAO[position] || 0;
  const bonusTempo = Math.min(1500, Math.max(0, (180 - durationSec) * 10));
  const bonusUltrapassagens = Math.min(500, Math.max(0, overtakes) * 25);
  return base + bonusTempo + bonusUltrapassagens;
}

function validarPontuacaoCorrida(p) {
  const { score, position, laps, overtakes, durationSec } = p;
  for (const [campo, valor] of Object.entries({ score, position, laps, overtakes, durationSec }))
    if (!Number.isInteger(valor) || valor < 0) return { erro: `Campo inválido: ${campo}.` };
  if (laps !== 3) return { erro: "A corrida do ranking tem 3 voltas." };
  if (position < 1 || position > 8) return { erro: "Posição final inválida." };
  if (durationSec < 45 || durationSec > 900) return { erro: "Tempo de corrida inválido." };
  if (overtakes > 40) return { erro: "Ultrapassagens demais para uma corrida." };
  // Largando em 8º, terminar em P precisa de pelo menos (8 - P) ultrapassagens líquidas.
  if (overtakes < 8 - position) return { erro: "Posição incompatível com as ultrapassagens." };
  const esperado = pontosCorrida({ position, durationSec, overtakes });
  if (score !== esperado) return { erro: "Pontuação incompatível com posição, tempo e ultrapassagens." };
  // Mapeamento pras colunas existentes: wave = posição final, kills = ultrapassagens.
  return { valor: {
    game: "velocidade-maxima", score, wave: position, shots: 0, hits: 0,
    headshots: 0, kills: overtakes, durationSec,
  } };
}

// Fórmula de pontos da Floresta Aberta, recalculada no servidor a partir
// da contagem de cada ação (o cliente manda o detalhamento, não só o total):
//   árvore derrubada 40 · tora entregue 80 · prisão 120 · animal libertado 100
//   muda plantada 50 · açaí colhido 30 · animal curado 90 · invasor espantado 70
//   caça 110 · beber água 20
// + 150 por objetivo da missão concluído (3 objetivos por personagem)
// + 500 de bônus ao completar a missão inteira.
// Cada personagem só pontua nas ações do próprio papel, e os objetivos
// são conferidos contra as contagens (não dá pra declarar objetivo sem ação).
export const PAPEIS_FLORESTA = {
  1: { nome: "madeireiro", acoes: { arvores: 40, toras: 80 },
       objetivos: [["arvores", 5], ["toras", 5], ["toras", 12]] },
  2: { nome: "policia", acoes: { prisoes: 120, libertados: 100 },
       objetivos: [["prisoes", 3], ["libertados", 3], ["prisoes", 6]] },
  3: { nome: "indio", acoes: { mudas: 50, acai: 30, curas: 90, espantados: 70 },
       objetivos: [["mudas", 5], ["acai", 5], ["curas", 3]] },
  4: { nome: "onca", acoes: { cacadas: 110, agua: 20 },
       objetivos: [["cacadas", 3], ["agua", 2], ["cacadas", 6]] },
};
export const ACOES_FLORESTA = [
  "arvores", "toras", "prisoes", "libertados", "mudas",
  "acai", "curas", "espantados", "cacadas", "agua",
];

export function pontosFloresta({ papel, contagens = {} } = {}) {
  const def = PAPEIS_FLORESTA[papel];
  if (!def) return { erro: "Personagem inválido." };
  let pontosAcoes = 0, acoes = 0;
  for (const [acao, valor] of Object.entries(def.acoes)) {
    const n = contagens[acao] || 0;
    pontosAcoes += n * valor;
    acoes += n;
  }
  const objetivos = def.objetivos
    .filter(([acao, meta]) => (contagens[acao] || 0) >= meta).length;
  const bonus = objetivos * 150 + (objetivos === 3 ? 500 : 0);
  return { score: pontosAcoes + bonus, pontosAcoes, bonus, objetivos, acoes };
}

function validarPontuacaoFloresta(p) {
  const { score, papel, durationSec } = p;
  const def = PAPEIS_FLORESTA[papel];
  if (!def) return { erro: "Personagem inválido." };
  if (!Number.isInteger(score) || score < 0) return { erro: "Campo inválido: score." };
  if (!Number.isInteger(durationSec) || durationSec < 20 || durationSec > 3600)
    return { erro: "Tempo de sessão inválido." };
  const contagens = {};
  for (const acao of ACOES_FLORESTA) {
    const n = p[acao] === undefined ? 0 : p[acao];
    if (!Number.isInteger(n) || n < 0 || n > 300) return { erro: `Campo inválido: ${acao}.` };
    if (n > 0 && !(acao in def.acoes))
      return { erro: `Ação ${acao} não é do personagem escolhido.` };
    contagens[acao] = n;
  }
  // Tora entregue exige árvore derrubada antes (cada árvore rende 1 tora).
  if (contagens.toras > contagens.arvores)
    return { erro: "Toras entregues sem árvores derrubadas." };
  const calc = pontosFloresta({ papel, contagens });
  if (calc.acoes === 0) return { erro: "Sessão sem nenhuma ação pontuada." };
  // Cada ação leva tempo de deslocamento/execução: no máximo 1 a cada 3s.
  if (calc.acoes > Math.floor(durationSec / 3) + 6)
    return { erro: "Ações demais para o tempo de sessão." };
  if (score !== calc.score)
    return { erro: "Pontuação incompatível com as ações da sessão." };
  // Mapeamento pras colunas existentes: wave = personagem (1-4),
  // shots = ações totais, hits = objetivos concluídos,
  // headshots = 1 se completou a missão, kills = ações totais.
  return { valor: {
    game: "floresta-aberta", score, wave: papel,
    shots: calc.acoes, hits: calc.objetivos,
    headshots: calc.objetivos === 3 ? 1 : 0,
    kills: calc.acoes, durationSec,
  } };
}

// Fórmula de pontos do Labirinto Online (corrida multiplayer até a saída),
// recalculada no servidor a partir de colocação, nº de jogadores e tempo:
//   base pela colocação (1º=5000, 2º=4200, 3º=3600, 4º=3100, 5º=2700,
//   6º=2400, 7º=2150, 8º=1950, 9º=1800, 10º=1650, depois -100 por posição,
//   piso de 600) — corrida solo (1 jogador) vale base fixa de 2500, porque
//   é contra o relógio, sem adversário humano (robôs não contam).
// + bônus de tempo: 10 pontos por segundo abaixo de 150s, teto de 1200.
// Teto multiplayer: 5000 + 1200 = 6200 (tempo mínimo válido 20s).
const BASE_LABIRINTO = [0, 5000, 4200, 3600, 3100, 2700, 2400, 2150, 1950, 1800, 1650];
export function pontosLabirinto({ position, players, durationSec } = {}) {
  const base = players <= 1
    ? 2500
    : (BASE_LABIRINTO[position] ?? Math.max(600, 1650 - (position - 10) * 100));
  const bonusTempo = Math.min(1200, Math.max(0, (150 - durationSec) * 10));
  return base + bonusTempo;
}

function validarPontuacaoLabirinto(p) {
  const { score, position, players, durationSec } = p;
  for (const [campo, valor] of Object.entries({ score, position, players, durationSec }))
    if (!Number.isInteger(valor) || valor < 0) return { erro: `Campo inválido: ${campo}.` };
  if (players < 1 || players > 20) return { erro: "Número de jogadores inválido." };
  if (position < 1 || position > players) return { erro: "Colocação inválida." };
  if (durationSec < 20 || durationSec > 900) return { erro: "Tempo de corrida inválido." };
  const esperado = pontosLabirinto({ position, players, durationSec });
  if (score !== esperado) return { erro: "Pontuação incompatível com colocação, jogadores e tempo." };
  // Mapeamento pras colunas existentes: wave = colocação, shots = jogadores
  // na corrida, hits = 1 (chegou), headshots = 1 se venceu, kills = vencidos.
  return { valor: {
    game: "labirinto-online", score, wave: position, shots: players,
    hits: 1, headshots: position === 1 && players > 1 ? 1 : 0,
    kills: players - position, durationSec,
  } };
}


// Fórmula de pontos do Tiro no Prédio (FPS online, meta de 15 abates ou
// 5 minutos), recalculada no servidor a partir do placar da partida:
//   300 por abate + 50 por headshot (teto de 2 por abate)
// + 1000 de bônus por vencer a partida com adversários
// + 25 por "vida guardada" (10 menos as mortes, piso 0).
// Teto: 15*300 + 30*50 + 1000 + 250 = 8250.
export function pontosTiro({ kills, headshots, deaths, position, players } = {}) {
  return kills * 300
    + Math.min(headshots, kills * 2) * 50
    + (position === 1 && players > 1 ? 1000 : 0)
    + Math.max(0, 10 - deaths) * 25;
}

function validarPontuacaoTiro(p) {
  const { score, kills, headshots, deaths, position, players, shots, hits, durationSec } = p;
  for (const [campo, valor] of Object.entries(
    { score, kills, headshots, deaths, position, players, shots, hits, durationSec }))
    if (!Number.isInteger(valor) || valor < 0) return { erro: `Campo inválido: ${campo}.` };
  if (players < 1 || players > 12) return { erro: "Número de jogadores inválido." };
  if (position < 1 || position > players) return { erro: "Colocação inválida." };
  if (durationSec < 20 || durationSec > 360) return { erro: "Tempo de partida inválido." };
  if (kills > 15) return { erro: "Abates acima da meta da partida." };
  if (deaths > 60) return { erro: "Mortes demais para uma partida." };
  if (hits > shots) return { erro: "Acertos não podem passar dos tiros." };
  if (headshots > hits) return { erro: "Headshots não podem passar dos acertos." };
  if (kills > hits) return { erro: "Abates não podem passar dos acertos." };
  if (shots > durationSec * 8 + 30) return { erro: "Tiros demais para a duração da partida." };
  if (kills > Math.max(3, Math.floor(durationSec / 4)))
    return { erro: "Abates rápidos demais para a duração da partida." };
  const esperado = pontosTiro({ kills, headshots, deaths, position, players });
  if (score !== esperado) return { erro: "Pontuação incompatível com o placar da partida." };
  // Mapeamento pras colunas existentes: wave = colocação.
  return { valor: {
    game: "tiro-no-predio", score, wave: position, shots, hits,
    headshots, kills, durationSec,
  } };
}

// Fórmula de pontos do Marcos e o Peido de Sovaco (rodada de 30s
// bombeando o braço), recalculada no servidor a partir do detalhamento
// que o cliente manda: cada peido vale 10 × combo e o super peidão
// (a cada 10 peidos) vale 100 × combo. Como o combo muda durante a
// rodada, o cliente manda somaCombos (soma do multiplicador de todos
// os peidos) e somaCombosSuper (soma só dos supers):
//   score = 10·somaCombos + 90·somaCombosSuper
// (o super já entra na soma total valendo 10×combo; os 90×combo a mais
// completam os 100×combo). As somas são conferidas contra os limites
// que a mecânica permite: combo sobe no máximo +1 por peido, teto x10,
// janela de combo exige peidos seguidos, e o cliente limita a 8
// peidos/s (intervalo mínimo de 125ms), ou seja, no máximo 240 peidos
// na rodada de 30s.
export function pontosPeido({ somaCombos, somaCombosSuper } = {}) {
  return somaCombos * 10 + somaCombosSuper * 90;
}

function validarPontuacaoPeido(p) {
  const { score, peidos, melhorCombo, somaCombos, somaCombosSuper, durationSec } = p;
  for (const [campo, valor] of Object.entries(
    { score, peidos, melhorCombo, somaCombos, somaCombosSuper, durationSec }))
    if (!Number.isInteger(valor) || valor < 0) return { erro: `Campo inválido: ${campo}.` };
  if (durationSec !== 30) return { erro: "A rodada do ranking tem 30 segundos." };
  if (peidos < 1) return { erro: "Rodada sem nenhum peido." };
  if (peidos > 240) return { erro: "Peidos demais para 30 segundos." };
  if (melhorCombo < 1 || melhorCombo > 10) return { erro: "Combo inválido." };
  // Pra chegar no combo xN precisa de pelo menos N peidos seguidos.
  if (melhorCombo > peidos) return { erro: "Combo maior que o número de peidos." };
  const superPeidoes = Math.floor(peidos / 10);
  // Soma de combos alcançável: no mínimo, uma subida 1..melhorCombo e o
  // resto em x1; no máximo, subida 1..melhorCombo e o resto no teto.
  const somaMin = peidos + melhorCombo * (melhorCombo - 1) / 2;
  const somaMax = melhorCombo * (melhorCombo + 1) / 2 + (peidos - melhorCombo) * melhorCombo;
  if (somaCombos < somaMin || somaCombos > somaMax)
    return { erro: "Soma de combos incompatível com peidos e melhor combo." };
  if (somaCombosSuper < superPeidoes || somaCombosSuper > superPeidoes * melhorCombo)
    return { erro: "Soma de combos dos super peidões incompatível." };
  if (somaCombosSuper > somaCombos)
    return { erro: "Super peidões não podem passar do total de combos." };
  const esperado = pontosPeido({ somaCombos, somaCombosSuper });
  if (score !== esperado) return { erro: "Pontuação incompatível com peidos e combos." };
  // Mapeamento pras colunas existentes: wave = melhor combo,
  // shots/kills = peidos, hits/headshots = super peidões.
  return { valor: {
    game: "peido-de-sovaco", score, wave: melhorCombo, shots: peidos,
    hits: superPeidoes, headshots: superPeidoes, kills: peidos, durationSec,
  } };
}

// Anti-abuso razoável: os números da partida precisam ser coerentes entre si.
// Regras do Mira Certeira: onda = 1 + floor(abates/8); maior prêmio
// por abate é o dourado (500) com headshot (+50%) e combo até x5 = 3.750.
export function validarPontuacao(p = {}) {
  const jogo = validarJogo(p.game);
  if (jogo.erro) return jogo;
  if (jogo.game === "velocidade-maxima") return validarPontuacaoCorrida(p);
  if (jogo.game === "floresta-aberta") return validarPontuacaoFloresta(p);
  if (jogo.game === "labirinto-online") return validarPontuacaoLabirinto(p);
  if (jogo.game === "tiro-no-predio") return validarPontuacaoTiro(p);
  if (jogo.game === "peido-de-sovaco") return validarPontuacaoPeido(p);
  const campos = ["score", "wave", "shots", "hits", "headshots", "kills", "durationSec"];
  const v = {};
  for (const c of campos) {
    if (!Number.isInteger(p[c]) || p[c] < 0) return { erro: `Campo inválido: ${c}.` };
    v[c] = p[c];
  }
  const { score, wave, shots, hits, headshots, kills, durationSec } = v;
  if (durationSec < 3 || durationSec > 3600) return { erro: "Duração da partida inválida." };
  if (wave < 1 || wave > 200) return { erro: "Onda inválida." };
  if (hits > shots) return { erro: "Acertos não podem passar dos tiros." };
  if (headshots > hits) return { erro: "Headshots não podem passar dos acertos." };
  if (kills > hits) return { erro: "Abates não podem passar dos acertos." };
  if (score > 0 && kills === 0) return { erro: "Pontuação sem abates." };
  if (score > kills * 4000) return { erro: "Pontuação acima do possível para os abates." };
  if (shots > durationSec * 8 + 24) return { erro: "Tiros demais para a duração da partida." };
  if (kills > durationSec * 3 + 12) return { erro: "Abates demais para a duração da partida." };
  if (wave > 1 + Math.floor(kills / 8) + 1) return { erro: "Onda incompatível com os abates." };
  if (score > durationSec * 4000) return { erro: "Pontuação rápida demais para a duração." };
  return { valor: { game: "mira-certeira", ...v } };
}

// ---------- Senha: PBKDF2-SHA256 com salt aleatório ----------

const ITERACOES = 100_000;

export async function hashSenha(senha) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(senha), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERACOES }, key, 256);
  return `pbkdf2$${ITERACOES}$${b64url(salt)}$${b64url(bits)}`;
}

export async function conferirSenha(senha, guardado) {
  try {
    const [tipo, iter, saltB64, hashB64] = String(guardado).split("$");
    if (tipo !== "pbkdf2") return false;
    const salt = b64urlDecode(saltB64);
    const esperado = b64urlDecode(hashB64);
    const key = await crypto.subtle.importKey("raw", enc.encode(senha), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: Number(iter) }, key, 256);
    const obtido = new Uint8Array(bits);
    if (obtido.length !== esperado.length) return false;
    let diff = 0;
    for (let i = 0; i < obtido.length; i++) diff |= obtido[i] ^ esperado[i];
    return diff === 0;
  } catch {
    return false;
  }
}

// ---------- Sessão: JWT HS256 em cookie httpOnly ----------

export const COOKIE_SESSAO = "mc_token";
const SESSAO_DIAS = 30;

async function chaveHmac(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function assinarJwt(payload, secret, agoraSeg = Math.floor(Date.now() / 1000)) {
  const header = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify({
    ...payload, iat: agoraSeg, exp: agoraSeg + SESSAO_DIAS * 86400,
  })));
  const dados = `${header}.${body}`;
  const sig = await crypto.subtle.sign("HMAC", await chaveHmac(secret), enc.encode(dados));
  return `${dados}.${b64url(sig)}`;
}

export async function verificarJwt(token, secret, agoraSeg = Math.floor(Date.now() / 1000)) {
  try {
    const [header, body, sig] = String(token || "").split(".");
    if (!header || !body || !sig) return null;
    const ok = await crypto.subtle.verify(
      "HMAC", await chaveHmac(secret), b64urlDecode(sig), enc.encode(`${header}.${body}`));
    if (!ok) return null;
    const payload = JSON.parse(dec.decode(b64urlDecode(body)));
    if (!payload.exp || payload.exp < agoraSeg) return null;
    return payload;
  } catch {
    return null;
  }
}

export function cookieSessao(token) {
  return `${COOKIE_SESSAO}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSAO_DIAS * 86400}`;
}

export function cookieSair() {
  return `${COOKIE_SESSAO}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function lerCookie(request, nome) {
  const bruto = request.headers.get("cookie") || "";
  for (const parte of bruto.split(";")) {
    const [k, ...resto] = parte.trim().split("=");
    if (k === nome) return resto.join("=");
  }
  return null;
}

export async function usuarioDaSessao(request, env) {
  if (!env.JWT_SECRET) return null;
  const token = lerCookie(request, COOKIE_SESSAO)
    || (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const payload = await verificarJwt(token, env.JWT_SECRET);
  if (!payload?.sub) return null;
  return { id: payload.sub, name: payload.name, email: payload.email };
}
