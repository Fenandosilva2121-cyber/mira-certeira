-- Mira Certeira — banco Neon (Postgres). Rode uma vez no SQL Editor do Neon.
-- Sistema separado: banco próprio, sem reaproveitar tabelas de outro projeto.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 40),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scores (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score        integer NOT NULL CHECK (score >= 0),
  wave         integer NOT NULL CHECK (wave >= 1),
  shots        integer NOT NULL DEFAULT 0 CHECK (shots >= 0),
  hits         integer NOT NULL DEFAULT 0 CHECK (hits >= 0 AND hits <= shots),
  headshots    integer NOT NULL DEFAULT 0 CHECK (headshots >= 0 AND headshots <= hits),
  kills        integer NOT NULL DEFAULT 0 CHECK (kills >= 0 AND kills <= hits),
  duration_sec integer NOT NULL CHECK (duration_sec >= 0),
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Ranking: melhor pontuação de cada jogador.
CREATE INDEX IF NOT EXISTS idx_scores_user_score
  ON scores (user_id, score DESC, created_at ASC);

-- Histórico e última pontuação do jogador.
CREATE INDEX IF NOT EXISTS idx_scores_user_created
  ON scores (user_id, created_at DESC);
