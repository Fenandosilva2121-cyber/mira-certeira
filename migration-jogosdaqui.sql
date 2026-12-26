-- Migração JogosDaqui — rode no SQL Editor do Neon JÁ EXISTENTE
-- (o banco do Mira Certeira que está no ar). Idempotente: pode rodar
-- mais de uma vez sem erro e sem apagar nada. As pontuações antigas
-- ficam como 'mira-certeira' pelo DEFAULT da coluna nova.

ALTER TABLE scores
  ADD COLUMN IF NOT EXISTS game text NOT NULL DEFAULT 'mira-certeira';

-- Garante a whitelist de slugs (só adiciona a constraint se ainda não existir).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'scores_game_check'
  ) THEN
    ALTER TABLE scores
      ADD CONSTRAINT scores_game_check
      CHECK (game IN ('mira-certeira', 'velocidade-maxima'));
  END IF;
END $$;

-- Ranking por jogo e histórico por jogo.
CREATE INDEX IF NOT EXISTS idx_scores_game_user_score
  ON scores (game, user_id, score DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_scores_user_game_created
  ON scores (user_id, game, created_at DESC);

-- Na corrida, kills guarda ultrapassagens e hits é 0: a trava antiga
-- (kills <= hits, pensada pro tiro) precisa sair, mantendo kills >= 0.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'scores'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%kills <= hits%'
  LOOP
    EXECUTE format('ALTER TABLE scores DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'scores_kills_nonneg'
  ) THEN
    ALTER TABLE scores
      ADD CONSTRAINT scores_kills_nonneg CHECK (kills >= 0);
  END IF;
END $$;
