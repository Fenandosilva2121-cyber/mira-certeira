// API do portal JogosDaqui — Cloudflare Pages Functions + Neon.
// Conta única do jogador; ranking separado por jogo (scores.game).
// Rotas:
//   POST /api/auth/register  { name, email, password }
//   POST /api/auth/login     { email, password }
//   POST /api/auth/logout
//   GET  /api/me             conta + melhor/posição por jogo + histórico
//   POST /api/scores         envia pontuação { game, ... } (precisa logado;
//                            sem game, vale mira-certeira — compatível)
//   GET  /api/ranking?game=  top 50 do jogo + minha posição (default mira-certeira)
import { neon } from "@neondatabase/serverless";
import {
  json, erro, validarCadastro, validarLogin, validarPontuacao, validarJogo, JOGOS,
  hashSenha, conferirSenha, assinarJwt, cookieSessao, cookieSair, usuarioDaSessao,
} from "../_lib.js";

function banco(env) {
  if (!env.DATABASE_URL) return null;
  return neon(env.DATABASE_URL);
}

async function lerJson(request) {
  try { return await request.json(); } catch { return {}; }
}

function publico(u) {
  return { id: u.id, name: u.name, email: u.email };
}

async function responderSessao(env, user, status = 200) {
  const token = await assinarJwt({ sub: user.id, name: user.name, email: user.email }, env.JWT_SECRET);
  return json({ user: publico(user) }, status, { "set-cookie": cookieSessao(token) });
}

// Melhor pontuação de cada jogador NUM jogo, já com posição no ranking dele.
// wave guarda a onda (Mira Certeira) ou a posição final (Velocidade Máxima).
const SQL_RANKING = `
  WITH best AS (
    SELECT DISTINCT ON (user_id) user_id, score, wave, created_at
    FROM scores
    WHERE game = $1
    ORDER BY user_id, score DESC, created_at ASC
  ),
  ranked AS (
    SELECT b.user_id, u.name, b.score, b.wave, b.created_at,
           RANK() OVER (ORDER BY b.score DESC, b.created_at ASC) AS pos
    FROM best b JOIN users u ON u.id = b.user_id
  )`;

