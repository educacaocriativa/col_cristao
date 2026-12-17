-- PEI (Plano Educacional Individualizado): um plano por aluno.
-- Dado de saúde de menor: só direção, pedagógico e os professores do aluno veem.
-- O conteúdo das 6 etapas fica em "content" (JSON); as datas usadas para a
-- situação (vigente / em revisão) ficam em colunas.

CREATE TABLE IF NOT EXISTS student_peis (
  student_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  condition VARCHAR(20) NOT NULL DEFAULT 'typical'
    CHECK (condition IN ('typical','tea1','tea2','tea3','adhd','giftedness','visual','dyslexia','other')),
  extra_conditions TEXT[] NOT NULL DEFAULT '{}',
  condition_other TEXT,
  content JSONB NOT NULL DEFAULT '{}'::jsonb,
  vigencia_inicio DATE,
  proxima_revisao DATE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trigger_student_peis_updated ON student_peis;
CREATE TRIGGER trigger_student_peis_updated BEFORE UPDATE ON student_peis FOR EACH ROW EXECUTE FUNCTION update_updated_at();
