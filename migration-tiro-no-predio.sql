-- Migração Tiro no Prédio — rode no SQL Editor do Neon JÁ EXISTENTE
-- (o banco do portal JogosDaqui que está no ar), ANTES do deploy do
-- código com o quinto jogo. Idempotente: pode rodar mais de uma vez
-- sem erro e sem apagar nada. Só recria a whitelist de slugs de
-- scores.game incluindo 'tiro-no-predio'; pontuações antigas ficam
-- como estão.

ALTER TABLE scores DROP CONSTRAINT IF EXISTS scores_game_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'scores_game_check'
  ) THEN
    ALTER TABLE scores
      ADD CONSTRAINT scores_game_check
      CHECK (game IN ('mira-certeira', 'velocidade-maxima', 'floresta-aberta', 'labirinto-online', 'tiro-no-predio'));
  END IF;
END $$;

-- Índices de ranking/histórico por jogo (já existem das migrações
-- anteriores; IF NOT EXISTS mantém a migração repetível).
CREATE INDEX IF NOT EXISTS idx_scores_game_user_score
  ON scores (game, user_id, score DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_scores_user_game_created
  ON scores (user_id, game, created_at DESC);
