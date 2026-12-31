-- JogosDaqui — banco Neon (Postgres). Rode uma vez no SQL Editor do Neon.
-- Portal de jogos com conta única e ranking por jogo (scores.game).
-- Banco que já existe (Mira Certeira no ar): rode migration-jogosdaqui.sql.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 40),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- game: slug do jogo no portal. wave = onda (Mira Certeira), posição
-- final (Velocidade Máxima, Labirinto Online e Tiro no Prédio),
-- personagem 1-4 (Floresta Aberta) ou melhor combo (Peido de Sovaco);
-- kills = abates, ultrapassagens, ações na floresta, jogadores
-- vencidos no labirinto ou peidos na rodada.
CREATE TABLE IF NOT EXISTS scores (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game         text NOT NULL DEFAULT 'mira-certeira'
               CHECK (game IN ('mira-certeira', 'velocidade-maxima', 'floresta-aberta', 'labirinto-online', 'tiro-no-predio', 'peido-de-sovaco')),
  score        integer NOT NULL CHECK (score >= 0),
  wave         integer NOT NULL CHECK (wave >= 1),
  shots        integer NOT NULL DEFAULT 0 CHECK (shots >= 0),
  hits         integer NOT NULL DEFAULT 0 CHECK (hits >= 0 AND hits <= shots),
  headshots    integer NOT NULL DEFAULT 0 CHECK (headshots >= 0 AND headshots <= hits),
  kills        integer NOT NULL DEFAULT 0 CHECK (kills >= 0), -- abates / ultrapassagens / ações
  duration_sec integer NOT NULL CHECK (duration_sec >= 0),
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Ranking por jogo: melhor pontuação de cada jogador naquele jogo.
CREATE INDEX IF NOT EXISTS idx_scores_game_user_score
  ON scores (game, user_id, score DESC, created_at ASC);

-- Histórico e última pontuação do jogador (geral e por jogo).
CREATE INDEX IF NOT EXISTS idx_scores_user_created
  ON scores (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scores_user_game_created
  ON scores (user_id, game, created_at DESC);