async function minhaPosicao(sql, userId, game) {
  const rows = await sql.query(
    `${SQL_RANKING} SELECT pos, score, wave FROM ranked WHERE user_id = $2`, [game, userId]);
  if (!rows.length) return null;
  return { pos: Number(rows[0].pos), score: rows[0].score, wave: rows[0].wave };
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const rota = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
  const metodo = request.method;

  if (!env.JWT_SECRET) return erro("Servidor sem JWT_SECRET configurado.", 500);
  const sql = banco(env);
  if (!sql) return erro("Servidor sem DATABASE_URL configurado.", 500);

  try {
    // ---------- Conta única do portal ----------
    if (rota === "auth/register" && metodo === "POST") {
      const v = validarCadastro(await lerJson(request));
      if (v.erro) return erro(v.erro);
      const hash = await hashSenha(v.password);
      let rows;
      try {
        rows = await sql`
          INSERT INTO users (name, email, password_hash)
          VALUES (${v.nome}, ${v.email}, ${hash})
          RETURNING id, name, email`;
      } catch (e) {
        if (e?.code === "23505" || /duplicate|unique/i.test(e?.message || ""))
          return erro("Esse e-mail já tem conta. Faça login.", 409);
        throw e;
      }
      return responderSessao(env, rows[0], 201);
    }

    if (rota === "auth/login" && metodo === "POST") {
      const v = validarLogin(await lerJson(request));
      if (v.erro) return erro(v.erro);
      const rows = await sql`
        SELECT id, name, email, password_hash FROM users WHERE email = ${v.email}`;
      // Mesma resposta para e-mail inexistente e senha errada.
      if (!rows.length || !(await conferirSenha(v.password, rows[0].password_hash)))
        return erro("E-mail ou senha incorretos.", 401);
      return responderSessao(env, rows[0]);
    }

    if (rota === "auth/logout" && metodo === "POST") {
      return json({ ok: true }, 200, { "set-cookie": cookieSair() });
    }

    if (rota === "me" && metodo === "GET") {
      const sessao = await usuarioDaSessao(request, env);
      if (!sessao) return json({ user: null });
      const rows = await sql`SELECT id, name, email FROM users WHERE id = ${sessao.id}`;
      if (!rows.length) return json({ user: null }, 200, { "set-cookie": cookieSair() });
      const historico = await sql`
        SELECT game, score, wave, shots, hits, headshots, kills, duration_sec, created_at
        FROM scores WHERE user_id = ${sessao.id}
        ORDER BY created_at DESC LIMIT 10`;
      // Melhor pontuação e posição em cada jogo do portal.
      const porJogo = {};
      for (const game of JOGOS) {
        const ranking = await minhaPosicao(sql, sessao.id, game);
        porJogo[game] = ranking
          ? { best: { score: ranking.score, wave: ranking.wave }, pos: ranking.pos }
          : { best: null, pos: null };
      }
      // Campos legados (Mira Certeira) pra não quebrar clientes antigos.
      const legado = porJogo["mira-certeira"];
      return json({
        user: publico(rows[0]),
        porJogo,
        best: legado.best,
        pos: legado.pos,
        historico,
      });
    }

    // ---------- Pontuação (por jogo) ----------
    if (rota === "scores" && metodo === "POST") {
      const sessao = await usuarioDaSessao(request, env);
      if (!sessao) return erro("Faça login para enviar sua pontuação ao ranking.", 401);
      const v = validarPontuacao(await lerJson(request));
      if (v.erro) return erro(v.erro, 422);
      const s = v.valor;
      const ultimas = await sql`
        SELECT created_at FROM scores
        WHERE user_id = ${sessao.id} AND game = ${s.game}
        ORDER BY created_at DESC LIMIT 1`;
      if (ultimas.length && Date.now() - new Date(ultimas[0].created_at).getTime() < 5000)
        return erro("Aguarde alguns segundos para enviar outra pontuação.", 429);
      const rows = await sql`
        INSERT INTO scores (user_id, game, score, wave, shots, hits, headshots, kills, duration_sec)
        VALUES (${sessao.id}, ${s.game}, ${s.score}, ${s.wave}, ${s.shots}, ${s.hits},
                ${s.headshots}, ${s.kills}, ${s.durationSec})
        RETURNING id, game, score, wave, created_at`;
      const ranking = await minhaPosicao(sql, sessao.id, s.game);
      return json({
        ok: true, game: s.game, score: rows[0],
        pos: ranking?.pos ?? null, best: ranking?.score ?? s.score,
      }, 201);
    }

    // ---------- Ranking (por jogo) ----------
    if (rota === "ranking" && metodo === "GET") {
      const jogo = validarJogo(url.searchParams.get("game"));
      if (jogo.erro) return erro(jogo.erro, 400);
      const game = jogo.game;
      const top = await sql.query(
        `${SQL_RANKING}
         SELECT pos, user_id, name, score, wave FROM ranked
         ORDER BY score DESC, created_at ASC LIMIT 50`, [game]);
      const sessao = await usuarioDaSessao(request, env);
      const me = sessao ? await minhaPosicao(sql, sessao.id, game) : null;
      return json({
        game,
        top: top.map((r) => ({
          pos: Number(r.pos), name: r.name, score: r.score, wave: r.wave,
          eu: sessao ? r.user_id === sessao.id : false,
        })),
        me: me ? { pos: me.pos, score: me.score, wave: me.wave, name: sessao.name } : null,
        logado: Boolean(sessao),
      });
    }

    return erro("Rota não encontrada.", 404);
  } catch (e) {
    console.error("API JogosDaqui:", e?.message || e);
    return erro("Erro no servidor. Tente de novo.", 500);
  }
}
