-- Recompensa em moedas ao concluir uma expedição
ALTER TABLE activities ADD COLUMN IF NOT EXISTS coins_reward INTEGER DEFAULT 0;
