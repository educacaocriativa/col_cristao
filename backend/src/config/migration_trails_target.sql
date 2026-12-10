-- Trilhas: público-alvo (alunos ou formação de professores) e chave de vídeos não listados do Vimeo.
ALTER TABLE learning_trails
  ADD COLUMN IF NOT EXISTS target_role VARCHAR(20) NOT NULL DEFAULT 'aluno';

DO $$ BEGIN
  ALTER TABLE learning_trails
    ADD CONSTRAINT learning_trails_target_role_check CHECK (target_role IN ('aluno', 'professor'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE trail_steps
  ADD COLUMN IF NOT EXISTS vimeo_hash VARCHAR(30);
