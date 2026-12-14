-- Construtor de provas (fase 3): prova adaptada pelo PEI.
-- A versão adaptada é uma cópia da prova, vinculada à original e a um aluno.
-- Só imprime depois da revisão humana: reviewed_version = version (qualquer
-- edição depois da revisão sobe a versão e exige revisar de novo).
ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS base_exam_id UUID REFERENCES school_exams(id) ON DELETE SET NULL;
-- Aluno removido: a versão adaptada (que tem dado de saúde) sai junto.
ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS adapted_for_student_id UUID REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS adaptation JSONB;
ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS reviewed_version INTEGER;
ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE school_exams ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_school_exams_base ON school_exams (base_exam_id) WHERE base_exam_id IS NOT NULL;
-- Uma versão adaptada por aluno para cada prova (gerar de novo substitui).
CREATE UNIQUE INDEX IF NOT EXISTS uq_school_exams_adapted ON school_exams (base_exam_id, adapted_for_student_id)
  WHERE base_exam_id IS NOT NULL AND adapted_for_student_id IS NOT NULL;
