// Helpers compartilhados das Pages Functions do Mira Certeira.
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

// Anti-abuso razoável: os números da partida precisam ser coerentes entre si.
// Regras do jogo (public/game.js): onda = 1 + floor(abates/8); maior prêmio
// por abate é o dourado (500) com headshot (+50%) e combo até x5 = 3.750.
export function validarPontuacao(p = {}) {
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
  return { valor: v };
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
