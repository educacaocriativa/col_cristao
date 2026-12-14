-- Construtor de provas (fase 2): banco de questões da unidade.
-- Cada item guarda uma questão no mesmo formato da prova (JSONB). Ao usar numa
-- prova, a questão é copiada — editar na prova não altera o banco.
CREATE TABLE IF NOT EXISTS exam_question_bank (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  school_id UUID NOT NULL REFERENCES schools(id),
  creator_id UUID REFERENCES users(id) ON DELETE SET NULL,
  subject_id UUID NOT NULL REFERENCES subjects(id),
  grade_level_id UUID NOT NULL REFERENCES grade_levels(id),
  kind VARCHAR(30) NOT NULL,
  question JSONB NOT NULL,
  skill_references TEXT[] NOT NULL DEFAULT '{}',
  search_text TEXT NOT NULL DEFAULT '',
  usage_count INTEGER NOT NULL DEFAULT 0,
  source_exam_id UUID REFERENCES school_exams(id) ON DELETE SET NULL,
  source_question_id VARCHAR(80),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_exam_bank_school ON exam_question_bank (school_id, subject_id, grade_level_id);
CREATE INDEX IF NOT EXISTS idx_exam_bank_skills ON exam_question_bank USING GIN (skill_references);
-- Salvar de novo a mesma questão da mesma prova atualiza o item em vez de duplicar.
CREATE UNIQUE INDEX IF NOT EXISTS uq_exam_bank_source ON exam_question_bank (source_exam_id, source_question_id)
  WHERE source_exam_id IS NOT NULL AND source_question_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trigger_exam_bank_updated') THEN
    CREATE TRIGGER trigger_exam_bank_updated BEFORE UPDATE ON exam_question_bank FOR EACH ROW EXECUTE FUNCTION update_updated_at();
  END IF;
END $$;
